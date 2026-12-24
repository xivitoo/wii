import {useCallback, useEffect, useRef, useState} from 'react';
import type {
  AppSettings,
  HashResult,
  OperationHistoryEntry,
  SDGameEntry,
} from '../types/domain.ts';
import {
  deleteSdGameEntry,
  ensurePermission,
  prepareSdFolderStructure,
  saveCoverImageToSd,
  scanSdLibrary,
  standardizeSdGameEntry,
  translateFsError,
  verifySdEntriesIntegrity,
  type SdIntegrityReport,
} from '../core/fs/sdAdapter.ts';
import {addHistoryEntry} from '../db/indexedDb.ts';

export function useSDLibrary(options: {
  gameTdbMap: Map<string, string>;
  settings: AppSettings;
  onHistoryAdded: (entry: OperationHistoryEntry) => void;
}) {
  const {gameTdbMap, settings, onHistoryAdded} = options;
  const [rootHandle, setRootHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [rootMode, setRootMode] = useState<'root' | 'wbfs' | 'games'>('root');
  const [entries, setEntries] = useState<SDGameEntry[]>([]);
  const [isScanning, setIsScanning] = useState(false);
  const [scanStatus, setScanStatus] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isMutating, setIsMutating] = useState(false);
  const [integrityReport, setIntegrityReport] = useState<SdIntegrityReport | null>(null);

  const gameTdbRef = useRef(gameTdbMap);
  const settingsRef = useRef(settings);
  gameTdbRef.current = gameTdbMap;
  settingsRef.current = settings;

  const performScan = useCallback(async (handle: FileSystemDirectoryHandle) => {
    setIsScanning(true);
    setErrorMessage(null);
    setScanStatus('Iniciando escaneo...');
    try {
      const result = await scanSdLibrary({
        rootHandle: handle,
        gameTdbMap: gameTdbRef.current,
        namePriority: settingsRef.current.namePriority,
        splitPreset: settingsRef.current.splitPreset,
        onProgress: (count, currentName) => {
          setScanStatus(`Escaneando ${count} archivo${count === 1 ? '' : 's'}: ${currentName}`);
        },
      });
      setEntries(result.entries);
      setRootMode(result.rootMode);
      setSelectedIds(new Set());
    } catch (err) {
      setErrorMessage(translateFsError(err));
    } finally {
      setIsScanning(false);
      setScanStatus('');
    }
  }, []);

  // Refresh titles/paths when GameTDB or settings change while SD is connected
  useEffect(() => {
    if (rootHandle && !isScanning && !isMutating) {
      void performScan(rootHandle);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameTdbMap, settings.namePriority, settings.splitPreset]);

  const connectSd = useCallback(async () => {
    if (typeof window === 'undefined' || typeof window.showDirectoryPicker !== 'function') {
      setErrorMessage(
        'Este navegador no soporta File System Access API. Usa ChromeOS Flex, Chrome o Edge para conectar una tarjeta SD / USB.',
      );
      return;
    }
    setErrorMessage(null);
    try {
      const handle = await window.showDirectoryPicker({mode: 'readwrite'});
      const granted = await ensurePermission(handle, 'readwrite');
      if (!granted) {
        setErrorMessage('No se concedió permiso de lectura y escritura para la carpeta seleccionada.');
        return;
      }
      setRootHandle(handle);
      await performScan(handle);
    } catch (err) {
      const e = err as {name?: string};
      if (e.name !== 'AbortError') {
        setErrorMessage(translateFsError(err));
      }
    }
  }, [performScan]);

  const disconnectSd = useCallback(() => {
    setRootHandle(null);
    setEntries([]);
    setSelectedIds(new Set());
    setIntegrityReport(null);
    setErrorMessage(null);
  }, []);

  const rescan = useCallback(async () => {
    if (!rootHandle) return;
    await performScan(rootHandle);
  }, [rootHandle, performScan]);

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const selectAllVisible = useCallback((visibleIds: string[]) => {
    setSelectedIds((prev) => {
      const allSelected = visibleIds.length > 0 && visibleIds.every((id) => prev.has(id));
      if (allSelected) return new Set();
      return new Set(visibleIds);
    });
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
  }, []);

  const deleteEntries = useCallback(
    async (targets: SDGameEntry[], mode: 'full-folder' | 'parts-only') => {
      if (!rootHandle) return;
      setIsMutating(true);
      setErrorMessage(null);
      try {
        for (const entry of targets) {
          await deleteSdGameEntry(rootHandle, entry, mode);
          const h: OperationHistoryEntry = {
            id: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            timestamp: Date.now(),
            action: 'delete',
            gameId: entry.parsed.gameId,
            title: entry.displayName,
            detail: mode === 'full-folder' ? 'Carpeta eliminada de la SD.' : 'Archivos de partes eliminados.',
            bytes: entry.totalSize,
            status: 'completed',
          };
          void addHistoryEntry(h);
          onHistoryAdded(h);
        }
        await performScan(rootHandle);
      } catch (err) {
        setErrorMessage(translateFsError(err));
      } finally {
        setIsMutating(false);
      }
    },
    [rootHandle, performScan, onHistoryAdded],
  );

  const standardizeEntries = useCallback(
    async (targets: SDGameEntry[]) => {
      if (!rootHandle) return;
      const pending = targets.filter((t) => !t.isStandardPath && t.parsed.gameId);
      if (pending.length === 0) return;

      setIsMutating(true);
      setErrorMessage(null);
      try {
        for (const entry of pending) {
          setScanStatus(`Estandarizando ${entry.displayName}...`);
          await standardizeSdGameEntry({
            rootHandle,
            entry,
            splitPreset: settingsRef.current.splitPreset,
            chunkSizeMiB: settingsRef.current.chunkSizeMiB,
          });
          const h: OperationHistoryEntry = {
            id: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            timestamp: Date.now(),
            action: 'rename',
            gameId: entry.parsed.gameId,
            title: entry.displayName,
            detail: `Reorganizado a ${entry.expectedPath}`,
            status: 'completed',
          };
          void addHistoryEntry(h);
          onHistoryAdded(h);
        }
        await performScan(rootHandle);
      } catch (err) {
        setErrorMessage(translateFsError(err));
      } finally {
        setIsMutating(false);
        setScanStatus('');
      }
    },
    [rootHandle, performScan, onHistoryAdded],
  );

  const attachHash = useCallback((id: string, hash: HashResult) => {
    setEntries((prev) => prev.map((e) => (e.id === id ? {...e, lastHash: hash} : e)));
  }, []);

  const prepareSd = useCallback(async () => {
    if (!rootHandle) return;
    setIsMutating(true);
    setErrorMessage(null);
    setScanStatus('Creando estructura de carpetas para cargadores...');
    try {
      const created = await prepareSdFolderStructure(rootHandle, settingsRef.current.coverLoaderTarget);
      const h: OperationHistoryEntry = {
        id: `hist-${Date.now()}`,
        timestamp: Date.now(),
        action: 'prepare-sd',
        title: 'Estructura SD preparada',
        detail: created.join(', '),
        status: 'completed',
      };
      void addHistoryEntry(h);
      onHistoryAdded(h);
      await performScan(rootHandle);
    } catch (err) {
      setErrorMessage(translateFsError(err));
    } finally {
      setIsMutating(false);
      setScanStatus('');
    }
  }, [rootHandle, performScan, onHistoryAdded]);

  const verifyIntegrity = useCallback(async () => {
    if (!rootHandle || entries.length === 0) return;
    setIsMutating(true);
    setErrorMessage(null);
    setIntegrityReport(null);
    try {
      const report = await verifySdEntriesIntegrity(entries, (idx, total, title) => {
        setScanStatus(`Verificando (${idx}/${total}): ${title}`);
      });
      setIntegrityReport(report);
      const h: OperationHistoryEntry = {
        id: `hist-${Date.now()}`,
        timestamp: Date.now(),
        action: 'verify-sd',
        title: 'Verificación rápida de SD',
        detail:
          report.issues.length === 0
            ? `${report.okCount}/${report.checkedCount} juegos íntegros.`
            : `${report.issues.length} incidencia(s) detectada(s) de ${report.checkedCount}.`,
        status: report.issues.length === 0 ? 'completed' : 'error',
      };
      void addHistoryEntry(h);
      onHistoryAdded(h);
    } catch (err) {
      setErrorMessage(translateFsError(err));
    } finally {
      setIsMutating(false);
      setScanStatus('');
    }
  }, [rootHandle, entries, onHistoryAdded]);

  const saveCoverToSd = useCallback(
    async (gameId: string, blob: Blob): Promise<string> => {
      if (!rootHandle) {
        throw new Error('Conecta una tarjeta SD / USB primero.');
      }
      const path = await saveCoverImageToSd({
        rootHandle,
        gameId,
        imageBlob: blob,
        loaderTarget: settingsRef.current.coverLoaderTarget,
      });
      const h: OperationHistoryEntry = {
        id: `hist-${Date.now()}`,
        timestamp: Date.now(),
        action: 'cover',
        gameId,
        title: `Carátula ${gameId}`,
        detail: `Guardada en ${path}`,
        bytes: blob.size,
        status: 'completed',
      };
      void addHistoryEntry(h);
      onHistoryAdded(h);
      return path;
    },
    [rootHandle, onHistoryAdded],
  );

  return {
    rootHandle,
    rootName: rootHandle?.name ?? null,
    rootMode,
    entries,
    isScanning,
    isMutating,
    scanStatus,
    errorMessage,
    setErrorMessage,
    selectedIds,
    integrityReport,
    clearIntegrityReport: () => setIntegrityReport(null),
    connectSd,
    disconnectSd,
    rescan,
    toggleSelect,
    selectAllVisible,
    clearSelection,
    deleteEntries,
    standardizeEntries,
    attachHash,
    prepareSd,
    verifyIntegrity,
    saveCoverToSd,
  };
}
