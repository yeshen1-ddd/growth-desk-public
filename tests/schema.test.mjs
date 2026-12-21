import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCHEMA_VERSION,
  STORES,
  STORE_NAMES,
  normalizeRecord,
  getStoreSpec,
} from '../src/core/schema.js';
import { createMemoryDB } from '../src/core/db.js';

const EXPECTED_SCHEMA = {
  settings: { keyPath: 'key', indexes: [] },
  foods: { keyPath: 'id', indexes: ['name'] },
  meals: { keyPath: 'id', indexes: ['date'] },
  mealTemplates: { keyPath: 'id', indexes: ['name'] },
  bodyMetrics: { keyPath: 'id', indexes: ['date'] },
  supplements: { keyPath: 'id', indexes: [] },
  supplementLogs: { keyPath: 'id', indexes: ['date'] },
  trainingDays: { keyPath: 'id', indexes: ['date'] },
  sleepLogs: { keyPath: 'id', indexes: ['date'] },
  applications: { keyPath: 'id', indexes: ['status', 'nextFollowUp'] },
  companies: { keyPath: 'id', indexes: ['name'] },
  jdReports: { keyPath: 'id', indexes: ['applicationId'] },
  focusSessions: { keyPath: 'id', indexes: ['date'] },
  decisions: { keyPath: 'id', indexes: ['createdAt'] },
  reviews: { keyPath: 'id', indexes: ['periodEnd'] },
  notes: { keyPath: 'id', indexes: ['createdAt'] },
  planPacks: { keyPath: 'id', indexes: ['periodStart'] },
  measurements: { keyPath: 'id', indexes: ['date'] },
  sidePosts: { keyPath: 'id', indexes: ['publishDate'] },
};

test('Schema 完整性：19 张表名称、主键与索引与任务规范完全一致', () => {
  assert.equal(SCHEMA_VERSION, 2);
  assert.equal(STORE_NAMES.length, 19);
  assert.deepEqual([...STORE_NAMES].sort(), Object.keys(EXPECTED_SCHEMA).sort());

  for (const [storeName, expected] of Object.entries(EXPECTED_SCHEMA)) {
    const spec = STORES[storeName];
    assert.ok(spec, `缺少数据表声明: ${storeName}`);
    assert.equal(spec.keyPath, expected.keyPath, `${storeName} 主键不符`);
    assert.deepEqual(
      spec.indexes.map((i) => i.name),
      expected.indexes,
      `${storeName} 索引列表不符`
    );
  }

  assert.throws(() => getStoreSpec('nonExistentStore'), /未知的数据表/);
});

test('normalizeRecord 自动填充 id、createdAt、updatedAt，更新时保留原 createdAt', () => {
  const t1 = '2026-11-20T10:00:00.000Z';
  const t2 = '2026-11-25T10:00:00.000Z';

  const created = normalizeRecord('meals', { date: '2026-11-20', protein: 35 }, { now: t1 });
  assert.ok(typeof created.id === 'string' && created.id.startsWith('meals_'));
  assert.equal(created.createdAt, t1);
  assert.equal(created.updatedAt, t1);

  const updated = normalizeRecord(
    'meals',
    { id: created.id, date: '2026-11-20', protein: 42 },
    { existing: created, now: t2 }
  );
  assert.equal(updated.id, created.id);
  assert.equal(updated.createdAt, t1);
  assert.equal(updated.updatedAt, t2);

  // settings 表缺少 key 时报中文错误
  assert.throws(() => normalizeRecord('settings', { value: 1 }), /缺少有效主键「key」/);
});

test('内存数据库同构接口：增删改查、索引过滤与范围查询正确', async () => {
  const db = createMemoryDB();
  await db.putMany('meals', [
    { id: 'm1', date: '2026-11-23', protein: 30 },
    { id: 'm2', date: '2026-11-24', protein: 45 },
    { id: 'm3', date: '2026-11-25', protein: 50 },
  ]);

  assert.equal(await db.count('meals'), 3);
  const exact = await db.getByIndex('meals', 'date', '2026-11-24');
  assert.equal(exact.length, 1);
  assert.equal(exact[0].id, 'm2');

  const ranged = await db.query('meals', {
    index: 'date',
    lower: '2026-11-24',
    upper: '2026-11-25',
    sort: 'protein',
    desc: true,
  });
  assert.deepEqual(ranged.map((r) => r.id), ['m3', 'm2']);
});
