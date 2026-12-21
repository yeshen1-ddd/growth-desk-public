/**
 * 成长台 IndexedDB 全局存储表与索引声明、版本号与迁移函数
 * 所有模块共用此 schema，模块不得私自修改表结构。
 */
import { uid } from './ids.js';
import { nowISO } from './date.js';

export const APP_ID = 'growth-desk';
export const APP_NAME = '成长台';
export const APP_VERSION = '1.0.0';
export const DB_NAME = 'growth-desk-db';
export const SCHEMA_VERSION = 2;

/**
 * 全部 19 张数据表声明（v2 新增 planPacks、measurements、sidePosts）
 * 每条记录统一包含 createdAt、updatedAt（ISO 字符串）
 */
export const STORES = Object.freeze({
  settings: {
    name: 'settings',
    keyPath: 'key',
    indexes: [],
    module: 'settings',
    description: '键值设置',
  },
  foods: {
    name: 'foods',
    keyPath: 'id',
    indexes: [{ name: 'name', keyPath: 'name', unique: false }],
    module: 'diet',
    description: '食物库',
  },
  meals: {
    name: 'meals',
    keyPath: 'id',
    indexes: [{ name: 'date', keyPath: 'date', unique: false }],
    module: 'diet',
    description: '每条饮食记录',
  },
  mealTemplates: {
    name: 'mealTemplates',
    keyPath: 'id',
    indexes: [{ name: 'name', keyPath: 'name', unique: false }],
    module: 'diet',
    description: '常吃的饮食组合',
  },
  bodyMetrics: {
    name: 'bodyMetrics',
    keyPath: 'id',
    indexes: [{ name: 'date', keyPath: 'date', unique: false }],
    module: 'body',
    description: '体重、体脂、骨骼肌、围度等',
  },
  supplements: {
    name: 'supplements',
    keyPath: 'id',
    indexes: [],
    module: 'body',
    description: '补剂清单与服用规则',
  },
  supplementLogs: {
    name: 'supplementLogs',
    keyPath: 'id',
    indexes: [{ name: 'date', keyPath: 'date', unique: false }],
    module: 'body',
    description: '补剂打勾记录',
  },
  trainingDays: {
    name: 'trainingDays',
    keyPath: 'id',
    indexes: [{ name: 'date', keyPath: 'date', unique: false }],
    module: 'body',
    description: '训练日标记',
  },
  sleepLogs: {
    name: 'sleepLogs',
    keyPath: 'id',
    indexes: [{ name: 'date', keyPath: 'date', unique: false }],
    module: 'body',
    description: '睡眠记录（可选使用）',
  },
  applications: {
    name: 'applications',
    keyPath: 'id',
    indexes: [
      { name: 'status', keyPath: 'status', unique: false },
      { name: 'nextFollowUp', keyPath: 'nextFollowUp', unique: false },
    ],
    module: 'career',
    description: '求职投递记录',
  },
  companies: {
    name: 'companies',
    keyPath: 'id',
    indexes: [{ name: 'name', keyPath: 'name', unique: false }],
    module: 'career',
    description: '公司库',
  },
  jdReports: {
    name: 'jdReports',
    keyPath: 'id',
    indexes: [{ name: 'applicationId', keyPath: 'applicationId', unique: false }],
    module: 'career',
    description: 'JD 分析结果',
  },
  focusSessions: {
    name: 'focusSessions',
    keyPath: 'id',
    indexes: [{ name: 'date', keyPath: 'date', unique: false }],
    module: 'growth',
    description: '启动/专注记录',
  },
  decisions: {
    name: 'decisions',
    keyPath: 'id',
    indexes: [{ name: 'createdAt', keyPath: 'createdAt', unique: false }],
    module: 'growth',
    description: '决策日志',
  },
  reviews: {
    name: 'reviews',
    keyPath: 'id',
    indexes: [{ name: 'periodEnd', keyPath: 'periodEnd', unique: false }],
    module: 'growth',
    description: '周复盘 / 21 天复盘',
  },
  notes: {
    name: 'notes',
    keyPath: 'id',
    indexes: [{ name: 'createdAt', keyPath: 'createdAt', unique: false }],
    module: 'growth',
    description: '随手记',
  },
  planPacks: {
    name: 'planPacks',
    keyPath: 'id',
    indexes: [{ name: 'periodStart', keyPath: 'periodStart', unique: false }],
    module: 'settings',
    description: '计划包历史版本（每次导入一条，按 period 与 version 决定生效）',
  },
  measurements: {
    name: 'measurements',
    keyPath: 'id',
    indexes: [{ name: 'date', keyPath: 'date', unique: false }],
    module: 'body',
    description: '围度记录（腰围、胸围、上臂，可附压缩照片）',
  },
  sidePosts: {
    name: 'sidePosts',
    keyPath: 'id',
    indexes: [{ name: 'publishDate', keyPath: 'publishDate', unique: false }],
    module: 'growth',
    description: '副业笔记（小红书）与 24/72 小时数据',
  },
});

export const STORE_NAMES = Object.freeze(Object.keys(STORES));

/**
 * 获取某张表的 schema 定义，不存在则抛出中文错误
 * @param {string} storeName
 */
export function getStoreSpec(storeName) {
  const spec = STORES[storeName];
  if (!spec) {
    throw new Error(`未知的数据表「${storeName}」，请检查 core/schema.js 声明。`);
  }
  return spec;
}

/**
 * 规范化待写入记录：自动补齐 id（主键为 id 时）以及 createdAt / updatedAt
 * @param {string} storeName
 * @param {Record<string, any>} record
 * @param {{ existing?: Record<string, any> | null, preserveTimestamps?: boolean, now?: string }} [opts]
 * @returns {Record<string, any>}
 */
export function normalizeRecord(storeName, record, opts = {}) {
  const spec = getStoreSpec(storeName);
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw new Error(`写入数据表「${storeName}」的记录必须是对象。`);
  }

  const { existing = null, preserveTimestamps = false, now = nowISO() } = opts;
  const copy = { ...record };

  if (spec.keyPath === 'id') {
    if (typeof copy.id !== 'string' || !copy.id.trim()) {
      copy.id = uid(storeName);
    }
  } else if (typeof copy[spec.keyPath] !== 'string' || !copy[spec.keyPath].trim()) {
    throw new Error(`数据表「${storeName}」记录缺少有效主键「${spec.keyPath}」。`);
  }

  const validCreated =
    (preserveTimestamps && typeof copy.createdAt === 'string' && copy.createdAt) ||
    (existing && typeof existing.createdAt === 'string' && existing.createdAt) ||
    (typeof copy.createdAt === 'string' && copy.createdAt) ||
    now;

  const validUpdated =
    preserveTimestamps && typeof copy.updatedAt === 'string' && copy.updatedAt
      ? copy.updatedAt
      : now;

  copy.createdAt = validCreated;
  copy.updatedAt = validUpdated;
  return copy;
}

/**
 * 版本迁移表：每次升级 SCHEMA_VERSION 时新增对应版本的迁移函数
 */
export const MIGRATIONS = {
  1(idb, transaction) {
    ensureAllStoresAndIndexes(idb, transaction);
  },
  // v2：只新增 planPacks、measurements、sidePosts 三张表，旧数据原样保留
  2(idb, transaction) {
    ensureAllStoresAndIndexes(idb, transaction);
  },
};

/**
 * 幂等确保全部声明的表和索引均存在
 * @param {IDBDatabase} idb
 * @param {IDBTransaction | null} transaction
 */
export function ensureAllStoresAndIndexes(idb, transaction) {
  for (const spec of Object.values(STORES)) {
    let store;
    if (!idb.objectStoreNames.contains(spec.name)) {
      store = idb.createObjectStore(spec.name, { keyPath: spec.keyPath });
    } else if (transaction) {
      store = transaction.objectStore(spec.name);
    }
    if (store) {
      for (const idx of spec.indexes) {
        if (!store.indexNames.contains(idx.name)) {
          store.createIndex(idx.name, idx.keyPath, { unique: Boolean(idx.unique) });
        }
      }
    }
  }
}

/**
 * 执行从 oldVersion 到 newVersion 的数据库迁移
 * @param {IDBDatabase} idb
 * @param {number} oldVersion
 * @param {number} newVersion
 * @param {IDBTransaction | null} transaction
 */
export function applyMigrations(idb, oldVersion, newVersion, transaction) {
  const start = Math.max(1, (oldVersion || 0) + 1);
  const target = newVersion || SCHEMA_VERSION;
  for (let v = start; v <= target; v++) {
    if (typeof MIGRATIONS[v] === 'function') {
      MIGRATIONS[v](idb, transaction);
    }
  }
  ensureAllStoresAndIndexes(idb, transaction);
}
