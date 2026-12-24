// Small storage shared by the page and the service worker. localStorage is not
// available to a service worker, so this uses IndexedDB.

function open() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('uni-tasks', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('values');
      request.result.createObjectStore('outbox', { autoIncrement: true });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run(store, mode, work) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(store, mode);
      const request = work(transaction.objectStore(store));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export const get = (name) => run('values', 'readonly', (store) => store.get(name));
export const set = (name, value) => run('values', 'readwrite', (store) => store.put(value, name));
export const remove = (name) => run('values', 'readwrite', (store) => store.delete(name));

export const queueAnswer = (answer) => run('outbox', 'readwrite', (store) => store.add(answer));
export const clearOutbox = () => run('outbox', 'readwrite', (store) => store.clear());
const firstKey = () => run('outbox', 'readonly', (store) => store.getKey(IDBKeyRange.lowerBound(0)));

// Sends waiting answers in order. Stops when there is no connection and tries
// again next time. The lock keeps the page and the service worker from sending
// the same answer at once.
export function flushOutbox(send) {
  return navigator.locks.request('outbox', async () => {
    let state = null;
    for (;;) {
      const key = await firstKey();
      if (key === undefined) return state;
      const answer = await run('outbox', 'readonly', (store) => store.get(key));
      try {
        state = await send('answer', answer);
      } catch (error) {
        // Dropped only when the script turned this answer down, for example
        // because the task was removed. Anything else may work next time.
        if (error.code !== 'refused' && error.code !== 'gone') throw error;
      }
      await run('outbox', 'readwrite', (store) => store.delete(key));
    }
  });
}
