import {GCZ_MAGIC_LE} from './constants.ts';

export interface GczHeaderInfo {
  subType: 'gamecube' | 'wii' | 'unknown';
  compressedDataSize: number;
  uncompressedDataSize: number;
  blockSize: number;
  numBlocks: number;
  offsetsStart: number;
  hashesStart: number;
  dataStart: number;
}

const UNCOMPRESSED_FLAG = 1n << 63n;
const OFFSET_MASK = (1n << 63n) - 1n;

function readU64LE(view: DataView, offset: number): bigint {
  const lo = BigInt(view.getUint32(offset, true));
  const hi = BigInt(view.getUint32(offset + 4, true));
  return (hi << 32n) | lo;
}

/**
 * Parses the fixed 32-byte Dolphin GCZ header.
 */
export function parseGczHeader(buffer: ArrayBuffer): GczHeaderInfo {
  if (buffer.byteLength < 0x20) {
    throw new Error('Cabecera GCZ incompleta (< 32 bytes).');
  }
  const view = new DataView(buffer);
  const magic = view.getUint32(0x00, true);
  if (magic !== GCZ_MAGIC_LE) {
    throw new Error(`Magic GCZ inválido: 0x${magic.toString(16).toUpperCase()}.`);
  }

  const subTypeRaw = view.getUint32(0x04, true);
  const subType: GczHeaderInfo['subType'] =
    subTypeRaw === 0 ? 'gamecube' : subTypeRaw === 1 ? 'wii' : 'unknown';

  const compressedDataSize = Number(readU64LE(view, 0x08));
  const uncompressedDataSize = Number(readU64LE(view, 0x10));
  const blockSize = view.getUint32(0x18, true);
  const numBlocks = view.getUint32(0x1c, true);

  if (blockSize === 0 || numBlocks === 0) {
    throw new Error('Parámetros de bloque GCZ inválidos (0).');
  }

  const offsetsStart = 0x20;
  const hashesStart = offsetsStart + numBlocks * 8;
  const dataStart = hashesStart + numBlocks * 4;

  return {
    subType,
    compressedDataSize,
    uncompressedDataSize,
    blockSize,
    numBlocks,
    offsetsStart,
    hashesStart,
    dataStart,
  };
}

/**
 * Decompresses a single zlib-deflated GCZ block using the browser's native DecompressionStream('deflate').
 * Works in ChromeOS Flex, Chromium, Firefox, Safari, and Node.js 18+ without external WASM.
 */
export async function inflateDeflateBlock(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error(
      'Este navegador no soporta DecompressionStream("deflate"). Actualiza ChromeOS Flex / Chromium.',
    );
  }
  const copy = compressed.slice();
  const ds = new DecompressionStream('deflate');
  const writer = ds.writable.getWriter();
  const writePromise = writer.write(copy).then(() => writer.close());

  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await writePromise;

  if (chunks.length === 1) return chunks[0];
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}

export interface GczBlockPointer {
  dataOffset: number; // relative to dataStart
  compressedSize: number;
  isUncompressed: boolean;
}

export function parseGczBlockPointers(
  offsetsBuffer: ArrayBuffer,
  numBlocks: number,
  compressedDataSize: number,
): GczBlockPointer[] {
  const view = new DataView(offsetsBuffer);
  const pointers: GczBlockPointer[] = [];

  for (let i = 0; i < numBlocks; i++) {
    const raw = readU64LE(view, i * 8);
    const isUncompressed = (raw & UNCOMPRESSED_FLAG) !== 0n;
    const dataOffset = Number(raw & OFFSET_MASK);
    const nextOffset =
      i + 1 < numBlocks
        ? Number(readU64LE(view, (i + 1) * 8) & OFFSET_MASK)
        : compressedDataSize;
    pointers.push({
      dataOffset,
      compressedSize: Math.max(0, nextOffset - dataOffset),
      isUncompressed,
    });
  }

  return pointers;
}

/**
 * Decodes only block 0 of a .gcz file so the binary inspector can extract the real
 * internal Game ID, disc number, magic bytes, and disc title without loading the whole file.
 */
export async function readGczDiscHeaderBytes(file: File): Promise<Uint8Array | null> {
  try {
    const headerBuf = await file.slice(0, 0x20).arrayBuffer();
    const header = parseGczHeader(headerBuf);
    const offsetsEnd = Math.min(file.size, header.offsetsStart + Math.min(2, header.numBlocks) * 8);
    const offsetsBuf = await file.slice(header.offsetsStart, offsetsEnd).arrayBuffer();
    const view = new DataView(offsetsBuf);
    const raw0 = readU64LE(view, 0);
    const isUncompressed = (raw0 & UNCOMPRESSED_FLAG) !== 0n;
    const off0 = Number(raw0 & OFFSET_MASK);
    const off1 =
      header.numBlocks > 1 && offsetsBuf.byteLength >= 16
        ? Number(readU64LE(view, 8) & OFFSET_MASK)
        : header.compressedDataSize;
    const compSize = Math.max(0, off1 - off0);
    const absStart = header.dataStart + off0;
    const absEnd = Math.min(file.size, absStart + compSize);
    if (absEnd <= absStart) return null;

    const rawBlock = new Uint8Array(await file.slice(absStart, absEnd).arrayBuffer());
    return isUncompressed ? rawBlock : await inflateDeflateBlock(rawBlock);
  } catch {
    return null;
  }
}

/**
 * Streaming GCZ block reader for workers: invokes onBlock sequentially for every decompressed block.
 */
export async function streamDecodeGcz(options: {
  file: File;
  signal?: {aborted: boolean};
  onHeader?: (header: GczHeaderInfo) => void;
  onBlock: (blockIndex: number, data: Uint8Array, totalBytesSoFar: number, totalExpectedBytes: number) => Promise<void>;
}): Promise<{header: GczHeaderInfo; bytesWritten: number}> {
  const {file, signal, onHeader, onBlock} = options;
  const headerBuf = await file.slice(0, 0x20).arrayBuffer();
  const header = parseGczHeader(headerBuf);
  onHeader?.(header);

  const offsetsBuf = await file
    .slice(header.offsetsStart, header.hashesStart)
    .arrayBuffer();
  const pointers = parseGczBlockPointers(
    offsetsBuf,
    header.numBlocks,
    header.compressedDataSize,
  );

  let written = 0;
  for (let i = 0; i < header.numBlocks; i++) {
    if (signal?.aborted) {
      throw Object.assign(new Error('Descompresión cancelada.'), {name: 'AbortError'});
    }
    const ptr = pointers[i];
    const absStart = header.dataStart + ptr.dataOffset;
    const absEnd = Math.min(file.size, absStart + ptr.compressedSize);
    const rawBlock = new Uint8Array(await file.slice(absStart, absEnd).arrayBuffer());
    const blockData = ptr.isUncompressed ? rawBlock : await inflateDeflateBlock(rawBlock);
    written += blockData.byteLength;
    await onBlock(i, blockData, written, header.uncompressedDataSize);
  }

  return {header, bytesWritten: written};
}
