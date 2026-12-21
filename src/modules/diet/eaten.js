import { selectEntry, portionEditor } from './portion-editor.js';
import { changed } from './portions.js';
import { adjustMeal } from './say.js';
import { controls, currentMeal, prefs, mealPicker, fmt, fmtKcal } from './controls.js';
import { sortedTemplates, totals, foodChoices } from './eaten-logic.js';
import { saveSelection, saveError } from './eaten-store.js';
import { editEaten } from './eaten-editor.js';
import { editFood } from './library.js';
import { ensureFoods } from './presets.js';
import { logged } from './entry.js';

const nutrition = t => fmtKcal(t.kcal)+' 千卡 · 蛋白 '+fmt(t.protein)+' g';
const keyOf = t => (t.food ? 'food:' : 'tpl:')+t.id;

export async function eaten(host,ctx) {
  const {el,stack,field,btn,note,saveBtn}=controls(ctx);
  const today=ctx.date.todayKey(), date=ctx.query?.date || today;
  if (!ctx.date.isValidDateKey(date)) return host.append(note('日期无效，请返回饮食页。'));
  await ensureFoods(ctx);
  const p=await prefs(ctx);
  let templates, foods, meals, sort='frequent';
  const selection=new Map();
  let modifiedKeys='';
  const search=field({label:'搜索组合或单品',type:'search',placeholder:'输入名称或品牌'});
  const meal=mealPicker(ctx,currentMeal(p.starts),'记入餐次');
  const list=stack(), status=el('div',{'aria-live':'polite',className:'eaten-total'});
  const order=ctx.ui.segmented({value:sort,options:[{value:'frequent',label:'常吃'},{value:'recent',label:'最近'}],
    onChange:value=>{sort=value;draw();}});
  const add=btn('新增单品',()=>editFood(ctx,null,{name:search.getValue().trim(),basis:'100g',spice:'未知'},reload),'ghost',{size:'compact'});
  const update=field({type:'switch',label:'同时更新这个常吃组合',value:false});
  const saveNew=field({type:'switch',label:'存成新组合',value:false});
  const conflict=btn('重新读取组合',async()=>{await reload();conflict.classList.add('hidden');},'ghost',{block:true,className:'hidden'});
  const error=el('div',{className:'eaten-error hidden',role:'alert'});
  const adjust=btn('让 AI 改',()=>adjustMeal(ctx,date,meal.getValue(),[...selection.values()]),'tinted');
  let saving=false;
  const save=saveBtn('记下',async b=>{
    if (saving) return;
    saving=true;
    const entries=[...selection.values()].map(entry=>({...entry,items:[...entry.items],
      update:!entry.template.food && update.getValue() && changed(entry.template.items,entry.items)}));
    const mealType=meal.getValue();
    let records;
    const write=async()=>{records=await saveSelection(ctx,entries,{date,mealType,saveNew:saveNew.getValue()});};
    try {
      if (b && ctx.ui.saveMorph) await ctx.ui.saveMorph(b,write);
      else await write();
    } catch (err) {
      saving=false;
      conflict.classList.toggle('hidden',err.code!=='STALE_TEMPLATE');
      error.textContent=saveError(err)+' 已保留选择。';
      error.classList.remove('hidden');
      return;
    }
    logged(records,'常吃的');
    ctx.toast('已记入'+mealType);
    ctx.navigate(date===today?'/diet':'/diet/day/'+date,{replace:true});
  });
  const footer=el('div',{className:'eaten-footer stack-sm'},status,error,conflict,update.el,saveNew.el,
    el('div',{className:'eaten-actions'},adjust,save));

  function updateTotal() {
    const entries=[...selection.values()];
    const items=entries.flatMap(s=>s.items);
    const invalid=entries.some(e=>e.controls.some(c=>c.invalid));
    const modified=entries.filter(e=>!e.template.food && changed(e.template.items,e.items));
    update.el.classList.toggle('hidden',!modified.length);
    const label=update.el.querySelector?.('.gd-field-label');
    if (label) label.textContent=modified.length>1 ? '同时更新这 '+modified.length+' 个常吃组合' : '同时更新这个常吃组合';
    const keys=modified.map(e=>e.template.id).sort().join('|');
    if (keys!==modifiedKeys) update.setValue(false);
    modifiedKeys=keys;
    saveNew.el.classList.toggle('hidden',entries.length<2);
    if (entries.length<2) saveNew.setValue(false);
    save.disabled=adjust.disabled=invalid || saving;
    error.classList.add('hidden');
    conflict.classList.add('hidden');
    for (const entry of entries) {
      if (entry.summary) entry.summary.textContent='本次 '+nutrition(totals(entry.items));
    }
    footer.classList.toggle('hidden',!items.length);
    status.textContent=invalid ? '请检查所选食物的份量' : '已选 '+items.length+' 样 · '+nutrition(totals(items));
  }
  async function reload() {
    [templates,foods,meals]=await Promise.all(['mealTemplates','foods','meals'].map(table=>ctx.db.getAll(table)));
    const available=new Map([...templates,...foodChoices(foods,meals,sort)].map(t=>[keyOf(t),t]));
    for (const [key,entry] of selection) {
      const t=available.get(key);
      if (!t) selection.delete(key);
      else if ((t.food || t).updatedAt !== (entry.template.food || entry.template).updatedAt)
        selection.set(key,selectEntry(t));
    }
    draw();
  }
  function tile(t) {
    const key=keyOf(t), selected=selection.get(key);
    const image=/^data:image\/jpeg;base64,/i.test(t.photo||'')
      ? el('img',{src:t.photo,alt:'',className:'eaten-thumb',loading:'lazy'})
      : el('span',{className:'eaten-thumb eaten-monogram','aria-hidden':'true'},Array.from(t.name)[0]);
    const summary=el('span',null,!t.items.length?'资料不完整，点「…」补充':(t.food?.brand?t.food.brand+' · ':'')+nutrition(totals(t.items)));
    if (selected) selected.summary=summary;
    const pick=el('button',{type:'button',className:'eaten-pick','aria-pressed':String(!!selected),
      'aria-label':(selected?'取消选择':'选择')+'：'+t.name,onClick:()=>{
        if (!t.items.length) return editFood(ctx,t.food,null,reload,foods);
        if (selected) selection.delete(key);
        else selection.set(key,selectEntry(t));
        draw();
        if (!selected) selection.get(key)?.summary?.closest?.('.eaten-card')?.scrollIntoView({block:'start'});
      }},image,el('span',{className:'eaten-info'},el('strong',null,t.name),
        summary,
        el('small',null,(t.food ? (t.items[0]?.grams ? fmt(t.items[0].grams)+' g' : t.items.length ? '1 份' : '份量未知') : t.items.length+' 样')+
          (t.useCount?' · 用过 '+t.useCount+' 次':'')+(selected?' · 已选':''))));
    const more=btn('…',()=>t.food ? editFood(ctx,t.food,null,reload,foods) : editEaten(ctx,t,templates,reload),
      'ghost',{ariaLabel:'管理：'+t.name,size:'compact',className:'eaten-more'});
    const details=selected ? selected.items.map((_,i)=>portionEditor(ctx,selected,i,updateTotal,()=>{
      selected.items.splice(i,1);
      selected.controls.splice(i,1);
      if (!selected.items.length) selection.delete(key);
      draw();
    })) : [];
    return el('div',{className:'eaten-card'+(selected?' is-picked':'')},el('div',{className:'eaten-row'},pick,more),details);
  }
  function draw() {
    const q=search.getValue().trim();
    const groups=[['组合',sortedTemplates(templates,sort,q)],['单品',foodChoices(foods,meals,sort,q)]];
    const sections=groups.filter(([,rows])=>rows.length).map(([title,rows])=>
      ctx.ui.section({title,children:el('div',{className:'eaten-list'},rows.map(tile))}));
    list.replaceChildren(...(sections.length?sections:[ctx.ui.emptyState({title:'没有找到组合或单品',
      description:'换个关键词试试，已选内容会保留。',compact:true})]));
    updateTotal();
  }
  search.input.addEventListener('input',draw);
  host.append(search.el,el('div',{className:'eaten-row'},order,add),meal.el,
    note((date===today?'':'补记 '+date+'。')+'预置营养与份量均为参考值，点「…」可修改。'),list,footer);
  await reload();
}
