import { lastPortions, changed } from './portions.js';
import { makeTemplate, makeMeal, foodFromMeal } from './logic.js';
import { nameKey, mealName, rememberTemplate, similarTemplate, portionItems, touched } from './eaten-logic.js';
import { meta } from './controls.js';

export async function savePhotoMeal(ctx,records,{name,photo,calibrated,recognizedName}) {
  const now=ctx.date.nowISO();
  await ctx.db.changeRecords(['foods','mealTemplates'],['foods','meals','mealTemplates'],({foods,mealTemplates})=>{
    const byName=new Map(foods.map(f=>[nameKey(f.name),f]));
    const added=[];
    for(const row of records) {
      const key=nameKey(row.name);
      if (!byName.has(key)) {
        const f=foodFromMeal(row,meta(ctx,'food'));
        f.note=[row.calibrated?'已校准':'AI 估算 · 参考值',f.note].filter(Boolean).join(' · ');
        byName.set(key,f);added.push(f);
      }
      row.foodId=byName.get(key).id;
    }
    const draft={...makeTemplate(name || mealName(records),records,meta(ctx,'tpl')),photo,calibrated,recognizedName:recognizedName || name || mealName(records)};
    return {put:{foods:added,meals:records,mealTemplates:[rememberTemplate(mealTemplates,draft,now)]}};
  });
}

// 读版本、写本餐快照和更新组合共用同一个事务，避免部分写入。
export async function saveSelection(ctx,entries,{date,mealType,saveNew,adjusted}) {
  const now=ctx.date.nowISO();
  let records;
  await ctx.db.changeRecords(['mealTemplates'],['meals','mealTemplates'],({mealTemplates})=>{
    const writes=new Map(), selected=[];
    for (const {template,items,factor=1,index,update=false,adjustedItems} of entries) {
      const scaled=items || portionItems(template,factor);
      const picked=index==null ? scaled : [scaled[index]];
      selected.push(...picked);
      if (template.food) continue;
      const fresh=mealTemplates.find(t=>t.id===template.id);
      if (!fresh || fresh.updatedAt!==template.updatedAt) {
        const error=Error('组合「'+template.name+'」已变更，请重新选择后再记下。');
        error.code='STALE_TEMPLATE';
        throw error;
      }
      const next=touched(fresh,now);
      const chosen=adjustedItems ?? (adjusted && entries.length===1 ? adjusted : picked);
      if (update && chosen.length && changed(fresh.items,chosen)) {
        next.items=makeTemplate(fresh.name,chosen,meta(ctx,'tpl',fresh)).items;
        next.calibrated=true;
        delete next.lastPortions;
      } else if (index==null && chosen.length && (!adjusted || adjustedItems || entries.length===1)) {
        next.lastPortions=lastPortions(fresh,chosen);
      }
      writes.set(next.id,next);
    }
    const items=adjusted || selected;
    if (!entries.length || !items.length) throw Error('请先选择组合或单品');
    records=items.map(i=>makeMeal(i,{...meta(ctx,'meal'),date,mealType}));
    if (saveNew && (entries.length>1 || entries[0].index!=null)) {
      const draft={...makeTemplate(mealName(items),items,meta(ctx,'tpl')),photo:entries.find(e=>e.template.photo)?.template.photo || null,calibrated:items.every(i=>i.calibrated)};
      const existing=mealTemplates.find(t=>similarTemplate(t,draft));
      const target=existing || draft;
      if (!writes.has(target.id)) writes.set(target.id,touched(target,now));
    }
    return {put:{meals:records,mealTemplates:[...writes.values()]}};
  });
  return records;
}

export function saveError(error) {
  if (error?.name==='QuotaExceededError') return '本机存储空间不足，请腾出空间后重试。';
  if (error?.name==='AbortError') return '本机写入中断，请再试一次。';
  return /[一-龥]/.test(error?.message) ? error.message : '本机数据库写入失败，请检查可用空间后重试。';
}

// 只在用户确认合并后重指编号。过去吃了什么、吃了多少均保留原快照。
export async function mergeFoods(ctx,keep,other) {
  const tables=['foods','meals','mealTemplates'];
  await ctx.db.changeRecords(tables,tables,({foods,meals,mealTemplates})=>{
    if (keep.id===other.id || ![keep,other].every(f=>foods.some(x=>x.id===f.id && x.updatedAt===f.updatedAt)))
      throw Error('单品已变更，请重新打开详情');
    const refers=row=>row.foodId===other.id;
    const replace=row=>refers(row) ? {...row,foodId:keep.id} : row;
    const templates=mealTemplates.filter(t=>t.items.some(refers)).map(t=>({
      ...t,items:t.items.map(replace),updatedAt:ctx.date.nowISO(),
    }));
    return {put:{meals:meals.filter(refers).map(replace),mealTemplates:templates},remove:{foods:[other.id]}};
  });
}
