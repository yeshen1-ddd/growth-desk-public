import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { mergePlan } from '../gym-src/plan-sync.mjs';
import { GYM_STATE_KEY, normalizeGymState, planRoutines, plannedTrainingCount, readGymState,
  summarizeGym } from '../src/core/gym.js';
import { GYM_STATE_WID_KEY, makeupChoices, planWithoutOverride, postponeTarget, saveTrainingChange,
  trainingWeek } from '../src/core/gym-schedule.js';

// 虚构数据：2032-03-03 是周三；周一 D1、周三 D2、周四 D3，其余休息；周一已经练完。
const today = '2032-03-03';
const [mon, tue, thu, fri, sat, sun] = ['2032-03-01', '2032-03-02', '2032-03-04', '2032-03-05', '2032-03-06', '2032-03-07'];
const NOW = 1_961_900_000_000;
const workout = (d, id) => ({ d, routineId: id, name: 'D' + id.slice(1), start: Date.parse(d + 'T02:00:00Z'), end: Date.parse(d + 'T03:00:00Z') });
const routines = [1, 2, 3, 4, 5].map((i) => ({ id: 'r' + i, name: 'D' + i, ex: [{}] }));

function setup(overrides = {}) {
  const old = {
    routines, week: { 1: ['r1'], 3: ['r2'], 4: ['r3'] }, dayPlan: { '2029-04-01': 'rest' }, workouts: [workout(mon, 'r1')],
    queue: null, rotation: null, scheduleMode: null, bodyweight: [{ d: today, w: 70 }], unit: 'kg', theme: 'dark',
    active: null, _ts: 123, edited: { theme: 99 }, other: [0, false], ...overrides,
  };
  const data = new Map([[GYM_STATE_KEY, JSON.stringify(old)]]);
  const writes = [];
  const store = {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => { writes.push(k); data.set(k, String(v)); },
  };
  return {
    old, data, store, writes,
    read: () => JSON.parse(data.get(GYM_STATE_KEY)),
    state: () => readGymState(store).state,
    save: (type, more = {}, now = NOW) => saveTrainingChange({ type, date: today, ...more }, today, store, now),
  };
}

/** 除 dayPlan 和这几天的修改时间外，其余字段必须原样 */
function assertOnlyPlanChanged(before, after, dates, now = NOW) {
  const { dayPlan: _a, edited: e0 = {}, ...rest0 } = JSON.parse(JSON.stringify(before)); // 和存进去的一样：没有 undefined
  const { dayPlan: _b, edited: e1 = {}, ...rest1 } = after;
  assert.deepEqual(rest1, rest0);
  assert.deepEqual(e1, { ...e0, ...Object.fromEntries(dates.map((d) => ['dayPlan.' + d, now])) });
}

test('改某天：只改 dayPlan，并照 openGym 的做法记这一天的修改时间、换版本标记', () => {
  const f = setup();
  const result = f.save('set', { date: thu, id: 'r5' });
  assert.deepEqual(result, { movedTo: null, changed: [thu] });
  assert.deepEqual(f.read().dayPlan, { ...f.old.dayPlan, [thu]: 'r5' });
  assertOnlyPlanChanged(f.old, f.read(), [thu]);
  assert.deepEqual(f.writes, [GYM_STATE_KEY, GYM_STATE_WID_KEY]);
  const wid = f.data.get(GYM_STATE_WID_KEY);
  assert.ok(wid);
  f.save('set', { date: thu, id: 'rest' });
  assert.notEqual(f.data.get(GYM_STATE_WID_KEY), wid);
  assert.equal(f.read().dayPlan[thu], 'rest');
});

test('状态里还没有 dayPlan / edited 时也能写，其余字段原样', () => {
  const f = setup({ dayPlan: undefined, edited: undefined });
  const before = f.read();
  f.save('set', { date: fri, id: 'r4' });
  assert.deepEqual(f.read().dayPlan, { [fri]: 'r4' });
  assertOnlyPlanChanged(before, f.read(), [fri]);
});

test('恢复按计划：删掉这天的覆盖，结果与预告一致；本来就没有覆盖时一个字节都不写', () => {
  const f = setup({ dayPlan: { [thu]: 'rest', '2029-04-01': 'rest' } });
  assert.deepEqual(planWithoutOverride(f.state(), thu, today).map((r) => r.id), ['r3']);
  f.save('restore', { date: thu });
  assert.deepEqual(f.read().dayPlan, { '2029-04-01': 'rest' });
  assert.deepEqual(planRoutines(f.state(), thu, today).map((r) => r.id), ['r3']);
  assertOnlyPlanChanged(f.old, f.read(), [thu]);
  const raw = f.data.get(GYM_STATE_KEY);
  const writes = f.writes.length;
  assert.deepEqual(f.save('restore', { date: thu }), { movedTo: null, changed: [] });
  assert.equal(f.writes.length, writes);
  assert.equal(f.data.get(GYM_STATE_KEY), raw);
});

test('顺延：今天改休息，挪到本周后面第一个空着且没练过的日子，一次写完两天', () => {
  const f = setup({ workouts: [workout(mon, 'r1'), workout(fri, 'r4')] });
  assert.deepEqual(postponeTarget(trainingWeek(f.state(), today), today), { date: sat, reason: '' });
  assert.deepEqual(f.save('postpone'), { movedTo: sat, changed: [today, sat] });
  assert.deepEqual(f.read().dayPlan, { ...f.old.dayPlan, [today]: 'rest', [sat]: 'r2' });
  assert.deepEqual(f.writes, [GYM_STATE_KEY, GYM_STATE_WID_KEY]);
  assertOnlyPlanChanged(f.old, f.read(), [today, sat]);
});

test('顺延做不到时说明原因、什么都不写：本周没有空位、今天休息、今天多项、今天已练完', () => {
  const full = Object.fromEntries([...Array(7).keys()].map((i) => [i, ['r1']]));
  const cases = [
    [{ week: full }, /没有休息日/],
    [{ dayPlan: { [today]: 'rest' } }, /本来就休息/],
    [{ week: { 3: ['r2', 'r3'] } }, /多项/],
    [{ workouts: [workout(today, 'r2')] }, /已练完/],
    // 后面的空位都练过了，也算没有空位；绝不挪到下周
    [{ workouts: [workout(fri, 'r4'), workout(sat, 'r4'), workout(sun, 'r4')] }, /没有休息日/],
  ];
  for (const [fields, message] of cases) {
    const f = setup(fields);
    const target = postponeTarget(trainingWeek(f.state(), today), today);
    assert.equal(target.date, null);
    assert.match(target.reason, message);
    assert.throws(() => f.save('postpone'), message);
    assert.deepEqual(f.writes, []);
  }
});

test('补练：候选是本周还没练、今天也没排的训练日；选了只改今天', () => {
  const f = setup({ workouts: [workout('2032-02-27', 'r4'), { ...workout(mon, 'r1'), routineId: undefined, routineIds: ['r1', 'r3'] }] });
  const week = trainingWeek(f.state(), today);
  assert.deepEqual(week.remaining.map((r) => r.id), ['r2', 'r4', 'r5']);
  assert.deepEqual(makeupChoices(week, today).map((r) => r.id), ['r4', 'r5']);
  assert.throws(() => f.save('makeup', { id: 'r3' }), /练过/);
  assert.throws(() => f.save('makeup', { date: thu, id: 'r4' }), /今天/);
  assert.deepEqual(f.writes, []);
  f.save('makeup', { id: 'r4' });
  assert.deepEqual(f.read().dayPlan, { ...f.old.dayPlan, [today]: 'r4' });
  assertOnlyPlanChanged(f.old, f.read(), [today]);
});

test('没有 routineId 的旧记录按训练名认，重名时不猜', () => {
  const named = (d, name) => ({ d, name, start: 1, end: 2 });
  const f = setup({ workouts: [named(mon, 'D1 + D3')] });
  assert.deepEqual(trainingWeek(f.state(), today).remaining.map((r) => r.id), ['r2', 'r4', 'r5']);
  const twins = setup({ routines: [...routines, { id: 'r1b', name: 'D1', ex: [] }], workouts: [named(mon, 'D1')] });
  assert.ok(trainingWeek(twins.state(), today).remaining.some((r) => r.id === 'r1'));
});

test('已练完的日子锁定；过去、下周、不存在的训练日、读不到的状态都拒绝且不写', () => {
  for (const [date, id] of [[tue, 'r3'], ['2032-03-08', 'r1'], [thu, 'unknown'], [thu, undefined]]) {
    const f = setup();
    assert.throws(() => f.save('set', { date, id }));
    assert.deepEqual(f.writes, []);
  }
  for (const type of ['postpone', 'set', 'restore', 'makeup']) {
    const f = setup({ workouts: [workout(today, 'r2')], dayPlan: { [today]: 'r2' } });
    assert.throws(() => f.save(type, { id: 'r3' }), /已练完/);
    assert.deepEqual(f.writes, []);
  }
  for (const text of ['{', '[]', 'null', '{"routines":[]}', null]) {
    let wrote = false;
    assert.throws(() => saveTrainingChange({ type: 'restore', date: today }, today,
      { getItem: () => text, setItem: () => { wrote = true; } }), /读不到/);
    assert.equal(wrote, false);
  }
  const f = setup({ dayPlan: [] });
  assert.throws(() => f.save('set', { id: 'r1' }), /读不到/);
  assert.deepEqual(f.writes, []);
});

test('面板打开后别处改了状态：提交时重读最新值，保留并发改动，顺延按最新情况找空位', () => {
  const f = setup();
  const shown = trainingWeek(f.state(), today); // 面板打开时看到的：顺延会去周五
  assert.equal(postponeTarget(shown, today).date, fri);
  const latest = { ...f.old, extra: '别处新写的', dayPlan: { ...f.old.dayPlan, [fri]: 'r4' }, workouts: [...f.old.workouts, workout(thu, 'r3')] };
  f.data.set(GYM_STATE_KEY, JSON.stringify(latest));
  assert.equal(f.save('postpone').movedTo, sat);
  assert.deepEqual(f.read().dayPlan, { ...latest.dayPlan, [today]: 'rest', [sat]: 'r2' });
  assertOnlyPlanChanged(latest, f.read(), [today, sat]);
});

test('轮换开着时照 openGym 规则能表达的才写，表达不了的拒绝，不改 queue', () => {
  const queue = { ids: ['r1', 'r2', 'r4'], startsOn: today, since: Date.parse(today + 'T00:00:00Z') };
  const f = setup({ queue, week: { 3: ['r3'] }, workouts: [] });
  assert.deepEqual(planRoutines(f.state(), today, today).map((r) => r.id), ['r1', 'r3']);
  assert.throws(() => f.save('set', { id: 'r2' }), /轮换/);
  assert.deepEqual(f.writes, []);
  const plain = setup({ queue, week: {}, workouts: [] });
  plain.save('set', { id: 'r4' });
  assert.deepEqual(planRoutines(plain.state(), today, today).map((r) => r.id), ['r4']);
  assert.deepEqual(plain.read().queue, queue);
});

test('存不进去时报错；版本标记写失败不影响已经存好的安排', () => {
  const f = setup();
  const broken = { getItem: f.store.getItem, setItem: () => { throw new Error('QuotaExceededError'); } };
  assert.throws(() => saveTrainingChange({ type: 'set', date: thu, id: 'r5' }, today, broken), /未能保存/);
  const widFails = { getItem: f.store.getItem, setItem: (k, v) => { if (k === GYM_STATE_WID_KEY) throw new Error('x'); f.store.setItem(k, v); } };
  assert.deepEqual(saveTrainingChange({ type: 'set', date: thu, id: 'r5' }, today, widFails).changed, [thu]);
  assert.equal(f.read().dayPlan[thu], 'r5');
});

test('周视图与成长台各处用的 planRoutines、计划次数、今日摘要一致', () => {
  const f = setup();
  f.save('postpone');
  const state = f.state();
  const week = trainingWeek(state, today);
  assert.deepEqual(week.days.map((d) => d.date), [mon, tue, today, thu, fri, sat, sun]);
  for (const day of week.days) assert.deepEqual(day.routines, planRoutines(state, day.date, today));
  assert.equal(week.planned, plannedTrainingCount(state, mon, sun, today));
  assert.deepEqual([week.completed, week.planned], [1, 3]);
  const summary = summarizeGym(readGymState(f.store), today);
  assert.deepEqual([summary.plan.rest, summary.next.date, summary.next.name], [true, thu, 'D3']);
  // 规整过的状态只用来显示，写回的永远是原文
  assert.deepEqual(trainingWeek(normalizeGymState(f.read()), today), week);
});

test('面板顺延、恢复后再同步：保留改过、清掉和自行新增的日期，未改的照常更新', () => {
  const published = JSON.parse(readFileSync(new URL('../gym/plan-sync.json', import.meta.url), 'utf8'));
  const [a, b] = published.routines.map((r) => r.id);
  const week = Object.fromEntries([...Array(7).keys()].map((n) => [n, []]));
  const v1 = { ...published, week, exceptions: { [today]: a, [fri]: a, [sat]: a } };
  const known = () => true;
  const first = mergePlan({ routines: [], week }, v1, today, known);
  const f = setup(first.state);
  assert.equal(f.save('postpone').movedTo, thu);
  f.save('restore', { date: fri });
  const second = mergePlan(f.read(), { ...v1, exceptions: { [today]: b, [thu]: b, [fri]: b, [sat]: b } },
    today, known, first.synced);
  assert.deepEqual(second.state.dayPlan, { [today]: 'rest', [thu]: a, [sat]: b });
  assert.deepEqual(second.synced, { [today]: a, [fri]: a, [sat]: b });
});

// 直接用部署的 openGym 打包里的排课函数对照：面板写完，打开训练看到的必须是同一套。
test('写入后与 openGym 打包里的排课函数逐日一致', async () => {
  const assets = new URL('../gym/assets/', import.meta.url);
  const file = readdirSync(assets).find((name) => /^history-.*\.js$/.test(name));
  const source = readFileSync(new URL(file, assets), 'utf8');
  const fn = /function (\w+)\(\w+,\w+,\w+=\w+\(\)\)\{let \w+=\w+\.dayPlan\[\w+\];if\(\w+===`rest`\)return\[\]/.exec(source)?.[1];
  const alias = fn && new RegExp(`[{,]${fn} as (\\w+)[,}]`).exec(source.slice(source.lastIndexOf('export{')))?.[1];
  assert.ok(alias, 'openGym 构建变了：找不到排课函数，重新核对 core/gym.js 的移植');
  const openGym = (await import(new URL(file, assets).href))[alias];

  const queue = { ids: ['r1', 'r2', 'r4'], startsOn: mon, since: Date.parse(mon + 'T00:00:00Z') };
  const scenarios = [
    [{}, [['postpone']]],
    [{}, [['set', { date: thu, id: 'r5' }], ['set', { date: sun, id: 'r4' }], ['restore', { date: thu }]]],
    [{ dayPlan: { [today]: 'rest' } }, [['makeup', { id: 'r4' }]]],
    // 像 AI 维护的计划那样整周都有单日安排
    [{ dayPlan: { [today]: 'r4', [thu]: 'r3', [fri]: 'rest', [sat]: 'rest', [sun]: 'r5' } }, [['postpone']]],
    [{ queue, week: { 4: ['r3'] }, workouts: [] }, [['set', { id: 'r4' }], ['set', { date: fri, id: 'r2' }], ['set', { date: thu, id: 'rest' }]]],
  ];
  for (const [fields, steps] of scenarios) {
    const f = setup(fields);
    for (const [type, more] of steps) {
      f.save(type, more);
      const raw = f.read();
      const week = trainingWeek(f.state(), today);
      for (const day of week.days) {
        assert.deepEqual(openGym(raw, day.date, today), day.routines.map((r) => r.id), `${type} 后 ${day.date}`);
      }
    }
  }
});
