import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  GYM_STATE_KEY,
  addDaysKey,
  completedWorkouts,
  isDoneOn,
  latestWeight,
  nextTraining,
  parseGymState,
  planRoutines,
  plannedTrainingCount,
  readCompletedWorkouts,
  readGymState,
  shanghaiDateKey,
  summarizeGym,
  targetWeight,
  todayPlan,
  trainingEntry,
  weekCount,
  workoutDateKey,
} from '../src/core/gym.js';
import { summarizeCrossModuleData } from '../src/modules/growth/logic.js';
import { getTodaySupplements } from '../src/modules/body/logic.js';

// openGym（VITE_DEMO=1）空 /gym/ 首次打开自动写入的示例数据快照（裁剪，生成于 2026-12-03 周四，均为程序生成的假数据）
const DEMO = JSON.parse(fs.readFileSync(new URL('./fixtures/opengym-demo-state.json', import.meta.url), 'utf8'));
const read = (obj) => parseGymState(JSON.stringify(obj));
const clone = (obj) => JSON.parse(JSON.stringify(obj));
const names = (S, date, today = date) => planRoutines(S, date, today).map((r) => r.name).join(' + ');

test('示例结构状态：dayPlan 覆盖 week、今天未完成、本周 2 次、最新体重与目标', () => {
  const r = read(DEMO);
  assert.equal(r.status, 'ok');
  const sum = summarizeGym(r, '2026-12-03');
  assert.equal(sum.available, true);
  assert.equal(sum.hasData, true);
  // 周四（week[4]）本来是 D3，当天 dayPlan 改排了示例的 Leg Day
  assert.equal(DEMO.week['4'][0], 'strong-routine-current-d3');
  assert.deepEqual(sum.plan, { rest: false, names: 'Leg Day' });
  assert.equal(sum.next, null);
  assert.equal(sum.doneToday, false);
  assert.equal(sum.weekCount, 2); // 11-30 周一 Push、12-02 周三 Pull
  assert.deepEqual(sum.latestWeight, { date: '2026-12-03', kg: 78.4 });
  assert.equal(sum.targetKg, 77);
  assert.equal(isDoneOn(r.state, '2026-12-02'), true);

  const noOverride = clone(DEMO);
  noOverride.dayPlan = {};
  assert.equal(todayPlan(read(noOverride).state, '2026-12-03').names, 'D3 上肢胸背');
});

test('dayPlan 覆盖 week：指定训练、改成休息、指向已删除训练时回落到 week', () => {
  const st = clone(DEMO);
  st.dayPlan = {
    '2026-12-07': 'rest', // 周一本来 D1
    '2026-12-06': 'strong-routine-current-d4', // 周日本来休息
    '2026-12-08': 'deleted-routine', // 周二 D2，指向不存在的训练
  };
  const S = read(st).state;
  assert.equal(names(S, '2026-12-07'), '');
  assert.equal(todayPlan(S, '2026-12-07').rest, true);
  assert.equal(names(S, '2026-12-06'), 'D4 腿核心');
  assert.equal(names(S, '2026-12-08'), 'D2 背后束二头');
  // 周一改休息后，下次训练顺延到周二
  assert.deepEqual(nextTraining(S, '2026-12-07'), { date: '2026-12-08', weekday: 2, weekdayLabel: '周二', name: 'D2 背后束二头' });
});

test('休息日给出下次训练的星期几和名称（week 键为 getDay：0=周日）', () => {
  const st = clone(DEMO);
  st.dayPlan = {};
  const S = read(st).state;
  const wed = summarizeGym(read(st), '2026-12-09'); // 周三休息
  assert.equal(wed.plan.rest, true);
  assert.deepEqual(wed.next, { date: '2026-12-10', weekday: 4, weekdayLabel: '周四', name: 'D3 上肢胸背' });
  assert.deepEqual(nextTraining(S, '2026-12-06'), { date: '2026-12-07', weekday: 1, weekdayLabel: '周一', name: 'D1 胸侧肩三头' });
  // 只有空训练（没有动作）的日子不算下次训练
  const empty = clone(st);
  empty.routines = empty.routines.map((r) => (r.id === 'strong-routine-current-d3' ? { ...r, ex: [] } : r));
  assert.equal(nextTraining(read(empty).state, '2026-12-09').weekdayLabel, '周五');
  // 完全没有计划：休息日，没有下次
  const none = summarizeGym(read({ unit: 'kg' }), '2026-12-09');
  assert.equal(none.plan.rest, true);
  assert.equal(none.next, null);
});

test('本周已练：周一为一周开始、只算到今天、同日两场算两次', () => {
  const w = (d) => ({ d, start: Date.parse(`${d}T10:00:00+08:00`), end: Date.parse(`${d}T11:00:00+08:00`), name: 'x' });
  const S = read({ workouts: [w('2026-11-29'), w('2026-11-30'), w('2026-11-30'), w('2026-12-02'), w('2026-12-04')] }).state;
  assert.equal(weekCount(S, '2026-11-29'), 1); // 周日：11-23 至 11-29
  assert.equal(weekCount(S, '2026-11-30'), 2); // 周一：不含上周日
  assert.equal(weekCount(S, '2026-12-03'), 3); // 12-04 还没到
  assert.equal(weekCount(S, '2026-12-06'), 4); // 周日：整周
  assert.equal(weekCount(S, '2026-12-07'), 0); // 下周一清零
});

test('上海日期跨日：没有 d 时按开始时间的上海日期，d 优先（练到零点后仍算开始那天）', () => {
  assert.equal(shanghaiDateKey(Date.UTC(2026, 11, 2, 15, 59, 59, 999)), '2026-12-02');
  assert.equal(shanghaiDateKey(Date.UTC(2026, 11, 2, 16, 0, 0)), '2026-12-03');
  assert.equal(shanghaiDateKey('2026-12-02T16:30:00Z'), '2026-12-03');
  assert.equal(shanghaiDateKey('不是时间'), null);
  assert.equal(addDaysKey('2026-12-31', 1), '2027-01-01');

  const after = { start: Date.UTC(2026, 11, 2, 16, 30), end: Date.UTC(2026, 11, 2, 17, 30) };
  const before = { start: Date.UTC(2026, 11, 2, 15, 50) };
  const crossing = { d: '2026-12-02', start: Date.UTC(2026, 11, 2, 15, 50), end: Date.UTC(2026, 11, 2, 16, 40) };
  const badD = { d: '2026-13-40', start: '2026-12-02T16:30:00Z' };
  assert.equal(workoutDateKey(after), '2026-12-03');
  assert.equal(workoutDateKey(before), '2026-12-02');
  assert.equal(workoutDateKey(crossing), '2026-12-02');
  assert.equal(workoutDateKey(badD), '2026-12-03');

  const r = read({ workouts: [after, before, crossing] });
  const now = Date.UTC(2026, 11, 2, 16, 45); // 上海 12-03 00:45
  const sum = summarizeGym(r, shanghaiDateKey(now));
  assert.equal(sum.today, '2026-12-03');
  assert.equal(sum.doneToday, true);
  assert.equal(sum.weekCount, 2); // before 没有结束时间，不算完成
  assert.equal(isDoneOn(r.state, '2026-12-02'), true);
});

test('空状态、缺字段和坏数据都不崩，只取能看懂的部分', () => {
  for (const raw of [null, undefined, '', 'null', '{}']) {
    const r = parseGymState(raw);
    assert.equal(r.status, 'empty', String(raw));
    const sum = summarizeGym(r, '2026-12-03');
    assert.deepEqual(
      { available: sum.available, hasData: sum.hasData, plan: sum.plan, next: sum.next, done: sum.doneToday, week: sum.weekCount, w: sum.latestWeight, t: sum.targetKg },
      { available: true, hasData: false, plan: { rest: true, names: '' }, next: null, done: false, week: 0, w: null, t: null }
    );
  }
  const messy = read({
    workouts: [null, 1, 'x', {}, { d: '2026-13-01' }, { d: '2026-12-03', start: 'not a date' }],
    bodyweight: [null, { d: '2026-12-01' }, { d: '2026-12-02', w: 'abc' }, { d: '2026-12-02', w: -5 }, { d: 'bad', w: 80 }, { d: '2026-12-03', w: '80.5' }],
    routines: [null, { name: '没有 id' }, { id: 'r1' }, { id: 'r2', name: '  ', ex: 'x' }],
    week: { 7: 'r1', 1: 'r1', x: 'r1', 2: [null, 'r2', { a: 1 }] },
    dayPlan: { bad: 'r1', '2026-12-04': { id: 'r1' } },
    targetW: 'abc',
    queue: 'x',
  });
  assert.equal(messy.status, 'ok');
  const S = messy.state;
  assert.deepEqual(completedWorkouts(S), []);
  assert.deepEqual(latestWeight(S), { date: '2026-12-03', kg: 80.5 });
  assert.equal(targetWeight(S), null);
  assert.equal(todayPlan(S, '2026-11-30').names, '未命名训练'); // 周一 week[1]
  assert.equal(todayPlan(S, '2026-12-01').names, '未命名训练'); // 周二 week[2] 里只有 r2 有效
  assert.equal(todayPlan(S, '2026-12-04').rest, true); // 坏的 dayPlan 值被忽略，周五无安排
  assert.equal(nextTraining(S, '2026-12-03'), null); // 训练都没有动作
});

test('坏 JSON 与非对象为 invalid，多档案等无法识别的结构为 unrecognized，都显示读不到', () => {
  for (const raw of ['{"workouts": [', '[1,2]', '"text"', '42', 'true']) {
    const r = parseGymState(raw);
    assert.equal(r.status, 'invalid', raw);
    assert.equal(summarizeGym(r, '2026-12-03').available, false);
  }
  const wrapped = read({ profiles: [{ name: '我', state: DEMO }], active: 0 });
  assert.equal(wrapped.status, 'unrecognized');
  const sum = summarizeGym(wrapped, '2026-12-03');
  assert.equal(sum.available, false);
  assert.equal(sum.weekCount, 0);
  assert.equal(sum.latestWeight, null);
});

test('只读：只调用 getItem(gym_state_v1)，绝不写入；读不到时为 unavailable', () => {
  const calls = [];
  const spy = {
    getItem(key) {
      calls.push(key);
      return JSON.stringify(DEMO);
    },
    setItem() {
      throw new Error('不许写');
    },
    removeItem() {
      throw new Error('不许删');
    },
    clear() {
      throw new Error('不许清空');
    },
  };
  assert.equal(readGymState(spy).status, 'ok');
  assert.deepEqual(calls, [GYM_STATE_KEY]);
  assert.equal(GYM_STATE_KEY, 'gym_state_v1');
  assert.equal(readCompletedWorkouts(spy).length, 6);
  const throwing = { getItem() { throw new Error('SecurityError'); } };
  assert.equal(readGymState(throwing).status, 'unavailable');
  assert.equal(readGymState(null).status, 'unavailable');
  assert.equal(readGymState({}).status, 'unavailable');
  assert.equal(readCompletedWorkouts(throwing), null);
  assert.deepEqual(readCompletedWorkouts({ getItem: () => null }), []);
  // 源码里不出现任何写 localStorage 的调用
  const src = fs.readFileSync(new URL('../src/core/gym.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /setItem|removeItem|\.clear\(/);
});

test('体重按 state.unit 存：lb 换算成 kg；同一天取较晚的一条', () => {
  const S = read({
    unit: 'lb',
    targetW: 170,
    bodyweight: [
      { d: '2026-12-01', w: 176.4, t: 1 },
      { d: '2026-12-02', w: 175, t: 5 },
      { d: '2026-12-02', w: 174, t: 9 },
    ],
  }).state;
  assert.deepEqual(latestWeight(S), { date: '2026-12-02', kg: 78.9 });
  assert.equal(targetWeight(S), 77.1);
});

test('轮换队列按 openGym 规则：今天排队列里下一个没练的，固定到某天的那天再出现', () => {
  const ex = [{ id: '0001', sets: 3, reps: 10 }];
  const st = {
    routines: [{ id: 'A', name: 'A 日', ex }, { id: 'B', name: 'B 日', ex }, { id: 'C', name: 'C 日', ex }],
    week: { 5: ['W'] },
    queue: { ids: ['A', 'B', 'C'], startsOn: '2026-12-01', since: Date.UTC(2026, 10, 30, 16) },
    dayPlan: { '2026-12-05': 'C' },
    workouts: [{ d: '2026-12-02', start: Date.UTC(2026, 11, 2, 2), end: Date.UTC(2026, 11, 2, 3), routineIds: ['A'], name: 'A 日' }],
  };
  const S = read(st).state;
  assert.equal(names(S, '2026-12-03'), 'B 日');
  assert.equal(names(S, '2026-12-05', '2026-12-03'), 'C 日');
  assert.equal(names(S, '2026-12-04', '2026-12-03'), '');
  // 队列还没开始时，从开始那天起排
  const later = clone(st);
  later.queue.startsOn = '2026-12-08';
  later.dayPlan = {};
  assert.equal(names(read(later).state, '2026-12-03'), '');
  assert.equal(nextTraining(read(later).state, '2026-12-03').date, '2026-12-08');
});

test('计划训练天数按 openGym：周表、按日期覆盖（含休息）、空训练日不算，轮换按 openGym 规则插入；没有计划为 null', () => {
  const ex = [{ id: '0001', sets: 3, reps: 10 }];
  // 2032-03-01 是周一；周日排的是没有动作的训练日
  const st = {
    routines: [{ id: 'A', name: 'A 日', ex }, { id: 'B', name: 'B 日', ex }, { id: 'E', name: '空日', ex: [] }],
    week: { 1: ['A'], 3: ['B'], 5: ['A'], 0: ['E'] },
    dayPlan: { '2032-03-03': 'rest', '2032-03-06': 'B' },
    workouts: [],
  };
  const S = read(st).state;
  assert.equal(plannedTrainingCount(S, '2032-03-01', '2032-03-07', '2032-03-04'), 3); // 一 A、五 A、六改排 B；三改休息
  assert.equal(plannedTrainingCount(S, '2032-03-08', '2032-03-14', '2032-03-04'), 3); // 下周没有覆盖：一 A、三 B、五 A
  assert.equal(plannedTrainingCount(S, '2032-03-07', '2032-03-01', '2032-03-04'), 0);
  // 轮换：今天（周四，周表空）排队列里下一个没练的 A，其余日子照周表与覆盖
  const rotating = read({ ...st, queue: { ids: ['A', 'B'], startsOn: '2032-03-01', since: Date.UTC(2032, 1, 29, 16) } }).state;
  assert.equal(plannedTrainingCount(rotating, '2032-03-01', '2032-03-07', '2032-03-04'), 4);
  // 没有 openGym 数据：读不到、空状态都是 null（不是 0）；有训练计划但都没排是 0
  assert.equal(plannedTrainingCount(null, '2032-03-01', '2032-03-07', '2032-03-04'), null);
  assert.equal(plannedTrainingCount(read({}).state, '2032-03-01', '2032-03-07', '2032-03-04'), null);
  assert.equal(plannedTrainingCount(read({ routines: st.routines, week: {} }).state, '2032-03-01', '2032-03-07', '2032-03-04'), 0);
  assert.equal(plannedTrainingCount(S, '2032-03-01', '2032-02-30', '2032-03-04'), null);
});

test('补剂「仅训练日」：只在 openGym 今天有已结束训练时出现，进行中的不算', () => {
  const supps = [{ id: 's1', name: '电解质粉', dose: '1勺', timing: 'intra', freqType: 'trainingDay', enabled: true }];
  const today = '2026-12-03';
  const due = (state) => getTodaySupplements(supps, [], today, { isTrainingDay: summarizeGym(read(state), today).doneToday });
  assert.equal(due({ workouts: [] }).length, 0);
  assert.equal(due({ workouts: [{ d: today }, { d: today, end: null }, { d: today, end: 8.64e15 }, { d: today, end: { toString: 0 } }] }).length, 0);
  assert.equal(due({ workouts: [], active: { d: today, start: Date.parse('2026-12-03T18:00:00+08:00') } }).length, 0);
  assert.equal(due({ workouts: [{ d: today, start: 1, end: 2 }] }).length, 1);
  assert.equal(due({ workouts: [{ d: '2026-12-02', start: 1, end: 2 }] }).length, 0);
});

test('复盘训练次数改用 openGym 已完成训练：按期间计数，读不到与没有记录分开显示，旧出勤不计', () => {
  const sessions = completedWorkouts(read(DEMO).state);
  const t = summarizeCrossModuleData({ gymSessions: sessions }, '2026-11-25', '2026-12-03').training;
  assert.equal(t.count, 4);
  assert.equal(t.displayText, '4 次');
  assert.equal(summarizeCrossModuleData({ gymSessions: null }, '2026-11-25', '2026-12-03').training.displayText, '暂时无法读取 openGym 训练记录');
  const none = summarizeCrossModuleData(
    { gymSessions: [], trainingDays: [{ date: '2026-12-01', trained: true }] },
    '2026-11-25',
    '2026-12-03'
  ).training;
  assert.equal(none.count, 0);
  assert.equal(none.displayText, '暂无记录');
});

test('训练入口按状态给文案：未完成=开始训练，已完成=查看训练（带当天训练名），休息日=显示下次训练，读不到=打开训练', () => {
  const today = '2026-12-03';
  const todo = trainingEntry(summarizeGym(read(DEMO), today));
  assert.deepEqual(todo, { state: 'todo', value: 'Leg Day', next: '', actionText: '开始训练', stateText: '未完成' });

  const doneState = clone(DEMO);
  const start = Date.parse('2026-12-03T07:10:00+08:00');
  doneState.workouts.push({ id: 'x1', d: today, name: 'Leg Day', start, end: start + 3000000, ex: [] });
  doneState.workouts.push({ id: 'x0', d: today, name: '晨练', start: start - 7200000, end: start - 3600000, ex: [] });
  const doneSum = summarizeGym(read(doneState), today);
  assert.equal(doneSum.doneName, 'Leg Day');
  const done = trainingEntry(doneSum);
  assert.equal(done.state, 'done');
  assert.equal(done.value, 'Leg Day 已练完');
  assert.equal(done.actionText, '查看训练');

  // 休息日也练了：用 openGym 记下的训练名；没有名字时说「今天练过了」
  const restDone = trainingEntry(summarizeGym(read({ dayPlan: { [today]: 'rest' }, workouts: [{ d: today, start: 1, end: 2 }] }), today));
  assert.deepEqual([restDone.state, restDone.value, restDone.actionText], ['done', '今天练过了', '查看训练']);

  const restState = clone(DEMO);
  restState.dayPlan = {};
  const rest = trainingEntry(summarizeGym(read(restState), '2026-12-09'));
  assert.deepEqual(rest, { state: 'rest', value: '今天休息', next: '下次 周四 D3 上肢胸背', actionText: null, stateText: '休息日' });
  assert.equal(trainingEntry(summarizeGym(read({ unit: 'kg' }), today)).next, '还没排下次训练');

  const broken = trainingEntry(summarizeGym(parseGymState('坏'), today));
  assert.deepEqual([broken.state, broken.actionText], ['unavailable', '打开训练']);
  assert.equal(trainingEntry(undefined).state, 'unavailable');
});
