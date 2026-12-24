import {WII_MAGIC} from './constants.ts';

export const WBFS_HD_SECTOR_SHIFT = 9; // 512 bytes
export const WBFS_HD_SECTOR_SIZE = 1 << WBFS_HD_SECTOR_SHIFT; // 512
export const WII_SINGLE_LAYER_BYTES = 4699979776; // 143,432 * 32 KiB
export const WII_DUAL_LAYER_THRESHOLD = 4800000000; // > 4.8 GB => Dual-layer Wii disc

export interface WbfsLayoutConfig {
  hdSectorSizeShift: number;
  hdSectorSize: number;
  wbfsSectorSizeShift: number;
  wbfsSectorSize: number;
  totalDiscSize: number;
  numDiscBlocks: number;
  discInfoOffset: number;
  wlbaTableOffset: number;
}

/**
 * Computes a spec-compliant standalone WBFS layout matching libwbfs / wit / USB Loader GX / WiiFlow.
 * Single-layer Wii discs use 2 MiB WBFS blocks (shift 21); dual-layer discs use 4 MiB blocks (shift 22)
 * so wlba_table entries stay compact inside slot 0.
 */
export function computeWbfsLayout(totalDiscSize: number, forceBlockShift?: number): WbfsLayoutConfig {
  const hdSectorSizeShift = WBFS_HD_SECTOR_SHIFT;
  const hdSectorSize = WBFS_HD_SECTOR_SIZE;
  const wbfsSectorSizeShift =
    forceBlockShift ?? (totalDiscSize > WII_DUAL_LAYER_THRESHOLD ? 22 : 21);
  const wbfsSectorSize = 1 << wbfsSectorSizeShift;
  const numDiscBlocks = Math.ceil(totalDiscSize / wbfsSectorSize);
  const discInfoOffset = hdSectorSize; // 0x200
  const wlbaTableOffset = discInfoOffset + 0x100; // 0x300

  if (wlbaTableOffset + numDiscBlocks * 2 > wbfsSectorSize) {
    throw new Error(
      `La tabla WLBA excede el tamaño del bloque WBFS (${wbfsSectorSize} bytes).`,
    );
  }

  return {
    hdSectorSizeShift,
    hdSectorSize,
    wbfsSectorSizeShift,
    wbfsSectorSize,
    totalDiscSize,
    numDiscBlocks,
    discInfoOffset,
    wlbaTableOffset,
  };
}

/**
 * Fast 32-bit check to detect whether a WBFS block is 100% zero-filled.
 * Zero-filled blocks are omitted losslessly from WBFS (loaders zero-fill unallocated slots).
 */
export function isAllZeroBlock(bytes: Uint8Array): boolean {
  const len = bytes.length;
  const alignedLen = len - (len % 4);
  if (alignedLen > 0) {
    // Use DataView only if byteOffset isn't 4-byte aligned
    if ((bytes.byteOffset & 3) === 0) {
      const u32 = new Uint32Array(bytes.buffer, bytes.byteOffset, alignedLen >>> 2);
      for (let i = 0; i < u32.length; i++) {
        if (u32[i] !== 0) return false;
      }
    } else {
      const view = new DataView(bytes.buffer, bytes.byteOffset, alignedLen);
      for (let i = 0; i < alignedLen; i += 4) {
        if (view.getUint32(i, true) !== 0) return false;
      }
    }
  }
  for (let i = alignedLen; i < len; i++) {
    if (bytes[i] !== 0) return false;
  }
  return true;
}

/**
 * Builds the exact slot-0 header buffer (size = wbfsSectorSize) for a standalone 1-disc WBFS file.
 * Can be written initially as a placeholder and finalized once all non-zero blocks are written.
 */
export function buildWbfsSlot0Header(options: {
  layout: WbfsLayoutConfig;
  discHeaderFirst256: Uint8Array;
  wlbaTable: Uint16Array;
  usedSlots: number; // total physical slots including slot 0
}): Uint8Array {
  const {layout, discHeaderFirst256, wlbaTable, usedSlots} = options;
  const slot0 = new Uint8Array(layout.wbfsSectorSize);
  const view = new DataView(slot0.buffer);

  // Magic "WBFS"
  slot0[0x00] = 0x57; // 'W'
  slot0[0x01] = 0x42; // 'B'
  slot0[0x02] = 0x46; // 'F'
  slot0[0x03] = 0x53; // 'S'

  // n_hd_sec (total WBFS file size in HD sectors, big-endian u32)
  const totalWbfsBytes = usedSlots * layout.wbfsSectorSize;
  const nHdSec = Math.ceil(totalWbfsBytes / layout.hdSectorSize);
  view.setUint32(0x04, nHdSec, false);

  // hd_sec_sz_s & wbfs_sec_sz_s
  slot0[0x08] = layout.hdSectorSizeShift;
  slot0[0x09] = layout.wbfsSectorSizeShift;
  slot0[0x0a] = 0;
  slot0[0x0b] = 0;

  // disc_table[0] = 1 (single-game standalone WBFS)
  slot0[0x0c] = 1;

  // Copy first 0x100 bytes of the Wii disc header at 0x200
  const copyLen = Math.min(0x100, discHeaderFirst256.length);
  slot0.set(discHeaderFirst256.subarray(0, copyLen), layout.discInfoOffset);

  // Write big-endian u16 wlba_table at 0x300
  for (let i = 0; i < layout.numDiscBlocks; i++) {
    view.setUint16(layout.wlbaTableOffset + i * 2, wlbaTable[i], false);
  }

  return slot0;
}

/**
 * Pure compact header slice (first 0x300 + numDiscBlocks * 2 bytes) used for patching
 * slot 0 in place at offset 0 of .wbfs after all blocks have finished streaming.
 */
export function buildWbfsHeaderPatch(options: {
  layout: WbfsLayoutConfig;
  discHeaderFirst256: Uint8Array;
  wlbaTable: Uint16Array;
  usedSlots: number;
}): Uint8Array {
  const {layout, discHeaderFirst256, wlbaTable, usedSlots} = options;
  const patchSize = layout.wlbaTableOffset + layout.numDiscBlocks * 2;
  const patch = new Uint8Array(patchSize);
  const view = new DataView(patch.buffer);

  patch[0x00] = 0x57;
  patch[0x01] = 0x42;
  patch[0x02] = 0x46;
  patch[0x03] = 0x53;

  const totalWbfsBytes = usedSlots * layout.wbfsSectorSize;
  const nHdSec = Math.ceil(totalWbfsBytes / layout.hdSectorSize);
  view.setUint32(0x04, nHdSec, false);
  patch[0x08] = layout.hdSectorSizeShift;
  patch[0x09] = layout.wbfsSectorSizeShift;
  patch[0x0c] = 1;

  const copyLen = Math.min(0x100, discHeaderFirst256.length);
  patch.set(discHeaderFirst256.subarray(0, copyLen), layout.discInfoOffset);

  for (let i = 0; i < layout.numDiscBlocks; i++) {
    view.setUint16(layout.wlbaTableOffset + i * 2, wlbaTable[i], false);
  }
  return patch;
}

/**
 * Pure in-memory Wii ISO -> WBFS converter (for small synthetic buffers in unit tests).
 * Uses the exact same layout & scrubbing logic as the streaming Web Worker.
 */
export function convertIsoBufferToWbfs(isoBuffer: ArrayBuffer, blockShift?: number): Uint8Array {
  const iso = new Uint8Array(isoBuffer);
  if (iso.length < 0x100) {
    throw new Error('ISO demasiado pequeño.');
  }
  const view = new DataView(iso.buffer, iso.byteOffset, iso.byteLength);
  if (view.getUint32(0x18, false) !== WII_MAGIC) {
    throw new Error('El buffer no contiene un magic word de Wii válido (0x5D1C9EA3 en 0x18).');
  }

  const layout = computeWbfsLayout(iso.length, blockShift);
  const discHeaderFirst256 = iso.subarray(0, 0x100);
  const wlbaTable = new Uint16Array(layout.numDiscBlocks);
  const dataSlots: Uint8Array[] = [];
  let nextSlot = 1;

  for (let i = 0; i < layout.numDiscBlocks; i++) {
    const start = i * layout.wbfsSectorSize;
    const end = Math.min(iso.length, start + layout.wbfsSectorSize);
    const slice = iso.subarray(start, end);

    if (isAllZeroBlock(slice)) {
      wlbaTable[i] = 0;
      continue;
    }

    const padded = new Uint8Array(layout.wbfsSectorSize);
    padded.set(slice, 0);
    wlbaTable[i] = nextSlot++;
    dataSlots.push(padded);
  }

  const usedSlots = nextSlot;
  const slot0 = buildWbfsSlot0Header({
    layout,
    discHeaderFirst256,
    wlbaTable,
    usedSlots,
  });

  const out = new Uint8Array(usedSlots * layout.wbfsSectorSize);
  out.set(slot0, 0);
  for (let s = 0; s < dataSlots.length; s++) {
    out.set(dataSlots[s], (s + 1) * layout.wbfsSectorSize);
  }
  return out;
}

/**
 * Reconstructs raw disc bytes from a standalone WBFS buffer (used for unit verification).
 */
export function reconstructDiscFromWbfsBuffer(
  wbfsBuffer: ArrayBuffer,
  expectedDiscSize: number,
): Uint8Array {
  const wbfs = new Uint8Array(wbfsBuffer);
  const view = new DataView(wbfs.buffer, wbfs.byteOffset, wbfs.byteLength);
  const sig = String.fromCharCode(wbfs[0], wbfs[1], wbfs[2], wbfs[3]);
  if (sig !== 'WBFS') throw new Error('Firma WBFS inválida.');

  const hdShift = wbfs[0x08];
  const wbfsShift = wbfs[0x09];
  const hdSize = 1 << hdShift;
  const wbfsSize = 1 << wbfsShift;
  const wlbaOff = hdSize + 0x100;
  const numBlocks = Math.ceil(expectedDiscSize / wbfsSize);

  const out = new Uint8Array(expectedDiscSize);
  for (let i = 0; i < numBlocks; i++) {
    const slot = view.getUint16(wlbaOff + i * 2, false);
    if (slot === 0) continue; // unallocated => zero-filled
    const srcStart = slot * wbfsSize;
    const dstStart = i * wbfsSize;
    const copyLen = Math.min(wbfsSize, expectedDiscSize - dstStart);
    out.set(wbfs.subarray(srcStart, srcStart + copyLen), dstStart);
  }
  return out;
}
