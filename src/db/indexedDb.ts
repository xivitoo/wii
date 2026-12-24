import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type GameTDBMeta,
  type OperationHistoryEntry,
  type RedumpEntry,
  type RedumpMeta,
} from '../types/domain.ts';

const DB_NAME = 'xiviot-wiiconverter-db';
const DB_VERSION = 2;

const STORE_TITLES = 'gametdb_titles';
const STORE_KV = 'kv_store';
const STORE_HISTORY = 'operation_history';
const STORE_REDUMP = 'redump_entries';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB no disponible en este navegador.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_TITLES)) {
        db.createObjectStore(STORE_TITLES, {keyPath: 'id'});
      }
      if (!db.objectStoreNames.contains(STORE_KV)) {
        db.createObjectStore(STORE_KV, {keyPath: 'key'});
      }
      if (!db.objectStoreNames.contains(STORE_HISTORY)) {
        const store = db.createObjectStore(STORE_HISTORY, {keyPath: 'id'});
        store.createIndex('timestamp', 'timestamp', {unique: false});
      }
      if (!db.objectStoreNames.contains(STORE_REDUMP)) {
        const redumpStore = db.createObjectStore(STORE_REDUMP, {keyPath: 'id'});
        redumpStore.createIndex('sha1', 'sha1', {unique: false});
        redumpStore.createIndex('crc32', 'crc32', {unique: false});
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('No se pudo abrir IndexedDB.'));
  });
}

export async function saveGameTdbDictionary(
  map: Map<string, string>,
  sourceName: string,
): Promise<GameTDBMeta> {
  const db = await openDb();
  const meta: GameTDBMeta = {
    count: map.size,
    updatedAt: Date.now(),
    sourceName,
  };

  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_TITLES, STORE_KV], 'readwrite');
    const titleStore = tx.objectStore(STORE_TITLES);
    const kvStore = tx.objectStore(STORE_KV);

    titleStore.clear();
    for (const [id, title] of map.entries()) {
      titleStore.put({id, title});
    }
    kvStore.put({key: 'gametdb_meta', value: meta});

    tx.oncomplete = () => {
      db.close();
      resolve(meta);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Error guardando diccionario GameTDB en IndexedDB.'));
    };
  });
}

export async function loadGameTdbDictionary(): Promise<{
  map: Map<string, string>;
  meta: GameTDBMeta | null;
}> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_TITLES, STORE_KV], 'readonly');
      const titleReq = tx.objectStore(STORE_TITLES).getAll();
      const metaReq = tx.objectStore(STORE_KV).get('gametdb_meta');

      tx.oncomplete = () => {
        db.close();
        const map = new Map<string, string>();
        const rows = (titleReq.result ?? []) as Array<{id: string; title: string}>;
        for (const row of rows) {
          map.set(row.id, row.title);
        }
        const meta = (metaReq.result?.value ?? null) as GameTDBMeta | null;
        resolve({map, meta});
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    return {map: new Map(), meta: null};
  }
}

export async function clearGameTdbDictionary(): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_TITLES, STORE_KV], 'readwrite');
    tx.objectStore(STORE_TITLES).clear();
    tx.objectStore(STORE_KV).delete('gametdb_meta');
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_KV, 'readwrite');
      tx.objectStore(STORE_KV).put({key: 'app_settings', value: settings});
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // Fallback silently to memory defaults
  }
}

export async function loadSettings(): Promise<AppSettings> {
  try {
    const db = await openDb();
    return await new Promise<AppSettings>((resolve) => {
      const tx = db.transaction(STORE_KV, 'readonly');
      const req = tx.objectStore(STORE_KV).get('app_settings');
      tx.oncomplete = () => {
        db.close();
        const stored = req.result?.value as Partial<AppSettings> | undefined;
        resolve({...DEFAULT_SETTINGS, ...(stored ?? {})});
      };
      tx.onerror = () => {
        db.close();
        resolve({...DEFAULT_SETTINGS});
      };
    });
  } catch {
    return {...DEFAULT_SETTINGS};
  }
}

export async function addHistoryEntry(entry: OperationHistoryEntry): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_HISTORY, 'readwrite');
      tx.objectStore(STORE_HISTORY).put(entry);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // Non-fatal
  }
}

export async function loadHistoryEntries(limit = 50): Promise<OperationHistoryEntry[]> {
  try {
    const db = await openDb();
    return await new Promise<OperationHistoryEntry[]>((resolve) => {
      const tx = db.transaction(STORE_HISTORY, 'readonly');
      const req = tx.objectStore(STORE_HISTORY).getAll();
      tx.oncomplete = () => {
        db.close();
        const all = (req.result ?? []) as OperationHistoryEntry[];
        all.sort((a, b) => b.timestamp - a.timestamp);
        resolve(all.slice(0, limit));
      };
      tx.onerror = () => {
        db.close();
        resolve([]);
      };
    });
  } catch {
    return [];
  }
}

export async function clearHistoryEntries(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_HISTORY, 'readwrite');
      tx.objectStore(STORE_HISTORY).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // Non-fatal
  }
}

export async function saveRedumpEntries(
  entries: RedumpEntry[],
  sourceName: string,
): Promise<RedumpMeta> {
  const db = await openDb();
  const meta: RedumpMeta = {
    count: entries.length,
    updatedAt: Date.now(),
    sourceName,
  };

  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_REDUMP, STORE_KV], 'readwrite');
    const store = tx.objectStore(STORE_REDUMP);
    const kv = tx.objectStore(STORE_KV);
    store.clear();
    for (const entry of entries) {
      store.put(entry);
    }
    kv.put({key: 'redump_meta', value: meta});
    tx.oncomplete = () => {
      db.close();
      resolve(meta);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Error guardando índice Redump en IndexedDB.'));
    };
  });
}

export async function loadRedumpMeta(): Promise<RedumpMeta | null> {
  try {
    const db = await openDb();
    return await new Promise<RedumpMeta | null>((resolve) => {
      const tx = db.transaction(STORE_KV, 'readonly');
      const req = tx.objectStore(STORE_KV).get('redump_meta');
      tx.oncomplete = () => {
        db.close();
        resolve((req.result?.value ?? null) as RedumpMeta | null);
      };
      tx.onerror = () => {
        db.close();
        resolve(null);
      };
    });
  } catch {
    return null;
  }
}

export async function findRedumpByHash(query: {
  sha1?: string;
  crc32?: string;
  size?: number;
}): Promise<{status: 'exact' | 'size-mismatch' | 'not-found'; entry?: RedumpEntry; matchedBy?: 'sha1' | 'crc32'}> {
  try {
    const db = await openDb();
    const normSha1 = (query.sha1 || '').trim().toUpperCase();
    const normCrc = (query.crc32 || '').trim().toUpperCase();

    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_REDUMP, 'readonly');
      const store = tx.objectStore(STORE_REDUMP);

      const finish = (entry: RedumpEntry | undefined, matchedBy: 'sha1' | 'crc32') => {
        db.close();
        if (!entry) {
          resolve({status: 'not-found'});
          return;
        }
        if (query.size && entry.size > 0 && entry.size !== query.size) {
          resolve({status: 'size-mismatch', entry, matchedBy});
          return;
        }
        resolve({status: 'exact', entry, matchedBy});
      };

      const checkCrc = () => {
        if (!normCrc) {
          db.close();
          resolve({status: 'not-found'});
          return;
        }
        const req = store.index('crc32').get(normCrc);
        req.onsuccess = () => finish(req.result as RedumpEntry | undefined, 'crc32');
        req.onerror = () => {
          db.close();
          resolve({status: 'not-found'});
        };
      };

      if (normSha1) {
        const req = store.index('sha1').get(normSha1);
        req.onsuccess = () => {
          const hit = req.result as RedumpEntry | undefined;
          if (hit) finish(hit, 'sha1');
          else checkCrc();
        };
        req.onerror = () => checkCrc();
      } else {
        checkCrc();
      }
    });
  } catch {
    return {status: 'not-found'};
  }
}

export async function clearRedumpEntries(): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_REDUMP, STORE_KV], 'readwrite');
    tx.objectStore(STORE_REDUMP).clear();
    tx.objectStore(STORE_KV).delete('redump_meta');
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}
