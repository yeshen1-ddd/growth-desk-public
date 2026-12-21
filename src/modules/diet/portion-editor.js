import { controls, fmt, fmtKcal } from './controls.js';
import { eggParts } from './variants.js';
import { changePart, eggPart, quantity, resize, initialItems } from './portions.js';

export function selectEntry(template) {
  const items=initialItems(template).map((item,origin)=>({...item,origin}));
  const controls=items.map((item,i)=>({
    anchor:template.items[i],invalid:false,
    byGram:item.unit==='克' && item.grams!==template.items[i].grams,
  }));
  return {template,items,controls};
}

export function portionEditor(ctx,entry,index,onChange,remove) {
  const {el,btn,note}=controls(ctx);
  const state=entry.controls[index];
  const root=el('div',{className:'eaten-item'});
  const heading=el('strong'), info=note('');
  const number=el('input',{type:'number',inputmode:'decimal',min:'0',step:'any',className:'gd-input'});
  const unit=btn('',()=>{state.byGram=!state.byGram;state.invalid=false;render();onChange();},'ghost',{size:'compact'});
  const choice=el('div',{className:'eaten-options'});
  const step=direction=>{
    const delta=state.byGram ? 10 : eggPart(state.anchor) ? 1 : 0.5;
    number.value=Math.max(delta,+(Number(number.value)+direction*delta).toFixed(4));
    apply();
  };
  const minus=btn('−',()=>step(-1),'secondary',{ariaLabel:'减少'+state.anchor.name});
  const plus=btn('＋',()=>step(1),'secondary',{ariaLabel:'增加'+state.anchor.name});
  const row=el('div',{className:'eaten-step'},minus,number,plus,unit);
  const detail=()=>{
    const item=entry.items[index];
    heading.textContent=item.name;
    info.textContent=state.invalid ? '请填写大于零的份量' :
      (item.grams ? fmt(item.grams)+' g · ' : '')+fmtKcal(item.kcal)+' 千卡 · 蛋白 '+fmt(item.protein)+' g';
    number.setAttribute('aria-invalid',String(state.invalid));
  };
  function apply() {
    try {
      entry.items[index]={...resize(state.anchor,Number(number.value),state.byGram),origin:entry.items[index].origin};
      state.invalid=false;
    } catch { state.invalid=true; }
    detail();
    onChange();
  }
  function render() {
    const item=entry.items[index];
    const part=eggPart(item);
    const count=quantity(state.anchor);
    const current=item.grams && state.anchor.grams ? count*item.grams/state.anchor.grams : quantity(item);
    number.value=+(state.byGram ? item.grams : current).toFixed(4);
    const label=state.byGram ? '克' : part ? '个' : '份';
    number.setAttribute('aria-label',item.name+'的数量（'+label+'）');
    unit.textContent=label+(item.grams ? ' ⇄' : '');
    unit.disabled=!item.grams;
    unit.setAttribute('aria-label',item.name+(state.byGram?'切到数量':'切到克数'));
    choice.replaceChildren();
    if (part) {
      for (const key of Object.keys(eggParts)) {
        const button=btn(key,()=>{
          const selected=entry.items[index];
          const amount=selected.grams && state.anchor.grams ? count*selected.grams/state.anchor.grams : quantity(selected);
          const item=changePart(state.anchor,key,amount);
          state.anchor={...changePart(state.anchor,key,1),origin:selected.origin};
          entry.items[index]={...item,origin:selected.origin};
          state.byGram=false;
          state.invalid=false;
          render();
          onChange();
        },key===part?'tinted':'secondary',{size:'compact'});
        button.setAttribute('aria-pressed',String(key===part));
        choice.append(button);
      }
    }
    detail();
  }
  number.addEventListener('input',apply);
  root.append(el('div',{className:'eaten-row'},heading,btn('去掉',remove,'ghost',{size:'compact'})),info,row);
  if (eggPart(state.anchor)) root.append(choice,note('换部位按 USDA 大号鸡蛋参考值计算。'));
  render();
  return root;
}
