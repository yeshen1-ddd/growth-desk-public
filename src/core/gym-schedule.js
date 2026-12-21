/**
 * 手动排期：成长台写 openGym 状态的唯一入口（统计和显示仍走只读的 gym.js）。
 * 只改 gym_state_v1 的 dayPlan。写法照 openGym 自己改某一天时的做法（主包的 store）：
 * 同时记 edited['dayPlan.日期'] 并换一个 gym_state_wid。别处还开着的训练页（另一个标签页、
 * 侧滑返回的旧页面）靠这两样发现改动、按时间合并；只写 dayPlan 的话，它下次保存会把旧安排写回来。
 * 训练记录、体重、轮换、设置和 _ts 都不动。不要把规整后的对象写回去。
 */
import { GYM_STATE_KEY, addDaysKey, doneNameOn, isDateKey, isDoneOn, mondayOf,
  normalizeGymState, planRoutines, plannedTrainingCount, weekCount } from './gym.js';

export const GYM_STATE_WID_KEY = 'gym_state_wid';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** 本周还没练过的训练日。按记录里的训练日 ID；没有 ID 的旧记录只在训练名唯一对得上时认。 */
function notDone(state, monday, today) {
  const done = new Set();
  for (const { raw, date } of state.workouts) {
    if (date < monday || date > today) continue;
    const ids = Array.isArray(raw.routineIds) && raw.routineIds.length ? raw.routineIds
      : raw.routineId != null ? [raw.routineId] : [];
    for (const id of ids) done.add(id);
    if (ids.length) continue;
    for (const name of String(raw.name ?? '').split(' + ')) {
      const same = state.routines.filter((r) => r.name && r.name === name);
      if (same.length === 1) done.add(same[0].id);
    }
  }
  return state.routines.filter((r) => !done.has(r.id));
}

/** 本周一到周日：每天的计划与 openGym 同一套规则（planRoutines），次数口径与今日页、复盘一致。 */
export function trainingWeek(state, today) {
  const monday = mondayOf(today);
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = addDaysKey(monday, i);
    const pinned = state.dayPlan[date];
    return {
      date,
      routines: planRoutines(state, date, today),
      done: isDoneOn(state, date),
      doneName: doneNameOn(state, date),
      override: pinned === 'rest' || state.routines.some((r) => r.id === pinned) ? pinned : undefined,
    };
  });
  return {
    days,
    completed: weekCount(state, today),
    planned: plannedTrainingCount(state, monday, addDaysKey(monday, 6), today) ?? 0,
    remaining: notDone(state, monday, today),
  };
}

/** 「今天不练，顺延」会挪到哪天：本周后面第一个现在休息、还没练过的日子；做不到时给原因。 */
export function postponeTarget(week, today) {
  const day = week.days.find((d) => d.date === today);
  const no = (reason) => ({ date: null, reason });
  if (day?.done) return no('今天已练完，不用顺延');
  if (!day?.routines.length) return no('今天本来就休息，没有要顺延的');
  if (day.routines.length > 1) return no('今天排了多项训练，请逐天手动安排');
  const target = week.days.find((d) => d.date > today && !d.done && !d.routines.length);
  return target ? { date: target.date, reason: '' } : no('本周后面没有休息日可以顺延');
}

/** 「今天补练」的候选：本周还没练过、今天也还没排上的训练日。 */
export function makeupChoices(week, today) {
  const onToday = new Set(week.days.find((d) => d.date === today)?.routines.map((r) => r.id));
  return week.remaining.filter((r) => !onToday.has(r.id));
}

/** 删掉某天的单日安排后会是什么（「恢复按计划」选项上写明结果）。 */
export function planWithoutOverride(state, date, today) {
  const dayPlan = { ...state.dayPlan };
  delete dayPlan[date];
  return planRoutines({ ...state, dayPlan }, date, today);
}

/**
 * 同步读最新原文 → 用最新状态重做校验和选位 → 一次写回；读不懂时不写，顺延的两天同时成败。
 * change：{ type: 'set' | 'restore' | 'makeup' | 'postpone', date, id? }，id 是训练日 ID 或 'rest'。
 * 返回 { movedTo, changed }；changed 是实际改了的日期，为空时没有写任何东西。
 */
export function saveTrainingChange(change, today, storage = globalThis.localStorage, now = Date.now()) {
  if (!isDateKey(today)) throw new Error('今天的日期无效');
  let raw = null;
  try { raw = JSON.parse(storage.getItem(GYM_STATE_KEY)); } catch { /* 读失败也绝不覆盖 */ }
  if (!isObject(raw) || !Array.isArray(raw.routines) || !isObject(raw.week)
      || (raw.dayPlan !== undefined && !isObject(raw.dayPlan))
      || (raw.workouts !== undefined && !Array.isArray(raw.workouts))) {
    throw new Error('暂时读不到完整的训练计划，请先打开训练');
  }
  const state = normalizeGymState(raw);
  const week = trainingWeek(state, today);
  const { type, date, id } = change;
  const day = week.days.find((d) => d.date === date);
  if (!day || date < today) throw new Error('只能改今天到本周日的安排');
  if (day.done) throw new Error('这天已练完，不能改安排');

  const before = raw.dayPlan || {};
  const dayPlan = { ...before };
  const pins = [];
  let movedTo = null;
  const pin = (target, value) => {
    if (value !== 'rest' && !state.routines.some((r) => r.id === value)) throw new Error('找不到这个训练日，请重新选择');
    dayPlan[target] = value;
    pins.push([target, value]);
  };
  switch (type) {
    case 'restore':
      delete dayPlan[date];
      break;
    case 'set':
      pin(date, id);
      break;
    case 'makeup':
      if (date !== today) throw new Error('补练只能排在今天');
      if (!week.remaining.some((r) => r.id === id)) throw new Error('这个训练日本周已经练过了');
      pin(date, id);
      break;
    case 'postpone': {
      if (date !== today) throw new Error('只能顺延今天的训练');
      const target = postponeTarget(week, today);
      if (!target.date) throw new Error(target.reason);
      pin(today, 'rest');
      pin(target.date, day.routines[0].id);
      movedTo = target.date;
      break;
    }
    default:
      throw new Error('未知的安排操作');
  }
  // 轮换开着时，openGym 的规则可能让单日安排不按所选生效：宁可拒绝，也不显示一个打开训练后对不上的结果。
  const next = normalizeGymState({ ...raw, dayPlan });
  for (const [target, value] of pins) {
    if (value === 'rest') continue;
    const effective = planRoutines(next, target, today);
    if (effective.length !== 1 || effective[0].id !== value) {
      throw new Error('训练里开着轮换，这天排不成单独这一项，请到训练里调整');
    }
  }

  const changed = Object.keys({ ...before, ...dayPlan }).filter((d) => before[d] !== dayPlan[d]);
  if (!changed.length) return { movedTo, changed };
  const edited = { ...(isObject(raw.edited) ? raw.edited : {}) };
  for (const d of changed) edited[`dayPlan.${d}`] = now;
  try {
    storage.setItem(GYM_STATE_KEY, JSON.stringify({ ...raw, dayPlan, edited }));
  } catch {
    throw new Error('未能保存训练安排，请检查本机存储后重试');
  }
  try {
    storage.setItem(GYM_STATE_WID_KEY, now.toString(36) + Math.random().toString(36).slice(2, 8));
  } catch {
    // 安排已经存好；版本标记只影响别处开着的训练页
  }
  return { movedTo, changed };
}
