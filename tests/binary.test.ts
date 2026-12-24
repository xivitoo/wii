import {describe, expect, it} from 'vitest';
import {deflateSync} from 'node:zlib';
import {
  GC_MAGIC,
  GCZ_MAGIC_LE,
  SPLIT_LIMIT_2G,
  SPLIT_LIMIT_4G_MINUS_32K,
  WII_MAGIC,
  getRegionFromGameId,
} from '../src/core/binary/constants.ts';
import {
  computeGameStatuses,
  groupWbfsParts,
  parseDiscHeaderBuffer,
} from '../src/core/binary/parser.ts';
import {
  computeWbfsLayout,
  convertIsoBufferToWbfs,
  reconstructDiscFromWbfsBuffer,
} from '../src/core/binary/wbfsWriter.ts';
import {
  inflateDeflateBlock,
  parseGczBlockPointers,
  parseGczHeader,
} from '../src/core/binary/gczDecoder.ts';
import {
  calculateSplitParts,
  sanitizeFat32Name,
  sanitizeGameFolderName,
} from '../src/core/fs/fat32.ts';
import {
  blockIntersectsKeptRanges,
  parseWiiPartitionTable,
  patchWiiPartitionTableInBlock,
} from '../src/core/binary/wiiPartitions.ts';
import {
  matchRedumpEntries,
  parseRedumpDat,
} from '../src/core/verification/redumpDat.ts';
import {
  buildStandardSdPaths,
  exportLibraryToCsv,
  exportLibraryToJson,
  parseGameTdbTitlesTxt,
  parseGameTdbXmlOrTxt,
  resolveGameTitle,
} from '../src/core/naming/paths.ts';

function writeAscii(buf: Uint8Array, offset: number, text: string) {
  for (let i = 0; i < text.length; i++) {
    buf[offset + i] = text.charCodeAt(i);
  }
}

function makeWiiIsoHeader(gameId: string, title: string, discNumber = 0): ArrayBuffer {
  const buf = new Uint8Array(1024);
  const view = new DataView(buf.buffer);
  writeAscii(buf, 0x00, gameId);
  buf[0x06] = discNumber;
  view.setUint32(0x18, WII_MAGIC, false);
  writeAscii(buf, 0x20, title);
  return buf.buffer;
}

function makeGcIsoHeader(gameId: string, title: string, discNumber = 0): ArrayBuffer {
  const buf = new Uint8Array(1024);
  const view = new DataView(buf.buffer);
  writeAscii(buf, 0x00, gameId);
  buf[0x06] = discNumber;
  view.setUint32(0x1c, GC_MAGIC, false);
  writeAscii(buf, 0x20, title);
  return buf.buffer;
}

function makeWbfsHeader(
  gameId: string,
  title: string,
  opts?: {hdShift?: number; wbfsShift?: number; discCount?: number},
): ArrayBuffer {
  const hdShift = opts?.hdShift ?? 9;
  const hdSize = 1 << hdShift;
  const buf = new Uint8Array(hdSize + 512);
  const view = new DataView(buf.buffer);
  writeAscii(buf, 0x00, 'WBFS');
  view.setUint32(0x04, 123456, false);
  buf[0x08] = hdShift;
  buf[0x09] = opts?.wbfsShift ?? 21;
  const discCount = opts?.discCount ?? 1;
  for (let i = 0; i < discCount; i++) {
    buf[0x0c + i] = 1;
  }
  writeAscii(buf, hdSize + 0x00, gameId);
  buf[hdSize + 0x06] = 0;
  view.setUint32(hdSize + 0x18, WII_MAGIC, false);
  writeAscii(buf, hdSize + 0x20, title);
  return buf.buffer;
}

describe('parseDiscHeaderBuffer', () => {
  it('detects Wii ISO magic word, Game ID, disc number, region, and internal title', () => {
    const info = parseDiscHeaderBuffer(makeWiiIsoHeader('RMCP01', 'Mario Kart Wii', 0), 'Mario Kart [RMCP01].iso');
    expect(info.valid).toBe(true);
    expect(info.format).toBe('wii-iso');
    expect(info.consoleType).toBe('wii');
    expect(info.gameId).toBe('RMCP01');
    expect(info.discNumber).toBe(0);
    expect(info.internalTitle).toBe('Mario Kart Wii');
    expect(info.magicOffsetHex).toBe('0x18');
    expect(info.magicActualHex).toBe('0x5D1C9EA3');
    expect(info.region.code).toBe('P');
    expect(info.hasIdMismatch).toBe(false);
  });

  it('detects GameCube ISO/GCM magic word at 0x1C and disc 2 flag', () => {
    const info = parseDiscHeaderBuffer(
      makeGcIsoHeader('GALE01', 'Super Smash Bros. Melee', 1),
      'melee.gcm',
    );
    expect(info.valid).toBe(true);
    expect(info.format).toBe('gc-iso');
    expect(info.consoleType).toBe('gamecube');
    expect(info.gameId).toBe('GALE01');
    expect(info.discNumber).toBe(1);
    expect(info.magicOffsetHex).toBe('0x1C');
    expect(info.magicActualHex).toBe('0xC2339F3D');
    expect(info.region.label).toContain('USA');
  });

  it('parses standalone WBFS header and embedded disc header at 1 << hd_sec_sz_s', () => {
    const info = parseDiscHeaderBuffer(makeWbfsHeader('SMNP01', 'New Super Mario Bros. Wii'), 'SMNP01.wbfs');
    expect(info.valid).toBe(true);
    expect(info.format).toBe('wbfs');
    expect(info.consoleType).toBe('wii');
    expect(info.gameId).toBe('SMNP01');
    expect(info.internalTitle).toBe('New Super Mario Bros. Wii');
    expect(info.wbfsDetails?.hdSectorSize).toBe(512);
    expect(info.wbfsDetails?.wbfsSectorSize).toBe(2 * 1024 * 1024);
    expect(info.wbfsDetails?.isMultiGame).toBe(false);
    expect(info.wbfsDetails?.discHeaderOffset).toBe(0x200);
  });

  it('flags multi-game WBFS files when more than one slot is active', () => {
    const info = parseDiscHeaderBuffer(
      makeWbfsHeader('RSPP01', 'Wii Sports', {discCount: 2}),
      'multi.wbfs',
    );
    expect(info.wbfsDetails?.isMultiGame).toBe(true);
    expect(info.wbfsDetails?.discCount).toBe(2);
    expect(info.validationErrors.some((e) => e.includes('multijuego'))).toBe(true);
  });

  it('detects Game ID mismatch between filename and internal header', () => {
    const info = parseDiscHeaderBuffer(makeWbfsHeader('RMCP01', 'Mario Kart Wii'), 'SMNE01.wbfs');
    expect(info.hasIdMismatch).toBe(true);
    expect(info.filenameGameId).toBe('SMNE01');
    expect(info.gameId).toBe('RMCP01');
  });

  it('detects Dolphin RVZ and WIA headers', () => {
    const rvz = new Uint8Array(256);
    const view = new DataView(rvz.buffer);
    writeAscii(rvz, 0, 'RVZ');
    rvz[3] = 0x01;
    rvz[4] = 1;
    view.setUint32(0x48, 2, false); // Wii
    writeAscii(rvz, 0x58, 'SB4P01');
    view.setUint32(0x58 + 0x18, WII_MAGIC, false);
    writeAscii(rvz, 0x58 + 0x20, 'Super Mario Galaxy 2');

    const info = parseDiscHeaderBuffer(rvz.buffer, 'galaxy2.rvz');
    expect(info.valid).toBe(true);
    expect(info.format).toBe('rvz');
    expect(info.consoleType).toBe('wii');
    expect(info.gameId).toBe('SB4P01');

    const wia = new Uint8Array(256);
    writeAscii(wia, 0, 'WIA');
    wia[3] = 0x01;
    const wiaInfo = parseDiscHeaderBuffer(wia.buffer, 'game.wia');
    expect(wiaInfo.valid).toBe(true);
    expect(wiaInfo.format).toBe('wia');
  });

  it('detects Dolphin GCZ magic word in little-endian', () => {
    const gcz = new Uint8Array(64);
    const view = new DataView(gcz.buffer);
    view.setUint32(0x00, GCZ_MAGIC_LE, true);
    view.setUint32(0x04, 0, true); // GameCube
    view.setUint32(0x18, 16384, true);
    view.setUint32(0x1c, 100, true);
    const info = parseDiscHeaderBuffer(gcz.buffer, 'Luigi [GLME01].gcz');
    expect(info.valid).toBe(true);
    expect(info.format).toBe('gcz');
    expect(info.consoleType).toBe('gamecube');
    expect(info.gameId).toBe('GLME01');
    expect(info.compressedDetails?.blockSize).toBe(16384);
  });

  it('rejects truncated or unrecognized buffers safely', () => {
    expect(parseDiscHeaderBuffer(new ArrayBuffer(8), 'tiny.iso').valid).toBe(false);
    expect(parseDiscHeaderBuffer(new ArrayBuffer(512), 'random.bin').valid).toBe(false);
  });

  it('maps GameTDB region letters accurately', () => {
    expect(getRegionFromGameId('RMCE01').code).toBe('E');
    expect(getRegionFromGameId('RMCP01').code).toBe('P');
    expect(getRegionFromGameId('RMCJ01').code).toBe('J');
    expect(getRegionFromGameId('RMCK01').code).toBe('K');
    expect(getRegionFromGameId('RMCS01').code).toBe('S');
  });
});

describe('WBFS split grouping & status calculation', () => {
  it('groups .wbfs, .wbf1, and .wbf2 and detects missing intermediate parts', () => {
    const grouped = groupWbfsParts([
      {name: 'RSBP01.wbfs', size: SPLIT_LIMIT_4G_MINUS_32K, directoryKey: 'd1'},
      {name: 'RSBP01.wbf2', size: 1024, directoryKey: 'd1'},
    ]);
    expect(grouped).toHaveLength(1);
    expect(grouped[0].parts).toHaveLength(2);
    expect(grouped[0].missingPartIndices).toEqual([1]);
    expect(grouped[0].totalSize).toBe(SPLIT_LIMIT_4G_MINUS_32K + 1024);
  });

  it('marks oversized single WBFS as needs-split and compressed files as needs-conversion', () => {
    const wbfsParsed = parseDiscHeaderBuffer(makeWbfsHeader('RSBP01', 'Brawl'), 'RSBP01.wbfs');
    const splitStatus = computeGameStatuses({
      parsed: wbfsParsed,
      totalSize: SPLIT_LIMIT_4G_MINUS_32K + 4096,
      parts: [{name: 'RSBP01.wbfs', size: SPLIT_LIMIT_4G_MINUS_32K + 4096, partIndex: 0}],
      missingPartIndices: [],
      splitPreset: 'fat32-4g',
    });
    expect(splitStatus.primaryStatus).toBe('needs-split');

    const isoParsed = parseDiscHeaderBuffer(makeWiiIsoHeader('RMCP01', 'MKW'), 'mkw.iso');
    const convStatus = computeGameStatuses({
      parsed: isoParsed,
      totalSize: 4_700_000_000,
      parts: [{name: 'mkw.iso', size: 4_700_000_000, partIndex: 0}],
      missingPartIndices: [],
      splitPreset: 'fat32-4g',
    });
    expect(convStatus.primaryStatus).toBe('ready-convert');

    const rvz = new Uint8Array(128);
    writeAscii(rvz, 0, 'RVZ');
    rvz[3] = 0x01;
    const rvzParsed = parseDiscHeaderBuffer(rvz.buffer, 'game.rvz');
    const rvzStatus = computeGameStatuses({
      parsed: rvzParsed,
      totalSize: 1_500_000_000,
      parts: [{name: 'game.rvz', size: 1_500_000_000, partIndex: 0}],
      missingPartIndices: [],
      splitPreset: 'fat32-4g',
    });
    expect(rvzStatus.primaryStatus).toBe('needs-conversion');
  });
});

describe('FAT32 sanitization, splitting & path generation', () => {
  it('removes illegal FAT32 characters, trailing dots/spaces, and handles reserved names', () => {
    expect(sanitizeFat32Name('Zelda: Skyward / Sword? *2* <PAL> | .. ')).toBe(
      'Zelda Skyward Sword 2 PAL',
    );
    expect(sanitizeFat32Name('CON')).toBe('_CON');
    expect(sanitizeFat32Name('   ...   ')).toBe('Juego Sin Titulo');
  });

  it('always preserves [GAMEID] when truncating long folder names', () => {
    const longTitle = 'A'.repeat(120);
    const folder = sanitizeGameFolderName(longTitle, 'RMCP01', 40);
    expect(folder.length).toBeLessThanOrEqual(40);
    expect(folder.endsWith(' [RMCP01]')).toBe(true);
  });

  it('calculates exact FAT32 4 GiB - 32 KiB and 2 GiB split plans', () => {
    const total = SPLIT_LIMIT_4G_MINUS_32K + 1000;
    const plan4g = calculateSplitParts(total, 'RSBP01', 'fat32-4g');
    expect(plan4g).toHaveLength(2);
    expect(plan4g[0].fileName).toBe('RSBP01.wbfs');
    expect(plan4g[0].size).toBe(SPLIT_LIMIT_4G_MINUS_32K);
    expect(plan4g[1].fileName).toBe('RSBP01.wbf1');
    expect(plan4g[1].size).toBe(1000);

    const plan2g = calculateSplitParts(SPLIT_LIMIT_2G * 2 + 50, 'RSBP01', 'fat32-2g');
    expect(plan2g.map((p) => p.fileName)).toEqual(['RSBP01.wbfs', 'RSBP01.wbf1', 'RSBP01.wbf2']);
  });

  it('builds standard loader paths for Wii and GameCube multi-disc', () => {
    const wiiPaths = buildStandardSdPaths({
      consoleType: 'wii',
      gameId: 'RMCP01',
      title: 'Mario Kart: Wii',
      discNumber: 0,
      totalSize: 2_800_000_000,
      splitPreset: 'fat32-4g',
    });
    expect(wiiPaths.primaryFullPath).toBe('wbfs/Mario Kart Wii [RMCP01]/RMCP01.wbfs');

    const gcDisc1 = buildStandardSdPaths({
      consoleType: 'gamecube',
      gameId: 'GALE01',
      title: 'Super Smash Bros. Melee',
      discNumber: 0,
      totalSize: 1_459_978_240,
      splitPreset: 'fat32-4g',
    });
    expect(gcDisc1.primaryFullPath).toBe('games/Super Smash Bros. Melee [GALE01]/game.iso');

    const gcDisc2 = buildStandardSdPaths({
      consoleType: 'gamecube',
      gameId: 'G4SE01',
      title: 'Tales of Symphonia',
      discNumber: 1,
      totalSize: 1_459_978_240,
      splitPreset: 'fat32-4g',
    });
    expect(gcDisc2.primaryFullPath).toBe('games/Tales of Symphonia [G4SE01]/disc2.iso');
  });

  it('parses GameTDB titles.txt and respects priority resolution', () => {
    const map = parseGameTdbTitlesTxt('# comment\nTITLES = EN\nRMCP01 = Mario Kart Wii (Oficial)\nGALE01 = Melee\n');
    expect(map.get('RMCP01')).toBe('Mario Kart Wii (Oficial)');
    expect(map.has('TITLES')).toBe(false);

    const parsed = parseDiscHeaderBuffer(makeWbfsHeader('RMCP01', 'Internal MKW'), 'file_mkw.wbfs');
    expect(
      resolveGameTitle({parsed, sourceFileName: 'file_mkw.wbfs', gameTdbMap: map, priority: 'gametdb-first'}),
    ).toBe('Mario Kart Wii (Oficial)');
    expect(
      resolveGameTitle({parsed, sourceFileName: 'file_mkw.wbfs', gameTdbMap: map, priority: 'internal-first'}),
    ).toBe('Internal MKW');
    expect(
      resolveGameTitle({parsed, sourceFileName: 'file_mkw.wbfs', gameTdbMap: map, priority: 'filename-first'}),
    ).toBe('file_mkw');
  });

  it('exports inventory cleanly to JSON and CSV with escaping', () => {
    const parsed = parseDiscHeaderBuffer(makeWbfsHeader('RMCP01', 'Mario, "Kart" Wii'), 'RMCP01.wbfs');
    const mockEntries = [
      {
        id: '1',
        displayName: 'Mario, "Kart" Wii',
        parsed,
        consoleType: 'wii' as const,
        layout: 'modern' as const,
        folderName: 'Mario Kart Wii [RMCP01]',
        folderPath: 'wbfs/Mario Kart Wii [RMCP01]',
        rootBucket: 'wbfs' as const,
        parts: [{name: 'RMCP01.wbfs', size: 1234, partIndex: 0}],
        missingPartIndices: [],
        totalSize: 1234,
        statuses: ['ready' as const],
        primaryStatus: 'ready' as const,
        expectedPath: 'wbfs/Mario Kart Wii [RMCP01]/RMCP01.wbfs',
        isStandardPath: true,
        isDuplicate: false,
      },
    ];
    const csv = exportLibraryToCsv(mockEntries);
    expect(csv).toContain('"Mario, ""Kart"" Wii"');
    const json = JSON.parse(exportLibraryToJson(mockEntries));
    expect(json[0].gameId).toBe('RMCP01');
  });
});

describe('Lossless Wii ISO -> WBFS writer', () => {
  it('converts a synthetic Wii ISO to WBFS, scrubs empty blocks, and reconstructs bit-for-bit identically', () => {
    const blockSize = 1 << 21; // 2 MiB
    // 4 blocks total: block 0 = header + data, block 1 = all zero (scrubbed!), block 2 = all zero (scrubbed!), block 3 = data
    const iso = new Uint8Array(blockSize * 4);
    const view = new DataView(iso.buffer);
    writeAscii(iso, 0x00, 'RMCP01');
    iso[0x06] = 0;
    view.setUint32(0x18, WII_MAGIC, false);
    writeAscii(iso, 0x20, 'Mario Kart Wii');
    // Put deterministic payload in block 0 and block 3
    iso[0x1000] = 0xab;
    iso[0x1001] = 0xcd;
    for (let i = 0; i < 1024; i++) {
      iso[blockSize * 3 + i] = (i * 37) & 0xff;
    }

    const wbfs = convertIsoBufferToWbfs(iso.buffer);
    // Expected: slot 0 (header) + slot 1 (block 0) + slot 2 (block 3) = 3 * 2 MiB (25% smaller!)
    expect(wbfs.byteLength).toBe(blockSize * 3);

    const wbfsArrayBuffer = new ArrayBuffer(wbfs.byteLength);
    new Uint8Array(wbfsArrayBuffer).set(wbfs);

    const parsedWbfs = parseDiscHeaderBuffer(wbfsArrayBuffer.slice(0, 16384), 'RMCP01.wbfs');
    expect(parsedWbfs.valid).toBe(true);
    expect(parsedWbfs.format).toBe('wbfs');
    expect(parsedWbfs.gameId).toBe('RMCP01');
    expect(parsedWbfs.internalTitle).toBe('Mario Kart Wii');
    expect(parsedWbfs.wbfsDetails?.discCount).toBe(1);

    const reconstructed = reconstructDiscFromWbfsBuffer(wbfsArrayBuffer, iso.byteLength);
    expect(reconstructed.byteLength).toBe(iso.byteLength);
    expect(Buffer.compare(Buffer.from(reconstructed), Buffer.from(iso))).toBe(0);
  });

  it('automatically uses 4 MiB WBFS blocks (shift 22) for dual-layer Wii discs', () => {
    const layoutSingle = computeWbfsLayout(4_699_979_776);
    expect(layoutSingle.wbfsSectorSizeShift).toBe(21);
    const layoutDual = computeWbfsLayout(8_511_160_320);
    expect(layoutDual.wbfsSectorSizeShift).toBe(22);
    expect(layoutDual.wbfsSectorSize).toBe(4 * 1024 * 1024);
  });
});

describe('Native Dolphin GCZ decoder', () => {
  it('parses GCZ header/pointers and decompresses mixed deflate & uncompressed blocks losslessly', async () => {
    const blockSize = 16384;
    const block0 = new Uint8Array(blockSize);
    writeAscii(block0, 0x00, 'GALE01');
    new DataView(block0.buffer).setUint32(0x1c, GC_MAGIC, false);
    writeAscii(block0, 0x20, 'Super Smash Bros. Melee');

    const block1 = new Uint8Array(blockSize);
    for (let i = 0; i < blockSize; i++) block1[i] = (i * 13) & 0xff;

    const comp0 = new Uint8Array(deflateSync(block0));
    const offsetsBuf = new ArrayBuffer(16);
    const offView = new DataView(offsetsBuf);
    // Block 0: compressed at offset 0
    offView.setUint32(0, 0, true);
    offView.setUint32(4, 0, true);
    // Block 1: uncompressed (bit 63 set) at offset comp0.length
    offView.setUint32(8, comp0.length, true);
    offView.setUint32(12, 0x80000000, true);

    const headerBuf = new ArrayBuffer(0x20);
    const hView = new DataView(headerBuf);
    hView.setUint32(0x00, GCZ_MAGIC_LE, true);
    hView.setUint32(0x04, 0, true); // GameCube
    hView.setUint32(0x08, comp0.length + block1.length, true);
    hView.setUint32(0x10, blockSize * 2, true);
    hView.setUint32(0x18, blockSize, true);
    hView.setUint32(0x1c, 2, true);

    const hdr = parseGczHeader(headerBuf);
    expect(hdr.subType).toBe('gamecube');
    expect(hdr.numBlocks).toBe(2);

    const ptrs = parseGczBlockPointers(offsetsBuf, hdr.numBlocks, hdr.compressedDataSize);
    expect(ptrs[0].isUncompressed).toBe(false);
    expect(ptrs[0].compressedSize).toBe(comp0.length);
    expect(ptrs[1].isUncompressed).toBe(true);
    expect(ptrs[1].compressedSize).toBe(block1.length);

    const inflated0 = await inflateDeflateBlock(comp0);
    expect(Buffer.compare(Buffer.from(inflated0), Buffer.from(block0))).toBe(0);
  });
});

describe('Wii partition table scrubbing (0x40000)', () => {
  it('detects UPDATE and DATA partitions, skips update + padding ranges, and rewrites 0x40000 cleanly', async () => {
    // Build a synthetic 8 MiB Wii disc layout:
    // 0x40000: group 0 has 2 partitions listed at 0x40020
    //   - UPDATE (type 1) at 0x60000 (dataOff 0x20000, dataSize 0x100000 => end 0x180000)
    //   - DATA   (type 0) at 0x400000 (dataOff 0x20000, dataSize 0x100000 => end 0x520000)
    const totalSize = 8 * 1024 * 1024;
    const disc = new Uint8Array(totalSize);
    const view = new DataView(disc.buffer);

    view.setUint32(0x40000, 2, false); // count = 2
    view.setUint32(0x40004, 0x40020 / 4, false); // sub-table offset >> 2

    // Entry 0: UPDATE
    view.setUint32(0x40020, 0x60000 / 4, false);
    view.setUint32(0x40024, 1, false);
    view.setUint32(0x60000 + 0x2b8, 0x20000 / 4, false);
    view.setUint32(0x60000 + 0x2bc, 0x100000 / 4, false);

    // Entry 1: DATA
    view.setUint32(0x40028, 0x400000 / 4, false);
    view.setUint32(0x4002c, 0, false);
    view.setUint32(0x400000 + 0x2b8, 0x20000 / 4, false);
    view.setUint32(0x400000 + 0x2bc, 0x100000 / 4, false);

    const report = await parseWiiPartitionTable(totalSize, async (off, len) => {
      return disc.subarray(off, Math.min(totalSize, off + len));
    });

    expect(report.found).toBe(true);
    expect(report.partitions.length).toBe(2);
    expect(report.hasUpdatePartition).toBe(true);
    expect(report.estimatedSavedBytes).toBeGreaterThan(5 * 1024 * 1024);

    // Block 1 (2 MiB..4 MiB) is pure padding between UPDATE end (1.5 MiB) and DATA start (4 MiB)
    expect(blockIntersectsKeptRanges(2 * 1024 * 1024, 4 * 1024 * 1024, report.keptRanges)).toBe(false);
    // Block 2 (4 MiB..6 MiB) holds DATA partition -> MUST be kept!
    expect(blockIntersectsKeptRanges(4 * 1024 * 1024, 6 * 1024 * 1024, report.keptRanges)).toBe(true);

    // Patch slot-0 block (0..2 MiB) to strip UPDATE entry cleanly
    const patched = patchWiiPartitionTableInBlock(disc.subarray(0, 2 * 1024 * 1024), 0, report, true);
    const pv = new DataView(patched.buffer, patched.byteOffset, patched.byteLength);
    expect(pv.getUint32(0x40000, false)).toBe(1); // Only DATA remains
    expect(pv.getUint32(0x40020, false)).toBe(0x400000 / 4); // DATA offset promoted to index 0
    expect(pv.getUint32(0x40024, false)).toBe(0); // type DATA
  });
});

describe('Redump DAT parser & matcher', () => {
  it('parses Logiqx XML DAT entries and matches SHA-1, CRC32, and size mismatch accurately', () => {
    const sampleDat = `<?xml version="1.0"?>
<datafile>
  <game name="Mario Kart Wii (Europe)">
    <rom name="Mario Kart Wii (Europe).iso" size="4699979776" crc="ABCDEF12" md5="00112233445566778899AABBCCDDEEFF" sha1="0123456789ABCDEF0123456789ABCDEF01234567" />
  </game>
</datafile>`;

    const entries = parseRedumpDat(sampleDat);
    expect(entries.length).toBe(1);
    expect(entries[0].gameName).toBe('Mario Kart Wii (Europe)');

    const exact = matchRedumpEntries(entries, {
      sha1: '0123456789abcdef0123456789abcdef01234567',
      size: 4699979776,
    });
    expect(exact.status).toBe('exact');
    expect(exact.matchedBy).toBe('sha1');

    const sizeMismatch = matchRedumpEntries(entries, {crc32: 'abcdef12', size: 1234});
    expect(sizeMismatch.status).toBe('size-mismatch');

    const missing = matchRedumpEntries(entries, {crc32: '00000000'});
    expect(missing.status).toBe('not-found');
  });
});

describe('GameTDB wiitdb.xml auto-detection', () => {
  it('prefers ES locale title over EN when importing wiitdb.xml', () => {
    const xml = `<datafile>
      <game name="Test Game">
        <id>RMCP01</id>
        <locale lang="EN"><title>English Title</title></locale>
        <locale lang="ES"><title>Mario Kart Wii &amp; Extras</title></locale>
      </game>
    </datafile>`;
    const map = parseGameTdbXmlOrTxt(xml);
    expect(map.get('RMCP01')).toBe('Mario Kart Wii & Extras');
  });
});

describe('RVZ header compression metadata', () => {
  it('reads exact wia_file_head_t and wia_disc_t offsets (iso_file_size, compression, level, chunk_size)', () => {
    const buf = new ArrayBuffer(0x100);
    const bytes = new Uint8Array(buf);
    const view = new DataView(buf);
    writeAscii(bytes, 0x00, 'RVZ');
    bytes[0x03] = 0x01;
    view.setUint32(0x04, 0x01000000, false); // v1.0
    view.setUint32(0x24, 0x00000001, false); // iso_file_size hi
    view.setUint32(0x28, 0x18240000, false); // iso_file_size lo (4699979776 = 0x118240000)
    view.setUint32(0x48, 2, false); // disc_type = Wii
    view.setUint32(0x4c, 5, false); // compression = Zstandard
    view.setInt32(0x50, 5, false); // level = 5
    view.setUint32(0x54, 131072, false); // chunk_size = 128 KiB
    writeAscii(bytes, 0x58, 'RMCP01');
    view.setUint32(0x58 + 0x18, WII_MAGIC, false);
    writeAscii(bytes, 0x58 + 0x20, 'Mario Kart Wii');

    const parsed = parseDiscHeaderBuffer(buf, 'Mario Kart Wii.rvz');
    expect(parsed.valid).toBe(true);
    expect(parsed.format).toBe('rvz');
    expect(parsed.gameId).toBe('RMCP01');
    expect(parsed.compressedDetails?.compressionMethod).toBe('Zstandard (Zstd)');
    expect(parsed.compressedDetails?.compressionLevel).toBe(5);
    expect(parsed.compressedDetails?.blockSize).toBe(131072);
    expect(parsed.compressedDetails?.uncompressedDataSize).toBe(4699979776);
  });
});

