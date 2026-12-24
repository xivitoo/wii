import type {SplitPreset} from '../../types/domain.ts';
import {getSplitLimitBytes, getWbfsPartExtension} from '../binary/constants.ts';

const ILLEGAL_FAT32_CHARS = /[\\/:*?"<>|\x00-\x1f\x7f]/g;
const RESERVED_WINDOWS_NAMES = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9',
]);

/**
 * Strictly sanitizes a title segment for FAT32 compatibility on Windows, Linux, ChromeOS, and Wii loaders.
 */
export function sanitizeFat32Name(raw: string, maxLength = 64): string {
  let clean = (raw || '')
    .normalize('NFC')
    .replace(ILLEGAL_FAT32_CHARS, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip trailing dots and spaces (forbidden on FAT32/Windows)
  clean = clean.replace(/[. ]+$/g, '').replace(/^[. ]+/g, '');

  if (!clean) {
    clean = 'Juego Sin Titulo';
  }

  if (RESERVED_WINDOWS_NAMES.has(clean.toUpperCase())) {
    clean = `_${clean}`;
  }

  if (clean.length > maxLength) {
    clean = clean.slice(0, maxLength).replace(/[. ]+$/g, '').trim();
  }

  return clean || 'Juego';
}

/**
 * Builds a sanitized FAT32 folder name that ALWAYS preserves the trailing " [GAMEID]".
 */
export function sanitizeGameFolderName(title: string, gameId: string, maxTotalLength = 72): string {
  const cleanId = (gameId || 'UNKN00').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'UNKN00';
  const suffix = ` [${cleanId}]`;
  const maxTitleLength = Math.max(8, maxTotalLength - suffix.length);
  const safeTitle = sanitizeFat32Name(title, maxTitleLength);
  return `${safeTitle}${suffix}`;
}

export interface SplitPartPlan {
  index: number;
  fileName: string;
  startOffset: number;
  endOffset: number;
  size: number;
}

/**
 * Calculates FAT32 split parts for a given total size and preset.
 */
export function calculateSplitParts(
  totalSize: number,
  gameId: string,
  preset: SplitPreset,
): SplitPartPlan[] {
  const cleanId = (gameId || 'UNKN00').toUpperCase();
  const limit = getSplitLimitBytes(preset);

  if (totalSize <= 0) {
    return [{index: 0, fileName: `${cleanId}.wbfs`, startOffset: 0, endOffset: 0, size: 0}];
  }

  const parts: SplitPartPlan[] = [];
  let offset = 0;
  let index = 0;

  while (offset < totalSize) {
    const remaining = totalSize - offset;
    const size = Math.min(remaining, limit);
    const ext = getWbfsPartExtension(index);
    parts.push({
      index,
      fileName: `${cleanId}${ext}`,
      startOffset: offset,
      endOffset: offset + size,
      size,
    });
    offset += size;
    index++;
  }

  return parts;
}

export function formatBytes(bytes: number, decimals = 2): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const k = 1024;
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  const val = bytes / Math.pow(k, i);
  return `${val.toFixed(decimals)} ${units[i]}`;
}

export function formatExactBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  return `${Math.floor(bytes).toLocaleString('es-ES')} B`;
}

export function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0.0 MB/s';
  const mib = bytesPerSec / (1024 * 1024);
  return `${mib.toFixed(1)} MB/s`;
}

export function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return '--:--';
  const total = Math.ceil(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}h ${String(m).padStart(2, '0')}m`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
