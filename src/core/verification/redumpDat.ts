import type {RedumpEntry, RedumpMatchResult} from '../../types/domain.ts';

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function getAttr(tag: string, name: string): string {
  const re = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i');
  const match = tag.match(re);
  return match ? decodeXmlEntities(match[1]).trim() : '';
}

/**
 * Parses Redump Logiqx/Clrmamepro XML .dat files (no DOMParser required — safe in Workers & Node)
 * as well as simple text hash lists ("CRC32 SHA1 Nombre").
 */
export function parseRedumpDat(content: string): RedumpEntry[] {
  const trimmed = (content || '').trim();
  if (!trimmed) return [];

  const entries: RedumpEntry[] = [];

  if (trimmed.includes('<game') && trimmed.includes('<rom')) {
    const gameBlockRe = /<game\b([^>]*)>([\s\S]*?)<\/game>/gi;
    let gameMatch: RegExpExecArray | null;
    let idx = 0;

    while ((gameMatch = gameBlockRe.exec(trimmed)) !== null) {
      const gameAttrs = gameMatch[1];
      const body = gameMatch[2];
      const gameName = getAttr(gameAttrs, 'name') || 'Desconocido';

      const romRe = /<rom\b([^>]*?)\/?>/gi;
      let romMatch: RegExpExecArray | null;
      while ((romMatch = romRe.exec(body)) !== null) {
        const romAttrs = romMatch[1];
        const romName = getAttr(romAttrs, 'name') || gameName;
        const sizeStr = getAttr(romAttrs, 'size');
        const size = Number.parseInt(sizeStr, 10);
        const crc32 = getAttr(romAttrs, 'crc').toUpperCase();
        const sha1 = getAttr(romAttrs, 'sha1').toUpperCase();
        const md5 = getAttr(romAttrs, 'md5').toUpperCase() || undefined;

        if (!sha1 && !crc32) continue;
        entries.push({
          id: `rd-${idx++}-${sha1 || crc32}`,
          gameName,
          romName,
          size: Number.isFinite(size) && size >= 0 ? size : 0,
          crc32,
          md5,
          sha1,
        });
      }
    }
    return entries;
  }

  // Fallback: simple line-based list ("CRC32 SHA1 [size] [name]")
  const lines = trimmed.split(/\r?\n/);
  let idx = 0;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const sha1Match = line.match(/\b([0-9a-fA-F]{40})\b/);
    const crcMatch = line.match(/\b([0-9a-fA-F]{8})\b/);
    if (!sha1Match && !crcMatch) continue;
    const sha1 = sha1Match ? sha1Match[1].toUpperCase() : '';
    const crc32 = crcMatch ? crcMatch[1].toUpperCase() : '';
    const cleanedName = line
      .replace(/\b[0-9a-fA-F]{40}\b/g, '')
      .replace(/\b[0-9a-fA-F]{8}\b/g, '')
      .replace(/[|,\t]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    entries.push({
      id: `rd-${idx++}-${sha1 || crc32}`,
      gameName: cleanedName || romNameFallback(crc32, sha1),
      romName: cleanedName || romNameFallback(crc32, sha1),
      size: 0,
      crc32,
      sha1,
    });
  }

  return entries;
}

function romNameFallback(crc32: string, sha1: string): string {
  return sha1 ? `SHA1 ${sha1.slice(0, 8)}` : `CRC ${crc32}`;
}

/**
 * Matches computed file hash & byte length against an array of Redump entries.
 */
export function matchRedumpEntries(
  entries: RedumpEntry[],
  query: {crc32?: string; sha1?: string; size?: number},
): RedumpMatchResult {
  const normSha1 = (query.sha1 || '').trim().toUpperCase();
  const normCrc = (query.crc32 || '').trim().toUpperCase();

  if (normSha1) {
    const found = entries.find((e) => e.sha1 === normSha1);
    if (found) {
      if (query.size && found.size > 0 && found.size !== query.size) {
        return {status: 'size-mismatch', entry: found, matchedBy: 'sha1'};
      }
      return {status: 'exact', entry: found, matchedBy: 'sha1'};
    }
  }

  if (normCrc) {
    const found = entries.find((e) => e.crc32 === normCrc);
    if (found) {
      if (query.size && found.size > 0 && found.size !== query.size) {
        return {status: 'size-mismatch', entry: found, matchedBy: 'crc32'};
      }
      return {status: 'exact', entry: found, matchedBy: 'crc32'};
    }
  }

  return {status: 'not-found'};
}
