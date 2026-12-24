import type {
  ConsoleType,
  NamePriority,
  ParsedDiscInfo,
  SDGameEntry,
  SplitPreset,
} from '../../types/domain.ts';
import {calculateSplitParts, sanitizeGameFolderName} from '../fs/fat32.ts';

export function resolveGameTitle(options: {
  parsed: ParsedDiscInfo;
  sourceFileName: string;
  gameTdbMap: Map<string, string>;
  priority: NamePriority;
}): string {
  const {parsed, sourceFileName, gameTdbMap, priority} = options;
  const tdbTitle = parsed.gameId ? gameTdbMap.get(parsed.gameId.toUpperCase())?.trim() : undefined;
  const internalTitle = parsed.internalTitle?.trim() || undefined;
  const stem = sourceFileName
    .replace(/\.(wbfs|wbf\d+|iso|gcm|rvz|wia|gcz)$/i, '')
    .replace(/\s*\[[A-Za-z0-9]{6}\]\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const fileTitle = stem || undefined;

  const order: Array<string | undefined> =
    priority === 'gametdb-first'
      ? [tdbTitle, internalTitle, fileTitle]
      : priority === 'internal-first'
        ? [internalTitle, tdbTitle, fileTitle]
        : [fileTitle, tdbTitle, internalTitle];

  return order.find((item) => Boolean(item && item.length > 0)) ?? parsed.gameId ?? 'Juego Sin Título';
}

export interface ProposedTargetPaths {
  rootBucket: 'wbfs' | 'games';
  folderName: string;
  folderPath: string;
  primaryFileName: string;
  primaryFullPath: string;
  partFileNames: string[];
}

export function buildStandardSdPaths(options: {
  consoleType: ConsoleType;
  gameId: string;
  title: string;
  discNumber: number;
  totalSize: number;
  splitPreset: SplitPreset;
}): ProposedTargetPaths {
  const {consoleType, gameId, title, discNumber, totalSize, splitPreset} = options;
  const cleanId = (gameId || 'UNKN00').toUpperCase();
  const folderName = sanitizeGameFolderName(title, cleanId);

  if (consoleType === 'gamecube') {
    const primaryFileName = discNumber === 1 ? 'disc2.iso' : 'game.iso';
    const folderPath = `games/${folderName}`;
    return {
      rootBucket: 'games',
      folderName,
      folderPath,
      primaryFileName,
      primaryFullPath: `${folderPath}/${primaryFileName}`,
      partFileNames: [primaryFileName],
    };
  }

  const splitPlan = calculateSplitParts(totalSize, cleanId, splitPreset);
  const folderPath = `wbfs/${folderName}`;
  const primaryFileName = `${cleanId}.wbfs`;
  return {
    rootBucket: 'wbfs',
    folderName,
    folderPath,
    primaryFileName,
    primaryFullPath: `${folderPath}/${primaryFileName}`,
    partFileNames: splitPlan.map((p) => p.fileName),
  };
}

/**
 * Parses GameTDB titles.txt format ("GAMEID = Official Title") into a clean Map.
 * Also handles comments (#) and optional header line ("TITLES = ...").
 */
export function parseGameTdbTitlesTxt(content: string): Map<string, string> {
  const map = new Map<string, string>();
  const lines = content.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const id = line.slice(0, eqIndex).trim().toUpperCase();
    const title = line.slice(eqIndex + 1).trim();
    if (!title) continue;
    if (id === 'TITLES') continue;
    if (/^[A-Z0-9]{4,6}$/.test(id)) {
      map.set(id, title);
    }
  }
  return map;
}

/**
 * Auto-detects GameTDB wiitdb.xml (prefers ES locale, then EN, then title attribute)
 * or standard titles.txt ("GAMEID = Title").
 */
export function parseGameTdbXmlOrTxt(content: string): Map<string, string> {
  const trimmed = (content || '').trim();
  if (!trimmed.startsWith('<') || !trimmed.includes('<game')) {
    return parseGameTdbTitlesTxt(trimmed);
  }
  const map = new Map<string, string>();
  const gameRe = /<game\b([^>]*)>([\s\S]*?)<\/game>/gi;
  let m: RegExpExecArray | null;
  while ((m = gameRe.exec(trimmed)) !== null) {
    const body = m[2];
    const idMatch = body.match(/<id>\s*([A-Za-z0-9]{4,6})\s*<\/id>/i);
    if (!idMatch) continue;
    const id = idMatch[1].toUpperCase();

    const localeEs = body.match(/<locale\s+lang="ES"[^>]*>[\s\S]*?<title>([\s\S]*?)<\/title>/i);
    const localeEn = body.match(/<locale\s+lang="EN"[^>]*>[\s\S]*?<title>([\s\S]*?)<\/title>/i);
    const attrName = m[1].match(/\bname="([^"]+)"/i);
    const rawTitle = (localeEs?.[1] ?? localeEn?.[1] ?? attrName?.[1] ?? '').trim();
    if (!rawTitle) continue;
    const decoded = rawTitle
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'");
    map.set(id, decoded);
  }
  return map;
}

/**
 * Curated lightweight GameTDB starter catalog (Wii & GameCube ES/EN/PAL/NTSC).
 * Clearly labeled as a sample set — import full titles.txt or wiitdb.xml for 100% coverage.
 */
export const SAMPLE_GAMETDB_TITLES_TXT = `# Conjunto curado de ejemplo GameTDB (Wii & GameCube)
RMCP01 = Mario Kart Wii
RMCE01 = Mario Kart Wii
RMCJ01 = Mario Kart Wii
RMGP01 = Super Mario Galaxy
RMGE01 = Super Mario Galaxy
SB4P01 = Super Mario Galaxy 2
SB4E01 = Super Mario Galaxy 2
RSBP01 = Super Smash Bros. Brawl
RSBE01 = Super Smash Bros. Brawl
SMNP01 = New Super Mario Bros. Wii
SMNE01 = New Super Mario Bros. Wii
SOUP01 = The Legend of Zelda: Skyward Sword
SOUE01 = The Legend of Zelda: Skyward Sword
RZDP01 = The Legend of Zelda: Twilight Princess
RZDE01 = The Legend of Zelda: Twilight Princess
RFNP01 = Wii Fit
RFPP01 = Wii Fit Plus
RSPP01 = Wii Sports
RSPE01 = Wii Sports
RZTP01 = Wii Sports Resort
RZTE01 = Wii Sports Resort
RHAP01 = Wii Play
R8PP01 = Super Paper Mario
R8PE01 = Super Paper Mario
R3MP01 = Metroid Prime Trilogy
R3ME01 = Metroid Prime Trilogy
RM3P01 = Metroid Prime 3: Corruption
SF8P01 = Donkey Kong Country Returns
SF8E01 = Donkey Kong Country Returns
SX4P01 = Xenoblade Chronicles
SX4E01 = Xenoblade Chronicles
R2VP01 = Kirby's Adventure Wii
SUKE01 = Kirby's Return to Dream Land
ST7P01 = The Last Story
RM8P01 = Mario Party 8
RM8E01 = Mario Party 8
SSQP01 = Mario Party 9
RNOP01 = Monster Hunter Tri
S72P01 = Sonic Colours
R4QP01 = Resident Evil 4: Wii Edition
RB4P01 = Resident Evil 4: Wii Edition
RDLP01 = Animal Crossing: Let's Go to the City
RUUE01 = Animal Crossing: City Folk
ROWP01 = Super Mario All-Stars
SVMP01 = Super Mario All-Stars
RPLP01 = Wario Land: The Shake Dimension
RWEP01 = Pikmin (New Play Control!)
GALE01 = Super Smash Bros. Melee
GALP01 = Super Smash Bros. Melee
GMSE01 = Super Mario Sunshine
GMSP01 = Super Mario Sunshine
GZLE01 = The Legend of Zelda: The Wind Waker
GZLP01 = The Legend of Zelda: The Wind Waker
GM4E01 = Mario Kart: Double Dash!!
GM4P01 = Mario Kart: Double Dash!!
GPVE01 = Metroid Prime
GPVP01 = Metroid Prime
G2ME01 = Metroid Prime 2: Echoes
G2MP01 = Metroid Prime 2: Echoes
GLME01 = Luigi's Mansion
GLMP01 = Luigi's Mansion
G8ME01 = Paper Mario: La Puerta Milenaria
G8MP01 = Paper Mario: La Puerta Milenaria
G4SE01 = The Legend of Zelda: Four Swords Adventures
G4SP01 = The Legend of Zelda: Four Swords Adventures
GPIE01 = Pikmin
GPIP01 = Pikmin
GPVJ01 = Pikmin 2
GPVE02 = Pikmin 2
GFZE01 = F-Zero GX
GFZP01 = F-Zero GX
GB4E01 = Resident Evil 4 (Disco 1)
GB4P01 = Resident Evil 4 (Disco 1)
`;

export function exportLibraryToJson(entries: SDGameEntry[]): string {
  const payload = entries.map((e) => ({
    gameId: e.parsed.gameId,
    title: e.displayName,
    console: e.consoleType === 'gamecube' ? 'GameCube' : e.consoleType === 'wii' ? 'Wii' : 'Desconocida',
    region: e.parsed.region.label,
    format: e.parsed.format.toUpperCase(),
    discNumber: e.parsed.discNumber + 1,
    totalBytes: e.totalSize,
    partsCount: e.parts.length,
    sdPath: e.folderPath,
    statuses: e.statuses,
  }));
  return JSON.stringify(payload, null, 2);
}

function escapeCsvCell(value: string | number): string {
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportLibraryToCsv(entries: SDGameEntry[]): string {
  const header = ['gameId', 'titulo', 'consola', 'region', 'formato', 'disco', 'tamano_bytes', 'partes', 'ruta_sd', 'estados'];
  const rows = entries.map((e) => [
    e.parsed.gameId,
    e.displayName,
    e.consoleType === 'gamecube' ? 'GameCube' : e.consoleType === 'wii' ? 'Wii' : 'Desconocida',
    e.parsed.region.label,
    e.parsed.format.toUpperCase(),
    e.parsed.discNumber + 1,
    e.totalSize,
    e.parts.length,
    e.folderPath,
    e.statuses.join('|'),
  ]);
  return [header.map(escapeCsvCell).join(','), ...rows.map((r) => r.map(escapeCsvCell).join(','))].join('\r\n');
}
