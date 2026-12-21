import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LAST_SEEN_KEY,
  heroCountText,
  displayOf,
  mergeDisplay,
  snapshotOf,
  readLastSeen,
  writeLastSeen,
  displayChanged,
  splitMetric,
  splitRemaining,
  detailLines,
  weekPlanCount,
  trainingMilestone,
  weekFullDetail,
  tileKind,
} from '../bento.js';
import { normalizeGymState, weekCount } from '../../../core/gym.js';

const DAY = '2026-12-03'; // 周四，本周一 2026-11-30

function memoryStorage(init = {}) {
  const data = new Map(Object.entries(init));
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    data,
  };
}

test('抬头一句话：还差 N 件 / 都做完了 / 没有待办', () => {
  assert.deepEqual(heroCountText(3, 5), { text: '还差 3 件', clear: false });
  assert.deepEqual(heroCountText(0, 4), { text: '今天的事都做完了', clear: true });
  assert.deepEqual(heroCountText(0, 0), { text: '今天没有待办', clear: false });
});

test('displayOf 只取可序列化的显示字段，补默认值', () => {
  assert.deepEqual(displayOf({}), { state: 'todo', value: '', detail: '', progress: 0 });
  const d = displayOf(
    { state: 'done', value: '118 g', detail: ['a', 'b'], progress: 0.8, counts: false, stateText: '已记', action: { text: '记一笔', onClick() {} }, panel() {} },
    { milestone: 'week-2026-11-30' }
  );
  assert.deepEqual(d, {
    state: 'done',
    value: '118 g',
    detail: ['a', 'b'],
    progress: 0.8,
    counts: false,
    stateText: '已记',
    action: { text: '记一笔', variant: 'tinted' },
    milestone: 'week-2026-11-30',
  });
  assert.doesNotThrow(() => JSON.stringify(d));
  assert.equal(displayOf({ progress: NaN }).progress, 0);
});

test('mergeDisplay 与 statusRow.update 同口径', () => {
  const cur = { state: 'todo', value: '1 / 3', detail: '', progress: 0.33, stateText: '还差 2 颗', counts: true, action: { text: '去打勾', variant: 'tinted' } };
  // 只给 state：进度归零、状态词复位
  assert.deepEqual(mergeDisplay(cur, { state: 'done' }), {
    state: 'done',
    value: '1 / 3',
    detail: '',
    progress: 0,
    counts: true,
    action: { text: '去打勾', variant: 'tinted' },
  });
  // 只给 progress：state 不变
  assert.equal(mergeDisplay(cur, { progress: 1 }).state, 'todo');
  assert.equal(mergeDisplay(cur, { progress: 1 }).stateText, '还差 2 颗');
  // value / detail 置空
  assert.equal(mergeDisplay(cur, { value: null }).value, '');
  assert.equal(mergeDisplay(cur, { detail: undefined }).detail, '');
  // stateText / counts / action 给空值就去掉
  assert.equal('stateText' in mergeDisplay(cur, { stateText: '' }), false);
  assert.equal('counts' in mergeDisplay(cur, { counts: null }), false);
  assert.equal(mergeDisplay(cur, { counts: false }).counts, false);
  assert.equal('action' in mergeDisplay(cur, { action: null }), false);
  assert.deepEqual(mergeDisplay(cur, { action: { text: '查看', variant: 'plain' } }).action, { text: '查看', variant: 'plain' });
  // 不改原对象
  assert.equal(cur.state, 'todo');
});

test('lastSeen：只认今天的、坏数据当没有、存不进去不抛错', () => {
  const snap = snapshotOf(DAY, [['body-supplements', { state: 'todo', value: '1 / 3', detail: '', progress: 0.33 }]]);
  const storage = memoryStorage();
  writeLastSeen(storage, snap);
  assert.deepEqual(readLastSeen(storage, DAY), snap);
  assert.equal(readLastSeen(storage, '2026-12-04'), null);
  assert.equal(readLastSeen(memoryStorage({ [LAST_SEEN_KEY]: '{坏' }), DAY), null);
  assert.equal(readLastSeen(memoryStorage({ [LAST_SEEN_KEY]: JSON.stringify({ day: DAY }) }), DAY), null);
  assert.equal(readLastSeen(null, DAY), null);
  const full = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); } };
  assert.doesNotThrow(() => writeLastSeen(full, snap));
});

test('displayChanged 只看看得见的字段', () => {
  const a = { state: 'todo', value: '28 g', detail: '还差 82 g', progress: 0.25, action: { text: '记一笔' } };
  assert.equal(displayChanged(a, { ...a }), false);
  assert.equal(displayChanged(null, a), false);
  assert.equal(displayChanged(a, { ...a, state: 'done' }), true);
  assert.equal(displayChanged(a, { ...a, value: '60 g' }), true);
  assert.equal(displayChanged({ ...a, value: 28 }, { ...a, value: '28' }), false);
  assert.equal(displayChanged(a, { ...a, detail: ['还差 82 g'] }), true);
  assert.equal(displayChanged(a, { ...a, progress: 0.2502 }), false);
  assert.equal(displayChanged(a, { ...a, progress: 0.3 }), true);
  assert.equal(displayChanged(a, { ...a, action: { text: '再记一笔' } }), true);
  assert.equal(displayChanged(a, { ...a, milestone: 'x' }), false);
});

test('splitMetric / splitRemaining 拆出要滚动的数字', () => {
  assert.deepEqual(splitMetric('28 / 110 g'), { num: 28, text: '28', of: '/ 110 g' });
  assert.deepEqual(splitMetric('118 g'), { num: 118, text: '118', of: 'g' });
  assert.deepEqual(splitMetric('60.5 kg'), { num: 60.5, text: '60.5', of: 'kg' });
  assert.equal(splitMetric('今天还没记'), null);
  assert.equal(splitMetric(''), null);
  assert.equal(splitMetric(undefined), null);
  assert.deepEqual(splitRemaining('还差 82 g'), { before: '还差 ', num: 82, text: '82', after: ' g' });
  assert.equal(splitRemaining('在目标 110–140 g 之内'), null);
  assert.equal(splitRemaining(['还差 82 g']), null);
});

test('detailLines 按「 · 」断行，跳过空行', () => {
  assert.deepEqual(detailLines(['本周已练 2 次 · 体重 78.4 kg', '', null]), ['本周已练 2 次', '体重 78.4 kg']);
  assert.deepEqual(detailLines('A · B', { split: false }), ['A · B']);
  assert.deepEqual(detailLines(''), []);
});

test('tileKind：训练主格、蛋白数值格、补剂打勾格，选做 / 今天不用压成一条', () => {
  assert.equal(tileKind('body-training', 'todo'), 'hero');
  assert.equal(tileKind('diet-today-protein', 'todo'), 'metric');
  assert.equal(tileKind('body-supplements', 'done'), 'checks');
  assert.equal(tileKind('growth-today-starter', 'idle'), 'strip');
  assert.equal(tileKind('career-follow-ups', 'rest'), 'strip');
  assert.equal(tileKind('growth-due-decisions', 'alert'), 'plain');
});

// openGym 计划：周一、周三、周五练；周日那套是空动作，不算
function gymState(workoutDays) {
  return normalizeGymState({
    routines: [
      { id: 'r_push', name: 'Push', ex: [{ n: '卧推' }] },
      { id: 'r_legs', name: 'Legs', ex: [{ n: '深蹲' }] },
      { id: 'r_empty', name: '拉伸', ex: [] },
    ],
    week: { 1: ['r_push'], 3: ['r_legs'], 5: ['r_push'], 0: ['r_empty'] },
    workouts: workoutDays.map((d, i) => ({ id: `w${i}`, d, name: 'Push', start: 1, end: Date.parse(`${d}T12:00:00+08:00`), ex: [] })),
  });
}

test('weekPlanCount 数本周有动作的计划日', () => {
  assert.equal(weekPlanCount(gymState([]), DAY), 3);
  assert.equal(weekPlanCount(normalizeGymState({}), DAY), 0);
  assert.equal(weekPlanCount(null, DAY), 0);
});

test('trainingMilestone：正是今天这次让本周练满才给', () => {
  const at = (days) => {
    const S = gymState(days);
    return trainingMilestone(S, DAY, weekCount(S, DAY));
  };
  assert.equal(at(['2026-11-30', DAY]), null); // 2 / 3，没满
  assert.equal(at(['2026-11-30', '2026-12-01', DAY]), 'week-2026-11-30'); // 今天练满
  assert.equal(at(['2026-11-30', '2026-12-01', '2026-12-02', DAY]), null); // 今天之前就满了
  assert.equal(at(['2026-11-30', '2026-12-01', '2026-12-02']), null); // 今天没练
  assert.equal(at(['2026-11-23', '2026-11-24', '2026-11-25', DAY]), null); // 上周的不算
  const S = normalizeGymState({ workouts: [{ id: 'w', d: DAY, start: 1, end: Date.parse(`${DAY}T12:00:00+08:00`) }] });
  assert.equal(trainingMilestone(S, DAY, 1), null); // 没有计划
});

test('weekFullDetail 把「本周已练 N 次」写成「本周练满 N 次」', () => {
  assert.equal(weekFullDetail('本周已练 3 次', true), '本周练满 3 次');
  assert.equal(weekFullDetail('本周已练 3 次', false), '本周已练 3 次');
  assert.deepEqual(weekFullDetail(['已练完', '本周已练 5 次 · 体重 78.4 kg'], true), ['已练完', '本周练满 5 次 · 体重 78.4 kg']);
  assert.equal(weekFullDetail(undefined, true), undefined);
});

test('训练格大标题宽度：全角算 1、半角算 0.55，「已练完」后缀不算；据此分三档字号', async () => {
  const { heroTextWidth } = await import('../bento.js');
  assert.equal(heroTextWidth('D1 胸'), 2.65);
  assert.equal(heroTextWidth('D3 上肢胸背 已练完'), heroTextWidth('D3 上肢胸背'));
  assert.ok(heroTextWidth('D2 背、后束、二头') > 7, '长名用最小一档');
  assert.ok(heroTextWidth('D4 腿、核心') > 4 && heroTextWidth('D4 腿、核心') <= 7, '中等长度用中间一档');
  assert.ok(heroTextWidth('Leg Day') <= 4, '短英文名保持大字');
});
