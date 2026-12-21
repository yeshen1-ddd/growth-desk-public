/**
 * 只读适配：同源 /gym/ 的 openGym 把全部数据存在 localStorage['gym_state_v1']。
 * 此统计适配器只读。用户确认后的联合备份恢复由 gym-backup.js 单独处理。
 *
 * 结构按 gym/assets 构建核实（详见 gym-src/GYM-SOURCE.md），不是猜的：
 * - 扁平对象，没有多档案（profiles）包装；workouts[] 都是点了「结束」保存的训练，进行中的在 active，不计；
 * - workouts[].d、dayPlan 的键、bodyweight[].d 都是 YYYY-MM-DD（训练开始时设备本地日期，用户在上海时区）；
 * - week 的键是 JS getDay()：0=周日 … 6=周六，值是 routineId 或其数组；dayPlan[日期] 覆盖 week，可为 'rest'；
 * - 轮换（queue/rotation）按 openGym 自己的规则插在 dayPlan 与 week 之间（本文件逐条移植）；
 * - bodyweight[].w 与 targetW 按 state.unit（'kg' | 'lb'）存，lb 换算成 kg；每天至多一条体重，按日期排序。
 * 以下函数都不抛错：缺字段、坏 JSON、空状态、无法识别的结构（如多档案包装）都返回安全的空结果。
 */

export const GYM_STATE_KEY = 'gym_state_v1';
export const GYM_URL = '/gym/';

const LB_PER_KG = 2.2046226218;
const WEEKDAY_LABELS = Object.freeze(['周日', '周一', '周二', '周三', '周四', '周五', '周六']);
const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** 至少要有其中一个键，才认作 openGym 状态（openGym 写入时总会带上全部默认键） */
const KNOWN_KEYS = Object.freeze(['workouts', 'bodyweight', 'routines', 'week', 'dayPlan', 'unit', 'targetW']);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isId = (v) => (typeof v === 'string' && v !== '') || (typeof v === 'number' && Number.isFinite(v));

// ---------- 日期（全部按日历键计算，与设备时区无关） ----------

export function isDateKey(value) {
  if (typeof value !== 'string') return false;
  const m = DATE_KEY_RE.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

function keyToUTC(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function utcToKey(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

/** 时间戳（毫秒或 ISO 字符串）→ 上海日期键；上海不实行夏令时，固定 UTC+8 */
export function shanghaiDateKey(input = Date.now()) {
  const ms = typeof input === 'string' ? Date.parse(input) : input;
  if (!Number.isFinite(ms)) return null;
  const local = new Date(ms + 8 * 3600 * 1000);
  if (!Number.isFinite(local.getTime())) return null;
  const key = local.toISOString().slice(0, 10);
  return isDateKey(key) ? key : null;
}

export function addDaysKey(dateKey, days) {
  return utcToKey(keyToUTC(dateKey) + days * 86400000);
}

/** 与 openGym 一致：0=周日 … 6=周六 */
export function weekdayOf(dateKey) {
  return new Date(keyToUTC(dateKey)).getUTCDay();
}

/** 周一为一周开始 */
export function mondayOf(dateKey) {
  return addDaysKey(dateKey, -((weekdayOf(dateKey) + 6) % 7));
}

// ---------- 读取与规整 ----------

/** 训练归属日期：优先 openGym 记下的 d；缺失或损坏时按开始（其次结束）时间的上海日期 */
export function workoutDateKey(w) {
  if (!isObject(w)) return null;
  if (isDateKey(w.d)) return w.d;
  return shanghaiDateKey(w.start ?? NaN) ?? shanghaiDateKey(w.end ?? NaN);
}

function toKg(value, unit) {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(n) || n <= 0) return null;
  return unit === 'lb' ? Math.round((n / LB_PER_KG) * 10) / 10 : Math.round(n * 100) / 100;
}

/** 把任意解析结果规整成下面各函数可放心使用的形状（不修改传入对象） */
export function normalizeGymState(raw) {
  const src = isObject(raw) ? raw : {};
  const routines = (Array.isArray(src.routines) ? src.routines : [])
    .filter((r) => isObject(r) && isId(r.id))
    // name 保留原文：openGym 判断轮换是否练过时按原名比较；显示时再用 displayName 兜底
    .map((r) => ({ id: r.id, name: typeof r.name === 'string' ? r.name : '', ex: Array.isArray(r.ex) ? r.ex : [] }));
  const week = {};
  if (isObject(src.week)) {
    for (const [k, v] of Object.entries(src.week)) {
      if (/^[0-6]$/.test(k)) week[k] = [].concat(v ?? []).filter(isId);
    }
  }
  const dayPlan = {};
  if (isObject(src.dayPlan)) {
    for (const [k, v] of Object.entries(src.dayPlan)) {
      if (isDateKey(k) && isId(v)) dayPlan[k] = v;
    }
  }
  const workouts = (Array.isArray(src.workouts) ? src.workouts : [])
    // 导入损坏/不完整的历史时，只有能确认已经结束的训练才参与统计和轮换。
    .filter((w) => isObject(w) && w.end != null && shanghaiDateKey(w.end) !== null && w.end !== 0)
    .map((w) => ({ raw: w, date: workoutDateKey(w) }))
    .filter((w) => w && w.date);
  const unit = src.unit === 'lb' ? 'lb' : 'kg';
  const bodyweight = (Array.isArray(src.bodyweight) ? src.bodyweight : [])
    .filter((b) => isObject(b) && isDateKey(b.d))
    .map((b) => ({ date: b.d, kg: toKg(b.w, unit), t: Number.isFinite(b.t) ? b.t : 0 }))
    .filter((b) => b.kg !== null);
  return {
    unit,
    routines,
    week,
    dayPlan,
    queue: isObject(src.queue) ? src.queue : null,
    workouts,
    bodyweight,
    targetKg: toKg(src.targetW, unit),
  };
}

/** 解析 localStorage 里的原始字符串。status：ok | empty | invalid | unrecognized */
export function parseGymState(text) {
  if (text === null || text === undefined || text === '') return { status: 'empty', state: normalizeGymState({}) };
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { status: 'invalid', state: null };
  }
  if (parsed === null) return { status: 'empty', state: normalizeGymState({}) };
  if (!isObject(parsed)) return { status: 'invalid', state: null };
  if (!KNOWN_KEYS.some((k) => k in parsed)) {
    // 空对象 = 空状态；有内容却没有任何已知键（例如多档案包装）就不猜，按无法识别处理
    return Object.keys(parsed).length ? { status: 'unrecognized', state: null } : { status: 'empty', state: normalizeGymState({}) };
  }
  return { status: 'ok', state: normalizeGymState(parsed) };
}

/** 同源只读 localStorage。读不到（隐私模式、被禁用、抛错）时 status 为 unavailable。 */
export function readGymState(storage) {
  let text;
  try {
    const store = storage === undefined ? globalThis.localStorage : storage;
    if (!store || typeof store.getItem !== 'function') return { status: 'unavailable', state: null };
    text = store.getItem(GYM_STATE_KEY);
  } catch {
    return { status: 'unavailable', state: null };
  }
  return parseGymState(text);
}

// ---------- 计划：逐条移植 openGym history 分块的 lr / dn / pn / mn / hn / G / K ----------

const routineIdsOf = (w) => (Array.isArray(w?.routineIds) ? w.routineIds : w?.routineId ? [w.routineId] : []);
const routineExists = (S, id) => S.routines.some((r) => r.id === id);

function activeQueue(S) {
  const q = S.queue;
  if (!q || !Array.isArray(q.ids)) return null;
  const ids = q.ids.filter((id, i) => q.ids.indexOf(id) === i && routineExists(S, id));
  if (!ids.length) return null;
  const since = Number.isFinite(q.since) ? q.since : 0;
  const startsOn = isDateKey(q.startsOn) ? q.startsOn : shanghaiDateKey(since);
  return { ...q, ids, startsOn, since };
}

function queueRoutineDone(S, q, rid) {
  const name = S.routines.find((r) => r.id === rid)?.name;
  return S.workouts.some(({ raw: w }) =>
    routineIdsOf(w).includes(rid) &&
    ((Number.isFinite(w.start) && w.start >= q.since) ||
      (q.strict !== true && isDateKey(w.d) && w.d >= q.startsOn && typeof w.name === 'string' && w.name.split(' + ').includes(name)))
  );
}

function queueRemaining(S) {
  const q = activeQueue(S);
  return q ? q.ids.filter((id) => !queueRoutineDone(S, q, id)) : [];
}

function queuePick(S, remaining, date, today) {
  const pins = Object.entries(S.dayPlan)
    .filter(([iso, id]) => iso >= today && remaining.includes(id))
    .map(([iso, id]) => ({ iso, id }));
  const hit = pins.find((p) => p.iso === date);
  return hit ? hit.id : (remaining.find((id) => !pins.some((p) => p.id === id)) ?? null);
}

function queueFirstDay(q, today) {
  return today > q.startsOn ? today : q.startsOn;
}

function queueRoutineOn(S, date, today) {
  const q = activeQueue(S);
  if (!q) return null;
  const first = queueFirstDay(q, today);
  return date === first ? queuePick(S, queueRemaining(S), first, today) : null;
}

function queueOpensOn(S, date, today) {
  const q = activeQueue(S);
  return !!q && date === queueFirstDay(q, today) && queueRemaining(S).length > 0;
}

function queueStateOf(S, id) {
  const q = activeQueue(S);
  if (!q || !id || !q.ids.includes(id)) return null;
  return queueRoutineDone(S, q, id) ? 'done' : 'open';
}

/** 某天计划的训练（routine 对象数组，空数组即休息日）：dayPlan 覆盖 week，轮换按 openGym 规则插入 */
export function planRoutines(S, date, today) {
  if (!S || !isDateKey(date) || !isDateKey(today)) return [];
  const pinned = S.dayPlan[date];
  let ids;
  if (pinned === 'rest') {
    ids = [];
  } else {
    const qs = queueStateOf(S, pinned);
    if (!qs && pinned && routineExists(S, pinned)) {
      ids = [pinned];
    } else {
      const weekIds = (S.week[String(weekdayOf(date))] || []).filter((id) => routineExists(S, id));
      const fromQueue = qs === 'open' ? pinned : queueRoutineOn(S, date, today);
      const others = fromQueue || queueOpensOn(S, date, today) ? weekIds.filter((id) => !S.queue.ids.includes(id)) : weekIds;
      ids = fromQueue ? [fromQueue, ...others] : others;
    }
  }
  return ids.map((id) => S.routines.find((r) => r.id === id)).filter(Boolean);
}

const displayName = (r) => r.name.trim() || '未命名训练';

/** 今天的计划：{ rest, routines, names }，names 与 openGym 首页一样用「 + 」连接 */
export function todayPlan(S, today) {
  const routines = planRoutines(S, today, today);
  return { rest: routines.length === 0, routines, names: routines.map(displayName).join(' + ') };
}

/**
 * 区间内（含两端）按 openGym 计划要练的天数：每天的计划同 planRoutines（dayPlan 覆盖周表、可为休息，轮换按 openGym 规则插入），
 * 有动作的计划日才算（与今日页「本周计划数」同一口径）。复盘的「计划训练次数」用它，训练日程只以 openGym 为准。
 * 没有 openGym 数据（读不到状态，或还没有任何训练计划）时返回 null，与「都没排」的 0 区分；日期无效也返回 null。
 */
export function plannedTrainingCount(S, startKey, endKey, today) {
  if (!S || !S.routines?.length || !isDateKey(startKey) || !isDateKey(endKey) || !isDateKey(today)) return null;
  let n = 0;
  for (let date = startKey; date <= endKey; date = addDaysKey(date, 1)) {
    if (planRoutines(S, date, today).some((r) => r.ex.length > 0)) n += 1;
  }
  return n;
}

/** 下一次训练（从明天起 7 天内第一个有动作的计划日，同 openGym 首页的「下次训练」） */
export function nextTraining(S, today) {
  if (!S || !isDateKey(today)) return null;
  for (let n = 1; n <= 7; n++) {
    const date = addDaysKey(today, n);
    const routines = planRoutines(S, date, today);
    if (routines.some((r) => r.ex.length > 0)) {
      const weekday = weekdayOf(date);
      return { date, weekday, weekdayLabel: WEEKDAY_LABELS[weekday], name: displayName(routines[0]) };
    }
  }
  return null;
}

// ---------- 统计 ----------

/** 已完成（已结束保存）的训练，按日期升序：[{ date }] */
export function completedWorkouts(S) {
  return (S?.workouts || []).map((w) => ({ date: w.date })).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

export function isDoneOn(S, dateKey) {
  return !!S?.workouts.some((w) => w.date === dateKey);
}

/** 这一天最后结束的那场训练的名字（openGym 按计划名或「自由训练」命名）；没有时为空串 */
export function doneNameOn(S, dateKey) {
  let last = null;
  for (const w of S?.workouts || []) {
    if (w.date !== dateKey) continue;
    if (!last || Number(w.raw.end) >= Number(last.raw.end)) last = w;
  }
  return typeof last?.raw.name === 'string' ? last.raw.name.trim() : '';
}

/** 本周（周一至今天，上海日期）已结束的训练次数；同一天两场算两次 */
export function weekCount(S, today) {
  if (!S || !isDateKey(today)) return 0;
  const monday = mondayOf(today);
  return S.workouts.filter((w) => w.date >= monday && w.date <= today).length;
}

/** 最新体重 { date, kg }（同日取较晚记录） */
export function latestWeight(S) {
  let best = null;
  for (const b of S?.bodyweight || []) {
    if (!best || b.date > best.date || (b.date === best.date && b.t >= best.t)) best = b;
  }
  return best ? { date: best.date, kg: best.kg } : null;
}

export function targetWeight(S) {
  return S?.targetKg ?? null;
}

/** openGym 里有没有任何用户可见数据（用于今日页判断「是否还没有任何记录」） */
export function hasGymData(S) {
  return !!S && (S.workouts.length > 0 || S.bodyweight.length > 0 || S.routines.length > 0);
}

/** 今日卡片 / 身体页用的汇总。read 为 readGymState() 的结果，today 为上海日期键。 */
export function summarizeGym(read, today = shanghaiDateKey()) {
  const status = read?.status || 'unavailable';
  const S = read?.state || null;
  if (!S) {
    return { available: false, status, today, hasData: false, plan: null, doneToday: false, doneName: '', weekCount: 0, next: null, latestWeight: null, targetKg: null };
  }
  const plan = todayPlan(S, today);
  return {
    available: true,
    status,
    today,
    hasData: hasGymData(S),
    plan: { rest: plan.rest, names: plan.names },
    doneToday: isDoneOn(S, today),
    doneName: doneNameOn(S, today),
    weekCount: weekCount(S, today),
    next: plan.rest ? nextTraining(S, today) : null,
    latestWeight: latestWeight(S),
    targetKg: targetWeight(S),
  };
}

/**
 * 训练入口（今日页「训练」一行、身体页训练卡共用）：按今天的状态给一句状态和入口文案。
 * - 今天有计划、还没练：state 'todo'，主按钮「开始训练」
 * - 今天已经练完（不论计划）：state 'done'，次按钮「查看训练」，不再用「开始训练」
 * - 休息日：state 'rest'，不放按钮，显示下次训练（整行仍可点进 openGym）
 * - 读不到 openGym：state 'unavailable'，「打开训练」
 * 入参是 summarizeGym() 的结果；不读写任何存储。
 */
export function trainingEntry(gym) {
  if (!gym?.available || !gym.plan) {
    return { state: 'unavailable', value: '暂时读不到训练记录', next: '', actionText: '打开训练', stateText: '' };
  }
  if (gym.doneToday) {
    const name = gym.doneName || (gym.plan.rest ? '' : gym.plan.names);
    return { state: 'done', value: name ? `${name} 已练完` : '今天练过了', next: '', actionText: '查看训练', stateText: '已完成' };
  }
  if (!gym.plan.rest) {
    return { state: 'todo', value: gym.plan.names, next: '', actionText: '开始训练', stateText: '未完成' };
  }
  const next = gym.next ? `下次 ${gym.next.weekdayLabel} ${gym.next.name}` : '还没排下次训练';
  return { state: 'rest', value: '今天休息', next, actionText: null, stateText: '休息日' };
}

/** 复盘等跨期统计用：读不到时返回 null（区别于「没有记录」的空数组） */
export function readCompletedWorkouts(storage) {
  const read = readGymState(storage);
  return read.state ? completedWorkouts(read.state) : null;
}
