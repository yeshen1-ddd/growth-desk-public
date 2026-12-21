import { mergeFoods } from './eaten-store.js';
import { makeFood, makeTemplate } from './logic.js';
import { controls, fieldsFor, nutritionSpec, meta, refresh, remove, fmt, grid, markFieldError, bindClearErrors } from './controls.js';

export function editFood(ctx, original, draft, onChange = () => refresh(ctx), foods = []) {
  const {stack, btn, saveBtn, modal, note, el} = controls(ctx);
  const input = fieldsFor(ctx, {
    name: ['名称'],
    brand: ['品牌（可空）'],
    storage: ['保存方式'],
    basis: ['营养基准', ['100g', '份']],
    servingGrams: ['每份克数', 'number', {unit: 'g'}],
    ...nutritionSpec,
    spice: ['辣度', ['未知', '不辣', '微辣', '辣']],
    note: ['备注', 'textarea'],
  }, original ?? draft);

  const box = stack(note('请按所选基准填写；100g 指每 100 克。'), grid(ctx, input.fields, ['name', 'spice', 'note']));
  const candidates=original ? foods.filter(f=>f.id!==original.id) : [];
  if (candidates.length) {
    const select=ctx.ui.field({label:'要并入当前单品的重复项',type:'select',
      options:[{value:'',label:'请选择'},...candidates.map(f=>({value:f.id,label:[f.name,f.brand].filter(Boolean).join(' · ')}))]});
    box.append(el('details',{className:'diet-details'},el('summary',null,'合并重复项'),stack(select.el,
      note('保留当前单品已保存的资料，合计使用次数，历史餐食的营养值不变。'),
      btn('合并到当前单品',async()=>{
        const other=candidates.find(f=>f.id===select.getValue());
        if (!other) return select.setError('请先选择重复项');
        if (!await ctx.ui.confirmDialog({title:'合并这两个单品？',message:'移除「'+other.name+'」，保留「'+original.name+'」的资料。',danger:true,confirmText:'合并'})) return;
        await mergeFoods(ctx,original,other);
        await sheet.close();
        ctx.toast('已合并重复项');
        await onChange();
      }))));
  }
  const save = saveBtn('保存食物', async b => {
    const raw = input.read();
    for (const f of Object.values(input.fields)) f.setError?.('');
    if (!String(raw.name ?? '').trim()) {
      markFieldError(input.fields.name, '请填写食物名称');
      return;
    }
    if (raw.servingGrams !== null && !(Number.isFinite(raw.servingGrams) && raw.servingGrams > 0)) {
      markFieldError(input.fields.servingGrams, '每份克数须大于 0 或留空');
      return;
    }
    for (const [key, label] of [['protein', '蛋白质'], ['kcal', '热量'], ['carbs', '碳水'], ['fat', '脂肪']]) {
      const val = raw[key];
      const optional = key === 'carbs' || key === 'fat';
      if (val === null && optional) continue;
      if (val === null || !Number.isFinite(val) || val < 0) {
        markFieldError(input.fields[key], `${label}数值无效，请填写非负数字`);
        return;
      }
    }
    const write = () => ctx.db.put('foods', makeFood(raw, meta(ctx, 'food', original)));
    if (b && ctx.ui.saveMorph) await ctx.ui.saveMorph(b, write);
    else await write();
    sheet.close();
    ctx.toast('已保存');
    await onChange();
  });

  const footer = el(
    'div',
    {className: 'gd-sheet-actions'},
    save,
    ...(original ? [btn('删除', () => remove(ctx, 'foods', original, sheet, onChange), 'danger', {block: true})] : [])
  );
  const sheet = modal(original ? '单品详情' : '新增单品', box, footer);
}

export function editTemplate(ctx, rows, old) {
  const {stack, btn, saveBtn, modal, field, note, el} = controls(ctx);
  const name = field({label: '组合名称', placeholder: '如：早餐固定搭配', value: old?.name ?? ''});
  const choices = rows.map(r => field({type: 'switch', label: `${r.name} · 蛋白 ${fmt(r.protein)} g`, value: true}));
  bindClearErrors({name});

  const box = stack(name.el, note('勾选要保留的食物，保存当前份量。'), ...choices.map(f => f.el));
  const save = saveBtn('保存组合', async b => {
    name.setError('');
    if (!name.getValue().trim()) {
      markFieldError(name, '请填写组合名称');
      return;
    }
    const picked = rows.filter((_, i) => choices[i].getValue());
    if (!picked.length) {
      ctx.toast('至少勾选一项食物');
      return;
    }
    const write = () => ctx.db.put('mealTemplates', {...old, ...makeTemplate(name.getValue(), picked, meta(ctx, 'tpl', old))});
    if (b && ctx.ui.saveMorph) await ctx.ui.saveMorph(b, write);
    else await write();
    sheet.close();
    ctx.toast('已保存');
    refresh(ctx);
  });

  const footer = el(
    'div',
    {className: 'gd-sheet-actions'},
    save,
    ...(old ? [btn('删除', () => remove(ctx, 'mealTemplates', old, sheet), 'danger', {block: true})] : [])
  );
  const sheet = modal(old ? '编辑组合' : '存为组合', box, footer);
}
