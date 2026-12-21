import { eggParts } from './variants.js';
import { itemCalibrated } from './eaten-logic.js';

const keys=['grams','kcal','protein','carbs','fat'];
export function eggPart(item) {
  if (!item.name.includes('蛋')) return null;
  if (/蛋黄/.test(item.name)) return '只吃蛋黄';
  if (/蛋白(?!粉)|蛋清/.test(item.name)) return '只吃蛋白';
  return '整个';
}

export function quantity(item) {
  const part=eggPart(item);
  if (part && item.grams && (item.unit!=='份' || item.grams/item.amount > 1.5*eggParts[part].grams))
    return Math.max(1,Math.round(item.grams/eggParts[part].grams));
  return item.unit==='份' ? item.amount : 1;
}

// 每次以原快照为基准，避免先改成克数再改回份数时四舍五入。
export function resize(item,value,byGram=false) {
  const base=byGram ? item.grams : quantity(item);
  if (!(base>0 && Number.isFinite(value) && value>0)) throw Error('请填写大于零的份量');
  const ratio=value/base;
  const scaled=Object.fromEntries(keys.map(k=>[k,item[k]==null ? null : item[k]*ratio]));
  return {...item,...scaled,grams:byGram ? value : scaled.grams,amount:value,unit:byGram?'克':'份'};
}

export function changePart(item,part,count=quantity(item)) {
  const ref=eggParts[part];
  if (!eggPart(item) || !ref) throw Error('暂时没有这个部位的参考值');
  return resize({...ref,unit:'份',amount:1,source:'食物库',note:'USDA 大号鸡蛋参考值，不含油和调味料'},count);
}

export function changed(before,after) {
  return before.length!==after.length || before.some((a,i)=>{
    const b=after[i];
    return a.name!==b.name || keys.some(k=>(a[k]??null)!==(b[k]??null)) ||
      (!a.grams && (a.amount??1)!==(b.amount??1));
  });
}

export function initialItems(t) {
  return t.items.map((item,i)=>{
    const base={...item,calibrated:itemCalibrated(t,item)};
    const last=t.lastPortions?.[i];
    return last?.name===item.name && last.amount>0 && (!last.byGram || item.grams)
      ? resize(base,last.amount,last.byGram) : base;
  });
}

export function lastPortions(t,items) {
  return t.items.map((item,i)=>{
    const row=items.some(x=>x.origin!=null) ? items.find(x=>x.origin===i) : items[i];
    if (row?.name!==item.name || !row.amount) return null;
    return {name:item.name,amount:row.amount,byGram:row.unit==='克'};
  });
}

const label=i=>i.name+' '+(i.grams ? +i.grams.toFixed(1)+' g' : (i.amount||1)+' 份');
export function describeChanges(before,after) {
  const rest=new Set(before);
  const matches=after.map(item=>{
    const old=[...rest].find(x=>x.name===item.name);
    if (old) rest.delete(old);
    return old;
  });
  const lines=[];
  after.forEach((item,i)=>{
    const old=matches[i] || (before.length===after.length && rest.has(before[i]) ? before[i] : null);
    if (!old) lines.push('新增 '+label(item));
    else if (changed([old],[item])) {
      rest.delete(old);
      lines.push('已改 '+label(old)+' → '+label(item)+(label(old)===label(item)?'（营养值）':''));
    }
  });
  return lines.concat([...rest].map(x=>'去掉 '+label(x)));
}

// 单组合可以直接确认全部清单，混选时只认明确的组号，不根据顺序猜归属。
export function adjustedGroups(entries,items) {
  return entries.map((entry,i)=>entry.template.food ? [] : entries.length===1 ? items :
    items.filter(item=>item.group===i+1));
}
