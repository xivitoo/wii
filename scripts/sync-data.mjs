#!/usr/bin/env node
/**
 * Syncs public GameTDB titles (ES preferred, EN fallback) and optional Redump DAT files
 * into public/data/ during GitHub Actions builds so the static web app (xiviot.com/wii/)
 * can load them from the same origin without CORS restrictions.
 *
 * Non-fatal by design: if any upstream host blocks or times out on a runner,
 * the script logs a warning and continues so Pages deployment still succeeds.
 */
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';

const ROOT_DIR = process.cwd();
const DATA_DIR = path.join(ROOT_DIR, 'public', 'data');
const TIMEOUT_MS = 25_000;
const USER_AGENT = 'WiiConverter-XivIoT-CI/1.0 (+https://xiviot.com/wii/)';

fs.mkdirSync(DATA_DIR, {recursive: true});

async function fetchBuffer(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {'User-Agent': USER_AGENT, Accept: '*/*'},
      redirect: 'follow',
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    return buf;
  } finally {
    clearTimeout(timer);
  }
}

function isHtmlError(text) {
  const sample = text.slice(0, 600).toLowerCase();
  return sample.includes('<!doctype html') || sample.includes('<html');
}

function parseTitlesTxt(content) {
  const map = new Map();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const id = line.slice(0, eq).trim().toUpperCase();
    const title = line.slice(eq + 1).trim();
    if (!title || id === 'TITLES') continue;
    if (/^[A-Z0-9]{4,6}$/.test(id)) {
      map.set(id, title);
    }
  }
  return map;
}

function serializeTitlesTxt(map) {
  const lines = [
    '# GameTDB titles (ES con respaldo EN) generado por GitHub Actions',
    `# Actualizado: ${new Date().toISOString()}`,
  ];
  const sortedIds = Array.from(map.keys()).sort();
  for (const id of sortedIds) {
    lines.push(`${id} = ${map.get(id)}`);
  }
  return `${lines.join('\n')}\n`;
}

async function syncGameTdbTitles() {
  const merged = new Map();
  const sources = [
    {label: 'EN', url: 'https://www.gametdb.com/titles.txt?LANG=EN'},
    {label: 'ES', url: 'https://www.gametdb.com/titles.txt?LANG=ES'},
  ];

  // Load EN first, then overwrite with ES so Spanish titles take priority
  for (const src of sources) {
    try {
      console.log(`[sync-data] Descargando GameTDB titles (${src.label}): ${src.url}`);
      const buf = await fetchBuffer(src.url);
      const text = buf.toString('utf8');
      if (text.length < 500 || isHtmlError(text)) {
        throw new Error('La respuesta no parece un archivo titles.txt válido.');
      }
      const parsed = parseTitlesTxt(text);
      if (parsed.size < 50) {
        throw new Error(`Demasiadas pocas entradas (${parsed.size}).`);
      }
      for (const [id, title] of parsed.entries()) {
        merged.set(id, title);
      }
      console.log(`[sync-data] GameTDB ${src.label}: ${parsed.size} títulos leídos.`);
    } catch (err) {
      console.warn(`[sync-data] Aviso: no se pudo obtener GameTDB ${src.label}: ${err.message}`);
    }
  }

  if (merged.size === 0) {
    return {available: false, count: 0, file: null};
  }

  const fileName = 'gametdb-titles.txt';
  const outPath = path.join(DATA_DIR, fileName);
  fs.writeFileSync(outPath, serializeTitlesTxt(merged), 'utf8');
  console.log(`[sync-data] Guardado ${fileName} con ${merged.size} títulos.`);
  return {available: true, count: merged.size, file: fileName};
}

function tryExtractZipFirstDat(zipPath, targetDatPath) {
  try {
    const listing = execFileSync('unzip', ['-Z1', zipPath], {encoding: 'utf8'});
    const datName = listing
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find((s) => /\.(dat|xml)$/i.test(s));
    if (!datName) {
      throw new Error('El ZIP no contiene ningún archivo .dat ni .xml.');
    }
    const content = execFileSync('unzip', ['-p', zipPath, datName], {
      maxBuffer: 80 * 1024 * 1024,
    }).toString('utf8');
    if (!content.includes('<game') || !content.includes('<rom')) {
      throw new Error('El archivo extraído no tiene formato XML de Redump.');
    }
    fs.writeFileSync(targetDatPath, content, 'utf8');
    return content;
  } finally {
    if (fs.existsSync(zipPath)) fs.rmSync(zipPath, {force: true});
  }
}

function countRomEntries(datText) {
  const matches = datText.match(/<rom\b/gi);
  return matches ? matches.length : 0;
}

async function syncRedumpSystem(label, fileName, candidateUrls) {
  const outPath = path.join(DATA_DIR, fileName);
  for (const url of candidateUrls) {
    if (!url) continue;
    try {
      console.log(`[sync-data] Intentando Redump ${label}: ${url}`);
      const buf = await fetchBuffer(url);
      if (buf.length < 200) {
        throw new Error(`Respuesta demasiado pequeña (${buf.length} bytes).`);
      }

      // Check ZIP magic bytes ("PK")
      const isZip = buf[0] === 0x50 && buf[1] === 0x4b;
      let datContent = '';
      if (isZip) {
        const tmpZip = path.join(DATA_DIR, `.tmp-${fileName}.zip`);
        fs.writeFileSync(tmpZip, buf);
        datContent = tryExtractZipFirstDat(tmpZip, outPath);
      } else {
        const text = buf.toString('utf8');
        if (isHtmlError(text) || !text.includes('<game') || !text.includes('<rom')) {
          throw new Error('La respuesta no es un .dat XML de Redump válido (posible bloqueo o login).');
        }
        datContent = text;
        fs.writeFileSync(outPath, datContent, 'utf8');
      }

      const count = countRomEntries(datContent);
      console.log(`[sync-data] Guardado ${fileName} con ${count} firmas.`);
      return {available: true, count, file: fileName};
    } catch (err) {
      console.warn(`[sync-data] Aviso: Redump ${label} (${url}) no disponible: ${err.message}`);
    }
  }
  return {available: false, count: 0, file: null};
}

async function main() {
  const gametdbTitles = await syncGameTdbTitles();

  const redumpWiiUrls = [
    process.env.REDUMP_WII_DAT_URL || '',
    'http://redump.org/datfile/wii/',
  ].filter(Boolean);

  const redumpGcUrls = [
    process.env.REDUMP_GC_DAT_URL || '',
    'http://redump.org/datfile/gc/',
  ].filter(Boolean);

  const redumpWii = await syncRedumpSystem('Wii', 'redump-wii.dat', redumpWiiUrls);
  const redumpGc = await syncRedumpSystem('GameCube', 'redump-gc.dat', redumpGcUrls);

  const manifest = {
    updatedAt: new Date().toISOString(),
    gametdbTitles,
    redumpWii,
    redumpGc,
  };

  fs.writeFileSync(
    path.join(DATA_DIR, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  );
  console.log('[sync-data] Manifest generado:', JSON.stringify(manifest));
}

main().catch((err) => {
  console.warn('[sync-data] Error no fatal:', err);
});
