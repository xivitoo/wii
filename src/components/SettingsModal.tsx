import React, {useEffect, useRef, useState} from 'react';
import {RefreshCw, Trash2, Upload, X} from 'lucide-react';
import type {
  AppSettings,
  ChunkSizeOption,
  CoverLoaderTarget,
  CoverType,
  GameTDBMeta,
  NamePriority,
  OperationHistoryEntry,
  RedumpMeta,
  SplitPreset,
  WiiScrubMode,
} from '../types/domain.ts';
import type {ConversionCapabilities} from '../core/conversion/engine.ts';
import type {BundledDataManifest} from '../core/data/remoteSync.ts';
import {SAMPLE_GAMETDB_TITLES_TXT} from '../core/naming/paths.ts';
import {formatBytes} from '../core/fs/fat32.ts';

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  gameTdbMeta: GameTDBMeta | null;
  redumpMeta: RedumpMeta | null;
  dataManifest: BundledDataManifest | null;
  wasmCaps: ConversionCapabilities | null;
  history: OperationHistoryEntry[];
  onClose: () => void;
  onUpdateSettings: (next: AppSettings) => void;
  onImportGameTdbText: (content: string, sourceName: string) => Promise<void>;
  onSyncGameTdbFromWeb: () => Promise<void>;
  onClearGameTdb: () => Promise<void>;
  onImportRedumpText: (content: string, sourceName: string) => Promise<void>;
  onSyncRedumpFromWeb: () => Promise<void>;
  onClearRedump: () => Promise<void>;
  onClearHistory: () => Promise<void>;
}

function formatSyncDate(iso?: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('es-ES', {day: '2-digit', month: '2-digit', year: 'numeric'});
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  gameTdbMeta,
  redumpMeta,
  dataManifest,
  wasmCaps,
  history,
  onClose,
  onUpdateSettings,
  onImportGameTdbText,
  onSyncGameTdbFromWeb,
  onClearGameTdb,
  onImportRedumpText,
  onSyncRedumpFromWeb,
  onClearRedump,
  onClearHistory,
}) => {
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [syncingTarget, setSyncingTarget] = useState<'tdb' | 'redump' | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const redumpFileRef = useRef<HTMLInputElement>(null);

  const syncDateLabel = formatSyncDate(dataManifest?.updatedAt);
  const hasBundledTdb = Boolean(dataManifest?.gametdbTitles.available);
  const hasBundledRedump = Boolean(
    dataManifest?.redumpWii.available || dataManifest?.redumpGc.available,
  );

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleFileImport = async (file: File) => {
    setImportStatus('Importando diccionario...');
    try {
      const text = await file.text();
      await onImportGameTdbText(text, file.name);
      setImportStatus(`Diccionario importado desde ${file.name}.`);
    } catch {
      setImportStatus('No se pudo leer el archivo titles.txt.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-title"
    >
      <div
        className="native-scroll max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-neutral-200 bg-white p-5 shadow-2xl sm:p-6 dark:border-neutral-800 dark:bg-[#171717]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-neutral-200 pb-4 dark:border-neutral-800">
          <div>
            <h2 id="settings-title" className="text-base font-semibold text-neutral-950 dark:text-white">
              GameTDB y ajustes
            </h2>
            <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
              Preferencias guardadas localmente en IndexedDB.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-neutral-200 text-neutral-500 hover:border-neutral-400 dark:border-neutral-700 dark:text-neutral-300"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-5 space-y-5">
          {/* GameTDB Dictionary */}
          <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 dark:border-neutral-800 dark:bg-[#111111]">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-neutral-950 dark:text-white">
                  Diccionario GameTDB (titles.txt)
                </h3>
                <p className="tabular-mono mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                  {gameTdbMeta
                    ? `${gameTdbMeta.count.toLocaleString('es-ES')} títulos en caché (${gameTdbMeta.sourceName})`
                    : 'Sin diccionario cargado'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileRef}
                  type="file"
                  accept=".txt,.xml"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleFileImport(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  disabled={!hasBundledTdb || syncingTarget !== null}
                  onClick={() => {
                    setSyncingTarget('tdb');
                    setImportStatus('Actualizando diccionario GameTDB desde la web...');
                    void onSyncGameTdbFromWeb()
                      .then(() => setImportStatus('Diccionario GameTDB actualizado desde la web.'))
                      .catch((err: unknown) =>
                        setImportStatus(
                          err instanceof Error
                            ? err.message
                            : 'No se pudo actualizar GameTDB desde la web.',
                        ),
                      )
                      .finally(() => setSyncingTarget(null));
                  }}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-neutral-950 px-3 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-50 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${syncingTarget === 'tdb' ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>Actualizar desde web</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-neutral-300 bg-white px-3 text-xs font-medium text-neutral-800 hover:border-neutral-500 dark:border-neutral-700 dark:bg-[#171717] dark:text-neutral-200"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Importar titles.txt / XML</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await onImportGameTdbText(SAMPLE_GAMETDB_TITLES_TXT, 'Catálogo curado ES/EN');
                    setImportStatus('Catálogo curado de ejemplo cargado en IndexedDB.');
                  }}
                  className="inline-flex min-h-[36px] items-center rounded-xl border border-neutral-300 bg-white px-3 text-xs font-medium text-neutral-800 hover:border-neutral-500 dark:border-neutral-700 dark:bg-[#171717] dark:text-neutral-200"
                >
                  Cargar ejemplo curado
                </button>
                {gameTdbMeta && (
                  <button
                    type="button"
                    onClick={async () => {
                      await onClearGameTdb();
                      setImportStatus('Caché de GameTDB vaciada.');
                    }}
                    className="inline-flex h-[36px] w-[36px] items-center justify-center rounded-xl border border-neutral-300 bg-white text-neutral-600 hover:border-neutral-500 dark:border-neutral-700 dark:bg-[#171717] dark:text-neutral-300"
                    aria-label="Borrar caché GameTDB"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
            <p className="mt-2 text-[11px] text-neutral-500 dark:text-neutral-400">
              {hasBundledTdb && dataManifest
                ? `Sincronizado en /wii/data/: ${dataManifest.gametdbTitles.count.toLocaleString('es-ES')} títulos ES/EN${syncDateLabel ? ` (${syncDateLabel})` : ''}. `
                : 'GitHub Actions sincroniza automáticamente titles.txt (ES/EN) cada semana en /wii/data/. '}
              También puedes importar manualmente{' '}
              <span className="tabular-mono">wiitdb.xml</span> o{' '}
              <span className="tabular-mono">titles.txt</span> desde{' '}
              <a
                href="https://www.gametdb.com/Wii/Downloads"
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-neutral-900 dark:hover:text-white"
              >
                gametdb.com/Wii/Downloads
              </a>
              .
            </p>
            {importStatus && (
              <p className="mt-2 text-xs text-neutral-700 dark:text-neutral-300">{importStatus}</p>
            )}
          </div>

          {/* Redump DAT Verification Index */}
          <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 dark:border-neutral-800 dark:bg-[#111111]">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-neutral-950 dark:text-white">
                  Índice Redump (.dat / hashes)
                </h3>
                <p className="tabular-mono mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                  {redumpMeta
                    ? `${redumpMeta.count.toLocaleString('es-ES')} firmas en caché (${redumpMeta.sourceName})`
                    : 'Sin archivo Redump importado'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={redumpFileRef}
                  type="file"
                  accept=".dat,.xml,.txt"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      setImportStatus('Importando índice Redump...');
                      void f
                        .text()
                        .then((txt) => onImportRedumpText(txt, f.name))
                        .then(() => setImportStatus(`Índice Redump importado desde ${f.name}.`))
                        .catch(() => setImportStatus('No se pudo analizar el archivo .dat de Redump.'));
                    }
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  disabled={!hasBundledRedump || syncingTarget !== null}
                  onClick={() => {
                    setSyncingTarget('redump');
                    setImportStatus('Actualizando índice Redump desde la web...');
                    void onSyncRedumpFromWeb()
                      .then(() => setImportStatus('Índice Redump actualizado desde la web.'))
                      .catch((err: unknown) =>
                        setImportStatus(
                          err instanceof Error
                            ? err.message
                            : 'No se pudo actualizar Redump desde la web.',
                        ),
                      )
                      .finally(() => setSyncingTarget(null));
                  }}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-neutral-950 px-3 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-50 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${syncingTarget === 'redump' ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>Actualizar desde web</span>
                </button>
                <button
                  type="button"
                  onClick={() => redumpFileRef.current?.click()}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-neutral-300 bg-white px-3 text-xs font-medium text-neutral-800 hover:border-neutral-500 dark:border-neutral-700 dark:bg-[#171717] dark:text-neutral-200"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Importar .dat</span>
                </button>
                {redumpMeta && (
                  <button
                    type="button"
                    onClick={async () => {
                      await onClearRedump();
                      setImportStatus('Índice Redump vaciado.');
                    }}
                    className="inline-flex h-[36px] w-[36px] items-center justify-center rounded-xl border border-neutral-300 bg-white text-neutral-600 hover:border-neutral-500 dark:border-neutral-700 dark:bg-[#171717] dark:text-neutral-300"
                    aria-label="Borrar índice Redump"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
            <p className="mt-1.5 text-[11px] text-neutral-500 dark:text-neutral-400">
              {hasBundledRedump && dataManifest
                ? `Disponible en /wii/data/: Wii (${dataManifest.redumpWii.count.toLocaleString('es-ES')}) · GC (${dataManifest.redumpGc.count.toLocaleString('es-ES')})${syncDateLabel ? ` · ${syncDateLabel}` : ''}. `
                : 'Sin copia sincronizada en /wii/data/ (Redump puede limitar descargas automáticas; en GitHub Actions puedes definir REDUMP_WII_DAT_URL / REDUMP_GC_DAT_URL). '}
              Al calcular CRC32 / SHA-1 en el inspector se contrastará automáticamente contra las firmas cargadas.
            </p>
          </div>

          {/* Transfer & Naming Settings */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="name-priority" className="block text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                Prioridad de nombres
              </label>
              <select
                id="name-priority"
                value={settings.namePriority}
                onChange={(e) =>
                  onUpdateSettings({...settings, namePriority: e.target.value as NamePriority})
                }
                className="mt-1.5 min-h-[40px] w-full rounded-xl border border-neutral-200 bg-neutral-50 px-3 text-xs text-neutral-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-950 dark:border-neutral-800 dark:bg-[#111111] dark:text-neutral-100 dark:focus-visible:ring-white"
              >
                <option value="gametdb-first">GameTDB &gt; Interno &gt; Archivo</option>
                <option value="internal-first">Interno &gt; GameTDB &gt; Archivo</option>
                <option value="filename-first">Archivo &gt; GameTDB &gt; Interno</option>
              </select>
            </div>

            <div>
              <label htmlFor="split-preset" className="block text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                Límite de división FAT32
              </label>
              <select
                id="split-preset"
                value={settings.splitPreset}
                onChange={(e) =>
                  onUpdateSettings({...settings, splitPreset: e.target.value as SplitPreset})
                }
                className="tabular-mono mt-1.5 min-h-[40px] w-full rounded-xl border border-neutral-200 bg-neutral-50 px-3 text-xs text-neutral-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-950 dark:border-neutral-800 dark:bg-[#111111] dark:text-neutral-100 dark:focus-visible:ring-white"
              >
                <option value="fat32-4g">4 GiB − 32 KiB (0xFFFF8000)</option>
                <option value="fat32-2g">2 GiB (0x80000000)</option>
              </select>
            </div>

            <div>
              <span className="block text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                Tamaño de bloque (streaming pipelined)
              </span>
              <div
                role="group"
                aria-label="Tamaño de chunk"
                className="mt-1.5 flex items-center gap-1 rounded-xl border border-neutral-200 bg-neutral-50 p-1 dark:border-neutral-800 dark:bg-[#111111]"
              >
                {([8, 16, 32] as ChunkSizeOption[]).map((size) => {
                  const active = settings.chunkSizeMiB === size;
                  return (
                    <button
                      key={size}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onUpdateSettings({...settings, chunkSizeMiB: size})}
                      className={`tabular-mono min-h-[32px] flex-1 rounded-lg text-xs font-medium transition-colors ${
                        active
                          ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-950'
                          : 'text-neutral-600 hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-white'
                      }`}
                    >
                      {size} MiB
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="wii-scrub-mode" className="block text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                Scrubbing en Wii .iso → .wbfs
              </label>
              <select
                id="wii-scrub-mode"
                value={settings.wiiScrubMode}
                onChange={(e) =>
                  onUpdateSettings({...settings, wiiScrubMode: e.target.value as WiiScrubMode})
                }
                className="mt-1.5 min-h-[40px] w-full rounded-xl border border-neutral-200 bg-neutral-50 px-3 text-xs text-neutral-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-950 dark:border-neutral-800 dark:bg-[#111111] dark:text-neutral-100 dark:focus-visible:ring-white"
              >
                <option value="update-and-padding">
                  Omitir partición UPDATE y relleno exterior (recomendado, ahorra espacio)
                </option>
                <option value="zero-only">
                  Solo bloques en cero (conserva tabla de particiones intacta)
                </option>
              </select>
            </div>

            <div className="flex flex-col justify-end gap-2">
              <label className="flex min-h-[40px] w-full cursor-pointer items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-neutral-50 px-3 text-xs font-medium text-neutral-900 dark:border-neutral-800 dark:bg-[#111111] dark:text-neutral-100">
                <span>Unir partes .wbf* al extraer</span>
                <input
                  type="checkbox"
                  checked={settings.joinOnExtract}
                  onChange={(e) =>
                    onUpdateSettings({...settings, joinOnExtract: e.target.checked})
                  }
                  className="h-4 w-4 accent-neutral-950 dark:accent-white"
                />
              </label>
              <label className="flex min-h-[40px] w-full cursor-pointer items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-neutral-50 px-3 text-xs font-medium text-neutral-900 dark:border-neutral-800 dark:bg-[#111111] dark:text-neutral-100">
                <span>Verificar cabecera tras escribir en SD</span>
                <input
                  type="checkbox"
                  checked={settings.verifyAfterWrite}
                  onChange={(e) =>
                    onUpdateSettings({...settings, verifyAfterWrite: e.target.checked})
                  }
                  className="h-4 w-4 accent-neutral-950 dark:accent-white"
                />
              </label>
            </div>
          </div>

          {/* Format support matrix */}
          <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 text-xs dark:border-neutral-800 dark:bg-[#111111]">
            <h3 className="font-semibold text-neutral-950 dark:text-white">
              Soporte real de formatos en navegador
            </h3>
            <ul className="mt-2.5 space-y-1.5 text-neutral-700 dark:text-neutral-300">
              <li className="flex items-center justify-between gap-2">
                <span><strong className="tabular-mono">Wii .wbfs / .wbf*</strong> (copia y división FAT32)</span>
                <span className="rounded-lg bg-neutral-900 px-2 py-0.5 text-[10px] font-medium text-white dark:bg-white dark:text-neutral-950">Nativo</span>
              </li>
              <li className="flex items-center justify-between gap-2">
                <span><strong className="tabular-mono">GameCube .iso / .gcm</strong> (game.iso / disc2.iso)</span>
                <span className="rounded-lg bg-neutral-900 px-2 py-0.5 text-[10px] font-medium text-white dark:bg-white dark:text-neutral-950">Nativo</span>
              </li>
              <li className="flex items-center justify-between gap-2">
                <span><strong className="tabular-mono">Wii .iso → .wbfs</strong> (scrubbing sin pérdida + split)</span>
                <span className="rounded-lg bg-neutral-900 px-2 py-0.5 text-[10px] font-medium text-white dark:bg-white dark:text-neutral-950">Nativo</span>
              </li>
              <li className="flex items-center justify-between gap-2">
                <span><strong className="tabular-mono">.gcz</strong> (descompresión deflate → ISO / WBFS)</span>
                <span className="rounded-lg bg-neutral-900 px-2 py-0.5 text-[10px] font-medium text-white dark:bg-white dark:text-neutral-950">Nativo</span>
              </li>
              <li className="flex items-center justify-between gap-2">
                <span><strong className="tabular-mono">.rvz / .wia</strong> (Zstd/LZMA Dolphin)</span>
                <span className="rounded-lg border border-dashed border-neutral-400 px-2 py-0.5 text-[10px] font-medium text-neutral-700 dark:border-neutral-600 dark:text-neutral-300">
                  {wasmCaps?.wasmLoaded ? 'WASM' : 'Requiere WASM'}
                </span>
              </li>
            </ul>
          </div>

          {/* Optional Cover Art */}
          <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 dark:border-neutral-800 dark:bg-[#111111]">
            <h3 className="text-xs font-semibold text-neutral-950 dark:text-white">
              Carátulas opcionales (compatible con CORS)
            </h3>
            <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
              Se construye la ruta <span className="tabular-mono">{'{base}/{tipo}/{GAMEID}.png'}</span>. La vista previa funciona directamente por <span className="tabular-mono">&lt;img&gt;</span>; para guardar los PNG dentro de la SD desde GitHub Pages se necesita un proxy CORS (GameTDB no envía cabeceras CORS y no replicamos gigabytes de imágenes en el repositorio). Si prefieres, usa «Abrir PNG» en el inspector.
            </p>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <input
                type="url"
                value={settings.coverBaseUrl}
                onChange={(e) => onUpdateSettings({...settings, coverBaseUrl: e.target.value})}
                placeholder="https://tu-proxy-cors.ejemplo/wii/ES"
                className="min-h-[38px] rounded-xl border border-neutral-200 bg-white px-3 text-xs text-neutral-950 placeholder:text-neutral-400 sm:col-span-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-950 dark:border-neutral-800 dark:bg-[#0f0f0f] dark:text-white dark:placeholder:text-neutral-500 dark:focus-visible:ring-white"
              />
              <select
                value={settings.coverType}
                onChange={(e) =>
                  onUpdateSettings({...settings, coverType: e.target.value as CoverType})
                }
                aria-label="Tipo de carátula"
                className="min-h-[38px] rounded-xl border border-neutral-200 bg-white px-3 text-xs text-neutral-950 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-950 dark:border-neutral-800 dark:bg-[#0f0f0f] dark:text-white dark:focus-visible:ring-white"
              >
                <option value="cover">2D</option>
                <option value="cover3D">3D</option>
                <option value="disc">Disco</option>
              </select>
            </div>
            <div className="mt-3">
              <label htmlFor="cover-loader-target" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                Carpeta destino al guardar carátulas en SD (y en «Preparar SD»)
              </label>
              <select
                id="cover-loader-target"
                value={settings.coverLoaderTarget}
                onChange={(e) =>
                  onUpdateSettings({
                    ...settings,
                    coverLoaderTarget: e.target.value as CoverLoaderTarget,
                  })
                }
                className="tabular-mono mt-1 min-h-[38px] w-full rounded-xl border border-neutral-200 bg-white px-3 text-xs text-neutral-950 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-950 dark:border-neutral-800 dark:bg-[#0f0f0f] dark:text-white dark:focus-visible:ring-white"
              >
                <option value="usbloader_gx">USB Loader GX (apps/usbloader_gx/images/)</option>
                <option value="wiiflow">WiiFlow (wiiflow/boxcovers/)</option>
              </select>
            </div>
          </div>

          {/* Runtime Isolation & WASM Engine status */}
          <div className="rounded-xl border border-dashed border-neutral-400 bg-neutral-100/70 p-4 text-xs dark:border-neutral-600 dark:bg-neutral-800/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold text-neutral-950 dark:text-white">
                Entorno de ejecución y WebAssembly (wasm/)
              </h3>
              <span
                className={`rounded-lg px-2 py-0.5 text-[11px] font-medium ${
                  wasmCaps?.multithreaded
                    ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-950'
                    : 'border border-neutral-400 bg-white text-neutral-800 dark:border-neutral-500 dark:bg-[#171717] dark:text-neutral-200'
                }`}
              >
                {wasmCaps?.multithreaded ? 'Multihilo (COOP/COEP)' : 'Streaming nativo'}
              </span>
            </div>
            <p className="mt-1.5 leading-relaxed text-neutral-700 dark:text-neutral-300">
              {wasmCaps?.multithreaded
                ? 'Aislamiento cross-origin activo con SharedArrayBuffer habilitado.'
                : 'Las transferencias y conversiones ISO → WBFS / GCZ ya usan Workers pipelined con doble búfer. Para habilitar SharedArrayBuffer en GitHub Pages puedes activar el helper COOP/COEP:'}
            </p>
            {!wasmCaps?.multithreaded &&
              typeof window !== 'undefined' &&
              window.self === window.top &&
              'serviceWorker' in navigator && (
                <button
                  type="button"
                  onClick={() => {
                    const base = import.meta.env.BASE_URL || '/';
                    const normalized = base.endsWith('/') ? base : `${base}/`;
                    void navigator.serviceWorker
                      .register(`${normalized}coi-worker.js`, {scope: normalized})
                      .then(() => window.location.reload())
                      .catch(() => setImportStatus('No se pudo registrar coi-worker.js en este entorno.'));
                  }}
                  className="mt-2.5 inline-flex min-h-[34px] items-center rounded-xl border border-neutral-400 bg-white px-3 text-xs font-medium text-neutral-900 hover:border-neutral-600 dark:border-neutral-500 dark:bg-[#171717] dark:text-neutral-100"
                >
                  Activar aislamiento COOP/COEP (recarga)
                </button>
              )}
          </div>

          {/* Operation history */}
          <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 dark:border-neutral-800 dark:bg-[#111111]">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-neutral-950 dark:text-white">
                Historial reciente ({history.length})
              </h3>
              {history.length > 0 && (
                <button
                  type="button"
                  onClick={() => void onClearHistory()}
                  className="text-xs font-medium text-neutral-500 hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-white"
                >
                  Limpiar historial
                </button>
              )}
            </div>
            {history.length === 0 ? (
              <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">
                Sin operaciones registradas todavía.
              </p>
            ) : (
              <ul className="native-scroll mt-2.5 max-h-40 space-y-1.5 overflow-y-auto text-xs">
                {history.slice(0, 20).map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 dark:border-neutral-800 dark:bg-[#0f0f0f]"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="font-medium text-neutral-900 dark:text-neutral-100">
                        {item.title}
                      </span>
                      <span className="ml-2 text-neutral-500 dark:text-neutral-400">
                        {item.detail}
                      </span>
                    </div>
                    <span className="tabular-mono shrink-0 text-[11px] text-neutral-500 dark:text-neutral-400">
                      {item.bytes ? formatBytes(item.bytes, 1) : item.status}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
