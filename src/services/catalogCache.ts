import type {LoadedCatalog, PlaylistProfile, StreamFormat} from '../types/iptv';

const DB_NAME = 'smarters_pro_catalog_cache_v1';
const STORE_NAME = 'catalogs';

interface CachedCatalogRecord {
  key: string;
  signature: string;
  savedAt: number;
  catalog: LoadedCatalog;
}

function buildProfileCacheSignature(profile: PlaylistProfile): string {
  return [
    profile.type,
    profile.serverUrl || '',
    profile.username || '',
    profile.password || '',
    profile.m3uUrl || '',
    profile.macPlaylistId || '',
  ].join('|');
}

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, {keyPath: 'key'});
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveCachedCatalog(
  profile: PlaylistProfile,
  catalog: LoadedCatalog
): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;

  const record: CachedCatalogRecord = {
    key: profile.id,
    signature: buildProfileCacheSignature(profile),
    savedAt: Date.now(),
    catalog: {
      ...catalog,
      // Keep cache compact and instant to deserialize (EPG loads lazily per channel)
      epgByChannel: {},
    },
  };

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function loadCachedCatalog(
  profile: PlaylistProfile,
  streamFormat: StreamFormat
): Promise<LoadedCatalog | null> {
  const db = await openCacheDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(profile.id);
      req.onsuccess = () => {
        const rec = req.result as CachedCatalogRecord | undefined;
        db.close();
        if (!rec || rec.signature !== buildProfileCacheSignature(profile)) {
          resolve(null);
          return;
        }
        const cat = rec.catalog;
        if (
          !cat ||
          (cat.liveChannels.length === 0 &&
            cat.vodItems.length === 0 &&
            cat.seriesItems.length === 0)
        ) {
          resolve(null);
          return;
        }
        if (profile.type === 'xtream') {
          const nextExt = streamFormat === 'ts' ? '.ts' : '.m3u8';
          resolve({
            ...cat,
            liveChannels: cat.liveChannels.map((ch) => ({
              ...ch,
              streamUrl: ch.streamUrl.replace(/\.(m3u8|ts)(\?.*)?$/i, `${nextExt}$2`),
            })),
          });
          return;
        }
        resolve(cat);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function deleteCachedCatalog(profileId: string): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(profileId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}
