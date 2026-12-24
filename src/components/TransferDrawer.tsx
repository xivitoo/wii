import React, {useMemo} from 'react';
import {ChevronDown, ChevronUp, Trash2, X} from 'lucide-react';
import type {TransferJob} from '../types/domain.ts';
import {formatBytes, formatEta, formatSpeed} from '../core/fs/fat32.ts';

interface TransferDrawerProps {
  jobs: TransferJob[];
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  onCancelJob: (jobId: string) => void;
  onClearCompleted: () => void;
}

export const TransferDrawer: React.FC<TransferDrawerProps> = ({
  jobs,
  isCollapsed,
  onToggleCollapse,
  onCancelJob,
  onClearCompleted,
}) => {
  const stats = useMemo(() => {
    const running = jobs.find((j) => j.status === 'running') ?? null;
    const queuedCount = jobs.filter((j) => j.status === 'queued').length;
    const completedCount = jobs.filter((j) => j.status === 'completed').length;
    const totalBytes = jobs.reduce((a, b) => a + b.totalBytes, 0);
    const writtenBytes = jobs.reduce((a, b) => a + (b.status === 'completed' ? b.totalBytes : b.writtenBytes), 0);
    const globalPct = totalBytes > 0 ? Math.min(100, Math.round((writtenBytes / totalBytes) * 100)) : 0;
    const hasFinished = jobs.some((j) => j.status !== 'running' && j.status !== 'queued');
    return {running, queuedCount, completedCount, totalBytes, writtenBytes, globalPct, hasFinished};
  }, [jobs]);

  if (jobs.length === 0) return null;

  return (
    <aside
      aria-label="Cola de operaciones"
      className="fixed inset-x-0 bottom-0 z-40 mx-auto w-full max-w-5xl px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6"
    >
      <div className="overflow-hidden rounded-2xl border border-neutral-300 bg-white shadow-xl dark:border-neutral-700 dark:bg-[#171717]">
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <button
            type="button"
            onClick={onToggleCollapse}
            className="flex min-w-0 flex-1 items-center gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-950 dark:focus-visible:ring-white rounded-lg"
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-semibold text-neutral-950 dark:text-white">
                <span className="truncate">
                  {stats.running
                    ? `${stats.running.phaseLabel || (stats.running.kind === 'extract-to-local' ? 'Extrayendo' : 'Copiando')}: ${stats.running.title}`
                    : `Cola de operaciones (${stats.completedCount}/${jobs.length})`}
                </span>
                {stats.queuedCount > 0 && (
                  <span className="text-xs font-normal text-neutral-500 dark:text-neutral-400">
                    +{stats.queuedCount} en cola
                  </span>
                )}
              </div>
              <div className="tabular-mono mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-neutral-600 dark:text-neutral-400">
                <span>{stats.globalPct}%</span>
                <span aria-hidden="true">·</span>
                <span>
                  {formatBytes(stats.writtenBytes, 1)} / {formatBytes(stats.totalBytes, 1)}
                </span>
                {stats.running && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{formatSpeed(stats.running.speedBytesPerSec)}</span>
                    <span aria-hidden="true">·</span>
                    <span>ETA {formatEta(stats.running.etaSeconds)}</span>
                  </>
                )}
              </div>
            </div>
            {isCollapsed ? (
              <ChevronUp className="h-4 w-4 shrink-0 text-neutral-500" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4 shrink-0 text-neutral-500" aria-hidden="true" />
            )}
          </button>

          {stats.hasFinished && (
            <button
              type="button"
              onClick={onClearCompleted}
              className="flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-700 transition-colors hover:border-neutral-400 dark:border-neutral-700 dark:text-neutral-200 dark:hover:border-neutral-500"
              title="Limpiar completados"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline whitespace-nowrap">Limpiar completados</span>
            </button>
          )}
        </div>

        <div className="h-1.5 w-full bg-neutral-200 dark:bg-neutral-800">
          <div
            className="h-full bg-neutral-900 transition-[width] duration-150 dark:bg-white"
            style={{width: `${stats.globalPct}%`}}
          />
        </div>

        {!isCollapsed && (
          <div className="native-scroll max-h-56 overflow-y-auto divide-y divide-neutral-200 border-t border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
            {jobs.map((job) => {
              const pct =
                job.totalBytes > 0
                  ? Math.min(
                      100,
                      Math.round(((job.status === 'completed' ? job.totalBytes : job.writtenBytes) / job.totalBytes) * 100),
                    )
                  : job.status === 'completed'
                    ? 100
                    : 0;
              const statusLabel =
                job.status === 'completed'
                  ? job.verifiedAfterWrite
                    ? 'Verificado en SD'
                    : 'Completado'
                  : job.status === 'running'
                    ? job.phaseLabel || 'Procesando'
                    : job.status === 'queued'
                      ? 'En cola'
                      : job.status === 'cancelled'
                        ? 'Cancelado'
                        : 'Error';
              const badgeCls =
                job.status === 'completed'
                  ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-950'
                  : job.status === 'running' || job.status === 'queued'
                    ? 'border border-neutral-200 bg-neutral-50 text-neutral-700 dark:border-neutral-700 dark:bg-neutral-800/80 dark:text-neutral-300'
                    : 'border border-dashed border-neutral-400 bg-neutral-100/70 text-neutral-800 dark:border-neutral-600 dark:bg-neutral-800/60 dark:text-neutral-200';

              return (
                <div key={job.id} className="px-4 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-medium text-neutral-950 dark:text-white">
                          {job.title}
                        </span>
                        <span className={`rounded-lg px-2 py-0.5 text-[11px] font-medium ${badgeCls}`}>
                          {statusLabel}
                        </span>
                      </div>
                      <div className="tabular-mono selectable-data mt-1 truncate text-[11px] text-neutral-500 dark:text-neutral-400">
                        {job.currentPartName} · {pct}% · {formatBytes(job.writtenBytes, 1)} / {formatBytes(job.totalBytes, 1)}
                        {job.outputBytes !== undefined && job.outputBytes !== job.writtenBytes && (
                          <> · Salida {formatBytes(job.outputBytes, 1)}</>
                        )}
                        {job.scrubbedBlocks !== undefined && job.scrubbedBlocks > 0 && (
                          <> · -{job.scrubbedBlocks} blq. vacíos</>
                        )}
                        {job.status === 'running' && (
                          <> · {formatSpeed(job.speedBytesPerSec)} · ETA {formatEta(job.etaSeconds)}</>
                        )}
                      </div>
                      {job.errorMessage && (
                        <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-300">
                          {job.errorMessage}
                        </p>
                      )}
                    </div>

                    {(job.status === 'running' || job.status === 'queued') && (
                      <button
                        type="button"
                        onClick={() => onCancelJob(job.id)}
                        className="flex h-8 shrink-0 items-center gap-1 rounded-lg border border-neutral-200 px-2.5 text-xs font-medium text-neutral-700 hover:border-neutral-400 dark:border-neutral-700 dark:text-neutral-200 dark:hover:border-neutral-500"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Cancelar</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
};
