// Tiny IndexedDB wrapper. Everything stays on this device.
const DB_NAME = "liftlog";
const DB_VERSION = 1;
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    if (!("indexedDB" in globalThis)) return reject(new Error("This browser has no IndexedDB."));
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
      if (!db.objectStoreNames.contains("changes")) db.createObjectStore("changes", { keyPath: "id", autoIncrement: true });
      if (!db.objectStoreNames.contains("snapshots")) db.createObjectStore("snapshots", { keyPath: "id", autoIncrement: true });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("Database is open in another tab with an older version. Close other tabs."));
  });
  return dbp;
}

function tx(store, mode, fn) {
  return open().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    Promise.resolve(fn(s)).then((r) => { result = r; });
    t.oncomplete = () => resolve(result instanceof IDBRequest ? result.result : result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error("Transaction aborted"));
  }));
}

export const kvGet = (key) => tx("kv", "readonly", (s) => s.get(key));
export const kvSet = (key, value) => tx("kv", "readwrite", (s) => { s.put(value, key); });
export const addChange = (entry) => tx("changes", "readwrite", (s) => { s.add(entry); });
export const listChanges = (limit = 200) => tx("changes", "readonly", (s) => s.getAll()).then((all) => all.slice(-limit).reverse());

export async function addSnapshot(label, data) {
  await tx("snapshots", "readwrite", (s) => { s.add({ at: new Date().toISOString(), label, data }); });
  // keep the last 5
  const all = await tx("snapshots", "readonly", (s) => s.getAllKeys());
  const extra = all.slice(0, Math.max(0, all.length - 5));
  if (extra.length) await tx("snapshots", "readwrite", (s) => { extra.forEach((k) => s.delete(k)); });
}
export const listSnapshots = () => tx("snapshots", "readonly", (s) => s.getAll());

/** Ask the browser not to evict our data (Android Chrome grants this for installed apps). */
export async function requestPersistence() {
  try { return navigator.storage?.persist ? await navigator.storage.persist() : false; } catch { return false; }
}
export async function isPersisted() {
  try { return navigator.storage?.persisted ? await navigator.storage.persisted() : false; } catch { return false; }
}
