/** 在仓库根目录运行 node scripts/build-gym-plan.mjs。 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {validPlan, contentHash, SYNC_FORMAT} from '../gym-src/plan-sync.mjs';
import {writeGymPlan, DEFAULT_GYM_DIR} from './patch-gym.mjs';

const src = new URL('../gym-src/', import.meta.url);
const fail = message => { throw Error(message); };
const text = x => typeof x === 'string' && x.trim();
const pos = x => Number.isSafeInteger(x) && x > 0;
const range = v => Array.isArray(v) && v.length === 2 && v.every(pos) && v[1] >= v[0];
const map = v => v !== null && typeof v === 'object' && !Array.isArray(v);
// 旧运行时同步过的版本 → 当时的日期例外（ID 已编译）。只增不改，随每版发布。
const legacyOk = v => map(v) && Object.entries(v).every(([k,x]) => /^[1-9]\d*$/.test(k) && map(x) &&
  Object.entries(x).every(([d,id]) => /^\d{4}-\d{2}-\d{2}$/.test(d) && text(id)));

export function compile(source, known) {
  const rid = x => typeof x === 'string' && /^[A-Za-z0-9_-]+$/.test(x) ? 'gd-r-' + x : fail('无效训练日 ID');
  const custom = new Map();
  const routines = source.days.map(d => ({
    id:rid(d.id), name:d.name, ex:d.exercises.map(x => {
      if (!text(x.name) || !text(x.rir) || typeof x.note !== 'string' ||
          (x.restSeconds !== null && !range(x.restSeconds)) ||
          (x.perSide !== undefined && typeof x.perSide !== 'boolean')) fail('动作或休息字段无效：' + x.name);
      if (x.id.startsWith('gd:')) {
        const def = {id:x.id,n:x.name,bp:x.bodyPart};
        if (custom.has(x.id) && JSON.stringify(custom.get(x.id)) !== JSON.stringify(def)) fail('自定义动作 ID 冲突：' + x.id);
        custom.set(x.id,def);
      }
      const exercise = {id:x.id,sets:x.sets,weight:0,note:[
        x.name, 'RIR ' + x.rir, x.restSeconds && '组间休息 ' + [...new Set(x.restSeconds)].join('–') + ' 秒', x.note
      ].filter(Boolean).join('；')};
      if (x.restSeconds) exercise.restSec = x.restSeconds[0];
      if (x.perSide) exercise.side = true;
      if (range(x.reps) && x.seconds === undefined) {
        Object.assign(exercise,{mode:'reps',prog:'double',repsMin:x.reps[0],repsMax:x.reps[1],reps:x.reps[1]});
      } else if (pos(x.seconds) && x.reps === undefined) Object.assign(exercise,{mode:'time',sec:x.seconds});
      else fail('次数或时长无效：' + x.name);
      return exercise;
    })
  }));
  const week = Object.fromEntries(Object.entries(source.week).map(([k,v]) => [k,v.map(rid)]));
  const exceptions = Object.fromEntries(Object.entries(source.exceptions).map(([k,v]) => [k,v==='rest'?v:rid(v)]));
  const plan = {opengym_plan:1, ...(source.sampleOnly === true && {sampleOnly:true}), name:source.name, period:source.period, notes:source.notes,
    unit:'kg', routines, week, customEx:[...custom.values()], exceptions};
  if (!validPlan(plan,known)) fail('计划结构、动作库 ID 或日期引用无效');
  return plan;
}

export async function release(plan, previous) {
  const hash = await contentHash(plan);
  if (previous && (!pos(previous.version) || !/^[0-9a-f]{64}$/.test(previous.hash))) fail('旧版发布记录损坏');
  const legacy = previous?.legacyExceptions;
  if (legacy !== undefined && !legacyOk(legacy)) fail('旧版日期例外记录损坏');
  const version = previous?.hash === hash ? previous.version : (previous?.version ?? 0) + 1;
  if (!pos(version)) fail('版本号超出范围');
  // 摘要只算计划本身；格式号与旧版例外在摘要之外（见 plan-sync.mjs 的 SYNC_FORMAT）。
  return {version, hash, format:SYNC_FORMAT, ...(legacy && {legacyExceptions:legacy}), ...plan};
}

export async function build(dir=DEFAULT_GYM_DIR) {
  const {EXDB,EXALIAS} = await import('../gym-src/opengym/frontend/src/lib/exercises-data.js');
  const ids = new Set(EXDB.map(x=>x.id));
  const plan = compile(JSON.parse(fs.readFileSync(new URL('plan.json',src),'utf8')), id => ids.has(id) || ids.has(EXALIAS[id]));
  const ledger = fileURLToPath(new URL('plan-release.json',src));
  const previous = fs.existsSync(ledger) ? JSON.parse(fs.readFileSync(ledger,'utf8')) : null;
  const doc = await release(plan, previous);
  writeGymPlan(dir,doc);
  // 留在源目录，使 --from 刷新整个 gym/ 也不会重置版本号。
  fs.writeFileSync(ledger,JSON.stringify({version:doc.version,hash:doc.hash,
    ...(doc.legacyExceptions && {legacyExceptions:doc.legacyExceptions})},null,2)+'\n');
  console.log('训练计划 v'+doc.version+'，SHA-256 '+doc.hash);
}
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) await build();
