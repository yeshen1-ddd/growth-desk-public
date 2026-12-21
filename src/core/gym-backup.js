import { GYM_STATE_KEY, parseGymState } from './gym.js';

const PREFIX = 'gd:gym-plan:';
export const sensitiveField = key => /(?:api.?key|credentials?|passwords?|secrets?|(?:access|refresh|auth)?token|private.?key)$/i.test(key);
const plain = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const clean = (_, value) => sensitiveField(_) ? undefined : value;

function planKeys(storage) {
  return Array.from({length: storage.length}, (_, i) => storage.key(i)).filter(key => key?.startsWith(PREFIX));
}

function safePlan(value) {
  try {
    const raw = JSON.parse(value), sanitized = JSON.stringify(raw, clean);
    return sanitized === JSON.stringify(raw) ? value : sanitized;
  } catch { return value; }
}

export function readGymBackup(storage) {
  const raw = storage.getItem(GYM_STATE_KEY);
  const plans = Object.fromEntries(planKeys(storage).map(k => [k,storage.getItem(k)]));
  return normalizeGymBackup({state: raw === null ? null : JSON.parse(raw), plans});
}

export function normalizeGymBackup(gym) {
  if (!plain(gym) || !plain(gym.plans) || (gym.state !== null && !plain(gym.state)) ||
      Object.entries(gym.plans).some(([k,v]) => !k.startsWith(PREFIX) || typeof v !== 'string')) {
    throw Error('训练备份的状态或计划键无效。');
  }
  if (gym.state && !['ok','empty'].includes(parseGymState(JSON.stringify(gym.state)).status)) throw Error('无法识别训练状态。');
  for (const key of ['workouts','bodyweight','routines','customEx']) {
    if (gym.state?.[key] != null && !Array.isArray(gym.state[key])) throw Error('训练数据字段无效：' + key);
  }
  return {state: JSON.parse(JSON.stringify(gym.state, clean)), plans: Object.fromEntries(
    Object.entries(gym.plans).filter(([k]) => !sensitiveField(k)).map(([k,v]) => [k,safePlan(v)]))};
}

export function gymCounts(gym) {
  return [gym?.state?.workouts?.length || 0, gym?.state?.bodyweight?.length || 0];
}

// 保全原始字串；空间不足时不继续覆盖。局部写入失败则回滚训练和计划键。
export function restoreGymBackup(storage, gym) {
  const next = normalizeGymBackup(gym);
  const keys = [...new Set([GYM_STATE_KEY, ...planKeys(storage), ...Object.keys(next.plans)])];
  const before = new Map(keys.map(k => [k, storage.getItem(k)]));
  const original = before.get(GYM_STATE_KEY);
  if (original !== null) {
    const prefix = 'gd:gym-restore:' + new Date().toISOString();
    let key = prefix, i = 0;
    while (storage.getItem(key) !== null) key = prefix + ':' + ++i;
    storage.setItem(key, original);
  }
  const after = {...next.plans, [GYM_STATE_KEY]: next.state === null ? null : JSON.stringify(next.state)};
  const changed = [];
  const undo = () => {
    for (const key of changed.slice().reverse()) {
      if (before.get(key) === null) storage.removeItem(key); else storage.setItem(key, before.get(key));
    }
  };
  try {
    for (const key of keys) {
      if (after[key] == null) storage.removeItem(key); else storage.setItem(key, after[key]);
      changed.push(key);
    }
  } catch (error) {
    undo();
    throw error;
  }
  return undo;
}
