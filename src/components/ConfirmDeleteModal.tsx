import React, {useEffect, useState} from 'react';
import {Trash2, X} from 'lucide-react';
import type {SDGameEntry} from '../types/domain.ts';
import {formatBytes, formatExactBytes} from '../core/fs/fat32.ts';

interface ConfirmDeleteModalProps {
  entries: SDGameEntry[];
  onCancel: () => void;
  onConfirm: (mode: 'full-folder' | 'parts-only') => void;
}

export const ConfirmDeleteModal: React.FC<ConfirmDeleteModalProps> = ({
  entries,
  onCancel,
  onConfirm,
}) => {
  const [mode, setMode] = useState<'full-folder' | 'parts-only'>('full-folder');

  useEffect(() => {
    if (entries.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [entries.length, onCancel]);

  if (entries.length === 0) return null;

  const totalBytes = entries.reduce((a, b) => a + b.totalSize, 0);
  const totalParts = entries.reduce((a, b) => a + b.parts.length, 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={onCancel}
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-delete-title"
    >
      <div
        className="native-scroll max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-neutral-200 bg-white p-5 shadow-2xl sm:p-6 dark:border-neutral-800 dark:bg-[#171717]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="confirm-delete-title" className="text-base font-semibold text-neutral-950 dark:text-white">
              Eliminar de la tarjeta SD
            </h2>
            <p className="tabular-mono mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
              Se liberarán {formatBytes(totalBytes, 2)} ({formatExactBytes(totalBytes)})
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

        <ul className="mt-4 max-h-40 space-y-1.5 overflow-y-auto native-scroll rounded-xl border border-neutral-200 bg-neutral-50 p-3 text-xs dark:border-neutral-800 dark:bg-[#111111]">
          {entries.map((entry) => (
            <li key={entry.id} className="flex items-center justify-between gap-2">
              <span className="truncate font-medium text-neutral-900 dark:text-neutral-100">
                {entry.displayName}
              </span>
              <span className="tabular-mono shrink-0 text-neutral-500 dark:text-neutral-400">
                {formatBytes(entry.totalSize, 1)}
              </span>
            </li>
          ))}
        </ul>

        <div role="group" aria-label="Modo de eliminación" className="mt-4 space-y-2">
          <button
            type="button"
            aria-pressed={mode === 'full-folder'}
            onClick={() => setMode('full-folder')}
            className={`w-full rounded-xl border p-3 text-left text-xs transition-colors ${
              mode === 'full-folder'
                ? 'border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-950'
                : 'border-neutral-200 bg-neutral-50 text-neutral-700 hover:border-neutral-400 dark:border-neutral-800 dark:bg-[#111111] dark:text-neutral-300'
            }`}
          >
            <span className="block font-semibold">Eliminar carpeta completa</span>
            <span className="mt-0.5 block opacity-80">
              Borra la carpeta del juego y todo su contenido en la SD.
            </span>
          </button>
          <button
            type="button"
            aria-pressed={mode === 'parts-only'}
            onClick={() => setMode('parts-only')}
            className={`w-full rounded-xl border p-3 text-left text-xs transition-colors ${
              mode === 'parts-only'
                ? 'border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-950'
                : 'border-neutral-200 bg-neutral-50 text-neutral-700 hover:border-neutral-400 dark:border-neutral-800 dark:bg-[#111111] dark:text-neutral-300'
            }`}
          >
            <span className="block font-semibold">Solo archivos de partes ({totalParts})</span>
            <span className="mt-0.5 block opacity-80">
              Mantiene la carpeta (útil si conservas otros archivos dentro).
            </span>
          </button>
        </div>

        <p className="mt-3 text-xs text-neutral-500 dark:text-neutral-400">
          Esta acción borra archivos directamente de la unidad y no pasa por la papelera.
        </p>

        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[40px] rounded-xl border border-neutral-200 px-4 py-2 text-xs font-medium text-neutral-700 hover:border-neutral-400 dark:border-neutral-700 dark:text-neutral-200"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => onConfirm(mode)}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-neutral-950 px-4 py-2 text-xs font-medium text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            <span>Eliminar definitivamente</span>
          </button>
        </div>
      </div>
    </div>
  );
};
