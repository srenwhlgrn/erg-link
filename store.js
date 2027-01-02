// Workouts in IndexedDB, written on every packet so a crash or closed tab loses nothing already received.
const wait = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

const db = new Promise((resolve, reject) => {
  const open = indexedDB.open('erg-link', 1);
  open.onupgradeneeded = () => {
    open.result.createObjectStore('workouts', { keyPath: 'id' });
    open.result.createObjectStore('rows', { keyPath: ['id', 's'] });
  };
  open.onsuccess = () => resolve(open.result);
  open.onerror = () => reject(open.error);
});

const range = (id) => IDBKeyRange.bound([id, 0], [id, Infinity]);

export async function save(meta, row) {
  const tx = (await db).transaction(['workouts', 'rows'], 'readwrite');
  tx.objectStore('workouts').put({ ...meta });
  if (row) tx.objectStore('rows').put({ ...row, id: meta.id });
  return new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = tx.onerror = () => reject(tx.error); });
}

export const list = async () => (await wait((await db).transaction('workouts').objectStore('workouts').getAll())).reverse();
export const rows = async (id) => wait((await db).transaction('rows').objectStore('rows').getAll(range(id)));

export async function remove(id) {
  const tx = (await db).transaction(['workouts', 'rows'], 'readwrite');
  tx.objectStore('workouts').delete(id);
  await wait(tx.objectStore('rows').delete(range(id)));
}
