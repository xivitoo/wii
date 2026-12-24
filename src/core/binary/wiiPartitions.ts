import type {ByteRange, WiiPartitionInfo, WiiPartitionTableReport} from '../../types/domain.ts';

export const WII_PARTITION_TABLE_OFFSET = 0x40000;
export const WII_PARTITION_TABLE_SIZE = 0x20; // 4 groups * 8 bytes
export const WII_REGION_OFFSET = 0x4e000;
export const WII_MAGIC_WORD_2_OFFSET = 0x50000;

export const WII_PART_TYPE_DATA = 0;
export const WII_PART_TYPE_UPDATE = 1;
export const WII_PART_TYPE_CHANNEL = 2;

function getPartitionTypeLabel(type: number): WiiPartitionInfo['typeLabel'] {
  if (type === WII_PART_TYPE_DATA) return 'DATA';
  if (type === WII_PART_TYPE_UPDATE) return 'UPDATE';
  if (type === WII_PART_TYPE_CHANNEL) return 'CHANNEL';
  return 'OTHER';
}

/**
 * Merges overlapping or adjacent [start, end) byte intervals.
 */
export function mergeByteRanges(ranges: ByteRange[]): ByteRange[] {
  if (ranges.length === 0) return [];
  const sorted = ranges
    .filter((r) => r.end > r.start)
    .sort((a, b) => a.start - b.start);
  if (sorted.length === 0) return [];

  const merged: ByteRange[] = [{start: sorted[0].start, end: sorted[0].end}];
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    const last = merged[merged.length - 1];
    if (cur.start <= last.end) {
      if (cur.end > last.end) last.end = cur.end;
    } else {
      merged.push({start: cur.start, end: cur.end});
    }
  }
  return merged;
}

/**
 * Returns true if a WBFS block [blockStart, blockEnd) intersects any kept byte range.
 */
export function blockIntersectsKeptRanges(
  blockStart: number,
  blockEnd: number,
  keptRanges: ByteRange[],
): boolean {
  for (let i = 0; i < keptRanges.length; i++) {
    const r = keptRanges[i];
    if (r.start >= blockEnd) break;
    if (r.end > blockStart) return true;
  }
  return false;
}

export type SliceReader = (offset: number, length: number) => Promise<Uint8Array>;

/**
 * Parses the unencrypted Wii partition table at 0x40000 and individual partition headers
 * (0x2B8 data_offset << 2, 0x2BC data_size << 2) without decrypting or bundling any keys.
 */
export async function parseWiiPartitionTable(
  totalDiscSize: number,
  readSlice: SliceReader,
): Promise<WiiPartitionTableReport> {
  const empty: WiiPartitionTableReport = {
    found: false,
    partitions: [],
    keptRanges: [{start: 0, end: totalDiscSize}],
    hasUpdatePartition: false,
    updateBytes: 0,
    dataBytes: 0,
    estimatedSavedBytes: 0,
    estimatedKeptBytes: totalDiscSize,
  };

  if (totalDiscSize < WII_PARTITION_TABLE_OFFSET + WII_PARTITION_TABLE_SIZE) {
    return empty;
  }

  const topBytes = await readSlice(WII_PARTITION_TABLE_OFFSET, WII_PARTITION_TABLE_SIZE);
  if (topBytes.length < WII_PARTITION_TABLE_SIZE) {
    return empty;
  }

  const topView = new DataView(topBytes.buffer, topBytes.byteOffset, topBytes.byteLength);
  const partitions: WiiPartitionInfo[] = [];
  const metaRanges: ByteRange[] = [
    {start: 0, end: Math.min(totalDiscSize, 0x100)},
    {start: WII_PARTITION_TABLE_OFFSET, end: Math.min(totalDiscSize, WII_PARTITION_TABLE_OFFSET + 0x200)},
    {start: WII_REGION_OFFSET, end: Math.min(totalDiscSize, WII_REGION_OFFSET + 0x20)},
    {start: WII_MAGIC_WORD_2_OFFSET, end: Math.min(totalDiscSize, WII_MAGIC_WORD_2_OFFSET + 0x20)},
  ];

  for (let groupIdx = 0; groupIdx < 4; groupIdx++) {
    const count = topView.getUint32(groupIdx * 8, false);
    const tableOffRaw = topView.getUint32(groupIdx * 8 + 4, false);
    const tableOff = tableOffRaw * 4;

    if (count === 0 || count > 128) continue;
    if (tableOff <= 0 || tableOff + count * 8 > totalDiscSize) continue;

    metaRanges.push({start: tableOff, end: tableOff + count * 8});

    const entriesBuf = await readSlice(tableOff, count * 8);
    if (entriesBuf.length < count * 8) continue;
    const entriesView = new DataView(
      entriesBuf.buffer,
      entriesBuf.byteOffset,
      entriesBuf.byteLength,
    );

    for (let i = 0; i < count; i++) {
      const partOffRaw = entriesView.getUint32(i * 8, false);
      const partType = entriesView.getUint32(i * 8 + 4, false);
      const partOff = partOffRaw * 4;

      if (partOff < 0x50000 || partOff + 0x2c0 > totalDiscSize) continue;

      const hdrBuf = await readSlice(partOff + 0x2b4, 12);
      if (hdrBuf.length < 12) continue;
      const hdrView = new DataView(hdrBuf.buffer, hdrBuf.byteOffset, hdrBuf.byteLength);

      const dataOffsetRaw = hdrView.getUint32(4, false);
      const dataSizeRaw = hdrView.getUint32(8, false);
      const dataOffset = dataOffsetRaw * 4;
      const dataSize = dataSizeRaw * 4;
      const endOffset = Math.min(totalDiscSize, partOff + dataOffset + dataSize);

      if (dataOffset === 0 || dataSize === 0 || endOffset <= partOff) continue;

      partitions.push({
        groupIndex: groupIdx,
        offset: partOff,
        type: partType,
        typeLabel: getPartitionTypeLabel(partType),
        dataOffset,
        dataSize,
        endOffset,
      });
    }
  }

  if (partitions.length === 0) {
    return empty;
  }

  const keptRawRanges: ByteRange[] = [...metaRanges];
  let hasUpdatePartition = false;
  let updateBytes = 0;
  let dataBytes = 0;

  for (const part of partitions) {
    const partSpan = part.endOffset - part.offset;
    if (part.type === WII_PART_TYPE_UPDATE) {
      hasUpdatePartition = true;
      updateBytes += partSpan;
    } else {
      dataBytes += partSpan;
      keptRawRanges.push({start: part.offset, end: part.endOffset});
    }
  }

  const keptRanges = mergeByteRanges(keptRawRanges);
  const estimatedKeptBytes = keptRanges.reduce((sum, r) => sum + (r.end - r.start), 0);
  const estimatedSavedBytes = Math.max(0, totalDiscSize - estimatedKeptBytes);

  return {
    found: true,
    partitions,
    keptRanges,
    hasUpdatePartition,
    updateBytes,
    dataBytes,
    estimatedSavedBytes,
    estimatedKeptBytes,
  };
}

/**
 * Convenience wrapper for File objects using File.slice() (never loads entire ISO).
 */
export async function parseWiiPartitionTableFromFile(file: File): Promise<WiiPartitionTableReport> {
  return parseWiiPartitionTable(file.size, async (offset, length) => {
    const end = Math.min(file.size, offset + length);
    if (offset >= end) return new Uint8Array(0);
    return new Uint8Array(await file.slice(offset, end).arrayBuffer());
  });
}

/**
 * Zeroes out UPDATE partition entries inside the unencrypted Wii partition table (0x40000)
 * when writing a scrubbed WBFS, so Wii loaders never dereference stripped update partitions.
 * Returns a cloned block if modified; otherwise returns the original block unchanged.
 */
export function patchWiiPartitionTableInBlock(
  blockBytes: Uint8Array,
  blockStart: number,
  report: WiiPartitionTableReport,
  stripUpdates: boolean,
): Uint8Array {
  if (!stripUpdates || !report.found || !report.hasUpdatePartition) {
    return blockBytes;
  }
  const blockEnd = blockStart + blockBytes.byteLength;
  if (
    WII_PARTITION_TABLE_OFFSET + WII_PARTITION_TABLE_SIZE <= blockStart ||
    WII_PARTITION_TABLE_OFFSET >= blockEnd
  ) {
    return blockBytes;
  }

  const out = blockBytes.slice();
  const relTop = WII_PARTITION_TABLE_OFFSET - blockStart;
  if (relTop >= 0 && relTop + WII_PARTITION_TABLE_SIZE <= out.byteLength) {
    const topView = new DataView(out.buffer, out.byteOffset + relTop, WII_PARTITION_TABLE_SIZE);
    for (let g = 0; g < 4; g++) {
      const count = topView.getUint32(g * 8, false);
      const tableOff = topView.getUint32(g * 8 + 4, false) * 4;
      if (count === 0 || count > 128) continue;

      const groupParts = report.partitions.filter((p) => p.groupIndex === g);
      if (groupParts.length === 0) continue;

      const keptParts = groupParts.filter((p) => p.type !== WII_PART_TYPE_UPDATE);
      if (keptParts.length === groupParts.length) continue;

      // Update group count & rewrite sub-table entries in place if inside this block
      topView.setUint32(g * 8, keptParts.length, false);
      if (keptParts.length === 0) {
        topView.setUint32(g * 8 + 4, 0, false);
      }

      const relSub = tableOff - blockStart;
      if (relSub >= 0 && relSub + count * 8 <= out.byteLength) {
        out.fill(0, relSub, relSub + count * 8);
        const subView = new DataView(out.buffer, out.byteOffset + relSub, count * 8);
        keptParts.forEach((p, idx) => {
          subView.setUint32(idx * 8, Math.floor(p.offset / 4), false);
          subView.setUint32(idx * 8 + 4, p.type, false);
        });
      }
    }
  }
  return out;
}
