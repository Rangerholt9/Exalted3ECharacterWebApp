/**
 * db.js — Lightweight Promise-based IndexedDB wrapper
 * Stores:
 *  - customPacks: user-uploaded JSON packs (exaltType, martialArt, sma, artifact, spellPack)
 *  - characters:  saved character sheets (used in Phase 3 & 4)
 */

const DB_NAME = "Exalted3eCompendiumDB";
const DB_VERSION = 1;

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains("customPacks")) {
        const packStore = db.createObjectStore("customPacks", { keyPath: "storageKey" });
        packStore.createIndex("category", "category", { unique: false });
      }
      if (!db.objectStoreNames.contains("characters")) {
        db.createObjectStore("characters", { keyPath: "id" });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  return dbPromise;
}

async function runTx(storeName, mode, operation) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const req = operation(store);

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveCustomPack(packData) {
  const record = {
    storageKey: `${packData.category}:${packData.id}`,
    id: packData.id,
    name: packData.name,
    category: packData.category,
    uploadedAt: new Date().toISOString(),
    data: packData,
  };
  await runTx("customPacks", "readwrite", (store) => store.put(record));
  return record;
}

export async function getAllCustomPacks() {
  return runTx("customPacks", "readonly", (store) => store.getAll());
}

export async function deleteCustomPack(storageKey) {
  return runTx("customPacks", "readwrite", (store) => store.delete(storageKey));
}

export async function clearAllCustomPacks() {
  return runTx("customPacks", "readwrite", (store) => store.clear());
}

// Character store helpers (ready for Phase 3)
export async function saveCharacter(character) {
  return runTx("characters", "readwrite", (store) => store.put(character));
}

export async function getAllCharacters() {
  return runTx("characters", "readonly", (store) => store.getAll());
}

export async function deleteCharacter(id) {
  return runTx("characters", "readwrite", (store) => store.delete(id));
}
