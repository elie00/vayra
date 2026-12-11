// Use a separate storage quota only when Web Storage is full. A snapshot
// applies only to the exact registry it superseded. Never revive deleted rows.
type Backup = { base: string | null; next: string };
const database = "vayra-download-recovery";

function access<T>(run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(database, 1);
    open.onupgradeneeded = () => open.result.createObjectStore("registry");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("registry", "readwrite");
      const request = run(tx.objectStore("registry"));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
      db.close();
    };
  });
}

let queue: Promise<unknown> = Promise.resolve();
export function saveBackup(value: Backup | null) {
  queue = queue.catch(() => undefined).then(() => access(store =>
    store.put(value, "pending")));
  return queue;
}
export async function readBackup(): Promise<Backup | undefined> {
  return access(store => store.get("pending"));
}
