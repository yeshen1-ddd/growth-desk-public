// 同一份校验与合并代码由 Node 测试、生成器和 /gym/ 的启动补丁共用。
const obj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const pos = v => Number.isSafeInteger(v) && v > 0;
const str = v => typeof v === 'string' && !!v.trim();
const day = v => /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString().slice(0,10) === v;
const unique = xs => new Set(xs).size === xs.length;

export function validPlan(p, known) {
  if (!obj(p) || p.opengym_plan !== 1 || !str(p.name) || !Array.isArray(p.routines) ||
      !p.routines.length || !obj(p.week) || !obj(p.exceptions) || !Array.isArray(p.customEx)) return false;
  if (!p.customEx.every(x => obj(x) && /^gd:[a-z0-9-]+$/.test(x.id) && str(x.n) && str(x.bp))) return false;
  const custom = p.customEx.map(x => x.id);
  if (!unique(custom) || !p.routines.every(r => obj(r) && /^gd-r-[A-Za-z0-9_-]+$/.test(r.id) &&
    str(r.name) && Array.isArray(r.ex) && r.ex.length && r.ex.every(x => obj(x) &&
      (custom.includes(x.id) || (typeof x.id === 'string' && /^\d+$/.test(x.id) && known(x.id))) &&
      pos(x.sets) && str(x.note) && (x.restSec === undefined || pos(x.restSec)) &&
      (x.mode === 'time' ? pos(x.sec) : x.mode === 'reps' && pos(x.repsMin) && x.repsMax === x.reps &&
        pos(x.reps) && x.reps >= x.repsMin)))) return false;
  const ids = p.routines.map(r => r.id);
  return unique(ids) && custom.every(id => p.routines.some(r => r.ex.some(x => x.id === id))) &&
    Object.keys(p.week).length === 7 && Object.entries(p.week).every(([k,v]) =>
      /^[0-6]$/.test(k) && Array.isArray(v) && unique(v) && v.every(id => ids.includes(id))) &&
    Object.entries(p.exceptions).every(([k,v]) => day(k) && (v === 'rest' || ids.includes(v)));
}

export async function contentHash(plan) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(plan)));
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2,'0')).join('');
}

// 返回 null 表示不允许写入；调用者在网络/校验完成后才读取最新本机状态。
// synced 是上次同步写进 dayPlan 的「日期 → 值」。今天起：当前值仍等于它的日期跟随新版（改值或撤回）；
// 用户改过或清掉的保留用户的，并继续记着，以后的版本也不接管；没同步过的日期只补空着的。过去的日期不动。
// 返回新状态和新的同步记录。
export function mergePlan(state, p, today, known, synced) {
  if (!obj(state) || !Array.isArray(state.routines) || !obj(state.week) ||
      (state.customEx !== undefined && !Array.isArray(state.customEx)) ||
      (state.dayPlan !== undefined && !obj(state.dayPlan)) || !day(today) || !validPlan(p, known)) return null;
  const custom = [...(state.customEx || [])], mapping = new Map();
  for (const x of p.customEx) {
    const byId = custom.find(c => c?.id === x.id);
    if (byId && (byId.n !== x.n || byId.bp !== x.bp)) return null;
    const existing = byId || custom.find(c => c?.n === x.n && c?.bp === x.bp && str(c.id));
    if (!existing) custom.push({...x, custom:true});
    mapping.set(x.id, existing?.id || x.id);
  }
  const routines = p.routines.map(r => ({...r, ex:r.ex.map(x => ({...x, id:mapping.get(x.id) || x.id}))}));
  const next = {...state, routines, week:p.week};
  if (custom.length !== (state.customEx || []).length) next.customEx = custom;
  const removed = new Set(state.routines.map(r => r?.id).filter(id => id && !routines.some(r => r.id === id)));
  const before = state.dayPlan || {}, dates = {...before}, record = {};
  const last = Object.fromEntries(Object.entries(obj(synced) ? synced : {}).filter(([d,v]) => day(d) && str(v)));
  for (const [date,id] of Object.entries(before)) if (day(date) && date >= today && removed.has(id)) delete dates[date];
  for (const date of new Set([...Object.keys(last), ...Object.keys(p.exceptions)])) {
    if (date < today) continue;
    const value = Object.hasOwn(p.exceptions, date) ? p.exceptions[date] : undefined;
    if (Object.hasOwn(last, date)) {
      if (before[date] !== last[date]) record[date] = last[date];
      else if (value === undefined) delete dates[date];
      else dates[date] = record[date] = value;
    } else if (value !== undefined && !Object.hasOwn(before, date)) dates[date] = record[date] = value;
  }
  if (Object.keys(dates).length || state.dayPlan) next.dayPlan = dates;
  return {state:next, synced:record};
}

// 同步文件格式。格式号与旧版例外不进摘要：旧运行时把它们算进摘要、对不上就跳过，不会按旧规则套用新版。
export const SYNC_FORMAT = 2;
const RECORD = 'gd:gym-plan:exceptions';

// 上次同步写过的日期。旧运行时不留记录，只能按随版发布的该版例外推算；同步前备份里已有的日期是用户自己排的。
function lastSynced(storage, version, legacy) {
  const read = key => { try { return JSON.parse(storage.getItem(key)); } catch { return null; } };
  const record = read(RECORD);
  if (obj(record) && record.version === version && obj(record.dates)) return record.dates;
  const old = obj(legacy) && obj(legacy[version]) ? legacy[version] : {}, prior = read('gd:gym-plan:before-v' + version)?.dayPlan;
  return Object.fromEntries(Object.entries(old).filter(([date]) => !(obj(prior) && Object.hasOwn(prior, date))));
}

export async function syncPlan({load, storage, today, known, reload}) {
  try {
    const doc = await load();
    const key = 'gd:gym-plan:version', stateKey = 'gym_state_v1';
    const current = () => Number(storage.getItem(key) ?? 0);
    if (!obj(doc) || doc.format !== SYNC_FORMAT) return false;
    const {version,hash,format,legacyExceptions,...plan} = doc;
    if (!pos(version) || !(version > current()) ||
        !validPlan(plan, known) || await contentHash(plan) !== hash) return false;
    // 摘要计算是异步的；从这里到落盘不再 await，避免覆盖同一标签页刚写的训练。
    const apply = () => {
      const oldVersion = current();
      if (!Number.isSafeInteger(oldVersion) || oldVersion < 0 || doc.version <= oldVersion) return false;
      const raw = storage.getItem(stateKey), oldRecord = storage.getItem(RECORD);
      const state = raw === null ? {routines:[],week:{}} : JSON.parse(raw);
      // 示例只写入空白模板库；等待网络的这段时间里，用户可能已创建或导入了计划。
      if (doc.sampleOnly === true && (state.routines?.length || Object.keys(state.dayPlan || {}).length ||
          Object.values(state.week || {}).some(ids => ids?.length) || oldVersion !== 0)) return false;
      const merged = mergePlan(state, plan, today(), known, lastSynced(storage, oldVersion, legacyExceptions));
      if (!merged) return false;
      const backup = 'gd:gym-plan:before-v' + doc.version;
      if (storage.getItem(backup) === null) storage.setItem(backup, JSON.stringify({
        version:oldVersion, routines:state.routines, week:state.week, dayPlan:state.dayPlan, customEx:state.customEx
      }));
      storage.setItem(stateKey, JSON.stringify(merged.state));
      let recorded = false;
      try {
        storage.setItem(RECORD, JSON.stringify({version:doc.version, dates:merged.synced}));
        recorded = true;
        storage.setItem(key, String(doc.version));
      } catch (err) {
        if (raw === null) storage.removeItem(stateKey); else storage.setItem(stateKey, raw);
        if (recorded) { if (oldRecord === null) storage.removeItem(RECORD); else storage.setItem(RECORD, oldRecord); }
        throw err;
      }
      reload();
      return true;
    };
    // 包成 async：回调同步抛错时有的实现（Node 24）不释放锁，之后的同步会一直等。
    return globalThis.navigator?.locks ? await navigator.locks.request(key, async () => apply()) : apply();
  } catch { return false; }
}

export function startGymPlan(known) {
  // 不等待网络，不影响首屏；加载不到或失效都保留原计划。
  void syncPlan({known, load:async () => {
    const res = await fetch('/gym/plan-sync.json', {cache:'no-store', redirect:'error'});
    if (!res.ok) return null;
    return res.json();
  }, get storage(){return localStorage}, today:() => {
    const d = new Date();
    return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
  }, reload:() => location.reload()}).catch(()=>{});
}
