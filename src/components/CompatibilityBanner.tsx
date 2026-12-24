import React, {useState} from 'react';
import {AlertCircle, WifiOff, X} from 'lucide-react';
import type {BrowserCapabilities} from '../core/fs/sdAdapter.ts';

interface CompatibilityBannerProps {
  browserCaps: BrowserCapabilities;
  isOnline: boolean;
}

export const CompatibilityBanner: React.FC<CompatibilityBannerProps> = ({
  browserCaps,
  isOnline,
}) => {
  const [dismissed, setDismissed] = useState(false);

  const showInspectionNotice = !browserCaps.hasDirectoryPicker;

  if (!showInspectionNotice && isOnline) return null;

  return (
    <div className="space-y-2">
      {!isOnline && (
        <div
          role="status"
          className="flex items-center gap-3 rounded-2xl border border-neutral-300 bg-white px-4 py-3 text-xs text-neutral-700 dark:border-neutral-700 dark:bg-[#171717] dark:text-neutral-300"
        >
          <WifiOff className="h-4 w-4 shrink-0 text-neutral-900 dark:text-neutral-100" aria-hidden="true" />
          <span>Sin conexión a Internet. Todas las conversiones, transferencias locales y el caché de GameTDB siguen operativos.</span>
        </div>
      )}

      {!dismissed && showInspectionNotice && (
        <div
          role="note"
          className="flex items-start justify-between gap-3 rounded-2xl border border-neutral-300 bg-white px-4 py-3 text-xs leading-relaxed text-neutral-700 dark:border-neutral-700 dark:bg-[#171717] dark:text-neutral-300"
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-neutral-900 dark:text-neutral-100" aria-hidden="true" />
            <p>
              Modo Inspección activo: tu navegador no soporta File System Access API. Puedes analizar cabeceras, calcular hashes CRC32/SHA-1 y exportar inventarios; para escribir en la tarjeta SD o USB usa ChromeOS Flex, Chrome o Edge.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setDismissed(true)}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-neutral-200 text-neutral-500 transition-colors hover:border-neutral-400 hover:text-neutral-900 dark:border-neutral-700 dark:text-neutral-400 dark:hover:border-neutral-500 dark:hover:text-white"
            aria-label="Ocultar aviso"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
};
