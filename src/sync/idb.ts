/** Tiny IndexedDB key-value wrapper with an in-memory fallback (private mode, etc.). */
export interface KV {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  clear(): Promise<void>;
}

function memoryKV(): KV {
  const m = new Map<string, unknown>();
  return {
    get: async <T>(k: string) => m.get(k) as T | undefined,
    set: async (k, v) => void m.set(k, v),
    clear: async () => m.clear(),
  };
}

export function openKV(name: string): Promise<KV> {
  return new Promise((resolve) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(name, 1);
    } catch {
      resolve(memoryKV());
      return;
    }
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onerror = () => resolve(memoryKV());
    req.onsuccess = () => {
      const db = req.result;
      const run = <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest) =>
        new Promise<T>((res, rej) => {
          const r = fn(db.transaction('kv', mode).objectStore('kv'));
          r.onsuccess = () => res(r.result as T);
          r.onerror = () => rej(r.error);
        });
      resolve({
        get: <T>(k: string) => run<T | undefined>('readonly', (s) => s.get(k)),
        set: (k, v) => run<void>('readwrite', (s) => s.put(v, k)).then(() => undefined),
        clear: () => run<void>('readwrite', (s) => s.clear()).then(() => undefined),
      });
    };
  });
}
