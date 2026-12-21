import { adjustedGroups, describeChanges, changed } from './portions.js';
import { saveSelection, saveError } from './eaten-store.js';
import { controls, currentMeal, mealPicker, prefs } from './controls.js';
import { ADJUST_SCHEMA, VISION_JSON_SCHEMA, adjustPrompt, textMealPrompt, validateTextReply } from './ai-prompts.js';
import { commitVisionMeals, mountVisionPreview } from './vision.js';
import { mealName } from './eaten-logic.js';
import { logged } from './entry.js';

export async function estimateText(ai, prompt, signal, adjusting=false) {
  const cfg = await ai.getConfig();
  if (!cfg.canDirectCall || !ai.generateJson) return { bridge: true };
  let name = '';
  const result = await ai.generateJson({
    provider: cfg.provider, baseURL: cfg.baseURL, model: cfg.model,
    prompt, signal, jsonSchema: adjusting ? ADJUST_SCHEMA : VISION_JSON_SCHEMA,
    validator(raw) {
      name = typeof raw?.mealName === 'string' ? raw.mealName.trim() : '';
      const check = validateTextReply(raw,true,adjusting);
      return check.ok ? {...check, warnings:[]} : check;
    },
  });
  return {...result, name, bridge:['OFFLINE','NO_API_KEY'].includes(result.code)};
}

// 直连与粘贴都在同一个可编辑预览中核对，保存前再次校验。
function confirmText(ctx, date, group, prompt, result, entries) {
  const { field, stack, modal, saveBtn, note, el } = controls(ctx);
  const meal = mealPicker(ctx, group);
  const name = field({label:'组合名称'});
  const before=entries?.flatMap(e=>e.items);
  const changes=stack();
  let modifiedKeys='';
  const update=field({type:'switch',label:'同时更新这个常吃组合',value:false});
  let preview, sheet, suggested = result.name;
  const mount = (items, host, getConfirmButton) => {
    suggested ||= mealName(items);
    name.setValue(suggested);
    preview = mountVisionPreview(ctx, items, host, {
      prependNodes:entries ? [meal.el,changes] : [name.el, meal.el], getConfirmButton,
      onUpdate:entries ? next=>{
        const lines=describeChanges(before,next);
        changes.replaceChildren(...(lines.length ? lines.map(line=>el('div',{className:'text-sm font-semibold'},line)) : [note('清单未变化')]));
        const groups=adjustedGroups(entries,next);
        const targets=entries.filter((e,i)=>groups[i].length && changed(e.template.items,groups[i]));
        const canUpdate=targets.length>0;
        const label=update.el.querySelector('.gd-field-label');
        label.textContent=entries.length===1 ? '同时更新这个常吃组合' : '同时更新：'+targets.map(t=>t.template.name).join('、');
        update.el.classList.toggle('hidden',!canUpdate);
        const keys=targets.map(t=>t.template.id).sort().join('|');
        if (keys!==modifiedKeys) update.setValue(false);
        modifiedKeys=keys;
      } : undefined,
    });
    if (entries) host.append(update.el);
  };
  const path=date === ctx.date.todayKey() ? '/diet' : '/diet/day/'+date;
  const write = () => commitVisionMeals({...ctx,path}, preview.getItems(), {
    deferRefresh:!result.bridge,
    date, mealType:meal.getValue(), name:name.getValue(), recognizedName:suggested,
    saveRecords:entries ? async records=>{
      const rows=preview.getItems();
      const groups=adjustedGroups(entries,records.map((r,i)=>({...r,group:rows[i].group})));
      const selected=entries.map((e,i)=>({...e,adjustedItems:groups[i],update:update.getValue()}));
      try {
        return await saveSelection(ctx,selected,{date,mealType:meal.getValue(),adjusted:records});
      } catch (error) { throw Error(saveError(error)); }
    } : undefined,
    acknowledged:preview.getAcknowledged(), calibrated:preview.isCalibrated(), onLogged:logged,
  });
  if (result.bridge) {
    sheet = ctx.ai.openSheet({
      title:entries?'调整清单':'文字估算', prompt, confirmText:'记下',
      description:'复制提示词发给 AI，再粘贴回复，核对后记下。',
      validator(raw) {
        suggested = typeof raw?.mealName === 'string' ? raw.mealName.trim() : '';
        return validateTextReply(raw,false,!!entries);
      },
      renderPreview:(items, host) => mount(items, host, () =>
        [...sheet.bodyEl.querySelectorAll('button')].find(b => (b.querySelector('[data-fx-label]') ?? b).textContent.trim() === '记下')),
      onConfirm:write,
    });
    return;
  }
  const host = stack();
  const save = saveBtn('记下', async b => {
    if (b && ctx.ui.saveMorph) await ctx.ui.saveMorph(b,write);
    else await write();
    await sheet.close();
    ctx.navigate(path,{replace:true});
  });
  mount(result.data, host, () => save);
  sheet = modal(entries?'确认调整':'确认这一餐', host, save);
}

export async function say(host, ctx) {
  const { field, card, btn, note, stack } = controls(ctx);
  const date = ctx.query?.date || ctx.date.todayKey();
  if (!ctx.date.isValidDateKey(date)) return host.append(note('日期无效，请返回饮食页。'));
  const p = await prefs(ctx);
  const meal = mealPicker(ctx,currentMeal(p.starts));
  const text = field({label:'这一餐吃了什么？',type:'textarea',rows:6,
    hint:'可以点键盘上的麦克风直接说',
    placeholder:'早上两个水煮蛋只吃了蛋白，一杯 250ml 纯牛奶，一片全麦面包'});
  const status = stack();
  const run = async bridge => {
    const description = text.getValue().trim();
    text.setError(description ? '' : '请先说说这一餐吃了什么');
    if (!description) return text.input.focus();
    const prompt = textMealPrompt(description);
    const controller = new AbortController();
    const group = meal.getValue();
    if (!bridge) status.replaceChildren(ctx.ui.loadingState({text:'正在估算这一餐…'}),
      btn('取消估算',()=>controller.abort(),'ghost'));
    direct.disabled = copy.disabled = true;
    try {
      const result = bridge ? {bridge:true} : await estimateText(ctx.ai,prompt,controller.signal);
      if (ctx.signal?.aborted || controller.signal.aborted) return;
      if (!result.ok && !result.bridge) throw Error(result.errors?.join('；') || '估算失败');
      confirmText(ctx,date,group,prompt,result);
    } catch (error) {
      if (!controller.signal.aborted) text.setError((error.message || '估算失败')+'，可重试或改用复制粘贴。');
    } finally {
      status.replaceChildren();
      direct.disabled = copy.disabled = false;
    }
  };
  const direct = btn('让 AI 估算',()=>run(false),'primary',{block:true});
  const copy = btn('改用复制粘贴',()=>run(true),'ghost',{block:true});
  host.append(card({children:[text.el,meal.el]}),
    note((date === ctx.date.todayKey() ? '' : '补记 '+date+'。')+'只发送这段文字给已配置的模型，确认后才记入。'),
    status,direct,copy);
}

export function adjustMeal(ctx,date,group,entries) {
  const {field,stack,btn,note}=controls(ctx);
  const items=entries.flatMap((e,i)=>e.items.map(row=>({...row,group:i+1})));
  const input=field({label:'这次有什么不同？',type:'textarea',rows:3,
    placeholder:'两个蛋只吃了蛋白，饭只吃了一半'});
  const controller=new AbortController();
  const status=stack();
  const run=async bridge=>{
    const text=input.getValue().trim();
    if (!text) return input.setError('请先填写要改的地方');
    const prompt=adjustPrompt(text,items);
    input.setError('');
    direct.disabled=copy.disabled=true;
    try {
      if (!bridge) status.replaceChildren(ctx.ui.loadingState({text:'正在调整清单…'}));
      const result=bridge ? {bridge:true} : await estimateText(ctx.ai,prompt,controller.signal,true);
      if (controller.signal.aborted) return;
      if (!result.ok && !result.bridge) throw Error(result.errors?.join('；') || '调整失败');
      await sheet.close();
      confirmText(ctx,date,group,prompt,result,entries);
    } catch (err) {
      if (!controller.signal.aborted) input.setError((err.message || '调整失败')+'，可重试或改用复制粘贴。');
    } finally {
      status.replaceChildren();
      direct.disabled=copy.disabled=false;
    }
  };
  const direct=btn('调整清单',()=>run(false),'primary',{block:true});
  const copy=btn('改用复制粘贴',()=>run(true),'ghost',{block:true});
  const sheet=ctx.ui.openSheet({title:'让 AI 改',content:stack(note(items.map(i=>i.name).join('、')),
    input.el,note('只发送所选食物、份量、营养和这段文字。'),status,copy),footer:direct,
    onClose:()=>controller.abort()});
}
