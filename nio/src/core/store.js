// Nio persistence wrapper. Uses IndexedDB when present, else localStorage.
// Saves one JSON state object under the key "state".

const DB_NAME = 'nio';
const STORE = 'kv';
const LS_KEY = 'nio.state.v1';

function openDB(idb) {
  return new Promise((resolve, reject) => {
    let req;
    try {
      req = idb.open(DB_NAME, 1);
    } catch (err) {
      reject(err);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
    req.onblocked = () => reject(new Error('IndexedDB blocked'));
  });
}

function idbGet(db) {
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get('state');
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error || new Error('read failed'));
    } catch (err) {
      reject(err);
    }
  });
}

function idbSet(db, value) {
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, 'state');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('write failed'));
      tx.onabort = () => reject(tx.error || new Error('write aborted'));
    } catch (err) {
      reject(err);
    }
  });
}

export function createStore({ idb = typeof indexedDB !== 'undefined' ? indexedDB : null } = {}) {
  let dbPromise = null;
  let useLS = !idb;

  async function getDB() {
    if (useLS) throw new Error('no IndexedDB');
    if (!dbPromise) {
      dbPromise = openDB(idb).catch((err) => {
        useLS = true;
        throw err;
      });
    }
    return dbPromise;
  }

  return {
    async load() {
      try {
        if (!useLS) {
          const db = await getDB();
          const val = await idbGet(db);
          if (val !== null && typeof val === 'object') return val;
        }
      } catch {
        /* fall through to localStorage */
      }
      try {
        const raw = localStorage.getItem(LS_KEY);
        return raw ? JSON.parse(raw) : null;
      } catch {
        return null;
      }
    },
    async save(state) {
      const snapshot = JSON.parse(JSON.stringify(state));
      try {
        if (!useLS) {
          const db = await getDB();
          await idbSet(db, snapshot);
          return true;
        }
      } catch {
        /* fall through */
      }
      try {
        localStorage.setItem(LS_KEY, JSON.stringify(snapshot));
        return true;
      } catch {
        return false;
      }
    },
    async clear() {
      try {
        if (!useLS) {
          const db = await getDB();
          await new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, 'readwrite');
            tx.objectStore(STORE).delete('state');
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
          });
        }
      } catch {
        /* ignore */
      }
      try {
        localStorage.removeItem(LS_KEY);
      } catch {
        /* ignore */
      }
    },
  };
}
