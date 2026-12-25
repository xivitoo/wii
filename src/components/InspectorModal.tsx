import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Check, Copy, Download, ExternalLink, Hash, X} from 'lucide-react';
import type {
  AppSettings,
  HashResult,
  LocalGameEntry,
  RedumpMatchResult,
  RedumpMeta,
  SDGameEntry,
} from '../types/domain.ts';
import {
  getFormatLabel,
  getStatusBadgeClass,
  getStatusLabel,
} from '../core/binary/parser.ts';
import {formatBytes, formatExactBytes} from '../core/fs/fat32.ts';
import {toHex} from '../core/binary/constants.ts';
import {findRedumpByHash} from '../db/indexedDb.ts';
import {CoverArtCard} from './AppGraphics.tsx';
import type {HashWorkerInMessage, HashWorkerOutMessage} from '../workers/hashWorker.ts';

export type InspectedItem =
  | {source: 'local'; entry: LocalGameEntry}
  | {source: 'sd'; entry: SDGameEntry};

interface InspectorModalProps {
  item: InspectedItem | null;
  autoStartHash: boolean;
  gameTdbMap: Map<string, string>;
  redumpMeta: RedumpMeta | null;
  sdConnected: boolean;
  settings: AppSettings;
  onClose: () => void;
  onHashComputed: (item: InspectedItem, result: HashResult) => void;
  onSaveCoverToSd: (gameId: string, blob: Blob) => Promise<string>;
}

export const InspectorModal: React.FC<InspectorModalProps> = ({
  item,
  autoStartHash,
  gameTdbMap,
  redumpMeta,
  sdConnected,
  settings,
  onClose,
  onHashComputed,
  onSaveCoverToSd,
}) => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [hashing, setHashing] = useState(false);
  const [hashProgress, setHashProgress] = useState({bytes: 0, total: 0, part: ''});
  const [hashResult, setHashResult] = useState<HashResult | null>(null);
  const [hashError, setHashError] = useState<string | null>(null);
  const [expectedHash, setExpectedHash] = useState('');
  const [redumpMatch, setRedumpMatch] = useState<RedumpMatchResult | null>(null);
  const [coverStatus, setCoverStatus] = useState<string | null>(null);
  const [savingCover, setSavingCover] = useState(false);
  const workerRef = useRef<Worker | null>(null);
  const taskIdRef = useRef<string | null>(null);

  const stopWorker = useCallback(() => {
    if (workerRef.current && taskIdRef.current) {
      workerRef.current.postMessage({type: 'cancel', taskId: taskIdRef.current} satisfies HashWorkerInMessage);
    }
    workerRef.current?.terminate();
    workerRef.current = null;
    taskIdRef.current = null;
    setHashing(false);
  }, []);

  const startHash = useCallback(
    (target: InspectedItem) => {
      stopWorker();
      setHashError(null);
      setHashing(true);
      const taskId = `hash-${Date.now()}`;
      taskIdRef.current = taskId;
      setHashProgress({bytes: 0, total: target.entry.totalSize, part: ''});

      const worker = new Worker(new URL('../workers/hashWorker.ts', import.meta.url), {
        type: 'module',
      });
      workerRef.current = worker;

      worker.onmessage = (event: MessageEvent<HashWorkerOutMessage>) => {
        const msg = event.data;
        if (msg.taskId !== taskId) return;
        if (msg.type === 'progress') {
          setHashProgress({
            bytes: msg.bytesHashed,
            total: msg.totalBytes,
            part: msg.currentPartName,
          });
        } else if (msg.type === 'done') {
          const result: HashResult = {
            crc32: msg.crc32,
            sha1: msg.sha1,
            bytesHashed: msg.bytesHashed,
            elapsedMs: msg.elapsedMs,
            computedAt: Date.now(),
          };
          setHashResult(result);
          setHashing(false);
          onHashComputed(target, result);
          worker.terminate();
          workerRef.current = null;
        } else if (msg.type === 'cancelled') {
          setHashing(false);
          worker.terminate();
          workerRef.current = null;
        } else if (msg.type === 'error') {
          setHashError(msg.message);
          setHashing(false);
          worker.terminate();
          workerRef.current = null;
        }
      };

      worker.postMessage({
        type: 'hash',
        taskId,
        chunkSizeMiB: Math.min(16, settings.chunkSizeMiB),
        parts: target.entry.parts.map((p) => ({
          name: p.name,
          file: p.file,
          handle: p.handle,
          partIndex: p.partIndex,
        })),
      } satisfies HashWorkerInMessage);
    },
    [onHashComputed, settings.chunkSizeMiB, stopWorker],
  );

  useEffect(() => {
    if (!item) {
      stopWorker();
      return;
    }
    setHashResult(item.entry.lastHash ?? null);
    setHashError(null);
    setExpectedHash('');
    setRedumpMatch(null);
    setCoverStatus(null);
    if (autoStartHash) {
      startHash(item);
    }
    return () => {
      stopWorker();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item, autoStartHash]);

  useEffect(() => {
    if (!hashResult || !redumpMeta || redumpMeta.count === 0) {
      setRedumpMatch(null);
      return;
    }
    let active = true;
    void findRedumpByHash({
      sha1: hashResult.sha1,
      crc32: hashResult.crc32,
      size: hashResult.bytesHashed,
    }).then((res) => {
      if (active) setRedumpMatch(res);
    });
    return () => {
      active = false;
    };
  }, [hashResult, redumpMeta]);

  useEffect(() => {
    if (!item) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [item, onClose]);

  if (!item) return null;

  const {entry} = item;
  const parsed = entry.parsed;
  const tdbTitle = parsed.gameId ? gameTdbMap.get(parsed.gameId.toUpperCase()) : undefined;
  const proposedPath =
    item.source === 'local' ? item.entry.proposedSdPath : item.entry.expectedPath;

  const copyText = (key: string, text: string) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
    });
  };

  const normalizedExpected = expectedHash.trim().toUpperCase().replace(/^0X/, '');
  const hashMatchState = !hashResult || !normalizedExpected
    ? null
    : normalizedExpected === hashResult.crc32 || normalizedExpected === hashResult.sha1
      ? 'match'
      : 'mismatch';

  const hashPct =
    hashProgress.total > 0
      ? Math.min(100, Math.round((hashProgress.bytes / hashProgress.total) * 100))
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="inspector-title"
    >
      <div
        className="native-scroll max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-neutral-200 bg-white p-5 shadow-2xl sm:p-6 dark:border-neutral-800 dark:bg-[#171717]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-neutral-200 pb-4 dark:border-neutral-800">
          <div className="min-w-0">
            <h2
              id="inspector-title"
              className="truncate text-lg font-semibold tracking-tight text-neutral-950 dark:text-white"
            >
              Inspector binario
            </h2>
            <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
              {item.source === 'local' ? 'Copia local' : 'Tarjeta SD / USB'} · Lectura por cabecera
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-neutral-200 text-neutral-600 hover:border-neutral-400 hover:text-neutral-950 dark:border-neutral-700 dark:text-neutral-300 dark:hover:border-neutral-500 dark:hover:text-white"
            aria-label="Cerrar inspector"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Overview header with optional cover card */}
        <div className="mt-5 flex flex-col gap-4 sm:flex-row sm:items-start">
          <div className="flex w-28 shrink-0 flex-col items-stretch gap-1.5">
            <CoverArtCard
              gameId={parsed.gameId}
              consoleType={parsed.consoleType}
              regionShort={parsed.region.shortLabel}
              coverBaseUrl={settings.coverBaseUrl}
              coverType={settings.coverType}
            />
            {parsed.gameId && (() => {
              const cleanId = parsed.gameId.toUpperCase();
              const trimmedBase = settings.coverBaseUrl.trim().replace(/\/+$/, '');
              const directOpenUrl = trimmedBase
                ? `${trimmedBase}/${settings.coverType}/${cleanId}.png`
                : `https://art.gametdb.com/wii/${settings.coverType}/ES/${cleanId}.png`;
              return (
                <>
                  {sdConnected && (
                    <button
                      type="button"
                      disabled={savingCover}
                      onClick={() => {
                        void (async () => {
                          setSavingCover(true);
                          setCoverStatus('Descargando carátula...');
                          const candidates: string[] = [];
                          if (trimmedBase) {
                            candidates.push(`${trimmedBase}/${settings.coverType}/${cleanId}.png`);
                          }
                          candidates.push(
                            `https://art.gametdb.com/wii/${settings.coverType}/ES/${cleanId}.png`,
                            `https://art.gametdb.com/wii/${settings.coverType}/EN/${cleanId}.png`,
                          );
                          let saved = false;
                          for (const url of candidates) {
                            try {
                              const res = await fetch(url);
                              if (!res.ok) continue;
                              const blob = await res.blob();
                              if (!blob.type.startsWith('image/')) continue;
                              const savedPath = await onSaveCoverToSd(cleanId, blob);
                              setCoverStatus(`Guardada en ${savedPath}`);
                              saved = true;
                              break;
                            } catch {
                              // Try next fallback URL
                            }
                          }
                          if (!saved) {
                            setCoverStatus('Bloqueado por CORS o no disponible. Usa «Abrir PNG» o un proxy CORS en Ajustes.');
                          }
                          setSavingCover(false);
                        })();
                      }}
                      className="inline-flex min-h-[30px] w-full items-center justify-center gap-1 rounded-lg border border-neutral-200 bg-neutral-50 px-2 text-[11px] font-medium text-neutral-700 hover:border-neutral-400 disabled:opacity-50 dark:border-neutral-700 dark:bg-[#111111] dark:text-neutral-200"
                    >
                      <Download className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">{savingCover ? 'Guardando...' : 'Guardar en SD'}</span>
                    </button>
                  )}
                  <a
                    href={directOpenUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[30px] w-full items-center justify-center gap-1 rounded-lg border border-neutral-200 bg-neutral-50 px-2 text-[11px] font-medium text-neutral-700 hover:border-neutral-400 dark:border-neutral-700 dark:bg-[#111111] dark:text-neutral-200"
                  >
                    <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>Abrir PNG</span>
                  </a>
                </>
              );
            })()}
            {coverStatus && (
              <p className="text-[10px] leading-snug text-neutral-500 dark:text-neutral-400">
                {coverStatus}
              </p>
            )}
          </div>
          <div className="min-w-0 flex-1 space-y-2">
            <h3 className="text-base font-semibold text-neutral-950 dark:text-white">
              {entry.displayName}
            </h3>
            <div className="flex flex-wrap gap-1.5">
              {entry.statuses.map((st) => (
                <span
                  key={st}
                  className={`rounded-lg px-2 py-0.5 text-[11px] font-medium ${getStatusBadgeClass(st)}`}
                >
                  {getStatusLabel(st)}
                </span>
              ))}
            </div>
            <dl className="grid grid-cols-1 gap-2 pt-1 text-xs sm:grid-cols-2">
              <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-2.5 dark:border-neutral-800 dark:bg-[#111111]">
                <dt className="text-neutral-500 dark:text-neutral-400">Game ID</dt>
                <dd className="tabular-mono selectable-data mt-0.5 flex items-center justify-between gap-2 font-semibold text-neutral-950 dark:text-white">
                  <span>{parsed.gameId || '—'}</span>
                  {parsed.gameId && (
                    <button
                      type="button"
                      onClick={() => copyText('id', parsed.gameId)}
                      className="text-neutral-500 hover:text-neutral-950 dark:hover:text-white"
                      aria-label="Copiar Game ID"
                    >
                      {copiedKey === 'id' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    </button>
                  )}
                </dd>
              </div>
              <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-2.5 dark:border-neutral-800 dark:bg-[#111111]">
                <dt className="text-neutral-500 dark:text-neutral-400">Formato / Disco</dt>
                <dd className="tabular-mono mt-0.5 font-medium text-neutral-950 dark:text-white">
                  {getFormatLabel(parsed.format)} · Disco {parsed.discNumber + 1}
                </dd>
              </div>
              <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-2.5 dark:border-neutral-800 dark:bg-[#111111]">
                <dt className="text-neutral-500 dark:text-neutral-400">Región</dt>
                <dd className="mt-0.5 font-medium text-neutral-950 dark:text-white">
                  {parsed.region.label}
                </dd>
              </div>
              <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-2.5 dark:border-neutral-800 dark:bg-[#111111]">
                <dt className="text-neutral-500 dark:text-neutral-400">Tamaño total</dt>
                <dd className="tabular-mono selectable-data mt-0.5 font-medium text-neutral-950 dark:text-white">
                  {formatBytes(entry.totalSize, 2)} ({formatExactBytes(entry.totalSize)})
                </dd>
              </div>
            </dl>
          </div>
        </div>

        {/* Binary details */}
        <div className="mt-5 space-y-3">
          <h4 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
            Campos de cabecera interpretados
          </h4>
          <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-3 text-xs dark:border-neutral-800 dark:bg-[#111111]">
            <dl className="grid grid-cols-1 gap-x-4 gap-y-2.5 sm:grid-cols-2">
              <div>
                <dt className="text-neutral-500 dark:text-neutral-400">Título interno del disco</dt>
                <dd className="selectable-data mt-0.5 font-medium text-neutral-900 dark:text-neutral-100">
                  {parsed.internalTitle || 'No disponible'}
                </dd>
              </div>
              <div>
                <dt className="text-neutral-500 dark:text-neutral-400">Título GameTDB</dt>
                <dd className="selectable-data mt-0.5 font-medium text-neutral-900 dark:text-neutral-100">
                  {tdbTitle || 'No cargado en diccionario'}
                </dd>
              </div>
              <div>
                <dt className="text-neutral-500 dark:text-neutral-400">Offset magic bytes</dt>
                <dd className="tabular-mono selectable-data mt-0.5 text-neutral-900 dark:text-neutral-100">
                  {parsed.magicOffsetHex}
                </dd>
              </div>
              <div>
                <dt className="text-neutral-500 dark:text-neutral-400">Magic leído / esperado</dt>
                <dd className="tabular-mono selectable-data mt-0.5 text-neutral-900 dark:text-neutral-100">
                  {parsed.magicActualHex} / {parsed.magicExpectedHex}
                </dd>
              </div>
              {parsed.wbfsDetails && (
                <>
                  <div>
                    <dt className="text-neutral-500 dark:text-neutral-400">Sector HD (shift)</dt>
                    <dd className="tabular-mono mt-0.5 text-neutral-900 dark:text-neutral-100">
                      {parsed.wbfsDetails.hdSectorSize} B (2^{parsed.wbfsDetails.hdSectorSizeShift}) · Offset disco {toHex(parsed.wbfsDetails.discHeaderOffset, 4)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-neutral-500 dark:text-neutral-400">Sector WBFS / Discos</dt>
                    <dd className="tabular-mono mt-0.5 text-neutral-900 dark:text-neutral-100">
                      {formatBytes(parsed.wbfsDetails.wbfsSectorSize, 0)} · {parsed.wbfsDetails.discCount} disco{parsed.wbfsDetails.discCount === 1 ? '' : 's'}
                      {parsed.wbfsDetails.isMultiGame ? ' (multijuego)' : ''}
                    </dd>
                  </div>
                </>
              )}
              {parsed.compressedDetails && (
                <>
                  <div>
                    <dt className="text-neutral-500 dark:text-neutral-400">Contenedor comprimido</dt>
                    <dd className="tabular-mono mt-0.5 text-neutral-900 dark:text-neutral-100">
                      {parsed.compressedDetails.magicText} (v{parsed.compressedDetails.containerVersion})
                    </dd>
                  </div>
                  <div>
                    <dt className="text-neutral-500 dark:text-neutral-400">Tamaño sin comprimir</dt>
                    <dd className="tabular-mono mt-0.5 text-neutral-900 dark:text-neutral-100">
                      {parsed.compressedDetails.uncompressedDataSize
                        ? formatBytes(parsed.compressedDetails.uncompressedDataSize, 2)
                        : 'No especificado'}
                    </dd>
                  </div>
                  {parsed.compressedDetails.compressionMethod && (
                    <div>
                      <dt className="text-neutral-500 dark:text-neutral-400">Compresión interna</dt>
                      <dd className="tabular-mono mt-0.5 text-neutral-900 dark:text-neutral-100">
                        {parsed.compressedDetails.compressionMethod}
                        {parsed.compressedDetails.compressionLevel !== undefined
                          ? ` (nivel ${parsed.compressedDetails.compressionLevel})`
                          : ''}
                      </dd>
                    </div>
                  )}
                  {parsed.compressedDetails.blockSize && (
                    <div>
                      <dt className="text-neutral-500 dark:text-neutral-400">Tamaño de chunk</dt>
                      <dd className="tabular-mono mt-0.5 text-neutral-900 dark:text-neutral-100">
                        {formatBytes(parsed.compressedDetails.blockSize, 0)}
                      </dd>
                    </div>
                  )}
                </>
              )}
            </dl>
          </div>

          {parsed.wiiPartitions?.found && (
            <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-3 text-xs dark:border-neutral-800 dark:bg-[#111111]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium text-neutral-900 dark:text-neutral-100">
                  Tabla de particiones Wii (0x40000)
                </p>
                <span className="tabular-mono text-[11px] text-neutral-500 dark:text-neutral-400">
                  Ahorro est. con scrub: {formatBytes(parsed.wiiPartitions.estimatedSavedBytes, 1)}
                </span>
              </div>
              <ul className="mt-2 space-y-1">
                {parsed.wiiPartitions.partitions.map((p, idx) => (
                  <li
                    key={`${p.offset}-${idx}`}
                    className="tabular-mono flex items-center justify-between gap-2 text-neutral-600 dark:text-neutral-400"
                  >
                    <span>
                      {p.typeLabel} · offset {toHex(p.offset, 8)}
                      {p.type === 1 && settings.wiiScrubMode === 'update-and-padding'
                        ? ' (se omitirá)'
                        : ''}
                    </span>
                    <span className="shrink-0">{formatBytes(p.endOffset - p.offset, 1)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {parsed.hasIdMismatch && (
            <div className="rounded-xl border border-dashed border-neutral-400 bg-neutral-100/70 p-3 text-xs text-neutral-800 dark:border-neutral-600 dark:bg-neutral-800/60 dark:text-neutral-200">
              Discrepancia detectada: el nombre sugiere el ID <span className="tabular-mono font-semibold">{parsed.filenameGameId}</span>, pero la cabecera interna declara <span className="tabular-mono font-semibold">{parsed.gameId}</span>.
            </div>
          )}

          {parsed.validationErrors.length > 0 && (
            <div className="rounded-xl border border-dashed border-neutral-400 bg-neutral-100/70 p-3 text-xs text-neutral-800 dark:border-neutral-600 dark:bg-neutral-800/60 dark:text-neutral-200">
              {parsed.validationErrors.map((err, i) => (
                <p key={i}>{err}</p>
              ))}
            </div>
          )}

          {/* Parts */}
          <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-3 text-xs dark:border-neutral-800 dark:bg-[#111111]">
            <p className="font-medium text-neutral-900 dark:text-neutral-100">
              Archivos y partes ({entry.parts.length})
            </p>
            <ul className="mt-2 space-y-1">
              {entry.parts.map((p) => (
                <li
                  key={p.name}
                  className="tabular-mono selectable-data flex items-center justify-between gap-2 text-neutral-600 dark:text-neutral-400"
                >
                  <span className="truncate">{p.name}</span>
                  <span className="shrink-0">{formatBytes(p.size, 2)}</span>
                </li>
              ))}
            </ul>
            {entry.missingPartIndices.length > 0 && (
              <p className="mt-2 font-medium text-neutral-900 dark:text-neutral-100">
                Partes faltantes: {entry.missingPartIndices.map((idx) => (idx === 0 ? '.wbfs' : `.wbf${idx}`)).join(', ')}
              </p>
            )}
          </div>

          {/* Proposed SD path */}
          <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-3 text-xs dark:border-neutral-800 dark:bg-[#111111]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-neutral-500 dark:text-neutral-400">Ruta estándar propuesta en SD</span>
              <button
                type="button"
                onClick={() => copyText('path', proposedPath)}
                className="inline-flex items-center gap-1 font-medium text-neutral-700 hover:text-neutral-950 dark:text-neutral-300 dark:hover:text-white"
              >
                {copiedKey === 'path' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>Copiar</span>
              </button>
            </div>
            <p className="tabular-mono selectable-data mt-1 break-all font-medium text-neutral-950 dark:text-white">
              {proposedPath}
            </p>
          </div>
        </div>

        {/* Streaming CRC32 / SHA-1 verifier */}
        <div className="mt-5 rounded-xl border border-neutral-200 bg-neutral-50 p-4 dark:border-neutral-800 dark:bg-[#111111]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold text-neutral-950 dark:text-white">
                Verificación de integridad (streaming)
              </h4>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                Calcula CRC32 y SHA-1 por bloques sin cargar el archivo completo en RAM.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {hashing ? (
                <button
                  type="button"
                  onClick={stopWorker}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-neutral-300 px-3 text-xs font-medium text-neutral-800 dark:border-neutral-600 dark:text-neutral-200"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Cancelar</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => startHash(item)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-neutral-950 px-3 text-xs font-medium text-white transition-colors hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200"
                >
                  <Hash className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{hashResult ? 'Recalcular' : 'Calcular CRC32 / SHA-1'}</span>
                </button>
              )}
            </div>
          </div>

          {hashing && (
            <div className="mt-3">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
                <div
                  className="h-full bg-neutral-900 transition-[width] duration-150 dark:bg-white"
                  style={{width: `${hashPct}%`}}
                />
              </div>
              <p className="tabular-mono mt-1.5 text-[11px] text-neutral-500 dark:text-neutral-400">
                {hashPct}% · {formatBytes(hashProgress.bytes, 1)} / {formatBytes(hashProgress.total, 1)}
                {hashProgress.part ? ` · ${hashProgress.part}` : ''}
              </p>
            </div>
          )}

          {hashError && (
            <p className="mt-3 text-xs text-neutral-700 dark:text-neutral-300">{hashError}</p>
          )}

          {hashResult && !hashing && (
            <div className="mt-3 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2 rounded-lg border border-neutral-200 bg-white px-3 py-2 dark:border-neutral-800 dark:bg-[#0f0f0f]">
                <div className="min-w-0">
                  <span className="text-neutral-500 dark:text-neutral-400">CRC32: </span>
                  <span className="tabular-mono selectable-data font-semibold text-neutral-950 dark:text-white">
                    {hashResult.crc32}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => copyText('crc32', hashResult.crc32)}
                  className="shrink-0 text-neutral-500 hover:text-neutral-950 dark:hover:text-white"
                  aria-label="Copiar CRC32"
                >
                  {copiedKey === 'crc32' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-lg border border-neutral-200 bg-white px-3 py-2 dark:border-neutral-800 dark:bg-[#0f0f0f]">
                <div className="min-w-0 break-all">
                  <span className="text-neutral-500 dark:text-neutral-400">SHA-1: </span>
                  <span className="tabular-mono selectable-data font-semibold text-neutral-950 dark:text-white">
                    {hashResult.sha1}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => copyText('sha1', hashResult.sha1)}
                  className="shrink-0 text-neutral-500 hover:text-neutral-950 dark:hover:text-white"
                  aria-label="Copiar SHA-1"
                >
                  {copiedKey === 'sha1' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
              </div>

              <div>
                <label htmlFor="compare-hash" className="block text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                  Contrastar con hash esperado (CRC32 o SHA-1)
                </label>
                <input
                  id="compare-hash"
                  type="text"
                  value={expectedHash}
                  onChange={(e) => setExpectedHash(e.target.value)}
                  placeholder="Pega aquí un CRC32 o SHA-1 de Redump / referencia..."
                  className="tabular-mono mt-1 min-h-[38px] w-full rounded-lg border border-neutral-200 bg-white px-3 text-xs text-neutral-950 placeholder:text-neutral-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-950 dark:border-neutral-800 dark:bg-[#0f0f0f] dark:text-white dark:placeholder:text-neutral-500 dark:focus-visible:ring-white"
                />
                {hashMatchState === 'match' && (
                  <p className="mt-1.5 inline-flex rounded-lg bg-neutral-900 px-2 py-0.5 text-[11px] font-medium text-white dark:bg-white dark:text-neutral-950">
                    Coincidencia verificada
                  </p>
                )}
                {hashMatchState === 'mismatch' && (
                  <p className="mt-1.5 inline-flex rounded-lg border border-dashed border-neutral-400 bg-neutral-100/70 px-2 py-0.5 text-[11px] font-medium text-neutral-800 dark:border-neutral-600 dark:bg-neutral-800/60 dark:text-neutral-200">
                    No coincide con el hash calculado
                  </p>
                )}
              </div>
              {redumpMatch && (
                <div className="rounded-lg border border-neutral-200 bg-white px-3 py-2 dark:border-neutral-800 dark:bg-[#0f0f0f]">
                  {redumpMatch.status === 'exact' && redumpMatch.entry && (
                    <p className="text-neutral-900 dark:text-neutral-100">
                      <span className="mr-2 inline-flex rounded-md bg-neutral-900 px-1.5 py-0.5 text-[10px] font-medium text-white dark:bg-white dark:text-neutral-950">
                        Redump ({redumpMatch.matchedBy?.toUpperCase()})
                      </span>
                      {redumpMatch.entry.gameName}
                    </p>
                  )}
                  {redumpMatch.status === 'size-mismatch' && redumpMatch.entry && (
                    <p className="text-neutral-700 dark:text-neutral-300">
                      <span className="mr-2 inline-flex rounded-md border border-dashed border-neutral-400 px-1.5 py-0.5 text-[10px] font-medium dark:border-neutral-600">
                        Tamaño distinto
                      </span>
                      {redumpMatch.entry.gameName} (esperado {formatExactBytes(redumpMatch.entry.size)})
                    </p>
                  )}
                  {redumpMatch.status === 'not-found' && (
                    <p className="text-neutral-500 dark:text-neutral-400">
                      No encontrado en el índice Redump cargado ({redumpMeta?.sourceName}).
                    </p>
                  )}
                </div>
              )}

              <p className="tabular-mono text-[11px] text-neutral-500 dark:text-neutral-400">
                Tiempo: {(hashResult.elapsedMs / 1000).toFixed(2)} s · Bytes leídos: {formatExactBytes(hashResult.bytesHashed)}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
