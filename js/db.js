// db.js — Saves your data in IndexedDB, a database built into Chrome that
// lives only on this phone. Nothing here talks to the internet.
//
// Stores:
//   transactions  one record per transaction
//   accounts      your accounts (name + type)
//   categories    category names, colours and emoji
//   rules         keyword → category rules
//   settings      everything else (theme, saved column setups, …)

const DB_NAME = 'finances';
const VERSION = 1;
let dbPromise = null;

export function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('transactions')) {
        const s = db.createObjectStore('transactions', { keyPath: 'id' });
        s.createIndex('date', 'date');
        s.createIndex('account', 'account');
      }
      for (const name of ['accounts', 'categories', 'rules']) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbPromise = null; reject(req.error); };
    req.onblocked = () => { dbPromise = null; reject(new Error('Close other tabs or windows of this app and try again.')); };
  });
  return dbPromise;
}

// Run one database operation and wait for it to be safely written.
function run(storeName, mode, work) {
  return open().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    let result;
    const req = work(store);
    if (req && 'onsuccess' in req) req.onsuccess = () => { result = req.result; };
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Saving was cancelled. Your phone may be low on storage.'));
  }));
}

export const getAll = (name) => run(name, 'readonly', (s) => s.getAll());
export const put = (name, obj) => run(name, 'readwrite', (s) => s.put(obj));
export const putMany = (name, list) => run(name, 'readwrite', (s) => { for (const o of list) s.put(o); });
export const remove = (name, key) => run(name, 'readwrite', (s) => s.delete(key));
export const removeMany = (name, keys) => run(name, 'readwrite', (s) => { for (const k of keys) s.delete(k); });
export const clear = (name) => run(name, 'readwrite', (s) => s.clear());

// Replace everything at once (restoring a backup). It's one database
// "transaction": if anything goes wrong, nothing is changed at all.
//   stores: { storeName: [records…] } for every store
export function replaceAll(stores) {
  return open().then((db) => new Promise((resolve, reject) => {
    const names = Object.keys(stores);
    const tx = db.transaction(names, 'readwrite');
    for (const name of names) {
      const store = tx.objectStore(name);
      store.clear();
      for (const record of stores[name]) store.put(record);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Restoring was cancelled. Your phone may be low on storage. Nothing was changed.'));
  }));
}

// Erase the whole database from this phone.
export async function deleteEverything() {
  if (dbPromise) {
    (await dbPromise).close();
    dbPromise = null;
  }
  await new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    // Another tab or window of the app still has the data open
    req.onblocked = () => reject(new Error('Close every other tab or window of this app, then try again.'));
  });
}
