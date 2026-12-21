import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryDB } from '../../../core/db.js';
import {
  HEALTH_SOURCE,
  parseHealthText,
  planHealthImport,
  applyHealthPlan,
  loadHealthExisting,
  formatHealthValue,
  formatHealthSleep,
} from '../health-logic.js';

const TODAY = '2026-12-03';

const NIGHT = [
  'sleep|2026-12-01 23:20|2026-12-02 06:55|InBed|',
  'sleep|2026-12-01 23:40|2026-12-02 01:10|Core|',
  'sleep|2026-12-02 01:10|2026-12-02 02:00|Deep|',
  'sleep|2026-12-02 02:00|2026-12-02 02:15|Awake|',
  'sleep|2026-12-02 02:15|2026-12-02 04:30|REM|',
  'sleep|2026-12-02 04:30|2026-12-02 06:50|Core|',
];

/**
 * 两天的完整数据。体重行（两条）会被识别，但体重以 openGym 为准，不导入；
 * 12-02 有五项可导入（体脂率、瘦体重、睡眠、静息心率、步数），12-01 有一项（步数）。
 */
const FULL_TEXT = [
  'weight|2026-12-02 07:05|2026-12-02 07:05|72.5|kg',
  'bodyFat|2026-12-02 07:05|2026-12-02 07:05|0.185|',
  'leanMass|2026-12-02 07:05|2026-12-02 07:05|59.1|kg',
  'restingHr|2026-12-02 00:00|2026-12-02 00:00|58|count/min',
  'steps|2026-12-02 00:00|2026-12-02 23:59|9102|count',
  'steps|2026-12-01 00:00|2026-12-01 23:59|8432|count',
  'weight|2026-12-01 07:20|2026-12-01 07:20|72.9|kg',
  ...NIGHT,
].join('\n');

const parse = (text) => parseHealthText(text, { today: TODAY });

/** 读库 → 生成计划（界面预览与确认写入时各做一次） */
async function planFrom(db, text) {
  const parsed = parse(text);
  const existing = await loadHealthExisting(db, parsed);
  return planHealthImport(parsed, existing);
}

async function importText(db, text) {
  const plan = await planFrom(db, text);
  const result = await applyHealthPlan(db, plan);
  return { plan, result };
}

const metricsRows = (db) => db.getAll('bodyMetrics');
const sleepRows = (db) => db.getAll('sleepLogs');

test('展示文案：数值带单位，步数带千分位，睡眠写清入睡起床与时长', () => {
  assert.equal(formatHealthValue('leanMass', 59.1), '59.1 kg');
  assert.equal(formatHealthValue('leanMass', 59.65), '59.65 kg');
  assert.equal(formatHealthValue('leanMass', 58), '58.0 kg', '整数也保留 1 位小数，与身体页其他数字一致');
  assert.equal(formatHealthValue('bodyFat', 18.5), '18.5 %');
  assert.equal(formatHealthValue('bodyFat', 18), '18.0 %');
  assert.equal(formatHealthValue('restingHr', 58), '58 次/分');
  assert.equal(formatHealthValue('steps', 9102), '9,102 步');
  assert.equal(
    formatHealthSleep({ sleepTime: '23:40', wakeTime: '06:50', durationMinutes: 415 }),
    '23:40 入睡 → 06:50 起床 · 6 小时 55 分'
  );
});

test('空库预览：按日期从新到旧分组，可导入的全部标为「新增」，睡眠归到起床日', async () => {
  const db = createMemoryDB();
  const plan = await planFrom(db, FULL_TEXT);
  assert.deepEqual(plan.days.map((d) => d.date), ['2026-12-02', '2026-12-01']);
  assert.deepEqual(plan.counts, { new: 6, update: 0, skip: 0 });
  assert.equal(plan.writable, 6);

  const day2 = plan.days[0];
  assert.deepEqual(day2.items.map((i) => i.key), ['bodyFat', 'leanMass', 'sleep', 'restingHr', 'steps']);
  assert.deepEqual(day2.items.map((i) => i.status), Array(5).fill('new'));
  assert.deepEqual(day2.items.map((i) => i.text), [
    '18.5 %',
    '59.1 kg',
    '23:40 入睡 → 06:50 起床 · 6 小时 55 分',
    '58 次/分',
    '9,102 步',
  ]);
  assert.deepEqual(plan.days[1].items.map((i) => i.key), ['steps']);
});

test('体重以 openGym 为准：体重行照常解析并计数，但不出现在预览分组里，也不会被写入', async () => {
  const db = createMemoryDB();
  const plan = await planFrom(db, FULL_TEXT);
  assert.equal(plan.ignored.weight, 2, '两条体重行被识别后跳过');
  assert.ok(plan.days.every((d) => d.items.every((i) => i.key !== 'weight')));
  assert.ok(plan.writes.bodyMetrics.every((w) => !('weight' in w.fields)));

  await applyHealthPlan(db, plan);
  const rows = await metricsRows(db);
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => !('weight' in r)), '写入的记录里没有体重字段');
});

test('只有体重行：没有可导入的内容（不是坏数据），写库为零', async () => {
  const db = createMemoryDB();
  const text = [
    'weight|2026-12-02 07:05|2026-12-02 07:05|72.5|kg',
    'weight|2026-12-01 07:20|2026-12-01 07:20|145|斤',
    'weight|2026-12-01 07:30|2026-12-01 07:30|5|kg', // 不合理的体重仍算坏行
  ].join('\n');
  const { plan, result } = await importText(db, text);
  assert.deepEqual(plan.days, []);
  assert.deepEqual(plan.counts, { new: 0, update: 0, skip: 0 });
  assert.equal(plan.writable, 0);
  assert.equal(plan.ignored.weight, 2);
  assert.equal(plan.bad.length, 1);
  assert.deepEqual(result, { added: 0, updated: 0, skipped: 0 });
  assert.equal(await db.count('bodyMetrics'), 0);
});

test('确认导入：每天只生成一条「苹果健康」体征记录和至多一条睡眠记录，来源均为苹果健康', async () => {
  const db = createMemoryDB();
  const { result } = await importText(db, FULL_TEXT);
  assert.deepEqual(result, { added: 6, updated: 0, skipped: 0 });

  const rows = (await metricsRows(db)).sort((a, b) => (a.date < b.date ? -1 : 1));
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => r.date), ['2026-12-01', '2026-12-02']);
  for (const row of rows) {
    assert.equal(row.source, HEALTH_SOURCE);
    assert.ok(row.id && row.createdAt && row.updatedAt);
  }
  assert.equal(rows[1].bodyFat, 18.5);
  assert.equal(rows[1].leanMass, 59.1);
  assert.equal(rows[1].restingHr, 58);
  assert.equal(rows[1].steps, 9102);
  assert.equal(rows[0].steps, 8432);

  const sleeps = await sleepRows(db);
  assert.equal(sleeps.length, 1);
  assert.equal(sleeps[0].date, '2026-12-02', '睡眠按起床日归属');
  assert.equal(sleeps[0].sleepTime, '23:40');
  assert.equal(sleeps[0].wakeTime, '06:50');
  assert.equal(sleeps[0].durationMinutes, 415);
  assert.equal(sleeps[0].source, HEALTH_SOURCE);
});

test('重复导入同一份数据：全部标为「跳过」，不新增、不改动任何记录（连修改时间都不变）', async () => {
  const db = createMemoryDB();
  await importText(db, FULL_TEXT);
  const before = JSON.stringify(await db.exportAllStores());

  const plan = await planFrom(db, FULL_TEXT);
  assert.deepEqual(plan.counts, { new: 0, update: 0, skip: 6 });
  assert.equal(plan.writable, 0);
  assert.deepEqual(plan.writes, { bodyMetrics: [], sleepLogs: [] });
  assert.ok(plan.days.every((d) => d.items.every((i) => i.status === 'skip' && i.reason === '已导入过')));

  const { result } = await importText(db, FULL_TEXT);
  assert.deepEqual(result, { added: 0, updated: 0, skipped: 0 });
  assert.equal(JSON.stringify(await db.exportAllStores()), before);
});

test('补充导入：同一天后来才有的指标并入同一条记录，不产生第二条', async () => {
  const db = createMemoryDB();
  await importText(db, 'bodyFat|2026-12-02 07:05|2026-12-02 07:05|18.5|%');
  const first = (await metricsRows(db))[0];

  const { plan, result } = await importText(
    db,
    ['bodyFat|2026-12-02 07:05|2026-12-02 07:05|18.5|%', 'leanMass|2026-12-02 07:05|2026-12-02 07:05|59.1|kg'].join('\n')
  );
  assert.deepEqual(plan.days[0].items.map((i) => [i.key, i.status]), [['bodyFat', 'skip'], ['leanMass', 'new']]);
  assert.deepEqual(result, { added: 1, updated: 0, skipped: 0 });

  const rows = await metricsRows(db);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, first.id, '沿用原记录');
  assert.equal(rows[0].createdAt, first.createdAt);
  assert.equal(rows[0].bodyFat, 18.5);
  assert.equal(rows[0].leanMass, 59.1);
});

test('同一天已导入的体脂率等不会被不同的数值覆盖（保留原值并说明）', async () => {
  const db = createMemoryDB();
  await importText(db, 'bodyFat|2026-12-02 07:05|2026-12-02 07:05|18.5|%');
  const { plan, result } = await importText(db, 'bodyFat|2026-12-02 07:05|2026-12-02 07:05|18.1|%');
  const item = plan.days[0].items[0];
  assert.equal(item.status, 'skip');
  assert.equal(item.reason, '已有 18.5 %，保留原值');
  assert.deepEqual(result, { added: 0, updated: 0, skipped: 0 });
  assert.equal((await metricsRows(db))[0].bodyFat, 18.5);
});

test('步数只增不减：当天后来导入的更大才更新，更小或相同则保留', async () => {
  const db = createMemoryDB();
  const line = (n) => `steps|2026-12-02 00:00|2026-12-02 23:59|${n}|count`;
  await importText(db, line(6000));

  const grow = await importText(db, line(9102));
  assert.equal(grow.plan.days[0].items[0].status, 'update');
  assert.equal(grow.plan.days[0].items[0].reason, '6,000 步 → 9,102 步');
  assert.deepEqual(grow.result, { added: 0, updated: 1, skipped: 0 });
  assert.equal((await metricsRows(db))[0].steps, 9102);
  assert.equal((await metricsRows(db)).length, 1);

  const smaller = await importText(db, line(8000));
  assert.equal(smaller.plan.days[0].items[0].status, 'skip');
  assert.match(smaller.plan.days[0].items[0].reason, /更大/);
  assert.equal((await metricsRows(db))[0].steps, 9102);
});

test('手动记录不受影响：同一天手动体脂率与导入体脂率分别保存，预览会提示当天已有手动记录', async () => {
  const db = createMemoryDB();
  const manual = await db.put('bodyMetrics', { date: '2026-12-02', weight: 72.1, bodyFat: 18, note: '手动' });
  const { plan } = await importText(db, 'bodyFat|2026-12-02 07:05|2026-12-02 07:05|18.5|%');
  const item = plan.days[0].items[0];
  assert.equal(item.status, 'new');
  assert.match(item.hint, /手动记录.*18\.0 %/);

  const rows = await metricsRows(db);
  assert.equal(rows.length, 2);
  assert.deepEqual(await db.get('bodyMetrics', manual.id), manual, '手动记录（含手动体重）原样保留');
  const imported = rows.find((r) => r.source === HEALTH_SOURCE);
  assert.equal(imported.bodyFat, 18.5);
  assert.notEqual(imported.id, manual.id);
});

test('睡眠去重：当天已有手动记录则跳过；已导入的相同记录跳过；更长的一版才更新', async () => {
  const db = createMemoryDB();
  const manual = await db.put('sleepLogs', { date: '2026-12-02', sleepTime: '00:10', wakeTime: '07:30', durationMinutes: 440 });
  const skipManual = await importText(db, NIGHT.join('\n'));
  assert.equal(skipManual.plan.days[0].items[0].status, 'skip');
  assert.match(skipManual.plan.days[0].items[0].reason, /手动/);
  assert.deepEqual(await sleepRows(db), [manual]);

  const db2 = createMemoryDB();
  await importText(db2, NIGHT.join('\n'));
  const again = await importText(db2, NIGHT.join('\n'));
  assert.equal(again.plan.days[0].items[0].status, 'skip');
  assert.equal(again.plan.days[0].items[0].reason, '已导入过');

  // 第一次导入时手表还没同步完整晚（只到 04:30），之后同步完整
  const db3 = createMemoryDB();
  await importText(db3, NIGHT.slice(0, 5).join('\n'));
  assert.equal((await sleepRows(db3))[0].wakeTime, '04:30');
  const full = await importText(db3, NIGHT.join('\n'));
  assert.equal(full.plan.days[0].items[0].status, 'update');
  assert.deepEqual(full.result, { added: 0, updated: 1, skipped: 0 });
  const rows3 = await sleepRows(db3);
  assert.equal(rows3.length, 1);
  assert.equal(rows3[0].wakeTime, '06:50');
  assert.equal(rows3[0].durationMinutes, 415);

  // 反过来：已有更长的，较短的不覆盖
  const shorter = await importText(db3, NIGHT.slice(0, 5).join('\n'));
  assert.equal(shorter.plan.days[0].items[0].status, 'skip');
  assert.equal((await sleepRows(db3))[0].wakeTime, '06:50');
});

test('同时点两次确认也不会出现重复记录（写入在同一事务里复核）', async () => {
  const db = createMemoryDB();
  const plan = await planFrom(db, FULL_TEXT);
  const [a, b] = await Promise.all([applyHealthPlan(db, plan), applyHealthPlan(db, plan)]);
  assert.equal((await metricsRows(db)).length, 2);
  assert.equal((await sleepRows(db)).length, 1);
  assert.equal(a.added + b.added, 6, '合计只写入 6 项');
  assert.equal(a.skipped + b.skipped, 6, '另一次的 6 项在复核时发现已写入而跳过');
});

test('计划附带坏行、重复行、被忽略的小睡与体重条数统计，供界面提示', async () => {
  const db = createMemoryDB();
  const text = [
    FULL_TEXT,
    'weight|2026-12-02 07:05|2026-12-02 07:05|72.5|kg', // 完全相同的重复行
    '这是一行坏数据',
    'sleep|2026-12-02 13:00|2026-12-02 13:40|Core|',
  ].join('\n');
  const plan = await planFrom(db, text);
  assert.equal(plan.bad.length, 1);
  assert.equal(plan.bad[0].text, '这是一行坏数据');
  assert.equal(plan.stats.duplicates, 1);
  assert.equal(plan.ignored.short, 1);
  assert.equal(plan.ignored.weight, 2, '重复的那行只算一次');
  assert.equal(plan.counts.new, 6);
});

test('没有任何可导入的行：计划为空', async () => {
  const db = createMemoryDB();
  const plan = await planFrom(db, '随便一段文字');
  assert.deepEqual(plan.days, []);
  assert.deepEqual(plan.counts, { new: 0, update: 0, skip: 0 });
  assert.equal(plan.writable, 0);
  assert.equal(plan.ignored.weight, 0);
  assert.equal(plan.bad.length, 1);
  assert.deepEqual(await applyHealthPlan(db, plan), { added: 0, updated: 0, skipped: 0 });
});

test('读取已有记录只取相关日期范围（前后各留 1 天），范围外的不读', async () => {
  const db = createMemoryDB();
  await db.put('bodyMetrics', { date: '2026-11-20', weight: 80 });
  await db.put('bodyMetrics', { date: '2026-12-01', weight: 71 });
  await db.put('sleepLogs', { date: '2026-12-03', sleepTime: '23:00', wakeTime: '07:00', durationMinutes: 480 });
  await db.put('sleepLogs', { date: '2026-10-01', sleepTime: '23:00', wakeTime: '07:00', durationMinutes: 480 });
  const existing = await loadHealthExisting(db, parse(FULL_TEXT));
  assert.deepEqual(existing.bodyMetrics.map((r) => r.date), ['2026-12-01']);
  assert.deepEqual(existing.sleepLogs.map((r) => r.date), ['2026-12-03']);
  assert.deepEqual(await loadHealthExisting(db, parse('')), { bodyMetrics: [], sleepLogs: [] });
});

test('同一天出现多条苹果健康记录（例如备份合并带来重复）时，更新只写入最近修改的那条，且不再新增', async () => {
  const db = createMemoryDB();
  const stamp = (updatedAt) => ({ preserveTimestamps: true, now: updatedAt });
  await db.put('bodyMetrics', { id: 'h1', date: '2026-12-02', source: HEALTH_SOURCE, bodyFat: 18.5, createdAt: '2026-12-02T01:00:00.000Z', updatedAt: '2026-12-02T01:00:00.000Z' }, stamp('2026-12-02T01:00:00.000Z'));
  await db.put('bodyMetrics', { id: 'h2', date: '2026-12-02', source: HEALTH_SOURCE, steps: 3000, createdAt: '2026-12-02T02:00:00.000Z', updatedAt: '2026-12-02T02:00:00.000Z' }, stamp('2026-12-02T02:00:00.000Z'));
  const { plan, result } = await importText(
    db,
    ['bodyFat|2026-12-02 07:05|2026-12-02 07:05|18.5|%', 'steps|2026-12-02 00:00|2026-12-02 23:59|5000|count'].join('\n')
  );
  assert.deepEqual(plan.days[0].items.map((i) => i.status), ['skip', 'update']);
  assert.deepEqual(result, { added: 0, updated: 1, skipped: 0 });
  assert.equal((await metricsRows(db)).length, 2, '不再新增第三条');
  assert.equal((await db.get('bodyMetrics', 'h2')).steps, 5000);
});
