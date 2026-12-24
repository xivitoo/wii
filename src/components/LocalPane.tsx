import React, {useMemo, useRef, useState} from 'react';
import {
  FilePlus,
  FolderPlus,
  HardDriveUpload,
  Hash,
  Info,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {LocalGameEntry} from '../types/domain.ts';
import {
  getFormatLabel,
  getStatusBadgeClass,
  getStatusLabel,
} from '../core/binary/parser.ts';
import {formatBytes} from '../core/fs/fat32.ts';
import {ConsoleIconBox, CornerSectorPattern} from './AppGraphics.tsx';

interface LocalPaneProps {
  entries: LocalGameEntry[];
  isParsing: boolean;
  sdConnected: boolean;
  wasmLoaded: boolean;
  onAddFiles: (files: File[]) => void;
  onDropDataTransfer: (dt: DataTransfer) => void;
  onRemove: (id: string) => void;
  onClearAll: () => void;
  onInspect: (entry: LocalGameEntry, autoHash?: boolean) => void;
  onSendToSd: (entries: LocalGameEntry[]) => void;
}

export const LocalPane: React.FC<LocalPaneProps> = ({
  entries,
  isParsing,
  sdConnected,
  wasmLoaded,
  onAddFiles,
  onDropDataTransfer,
  onRemove,
  onClearAll,
  onInspect,
  onSendToSd,
}) => {
  const [search, setSearch] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(
      (e) =>
        e.displayName.toLowerCase().includes(q) ||
        e.parsed.gameId.toLowerCase().includes(q) ||
        e.sourceName.toLowerCase().includes(q),
    );
  }, [entries, search]);

  const canDirectCopy = (entry: LocalGameEntry): boolean => {
    if (!entry.parsed.valid) return false;
    if (entry.missingPartIndices.length > 0) return false;
    const fmt = entry.parsed.format;
    if (fmt === 'wbfs' || fmt === 'gc-iso' || fmt === 'wii-iso') return true;
    if (fmt === 'gcz') {
      return entry.parsed.consoleType === 'wii' || entry.parsed.consoleType === 'gamecube';
    }
    return wasmLoaded && (fmt === 'rvz' || fmt === 'wia');
  };

  const readyCount = entries.filter(canDirectCopy).length;

  const gcMultiDiscIds = useMemo(() => {
    const counts = new Map<string, Set<number>>();
    for (const e of entries) {
      if (e.parsed.consoleType === 'gamecube' && e.parsed.gameId) {
        const set = counts.get(e.parsed.gameId) ?? new Set<number>();
        set.add(e.parsed.discNumber);
        counts.set(e.parsed.gameId, set);
      }
    }
    const paired = new Set<string>();
    for (const [id, discs] of counts.entries()) {
      if (discs.size > 1) paired.add(id);
    }
    return paired;
  }, [entries]);

  return (
    <section
      aria-label="Archivos locales"
      className="flex min-w-0 flex-col rounded-2xl border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-[#171717]"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 p-4 dark:border-neutral-800">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-neutral-950 dark:text-white">
            Archivos locales
          </h2>
          <p className="tabular-mono mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
            {entries.length} juego{entries.length === 1 ? '' : 's'}
            {readyCount > 0 ? ` · ${readyCount} listo${readyCount === 1 ? '' : 's'}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".iso,.gcm,.wbfs,.wbf1,.wbf2,.wbf3,.wbf4,.rvz,.wia,.gcz"
            className="hidden"
            onChange={(e) => {
              const list = Array.from(e.target.files ?? []);
              if (list.length > 0) onAddFiles(list);
              e.target.value = '';
            }}
          />
          <input
            ref={folderInputRef}
            type="file"
            multiple
            webkitdirectory=""
            className="hidden"
            onChange={(e) => {
              const list = Array.from(e.target.files ?? []);
              if (list.length > 0) onAddFiles(list);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-neutral-950 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-neutral-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-950 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200 dark:focus-visible:ring-white whitespace-nowrap"
          >
            <FilePlus className="h-4 w-4" aria-hidden="true" />
            <span>Añadir archivos</span>
          </button>
          <button
            type="button"
            onClick={() => folderInputRef.current?.click()}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs font-medium text-neutral-800 transition-colors hover:border-neutral-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-950 dark:border-neutral-700 dark:bg-[#111111] dark:text-neutral-200 dark:hover:border-neutral-500 dark:focus-visible:ring-white whitespace-nowrap"
          >
            <FolderPlus className="h-4 w-4" aria-hidden="true" />
            <span>Añadir carpeta</span>
          </button>
        </div>
      </div>

      {/* Drop Zone */}
      <div className="p-4 pb-3">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setIsDragging(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setIsDragging(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setIsDragging(false);
            onDropDataTransfer(e.dataTransfer);
          }}
          className={`relative overflow-hidden rounded-2xl border border-dashed px-4 py-5 text-center transition-colors ${
            isDragging
              ? 'border-neutral-950 bg-neutral-100 dark:border-white dark:bg-neutral-800/70'
              : 'border-neutral-300 bg-neutral-50/70 dark:border-neutral-700 dark:bg-[#111111]'
          }`}
        >
          <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
            {isParsing
              ? 'Analizando cabeceras binarias...'
              : isDragging
                ? 'Suelta tus archivos o carpetas aquí'
                : 'Arrastra aquí copias .wbfs, .iso, .gcm, .rvz, .wia o .gcz'}
          </p>
          <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
            Solo se leen los primeros KiB de la cabecera. Ningún archivo sale del equipo.
          </p>
          <CornerSectorPattern className="absolute -bottom-10 -right-10 h-24 w-24" />
        </div>
      </div>

      {/* Search & bulk actions */}
      {entries.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 px-4 pb-3">
          <div className="relative min-w-[180px] flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por título, Game ID o archivo..."
              aria-label="Buscar en archivos locales"
              className="min-h-[40px] w-full rounded-xl border border-neutral-200 bg-neutral-50 pl-9 pr-3 text-sm text-neutral-950 placeholder:text-neutral-400 focus:border-neutral-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-950 dark:border-neutral-800 dark:bg-[#0f0f0f] dark:text-white dark:placeholder:text-neutral-500 dark:focus:border-neutral-500 dark:focus-visible:ring-white"
            />
          </div>

          {sdConnected && readyCount > 0 && (
            <button
              type="button"
              onClick={() => onSendToSd(entries.filter(canDirectCopy))}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-neutral-950 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200 whitespace-nowrap"
            >
              <HardDriveUpload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Enviar listos ({readyCount})</span>
            </button>
          )}

          <button
            type="button"
            onClick={onClearAll}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-neutral-200 px-3 py-2 text-xs font-medium text-neutral-600 transition-colors hover:border-neutral-400 hover:text-neutral-950 dark:border-neutral-700 dark:text-neutral-300 dark:hover:border-neutral-500 dark:hover:text-white whitespace-nowrap"
            title="Vaciar lista local"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Limpiar</span>
          </button>
        </div>
      )}

      {/* List */}
      <div className="native-scroll max-h-[560px] flex-1 overflow-y-auto px-4 pb-4">
        {entries.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-sm text-neutral-500 dark:text-neutral-400">
              Aún no has añadido copias locales para inspeccionar o transferir.
            </p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-sm text-neutral-500 dark:text-neutral-400">
              No hay resultados para «{search}».
            </p>
          </div>
        ) : (
          <ul className="space-y-2.5">
            {filtered.map((entry) => {
              const transferable = canDirectCopy(entry);
              const isNativeConvert =
                entry.parsed.format === 'wii-iso' || entry.parsed.format === 'gcz';
              const needsWasmOnly =
                entry.parsed.valid &&
                (entry.parsed.format === 'rvz' || entry.parsed.format === 'wia') &&
                !wasmLoaded;

              return (
                <li
                  key={entry.id}
                  className="rounded-xl border border-neutral-200 bg-neutral-50/70 p-3 transition-colors hover:border-neutral-400 dark:border-neutral-800 dark:bg-[#111111] dark:hover:border-neutral-600"
                >
                  <div className="flex items-start gap-3">
                    <ConsoleIconBox consoleType={entry.parsed.consoleType} size="md" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="truncate text-sm font-semibold text-neutral-950 dark:text-white">
                          {entry.displayName}
                        </h3>
                        <span
                          className={`rounded-lg px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${getStatusBadgeClass(
                            entry.primaryStatus,
                          )}`}
                        >
                          {getStatusLabel(entry.primaryStatus)}
                        </span>
                      </div>

                      <div className="tabular-mono mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-neutral-600 dark:text-neutral-400">
                        <span className="selectable-data font-medium text-neutral-800 dark:text-neutral-200">
                          {entry.parsed.gameId || 'SIN ID'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{getFormatLabel(entry.parsed.format)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{entry.parsed.region.shortLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatBytes(entry.totalSize, 2)}</span>
                        {entry.parsed.isDualLayer && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Doble capa</span>
                          </>
                        )}
                        {entry.parsed.consoleType === 'gamecube' &&
                          (entry.parsed.discNumber > 0 || gcMultiDiscIds.has(entry.parsed.gameId)) && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>
                                D{entry.parsed.discNumber + 1} (
                                {entry.parsed.discNumber === 1 ? 'disc2.iso' : 'game.iso'})
                              </span>
                            </>
                          )}
                        {entry.parsed.wiiPartitions?.found &&
                          entry.parsed.wiiPartitions.estimatedSavedBytes > 1024 * 1024 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>
                                ~{formatBytes(entry.parsed.wiiPartitions.estimatedKeptBytes, 1)} tras scrub
                              </span>
                            </>
                          )}
                        {entry.parts.length > 1 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{entry.parts.length} partes</span>
                          </>
                        )}
                      </div>

                      {entry.parsed.consoleType === 'gamecube' &&
                        gcMultiDiscIds.has(entry.parsed.gameId) && (
                          <p className="mt-1 text-[11px] text-neutral-600 dark:text-neutral-400">
                            Multidisco emparejado: se guardará junto al otro disco en la misma carpeta de Nintendont (<span className="tabular-mono">game.iso</span> / <span className="tabular-mono">disc2.iso</span>).
                          </p>
                        )}

                      {needsWasmOnly && (
                        <p className="mt-1.5 text-[11px] text-neutral-500 dark:text-neutral-400">
                          Formato {getFormatLabel(entry.parsed.format)}: requiere compilar el módulo WASM (<span className="tabular-mono">wasm/</span>) o convertir primero a ISO / GCZ.
                        </p>
                      )}

                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={!sdConnected || !transferable}
                          onClick={() => onSendToSd([entry])}
                          title={
                            !sdConnected
                              ? 'Conecta una tarjeta SD / USB primero'
                              : needsWasmOnly
                                ? 'Requiere compilar el módulo WASM para convertir RVZ/WIA'
                                : !transferable
                                  ? 'Archivo no listo para copiar'
                                  : isNativeConvert
                                    ? 'Convertir y escribir directamente en la SD / USB'
                                    : 'Enviar a la tarjeta SD / USB'
                          }
                          className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                            sdConnected && transferable
                              ? 'bg-neutral-950 text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200'
                              : 'border border-neutral-200 bg-neutral-100 text-neutral-400 dark:border-neutral-800 dark:bg-[#171717] dark:text-neutral-600'
                          }`}
                        >
                          <HardDriveUpload className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {entry.parsed.format === 'wii-iso'
                              ? 'Convertir a WBFS'
                              : entry.parsed.format === 'gcz'
                                ? 'Descomprimir a SD'
                                : 'Enviar a SD'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => onInspect(entry, false)}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 transition-colors hover:border-neutral-400 dark:border-neutral-700 dark:bg-[#171717] dark:text-neutral-200 dark:hover:border-neutral-500"
                        >
                          <Info className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Inspeccionar</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => onInspect(entry, true)}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 transition-colors hover:border-neutral-400 dark:border-neutral-700 dark:bg-[#171717] dark:text-neutral-200 dark:hover:border-neutral-500"
                          title="Verificar hash CRC32 / SHA-1"
                        >
                          <Hash className="h-3.5 w-3.5" aria-hidden="true" />
                          <span className="hidden sm:inline">Verificar hash</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => onRemove(entry.id)}
                          className="ml-auto inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-neutral-200 bg-white text-neutral-500 transition-colors hover:border-neutral-400 hover:text-neutral-950 dark:border-neutral-700 dark:bg-[#171717] dark:text-neutral-400 dark:hover:border-neutral-500 dark:hover:text-white"
                          aria-label={`Quitar ${entry.displayName}`}
                          title="Quitar de la lista"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
};
