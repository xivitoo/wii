import React from 'react';
import {CornerSectorPattern} from './AppGraphics.tsx';
import {formatBytes} from '../core/fs/fat32.ts';

export type KpiFilterTarget = 'all' | 'wii' | 'gamecube' | 'alerts';

interface KpiSummaryStripProps {
  totalSd: number;
  wiiCount: number;
  gcCount: number;
  alertCount: number;
  totalBytesSd: number;
  activeFilter: KpiFilterTarget;
  sdConnected: boolean;
  onSelectFilter: (filter: KpiFilterTarget) => void;
}

export const KpiSummaryStrip: React.FC<KpiSummaryStripProps> = ({
  totalSd,
  wiiCount,
  gcCount,
  alertCount,
  totalBytesSd,
  activeFilter,
  sdConnected,
  onSelectFilter,
}) => {
  const cards: Array<{
    key: KpiFilterTarget;
    label: string;
    value: string;
    sublabel: string;
  }> = [
    {
      key: 'all',
      label: 'Total SD',
      value: String(totalSd),
      sublabel: sdConnected ? formatBytes(totalBytesSd, 1) : 'Sin conectar',
    },
    {
      key: 'wii',
      label: 'Wii',
      value: String(wiiCount),
      sublabel: 'wbfs/',
    },
    {
      key: 'gamecube',
      label: 'GameCube',
      value: String(gcCount),
      sublabel: 'games/',
    },
    {
      key: 'alerts',
      label: 'Alertas',
      value: String(alertCount),
      sublabel: alertCount === 1 ? '1 revisión' : `${alertCount} revisiones`,
    },
  ];

  return (
    <section
      aria-label="Resumen de biblioteca en SD"
      className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4"
    >
      {cards.map((card) => {
        const isActive = activeFilter === card.key && sdConnected;
        return (
          <button
            key={card.key}
            type="button"
            onClick={() => onSelectFilter(card.key)}
            aria-pressed={isActive}
            className={`group relative flex flex-col justify-between overflow-hidden rounded-2xl border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-950 dark:focus-visible:ring-white ${
              isActive
                ? 'border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-950'
                : 'border-neutral-200 bg-white text-neutral-950 hover:border-neutral-400 dark:border-neutral-800 dark:bg-[#171717] dark:text-white dark:hover:border-neutral-600'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className={`text-xs font-medium ${
                  isActive
                    ? 'text-neutral-300 dark:text-neutral-700'
                    : 'text-neutral-500 dark:text-neutral-400'
                }`}
              >
                {card.label}
              </span>
            </div>
            <div className="mt-3 flex items-baseline justify-between gap-2">
              <span className="tabular-mono text-2xl font-semibold tracking-tight sm:text-3xl">
                {card.value}
              </span>
              <span
                className={`tabular-mono truncate text-[11px] ${
                  isActive
                    ? 'text-neutral-300 dark:text-neutral-700'
                    : 'text-neutral-500 dark:text-neutral-400'
                }`}
              >
                {card.sublabel}
              </span>
            </div>
            <CornerSectorPattern
              className={`absolute -bottom-8 -right-8 h-24 w-24 ${
                isActive ? '!text-white/[0.08] dark:!text-neutral-950/[0.08]' : ''
              }`}
            />
          </button>
        );
      })}
    </section>
  );
};
