import React from 'react';
import {ExternalLink} from 'lucide-react';
import {BrandLogoSvg} from './AppGraphics.tsx';

interface FooterProps {
  onOpenHelp: () => void;
}

export const Footer: React.FC<FooterProps> = ({onOpenHelp}) => {
  return (
    <footer className="mt-8 border-t border-neutral-200 bg-neutral-100 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-5 dark:border-neutral-800 dark:bg-[#0f0f0f]">
      <div className="mx-auto flex w-full max-w-7xl flex-col items-start justify-between gap-4 px-4 sm:flex-row sm:items-center sm:px-6">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#1c1c1c] text-white ring-1 ring-black/10 dark:ring-white/15">
            <BrandLogoSvg size={16} />
          </div>
          <span className="text-sm font-medium text-neutral-700 dark:text-neutral-300">
            WiiConverter by XivIoT
          </span>
        </div>

        <nav className="flex flex-wrap items-center gap-4 text-xs font-medium text-neutral-600 dark:text-neutral-400">
          <button
            type="button"
            onClick={onOpenHelp}
            className="transition-colors hover:text-neutral-950 dark:hover:text-white whitespace-nowrap"
          >
            Ayuda ChromeOS
          </button>
          <a
            href="https://xiviot.com/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 transition-colors hover:text-neutral-950 dark:hover:text-white whitespace-nowrap"
          >
            <span>Suite XivIoT</span>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </nav>
      </div>
    </footer>
  );
};
