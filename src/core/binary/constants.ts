import type {RegionInfo, SplitPreset} from '../../types/domain.ts';

export const WII_MAGIC = 0x5d1c9ea3;
export const GC_MAGIC = 0xc2339f3d;
export const GCZ_MAGIC_LE = 0xb10bc001;

export const WBFS_SIGNATURE = 'WBFS';
export const RVZ_SIGNATURE = 'RVZ\x01';
export const WIA_SIGNATURE = 'WIA\x01';

// FAT32 split limits
export const SPLIT_LIMIT_4G_MINUS_32K = 4294934528; // 0xFFFF8000 (4 GiB - 32 KiB)
export const SPLIT_LIMIT_2G = 2147483648; // 0x80000000 (2 GiB)

export const HEADER_READ_BYTES = 16384; // 16 KiB slice for safe inspection

export function getSplitLimitBytes(preset: SplitPreset): number {
  return preset === 'fat32-2g' ? SPLIT_LIMIT_2G : SPLIT_LIMIT_4G_MINUS_32K;
}

const REGION_MAP: Record<string, RegionInfo> = {
  E: {code: 'E', label: 'USA / NTSC-U', shortLabel: 'USA'},
  P: {code: 'P', label: 'Europa / PAL', shortLabel: 'EUR'},
  J: {code: 'J', label: 'Japón / NTSC-J', shortLabel: 'JPN'},
  K: {code: 'K', label: 'Corea / NTSC-K', shortLabel: 'KOR'},
  D: {code: 'D', label: 'Alemania / PAL', shortLabel: 'DEU'},
  F: {code: 'F', label: 'Francia / PAL', shortLabel: 'FRA'},
  I: {code: 'I', label: 'Italia / PAL', shortLabel: 'ITA'},
  S: {code: 'S', label: 'España / PAL', shortLabel: 'ESP'},
  H: {code: 'H', label: 'Países Bajos / PAL', shortLabel: 'NLD'},
  U: {code: 'U', label: 'Australia / PAL', shortLabel: 'AUS'},
  X: {code: 'X', label: 'Europa (Multi) / PAL', shortLabel: 'EU-X'},
  Y: {code: 'Y', label: 'Europa (Multi) / PAL', shortLabel: 'EU-Y'},
  Z: {code: 'Z', label: 'Europa (Multi) / PAL', shortLabel: 'EU-Z'},
  W: {code: 'W', label: 'Taiwán / NTSC', shortLabel: 'TWN'},
  R: {code: 'R', label: 'Rusia / PAL', shortLabel: 'RUS'},
};

export function getRegionFromGameId(gameId: string): RegionInfo {
  const clean = (gameId || '').trim().toUpperCase();
  const ch = clean.length >= 4 ? clean[3] : '';
  return (
    REGION_MAP[ch] ?? {
      code: ch || '?',
      label: ch ? `Región desconocida (${ch})` : 'Desconocida',
      shortLabel: ch || '---',
    }
  );
}

export function toHex(value: number, width = 8): string {
  return `0x${(value >>> 0).toString(16).toUpperCase().padStart(width, '0')}`;
}

export const SUPPORTED_EXTENSIONS = new Set([
  '.iso',
  '.gcm',
  '.wbfs',
  '.rvz',
  '.wia',
  '.gcz',
]);

export function isWbfsSplitPartExtension(fileName: string): {isPart: boolean; index: number; baseName: string} {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.wbfs')) {
    return {isPart: true, index: 0, baseName: fileName.slice(0, -5)};
  }
  const match = lower.match(/\.wbf([1-9][0-9]?)$/);
  if (match) {
    const idx = parseInt(match[1], 10);
    return {
      isPart: true,
      index: idx,
      baseName: fileName.slice(0, fileName.length - match[0].length),
    };
  }
  return {isPart: false, index: -1, baseName: fileName};
}

export function getWbfsPartExtension(index: number): string {
  if (index <= 0) return '.wbfs';
  return `.wbf${index}`;
}
