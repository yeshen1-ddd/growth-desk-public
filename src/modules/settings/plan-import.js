import { activePackForDate, diffPacks, validatePlanPack } from '../../core/plan-pack.js';
import { savePlanPack, syncPlanProtein } from '../../core/plan-storage.js';

export async function planImportCard(ctx) {
  const {el,button,card}=ctx.ui;
  const lines=items=>el('ul',{className:'stack-sm'},items.map(s=>el('li',null,s)));
  // 校验通过也可能有提示（例如计划包带了训练日程：不使用，训练日程只在「训练」里改）
  const notices=warnings=>(warnings??[]).map(text=>ctx.ui.notice({tone:'warning',text}));
  const out=el('div',{'aria-live':'polite',className:'stack-sm'});
  const history=el('div',{className:'stack-sm'});
  const file=el('input',{type:'file',accept:'.json,application/json,text/plain',hidden:true});
  const paste=el('textarea',{className:'gd-input',rows:3,'aria-label':'粘贴计划包',placeholder:'粘贴 JSON 或带代码块的回复'});
  let records=[],revision=0;
  async function refresh() {
    records=await ctx.db.getAll('planPacks');
    const active=records.length ? activePackForDate(records,ctx.date.todayKey()) : null;
    history.replaceChildren(el('strong',null,'历史版本'));
    if (!records.length) history.append(el('p',{className:'text-muted'},'尚未导入计划包'));
    for (const r of records.slice().sort((a,b)=>b.importedAt.localeCompare(a.importedAt))) {
      const info=el('summary',{className:'gd-history-summary'},r.periodStart+' 至 '+r.periodEnd+(active?.id===r.id?' · 正在生效':''));
      const del=button({text:'删除此版',variant:'danger',onClick:async()=>{
        if (!await ctx.ui.confirmDialog({title:'删除这个计划版本？',message:'其他版本与健康记录会保留。',confirmText:'确认删除',danger:true})) return;
        try { await ctx.db.delete('planPacks',r.id); await syncPlanProtein(ctx.db,ctx.date.todayKey()); reset(); await refresh(); ctx.toast('版本已删除'); }
        catch {ctx.toast('删除失败，请检查本地存储');}
      }});
      history.append(el('details',null,info,lines(diffPacks(null,r.pack)),del));
      info.append(el('small',{className:'text-muted gd-history-meta'},'版本 '+r.packVersion+' · '+new Date(r.importedAt).toLocaleString('zh-CN')));
    }
  }
  function reset(){revision++;out.replaceChildren();}
  function preview(input,source) {
    reset();
    let parsed;
    if (source==='paste') parsed=ctx.ai.parseReply(input,validatePlanPack);
    else {
      try { const pack=JSON.parse(input.replace(/^\uFEFF/,'')); parsed={...validatePlanPack(pack),data:pack}; }
      catch {parsed={ok:false,errors:['文件不是有效的 JSON，请检查格式']};}
    }
    if (!parsed.ok) {out.append(el('strong',null,'计划包未通过校验'),lines(parsed.errors));return;}
    const pack=parsed.data,warnings=parsed.warnings;
    const old=activePackForDate(records,ctx.date.todayKey());
    const changes=diffPacks(old?.pack,pack);
    const save=ctx.ui.saveButton({text:'确认导入',onClick:async()=>{
      if (save.disabled) return;
      save.disabled=true;
      try {
        await savePlanPack(ctx.db,pack,source); reset(); paste.value=''; await refresh();
        out.append(el('strong',null,'已导入 · 版本 '+pack.version),...notices(warnings)); ctx.toast('计划包已导入');
      }
      catch {ctx.toast('导入未完成，请查看历史并检查本地存储');save.disabled=false;}
    }});
    out.append(el('strong',null,old?'导入预览 · 与当前计划比较':'导入预览 · 计划摘要'),
      el('p',null,'版本 '+pack.version+' · '+pack.period.start+' 至 '+pack.period.end),...notices(warnings),
      lines(changes.length?changes:['计划内容没有变化']),save,button({text:'取消预览',variant:'ghost',onClick:reset}));
  }
  file.addEventListener('change',async()=>{
    const selected=file.files[0]; reset(); const token=revision;
    if (!selected) return;
    try {const input=await selected.text();if(token===revision) preview(input,'file');}
    catch {if(token===revision) out.textContent='无法读取文件，请重新选择';}
    file.value='';
  });
  paste.addEventListener('input',reset);
  await refresh();
  return card({id:'set-plan',title:'计划包',subtitle:'只保存在本机，确认预览后才会生效。',children:[
    el('div',{className:'stack-md'},file,button({text:'选择计划包文件',variant:'tinted',onClick:()=>file.click()}),paste,
      button({text:'预览粘贴内容',variant:'secondary',onClick:()=>preview(paste.value,'paste')}),out,history)]});
}
