import {useCallback, useEffect, useState} from 'react';
import type {AppSettings, HashResult, LocalGameEntry} from '../types/domain.ts';
import {SUPPORTED_EXTENSIONS, isWbfsSplitPartExtension} from '../core/binary/constants.ts';
import {
  computeGameStatuses,
  groupWbfsParts,
  parseDiscHeaderFromFile,
} from '../core/binary/parser.ts';
import {buildStandardSdPaths, resolveGameTitle} from '../core/naming/paths.ts';

interface FileSystemEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath?: string;
  file?: (cb: (f: File) => void, err?: (e: unknown) => void) => void;
  createReader?: () => {
    readEntries: (cb: (entries: FileSystemEntryLike[]) => void, err?: (e: unknown) => void) => void;
  };
}

async function readDroppedEntries(dataTransfer: DataTransfer): Promise<File[]> {
  const files: File[] = [];
  const items = Array.from(dataTransfer.items ?? []);
  const webkitEntries = items
    .map((item) => item.webkitGetAsEntry?.() as FileSystemEntryLike | null | undefined)
    .filter((e): e is FileSystemEntryLike => Boolean(e));

  if (webkitEntries.length === 0) {
    return Array.from(dataTransfer.files ?? []);
  }

  async function walk(entry: FileSystemEntryLike): Promise<void> {
    if (entry.isFile && entry.file) {
      await new Promise<void>((resolve) => {
        entry.file!(
          (f) => {
            files.push(f);
            resolve();
          },
          () => resolve(),
        );
      });
    } else if (entry.isDirectory && entry.createReader) {
      const reader = entry.createReader();
      let batch: FileSystemEntryLike[] = [];
      do {
        batch = await new Promise<FileSystemEntryLike[]>((resolve) => {
          reader.readEntries(
            (entries) => resolve(entries),
            () => resolve([]),
          );
        });
        for (const child of batch) {
          await walk(child);
        }
      } while (batch.length > 0);
    }
  }

  for (const entry of webkitEntries) {
    await walk(entry);
  }
  return files;
}

function isSupportedGameFile(fileName: string): boolean {
  if (isWbfsSplitPartExtension(fileName).isPart) return true;
  const dot = fileName.lastIndexOf('.');
  const ext = dot >= 0 ? fileName.slice(dot).toLowerCase() : '';
  return SUPPORTED_EXTENSIONS.has(ext);
}

export function useLocalLibrary(options: {
  gameTdbMap: Map<string, string>;
  settings: AppSettings;
}) {
  const {gameTdbMap, settings} = options;
  const [entries, setEntries] = useState<LocalGameEntry[]>([]);
  const [isParsing, setIsParsing] = useState(false);

  // Recompute display titles, proposed SD paths, and status badges whenever GameTDB or settings change
  useEffect(() => {
    setEntries((prev) =>
      prev.map((entry) => {
        const displayName = resolveGameTitle({
          parsed: entry.parsed,
          sourceFileName: entry.sourceName,
          gameTdbMap,
          priority: settings.namePriority,
        });
        const target = buildStandardSdPaths({
          consoleType: entry.parsed.consoleType,
          gameId: entry.parsed.gameId || entry.parsed.filenameGameId || 'UNKN00',
          title: displayName,
          discNumber: entry.parsed.discNumber,
          totalSize: entry.totalSize,
          splitPreset: settings.splitPreset,
        });
        const {statuses, primaryStatus} = computeGameStatuses({
          parsed: entry.parsed,
          totalSize: entry.totalSize,
          parts: entry.parts,
          missingPartIndices: entry.missingPartIndices,
          splitPreset: settings.splitPreset,
        });
        return {
          ...entry,
          displayName,
          proposedSdPath: target.primaryFullPath,
          statuses,
          primaryStatus,
        };
      }),
    );
  }, [gameTdbMap, settings.namePriority, settings.splitPreset]);

  const addFiles = useCallback(
    async (incoming: File[]) => {
      const relevant = incoming.filter((f) => isSupportedGameFile(f.name));
      if (relevant.length === 0) return 0;

      setIsParsing(true);
      try {
        const grouped = groupWbfsParts(
          relevant.map((f) => {
            const rel = (f as File & {webkitRelativePath?: string}).webkitRelativePath || '';
            const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
            return {
              name: f.name,
              size: f.size,
              directoryKey: dir,
              file: f,
              relativePath: rel || f.name,
            };
          }),
        );

        const created: LocalGameEntry[] = [];
        for (const grp of grouped) {
          const primaryFile = grp.primaryPart?.file ?? grp.parts[0]?.file;
          if (!primaryFile) continue;

          let parsed = await parseDiscHeaderFromFile(primaryFile);
          if (!grp.primaryPart && grp.missingPartIndices.includes(0)) {
            parsed = {
              ...parsed,
              valid: false,
              format: 'wbfs',
              consoleType: 'wii',
              validationErrors: [
                'Falta la parte principal (.wbfs) para leer la cabecera del juego.',
              ],
            };
          }

          const displayName = resolveGameTitle({
            parsed,
            sourceFileName: primaryFile.name,
            gameTdbMap,
            priority: settings.namePriority,
          });

          const target = buildStandardSdPaths({
            consoleType: parsed.consoleType,
            gameId: parsed.gameId || parsed.filenameGameId || 'UNKN00',
            title: displayName,
            discNumber: parsed.discNumber,
            totalSize: grp.totalSize,
            splitPreset: settings.splitPreset,
          });

          const {statuses, primaryStatus} = computeGameStatuses({
            parsed,
            totalSize: grp.totalSize,
            parts: grp.parts,
            missingPartIndices: grp.missingPartIndices,
            splitPreset: settings.splitPreset,
          });

          created.push({
            id: `local-${primaryFile.name}-${primaryFile.size}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            displayName,
            sourceName: primaryFile.name,
            parsed,
            parts: grp.parts,
            missingPartIndices: grp.missingPartIndices,
            totalSize: grp.totalSize,
            statuses,
            primaryStatus,
            proposedSdPath: target.primaryFullPath,
            addedAt: Date.now(),
          });
        }

        setEntries((prev) => {
          const existingKeys = new Set(prev.map((e) => `${e.sourceName}::${e.totalSize}`));
          const unique = created.filter((c) => !existingKeys.has(`${c.sourceName}::${c.totalSize}`));
          return [...prev, ...unique];
        });
        return created.length;
      } finally {
        setIsParsing(false);
      }
    },
    [gameTdbMap, settings.namePriority, settings.splitPreset],
  );

  const handleDrop = useCallback(
    async (dataTransfer: DataTransfer) => {
      const files = await readDroppedEntries(dataTransfer);
      return addFiles(files);
    },
    [addFiles],
  );

  const removeEntry = useCallback((id: string) => {
    setEntries((prev) => prev.filter((e) => e.id !== id));
  }, []);

  const clearAll = useCallback(() => {
    setEntries([]);
  }, []);

  const attachHash = useCallback((id: string, hash: HashResult) => {
    setEntries((prev) => prev.map((e) => (e.id === id ? {...e, lastHash: hash} : e)));
  }, []);

  return {
    entries,
    isParsing,
    addFiles,
    handleDrop,
    removeEntry,
    clearAll,
    attachHash,
  };
}
