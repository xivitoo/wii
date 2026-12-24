import type {
  ConsoleType,
  DiscPart,
  NamePriority,
  SDGameEntry,
  SplitPreset,
} from '../../types/domain.ts';
import {SUPPORTED_EXTENSIONS, isWbfsSplitPartExtension} from '../binary/constants.ts';
import {
  computeGameStatuses,
  groupWbfsParts,
  parseDiscHeaderFromFile,
} from '../binary/parser.ts';
import {buildStandardSdPaths, resolveGameTitle} from '../naming/paths.ts';

export interface BrowserCapabilities {
  hasDirectoryPicker: boolean;
  hasOpenFilePicker: boolean;
  hasWakeLock: boolean;
  hasCrossOriginIsolation: boolean;
  hasSharedArrayBuffer: boolean;
  isChromiumLikely: boolean;
}

export function detectBrowserCapabilities(): BrowserCapabilities {
  const hasWindow = typeof window !== 'undefined';
  const hasNavigator = typeof navigator !== 'undefined';
  const hasDirectoryPicker = hasWindow && typeof window.showDirectoryPicker === 'function';
  const hasOpenFilePicker = hasWindow && typeof window.showOpenFilePicker === 'function';
  const hasWakeLock = hasNavigator && 'wakeLock' in navigator;
  const hasCrossOriginIsolation =
    typeof globalThis !== 'undefined' &&
    Boolean((globalThis as {crossOriginIsolated?: boolean}).crossOriginIsolated);
  const hasSharedArrayBuffer = typeof SharedArrayBuffer !== 'undefined';
  const ua = hasNavigator ? navigator.userAgent : '';
  const isChromiumLikely = /Chrome|Chromium|Edg|Brave|CrOS/i.test(ua);

  return {
    hasDirectoryPicker,
    hasOpenFilePicker,
    hasWakeLock,
    hasCrossOriginIsolation,
    hasSharedArrayBuffer,
    isChromiumLikely,
  };
}

export function translateFsError(error: unknown): string {
  if (!error) return 'Error desconocido al acceder al sistema de archivos.';
  const err = error as {name?: string; message?: string};
  switch (err.name) {
    case 'AbortError':
      return 'Operación cancelada por el usuario.';
    case 'NotAllowedError':
      return 'Permiso denegado. Concede acceso de lectura y escritura al volver a seleccionar la carpeta de la SD.';
    case 'SecurityError':
      return 'El navegador bloqueó el acceso a esta carpeta por motivos de seguridad.';
    case 'QuotaExceededError':
      return 'Espacio insuficiente en la unidad SD / USB o límite de cuota alcanzado.';
    case 'NotFoundError':
      return 'El archivo o carpeta ya no existe. Es posible que la SD se haya desconectado o modificado externamente.';
    case 'NoModificationAllowedError':
      return 'No se pudo modificar el archivo. Verifica que la tarjeta SD no tenga la pestaña física de bloqueo (Lock).';
    case 'InvalidStateError':
      return 'El estado del archivo cambió durante la operación. Reescanear la SD puede resolverlo.';
    case 'TypeMismatchError':
      return 'Existe un archivo con el mismo nombre donde se esperaba una carpeta (o viceversa).';
    default:
      return err.message ? `Error de E/S: ${err.message}` : 'No se pudo completar la operación en la unidad.';
  }
}

export async function ensurePermission(
  handle: FileSystemDirectoryHandle,
  mode: 'read' | 'readwrite' = 'readwrite',
): Promise<boolean> {
  try {
    if (typeof handle.queryPermission === 'function') {
      const current = await handle.queryPermission({mode});
      if (current === 'granted') return true;
    }
    if (typeof handle.requestPermission === 'function') {
      const next = await handle.requestPermission({mode});
      return next === 'granted';
    }
    return true;
  } catch {
    return false;
  }
}

export async function getDirectoryIfExists(
  parent: FileSystemDirectoryHandle,
  name: string,
): Promise<FileSystemDirectoryHandle | null> {
  try {
    return await parent.getDirectoryHandle(name, {create: false});
  } catch (err) {
    const e = err as {name?: string};
    if (e.name === 'NotFoundError' || e.name === 'TypeMismatchError') {
      return null;
    }
    throw err;
  }
}

export async function ensureSubdirectory(
  parent: FileSystemDirectoryHandle,
  pathSegments: string[],
): Promise<FileSystemDirectoryHandle> {
  let current = parent;
  for (const segment of pathSegments) {
    const clean = segment.trim();
    if (!clean) continue;
    current = await current.getDirectoryHandle(clean, {create: true});
  }
  return current;
}

export async function scanSdLibrary(options: {
  rootHandle: FileSystemDirectoryHandle;
  gameTdbMap: Map<string, string>;
  namePriority: NamePriority;
  splitPreset: SplitPreset;
  onProgress?: (scannedCount: number, currentName: string) => void;
}): Promise<{entries: SDGameEntry[]; rootMode: 'root' | 'wbfs' | 'games'}> {
  const {rootHandle, gameTdbMap, namePriority, splitPreset, onProgress} = options;
  const lowerRootName = rootHandle.name.toLowerCase();
  const rootMode: 'root' | 'wbfs' | 'games' =
    lowerRootName === 'wbfs' ? 'wbfs' : lowerRootName === 'games' ? 'games' : 'root';

  const rawItems: Array<{
    bucket: 'wbfs' | 'games' | 'root';
    folderHandle: FileSystemDirectoryHandle;
    folderName: string | null;
    folderPath: string;
    isInsideGameFolder: boolean;
    fileName: string;
    fileHandle: FileSystemFileHandle;
    file: File;
  }> = [];

  let scannedCount = 0;

  async function scanDir(
    dirHandle: FileSystemDirectoryHandle,
    bucket: 'wbfs' | 'games' | 'root',
    relativeFolderPath: string,
    folderName: string | null,
    depth: number,
  ): Promise<void> {
    if (depth > 2) return;
    for await (const [entryName, handle] of dirHandle.entries()) {
      if (handle.kind === 'directory') {
        // Avoid scanning unrelated system folders on SD root
        if (depth === 0 && bucket === 'root') {
          const lower = entryName.toLowerCase();
          if (lower === 'wbfs') {
            await scanDir(handle as FileSystemDirectoryHandle, 'wbfs', 'wbfs', null, 1);
            continue;
          }
          if (lower === 'games') {
            await scanDir(handle as FileSystemDirectoryHandle, 'games', 'games', null, 1);
            continue;
          }
          continue;
        }
        const nextPath = relativeFolderPath ? `${relativeFolderPath}/${entryName}` : entryName;
        await scanDir(handle as FileSystemDirectoryHandle, bucket, nextPath, entryName, depth + 1);
      } else if (handle.kind === 'file') {
        const lowerName = entryName.toLowerCase();
        const isWbfsPart = isWbfsSplitPartExtension(entryName).isPart;
        const dotIdx = lowerName.lastIndexOf('.');
        const ext = dotIdx >= 0 ? lowerName.slice(dotIdx) : '';
        if (!isWbfsPart && !SUPPORTED_EXTENSIONS.has(ext)) continue;

        const fileHandle = handle as FileSystemFileHandle;
        let file: File;
        try {
          file = await fileHandle.getFile();
        } catch {
          continue;
        }
        scannedCount++;
        onProgress?.(scannedCount, entryName);

        rawItems.push({
          bucket,
          folderHandle: dirHandle,
          folderName,
          folderPath: relativeFolderPath || bucket,
          isInsideGameFolder: Boolean(folderName),
          fileName: entryName,
          fileHandle,
          file,
        });
      }
    }
  }

  if (rootMode === 'wbfs') {
    await scanDir(rootHandle, 'wbfs', 'wbfs', null, 1);
  } else if (rootMode === 'games') {
    await scanDir(rootHandle, 'games', 'games', null, 1);
  } else {
    await scanDir(rootHandle, 'root', '', null, 0);
  }

  const grouped = groupWbfsParts(
    rawItems.map((it) => ({
      name: it.fileName,
      size: it.file.size,
      directoryKey: `${it.bucket}::${it.folderPath}`,
      file: it.file,
      handle: it.fileHandle,
      relativePath: `${it.folderPath}/${it.fileName}`,
    })),
  );

  // Map back metadata for fast folder lookup
  const metaByFileKey = new Map<string, (typeof rawItems)[number]>();
  for (const it of rawItems) {
    metaByFileKey.set(`${it.folderPath}/${it.fileName}`, it);
  }

  const interimEntries: SDGameEntry[] = [];

  for (const grp of grouped) {
    const firstPart = grp.primaryPart ?? grp.parts[0];
    if (!firstPart) continue;
    const meta = metaByFileKey.get(firstPart.relativePath ?? '');
    if (!meta) continue;

    let parsed = await parseDiscHeaderFromFile(
      (grp.primaryPart?.file ?? firstPart.file) as File,
    );

    // If missing primary .wbfs part, mark invalid/missing clearly
    if (!grp.primaryPart && grp.missingPartIndices.includes(0)) {
      parsed = {
        ...parsed,
        valid: false,
        format: 'wbfs',
        consoleType: 'wii',
        validationErrors: [
          'Falta el archivo principal (.wbfs). Solo se encontraron partes de continuación.',
        ],
      };
    }

    const consoleType: ConsoleType =
      parsed.consoleType !== 'unknown'
        ? parsed.consoleType
        : meta.bucket === 'games'
          ? 'gamecube'
          : meta.bucket === 'wbfs'
            ? 'wii'
            : 'unknown';

    const displayName = resolveGameTitle({
      parsed,
      sourceFileName: meta.folderName ?? firstPart.name,
      gameTdbMap,
      priority: namePriority,
    });

    const target = buildStandardSdPaths({
      consoleType,
      gameId: parsed.gameId || parsed.filenameGameId || 'UNKN00',
      title: displayName,
      discNumber: parsed.discNumber,
      totalSize: grp.totalSize,
      splitPreset,
    });

    const isLegacyFlat = !meta.isInsideGameFolder && meta.bucket === 'wbfs';
    const isStandardPath =
      meta.isInsideGameFolder &&
      meta.folderPath === target.folderPath &&
      firstPart.name.toLowerCase() === target.primaryFileName.toLowerCase();

    const layout: SDGameEntry['layout'] = !parsed.valid && !parsed.gameId
      ? 'orphan'
      : isStandardPath
        ? 'modern'
        : isLegacyFlat
          ? 'legacy-flat'
          : 'non-standard';

    const {statuses, primaryStatus} = computeGameStatuses({
      parsed,
      totalSize: grp.totalSize,
      parts: grp.parts,
      missingPartIndices: grp.missingPartIndices,
      splitPreset,
      isDuplicate: false,
    });

    interimEntries.push({
      id: `sd-${meta.folderPath}-${firstPart.name}`,
      displayName,
      parsed,
      consoleType,
      layout,
      folderName: meta.folderName,
      folderPath: meta.folderPath,
      folderHandle: meta.folderHandle,
      rootBucket: meta.bucket,
      parts: grp.parts,
      missingPartIndices: grp.missingPartIndices,
      totalSize: grp.totalSize,
      statuses,
      primaryStatus,
      expectedPath: target.primaryFullPath,
      isStandardPath,
      isDuplicate: false,
    });
  }

  // Detect duplicate Game IDs (same gameId + same discNumber)
  const counts = new Map<string, number>();
  for (const entry of interimEntries) {
    if (!entry.parsed.gameId) continue;
    const key = `${entry.consoleType}:${entry.parsed.gameId}:${entry.parsed.discNumber}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const finalEntries = interimEntries.map((entry) => {
    if (!entry.parsed.gameId) return entry;
    const key = `${entry.consoleType}:${entry.parsed.gameId}:${entry.parsed.discNumber}`;
    const isDuplicate = (counts.get(key) ?? 0) > 1;
    if (!isDuplicate) return entry;
    const {statuses, primaryStatus} = computeGameStatuses({
      parsed: entry.parsed,
      totalSize: entry.totalSize,
      parts: entry.parts,
      missingPartIndices: entry.missingPartIndices,
      splitPreset,
      isDuplicate: true,
    });
    return {
      ...entry,
      isDuplicate: true,
      statuses,
      primaryStatus,
    };
  });

  finalEntries.sort((a, b) => a.displayName.localeCompare(b.displayName, 'es'));
  return {entries: finalEntries, rootMode};
}

export async function resolveBucketDir(
  rootHandle: FileSystemDirectoryHandle,
  bucket: 'wbfs' | 'games',
  create: boolean,
): Promise<FileSystemDirectoryHandle> {
  const lower = rootHandle.name.toLowerCase();
  if (lower === bucket) return rootHandle;
  return rootHandle.getDirectoryHandle(bucket, {create});
}

/**
 * Deletes an SD game entry either by removing its full folder or only its part files.
 */
export async function deleteSdGameEntry(
  rootHandle: FileSystemDirectoryHandle,
  entry: SDGameEntry,
  mode: 'full-folder' | 'parts-only',
): Promise<void> {
  const parentBucketHandle =
    entry.rootBucket === 'root'
      ? rootHandle
      : await resolveBucketDir(rootHandle, entry.rootBucket, false);

  if (mode === 'full-folder' && entry.folderName) {
    await parentBucketHandle.removeEntry(entry.folderName, {recursive: true});
    return;
  }

  const targetDir = entry.folderHandle ?? parentBucketHandle;
  for (const part of entry.parts) {
    await targetDir.removeEntry(part.name);
  }
}

/**
 * Standardizes an SD game entry's folder & file name into the loader-compliant structure.
 * Streams file contents to the new handle only when moving across directories, then removes originals.
 */
export async function standardizeSdGameEntry(options: {
  rootHandle: FileSystemDirectoryHandle;
  entry: SDGameEntry;
  splitPreset: SplitPreset;
  chunkSizeMiB: number;
  onProgress?: (written: number, total: number) => void;
}): Promise<void> {
  const {rootHandle, entry, splitPreset, chunkSizeMiB, onProgress} = options;
  if (entry.isStandardPath || !entry.parsed.gameId) return;

  const target = buildStandardSdPaths({
    consoleType: entry.consoleType,
    gameId: entry.parsed.gameId,
    title: entry.displayName,
    discNumber: entry.parsed.discNumber,
    totalSize: entry.totalSize,
    splitPreset,
  });

  const bucketDir = await resolveBucketDir(rootHandle, target.rootBucket, true);
  const destDir = await bucketDir.getDirectoryHandle(target.folderName, {create: true});

  const chunkSize = chunkSizeMiB * 1024 * 1024;
  let totalWritten = 0;

  // Move each existing part preserving split indices (or game.iso / disc2.iso for GC)
  const createdNames: string[] = [];
  try {
    for (let i = 0; i < entry.parts.length; i++) {
      const part: DiscPart = entry.parts[i];
      const srcFile = part.handle ? await part.handle.getFile() : part.file;
      if (!srcFile) throw new Error(`No se pudo leer la parte ${part.name}.`);

      const destName =
        entry.consoleType === 'gamecube'
          ? target.primaryFileName
          : `${entry.parsed.gameId.toUpperCase()}${part.partIndex === 0 ? '.wbfs' : `.wbf${part.partIndex}`}`;

      // Skip self-overwrite if exact same folder and filename
      if (entry.folderPath === target.folderPath && part.name === destName) {
        totalWritten += srcFile.size;
        onProgress?.(totalWritten, entry.totalSize);
        continue;
      }

      const destFileHandle = await destDir.getFileHandle(destName, {create: true});
      createdNames.push(destName);
      const writable = await destFileHandle.createWritable();
      try {
        let offset = 0;
        while (offset < srcFile.size) {
          const end = Math.min(srcFile.size, offset + chunkSize);
          const chunk = await srcFile.slice(offset, end).arrayBuffer();
          await writable.write(chunk);
          offset = end;
          totalWritten += chunk.byteLength;
          onProgress?.(totalWritten, entry.totalSize);
        }
        await writable.close();
      } catch (err) {
        await writable.abort().catch(() => {});
        throw err;
      }
    }
  } catch (err) {
    // Cleanup partially created files on error
    for (const name of createdNames) {
      await destDir.removeEntry(name).catch(() => {});
    }
    throw err;
  }

  // Delete original files/folder after successful copy
  if (entry.folderName && entry.folderPath !== target.folderPath) {
    const oldBucketDir =
      entry.rootBucket === 'root'
        ? rootHandle
        : await resolveBucketDir(rootHandle, entry.rootBucket, false);
    await oldBucketDir.removeEntry(entry.folderName, {recursive: true}).catch(() => {});
  } else if (entry.folderHandle) {
    for (const part of entry.parts) {
      const expectedName =
        entry.consoleType === 'gamecube'
          ? target.primaryFileName
          : `${entry.parsed.gameId.toUpperCase()}${part.partIndex === 0 ? '.wbfs' : `.wbf${part.partIndex}`}`;
      if (part.name !== expectedName) {
        await entry.folderHandle.removeEntry(part.name).catch(() => {});
      }
    }
  }
}

export async function prepareSdFolderStructure(
  rootHandle: FileSystemDirectoryHandle,
  loaderTarget: 'usbloader_gx' | 'wiiflow' = 'usbloader_gx',
): Promise<string[]> {
  const created: string[] = [];
  await ensureSubdirectory(rootHandle, ['wbfs']);
  created.push('wbfs/');
  await ensureSubdirectory(rootHandle, ['games']);
  created.push('games/');
  await ensureSubdirectory(rootHandle, ['apps']);
  created.push('apps/');

  if (loaderTarget === 'wiiflow') {
    await ensureSubdirectory(rootHandle, ['wiiflow', 'boxcovers']);
    created.push('wiiflow/boxcovers/');
  } else {
    await ensureSubdirectory(rootHandle, ['apps', 'usbloader_gx', 'images']);
    created.push('apps/usbloader_gx/images/');
  }
  return created;
}

export async function saveCoverImageToSd(options: {
  rootHandle: FileSystemDirectoryHandle;
  gameId: string;
  imageBlob: Blob;
  loaderTarget: 'usbloader_gx' | 'wiiflow';
}): Promise<string> {
  const {rootHandle, gameId, imageBlob, loaderTarget} = options;
  const cleanId = gameId.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!cleanId) {
    throw new Error('El juego no tiene un Game ID válido para nombrar la carátula.');
  }
  const segments =
    loaderTarget === 'wiiflow'
      ? ['wiiflow', 'boxcovers']
      : ['apps', 'usbloader_gx', 'images'];
  const coverDir = await ensureSubdirectory(rootHandle, segments);
  const fileName = `${cleanId}.png`;
  const fileHandle = await coverDir.getFileHandle(fileName, {create: true});
  const writable = await fileHandle.createWritable();
  try {
    await writable.write(imageBlob);
    await writable.close();
  } catch (err) {
    await writable.abort().catch(() => {});
    throw err;
  }
  return `${segments.join('/')}/${fileName}`;
}

export interface SdIntegrityIssue {
  entryId: string;
  gameId: string;
  title: string;
  reason: string;
}

export interface SdIntegrityReport {
  checkedCount: number;
  okCount: number;
  issues: SdIntegrityIssue[];
}

export async function verifySdEntriesIntegrity(
  entries: SDGameEntry[],
  onProgress?: (current: number, total: number, title: string) => void,
): Promise<SdIntegrityReport> {
  const issues: SdIntegrityIssue[] = [];
  let okCount = 0;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    onProgress?.(i + 1, entries.length, entry.displayName);

    if (entry.missingPartIndices.length > 0) {
      issues.push({
        entryId: entry.id,
        gameId: entry.parsed.gameId,
        title: entry.displayName,
        reason: `Faltan partes: ${entry.missingPartIndices.map((idx) => (idx === 0 ? '.wbfs' : `.wbf${idx}`)).join(', ')}.`,
      });
      continue;
    }

    const primary = entry.parts.find((p) => p.partIndex === 0);
    if (!primary || !primary.handle) {
      issues.push({
        entryId: entry.id,
        gameId: entry.parsed.gameId,
        title: entry.displayName,
        reason: 'No se encontró el archivo principal para verificar la cabecera.',
      });
      continue;
    }

    try {
      const file = await primary.handle.getFile();
      if (file.size < 0x400) {
        issues.push({
          entryId: entry.id,
          gameId: entry.parsed.gameId,
          title: entry.displayName,
          reason: `Archivo truncado (${file.size} bytes).`,
        });
        continue;
      }

      const fresh = await parseDiscHeaderFromFile(file);
      if (!fresh.valid) {
        issues.push({
          entryId: entry.id,
          gameId: entry.parsed.gameId,
          title: entry.displayName,
          reason: fresh.validationErrors[0] ?? 'Cabecera binaria inválida o corrupta.',
        });
        continue;
      }

      if (fresh.format === 'wbfs' && fresh.wbfsDetails) {
        const expectedMinBytes = fresh.wbfsDetails.hdSectorCount * fresh.wbfsDetails.hdSectorSize;
        if (expectedMinBytes > 0 && entry.totalSize < expectedMinBytes) {
          issues.push({
            entryId: entry.id,
            gameId: fresh.gameId,
            title: entry.displayName,
            reason: `Posible WBFS truncado: la cabecera declara ${Math.round(expectedMinBytes / 1048576)} MiB pero hay ${Math.round(entry.totalSize / 1048576)} MiB en la SD.`,
          });
          continue;
        }
      }

      okCount++;
    } catch {
      issues.push({
        entryId: entry.id,
        gameId: entry.parsed.gameId,
        title: entry.displayName,
        reason: 'No se pudo leer el archivo desde la unidad SD/USB.',
      });
    }
  }

  return {checkedCount: entries.length, okCount, issues};
}

