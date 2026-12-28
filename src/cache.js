const DB_NAME = 'yt-fa-subtitles-cache';
const DB_VERSION = 1;
const STORE_NAME = 'videos';
const MAX_CACHED_VIDEOS = 200;

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // Reset cached handle if browser closes or upgrades the DB so future transactions recover automatically
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

export function makeCacheKey(videoId, trackKey, model) {
  return `${videoId}::${trackKey || 'en'}::${model || 'default'}`;
}

export async function getCachedTranslations(key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(key);
    req.onsuccess = () => resolve(req.result?.translations || {});
    req.onerror = () => reject(req.error);
  });
}

export async function mergeCachedTranslations(key, partialTranslations) {
  if (!partialTranslations || Object.keys(partialTranslations).length === 0) return;
  const db = await openDb();

  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const getReq = store.get(key);

    getReq.onsuccess = () => {
      const existing = getReq.result?.translations || {};
      const merged = { ...existing, ...partialTranslations };
      store.put({
        key,
        translations: merged,
        updatedAt: Date.now(),
      });
    };

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  await pruneOldEntries(db).catch(() => {});
}

async function pruneOldEntries(db) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const countReq = store.count();

    countReq.onsuccess = () => {
      const excess = countReq.result - MAX_CACHED_VIDEOS;
      if (excess <= 0) {
        resolve();
        return;
      }
      let deleted = 0;
      const idx = store.index('updatedAt');
      const cursorReq = idx.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor || deleted >= excess) return;
        cursor.delete();
        deleted++;
        cursor.continue();
      };
    };

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getCacheStats() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).count();
    req.onsuccess = () => resolve({ count: req.result });
    req.onerror = () => reject(req.error);
  });
}

export async function clearCache() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
