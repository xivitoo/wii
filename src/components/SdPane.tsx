import React, {useMemo, useState} from 'react';
import {
  CheckSquare,
  Download,
  FolderPlus,
  FolderSync,
  HardDrive,
  Info,
  RefreshCw,
  Search,
  ShieldCheck,
  Square,
  Trash2,
  Unplug,
  Wand2,
  X,
} from 'lucide-react';
import type {GameStatus, SDGameEntry} from '../types/domain.ts';
import type {SdIntegrityReport} from '../core/fs/sdAdapter.ts';
import {
  getFormatLabel,
  getStatusBadgeClass,
  getStatusLabel,
} from '../core/binary/parser.ts';
import {formatBytes} from '../core/fs/fat32.ts';
import {exportLibraryToCsv, exportLibraryToJson} from '../core/naming/paths.ts';
import {ConsoleIconBox, CornerSectorPattern} from './AppGraphics.tsx';
import type {KpiFilterTarget} from './KpiSummaryStrip.tsx';

interface SdPaneProps {
  rootName: string | null;
  rootMode: 'root' | 'wbfs' | 'games';
  entries: SDGameEntry[];
  isScanning: boolean;
  isMutating: boolean;
  scanStatus: string;
  errorMessage: string | null;
  selectedIds: Set<string>;
  hasDirectoryPicker: boolean;
  consoleFilter: KpiFilterTarget;
  onConsoleFilterChange: (filter: KpiFilterTarget) => void;
  onConnect: () => void;
  onDisconnect: () => void;
  onRescan: () => void;
  onToggleSelect: (id: string) => void;
  onSelectAllVisible: (ids: string[]) => void;
  onInspect: (entry: SDGameEntry) => void;
  onRequestStandardize: (entries: SDGameEntry[]) => void;
  onRequestExtract: (entries: SDGameEntry[]) => void;
  onRequestDelete: (entries: SDGameEntry[]) => void;
  onPrepareSd: () => void;
  onVerifyIntegrity: () => void;
  integrityReport: SdIntegrityReport | null;
  onClearIntegrityReport: () => void;
}

function triggerDownload(content: string, fileName: string, mimeType: string) {
  const blob = new Blob([content], {type: mimeType});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const SdPane: React.FC<SdPaneProps> = ({
  rootName,
  rootMode,
  entries,
  isScanning,
  isMutating,
  scanStatus,
  errorMessage,
  selectedIds,
  hasDirectoryPicker,
  consoleFilter,
  onConsoleFilterChange,
  onConnect,
  onDisconnect,
  onRescan,
  onToggleSelect,
  onSelectAllVisible,
  onInspect,
  onRequestStandardize,
  onRequestExtract,
  onRequestDelete,
  onPrepareSd,
  onVerifyIntegrity,
  integrityReport,
  onClearIntegrityReport,
}) => {
  const [search, setSearch] = useState('');
  const [regionFilter, setRegionFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | GameStatus>('ALL');

  const availableRegions = useMemo(() => {
    const set = new Set<string>();
    entries.forEach((e) => {
      if (e.parsed.region.code && e.parsed.region.code !== '?') {
        set.add(e.parsed.region.code);
      }
    });
    return Array.from(set).sort();
  }, [entries]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((e) => {
      if (consoleFilter === 'wii' && e.consoleType !== 'wii') return false;
      if (consoleFilter === 'gamecube' && e.consoleType !== 'gamecube') return false;
      if (consoleFilter === 'alerts') {
        const hasIssue =
          !e.isStandardPath ||
          e.isDuplicate ||
          e.missingPartIndices.length > 0 ||
          e.parsed.hasIdMismatch ||
          !e.parsed.valid;
        if (!hasIssue) return false;
      }
      if (regionFilter !== 'ALL' && e.parsed.region.code !== regionFilter) return false;
      if (statusFilter !== 'ALL' && !e.statuses.includes(statusFilter)) return false;
      if (q) {
        return (
          e.displayName.toLowerCase().includes(q) ||
          e.parsed.gameId.toLowerCase().includes(q) ||
          e.folderPath.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [entries, consoleFilter, regionFilter, statusFilter, search]);

  const selectedEntries = useMemo(
    () => entries.filter((e) => selectedIds.has(e.id)),
    [entries, selectedIds],
  );
  const visibleIds = filtered.map((e) => e.id);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));
  const nonStandardSelectedCount = selectedEntries.filter((e) => !e.isStandardPath && e.parsed.gameId).length;
  const nonStandardAll = useMemo(
    () => entries.filter((e) => !e.isStandardPath && e.parsed.gameId),
    [entries],
  );

  const totalSize = entries.reduce((a, b) => a + b.totalSize, 0);

  return (
    <section
      aria-label="Tarjeta SD o USB"
      className="flex min-w-0 flex-col rounded-2xl border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-[#171717]"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 p-4 dark:border-neutral-800">
        <div className="min-w-0">
          <h2 className="text-base font-semibold tracking-tight text-neutral-950 dark:text-white">
            Tarjeta SD / USB
          </h2>
          <p className="tabular-mono mt-0.5 truncate text-xs text-neutral-500 dark:text-neutral-400">
            {rootName
              ? `${rootName}${rootMode !== 'root' ? ` (${rootMode}/)` : ''} · ${entries.length} juego${entries.length === 1 ? '' : 's'} · ${formatBytes(totalSize, 1)}`
              : 'Ninguna unidad conectada'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!rootName ? (
            <button
              type="button"
              disabled={!hasDirectoryPicker}
              onClick={onConnect}
              className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                hasDirectoryPicker
                  ? 'bg-neutral-950 text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200'
                  : 'border border-neutral-200 bg-neutral-100 text-neutral-400 dark:border-neutral-800 dark:bg-[#111111] dark:text-neutral-600'
              }`}
            >
              <HardDrive className="h-4 w-4" aria-hidden="true" />
              <span>Conectar SD / USB</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={isScanning || isMutating}
                onClick={onRescan}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs font-medium text-neutral-800 transition-colors hover:border-neutral-400 dark:border-neutral-700 dark:bg-[#111111] dark:text-neutral-200 dark:hover:border-neutral-500 whitespace-nowrap"
                title="Reescanear contenido"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isScanning ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>Reescanear</span>
              </button>
              <button
                type="button"
                onClick={onConnect}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs font-medium text-neutral-800 transition-colors hover:border-neutral-400 dark:border-neutral-700 dark:bg-[#111111] dark:text-neutral-200 dark:hover:border-neutral-500 whitespace-nowrap"
              >
                <FolderSync className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Cambiar</span>
              </button>
              <button
                type="button"
                onClick={onDisconnect}
                className="inline-flex h-[40px] w-[40px] items-center justify-center rounded-xl border border-neutral-200 bg-neutral-50 text-neutral-600 transition-colors hover:border-neutral-400 hover:text-neutral-950 dark:border-neutral-700 dark:bg-[#111111] dark:text-neutral-300 dark:hover:border-neutral-500 dark:hover:text-white"
                aria-label="Desconectar SD / USB"
                title="Desconectar SD / USB"
              >
                <Unplug className="h-4 w-4" aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="mx-4 mt-4 rounded-xl border border-dashed border-neutral-400 bg-neutral-100/70 px-3.5 py-2.5 text-xs text-neutral-800 dark:border-neutral-600 dark:bg-neutral-800/60 dark:text-neutral-200"
        >
          {errorMessage}
        </div>
      )}

      {integrityReport && (
        <div className="mx-4 mt-4 rounded-xl border border-neutral-300 bg-neutral-50 px-3.5 py-3 text-xs dark:border-neutral-700 dark:bg-[#111111]">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="font-semibold text-neutral-950 dark:text-white">
                {integrityReport.issues.length === 0
                  ? `Verificación correcta: ${integrityReport.okCount}/${integrityReport.checkedCount} juegos íntegros`
                  : `Se detectaron ${integrityReport.issues.length} incidencia(s) en ${integrityReport.checkedCount} juego(s)`}
              </p>
              {integrityReport.issues.length > 0 && (
                <ul className="mt-1.5 space-y-1 text-neutral-700 dark:text-neutral-300">
                  {integrityReport.issues.slice(0, 6).map((issue) => (
                    <li key={issue.entryId}>
                      <span className="tabular-mono font-semibold">{issue.gameId || 'SIN ID'}</span>{' '}
                      ({issue.title}): {issue.reason}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <button
              type="button"
              onClick={onClearIntegrityReport}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-neutral-200 text-neutral-500 hover:border-neutral-400 dark:border-neutral-700 dark:text-neutral-400"
              aria-label="Cerrar informe"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {!rootName ? (
        <div className="relative m-4 flex flex-1 flex-col items-center justify-center overflow-hidden rounded-2xl border border-dashed border-neutral-300 bg-neutral-50/70 px-6 py-14 text-center dark:border-neutral-700 dark:bg-[#111111]">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-neutral-950 text-white dark:bg-white dark:text-neutral-950">
            <HardDrive className="h-6 w-6" aria-hidden="true" />
          </div>
          <h3 className="mt-4 text-sm font-semibold text-neutral-950 dark:text-white">
            {hasDirectoryPicker
              ? 'Selecciona la raíz de tu tarjeta SD o USB'
              : 'Escritura en SD no disponible en este navegador'}
          </h3>
          <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
            {hasDirectoryPicker
              ? 'También puedes elegir directamente las carpetas wbfs/ o games/ si ChromeOS Flex restringe el acceso a la raíz de la unidad.'
              : 'Abre WiiConverter by XivIoT en ChromeOS Flex, Chrome o Edge para gestionar y escribir directamente en tu tarjeta SD.'}
          </p>
          {hasDirectoryPicker && (
            <button
              type="button"
              onClick={onConnect}
              className="mt-5 inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-neutral-950 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200"
            >
              <HardDrive className="h-4 w-4" aria-hidden="true" />
              <span>Conectar SD / USB</span>
            </button>
          )}
          <CornerSectorPattern className="absolute -bottom-8 -right-8 h-28 w-28" />
        </div>
      ) : (
        <>
          {/* Controls toolbar */}
          <div className="space-y-3 border-b border-neutral-200 p-4 dark:border-neutral-800">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[180px] flex-1">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar en la SD..."
                  aria-label="Buscar en la tarjeta SD"
                  className="min-h-[40px] w-full rounded-xl border border-neutral-200 bg-neutral-50 pl-9 pr-3 text-sm text-neutral-950 placeholder:text-neutral-400 focus:border-neutral-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-950 dark:border-neutral-800 dark:bg-[#0f0f0f] dark:text-white dark:placeholder:text-neutral-500 dark:focus:border-neutral-500 dark:focus-visible:ring-white"
                />
              </div>

              <div
                role="group"
                aria-label="Filtrar por consola"
                className="flex items-center gap-1 rounded-xl border border-neutral-200 bg-neutral-50 p-1 dark:border-neutral-800 dark:bg-[#0f0f0f]"
              >
                {([
                  ['all', 'Todas'],
                  ['wii', 'Wii'],
                  ['gamecube', 'GC'],
                ] as const).map(([key, label]) => {
                  const active = consoleFilter === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onConsoleFilterChange(key)}
                      className={`min-h-[32px] rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-950'
                          : 'text-neutral-600 hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filtrar por región"
                  value={regionFilter}
                  onChange={(e) => setRegionFilter(e.target.value)}
                  className="min-h-[36px] rounded-xl border border-neutral-200 bg-neutral-50 px-2.5 text-xs text-neutral-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-950 dark:border-neutral-800 dark:bg-[#0f0f0f] dark:text-neutral-200 dark:focus-visible:ring-white"
                >
                  <option value="ALL">Todas las regiones</option>
                  {availableRegions.map((code) => (
                    <option key={code} value={code}>
                      Región {code}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filtrar por estado"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as 'ALL' | GameStatus)}
                  className="min-h-[36px] rounded-xl border border-neutral-200 bg-neutral-50 px-2.5 text-xs text-neutral-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-950 dark:border-neutral-800 dark:bg-[#0f0f0f] dark:text-neutral-200 dark:focus-visible:ring-white"
                >
                  <option value="ALL">Todos los estados</option>
                  <option value="ready">Listo</option>
                  <option value="needs-split">Requiere división</option>
                  <option value="duplicate">Duplicado</option>
                  <option value="missing-part">Parte faltante</option>
                  <option value="id-mismatch">Discrepancia ID</option>
                  <option value="invalid">Inválido</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={isMutating || isScanning}
                  onClick={onPrepareSd}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-neutral-200 px-2.5 text-xs font-medium text-neutral-700 transition-colors hover:border-neutral-400 disabled:opacity-40 dark:border-neutral-700 dark:text-neutral-200 dark:hover:border-neutral-500 whitespace-nowrap"
                  title="Crear estructura de carpetas wbfs/, games/ y carátulas en la SD"
                >
                  <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Preparar SD</span>
                </button>
                <button
                  type="button"
                  disabled={isMutating || isScanning || entries.length === 0}
                  onClick={onVerifyIntegrity}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-neutral-200 px-2.5 text-xs font-medium text-neutral-700 transition-colors hover:border-neutral-400 disabled:opacity-40 dark:border-neutral-700 dark:text-neutral-200 dark:hover:border-neutral-500 whitespace-nowrap"
                  title="Comprobar cabeceras, partes y posibles truncamientos en la SD"
                >
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Verificar SD</span>
                </button>
                {nonStandardAll.length > 0 && (
                  <button
                    type="button"
                    disabled={isMutating}
                    onClick={() => onRequestStandardize(nonStandardAll)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-neutral-950 px-2.5 text-xs font-medium text-white transition-colors hover:bg-neutral-800 disabled:opacity-40 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200 whitespace-nowrap"
                    title="Estandarizar todas las rutas no estándar de la SD"
                  >
                    <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Estandarizar todo ({nonStandardAll.length})</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={entries.length === 0}
                  onClick={() =>
                    triggerDownload(
                      exportLibraryToJson(entries),
                      'inventario-wiiconverter.json',
                      'application/json;charset=utf-8',
                    )
                  }
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-neutral-200 px-2.5 text-xs font-medium text-neutral-700 transition-colors hover:border-neutral-400 disabled:opacity-40 dark:border-neutral-700 dark:text-neutral-200 dark:hover:border-neutral-500 whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>JSON</span>
                </button>
                <button
                  type="button"
                  disabled={entries.length === 0}
                  onClick={() =>
                    triggerDownload(
                      exportLibraryToCsv(entries),
                      'inventario-wiiconverter.csv',
                      'text/csv;charset=utf-8',
                    )
                  }
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-neutral-200 px-2.5 text-xs font-medium text-neutral-700 transition-colors hover:border-neutral-400 disabled:opacity-40 dark:border-neutral-700 dark:text-neutral-200 dark:hover:border-neutral-500 whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>CSV</span>
                </button>
              </div>
            </div>

            {/* Contextual bulk selection bar */}
            {filtered.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2 dark:border-neutral-800 dark:bg-[#111111]">
                <button
                  type="button"
                  onClick={() => onSelectAllVisible(visibleIds)}
                  className="inline-flex items-center gap-2 text-xs font-medium text-neutral-800 dark:text-neutral-200"
                >
                  {allVisibleSelected ? (
                    <CheckSquare className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Square className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span className="tabular-mono">
                    {selectedEntries.length > 0
                      ? `${selectedEntries.length} seleccionado${selectedEntries.length === 1 ? '' : 's'}`
                      : 'Seleccionar visibles'}
                  </span>
                </button>

                {selectedEntries.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isMutating || nonStandardSelectedCount === 0}
                      onClick={() => onRequestStandardize(selectedEntries)}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-neutral-300 bg-white px-2.5 text-xs font-medium text-neutral-900 transition-colors hover:border-neutral-500 disabled:opacity-40 dark:border-neutral-700 dark:bg-[#171717] dark:text-neutral-100 dark:hover:border-neutral-500 whitespace-nowrap"
                    >
                      <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Estandarizar nombres</span>
                    </button>
                    <button
                      type="button"
                      disabled={isMutating}
                      onClick={() => onRequestExtract(selectedEntries)}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-neutral-300 bg-white px-2.5 text-xs font-medium text-neutral-900 transition-colors hover:border-neutral-500 disabled:opacity-40 dark:border-neutral-700 dark:bg-[#171717] dark:text-neutral-100 dark:hover:border-neutral-500 whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Extraer</span>
                    </button>
                    <button
                      type="button"
                      disabled={isMutating}
                      onClick={() => onRequestDelete(selectedEntries)}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-neutral-950 px-2.5 text-xs font-medium text-white transition-colors hover:bg-neutral-800 disabled:opacity-40 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200 whitespace-nowrap"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Eliminar</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* List */}
          <div className="native-scroll max-h-[560px] flex-1 overflow-y-auto p-4">
            {isScanning || isMutating ? (
              <div className="py-12 text-center">
                <RefreshCw className="mx-auto h-5 w-5 animate-spin text-neutral-500" aria-hidden="true" />
                <p className="mt-3 text-sm font-medium text-neutral-800 dark:text-neutral-200">
                  {scanStatus || 'Procesando unidad SD...'}
                </p>
              </div>
            ) : entries.length === 0 ? (
              <div className="py-12 text-center">
                <p className="text-sm text-neutral-500 dark:text-neutral-400">
                  No se encontraron copias de Wii (<span className="tabular-mono">wbfs/</span>) ni GameCube (<span className="tabular-mono">games/</span>).
                </p>
              </div>
            ) : filtered.length === 0 ? (
              <div className="py-12 text-center">
                <p className="text-sm text-neutral-500 dark:text-neutral-400">
                  Ningún juego coincide con los filtros activos.
                </p>
              </div>
            ) : (
              <ul className="space-y-2.5">
                {filtered.map((entry) => {
                  const isSelected = selectedIds.has(entry.id);
                  return (
                    <li
                      key={entry.id}
                      className={`rounded-xl border p-3 transition-colors ${
                        isSelected
                          ? 'border-neutral-900 bg-neutral-100/80 dark:border-white dark:bg-neutral-800/50'
                          : 'border-neutral-200 bg-neutral-50/70 hover:border-neutral-400 dark:border-neutral-800 dark:bg-[#111111] dark:hover:border-neutral-600'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <button
                          type="button"
                          onClick={() => onToggleSelect(entry.id)}
                          aria-label={`Seleccionar ${entry.displayName}`}
                          aria-pressed={isSelected}
                          className="mt-1 shrink-0 text-neutral-600 hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-white"
                        >
                          {isSelected ? (
                            <CheckSquare className="h-4.5 w-4.5" aria-hidden="true" />
                          ) : (
                            <Square className="h-4.5 w-4.5" aria-hidden="true" />
                          )}
                        </button>

                        <ConsoleIconBox consoleType={entry.consoleType} size="md" />

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="truncate text-sm font-semibold text-neutral-950 dark:text-white">
                              {entry.displayName}
                            </h3>
                            <span
                              className={`rounded-lg px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${
                                !entry.isStandardPath && entry.primaryStatus === 'ready'
                                  ? 'border border-dashed border-neutral-400 bg-neutral-100/70 text-neutral-800 dark:border-neutral-600 dark:bg-neutral-800/60 dark:text-neutral-200'
                                  : getStatusBadgeClass(entry.primaryStatus)
                              }`}
                            >
                              {!entry.isStandardPath && entry.primaryStatus === 'ready'
                                ? entry.layout === 'legacy-flat'
                                  ? 'Formato antiguo'
                                  : 'Ruta no estándar'
                                : getStatusLabel(entry.primaryStatus)}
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
                            {entry.consoleType === 'gamecube' && entry.parsed.discNumber > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>D{entry.parsed.discNumber + 1}</span>
                              </>
                            )}
                            {entry.parts.length > 1 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{entry.parts.length} partes</span>
                              </>
                            )}
                          </div>

                          <p className="tabular-mono selectable-data mt-1 truncate text-[11px] text-neutral-500 dark:text-neutral-400">
                            {entry.folderPath}
                          </p>

                          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onInspect(entry)}
                              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 transition-colors hover:border-neutral-400 dark:border-neutral-700 dark:bg-[#171717] dark:text-neutral-200 dark:hover:border-neutral-500"
                            >
                              <Info className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Inspeccionar</span>
                            </button>

                            {!entry.isStandardPath && entry.parsed.gameId && (
                              <button
                                type="button"
                                disabled={isMutating}
                                onClick={() => onRequestStandardize([entry])}
                                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 transition-colors hover:border-neutral-400 dark:border-neutral-700 dark:bg-[#171717] dark:text-neutral-200 dark:hover:border-neutral-500"
                              >
                                <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Estandarizar</span>
                              </button>
                            )}

                            <button
                              type="button"
                              disabled={isMutating}
                              onClick={() => onRequestExtract([entry])}
                              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 transition-colors hover:border-neutral-400 dark:border-neutral-700 dark:bg-[#171717] dark:text-neutral-200 dark:hover:border-neutral-500"
                            >
                              <Download className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Extraer</span>
                            </button>

                            <button
                              type="button"
                              disabled={isMutating}
                              onClick={() => onRequestDelete([entry])}
                              className="ml-auto inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-neutral-200 bg-white text-neutral-500 transition-colors hover:border-neutral-400 hover:text-neutral-950 dark:border-neutral-700 dark:bg-[#171717] dark:text-neutral-400 dark:hover:border-neutral-500 dark:hover:text-white"
                              aria-label={`Eliminar ${entry.displayName}`}
                              title="Eliminar de la SD"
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
        </>
      )}
    </section>
  );
};
