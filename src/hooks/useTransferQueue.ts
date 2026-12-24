import {useCallback, useEffect, useRef, useState} from 'react';
import type {
  AppSettings,
  LocalGameEntry,
  OperationHistoryEntry,
  SDGameEntry,
  TransferJob,
  TransferJobKind,
} from '../types/domain.ts';
import {buildStandardSdPaths} from '../core/naming/paths.ts';
import {resolveBucketDir, translateFsError} from '../core/fs/sdAdapter.ts';
import {getSplitLimitBytes} from '../core/binary/constants.ts';
import {formatBytes} from '../core/fs/fat32.ts';
import {addHistoryEntry} from '../db/indexedDb.ts';
import type {
  TransferWorkerInMessage,
  TransferWorkerOutMessage,
} from '../workers/transferWorker.ts';

interface QueuedPayload {
  job: TransferJob;
  targetParentHandle: FileSystemDirectoryHandle;
  targetFolderName: string;
  targetPrimaryFileName: string;
  workerMode: 'copy-to-sd' | 'extract-to-local' | 'convert-iso-to-wbfs' | 'decompress-gcz';
}

export function useTransferQueue(options: {
  settings: AppSettings;
  onSdMutated: () => void;
  onHistoryAdded: (entry: OperationHistoryEntry) => void;
}) {
  const {settings, onSdMutated, onHistoryAdded} = options;
  const [jobs, setJobs] = useState<TransferJob[]>([]);
  const [isDrawerCollapsed, setIsDrawerCollapsed] = useState(false);

  const workerRef = useRef<Worker | null>(null);
  const queueRef = useRef<QueuedPayload[]>([]);
  const activeJobIdRef = useRef<string | null>(null);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const onSdMutatedRef = useRef(onSdMutated);
  const onHistoryAddedRef = useRef(onHistoryAdded);
  const settingsRef = useRef(settings);

  onSdMutatedRef.current = onSdMutated;
  onHistoryAddedRef.current = onHistoryAdded;
  settingsRef.current = settings;

  const hasActiveWork = jobs.some((j) => j.status === 'running' || j.status === 'queued');

  const releaseWakeLock = useCallback(async () => {
    const sentinel = wakeLockRef.current;
    wakeLockRef.current = null;
    if (sentinel && !sentinel.released) {
      await sentinel.release().catch(() => {});
    }
  }, []);

  const acquireWakeLock = useCallback(async () => {
    if (typeof navigator === 'undefined') return;
    if (!('wakeLock' in navigator) || typeof navigator.wakeLock?.request !== 'function') return;
    if (wakeLockRef.current && !wakeLockRef.current.released) return;
    try {
      wakeLockRef.current = await navigator.wakeLock.request('screen');
    } catch {
      // Silently ignore if browser rejects wake lock
    }
  }, []);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && activeJobIdRef.current) {
        void acquireWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [acquireWakeLock]);

  useEffect(() => {
    if (!hasActiveWork) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = 'Hay una operación en curso. Si cierras ahora se interrumpirá el proceso.';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasActiveWork]);

  const startNextInQueue = useCallback(() => {
    if (activeJobIdRef.current) return;
    const next = queueRef.current.shift();
    if (!next) {
      void releaseWakeLock();
      return;
    }

    if (!workerRef.current) {
      workerRef.current = new Worker(
        new URL('../workers/transferWorker.ts', import.meta.url),
        {type: 'module'},
      );
      workerRef.current.onmessage = (event: MessageEvent<TransferWorkerOutMessage>) => {
        const msg = event.data;
        if (msg.type === 'progress') {
          setJobs((prev) =>
            prev.map((j) =>
              j.id === msg.jobId
                ? {
                    ...j,
                    status: 'running',
                    writtenBytes: msg.writtenBytes,
                    outputBytes: msg.outputBytes,
                    totalBytes: msg.totalBytes,
                    currentPartName: msg.currentPartName,
                    speedBytesPerSec: msg.speedBytesPerSec,
                    etaSeconds: msg.etaSeconds,
                    phaseLabel: msg.phaseLabel,
                    scrubbedBlocks: msg.scrubbedBlocks,
                    totalBlocks: msg.totalBlocks,
                  }
                : j,
            ),
          );
        } else if (msg.type === 'done') {
          let finishedJob: TransferJob | undefined;
          setJobs((prev) =>
            prev.map((j) => {
              if (j.id !== msg.jobId) return j;
              finishedJob = {
                ...j,
                status: 'completed',
                writtenBytes: msg.writtenBytes,
                outputBytes: msg.outputBytes,
                scrubbedBlocks: msg.scrubbedBlocks,
                totalBlocks: msg.totalBlocks,
                verifiedAfterWrite: msg.verifiedAfterWrite,
                etaSeconds: 0,
                finishedAt: Date.now(),
              };
              return finishedJob;
            }),
          );
          activeJobIdRef.current = null;
          if (finishedJob) {
            const isConvert =
              finishedJob.kind === 'convert-iso-to-wbfs' || finishedJob.kind === 'decompress-gcz';
            const scrubNote =
              msg.scrubbedBlocks && msg.scrubbedBlocks > 0
                ? ` · ${msg.scrubbedBlocks} bloques vacíos omitidos`
                : '';
            const verifyNote = msg.verifiedAfterWrite ? ' · cabecera verificada' : '';
            const h: OperationHistoryEntry = {
              id: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              timestamp: Date.now(),
              action: finishedJob.kind === 'extract-to-local' ? 'extract' : isConvert ? 'convert' : 'copy',
              gameId: finishedJob.gameId,
              title: finishedJob.title,
              detail: `${finishedJob.targetPath} (${formatBytes(msg.outputBytes, 1)}${scrubNote}${verifyNote})`,
              bytes: msg.outputBytes,
              status: 'completed',
            };
            void addHistoryEntry(h);
            onHistoryAddedRef.current(h);
            if (finishedJob.kind !== 'extract-to-local') {
              onSdMutatedRef.current();
            }
          }
          startNextInQueue();
        } else if (msg.type === 'cancelled') {
          let cancelledJob: TransferJob | undefined;
          setJobs((prev) =>
            prev.map((j) => {
              if (j.id !== msg.jobId) return j;
              cancelledJob = {
                ...j,
                status: 'cancelled',
                etaSeconds: null,
                errorMessage:
                  msg.cleanedFiles.length > 0
                    ? `Cancelado. Se eliminaron ${msg.cleanedFiles.length} archivo(s) parcial(es).`
                    : 'Operación cancelada.',
                finishedAt: Date.now(),
              };
              return cancelledJob;
            }),
          );
          activeJobIdRef.current = null;
          if (cancelledJob) {
            const h: OperationHistoryEntry = {
              id: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              timestamp: Date.now(),
              action: cancelledJob.kind === 'extract-to-local' ? 'extract' : 'copy',
              gameId: cancelledJob.gameId,
              title: cancelledJob.title,
              detail: 'Cancelado con limpieza de archivos parciales.',
              status: 'cancelled',
            };
            void addHistoryEntry(h);
            onHistoryAddedRef.current(h);
          }
          startNextInQueue();
        } else if (msg.type === 'error') {
          const translated = translateFsError({name: msg.errorName, message: msg.errorMessage});
          let erroredJob: TransferJob | undefined;
          setJobs((prev) =>
            prev.map((j) => {
              if (j.id !== msg.jobId) return j;
              erroredJob = {
                ...j,
                status: 'error',
                etaSeconds: null,
                errorMessage: translated,
                finishedAt: Date.now(),
              };
              return erroredJob;
            }),
          );
          activeJobIdRef.current = null;
          if (erroredJob) {
            const h: OperationHistoryEntry = {
              id: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              timestamp: Date.now(),
              action: erroredJob.kind === 'extract-to-local' ? 'extract' : 'copy',
              gameId: erroredJob.gameId,
              title: erroredJob.title,
              detail: translated,
              status: 'error',
            };
            void addHistoryEntry(h);
            onHistoryAddedRef.current(h);
          }
          startNextInQueue();
        }
      };
    }

    activeJobIdRef.current = next.job.id;
    void acquireWakeLock();
    setJobs((prev) =>
      prev.map((j) =>
        j.id === next.job.id ? {...j, status: 'running', startedAt: Date.now()} : j,
      ),
    );

    const sourceParts =
      next.workerMode === 'extract-to-local'
        ? (next.job.sourceSd?.parts ?? []).map((p) => ({
            name: p.name,
            size: p.size,
            partIndex: p.partIndex,
            file: p.file,
            handle: p.handle,
          }))
        : (next.job.sourceLocal?.parts ?? []).map((p) => ({
            name: p.name,
            size: p.size,
            partIndex: p.partIndex,
            file: p.file,
            handle: p.handle,
          }));

    const message: TransferWorkerInMessage = {
      type: 'start',
      jobId: next.job.id,
      mode: next.workerMode,
      consoleType: next.job.consoleType,
      gameId: next.job.gameId,
      targetDirHandle: next.targetParentHandle,
      targetFolderName: next.targetFolderName,
      targetPrimaryFileName: next.targetPrimaryFileName,
      splitPreset: settingsRef.current.splitPreset,
      chunkSizeMiB: settingsRef.current.chunkSizeMiB,
      joinOnExtract: Boolean(next.job.joinOnExtract),
      verifyAfterWrite: settingsRef.current.verifyAfterWrite,
      wiiScrubMode: settingsRef.current.wiiScrubMode,
      sourceParts,
    };

    workerRef.current.postMessage(message);
  }, [acquireWakeLock, releaseWakeLock]);

  useEffect(() => {
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
      void releaseWakeLock();
    };
  }, [releaseWakeLock]);

  const enqueueCopyToSd = useCallback(
    async (rootHandle: FileSystemDirectoryHandle, entries: LocalGameEntry[]) => {
      const splitLimit = getSplitLimitBytes(settingsRef.current.splitPreset);
      setIsDrawerCollapsed(false);

      for (const entry of entries) {
        const format = entry.parsed.format;
        const workerMode: QueuedPayload['workerMode'] =
          format === 'wii-iso'
            ? 'convert-iso-to-wbfs'
            : format === 'gcz'
              ? 'decompress-gcz'
              : 'copy-to-sd';

        const jobKind: TransferJobKind =
          workerMode === 'convert-iso-to-wbfs'
            ? 'convert-iso-to-wbfs'
            : workerMode === 'decompress-gcz'
              ? 'decompress-gcz'
              : 'copy-to-sd';

        const effectiveOutputEstimate =
          format === 'gcz'
            ? entry.parsed.compressedDetails?.uncompressedDataSize ?? entry.totalSize
            : entry.totalSize;

        const target = buildStandardSdPaths({
          consoleType: entry.parsed.consoleType,
          gameId: entry.parsed.gameId,
          title: entry.displayName,
          discNumber: entry.parsed.discNumber,
          totalSize: effectiveOutputEstimate,
          splitPreset: settingsRef.current.splitPreset,
        });
        const bucketDir = await resolveBucketDir(rootHandle, target.rootBucket, true);
        const willSplit = entry.parsed.consoleType === 'wii' && effectiveOutputEstimate > splitLimit;

        const job: TransferJob = {
          id: `job-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          kind: jobKind,
          title: entry.displayName,
          gameId: entry.parsed.gameId,
          consoleType: entry.parsed.consoleType,
          targetPath: target.primaryFullPath,
          totalBytes: effectiveOutputEstimate,
          writtenBytes: 0,
          currentPartName: target.primaryFileName,
          partsCount: target.partFileNames.length,
          willSplit,
          phaseLabel:
            workerMode === 'convert-iso-to-wbfs'
              ? 'ISO → WBFS en cola'
              : workerMode === 'decompress-gcz'
                ? 'GCZ en cola'
                : 'En cola',
          status: 'queued',
          speedBytesPerSec: 0,
          etaSeconds: null,
          createdAt: Date.now(),
          sourceLocal: entry,
        };

        setJobs((prev) => [...prev, job]);
        queueRef.current.push({
          job,
          targetParentHandle: bucketDir,
          targetFolderName: target.folderName,
          targetPrimaryFileName: target.primaryFileName,
          workerMode,
        });
      }

      startNextInQueue();
    },
    [startNextInQueue],
  );

  const enqueueExtractToLocal = useCallback(
    (destHandle: FileSystemDirectoryHandle, entries: SDGameEntry[], joinOnExtract: boolean) => {
      setIsDrawerCollapsed(false);
      for (const entry of entries) {
        const safeFolder = entry.folderName || `${entry.displayName} [${entry.parsed.gameId}]`;
        const primaryName =
          entry.consoleType === 'gamecube'
            ? entry.parsed.discNumber === 1
              ? 'disc2.iso'
              : 'game.iso'
            : `${entry.parsed.gameId || 'GAME'}.wbfs`;

        const job: TransferJob = {
          id: `job-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          kind: 'extract-to-local',
          title: entry.displayName,
          gameId: entry.parsed.gameId,
          consoleType: entry.consoleType,
          targetPath: `${destHandle.name}/${safeFolder}/${primaryName}`,
          totalBytes: entry.totalSize,
          writtenBytes: 0,
          currentPartName: primaryName,
          partsCount: joinOnExtract ? 1 : entry.parts.length,
          willSplit: false,
          joinOnExtract,
          status: 'queued',
          speedBytesPerSec: 0,
          etaSeconds: null,
          createdAt: Date.now(),
          sourceSd: entry,
        };

        setJobs((prev) => [...prev, job]);
        queueRef.current.push({
          job,
          targetParentHandle: destHandle,
          targetFolderName: safeFolder,
          targetPrimaryFileName: primaryName,
          workerMode: 'extract-to-local',
        });
      }

      startNextInQueue();
    },
    [startNextInQueue],
  );

  const cancelJob = useCallback((jobId: string) => {
    if (activeJobIdRef.current === jobId) {
      workerRef.current?.postMessage({type: 'cancel', jobId} satisfies TransferWorkerInMessage);
      return;
    }
    const idx = queueRef.current.findIndex((q) => q.job.id === jobId);
    if (idx >= 0) {
      queueRef.current.splice(idx, 1);
      setJobs((prev) =>
        prev.map((j) =>
          j.id === jobId
            ? {...j, status: 'cancelled', errorMessage: 'Cancelado antes de iniciar.', finishedAt: Date.now()}
            : j,
        ),
      );
    }
  }, []);

  const clearCompleted = useCallback(() => {
    setJobs((prev) => prev.filter((j) => j.status === 'running' || j.status === 'queued'));
  }, []);

  return {
    jobs,
    hasActiveWork,
    isDrawerCollapsed,
    setIsDrawerCollapsed,
    enqueueCopyToSd,
    enqueueExtractToLocal,
    cancelJob,
    clearCompleted,
  };
}
