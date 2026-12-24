import React, {useEffect} from 'react';
import {HardDriveUpload, X} from 'lucide-react';
import type {AppSettings, LocalGameEntry} from '../types/domain.ts';
import {buildStandardSdPaths} from '../core/naming/paths.ts';
import {formatBytes} from '../core/fs/fat32.ts';
import {getSplitLimitBytes} from '../core/binary/constants.ts';

interface ConfirmTransferModalProps {
  entries: LocalGameEntry[];
  settings: AppSettings;
  sdRootName: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

export const ConfirmTransferModal: React.FC<ConfirmTransferModalProps> = ({
  entries,
  settings,
  sdRootName,
  onCancel,
  onConfirm,
}) => {
  useEffect(() => {
    if (entries.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [entries.length, onCancel]);

  if (entries.length === 0) return null;

  const splitLimit = getSplitLimitBytes(settings.splitPreset);
  const totalBytes = entries.reduce((a, b) => a + b.totalSize, 0);
  const planned = entries.map((entry) => {
    const paths = buildStandardSdPaths({
      consoleType: entry.parsed.consoleType,
      gameId: entry.parsed.gameId,
      title: entry.displayName,
      discNumber: entry.parsed.discNumber,
      totalSize: entry.totalSize,
      splitPreset: settings.splitPreset,
    });
    const willSplit = entry.parsed.consoleType === 'wii' && entry.totalSize > splitLimit;
    return {entry, paths, willSplit};
  });
  const anySplit = planned.some((p) => p.willSplit);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={onCancel}
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-transfer-title"
    >
      <div
        className="native-scroll max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-neutral-200 bg-white p-5 shadow-2xl sm:p-6 dark:border-neutral-800 dark:bg-[#171717]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="confirm-transfer-title" className="text-base font-semibold text-neutral-950 dark:text-white">
              Confirmar copia a {sdRootName || 'SD / USB'}
            </h2>
            <p className="tabular-mono mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
              {entries.length} juego{entries.length === 1 ? '' : 's'} · {formatBytes(totalBytes, 2)} en total
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-neutral-200 text-neutral-500 hover:border-neutral-400 dark:border-neutral-700 dark:text-neutral-300"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <ul className="mt-4 space-y-2">
          {planned.map(({entry, paths, willSplit}) => {
            const actionLabel =
              entry.parsed.format === 'wii-iso'
                ? settings.wiiScrubMode === 'update-and-padding'
                  ? 'Conversión Wii ISO → WBFS (scrub partición UPDATE + relleno)'
                  : 'Conversión Wii ISO → WBFS (solo bloques en cero)'
                : entry.parsed.format === 'gcz'
                  ? `Descompresión nativa GCZ → ${entry.parsed.consoleType === 'wii' ? 'WBFS' : 'ISO'}`
                  : 'Copia directa en streaming (pipelined)';
            return (
              <li
                key={entry.id}
                className="rounded-xl border border-neutral-200 bg-neutral-50 p-3 text-xs dark:border-neutral-800 dark:bg-[#111111]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-semibold text-neutral-950 dark:text-white">
                    {entry.displayName}
                  </span>
                  <span className="tabular-mono shrink-0 text-neutral-500 dark:text-neutral-400">
                    {formatBytes(entry.totalSize, 2)}
                  </span>
                </div>
                <p className="tabular-mono selectable-data mt-1 break-all text-[11px] text-neutral-600 dark:text-neutral-400">
                  {paths.primaryFullPath}
                </p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  <span className="inline-flex rounded-lg border border-neutral-200 bg-white px-2 py-0.5 text-[11px] text-neutral-700 dark:border-neutral-700 dark:bg-[#171717] dark:text-neutral-300">
                    {actionLabel}
                  </span>
                  {entry.parsed.wiiPartitions?.found &&
                    settings.wiiScrubMode === 'update-and-padding' &&
                    entry.parsed.wiiPartitions.estimatedSavedBytes > 1024 * 1024 && (
                      <span className="tabular-mono inline-flex rounded-lg border border-neutral-200 bg-white px-2 py-0.5 text-[11px] text-neutral-700 dark:border-neutral-700 dark:bg-[#171717] dark:text-neutral-300">
                        Ahorro est. {formatBytes(entry.parsed.wiiPartitions.estimatedSavedBytes, 1)}
                      </span>
                    )}
                  {entry.parsed.isDualLayer && (
                    <span className="inline-flex rounded-lg border border-neutral-200 bg-white px-2 py-0.5 text-[11px] text-neutral-700 dark:border-neutral-700 dark:bg-[#171717] dark:text-neutral-300">
                      Doble capa (bloque WBFS 4 MiB)
                    </span>
                  )}
                  {willSplit && (
                    <span className="inline-flex rounded-lg border border-neutral-200 bg-white px-2 py-0.5 text-[11px] text-neutral-700 dark:border-neutral-700 dark:bg-[#171717] dark:text-neutral-300">
                      División automática en {paths.partFileNames.length} partes
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>

        <div className="mt-4 rounded-xl border border-dashed border-neutral-400 bg-neutral-100/70 p-3 text-xs leading-relaxed text-neutral-700 dark:border-neutral-600 dark:bg-neutral-800/60 dark:text-neutral-300">
          {anySplit && (
            <p className="mb-1.5 font-medium text-neutral-900 dark:text-neutral-100">
              División FAT32 activa: límite de{' '}
              {settings.splitPreset === 'fat32-2g' ? '2 GiB' : '4 GiB − 32 KiB (0xFFFF8000)'}.
            </p>
          )}
          <p>
            Antes de iniciar, comprueba el espacio libre real en Archivos de ChromeOS o tu explorador.{' '}
            {settings.verifyAfterWrite
              ? 'Al terminar se verificará la cabecera binaria directamente desde la unidad destino.'
              : 'La verificación automática de cabecera está desactivada en ajustes.'}
          </p>
        </div>

        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[40px] rounded-xl border border-neutral-200 px-4 py-2 text-xs font-medium text-neutral-700 transition-colors hover:border-neutral-400 dark:border-neutral-700 dark:text-neutral-200 dark:hover:border-neutral-500"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-neutral-950 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200"
          >
            <HardDriveUpload className="h-4 w-4" aria-hidden="true" />
            <span>Iniciar copia</span>
          </button>
        </div>
      </div>
    </div>
  );
};
