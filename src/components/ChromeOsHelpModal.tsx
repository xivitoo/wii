import React, {useEffect} from 'react';
import {X} from 'lucide-react';

interface ChromeOsHelpModalProps {
  open: boolean;
  onClose: () => void;
}

export const ChromeOsHelpModal: React.FC<ChromeOsHelpModalProps> = ({open, onClose}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="chromeos-help-title"
    >
      <div
        className="native-scroll max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-neutral-200 bg-white p-5 shadow-2xl sm:p-6 dark:border-neutral-800 dark:bg-[#171717]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-neutral-200 pb-4 dark:border-neutral-800">
          <div>
            <h2 id="chromeos-help-title" className="text-base font-semibold text-neutral-950 dark:text-white">
              Guía rápida: ChromeOS Flex y FAT32
            </h2>
            <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
              Consejos para preparar tarjetas SD y discos USB en el navegador.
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

        <div className="mt-4 space-y-4 text-sm leading-relaxed text-neutral-700 dark:text-neutral-300">
          <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-3.5 dark:border-neutral-800 dark:bg-[#111111]">
            <h3 className="text-xs font-semibold text-neutral-950 dark:text-white">
              1. Cómo seleccionar correctamente tu tarjeta SD
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed">
              Pulsa <strong className="font-semibold text-neutral-950 dark:text-white">Conectar SD / USB</strong> y en el selector de ChromeOS elige la unidad externa en la barra lateral izquierda. Si ChromeOS restringe el acceso a la raíz completa, selecciona directamente la carpeta <span className="tabular-mono">wbfs</span> o <span className="tabular-mono">games</span>.
            </p>
          </div>

          <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-3.5 dark:border-neutral-800 dark:bg-[#111111]">
            <h3 className="text-xs font-semibold text-neutral-950 dark:text-white">
              2. Requisito obligatorio de formato FAT32
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed">
              El navegador no puede formatear unidades físicas. Tanto USB Loader GX / WiiFlow como Nintendont requieren <strong className="font-semibold text-neutral-950 dark:text-white">FAT32</strong> (preferiblemente con clúster de 32 KiB). Presta especial atención a las tarjetas SD de más de 32 GB: suelen venir de fábrica en exFAT o NTFS y deben formatearse previamente a FAT32 en el sistema.
            </p>
          </div>

          <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-3.5 dark:border-neutral-800 dark:bg-[#111111]">
            <h3 className="text-xs font-semibold text-neutral-950 dark:text-white">
              3. División automática de archivos mayores de 4 GiB
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed">
              FAT32 no admite archivos de más de 4 GiB. WiiConverter divide automáticamente las copias de Wii en bloques de <span className="tabular-mono">4 GiB − 32 KiB</span> (<span className="tabular-mono">0xFFFF8000</span>) usando nombres exactos <span className="tabular-mono">.wbfs</span>, <span className="tabular-mono">.wbf1</span>, <span className="tabular-mono">.wbf2</span>.
            </p>
          </div>

          <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-3.5 dark:border-neutral-800 dark:bg-[#111111]">
            <h3 className="text-xs font-semibold text-neutral-950 dark:text-white">
              4. Por qué el navegador pide permiso de edición
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed">
              Al trabajar sin backend, ChromeOS necesita tu permiso explícito para crear carpetas (<span className="tabular-mono">wbfs/</span>, <span className="tabular-mono">games/</span>), copiar juegos en streaming y eliminar copias parciales si cancelas una operación. Todo ocurre localmente en tu dispositivo.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="mt-5 min-h-[42px] w-full rounded-xl bg-neutral-950 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200"
        >
          Cerrar guía
        </button>
      </div>
    </div>
  );
};
