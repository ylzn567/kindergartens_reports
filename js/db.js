// שכבת אחסון מקומית (IndexedDB) – כל הנתונים נשמרים קודם כל במכשיר.

const DB_NAME = 'gan-visits';
const VERSION = 1;
export const KINDS = ['gardens', 'visits', 'tasks', 'photos'];

let dbPromise = null;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in globalThis)) { reject(new Error('הדפדפן לא תומך באחסון מקומי')); return; }
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const k of KINDS) if (!db.objectStoreNames.contains(k)) db.createObjectStore(k, { keyPath: 'id' });
        if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs');
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('מסד הנתונים חסום – יש לסגור לשוניות אחרות של האפליקציה'));
    });
  }
  return dbPromise;
}

async function read(storeName, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction(storeName, 'readonly').objectStore(storeName));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function write(storeName, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    fn(tx.objectStore(storeName));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('השמירה בוטלה'));
  });
}

export const getAll = (kind) => read(kind, (s) => s.getAll());
export const get = (kind, id) => read(kind, (s) => s.get(id));
export const put = (kind, rec) => write(kind, (s) => s.put(rec));

export const getBlob = (id) => read('blobs', (s) => s.get(id));
export const putBlob = (id, blob) => write('blobs', (s) => s.put(blob, id));
export const deleteBlob = (id) => write('blobs', (s) => s.delete(id));

export const getMeta = (key) => read('meta', (s) => s.get(key));
export const setMeta = (key, val) => write('meta', (s) => s.put(val, key));
