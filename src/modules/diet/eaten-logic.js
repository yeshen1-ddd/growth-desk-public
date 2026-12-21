import { calculatePortion, searchFoods } from './logic.js';
// 所有营养均按当前份量，而非每百克；不修改历史餐食快照。
export const nameKey = text => String(text ?? '').normalize('NFKC').replace(/\s+/g,'').toLowerCase();
export const mealName = items => items.map(i=>i.name).join(' + ');
const count = t => Number.isSafeInteger(t.useCount) && t.useCount > 0 ? t.useCount : 0;
const recent = t => t.lastUsedAt || t.createdAt || '';
export const touched = (t, now) => ({...t,useCount:count(t)+1,lastUsedAt:now,updatedAt:now});
export function totals(items) {
  return items.reduce((s,i)=>({protein:s.protein+i.protein,kcal:s.kcal+i.kcal,
    grams:s.grams == null || i.grams == null ? null : s.grams+i.grams}),{protein:0,kcal:0,grams:0});
}
export function similarTemplate(a,b) {
  const names=t=>[t.name,t.recognizedName].map(nameKey).filter(Boolean);
  if(names(a).some(n=>names(b).includes(n))) return true;
  if (a.items.length !== b.items.length) return false;
  const remaining=[...b.items];
  return a.items.every(i=>{
    const at=remaining.findIndex(j=>nameKey(i.name)===nameKey(j.name) &&
      ['protein','kcal'].every(k=>Math.abs(i[k]-j[k]) <= Math.max(k==='protein'?1:8,0.12*Math.max(i[k],j[k]))));
    if(at<0)return false;
    remaining.splice(at,1);return true;
  });
}
export function rememberTemplate(templates,draft,now) {
  const prev=templates.find(t=>similarTemplate(t,draft));
  return touched(prev ? {...prev,photo:prev.photo || draft.photo || null} : {...draft,useCount:0},now);
}
export function mergeTemplates(keep,other) {
  // 保留选定的名字；如果只有另一条已校准，用已校准的营养快照。
  const basis=!keep.calibrated && other.calibrated ? other : keep;
  return {...keep,items:basis.items,calibrated:Boolean(basis.calibrated),photo:keep.photo||other.photo||null,
    useCount:count(keep)+count(other),lastUsedAt:[recent(keep),recent(other)].sort().at(-1)};
}
export function sortedTemplates(rows,mode='frequent',query='') {
  const q=nameKey(query);
  return rows.filter(t=>[t.name,...t.items.map(i=>i.name)].some(x=>nameKey(x).includes(q))).sort((a,b)=>{
    const times=recent(b).localeCompare(recent(a)), counts=count(b)-count(a);
    return (mode==='recent'? times||counts : counts||times) || a.name.localeCompare(b.name,'zh');
  });
}
export function portionFactor(t,grams) {
  const base=totals(t.items).grams;
  if(!(base>0 && Number.isFinite(grams) && grams>0)) throw Error('请填写有效克数；未知克重请按倍数选择。');
  return grams/base;
}
export const itemCalibrated=(t,i)=>Boolean(i.calibrated ?? (t.calibrated && !t.items.some(x=>x.calibrated)));
export function portionItems(t,factor) {
  if(!(Number.isFinite(factor)&&factor>0)) throw Error('份量必须大于零');
  return t.items.map(i=>({...i,...Object.fromEntries(['grams','amount','protein','kcal','carbs','fat'].map(k=>
    [k,i[k]==null?null:i[k]*factor])),calibrated:itemCalibrated(t,i)}));
}
export function fitImage(w,h,max=320) {
  if (![w,h,max].every(v=>Number.isFinite(v)&&v>0)) throw Error('照片尺寸无效');
  const r=Math.min(1,max/Math.max(w,h));
  return [Math.max(1,Math.round(w*r)),Math.max(1,Math.round(h*r))];
}
export const accuracy = t => t.calibrated ? '已校准' : t.items.some(i=>i.source==='AI 估算') ? 'AI 估算' : '参考值';

// 单品使用次数从已记下的餐食统计，沿用食物库的基准与品牌信息。
export function foodChoices(foods, meals, mode, query='') {
  const usage = new Map();
  for (const row of meals) {
    if (!row.foodId) continue;
    const last = usage.get(row.foodId) || {useCount:0,lastUsedAt:''};
    last.useCount++;
    if (row.createdAt > last.lastUsedAt) last.lastUsedAt = row.createdAt;
    usage.set(row.foodId,last);
  }
  return sortedTemplates(searchFoods(foods,query).map(food=>{
    const grams = food.basis==='100g' && !food.servingGrams;
    let portion;
    try { portion = grams ? calculatePortion(food,100,'克') : calculatePortion(food,1,'份'); }
    catch { return {id:food.id,food,name:food.name,items:[]}; }
    const item = {name:food.name,foodId:food.id,source:'食物库',note:food.note,...portion};
    const stats = usage.get(food.id);
    return {id:food.id,food,name:food.name,items:[item],...stats,createdAt:stats?.lastUsedAt || ''};
  }),mode);
}
