/**
 * IndexedDB Promise API 封装 + 纯内存同构适配器（供单元测试与降级使用）
 */
import {
  DB_NAME,
  SCHEMA_VERSION,
  STORE_NAMES,
  getStoreSpec,
  normalizeRecord,
  applyMigrations,
} from './schema.js';

function reqToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB 请求失败'));
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB 事务失败'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB 事务已中止'));
  });
}

function buildKeyRange(rangeSpec) {
  if (rangeSpec === undefined || rangeSpec === null) return undefined;
  if (typeof IDBKeyRange !== 'undefined' && rangeSpec instanceof IDBKeyRange) {
    return rangeSpec;
  }
  if (typeof rangeSpec === 'object' && !Array.isArray(rangeSpec)) {
    const { lower, upper, lowerOpen = false, upperOpen = false } = rangeSpec;
    if (lower !== undefined && upper !== undefined) {
      return IDBKeyRange.bound(lower, upper, lowerOpen, upperOpen);
    }
    if (lower !== undefined) {
      return IDBKeyRange.lowerBound(lower, lowerOpen);
    }
    if (upper !== undefined) {
      return IDBKeyRange.upperBound(upper, upperOpen);
    }
  }
  return IDBKeyRange.only(rangeSpec);
}

function matchesRangeSpec(val, rangeSpec) {
  if (val === undefined || val === null) return false;
  if (rangeSpec === undefined || rangeSpec === null) return true;
  if (typeof rangeSpec === 'object' && !Array.isArray(rangeSpec)) {
    const { lower, upper, lowerOpen = false, upperOpen = false } = rangeSpec;
    if (lower !== undefined) {
      if (lowerOpen ? !(val > lower) : !(val >= lower)) return false;
    }
    if (upper !== undefined) {
      if (upperOpen ? !(val < upper) : !(val <= upper)) return false;
    }
    return true;
  }
  return val === rangeSpec;
}

function applyQueryTransforms(records, opts = {}) {
  let list = records.slice();
  if (typeof opts.filter === 'function') {
    list = list.filter(opts.filter);
  }
  if (opts.sort) {
    const sortKey = opts.sort;
    const dir = opts.desc ? -1 : 1;
    list.sort((a, b) => {
      if (typeof sortKey === 'function') return sortKey(a, b) * dir;
      const va = a?.[sortKey] ?? '';
      const vb = b?.[sortKey] ?? '';
      return va < vb ? -1 * dir : va > vb ? 1 * dir : 0;
    });
  }
  if (Number.isInteger(opts.limit) && opts.limit >= 0) {
    list = list.slice(0, opts.limit);
  }
  return list;
}

/**
 * 包装浏览器原生 IDBDatabase 实例为统一异步接口
 * @param {IDBDatabase} idb
 */
export function wrapIDB(idb) {
  return {
    isMemory: false,
    // 同一事务中按需读取快照并应用增量，不清空整表。回调必须同步。
    async changeRecords(read, write, plan) {
      const tx = idb.transaction([...new Set([...read,...write])], 'readwrite');
      const done = txDone(tx);
      try {
        const rows = Object.fromEntries(await Promise.all(read.map(async name =>
          [name, await reqToPromise(tx.objectStore(name).getAll())])));
        const changes = plan(rows);
        for (const [name, list] of Object.entries(changes.put || {})) {
          for (const row of list) tx.objectStore(name).put(normalizeRecord(name,row,{preserveTimestamps:true}));
        }
        for (const [name, keys] of Object.entries(changes.remove || {})) {
          for (const key of keys) tx.objectStore(name).delete(key);
        }
      } catch (error) {
        try { tx.abort(); } catch { /* 可能已经回滚 */ }
        await done.catch(()=>{}); throw error;
      }
      await done;
    },

    async get(storeName, key) {
      getStoreSpec(storeName);
      const tx = idb.transaction(storeName, 'readonly');
      const res = await reqToPromise(tx.objectStore(storeName).get(key));
      return res ? structuredClone(res) : undefined;
    },

    async getAll(storeName) {
      getStoreSpec(storeName);
      const tx = idb.transaction(storeName, 'readonly');
      const res = await reqToPromise(tx.objectStore(storeName).getAll());
      return structuredClone(res || []);
    },

    async getByIndex(storeName, indexName, rangeSpec) {
      const spec = getStoreSpec(storeName);
      if (!spec.indexes.some((i) => i.name === indexName)) {
        throw new Error(`数据表「${storeName}」未声明索引「${indexName}」。`);
      }
      const tx = idb.transaction(storeName, 'readonly');
      const index = tx.objectStore(storeName).index(indexName);
      const range = buildKeyRange(rangeSpec);
      const res = await reqToPromise(range !== undefined ? index.getAll(range) : index.getAll());
      return structuredClone(res || []);
    },

    async query(storeName, opts = {}) {
      let records;
      if (opts.index) {
        const range =
          opts.value !== undefined
            ? opts.value
            : opts.lower !== undefined || opts.upper !== undefined
              ? { lower: opts.lower, upper: opts.upper, lowerOpen: opts.lowerOpen, upperOpen: opts.upperOpen }
              : undefined;
        records = await this.getByIndex(storeName, opts.index, range);
      } else {
        records = await this.getAll(storeName);
      }
      return applyQueryTransforms(records, opts);
    },

    async count(storeName) {
      getStoreSpec(storeName);
      const tx = idb.transaction(storeName, 'readonly');
      return reqToPromise(tx.objectStore(storeName).count());
    },

    async put(storeName, record, opts = {}) {
      const spec = getStoreSpec(storeName);
      const tx = idb.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const key = record?.[spec.keyPath];
      const existing =
        key !== undefined && key !== null && key !== ''
          ? await reqToPromise(store.get(key))
          : null;
      const normalized = normalizeRecord(storeName, record, {
        existing,
        preserveTimestamps: Boolean(opts.preserveTimestamps),
        now: opts.now,
      });
      store.put(normalized);
      await txDone(tx);
      return structuredClone(normalized);
    },

    // 回调只做同步计算；读快照和写回在同一写事务内，跨标签也串行。
    async putComputed(storeName, compute, selection) {
      const spec = getStoreSpec(storeName);
      const tx = idb.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const request = selection ? store.index(selection.index).getAll(selection.value) : store.getAll();
      const rows = await reqToPromise(request);
      const record = compute(rows);
      const key = record[spec.keyPath];
      const existing = key == null ? null : rows.find(row => row[spec.keyPath] === key) ??
        (selection ? await reqToPromise(store.get(key)) : null);
      const saved = normalizeRecord(storeName, record, { existing });
      store.put(saved);
      await txDone(tx);
      return structuredClone(saved);
    },

    async putMany(storeName, records, opts = {}) {
      const spec = getStoreSpec(storeName);
      if (!Array.isArray(records)) {
        throw new Error('putMany 参数必须是记录数组。');
      }
      if (records.length === 0) return [];
      const tx = idb.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const saved = [];
      for (const rec of records) {
        const key = rec?.[spec.keyPath];
        const existing =
          !opts.preserveTimestamps && key !== undefined && key !== null && key !== ''
            ? await reqToPromise(store.get(key))
            : null;
        const normalized = normalizeRecord(storeName, rec, {
          existing,
          preserveTimestamps: Boolean(opts.preserveTimestamps),
          now: opts.now,
        });
        store.put(normalized);
        saved.push(normalized);
      }
      await txDone(tx);
      return structuredClone(saved);
    },

    async delete(storeName, key) {
      getStoreSpec(storeName);
      const tx = idb.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      await txDone(tx);
    },

    async clear(storeName) {
      getStoreSpec(storeName);
      const tx = idb.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).clear();
      await txDone(tx);
    },

    async clearAll() {
      const tx = idb.transaction(STORE_NAMES, 'readwrite');
      for (const name of STORE_NAMES) {
        tx.objectStore(name).clear();
      }
      await txDone(tx);
    },

    // 所有表同一事务提交。任一行写失败，旧数据与本机密钥均保持不变。
    async replaceStores(rowsByStore) {
      const names = Object.keys(rowsByStore);
      if (!names.length) return;
      const tx = idb.transaction(names, 'readwrite');
      const done = txDone(tx);
      try {
        for (const name of names) {
          const store = tx.objectStore(name);
          store.clear();
          for (const row of rowsByStore[name]) store.put(row);
        }
      } catch (error) {
        tx.abort();
        await done.catch(()=>{});
        throw error;
      }
      await done;
    },

    async exportAllStores() {
      const tx = idb.transaction(STORE_NAMES, 'readonly');
      const result = {};
      await Promise.all(
        STORE_NAMES.map(async (name) => {
          const rows = await reqToPromise(tx.objectStore(name).getAll());
          result[name] = structuredClone(rows || []);
        })
      );
      return result;
    },

    close() {
      idb.close();
    },
  };
}

/**
 * 纯内存同构数据库（与 wrapIDB 方法完全一致，用于 Node 单元测试或隐私模式兜底）
 */
export function createMemoryDB() {
  const buckets = new Map();
  for (const name of STORE_NAMES) {
    buckets.set(name, new Map());
  }

  return {
    isMemory: true,
    async changeRecords(read, write, plan) {
      const rows = Object.fromEntries(read.map(name=>[name,structuredClone([...buckets.get(name).values()])]));
      const changes = plan(rows);
      const copies = Object.fromEntries(write.map(name=>[name,new Map(buckets.get(name))]));
      for (const [name,list] of Object.entries(changes.put || {})) for (const row of list) {
        const normalized = normalizeRecord(name,row,{preserveTimestamps:true});
        copies[name].set(normalized[getStoreSpec(name).keyPath],structuredClone(normalized));
      }
      for (const [name,keys] of Object.entries(changes.remove || {})) for (const key of keys) copies[name].delete(key);
      for (const name of write) buckets.set(name,copies[name]);
    },

    async get(storeName, key) {
      getStoreSpec(storeName);
      const item = buckets.get(storeName).get(key);
      return item ? structuredClone(item) : undefined;
    },

    async getAll(storeName) {
      getStoreSpec(storeName);
      return Array.from(buckets.get(storeName).values(), (v) => structuredClone(v));
    },

    async getByIndex(storeName, indexName, rangeSpec) {
      const spec = getStoreSpec(storeName);
      const idxDef = spec.indexes.find((i) => i.name === indexName);
      if (!idxDef) {
        throw new Error(`数据表「${storeName}」未声明索引「${indexName}」。`);
      }
      const all = Array.from(buckets.get(storeName).values());
      return all
        .filter((row) => matchesRangeSpec(row[idxDef.keyPath], rangeSpec))
        .map((v) => structuredClone(v));
    },

    async query(storeName, opts = {}) {
      let records;
      if (opts.index) {
        const range =
          opts.value !== undefined
            ? opts.value
            : opts.lower !== undefined || opts.upper !== undefined
              ? { lower: opts.lower, upper: opts.upper, lowerOpen: opts.lowerOpen, upperOpen: opts.upperOpen }
              : undefined;
        records = await this.getByIndex(storeName, opts.index, range);
      } else {
        records = await this.getAll(storeName);
      }
      return applyQueryTransforms(records, opts);
    },

    async count(storeName) {
      getStoreSpec(storeName);
      return buckets.get(storeName).size;
    },

    async put(storeName, record, opts = {}) {
      const spec = getStoreSpec(storeName);
      const map = buckets.get(storeName);
      const key = record?.[spec.keyPath];
      const existing = key !== undefined ? map.get(key) || null : null;
      const normalized = normalizeRecord(storeName, record, {
        existing,
        preserveTimestamps: Boolean(opts.preserveTimestamps),
        now: opts.now,
      });
      map.set(normalized[spec.keyPath], structuredClone(normalized));
      return structuredClone(normalized);
    },

    async putComputed(storeName, compute, selection) {
      const rows = Array.from(buckets.get(storeName).values())
        .filter(row => !selection || row[selection.index] === selection.value)
        .map(row => structuredClone(row));
      return this.put(storeName, compute(rows));
    },

    async putMany(storeName, records, opts = {}) {
      if (!Array.isArray(records)) {
        throw new Error('putMany 参数必须是记录数组。');
      }
      const saved = [];
      for (const rec of records) {
        saved.push(await this.put(storeName, rec, opts));
      }
      return saved;
    },

    async delete(storeName, key) {
      getStoreSpec(storeName);
      buckets.get(storeName).delete(key);
    },

    async clear(storeName) {
      getStoreSpec(storeName);
      buckets.get(storeName).clear();
    },

    async clearAll() {
      for (const map of buckets.values()) {
        map.clear();
      }
    },

    async replaceStores(rowsByStore) {
      const replacements = Object.entries(rowsByStore).map(([name,rows]) => [name,
        new Map(rows.map(row=>[row[getStoreSpec(name).keyPath],structuredClone(row)]))]);
      for (const [name,map] of replacements) buckets.set(name,map);
    },

    async exportAllStores() {
      const result = {};
      for (const name of STORE_NAMES) {
        result[name] = await this.getAll(name);
      }
      return result;
    },

    close() {},
  };
}

let cachedDBPromise = null;

/**
 * 打开成长台数据库（默认单例缓存）
 * @param {{ dbName?: string, fresh?: boolean }} [opts]
 */
export function openDB(opts = {}) {
  const { dbName = DB_NAME, fresh = false } = opts;
  if (!fresh && cachedDBPromise && dbName === DB_NAME) {
    return cachedDBPromise;
  }

  const promise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      resolve(createMemoryDB());
      return;
    }

    const request = indexedDB.open(dbName, SCHEMA_VERSION);
    request.onupgradeneeded = (event) => {
      const idb = request.result;
      applyMigrations(idb, event.oldVersion, event.newVersion, request.transaction);
      // 只给全新数据库首周缓冲，不延后旧库已有的备份提醒。
      if (event.oldVersion === 0) {
        const now = new Date().toISOString();
        request.transaction.objectStore('settings').put(normalizeRecord('settings', { key: 'app.firstUseAt', value: now }, { now }));
      }
    };
    request.onsuccess = () => {
      const idb = request.result;
      idb.onversionchange = () => {
        idb.close();
        if (dbName === DB_NAME) cachedDBPromise = null;
      };
      resolve(wrapIDB(idb));
    };
    request.onerror = () => {
      reject(request.error || new Error('打开本地 IndexedDB 数据库失败'));
    };
  });

  if (!fresh && dbName === DB_NAME) {
    cachedDBPromise = promise;
  }
  return promise;
}

/**
 * 创建绑定到 db.settings 表的轻量读写助手（供 ctx.settings 使用）
 * @param {ReturnType<typeof wrapIDB>} db
 * @param {{ onChange?: (key: string, value: any) => void }} [hooks]
 */
export function createSettingsHelper(db, hooks = {}) {
  return {
    async get(key, defaultValue = undefined) {
      const row = await db.get('settings', key);
      return row && 'value' in row ? row.value : defaultValue;
    },
    async set(key, value) {
      const saved = await db.put('settings', { key, value });
      if (typeof hooks.onChange === 'function') {
        hooks.onChange(key, value);
      }
      return saved.value;
    },
    async getAll() {
      const rows = await db.getAll('settings');
      const map = {};
      for (const row of rows) {
        map[row.key] = row.value;
      }
      return map;
    },
    async remove(key) {
      await db.delete('settings', key);
      if (typeof hooks.onChange === 'function') {
        hooks.onChange(key, undefined);
      }
    },
  };
}

/**
 * 请求浏览器持久化存储并读取当前存储配额状态
 */
export async function requestPersistentStorage() {
  const storage = globalThis.navigator?.storage;
  if (!storage) {
    return { supported: false, persisted: false, usage: null, quota: null };
  }
  let persisted = false;
  try {
    if (typeof storage.persisted === 'function') {
      persisted = await storage.persisted();
    }
    if (!persisted && typeof storage.persist === 'function') {
      persisted = await storage.persist();
    }
  } catch {
    // 忽略部分浏览器权限异常
  }
  return getStorageEstimate(persisted);
}

/**
 * 读取当前存储用量与持久化状态（不主动触发权限弹窗）
 * @param {boolean} [knownPersisted]
 */
export async function getStorageEstimate(knownPersisted) {
  const storage = globalThis.navigator?.storage;
  if (!storage) {
    return { supported: false, persisted: false, usage: null, quota: null };
  }
  let persisted = Boolean(knownPersisted);
  if (knownPersisted === undefined && typeof storage.persisted === 'function') {
    try {
      persisted = await storage.persisted();
    } catch {
      persisted = false;
    }
  }
  let usage = null;
  let quota = null;
  if (typeof storage.estimate === 'function') {
    try {
      const est = await storage.estimate();
      usage = typeof est.usage === 'number' ? est.usage : null;
      quota = typeof est.quota === 'number' ? est.quota : null;
    } catch {
      // 忽略配额查询异常
    }
  }
  return { supported: true, persisted, usage, quota };
}
