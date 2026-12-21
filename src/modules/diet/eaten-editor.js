import {controls,grid,meta} from './controls.js';
import {makeTemplate} from './logic.js';
import {mergeTemplates} from './eaten-logic.js';

export function editEaten(ctx,template,others,onChange) {
  const {el,stack,field,num,btn,modal,note}=controls(ctx);
  const title=field({label:'组合名称',value:template.name});
  const fields=template.items.map(i=>({protein:num('蛋白质（克）',i.protein),kcal:num('热量（千卡）',i.kcal),
    carbs:num('碳水（克）',i.carbs),fat:num('脂肪（克）',i.fat)}));
  const body=stack(title.el,...fields.map((f,k)=>stack(el('strong',null,template.items[k].name),grid(ctx,f))));
  async function finish(message) {await sheet.close();ctx.toast(message);await onChange();}
  const save=btn('保存修改',async()=>{
    const items=template.items.map((i,k)=>{
      const values=Object.fromEntries(Object.entries(fields[k]).map(([key,f])=>[key,f.getValue()]));
      return {...i,...values,calibrated:i.calibrated||Object.keys(values).some(key=>values[key]!==(i[key]??null))};
    });
    const fresh=makeTemplate(title.getValue(),items,meta(ctx,'tpl',template));
    await ctx.db.put('mealTemplates',{...template,...fresh,calibrated:template.calibrated||items.some(i=>i.calibrated)});
    await finish('已保存；过去记下的餐食不会改变');
  },'primary',{block:true});
  const candidates=others.filter(t=>t.id!==template.id);
  if(candidates.length) {
    const select=field({label:'要并入本组合的重复项',type:'select',options:candidates.map(t=>({label:t.name,value:t.id}))});
    body.append(el('details',{className:'diet-details'},el('summary',null,'合并重复项'),stack(select.el,
      note('保留当前名称、合计使用次数；优先保留已校准的值，两份均校准时保留当前值。'),
      btn('合并到当前组合',async()=>{
        const id=select.getValue(), other=candidates.find(t=>t.id===id);
        if(!other || !await ctx.ui.confirmDialog({title:'合并这两个组合？',message:other.name+' → '+template.name,confirmText:'合并'}))return;
        await ctx.db.changeRecords(['mealTemplates'],['mealTemplates'],({mealTemplates})=>{
          const a=mealTemplates.find(t=>t.id===template.id),b=mealTemplates.find(t=>t.id===id);
          if(!a||!b)throw Error('组合已变更，请重新打开');
          return {put:{mealTemplates:[{...mergeTemplates(a,b),updatedAt:ctx.date.nowISO()}]},remove:{mealTemplates:[id]}};
        });
        await finish('已合并重复项');
      }))));
  }
  body.append(btn('删除组合',async()=>{
    if(!await ctx.ui.confirmDialog({title:'删除「'+template.name+'」？',message:'只删除这个组合，不影响已记下的餐食。',danger:true,confirmText:'删除'}))return;
    await ctx.db.delete('mealTemplates',template.id);await finish('已删除组合');
  },'danger'));
  const sheet=modal('管理组合',body,save);
}
