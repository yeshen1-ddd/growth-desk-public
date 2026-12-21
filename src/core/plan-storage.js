import { uid } from './ids.js';
import { activePackForDate, validatePlanPack } from './plan-pack.js';
import { todayKey } from './date.js';

// 生效的计划包换了版本时，把蛋白目标和热量参考值写进饮食设置，并记下来源（同一写事务）。
// 来源标记记的是「版本 + 目标值」，不是导入记录的 ID：同一份计划再确认导入一次会生成新记录，
// 但版本和目标都没变，不算换版本，不覆盖你在饮食设置里手改的目标；同版本改了目标值才重新写。
// 旧标记存的是导入记录 ID：等于当前生效的那条时，说明已经同步过，只把标记升级成新格式，不动数值。
// 蛋白和热量各有一个标记；热量是后加的，已经同步过蛋白的老用户下次启动时也会补写一次热量。
const PROTEIN_MARKER='plan.appliedProteinFrom', KCAL_MARKER='plan.appliedKcalFrom';
const proteinSig=r=>'v:'+r.packVersion+'|'+r.pack.targets.proteinG.join('-');
const kcalSig=r=>'v:'+r.packVersion+'|'+r.pack.targets.kcal;
export async function syncPlanProtein(db,key=todayKey(),records) {
  const active=activePackForDate(records??await db.getAll('planPacks'),key);
  const [proteinFrom,kcalFrom]=(await Promise.all([db.get('settings',PROTEIN_MARKER),db.get('settings',KCAL_MARKER)])).map(r=>r?.value);
  if (!active) {
    const stale=[[PROTEIN_MARKER,proteinFrom],[KCAL_MARKER,kcalFrom]].filter(([,from])=>from!==undefined).map(([m])=>m);
    // 两个标记在同一个事务里删，不会只清掉一半
    if (stale.length) await db.changeRecords([],['settings'],()=>({remove:{settings:stale}}));
    return null;
  }
  const rows=[];
  const sync=(marker,from,sig,values)=>{
    if (from===sig) return;
    if (from===active.id) rows.push({key:marker,value:sig});
    else rows.push(...values,{key:marker,value:sig});
  };
  const [min,max]=active.pack.targets.proteinG;
  sync(PROTEIN_MARKER,proteinFrom,proteinSig(active),[{key:'diet.proteinMin',value:min},{key:'diet.proteinMax',value:max}]);
  sync(KCAL_MARKER,kcalFrom,kcalSig(active),[{key:'diet.kcalTarget',value:active.pack.targets.kcal}]);
  if (rows.length) await db.putMany('settings',rows);
  return active;
}

// 每次确认都新增一条，不按周期或版本覆盖历史。
export async function savePlanPack(db,pack,source,key=todayKey()) {
  const check=validatePlanPack(pack);
  if (!check.ok) throw new Error(check.errors.join('；'));
  if (!['file','paste'].includes(source)) throw new Error('导入来源无效');
  const saved=await db.put('planPacks',{id:uid('plan'),packVersion:pack.version,periodStart:pack.period.start,
    periodEnd:pack.period.end,importedAt:new Date().toISOString(),source,pack});
  await syncPlanProtein(db,key);
  return saved;
}
