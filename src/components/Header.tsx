import React, {useState} from 'react';
import {Download, HelpCircle, Moon, Settings2, Sun, X} from 'lucide-react';
import {BrandLogoSvg} from './AppGraphics.tsx';
import {usePWAInstall} from '../hooks/usePWAInstall.ts';

interface HeaderProps {
  isDark: boolean;
  onToggleTheme: () => void;
  onOpenHelp: () => void;
  onOpenSettings: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  isDark,
  onToggleTheme,
  onOpenHelp,
  onOpenSettings,
}) => {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showIosGuide, setShowIosGuide] = useState(false);

  const iconButtonClass =
    'flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-xl bg-white/80 text-neutral-900 ring-1 ring-black/10 backdrop-blur-md transition-colors hover:bg-neutral-200/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-950 dark:bg-[#171717]/80 dark:text-neutral-100 dark:ring-white/15 dark:hover:bg-neutral-800 dark:focus-visible:ring-white';

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-neutral-200/80 bg-neutral-100/85 backdrop-blur-md dark:border-neutral-800/80 dark:bg-[#0f0f0f]/85">
        <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1c1c1c] text-white ring-1 ring-black/10 sm:h-11 sm:w-11 dark:ring-white/15">
              <BrandLogoSvg size={22} />
            </div>
            <div className="min-w-0">
              <h1 className="line-clamp-2 text-sm font-semibold leading-tight tracking-tight text-neutral-950 sm:truncate sm:text-base dark:text-white">
                WiiConverter by XivIoT
              </h1>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onOpenHelp}
              className={iconButtonClass}
              aria-label="Ayuda ChromeOS Flex y FAT32"
              title="Ayuda ChromeOS Flex y FAT32"
            >
              <HelpCircle className="h-5 w-5" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={onOpenSettings}
              className={iconButtonClass}
              aria-label="GameTDB y ajustes"
              title="GameTDB y ajustes"
            >
              <Settings2 className="h-5 w-5" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={onToggleTheme}
              className={iconButtonClass}
              aria-label={isDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
              title={isDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
            >
              {isDark ? (
                <Sun className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Moon className="h-5 w-5" aria-hidden="true" />
              )}
            </button>

            {!isInstalled && (isInstallable || isIOS) && (
              <button
                type="button"
                onClick={() => {
                  if (isInstallable) {
                    void install();
                  } else if (isIOS) {
                    setShowIosGuide(true);
                  }
                }}
                className={iconButtonClass}
                aria-label="Instalar aplicación PWA"
                title="Instalar aplicación"
              >
                <Download className="h-5 w-5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </header>

      {showIosGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          onClick={() => setShowIosGuide(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="ios-install-title"
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-neutral-200 bg-white p-5 shadow-2xl dark:border-neutral-800 dark:bg-[#171717]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <h2 id="ios-install-title" className="text-base font-semibold text-neutral-950 dark:text-white">
                Instalar en iOS / iPadOS
              </h2>
              <button
                type="button"
                onClick={() => setShowIosGuide(false)}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-neutral-200 text-neutral-600 hover:border-neutral-400 dark:border-neutral-700 dark:text-neutral-300"
                aria-label="Cerrar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
              1. Pulsa el botón Compartir en la barra de Safari.<br />
              2. Desplázate y elige Añadir a pantalla de inicio.
            </p>
            <button
              type="button"
              onClick={() => setShowIosGuide(false)}
              className="mt-5 min-h-[42px] w-full rounded-xl bg-neutral-950 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200"
            >
              Entendido
            </button>
          </div>
        </div>
      )}
    </>
  );
};
