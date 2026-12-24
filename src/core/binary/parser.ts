import type {
  CompressedHeaderDetails,
  DiscPart,
  GameStatus,
  ParsedDiscInfo,
  SplitPreset,
  WbfsHeaderDetails,
} from '../../types/domain.ts';
import {
  GC_MAGIC,
  GCZ_MAGIC_LE,
  HEADER_READ_BYTES,
  RVZ_SIGNATURE,
  WIA_SIGNATURE,
  WII_MAGIC,
  WBFS_SIGNATURE,
  getRegionFromGameId,
  getSplitLimitBytes,
  isWbfsSplitPartExtension,
  toHex,
} from './constants.ts';
import {readGczDiscHeaderBytes} from './gczDecoder.ts';
import {WII_DUAL_LAYER_THRESHOLD} from './wbfsWriter.ts';
import {parseWiiPartitionTableFromFile} from './wiiPartitions.ts';

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  if (offset + length > bytes.length) return '';
  let out = '';
  for (let i = 0; i < length; i++) {
    const b = bytes[offset + i];
    out += b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : b === 0 ? '\0' : '.';
  }
  return out;
}

function readRawString(bytes: Uint8Array, offset: number, length: number): string {
  if (offset >= bytes.length) return '';
  const end = Math.min(bytes.length, offset + length);
  let out = '';
  for (let i = offset; i < end; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

function readNullTerminatedTitle(bytes: Uint8Array, offset: number, maxLength: number): string {
  if (offset >= bytes.length) return '';
  const end = Math.min(bytes.length, offset + maxLength);
  const slice: number[] = [];
  for (let i = offset; i < end; i++) {
    const b = bytes[i];
    if (b === 0) break;
    slice.push(b);
  }
  if (slice.length === 0) return '';
  try {
    const text = new TextDecoder('utf-8', {fatal: false}).decode(new Uint8Array(slice));
    return text.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim();
  } catch {
    return slice.map((b) => (b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : ' ')).join('').trim();
  }
}

export function isValidGameId(gameId: string): boolean {
  return /^[A-Z0-9]{6}$/.test(gameId);
}

export function extractGameIdFromName(name: string): string | null {
  if (!name) return null;
  const bracketMatch = name.match(/\[([A-Za-z0-9]{6})\]/);
  if (bracketMatch) {
    return bracketMatch[1].toUpperCase();
  }
  const stem = name.replace(/\.[^.]+$/, '').trim();
  if (/^[A-Za-z0-9]{6}$/.test(stem)) {
    return stem.toUpperCase();
  }
  const prefixMatch = stem.match(/^([A-Za-z0-9]{6})(?:[\s_.-]|$)/);
  if (prefixMatch && /[A-Z]/i.test(prefixMatch[1]) && /[A-Z0-9]/i.test(prefixMatch[1])) {
    return prefixMatch[1].toUpperCase();
  }
  return null;
}

function getExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot >= 0 ? fileName.slice(dot).toLowerCase() : '';
}

function readU64BE(view: DataView, offset: number): number {
  if (offset + 8 > view.byteLength) return 0;
  const hi = view.getUint32(offset, false);
  const lo = view.getUint32(offset + 4, false);
  return hi * 0x100000000 + lo;
}

function readU64LE(view: DataView, offset: number): number {
  if (offset + 8 > view.byteLength) return 0;
  const lo = view.getUint32(offset, true);
  const hi = view.getUint32(offset + 4, true);
  return hi * 0x100000000 + lo;
}

function buildInvalidResult(
  fileName: string,
  errors: string[],
  partial?: Partial<ParsedDiscInfo>,
): ParsedDiscInfo {
  const filenameGameId = extractGameIdFromName(fileName);
  return {
    format: partial?.format ?? 'unknown',
    consoleType: partial?.consoleType ?? 'unknown',
    valid: false,
    gameId: partial?.gameId ?? '',
    discNumber: partial?.discNumber ?? 0,
    internalTitle: partial?.internalTitle ?? '',
    magicOffsetHex: partial?.magicOffsetHex ?? '0x00',
    magicExpectedHex: partial?.magicExpectedHex ?? '—',
    magicActualHex: partial?.magicActualHex ?? '—',
    region: getRegionFromGameId(partial?.gameId ?? filenameGameId ?? ''),
    filenameGameId,
    hasIdMismatch: false,
    validationErrors: errors,
    wbfsDetails: partial?.wbfsDetails,
    compressedDetails: partial?.compressedDetails,
  };
}

/**
 * Pure binary header parser for Wii ISO, GameCube ISO/GCM, standalone WBFS, RVZ, WIA, and GCZ.
 * Accepts an ArrayBuffer containing only the initial header bytes (e.g. first 16 KiB).
 */
export function parseDiscHeaderBuffer(buffer: ArrayBuffer, fileName: string): ParsedDiscInfo {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const ext = getExtension(fileName);
  const filenameGameId = extractGameIdFromName(fileName);

  if (bytes.length < 0x20) {
    return buildInvalidResult(fileName, [
      `Archivo demasiado pequeño para contener una cabecera válida (${bytes.length} bytes).`,
    ]);
  }

  const sig4 = readRawString(bytes, 0, 4);

  // 1. Check WBFS container signature ("WBFS")
  if (sig4 === WBFS_SIGNATURE || ext === '.wbfs') {
    if (sig4 !== WBFS_SIGNATURE) {
      return buildInvalidResult(fileName, [
        `Se esperaba firma ASCII "WBFS" en 0x00, pero se encontró "${readAscii(bytes, 0, 4)}".`,
      ], {
        format: 'wbfs',
        consoleType: 'wii',
        magicOffsetHex: '0x00',
        magicExpectedHex: '0x57424653 ("WBFS")',
        magicActualHex: toHex(view.getUint32(0, false)),
      });
    }

    const hdSectorCount = view.getUint32(0x04, false);
    const hdSectorSizeShift = bytes[0x08];
    const wbfsSectorSizeShift = bytes[0x09];

    if (hdSectorSizeShift < 7 || hdSectorSizeShift > 16) {
      return buildInvalidResult(fileName, [
        `Valor hd_sec_sz_s inválido (${hdSectorSizeShift}). Debe estar entre 7 y 16.`,
      ], {
        format: 'wbfs',
        consoleType: 'wii',
        magicOffsetHex: '0x08',
        magicExpectedHex: '7..16',
        magicActualHex: toHex(hdSectorSizeShift, 2),
      });
    }

    const hdSectorSize = 1 << hdSectorSizeShift;
    const wbfsSectorSize = wbfsSectorSizeShift >= 16 && wbfsSectorSizeShift <= 30 ? 1 << wbfsSectorSizeShift : 0;
    const maxDiscTableEntries = Math.max(0, Math.min(hdSectorSize - 0x0c, bytes.length - 0x0c, 500));
    let discCount = 0;
    for (let i = 0; i < maxDiscTableEntries; i++) {
      if (bytes[0x0c + i] === 1) discCount++;
    }
    const isMultiGame = discCount > 1;
    const discHeaderOffset = hdSectorSize;

    const wbfsDetails: WbfsHeaderDetails = {
      hdSectorSizeShift,
      hdSectorSize,
      wbfsSectorSizeShift,
      wbfsSectorSize,
      hdSectorCount,
      discCount,
      isMultiGame,
      discHeaderOffset,
    };

    if (bytes.length < discHeaderOffset + 0x60) {
      return buildInvalidResult(fileName, [
        `La cabecera del disco dentro del WBFS en ${toHex(discHeaderOffset, 4)} está truncada.`,
      ], {
        format: 'wbfs',
        consoleType: 'wii',
        wbfsDetails,
      });
    }

    const gameId = readAscii(bytes, discHeaderOffset + 0x00, 6).replace(/\0/g, '').toUpperCase();
    const discNumber = bytes[discHeaderOffset + 0x06];
    const magic = view.getUint32(discHeaderOffset + 0x18, false);
    const internalTitle = readNullTerminatedTitle(bytes, discHeaderOffset + 0x20, 64);
    const errors: string[] = [];

    if (magic !== WII_MAGIC) {
      errors.push(
        `Magic word de Wii incorrecto en ${toHex(discHeaderOffset + 0x18, 4)}: ${toHex(magic)} (esperado ${toHex(WII_MAGIC)}).`,
      );
    }
    if (!isValidGameId(gameId)) {
      errors.push(`Game ID interno inválido: "${gameId || 'vacío'}".`);
    }
    if (isMultiGame) {
      errors.push(`Este archivo WBFS contiene ${discCount} discos (multijuego). Los loaders estándar prefieren 1 juego por archivo.`);
    }

    const hasIdMismatch = Boolean(filenameGameId && isValidGameId(gameId) && filenameGameId !== gameId);

    return {
      format: 'wbfs',
      consoleType: 'wii',
      valid: magic === WII_MAGIC && isValidGameId(gameId),
      gameId,
      discNumber,
      internalTitle,
      magicOffsetHex: toHex(discHeaderOffset + 0x18, 4),
      magicExpectedHex: toHex(WII_MAGIC),
      magicActualHex: toHex(magic),
      region: getRegionFromGameId(gameId),
      filenameGameId,
      hasIdMismatch,
      validationErrors: errors,
      wbfsDetails,
    };
  }

  // 2. Check Dolphin RVZ / WIA containers
  if (sig4 === RVZ_SIGNATURE || sig4 === WIA_SIGNATURE || ext === '.rvz' || ext === '.wia') {
    const isRvz = sig4 === RVZ_SIGNATURE || (sig4 !== WIA_SIGNATURE && ext === '.rvz');
    const format = isRvz ? 'rvz' : 'wia';
    const expectedSig = isRvz ? RVZ_SIGNATURE : WIA_SIGNATURE;
    const expectedHex = isRvz ? '0x52565A01 ("RVZ\\x01")' : '0x57494101 ("WIA\\x01")';

    if (sig4 !== expectedSig) {
      return buildInvalidResult(fileName, [
        `Firma mágica ${format.toUpperCase()} no encontrada en 0x00.`,
      ], {
        format,
        consoleType: 'unknown',
        magicOffsetHex: '0x00',
        magicExpectedHex: expectedHex,
        magicActualHex: toHex(view.getUint32(0, false)),
      });
    }

    const versionRaw = bytes.length >= 0x08 ? view.getUint32(0x04, false) : 0;
    const versionMaj = (versionRaw >>> 24) & 0xff;
    const versionMin = (versionRaw >>> 16) & 0xff;
    // Exact Dolphin wia_file_head_t offsets: 0x24 = iso_file_size (u64 BE), 0x2C = wia_file_size (u64 BE)
    const isoFileSize = bytes.length >= 0x2c ? readU64BE(view, 0x24) : undefined;
    const wiaFileSize = bytes.length >= 0x34 ? readU64BE(view, 0x2c) : undefined;
    // Exact Dolphin wia_disc_t offsets: 0x48 = disc_type, 0x4C = compression, 0x50 = compr_level, 0x54 = chunk_size, 0x58 = dhead[0x80]
    let consoleType: 'gamecube' | 'wii' | 'unknown' = 'unknown';
    let gameId = '';
    let discNumber = 0;
    let internalTitle = '';
    let compressionMethod: string | undefined;
    let compressionLevel: number | undefined;
    let chunkSize: number | undefined;

    if (bytes.length >= 0x58) {
      const discType = view.getUint32(0x48, false);
      if (discType === 1) consoleType = 'gamecube';
      else if (discType === 2) consoleType = 'wii';

      const compCode = view.getUint32(0x4c, false);
      const compNames: Record<number, string> = {
        0: 'NONE (sin comprimir)',
        1: 'PURGE (WIA)',
        2: 'BZIP2',
        3: 'LZMA',
        4: 'LZMA2',
        5: 'Zstandard (Zstd)',
      };
      compressionMethod = compNames[compCode] ?? `Desconocido (${compCode})`;
      compressionLevel = isRvz ? view.getInt32(0x50, false) : view.getUint32(0x50, false);
      chunkSize = view.getUint32(0x54, false);
    }

    if (bytes.length >= 0x58 + 0x60) {
      const candidateId = readAscii(bytes, 0x58, 6).replace(/\0/g, '').toUpperCase();
      const wiiCheck = view.getUint32(0x58 + 0x18, false);
      const gcCheck = view.getUint32(0x58 + 0x1c, false);
      if (isValidGameId(candidateId) && (wiiCheck === WII_MAGIC || gcCheck === GC_MAGIC)) {
        gameId = candidateId;
        discNumber = bytes[0x58 + 0x06];
        internalTitle = readNullTerminatedTitle(bytes, 0x58 + 0x20, 64);
        if (wiiCheck === WII_MAGIC) consoleType = 'wii';
        if (gcCheck === GC_MAGIC) consoleType = 'gamecube';
      }
    }

    const compressedDetails: CompressedHeaderDetails = {
      containerVersion: `${versionMaj}.${versionMin}`,
      magicText: isRvz ? 'RVZ\\x01' : 'WIA\\x01',
      subType: consoleType,
      uncompressedDataSize: isoFileSize && isoFileSize > 0 ? isoFileSize : undefined,
      wiaFileSize: wiaFileSize && wiaFileSize > 0 ? wiaFileSize : undefined,
      compressionMethod,
      compressionLevel,
      blockSize: chunkSize && chunkSize > 0 ? chunkSize : undefined,
    };

    const effectiveId = gameId || filenameGameId || '';
    const hasIdMismatch = Boolean(gameId && filenameGameId && gameId !== filenameGameId);

    return {
      format,
      consoleType,
      valid: true,
      gameId: effectiveId,
      discNumber,
      internalTitle,
      magicOffsetHex: '0x00',
      magicExpectedHex: expectedHex,
      magicActualHex: toHex(view.getUint32(0, false)),
      region: getRegionFromGameId(effectiveId),
      filenameGameId,
      hasIdMismatch,
      validationErrors: [],
      compressedDetails,
    };
  }

  // 3. Check Dolphin GCZ compressed format (magic 0xB10BC001 little-endian)
  const gczMagicLE = view.getUint32(0x00, true);
  if (gczMagicLE === GCZ_MAGIC_LE || ext === '.gcz') {
    if (gczMagicLE !== GCZ_MAGIC_LE) {
      return buildInvalidResult(fileName, [
        `Firma mágica GCZ incorrecta en 0x00: ${toHex(gczMagicLE)} (esperado ${toHex(GCZ_MAGIC_LE)} little-endian).`,
      ], {
        format: 'gcz',
        consoleType: 'unknown',
        magicOffsetHex: '0x00',
        magicExpectedHex: toHex(GCZ_MAGIC_LE),
        magicActualHex: toHex(gczMagicLE),
      });
    }

    const subTypeVal = bytes.length >= 0x08 ? view.getUint32(0x04, true) : 0xffffffff;
    const subType: 'gamecube' | 'wii' | 'unknown' =
      subTypeVal === 0 ? 'gamecube' : subTypeVal === 1 ? 'wii' : 'unknown';
    const compressedDataSize = bytes.length >= 0x10 ? readU64LE(view, 0x08) : undefined;
    const uncompressedDataSize = bytes.length >= 0x18 ? readU64LE(view, 0x10) : undefined;
    const blockSize = bytes.length >= 0x1c ? view.getUint32(0x18, true) : undefined;
    const numBlocks = bytes.length >= 0x20 ? view.getUint32(0x1c, true) : undefined;

    const compressedDetails: CompressedHeaderDetails = {
      containerVersion: 'GCZ',
      magicText: '0xB10BC001 (LE)',
      subType,
      compressedDataSize,
      uncompressedDataSize,
      blockSize,
      numBlocks,
    };

    return {
      format: 'gcz',
      consoleType: subType,
      valid: true,
      gameId: filenameGameId ?? '',
      discNumber: 0,
      internalTitle: '',
      magicOffsetHex: '0x00',
      magicExpectedHex: toHex(GCZ_MAGIC_LE),
      magicActualHex: toHex(gczMagicLE),
      region: getRegionFromGameId(filenameGameId ?? ''),
      filenameGameId,
      hasIdMismatch: false,
      validationErrors: [],
      compressedDetails,
    };
  }

  // 4. Check Wii ISO (magic 0x5D1C9EA3 at 0x18) & GameCube ISO/GCM (magic 0xC2339F3D at 0x1C)
  const wiiMagic = view.getUint32(0x18, false);
  const gcMagic = view.getUint32(0x1c, false);

  if (wiiMagic === WII_MAGIC) {
    const gameId = readAscii(bytes, 0x00, 6).replace(/\0/g, '').toUpperCase();
    const discNumber = bytes[0x06];
    const internalTitle = readNullTerminatedTitle(bytes, 0x20, 64);
    const errors: string[] = [];
    if (!isValidGameId(gameId)) {
      errors.push(`Game ID interno inválido: "${gameId || 'vacío'}".`);
    }
    const hasIdMismatch = Boolean(filenameGameId && isValidGameId(gameId) && filenameGameId !== gameId);

    return {
      format: 'wii-iso',
      consoleType: 'wii',
      valid: errors.length === 0,
      gameId,
      discNumber,
      internalTitle,
      magicOffsetHex: '0x18',
      magicExpectedHex: toHex(WII_MAGIC),
      magicActualHex: toHex(wiiMagic),
      region: getRegionFromGameId(gameId),
      filenameGameId,
      hasIdMismatch,
      validationErrors: errors,
    };
  }

  if (gcMagic === GC_MAGIC) {
    const gameId = readAscii(bytes, 0x00, 6).replace(/\0/g, '').toUpperCase();
    const discNumber = bytes[0x06];
    const internalTitle = readNullTerminatedTitle(bytes, 0x20, 0x3e0);
    const errors: string[] = [];
    if (!isValidGameId(gameId)) {
      errors.push(`Game ID interno inválido: "${gameId || 'vacío'}".`);
    }
    const hasIdMismatch = Boolean(filenameGameId && isValidGameId(gameId) && filenameGameId !== gameId);

    return {
      format: 'gc-iso',
      consoleType: 'gamecube',
      valid: errors.length === 0,
      gameId,
      discNumber,
      internalTitle,
      magicOffsetHex: '0x1C',
      magicExpectedHex: toHex(GC_MAGIC),
      magicActualHex: toHex(gcMagic),
      region: getRegionFromGameId(gameId),
      filenameGameId,
      hasIdMismatch,
      validationErrors: errors,
    };
  }

  return buildInvalidResult(fileName, [
    `Magic bytes no reconocidos. Wii (0x18): ${toHex(wiiMagic)}, GameCube (0x1C): ${toHex(gcMagic)}.`,
  ], {
    magicOffsetHex: '0x18 / 0x1C',
    magicExpectedHex: `${toHex(WII_MAGIC)} | ${toHex(GC_MAGIC)}`,
    magicActualHex: `${toHex(wiiMagic)} | ${toHex(gcMagic)}`,
  });
}

/**
 * Inspects a File safely by reading only the initial HEADER_READ_BYTES via File.slice().
 * Never loads the entire game file into memory.
 */
export async function parseDiscHeaderFromFile(file: File): Promise<ParsedDiscInfo> {
  const end = Math.min(file.size, HEADER_READ_BYTES);
  const buffer = await file.slice(0, end).arrayBuffer();
  const baseInfo = parseDiscHeaderBuffer(buffer, file.name);

  if (baseInfo.format === 'wii-iso' && baseInfo.valid) {
    const wiiPartitions = await parseWiiPartitionTableFromFile(file).catch(() => undefined);
    return {
      ...baseInfo,
      isDualLayer: file.size > WII_DUAL_LAYER_THRESHOLD,
      wiiPartitions: wiiPartitions?.found ? wiiPartitions : undefined,
    };
  }

  if (baseInfo.format === 'wbfs' && baseInfo.wbfsDetails) {
    const isDualLayer = file.size > WII_DUAL_LAYER_THRESHOLD || baseInfo.wbfsDetails.wbfsSectorSizeShift >= 22;
    return {
      ...baseInfo,
      isDualLayer,
      wbfsDetails: {...baseInfo.wbfsDetails, isDualLayer},
    };
  }

  // Real block-0 decompression for GCZ so the inspector reads authentic internal Game ID & title
  if (baseInfo.format === 'gcz' && baseInfo.valid) {
    const block0 = await readGczDiscHeaderBytes(file);
    if (block0 && block0.length >= 0x40) {
      const innerBuf = block0.slice(0, Math.min(block0.length, HEADER_READ_BYTES)).buffer;
      const inner = parseDiscHeaderBuffer(innerBuf, file.name);
      if (inner.valid) {
        const uncompressedSize = baseInfo.compressedDetails?.uncompressedDataSize ?? 0;
        const isDualLayer = inner.consoleType === 'wii' && uncompressedSize > WII_DUAL_LAYER_THRESHOLD;
        return {
          ...inner,
          format: 'gcz',
          compressedDetails: baseInfo.compressedDetails,
          isDualLayer,
        };
      }
    }
  }

  return baseInfo;
}

/**
 * Detects missing split indices among a list of WBFS parts.
 * E.g. [0, 2] -> missing [1]. [1, 2] -> missing [0].
 */
export function findMissingPartIndices(parts: DiscPart[]): number[] {
  if (parts.length === 0) return [];
  const present = new Set(parts.map((p) => p.partIndex));
  const maxIndex = Math.max(...parts.map((p) => p.partIndex));
  const missing: number[] = [];
  for (let i = 0; i <= maxIndex; i++) {
    if (!present.has(i)) {
      missing.push(i);
    }
  }
  return missing;
}

/**
 * Groups standalone .wbfs and continuation files (.wbf1, .wbf2...) by base name & directory.
 */
export interface GroupedFileEntry {
  groupKey: string;
  primaryPart: DiscPart | null;
  parts: DiscPart[];
  missingPartIndices: number[];
  totalSize: number;
}

export function groupWbfsParts(
  items: Array<{name: string; size: number; directoryKey?: string; file?: File; handle?: FileSystemFileHandle; relativePath?: string}>,
): GroupedFileEntry[] {
  const groups = new Map<string, DiscPart[]>();

  for (const item of items) {
    const dir = item.directoryKey ?? '';
    const partInfo = isWbfsSplitPartExtension(item.name);
    if (partInfo.isPart) {
      const key = `${dir}::wbfs::${partInfo.baseName.toLowerCase()}`;
      const list = groups.get(key) ?? [];
      list.push({
        name: item.name,
        size: item.size,
        partIndex: partInfo.index,
        file: item.file,
        handle: item.handle,
        relativePath: item.relativePath,
      });
      groups.set(key, list);
    } else {
      const key = `${dir}::single::${item.name.toLowerCase()}`;
      groups.set(key, [
        {
          name: item.name,
          size: item.size,
          partIndex: 0,
          file: item.file,
          handle: item.handle,
          relativePath: item.relativePath,
        },
      ]);
    }
  }

  const results: GroupedFileEntry[] = [];
  for (const [groupKey, parts] of groups.entries()) {
    const sorted = [...parts].sort((a, b) => a.partIndex - b.partIndex);
    const missingPartIndices = findMissingPartIndices(sorted);
    const primaryPart = sorted.find((p) => p.partIndex === 0) ?? null;
    const totalSize = sorted.reduce((acc, p) => acc + p.size, 0);
    results.push({
      groupKey,
      primaryPart,
      parts: sorted,
      missingPartIndices,
      totalSize,
    });
  }
  return results;
}

export function computeGameStatuses(options: {
  parsed: ParsedDiscInfo;
  totalSize: number;
  parts: DiscPart[];
  missingPartIndices: number[];
  splitPreset: SplitPreset;
  isDuplicate?: boolean;
}): {statuses: GameStatus[]; primaryStatus: GameStatus} {
  const {parsed, totalSize, parts, missingPartIndices, splitPreset, isDuplicate} = options;
  const statuses: GameStatus[] = [];

  if (missingPartIndices.length > 0) {
    statuses.push('missing-part');
  }
  if (!parsed.valid) {
    statuses.push('invalid');
  }
  if (parsed.format === 'wii-iso' || parsed.format === 'gcz') {
    statuses.push('ready-convert');
  } else if (parsed.format === 'rvz' || parsed.format === 'wia') {
    statuses.push('needs-conversion');
  }
  if (parsed.hasIdMismatch) {
    statuses.push('id-mismatch');
  }
  if (isDuplicate) {
    statuses.push('duplicate');
  }

  const limit = getSplitLimitBytes(splitPreset);
  const largestPart = parts.reduce((max, p) => Math.max(max, p.size), 0);
  const needsSplit =
    parsed.valid &&
    parsed.format === 'wbfs' &&
    (largestPart > limit || (parts.length === 1 && totalSize > limit));

  if (needsSplit) {
    statuses.push('needs-split');
  }

  if (statuses.length === 0) {
    statuses.push('ready');
  }

  // Primary status precedence for single-badge display
  const priority: GameStatus[] = [
    'invalid',
    'missing-part',
    'needs-conversion',
    'duplicate',
    'id-mismatch',
    'needs-split',
    'ready-convert',
    'ready',
  ];
  const primaryStatus = priority.find((s) => statuses.includes(s)) ?? 'ready';
  return {statuses, primaryStatus};
}

export function getFormatLabel(format: ParsedDiscInfo['format']): string {
  switch (format) {
    case 'wbfs':
      return 'WBFS';
    case 'wii-iso':
      return 'Wii ISO';
    case 'gc-iso':
      return 'GC ISO';
    case 'rvz':
      return 'RVZ';
    case 'wia':
      return 'WIA';
    case 'gcz':
      return 'GCZ';
    default:
      return 'DESCONOCIDO';
  }
}

export function getStatusLabel(status: GameStatus): string {
  switch (status) {
    case 'ready':
      return 'Listo para copiar';
    case 'ready-convert':
      return 'Listo (conversión nativa)';
    case 'needs-split':
      return 'Requiere división FAT32';
    case 'needs-conversion':
      return 'Requiere módulo WASM';
    case 'missing-part':
      return 'Parte faltante';
    case 'invalid':
      return 'Archivo inválido / corrupto';
    case 'duplicate':
      return 'Duplicado';
    case 'id-mismatch':
      return 'Discrepancia ID';
  }
}

export function getStatusBadgeClass(status: GameStatus): string {
  switch (status) {
    case 'ready':
    case 'ready-convert':
      return 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-950 border border-transparent';
    case 'needs-split':
      return 'border border-neutral-200 bg-neutral-50 text-neutral-700 dark:border-neutral-700 dark:bg-neutral-800/80 dark:text-neutral-300';
    case 'needs-conversion':
    case 'missing-part':
    case 'duplicate':
    case 'id-mismatch':
    case 'invalid':
      return 'border border-dashed border-neutral-400 bg-neutral-100/70 text-neutral-800 dark:border-neutral-600 dark:bg-neutral-800/60 dark:text-neutral-200';
  }
}
