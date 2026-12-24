import React, {useState} from 'react';
import type {ConsoleType, CoverType} from '../types/domain.ts';

export const BrandLogoSvg: React.FC<{size?: number; className?: string}> = ({
  size = 24,
  className = '',
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="8.25" stroke="currentColor" strokeWidth="1.8" />
    <circle cx="12" cy="12" r="2.6" stroke="currentColor" strokeWidth="1.7" />
    <path d="M7.6 7.6L10.1 10.1" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    <path d="M13.9 13.9L16.4 16.4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    <path d="M6.4 12A5.6 5.6 0 0 1 12 6.4" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.2" strokeLinecap="round" />
  </svg>
);

export const WiiGlyph: React.FC<{size?: number; className?: string}> = ({size = 20, className = ''}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <rect x="6" y="3" width="12" height="18" rx="2.5" stroke="currentColor" strokeWidth="1.8" />
    <path d="M12 7V13" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    <path d="M9.5 16.5H14.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);

export const GameCubeGlyph: React.FC<{size?: number; className?: string}> = ({
  size = 20,
  className = '',
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <path
      d="M12 3.2L19.8 7.7V16.3L12 20.8L4.2 16.3V7.7L12 3.2Z"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
    />
    <path d="M12 12L19.8 7.7M12 12L4.2 7.7M12 12V20.8" stroke="currentColor" strokeWidth="1.4" strokeOpacity="0.8" />
    <circle cx="12" cy="12" r="2" fill="currentColor" />
  </svg>
);

export const UnknownDiscGlyph: React.FC<{size?: number; className?: string}> = ({
  size = 20,
  className = '',
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.8" strokeDasharray="3 2.5" />
    <circle cx="12" cy="12" r="2.2" stroke="currentColor" strokeWidth="1.6" />
  </svg>
);

export const ConsoleIconBox: React.FC<{
  consoleType: ConsoleType;
  size?: 'sm' | 'md' | 'lg';
}> = ({consoleType, size = 'md'}) => {
  const boxClasses =
    size === 'sm'
      ? 'h-9 w-9 rounded-lg'
      : size === 'lg'
        ? 'h-12 w-12 rounded-xl'
        : 'h-10 w-10 rounded-xl';
  const glyphSize = size === 'sm' ? 17 : size === 'lg' ? 24 : 19;

  return (
    <div
      className={`flex shrink-0 items-center justify-center bg-neutral-950 text-white dark:bg-white dark:text-neutral-950 ${boxClasses}`}
      title={
        consoleType === 'wii'
          ? 'Nintendo Wii'
          : consoleType === 'gamecube'
            ? 'Nintendo GameCube'
            : 'Formato desconocido'
      }
    >
      {consoleType === 'wii' ? (
        <WiiGlyph size={glyphSize} />
      ) : consoleType === 'gamecube' ? (
        <GameCubeGlyph size={glyphSize} />
      ) : (
        <UnknownDiscGlyph size={glyphSize} />
      )}
    </div>
  );
};

export const CornerSectorPattern: React.FC<{className?: string}> = ({className = ''}) => (
  <svg
    width="112"
    height="112"
    viewBox="0 0 112 112"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={`pointer-events-none select-none text-neutral-950/[0.045] dark:text-white/[0.055] ${className}`}
  >
    <circle cx="96" cy="96" r="28" stroke="currentColor" strokeWidth="1.5" />
    <circle cx="96" cy="96" r="46" stroke="currentColor" strokeWidth="1.5" />
    <circle cx="96" cy="96" r="66" stroke="currentColor" strokeWidth="1.5" strokeDasharray="6 6" />
    <path d="M96 30V96M30 96H96M49 49L96 96" stroke="currentColor" strokeWidth="1.2" />
  </svg>
);

export const CoverArtCard: React.FC<{
  gameId: string;
  consoleType: ConsoleType;
  regionShort: string;
  coverBaseUrl: string;
  coverType: CoverType;
}> = ({gameId, consoleType, regionShort, coverBaseUrl, coverType}) => {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const trimmedBase = coverBaseUrl.trim().replace(/\/+$/, '');
  const cleanId = gameId.trim().toUpperCase();
  const coverUrl =
    trimmedBase && cleanId
      ? `${trimmedBase}/${coverType}/${cleanId}.png`
      : null;

  if (coverUrl && failedUrl !== coverUrl) {
    return (
      <div className="relative flex h-36 w-28 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-neutral-200 bg-neutral-50 dark:border-neutral-800 dark:bg-[#111111]">
        <img
          src={coverUrl}
          alt={`Carátula de ${cleanId}`}
          width={112}
          height={144}
          loading="lazy"
          referrerPolicy="no-referrer"
          className="h-full w-full object-contain"
          onError={() => setFailedUrl(coverUrl)}
        />
      </div>
    );
  }

  return (
    <div className="relative flex h-36 w-28 shrink-0 flex-col items-center justify-between overflow-hidden rounded-xl border border-neutral-200 bg-neutral-50 p-3 dark:border-neutral-800 dark:bg-[#111111]">
      <span className="tabular-mono text-[10px] font-medium text-neutral-500 dark:text-neutral-400">
        {regionShort}
      </span>
      <ConsoleIconBox consoleType={consoleType} size="md" />
      <span className="tabular-mono text-[11px] font-semibold text-neutral-900 dark:text-neutral-100">
        {cleanId || 'SIN ID'}
      </span>
      <CornerSectorPattern className="absolute -bottom-6 -right-6 h-20 w-20" />
    </div>
  );
};
