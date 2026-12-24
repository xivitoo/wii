export type ConsoleType = 'wii' | 'gamecube' | 'unknown';

export type DiscFormat = 'wii-iso' | 'gc-iso' | 'wbfs' | 'rvz' | 'wia' | 'gcz' | 'unknown';

export type GameStatus =
  | 'ready'
  | 'ready-convert'
  | 'needs-split'
  | 'needs-conversion'
  | 'missing-part'
  | 'invalid'
  | 'duplicate'
  | 'id-mismatch';

export type SplitPreset = 'fat32-4g' | 'fat32-2g';
export type ChunkSizeOption = 8 | 16 | 32; // MiB
export type NamePriority = 'gametdb-first' | 'internal-first' | 'filename-first';
export type CoverType = 'cover' | 'cover3D' | 'disc';
export type CoverLoaderTarget = 'usbloader_gx' | 'wiiflow';
export type WiiScrubMode = 'update-and-padding' | 'zero-only';
export type ThemeMode = 'dark' | 'light';

export interface RegionInfo {
  code: string;
  label: string;
  shortLabel: string;
}

export interface WbfsHeaderDetails {
  hdSectorSizeShift: number;
  hdSectorSize: number;
  wbfsSectorSizeShift: number;
  wbfsSectorSize: number;
  hdSectorCount: number;
  discCount: number;
  isMultiGame: boolean;
  discHeaderOffset: number;
  isDualLayer?: boolean;
}

export interface CompressedHeaderDetails {
  containerVersion: string;
  magicText: string;
  subType?: 'gamecube' | 'wii' | 'unknown';
  compressedDataSize?: number;
  uncompressedDataSize?: number;
  wiaFileSize?: number;
  compressionMethod?: string;
  compressionLevel?: number;
  blockSize?: number;
  numBlocks?: number;
}

export interface WiiPartitionInfo {
  groupIndex: number;
  offset: number;
  type: number; // 0=DATA, 1=UPDATE, 2=CHANNEL, >=3=OTHER
  typeLabel: 'DATA' | 'UPDATE' | 'CHANNEL' | 'OTHER';
  dataOffset: number; // relative to partition start
  dataSize: number;
  endOffset: number;
}

export interface ByteRange {
  start: number;
  end: number;
}

export interface WiiPartitionTableReport {
  found: boolean;
  partitions: WiiPartitionInfo[];
  keptRanges: ByteRange[];
  hasUpdatePartition: boolean;
  updateBytes: number;
  dataBytes: number;
  estimatedSavedBytes: number;
  estimatedKeptBytes: number;
}

export interface ParsedDiscInfo {
  format: DiscFormat;
  consoleType: ConsoleType;
  valid: boolean;
  gameId: string;
  discNumber: number; // 0 = disc 1, 1 = disc 2
  internalTitle: string;
  magicOffsetHex: string;
  magicExpectedHex: string;
  magicActualHex: string;
  region: RegionInfo;
  filenameGameId: string | null;
  hasIdMismatch: boolean;
  validationErrors: string[];
  wbfsDetails?: WbfsHeaderDetails;
  compressedDetails?: CompressedHeaderDetails;
  wiiPartitions?: WiiPartitionTableReport;
  isDualLayer?: boolean;
}

export interface DiscPart {
  name: string;
  size: number;
  partIndex: number; // 0 = .wbfs, 1 = .wbf1, ...
  file?: File;
  handle?: FileSystemFileHandle;
  relativePath?: string;
}

export interface LocalGameEntry {
  id: string;
  displayName: string;
  sourceName: string;
  parsed: ParsedDiscInfo;
  parts: DiscPart[];
  missingPartIndices: number[];
  totalSize: number;
  statuses: GameStatus[];
  primaryStatus: GameStatus;
  proposedSdPath: string;
  addedAt: number;
  lastHash?: HashResult;
}

export interface SDGameEntry {
  id: string;
  displayName: string;
  parsed: ParsedDiscInfo;
  consoleType: ConsoleType;
  layout: 'modern' | 'legacy-flat' | 'non-standard' | 'orphan';
  folderName: string | null;
  folderPath: string;
  folderHandle?: FileSystemDirectoryHandle;
  rootBucket: 'wbfs' | 'games' | 'root';
  parts: DiscPart[];
  missingPartIndices: number[];
  totalSize: number;
  statuses: GameStatus[];
  primaryStatus: GameStatus;
  expectedPath: string;
  isStandardPath: boolean;
  isDuplicate: boolean;
  lastHash?: HashResult;
}

export type TransferJobKind =
  | 'copy-to-sd'
  | 'convert-iso-to-wbfs'
  | 'decompress-gcz'
  | 'extract-to-local'
  | 'convert-wasm';

export type TransferJobStatus = 'queued' | 'running' | 'completed' | 'cancelled' | 'error';

export interface TransferJob {
  id: string;
  kind: TransferJobKind;
  title: string;
  gameId: string;
  consoleType: ConsoleType;
  targetPath: string;
  totalBytes: number;
  writtenBytes: number;
  outputBytes?: number;
  scrubbedBlocks?: number;
  totalBlocks?: number;
  verifiedAfterWrite?: boolean;
  currentPartName: string;
  partsCount: number;
  willSplit: boolean;
  joinOnExtract?: boolean;
  status: TransferJobStatus;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  phaseLabel?: string;
  errorMessage?: string;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
  sourceLocal?: LocalGameEntry;
  sourceSd?: SDGameEntry;
}

export interface HashResult {
  crc32: string;
  sha1: string;
  bytesHashed: number;
  elapsedMs: number;
  computedAt: number;
}

export interface RedumpEntry {
  id: string;
  gameName: string;
  romName: string;
  size: number;
  crc32: string;
  md5?: string;
  sha1: string;
}

export interface RedumpMeta {
  count: number;
  updatedAt: number;
  sourceName: string;
}

export interface RedumpMatchResult {
  status: 'exact' | 'size-mismatch' | 'not-found';
  entry?: RedumpEntry;
  matchedBy?: 'sha1' | 'crc32';
}

export interface GameTDBMeta {
  count: number;
  updatedAt: number;
  sourceName: string;
}

export interface AppSettings {
  splitPreset: SplitPreset;
  chunkSizeMiB: ChunkSizeOption;
  namePriority: NamePriority;
  coverBaseUrl: string;
  coverType: CoverType;
  coverLoaderTarget: CoverLoaderTarget;
  wiiScrubMode: WiiScrubMode;
  joinOnExtract: boolean;
  verifyAfterWrite: boolean;
  includeSampleTitlesHintDismissed: boolean;
}

export interface OperationHistoryEntry {
  id: string;
  timestamp: number;
  action:
    | 'copy'
    | 'convert'
    | 'extract'
    | 'rename'
    | 'delete'
    | 'hash'
    | 'import-tdb'
    | 'import-redump'
    | 'verify-sd'
    | 'cover'
    | 'prepare-sd';
  gameId?: string;
  title: string;
  detail: string;
  bytes?: number;
  status: 'completed' | 'cancelled' | 'error';
}

export const DEFAULT_SETTINGS: AppSettings = {
  splitPreset: 'fat32-4g',
  chunkSizeMiB: 16,
  namePriority: 'gametdb-first',
  coverBaseUrl: '',
  coverType: 'cover',
  coverLoaderTarget: 'usbloader_gx',
  wiiScrubMode: 'update-and-padding',
  joinOnExtract: true,
  verifyAfterWrite: true,
  includeSampleTitlesHintDismissed: false,
};
