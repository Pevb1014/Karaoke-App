// Almacenamiento local con IndexedDB: canciones (letra, tiempos, huella
// musical), audios MP3 y ajustes. Todo queda en el dispositivo y funciona sin
// Internet. Mucho más espacio que localStorage (cientos de MB).

const DB = 'canto-en-vivo', VERSION = 1;
let dbPromise = null;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('songs')) db.createObjectStore('songs', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('audio')) db.createObjectStore('audio');
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Cierra otras pestañas de la app y recarga.'));
  });
  return dbPromise;
}

async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode), s = t.objectStore(store);
    let result;
    Promise.resolve(fn(s)).then(r => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Sin espacio de almacenamiento'));
  });
}
const req = r => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });

export const songs = {
  all: () => tx('songs', 'readonly', s => req(s.getAll())),
  get: id => tx('songs', 'readonly', s => req(s.get(id))),
  put: song => tx('songs', 'readwrite', s => { s.put({ ...song, updated: Date.now() }); }),
  remove: id => tx('songs', 'readwrite', s => { s.delete(id); }),
};
export const audio = {
  get: id => tx('audio', 'readonly', s => req(s.get(id))),
  put: (id, blob) => tx('audio', 'readwrite', s => { s.put(blob, id); }),
  remove: id => tx('audio', 'readwrite', s => { s.delete(id); }),
  keys: () => tx('audio', 'readonly', s => req(s.getAllKeys())),
};
export const kv = {
  get: (key, fallback = null) => tx('kv', 'readonly', s => req(s.get(key))).then(v => v ?? fallback),
  set: (key, value) => tx('kv', 'readwrite', s => { s.put(value, key); }),
  remove: key => tx('kv', 'readwrite', s => { s.delete(key); }),
};

export async function persist() {
  try { return !!(await navigator.storage?.persist?.()); } catch { return false; }
}
export async function usage() {
  try { const e = await navigator.storage?.estimate?.(); return e ? { used: e.usage || 0, quota: e.quota || 0 } : null; } catch { return null; }
}
