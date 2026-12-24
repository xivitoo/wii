/// <reference lib="webworker" />

import type {SplitPreset} from '../types/domain.ts';
import {GC_MAGIC, WII_MAGIC, getSplitLimitBytes} from '../core/binary/constants.ts';
import {calculateSplitParts} from '../core/fs/fat32.ts';
import {
  buildWbfsHeaderPatch,
  computeWbfsLayout,
  isAllZeroBlock,
} from '../core/binary/wbfsWriter.ts';
import {
  blockIntersectsKeptRanges,
  parseWiiPartitionTableFromFile,
  patchWiiPartitionTableInBlock,
} from '../core/binary/wiiPartitions.ts';
import {streamDecodeGcz} from '../core/binary/gczDecoder.ts';

export interface TransferSourcePart {
  name: string;
  size: number;
  partIndex: number;
  file?: File;
  handle?: FileSystemFileHandle;
}

export interface TransferWorkerStartMessage {
  type: 'start';
  jobId: string;
  mode: 'copy-to-sd' | 'extract-to-local' | 'convert-iso-to-wbfs' | 'decompress-gcz';
  consoleType: 'wii' | 'gamecube' | 'unknown';
  gameId: string;
  targetDirHandle: FileSystemDirectoryHandle;
  targetFolderName: string;
  targetPrimaryFileName: string;
  splitPreset: SplitPreset;
  chunkSizeMiB: number;
  joinOnExtract: boolean;
  verifyAfterWrite: boolean;
  wiiScrubMode?: 'update-and-padding' | 'zero-only';
  sourceParts: TransferSourcePart[];
}

export interface TransferWorkerCancelMessage {
  type: 'cancel';
  jobId: string;
}

export type TransferWorkerInMessage = TransferWorkerStartMessage | TransferWorkerCancelMessage;

export type TransferWorkerOutMessage =
  | {
      type: 'progress';
      jobId: string;
      writtenBytes: number;
      outputBytes: number;
      totalBytes: number;
      currentPartName: string;
      speedBytesPerSec: number;
      etaSeconds: number | null;
      phaseLabel?: string;
      scrubbedBlocks?: number;
      totalBlocks?: number;
    }
  | {
      type: 'done';
      jobId: string;
      writtenBytes: number;
      outputBytes: number;
      createdFiles: string[];
      scrubbedBlocks?: number;
      totalBlocks?: number;
      verifiedAfterWrite: boolean;
    }
  | {
      type: 'cancelled';
      jobId: string;
      cleanedFiles: string[];
    }
  | {
      type: 'error';
      jobId: string;
      errorName: string;
      errorMessage: string;
      cleanedFiles: string[];
    };

let activeJobId: string | null = null;
const abortToken = {aborted: false};

function createEmaSpeedTracker() {
  let ema = 0;
  let lastBytes = 0;
  let lastTime = performance.now();
  return {
    sample(currentBytes: number): number {
      const now = performance.now();
      const dt = (now - lastTime) / 1000;
      if (dt < 0.08) return ema;
      const inst = Math.max(0, currentBytes - lastBytes) / dt;
      ema = ema === 0 ? inst : ema * 0.65 + inst * 0.35;
      lastBytes = currentBytes;
      lastTime = now;
      return ema;
    },
  };
}

function toArrayBuffer(view: Uint8Array): ArrayBuffer {
  if (
    view.buffer instanceof ArrayBuffer &&
    view.byteOffset === 0 &&
    view.byteLength === view.buffer.byteLength
  ) {
    return view.buffer;
  }
  return view.slice().buffer;
}

async function readSourceSlice(
  parts: Array<{file: File; startGlobal: number; endGlobal: number}>,
  globalOffset: number,
  length: number,
): Promise<Uint8Array> {
  const out = new Uint8Array(length);
  let remaining = length;
  let cursor = globalOffset;
  let destPos = 0;

  while (remaining > 0) {
    const part = parts.find((p) => cursor >= p.startGlobal && cursor < p.endGlobal);
    if (!part) break;
    const localStart = cursor - part.startGlobal;
    const available = part.endGlobal - cursor;
    const toRead = Math.min(remaining, available);
    const sliceBuf = await part.file.slice(localStart, localStart + toRead).arrayBuffer();
    out.set(new Uint8Array(sliceBuf), destPos);
    cursor += toRead;
    destPos += toRead;
    remaining -= toRead;
  }

  return destPos === length ? out : out.subarray(0, destPos);
}

async function resolveFiles(
  parts: TransferSourcePart[],
): Promise<Array<{file: File; startGlobal: number; endGlobal: number; name: string}>> {
  const sorted = [...parts].sort((a, b) => a.partIndex - b.partIndex);
  const resolved: Array<{file: File; startGlobal: number; endGlobal: number; name: string}> = [];
  let cursor = 0;
  for (const part of sorted) {
    const file = part.file ?? (part.handle ? await part.handle.getFile() : null);
    if (!file) {
      throw new Error(`No se pudo abrir el archivo de origen: ${part.name}`);
    }
    resolved.push({
      file,
      startGlobal: cursor,
      endGlobal: cursor + file.size,
      name: part.name,
    });
    cursor += file.size;
  }
  return resolved;
}

/**
 * Contiguous byte-stream sink that automatically splits output into FAT32 parts
 * (.wbfs, .wbf1, .wbf2...) at the exact splitLimit boundary and supports patching
 * slot 0 in place at offset 0 of .wbfs after streaming finishes.
 */
class SplitWbfsSink {
  private readonly destDir: FileSystemDirectoryHandle;
  private readonly baseGameId: string;
  private readonly splitLimit: number;
  private partIndex = 0;
  private bytesInPart = 0;
  private totalWritten = 0;
  private writable: FileSystemWritableFileStream | null = null;
  private firstFileHandle: FileSystemFileHandle | null = null;
  public readonly createdFiles: string[] = [];
  public currentFileName = '';

  constructor(destDir: FileSystemDirectoryHandle, baseGameId: string, splitLimit: number) {
    this.destDir = destDir;
    this.baseGameId = baseGameId.toUpperCase();
    this.splitLimit = splitLimit;
  }

  private getPartName(index: number): string {
    return `${this.baseGameId}${index === 0 ? '.wbfs' : `.wbf${index}`}`;
  }

  private async ensureWritable(): Promise<FileSystemWritableFileStream> {
    if (this.writable && this.bytesInPart < this.splitLimit) {
      return this.writable;
    }
    if (this.writable) {
      await this.writable.close();
      this.writable = null;
      this.partIndex++;
      this.bytesInPart = 0;
    }
    const name = this.getPartName(this.partIndex);
    this.currentFileName = name;
    const handle = await this.destDir.getFileHandle(name, {create: true});
    if (this.partIndex === 0) {
      this.firstFileHandle = handle;
    }
    this.createdFiles.push(name);
    this.writable = await handle.createWritable();
    return this.writable;
  }

  async write(data: Uint8Array): Promise<void> {
    let offset = 0;
    while (offset < data.byteLength) {
      if (abortToken.aborted) {
        throw Object.assign(new Error('Operación cancelada.'), {name: 'AbortError'});
      }
      const w = await this.ensureWritable();
      const space = this.splitLimit - this.bytesInPart;
      const take = Math.min(space, data.byteLength - offset);
      const slice = data.subarray(offset, offset + take);
      await w.write(toArrayBuffer(slice));
      offset += take;
      this.bytesInPart += take;
      this.totalWritten += take;
    }
  }

  async closeDataStream(): Promise<void> {
    if (this.writable) {
      await this.writable.close();
      this.writable = null;
    }
  }

  async patchHeaderAtOffsetZero(patchBytes: Uint8Array): Promise<void> {
    if (!this.firstFileHandle) {
      throw new Error('No se creó el archivo principal .wbfs para escribir la cabecera final.');
    }
    const patchWritable = await this.firstFileHandle.createWritable({keepExistingData: true});
    try {
      await patchWritable.seek(0);
      await patchWritable.write(toArrayBuffer(patchBytes));
      await patchWritable.close();
    } catch (err) {
      await patchWritable.abort().catch(() => {});
      throw err;
    }
  }

  async abort(): Promise<void> {
    if (this.writable) {
      await this.writable.abort().catch(() => {});
      this.writable = null;
    }
  }

  get bytesWritten(): number {
    return this.totalWritten;
  }

  get primaryHandle(): FileSystemFileHandle | null {
    return this.firstFileHandle;
  }
}

/**
 * Verifies magic bytes and Game ID written to disk by reading back only the first 16 KiB.
 */
async function verifyWrittenDiscHeader(options: {
  fileHandle: FileSystemFileHandle;
  expectedFormat: 'wbfs' | 'gamecube';
  expectedGameId: string;
}): Promise<boolean> {
  const {fileHandle, expectedFormat, expectedGameId} = options;
  const file = await fileHandle.getFile();
  if (file.size < 0x300 && expectedFormat === 'wbfs') return false;
  if (file.size < 0x40 && expectedFormat === 'gamecube') return false;

  const head = new Uint8Array(await file.slice(0, Math.min(file.size, 16384)).arrayBuffer());
  const view = new DataView(head.buffer);

  if (expectedFormat === 'wbfs') {
    const sig = String.fromCharCode(head[0], head[1], head[2], head[3]);
    if (sig !== 'WBFS') return false;
    const hdShift = head[0x08];
    const discOff = 1 << hdShift;
    if (head.length < discOff + 0x20) return false;
    const magic = view.getUint32(discOff + 0x18, false);
    if (magic !== WII_MAGIC) return false;
    if (expectedGameId) {
      const id = String.fromCharCode(...head.subarray(discOff, discOff + 6)).replace(/\0/g, '').toUpperCase();
      if (id && id !== expectedGameId.toUpperCase()) return false;
    }
    return true;
  }

  const magic = view.getUint32(0x1c, false);
  if (magic !== GC_MAGIC) return false;
  if (expectedGameId) {
    const id = String.fromCharCode(...head.subarray(0, 6)).replace(/\0/g, '').toUpperCase();
    if (id && id !== expectedGameId.toUpperCase()) return false;
  }
  return true;
}

self.onmessage = async (event: MessageEvent<TransferWorkerInMessage>) => {
  const msg = event.data;

  if (msg.type === 'cancel') {
    if (msg.jobId === activeJobId) {
      abortToken.aborted = true;
    }
    return;
  }

  activeJobId = msg.jobId;
  abortToken.aborted = false;

  let destFolderHandle: FileSystemDirectoryHandle | null = null;
  let activeWritable: FileSystemWritableFileStream | null = null;
  let activeWbfsSink: SplitWbfsSink | null = null;
  const createdFiles: string[] = [];
  const speedTracker = createEmaSpeedTracker();

  const post = (payload: TransferWorkerOutMessage) => {
    self.postMessage(payload);
  };

  try {
    const sourceFiles = await resolveFiles(msg.sourceParts);
    const totalBytes = sourceFiles.reduce((acc, f) => acc + f.file.size, 0);
    const chunkSize = Math.max(4, msg.chunkSizeMiB) * 1024 * 1024;
    const splitLimit = getSplitLimitBytes(msg.splitPreset);

    destFolderHandle = msg.targetFolderName
      ? await msg.targetDirHandle.getDirectoryHandle(msg.targetFolderName, {create: true})
      : msg.targetDirHandle;

    let lastProgressAt = 0;
    const emitProgress = (args: {
      writtenBytes: number;
      outputBytes: number;
      total: number;
      partName: string;
      phaseLabel?: string;
      scrubbedBlocks?: number;
      totalBlocks?: number;
      force?: boolean;
    }) => {
      const now = performance.now();
      if (!args.force && now - lastProgressAt < 100) return;
      lastProgressAt = now;
      const speedBytesPerSec = speedTracker.sample(args.writtenBytes);
      const remaining = Math.max(0, args.total - args.writtenBytes);
      const etaSeconds = speedBytesPerSec > 0 ? remaining / speedBytesPerSec : null;

      post({
        type: 'progress',
        jobId: msg.jobId,
        writtenBytes: args.writtenBytes,
        outputBytes: args.outputBytes,
        totalBytes: args.total,
        currentPartName: args.partName,
        speedBytesPerSec,
        etaSeconds,
        phaseLabel: args.phaseLabel,
        scrubbedBlocks: args.scrubbedBlocks,
        totalBlocks: args.totalBlocks,
      });
    };

    // ------------------------------------------------------------------
    // MODE 1: Lossless Wii .ISO -> .WBFS (streaming + zero-block scrub)
    // ------------------------------------------------------------------
    if (msg.mode === 'convert-iso-to-wbfs') {
      const isoFile = sourceFiles[0].file;
      const layout = computeWbfsLayout(isoFile.size);
      const discHeaderFirst256 = new Uint8Array(await isoFile.slice(0, 0x100).arrayBuffer());
      const wlbaTable = new Uint16Array(layout.numDiscBlocks);

      // Parse unencrypted Wii partition table (0x40000) when update+padding scrubbing is enabled
      const stripUpdatesAndPadding = msg.wiiScrubMode !== 'zero-only';
      const partReport = stripUpdatesAndPadding
        ? await parseWiiPartitionTableFromFile(isoFile).catch(() => null)
        : null;
      const usePartitionScrub = Boolean(partReport?.found);

      const sink = new SplitWbfsSink(destFolderHandle, msg.gameId, splitLimit);
      activeWbfsSink = sink;

      // Reserve physical slot 0 (header + disc_table + wlba_table)
      await sink.write(new Uint8Array(layout.wbfsSectorSize));
      let nextSlot = 1;
      let scrubbedBlocks = 0;
      let readBytes = 0;

      // Double-buffered read-ahead of WBFS blocks
      const readBlock = (idx: number): Promise<Uint8Array> => {
        const start = idx * layout.wbfsSectorSize;
        const end = Math.min(isoFile.size, start + layout.wbfsSectorSize);
        return isoFile.slice(start, end).arrayBuffer().then((b) => new Uint8Array(b));
      };

      let prefetched: Promise<Uint8Array> | null = layout.numDiscBlocks > 0 ? readBlock(0) : null;

      for (let i = 0; i < layout.numDiscBlocks; i++) {
        if (abortToken.aborted) {
          throw Object.assign(new Error('Conversión cancelada.'), {name: 'AbortError'});
        }

        const blockStart = i * layout.wbfsSectorSize;
        const blockEnd = Math.min(isoFile.size, blockStart + layout.wbfsSectorSize);
        const rawBlock = await prefetched!;
        prefetched = i + 1 < layout.numDiscBlocks ? readBlock(i + 1) : null;
        readBytes += rawBlock.byteLength;

        const outsideKeptPartitions =
          usePartitionScrub &&
          partReport !== null &&
          !blockIntersectsKeptRanges(blockStart, blockEnd, partReport.keptRanges);

        if (outsideKeptPartitions || isAllZeroBlock(rawBlock)) {
          wlbaTable[i] = 0;
          scrubbedBlocks++;
        } else {
          const blockData =
            usePartitionScrub && partReport !== null
              ? patchWiiPartitionTableInBlock(rawBlock, blockStart, partReport, true)
              : rawBlock;

          if (blockData.byteLength < layout.wbfsSectorSize) {
            const padded = new Uint8Array(layout.wbfsSectorSize);
            padded.set(blockData, 0);
            await sink.write(padded);
          } else {
            await sink.write(blockData);
          }
          wlbaTable[i] = nextSlot++;
        }

        emitProgress({
          writtenBytes: readBytes,
          outputBytes: sink.bytesWritten,
          total: isoFile.size,
          partName: sink.currentFileName,
          phaseLabel: usePartitionScrub
            ? 'Convirtiendo ISO → WBFS (scrubbing de particiones)'
            : 'Convirtiendo ISO → WBFS',
          scrubbedBlocks,
          totalBlocks: layout.numDiscBlocks,
        });
      }

      await sink.closeDataStream();

      // Patch slot-0 header in place with final n_hd_sec & wlba_table
      const patch = buildWbfsHeaderPatch({
        layout,
        discHeaderFirst256,
        wlbaTable,
        usedSlots: nextSlot,
      });
      await sink.patchHeaderAtOffsetZero(patch);

      let verified = false;
      if (msg.verifyAfterWrite && sink.primaryHandle) {
        emitProgress({
          writtenBytes: isoFile.size,
          outputBytes: sink.bytesWritten,
          total: isoFile.size,
          partName: sink.currentFileName,
          phaseLabel: 'Verificando cabecera en SD...',
          scrubbedBlocks,
          totalBlocks: layout.numDiscBlocks,
          force: true,
        });
        verified = await verifyWrittenDiscHeader({
          fileHandle: sink.primaryHandle,
          expectedFormat: 'wbfs',
          expectedGameId: msg.gameId,
        });
        if (!verified) {
          throw new Error('La verificación posterior a la escritura detectó una cabecera WBFS inconsistente en la SD.');
        }
      }

      const finalFiles = [...sink.createdFiles];
      activeWbfsSink = null;
      post({
        type: 'done',
        jobId: msg.jobId,
        writtenBytes: readBytes,
        outputBytes: sink.bytesWritten,
        createdFiles: finalFiles,
        scrubbedBlocks,
        totalBlocks: layout.numDiscBlocks,
        verifiedAfterWrite: verified,
      });
      return;
    }

    // ------------------------------------------------------------------
    // MODE 2: Native streaming GCZ decompression -> GC game.iso OR Wii .wbfs
    // ------------------------------------------------------------------
    if (msg.mode === 'decompress-gcz') {
      const gczFile = sourceFiles[0].file;

      if (msg.consoleType === 'wii') {
        const sink = new SplitWbfsSink(destFolderHandle, msg.gameId, splitLimit);
        activeWbfsSink = sink;

        const wbfsState: {
          layout: ReturnType<typeof computeWbfsLayout> | null;
          wlbaTable: Uint16Array | null;
          discHeaderFirst256: Uint8Array | null;
          blockAccum: Uint8Array | null;
          accumPos: number;
          logicalBlockIdx: number;
          nextSlot: number;
          scrubbedBlocks: number;
        } = {
          layout: null,
          wlbaTable: null,
          discHeaderFirst256: null,
          blockAccum: null,
          accumPos: 0,
          logicalBlockIdx: 0,
          nextSlot: 1,
          scrubbedBlocks: 0,
        };

        const flushWbfsBlock = async (fullBlock: Uint8Array) => {
          if (!wbfsState.layout || !wbfsState.wlbaTable) return;
          if (wbfsState.logicalBlockIdx === 0 && !wbfsState.discHeaderFirst256) {
            wbfsState.discHeaderFirst256 = fullBlock.slice(0, 0x100);
          }
          if (isAllZeroBlock(fullBlock)) {
            wbfsState.wlbaTable[wbfsState.logicalBlockIdx++] = 0;
            wbfsState.scrubbedBlocks++;
          } else {
            await sink.write(fullBlock);
            wbfsState.wlbaTable[wbfsState.logicalBlockIdx++] = wbfsState.nextSlot++;
          }
        };

        const result = await streamDecodeGcz({
          file: gczFile,
          signal: abortToken,
          onHeader: async (hdr) => {
            const layout = computeWbfsLayout(hdr.uncompressedDataSize);
            wbfsState.layout = layout;
            wbfsState.wlbaTable = new Uint16Array(layout.numDiscBlocks);
            wbfsState.blockAccum = new Uint8Array(layout.wbfsSectorSize);
          },
          onBlock: async (idx, data, writtenSoFar, expectedTotal) => {
            const {layout, blockAccum} = wbfsState;
            if (!layout || !blockAccum) return;
            // Reserve slot 0 on first block
            if (idx === 0) {
              await sink.write(new Uint8Array(layout.wbfsSectorSize));
            }
            let srcPos = 0;
            while (srcPos < data.byteLength) {
              const space = layout.wbfsSectorSize - wbfsState.accumPos;
              const take = Math.min(space, data.byteLength - srcPos);
              blockAccum.set(data.subarray(srcPos, srcPos + take), wbfsState.accumPos);
              wbfsState.accumPos += take;
              srcPos += take;
              if (wbfsState.accumPos === layout.wbfsSectorSize) {
                await flushWbfsBlock(blockAccum);
                wbfsState.accumPos = 0;
              }
            }
            emitProgress({
              writtenBytes: writtenSoFar,
              outputBytes: sink.bytesWritten,
              total: expectedTotal,
              partName: sink.currentFileName,
              phaseLabel: 'Descomprimiendo GCZ → WBFS',
              scrubbedBlocks: wbfsState.scrubbedBlocks,
              totalBlocks: layout.numDiscBlocks,
            });
          },
        });

        // Flush remaining partial block if any
        if (wbfsState.layout && wbfsState.blockAccum && wbfsState.accumPos > 0) {
          wbfsState.blockAccum.fill(0, wbfsState.accumPos);
          await flushWbfsBlock(wbfsState.blockAccum);
        }

        await sink.closeDataStream();
        if (wbfsState.layout && wbfsState.wlbaTable && wbfsState.discHeaderFirst256) {
          const patch = buildWbfsHeaderPatch({
            layout: wbfsState.layout,
            discHeaderFirst256: wbfsState.discHeaderFirst256,
            wlbaTable: wbfsState.wlbaTable,
            usedSlots: wbfsState.nextSlot,
          });
          await sink.patchHeaderAtOffsetZero(patch);
        }

        let verified = false;
        if (msg.verifyAfterWrite && sink.primaryHandle) {
          verified = await verifyWrittenDiscHeader({
            fileHandle: sink.primaryHandle,
            expectedFormat: 'wbfs',
            expectedGameId: msg.gameId,
          });
          if (!verified) {
            throw new Error('La verificación posterior falló: la cabecera WBFS generada no es válida.');
          }
        }

        const finalFiles = [...sink.createdFiles];
        activeWbfsSink = null;
        post({
          type: 'done',
          jobId: msg.jobId,
          writtenBytes: result.bytesWritten,
          outputBytes: sink.bytesWritten,
          createdFiles: finalFiles,
          scrubbedBlocks: wbfsState.scrubbedBlocks,
          totalBlocks: wbfsState.layout?.numDiscBlocks,
          verifiedAfterWrite: verified,
        });
        return;
      }

      // GameCube GCZ -> game.iso / disc2.iso
      const fileHandle = await destFolderHandle.getFileHandle(msg.targetPrimaryFileName, {
        create: true,
      });
      createdFiles.push(msg.targetPrimaryFileName);
      activeWritable = await fileHandle.createWritable();

      const result = await streamDecodeGcz({
        file: gczFile,
        signal: abortToken,
        onBlock: async (_idx, data, writtenSoFar, expectedTotal) => {
          await activeWritable!.write(toArrayBuffer(data));
          emitProgress({
            writtenBytes: writtenSoFar,
            outputBytes: writtenSoFar,
            total: expectedTotal,
            partName: msg.targetPrimaryFileName,
            phaseLabel: 'Descomprimiendo GCZ → ISO',
          });
        },
      });

      await activeWritable.close();
      activeWritable = null;

      let verified = false;
      if (msg.verifyAfterWrite) {
        verified = await verifyWrittenDiscHeader({
          fileHandle,
          expectedFormat: 'gamecube',
          expectedGameId: msg.gameId,
        });
        if (!verified) {
          throw new Error('La verificación posterior falló: la cabecera GameCube ISO no es válida.');
        }
      }

      post({
        type: 'done',
        jobId: msg.jobId,
        writtenBytes: result.bytesWritten,
        outputBytes: result.bytesWritten,
        createdFiles,
        verifiedAfterWrite: verified,
      });
      return;
    }

    // ------------------------------------------------------------------
    // MODE 3: Double-buffered pipelined Copy / Split / Join
    // ------------------------------------------------------------------
    const shouldJoin =
      msg.mode === 'extract-to-local' && msg.joinOnExtract && msg.consoleType === 'wii';
    const shouldSplit = !shouldJoin && msg.mode === 'copy-to-sd' && msg.consoleType === 'wii';

    const targetPlan = shouldJoin
      ? [{index: 0, fileName: msg.targetPrimaryFileName, startOffset: 0, endOffset: totalBytes, size: totalBytes}]
      : shouldSplit
        ? calculateSplitParts(totalBytes, msg.gameId, msg.splitPreset)
        : msg.consoleType === 'gamecube'
          ? [{index: 0, fileName: msg.targetPrimaryFileName, startOffset: 0, endOffset: totalBytes, size: totalBytes}]
          : sourceFiles.map((f, idx) => ({
              index: idx,
              fileName: idx === 0 ? msg.targetPrimaryFileName : `${msg.gameId.toUpperCase()}.wbf${idx}`,
              startOffset: f.startGlobal,
              endOffset: f.endGlobal,
              size: f.file.size,
            }));

    let writtenBytes = 0;
    let firstHandle: FileSystemFileHandle | null = null;

    for (const part of targetPlan) {
      if (abortToken.aborted) {
        throw Object.assign(new Error('Transferencia cancelada.'), {name: 'AbortError'});
      }

      const fileHandle = await destFolderHandle.getFileHandle(part.fileName, {create: true});
      if (part.index === 0) firstHandle = fileHandle;
      createdFiles.push(part.fileName);
      activeWritable = await fileHandle.createWritable();

      // Double-buffered read-ahead: fetch chunk N+1 while writing chunk N
      let globalOffset = part.startOffset;
      const firstLen = Math.min(chunkSize, part.endOffset - globalOffset);
      let nextChunkPromise: Promise<Uint8Array> | null =
        firstLen > 0 ? readSourceSlice(sourceFiles, globalOffset, firstLen) : null;

      while (globalOffset < part.endOffset && nextChunkPromise) {
        if (abortToken.aborted) {
          throw Object.assign(new Error('Transferencia cancelada.'), {name: 'AbortError'});
        }

        const currentData = await nextChunkPromise;
        const consumed = currentData.byteLength;
        globalOffset += consumed;

        const nextLen = Math.min(chunkSize, part.endOffset - globalOffset);
        nextChunkPromise =
          nextLen > 0 ? readSourceSlice(sourceFiles, globalOffset, nextLen) : null;

        if (consumed === 0) break;
        await activeWritable.write(toArrayBuffer(currentData));
        writtenBytes += consumed;

        emitProgress({
          writtenBytes,
          outputBytes: writtenBytes,
          total: totalBytes,
          partName: part.fileName,
          phaseLabel: msg.mode === 'extract-to-local' ? 'Extrayendo' : 'Copiando (pipelined)',
        });
      }

      await activeWritable.close();
      activeWritable = null;
      emitProgress({
        writtenBytes,
        outputBytes: writtenBytes,
        total: totalBytes,
        partName: part.fileName,
        force: true,
      });
    }

    let verified = false;
    if (
      msg.verifyAfterWrite &&
      msg.mode === 'copy-to-sd' &&
      firstHandle &&
      (msg.consoleType === 'wii' || msg.consoleType === 'gamecube')
    ) {
      emitProgress({
        writtenBytes,
        outputBytes: writtenBytes,
        total: totalBytes,
        partName: targetPlan[0]?.fileName ?? '',
        phaseLabel: 'Verificando cabecera en SD...',
        force: true,
      });
      verified = await verifyWrittenDiscHeader({
        fileHandle: firstHandle,
        expectedFormat: msg.consoleType === 'gamecube' ? 'gamecube' : 'wbfs',
        expectedGameId: msg.gameId,
      });
      if (!verified) {
        throw new Error('La verificación posterior detectó una cabecera inconsistente en la unidad destino.');
      }
    }

    post({
      type: 'done',
      jobId: msg.jobId,
      writtenBytes,
      outputBytes: writtenBytes,
      createdFiles,
      verifiedAfterWrite: verified,
    });
  } catch (err) {
    if (activeWritable) {
      await activeWritable.abort().catch(() => {});
      activeWritable = null;
    }

    const toClean = activeWbfsSink
      ? [...activeWbfsSink.createdFiles]
      : [...createdFiles];

    if (activeWbfsSink) {
      await activeWbfsSink.abort();
      activeWbfsSink = null;
    }

    const cleanedFiles: string[] = [];
    if (destFolderHandle) {
      for (const name of toClean) {
        try {
          await destFolderHandle.removeEntry(name);
          cleanedFiles.push(name);
        } catch {
          // Ignore cleanup errors
        }
      }
    }

    const errorObj = err as {name?: string; message?: string};
    if (errorObj?.name === 'AbortError' || abortToken.aborted) {
      post({
        type: 'cancelled',
        jobId: msg.jobId,
        cleanedFiles,
      });
    } else {
      post({
        type: 'error',
        jobId: msg.jobId,
        errorName: errorObj?.name ?? 'Error',
        errorMessage: errorObj?.message ?? 'Fallo desconocido durante la operación en streaming.',
        cleanedFiles,
      });
    }
  } finally {
    if (activeJobId === msg.jobId) {
      activeJobId = null;
      abortToken.aborted = false;
    }
  }
};
