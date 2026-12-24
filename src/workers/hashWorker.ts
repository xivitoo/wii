/// <reference lib="webworker" />

export interface HashWorkerStartMessage {
  type: 'hash';
  taskId: string;
  parts: Array<{name: string; file?: File; handle?: FileSystemFileHandle; partIndex: number}>;
  chunkSizeMiB?: number;
}

export interface HashWorkerCancelMessage {
  type: 'cancel';
  taskId: string;
}

export type HashWorkerInMessage = HashWorkerStartMessage | HashWorkerCancelMessage;

export type HashWorkerOutMessage =
  | {
      type: 'progress';
      taskId: string;
      bytesHashed: number;
      totalBytes: number;
      currentPartName: string;
    }
  | {
      type: 'done';
      taskId: string;
      crc32: string;
      sha1: string;
      bytesHashed: number;
      elapsedMs: number;
    }
  | {
      type: 'cancelled';
      taskId: string;
    }
  | {
      type: 'error';
      taskId: string;
      message: string;
    };

// Precomputed IEEE 802.3 CRC32 lookup table
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

class StreamingCrc32 {
  private crc = 0xffffffff;

  update(bytes: Uint8Array): void {
    let c = this.crc;
    const len = bytes.length;
    let i = 0;
    // Unrolled loop for higher throughput on multi-GiB files
    for (; i + 4 <= len; i += 4) {
      c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
      c = CRC32_TABLE[(c ^ bytes[i + 1]) & 0xff] ^ (c >>> 8);
      c = CRC32_TABLE[(c ^ bytes[i + 2]) & 0xff] ^ (c >>> 8);
      c = CRC32_TABLE[(c ^ bytes[i + 3]) & 0xff] ^ (c >>> 8);
    }
    for (; i < len; i++) {
      c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    }
    this.crc = c >>> 0;
  }

  hex(): string {
    return ((this.crc ^ 0xffffffff) >>> 0).toString(16).toUpperCase().padStart(8, '0');
  }
}

class StreamingSha1 {
  private h0 = 0x67452301;
  private h1 = 0xefcdab89;
  private h2 = 0x98badcfe;
  private h3 = 0x10325476;
  private h4 = 0xc3d2e1f0;
  private block = new Uint8Array(64);
  private blockPos = 0;
  private totalBytes = 0;
  private w = new Uint32Array(80);

  private processBlock(chunk: Uint8Array, offset: number): void {
    const w = this.w;
    for (let i = 0; i < 16; i++) {
      const idx = offset + i * 4;
      w[i] =
        ((chunk[idx] << 24) |
          (chunk[idx + 1] << 16) |
          (chunk[idx + 2] << 8) |
          chunk[idx + 3]) >>>
        0;
    }
    for (let i = 16; i < 80; i++) {
      const v = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16];
      w[i] = ((v << 1) | (v >>> 31)) >>> 0;
    }

    let a = this.h0;
    let b = this.h1;
    let c = this.h2;
    let d = this.h3;
    let e = this.h4;

    for (let i = 0; i < 80; i++) {
      let f = 0;
      let k = 0;
      if (i < 20) {
        f = ((b & c) | (~b & d)) >>> 0;
        k = 0x5a827999;
      } else if (i < 40) {
        f = (b ^ c ^ d) >>> 0;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = ((b & c) | (b & d) | (c & d)) >>> 0;
        k = 0x8f1bbcdc;
      } else {
        f = (b ^ c ^ d) >>> 0;
        k = 0xca62c1d6;
      }
      const temp = ((((a << 5) | (a >>> 27)) >>> 0) + f + e + k + w[i]) >>> 0;
      e = d;
      d = c;
      c = ((b << 30) | (b >>> 2)) >>> 0;
      b = a;
      a = temp;
    }

    this.h0 = (this.h0 + a) >>> 0;
    this.h1 = (this.h1 + b) >>> 0;
    this.h2 = (this.h2 + c) >>> 0;
    this.h3 = (this.h3 + d) >>> 0;
    this.h4 = (this.h4 + e) >>> 0;
  }

  update(bytes: Uint8Array): void {
    this.totalBytes += bytes.length;
    let offset = 0;

    if (this.blockPos > 0) {
      const needed = 64 - this.blockPos;
      const take = Math.min(needed, bytes.length);
      this.block.set(bytes.subarray(0, take), this.blockPos);
      this.blockPos += take;
      offset += take;
      if (this.blockPos === 64) {
        this.processBlock(this.block, 0);
        this.blockPos = 0;
      }
    }

    while (offset + 64 <= bytes.length) {
      this.processBlock(bytes, offset);
      offset += 64;
    }

    if (offset < bytes.length) {
      this.block.set(bytes.subarray(offset), 0);
      this.blockPos = bytes.length - offset;
    }
  }

  hex(): string {
    const bitLen = this.totalBytes * 8;
    const highBits = Math.floor(bitLen / 0x100000000);
    const lowBits = bitLen >>> 0;

    this.block[this.blockPos++] = 0x80;
    if (this.blockPos > 56) {
      this.block.fill(0, this.blockPos, 64);
      this.processBlock(this.block, 0);
      this.blockPos = 0;
    }
    this.block.fill(0, this.blockPos, 56);
    const view = new DataView(this.block.buffer);
    view.setUint32(56, highBits, false);
    view.setUint32(60, lowBits, false);
    this.processBlock(this.block, 0);

    return [this.h0, this.h1, this.h2, this.h3, this.h4]
      .map((n) => n.toString(16).toUpperCase().padStart(8, '0'))
      .join('');
  }
}

function bufferToHex(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).toUpperCase().padStart(2, '0');
  }
  return out;
}

let activeTaskId: string | null = null;
let cancelRequested = false;

self.onmessage = async (event: MessageEvent<HashWorkerInMessage>) => {
  const msg = event.data;
  if (msg.type === 'cancel') {
    if (msg.taskId === activeTaskId) cancelRequested = true;
    return;
  }

  activeTaskId = msg.taskId;
  cancelRequested = false;

  try {
    const sorted = [...msg.parts].sort((a, b) => a.partIndex - b.partIndex);
    const files: Array<{name: string; file: File}> = [];
    let totalBytes = 0;
    for (const part of sorted) {
      const f = part.file ?? (part.handle ? await part.handle.getFile() : null);
      if (!f) throw new Error(`No se pudo acceder a ${part.name}`);
      files.push({name: part.name, file: f});
      totalBytes += f.size;
    }

    const startTime = performance.now();
    const crc = new StreamingCrc32();

    // Fast path: for files <= 128 MiB use hardware-accelerated Web Crypto SHA-1
    if (totalBytes <= 128 * 1024 * 1024 && files.length === 1 && crypto?.subtle?.digest) {
      const fullBuf = await files[0].file.arrayBuffer();
      if (cancelRequested) {
        self.postMessage({type: 'cancelled', taskId: msg.taskId} satisfies HashWorkerOutMessage);
        return;
      }
      crc.update(new Uint8Array(fullBuf));
      const shaBuf = await crypto.subtle.digest('SHA-1', fullBuf);
      self.postMessage({
        type: 'done',
        taskId: msg.taskId,
        crc32: crc.hex(),
        sha1: bufferToHex(shaBuf),
        bytesHashed: totalBytes,
        elapsedMs: Math.round(performance.now() - startTime),
      } satisfies HashWorkerOutMessage);
      return;
    }

    // Streaming double-buffered path for multi-gigabyte Wii/GC images
    const chunkSize = Math.min(32, Math.max(8, msg.chunkSizeMiB ?? 16)) * 1024 * 1024;
    const sha1 = new StreamingSha1();
    let bytesHashed = 0;
    let lastReport = 0;

    for (const item of files) {
      let offset = 0;
      const firstEnd = Math.min(item.file.size, chunkSize);
      let nextPromise: Promise<ArrayBuffer> | null =
        item.file.size > 0 ? item.file.slice(0, firstEnd).arrayBuffer() : null;

      while (offset < item.file.size && nextPromise) {
        if (cancelRequested) {
          self.postMessage({type: 'cancelled', taskId: msg.taskId} satisfies HashWorkerOutMessage);
          return;
        }

        const currentBuf = new Uint8Array(await nextPromise);
        offset += currentBuf.length;
        const nextEnd = Math.min(item.file.size, offset + chunkSize);
        nextPromise =
          offset < item.file.size ? item.file.slice(offset, nextEnd).arrayBuffer() : null;

        crc.update(currentBuf);
        sha1.update(currentBuf);
        bytesHashed += currentBuf.length;

        const now = performance.now();
        if (now - lastReport >= 100 || bytesHashed === totalBytes) {
          lastReport = now;
          self.postMessage({
            type: 'progress',
            taskId: msg.taskId,
            bytesHashed,
            totalBytes,
            currentPartName: item.name,
          } satisfies HashWorkerOutMessage);
        }
      }
    }

    self.postMessage({
      type: 'done',
      taskId: msg.taskId,
      crc32: crc.hex(),
      sha1: sha1.hex(),
      bytesHashed,
      elapsedMs: Math.round(performance.now() - startTime),
    } satisfies HashWorkerOutMessage);
  } catch (err) {
    self.postMessage({
      type: 'error',
      taskId: msg.taskId,
      message: err instanceof Error ? err.message : 'Error calculando hashes.',
    } satisfies HashWorkerOutMessage);
  } finally {
    if (activeTaskId === msg.taskId) {
      activeTaskId = null;
      cancelRequested = false;
    }
  }
};
