import { formatDateCN } from '../../core/date.js';
import { SPRING, lerp, unit, reduced, springAnimate } from '../../ui/motion.js';
import {
  calculatePortion, makeMeal, foodFromMeal, recentFoods,
  quickFoodMatches, QUICK_MAX_RECENT,
  scalePortion, amountText, loggedText, toastSavedText, fmtKcal,
} from './logic.js';
import { saveSelection } from './eaten-store.js';
import { ensureFoods } from './presets.js';
import { editFood } from './library.js';
import { openDietPhotoFlow, startPhoto, openEatenRoute } from './vision.js';
import {
  controls, fieldsFor, nutritionSpec, fmt, meta, refresh, remove,
  currentMeal, prefs, grid, stepperFor, choicePicker, mealPicker,
  markFieldError, notifySuccess,
} from './controls.js';

// 刚记入的一批记录：下一次绘制对应日期时显示一次「撤销」，超过两分钟不再显示。
const UNDO_MS = 120000;
let lastLog = null;
export function logged(records, title = null) {
  lastLog = {records, title, at: Date.now()};
}

function dateSuffix(ctx, date, withWeekday = false) {
  try {
    const fn = ctx.date?.formatDateCN ?? formatDateCN;
    return fn(date, {withWeekday});
  } catch {
    return date;
  }
}

export function undoBar(ctx, date) {
  const log = lastLog;
  if (!log || log.records[0].date !== date || Date.now() - log.at > UNDO_MS) return null;
  lastLog = null;
  const {el, btn} = controls(ctx), [first] = log.records;
  const actions = log.records.length === 1 ? [btn('修改', () => editMeal(ctx, date, first.mealType, first), 'ghost', {size: 'compact'})] : [];
  actions.push(btn('撤销', async () => {
    for (const r of log.records) await ctx.db.delete('meals', r.id);
    ctx.toast('已撤销');
    refresh(ctx);
  }, 'tinted', {size: 'compact'}));
  const bar = el('div', {className: 'diet-undo', role: 'status'}, el('p', {className: 'diet-undo-text'}, loggedText(log.records, log.title)), actions);
  if (!reduced() && typeof bar?.animate === 'function') {
    springAnimate(bar, SPRING.pop, v => ({ translate: `0 ${lerp(10, 0, v).toFixed(2)}px`, scale: lerp(0.96, 1, v), opacity: unit(v * 1.6) }));
  }
  return bar;
}

// draft 只用于新记录的初始值（例如把搜索框里已经打的字带成名称）。
export function editMeal(ctx, date, mealType, old, draft) {
  const {stack, btn, modal, note, el} = controls(ctx);
  const group = mealPicker(ctx, mealType);
  const input = fieldsFor(ctx, {name: ['食物名称', 'text', {required: true}], ...nutritionSpec, note: ['备注', 'textarea']}, old ?? draft ?? {});
  const portion = old ? fieldsFor(ctx, {amount: ['实际份量', 'number'], unit: ['份量单位', ['未填写', '份', '克']], grams: ['实际总克数', 'number']}, old) : null;

  let synced = false;
  const liveHeader = old ? el('p', {className: 'text-md font-semibold tabular'}) : null;
  const syncLiveHeader = () => {
    if (!liveHeader) return;
    const raw = input.read();
    const pVal = Number.isFinite(raw.protein) ? fmt(raw.protein) : fmt(old.protein);
    const kVal = Number.isFinite(raw.kcal) ? fmtKcal(raw.kcal) : fmtKcal(old.kcal);
    const titleName = String(raw.name || old.name || '').trim() || old.name;
    liveHeader.textContent = `${titleName} · 蛋白 ${pVal} g · ${kVal} 千卡`;
  };

  let detailsEl = null;
  const topNodes = [];
  if (portion) {
    const {amount, unit, grams} = portion.fields, dirty = new Set();
    for (const [k, f] of Object.entries({...input.fields, grams})) {
      f.input.addEventListener('input', () => { dirty.add(k); syncLiveHeader(); });
    }
    const sync = () => {
      const next = scalePortion(old, amount.getValue(), unit.getValue());
      if (!next) return;
      synced = true;
      for (const k of Object.keys(nutritionSpec)) if (!dirty.has(k)) input.fields[k].setValue(next[k]);
      if (!dirty.has('grams')) grams.setValue(next.grams);
      syncLiveHeader();
    };
    amount.input.addEventListener('input', sync);
    unit.input.addEventListener('change', sync);
    syncLiveHeader();

    detailsEl = el(
      'details',
      {className: 'diet-details', ...(old.amount ? {} : {open: true})},
      el('summary', {'data-press': '0.985'}, '修改营养数值与备注'),
      el('div', {className: 'diet-details-body stack-md'}, grams.el, grid(ctx, input.fields, ['name', 'note']))
    );
    topNodes.push(
      liveHeader,
      group.el,
      stepperFor(ctx, amount, unit, sync),
      unit.el,
      note('改份量会按比例重算营养；直接改营养数值会变成手动记录。'),
      detailsEl
    );
  } else {
    topNodes.push(
      note('填写实际吃下的总营养，碳水和脂肪可留空。'),
      group.el,
      grid(ctx, input.fields, ['name', 'note'])
    );
  }

  const validateAndRead = () => {
    const inVals = input.read();
    const pVals = portion?.read();
    for (const f of Object.values({...input.fields, ...(portion?.fields ?? {})})) f.setError?.('');

    if (!String(inVals.name ?? '').trim()) {
      markFieldError(input.fields.name, '请填写食物名称', detailsEl);
      return null;
    }
    if (portion) {
      const uVal = pVals.unit === '未填写' ? null : pVals.unit;
      if (uVal !== null && !(Number.isFinite(pVals.amount) && pVals.amount > 0)) {
        markFieldError(portion.fields.amount, '请填写大于 0 的份量');
        return null;
      }
      if (uVal === null && pVals.amount !== null) {
        markFieldError(portion.fields.unit, '填写了份量时请选择单位');
        return null;
      }
      if (pVals.grams !== null && !(Number.isFinite(pVals.grams) && pVals.grams > 0)) {
        markFieldError(portion.fields.grams, '实际总克数须大于 0 或留空', detailsEl);
        return null;
      }
    }
    for (const [key, label] of [['protein', '蛋白质'], ['kcal', '热量'], ['carbs', '碳水'], ['fat', '脂肪']]) {
      const val = inVals[key];
      const optional = key === 'carbs' || key === 'fat';
      if (val === null && optional) continue;
      if (val === null || !Number.isFinite(val) || val < 0) {
        markFieldError(input.fields[key], `${label}数值无效，请填写非负数字`, detailsEl);
        return null;
      }
    }

    const row = {...old, ...inVals, ...pVals};
    if (row.unit === '未填写') row.unit = null;
    if (row.unit === '克') row.grams = row.amount;
    if (old?.amount > 0) {
      const keys = Object.keys(nutritionSpec);
      const nutritionChanged = keys.some(k => (row[k] ?? null) !== (old[k] ?? null));
      const samePortion = row.amount === old.amount && row.unit === old.unit && row.grams === old.grams;
      if (nutritionChanged && samePortion) {
        Object.assign(row, {amount: null, unit: null, grams: null, foodId: null, confidence: null, source: '手动'});
      } else if (!synced && row.amount > 0 && row.unit === old.unit && row.amount !== old.amount) {
        const factor = row.amount / old.amount;
        if (row.unit === '份' && row.grams === old.grams && old.grams != null) row.grams = old.grams * factor;
        for (const k of keys) if (row[k] === old[k] && old[k] != null) row[k] = old[k] * factor;
      }
    }
    return makeMeal(row, {...meta(ctx, 'meal', old), date, mealType: group.getValue()});
  };

  const box = stack(...topNodes);
  if (old) {
    box.append(el('button', {
      type: 'button',
      className: 'gd-link-btn',
      'data-press': '0.94',
      onClick: () => {
        const current = validateAndRead();
        if (!current) return;
        const draftFood = foodFromMeal(current, meta(ctx, 'food'));
        sheet.close();
        editFood(ctx, null, draftFood);
      },
    }, '存为食物 ›'));
  }

  const save = ctx.ui.saveButton({text: '保存记录', onClick: async () => {
    if (save.disabled) return;
    const row = validateAndRead();
    if (!row) return;
    // 保存 → 转圈 → 对勾「已保存」→ 收起弹层 → Toast（MOTION.md 3.8）
    try {
      await ctx.ui.saveMorph(save, () => ctx.db.put('meals', row));
    } catch (err) {
      ctx.toast(`保存失败，再试一次（${err?.message || '未知错误'}）`);
      return;
    }
    sheet.close();
    if (!old) {
      logged([row]);
      notifySuccess(ctx, toastSavedText([row]));
    } else {
      notifySuccess(ctx, '已保存', true);
    }
    refresh(ctx);
  }});

  const footer = el(
    'div',
    {className: 'gd-sheet-actions'},
    save,
    ...(old ? [btn('删除', () => remove(ctx, 'meals', old, sheet), 'danger', {block: true})] : [])
  );
  const sheet = modal(old ? '编辑记录' : '手动记一笔', box, footer);
}

export function photo(ctx, date, group, extra = {}) {
  return openDietPhotoFlow(ctx, date, group, { ...extra, onLogged: logged });
}

// 把原生文件选择放在点击的同步调用栈；所有拍照入口共用同一个隐私提示。
export function photoActions(ctx,date,group,manual,close=()=>{},hint='选好照片可写一句说明，点「开始 AI 识别」才发给已配置的模型。只在记下后保存本机缩略图。') {
  const {el,btn}=controls(ctx);
  const shoot=btn('拍照记一餐',()=>{close();startPhoto(ctx,date,group(),{onLogged:logged});},'primary',{block:true,className:'diet-photo-primary'});
  return el('section',{className:'diet-capture stack-sm','aria-label':'记一餐'},
    shoot,
    el('div',{className:'gd-btn-row'},
      btn('说一句',()=>{close();ctx.navigate('/diet/say?date='+date);},'tinted'),
      btn('常吃的',()=>{close();openEatenRoute(ctx,date);},'tinted')),
    el('div',{className:'diet-capture-foot'},
      el('p',{className:'text-xs text-muted'},hint),
      btn('手动填',manual,'ghost',{size:'compact'})));
}

export async function quick(ctx, date) {
  await ensureFoods(ctx);
  const [foods, templates, rows, p] = await Promise.all([
    ctx.db.getAll('foods'),
    ctx.db.getAll('mealTemplates'),
    ctx.db.query('meals', {index: 'date', lower: ctx.date.addDays(date, -6), upper: date}),
    prefs(ctx),
  ]);
  const {stack, list, card, btn, sel, num, field, modal, note, el} = controls(ctx);
  const section = ctx.ui.section ?? (({title, children}) => el('div', {className: 'gd-section'}, title ? el('h2', {className: 'gd-section-title'}, title) : null, children));
  const isToday = date === ctx.date?.todayKey?.();
  const group = mealPicker(ctx, currentMeal(p.starts));
  const box = stack();

  const recent = recentFoods(rows, date);
  const recentTop = recent.slice(0, QUICK_MAX_RECENT);
  const search = field({label: '搜索食物库（可改份量）', type: 'search', placeholder: '输入名称或品牌，如：鸡蛋'});
  const found = stack();

  const openManual = () => {
    const q = search.getValue().trim();
    sheet.close();
    editMeal(ctx, date, group.getValue(), null, q ? {name: q} : undefined);
  };

  const actions=photoActions(ctx,date,()=>group.getValue(),openManual,()=>sheet.close(),p.photoHint);
  const sheet = modal(isToday ? '记一餐' : '补记饮食', box);

  const save = async (records, title, persisted=false) => {
    if(!persisted) await ctx.db.putMany('meals', records);
    logged(records, title);
    sheet.close();
    notifySuccess(ctx, toastSavedText(records, title));
    refresh(ctx);
  };
  // 点一下就入账的行（最近常吃、常用组合）：入账完成前再点不重复记；成功后面板已关，不再放开；失败才放开重试
  let busy = false;
  const once = (task) => async () => {
    if (busy) return;
    busy = true;
    try {
      await task();
    } catch (err) {
      busy = false;
      ctx.toast(`保存失败，再试一次（${err?.message || '未知错误'}）`);
    }
  };

  const showHome = () => {
    const items = [actions];
    if (!isToday) {
      items.push(note(`补记日期：${dateSuffix(ctx, date, true)}`));
    }
    items.push(group.el, search.el, found);
    if (recentTop.length) {
      items.push(section({
        title: '最近常吃',
        children: [
          card({
            className: 'gd-list-card',
            children: list(...recentTop.map(r => ctx.ui.listItem({
              title: r.name,
              subtitle: [amountText(r), `${fmtKcal(r.kcal)} 千卡`].filter(Boolean).join(' · '),
              right: `${fmt(r.protein)} g`,
              chevron: true,
              onClick: once(() => save([makeMeal(r, {...meta(ctx, 'meal'), date, mealType: group.getValue()})])),
            }))),
          }),
        ],
      }));
    }
    if (templates.length) {
      items.push(section({
        title: '常用组合',
        children: [
          card({
            className: 'gd-list-card',
            children: list(...templates.map(t => {
              const tplProt = t.items.reduce((s, i) => s + i.protein, 0);
              return ctx.ui.listItem({
                title: t.name,
                subtitle: `${t.items.length} 项 · ${t.items.map(i => i.name).join('、')}`,
                right: `${fmt(tplProt)} g`,
                chevron: true,
                onClick: once(async () => save(await saveSelection(ctx,[{template:t,factor:1}],{date,mealType:group.getValue()}),t.name,true)),
              });
            })),
          }),
        ],
      }));
    }

    draw();
    box.replaceChildren(...items);
    sheet.bodyEl.scrollTop = 0;
  };

  const choose = (food, prior) => {
    const basis = food ?? foodFromMeal(prior, meta(ctx, 'food'));
    const units = basis.servingGrams ? ['份', '克'] : [basis.basis === '份' ? '份' : '克'];
    const initUnit = prior?.unit ?? units[0];
    const unit = units.length > 1 ? choicePicker(ctx, units, initUnit, '份量单位') : sel('份量单位', units, initUnit);
    const amount = num('份量', prior?.amount ?? (unit.getValue() === '份' ? 1 : 100));
    const preview = el('p', {className: 'text-sm text-secondary tabular'});
    const portion = () => calculatePortion(basis, amount.getValue(), unit.getValue());
    const update = () => {
      amount.setError?.('');
      try {
        const v = portion();
        preview.textContent = `蛋白 ${fmt(v.protein)} g · ${fmtKcal(v.kcal)} 千卡${v.grams ? `（约 ${fmt(v.grams)} g）` : ''}`;
      } catch (e) {
        preview.textContent = e.message;
      }
    };
    unit.input.addEventListener('change', () => {
      amount.setValue(unit.getValue() === '克' ? (basis.servingGrams ?? 100) : 1);
      update();
    });
    amount.input.addEventListener('input', update);
    update();

    const confirmBtn = btn('确认记录', async () => {
      let v;
      try {
        v = portion();
      } catch (e) {
        markFieldError(amount, e.message);
        return;
      }
      const record = makeMeal({...prior, ...v, name: basis.name, foodId: prior ? prior.foodId : food.id, source: prior?.source ?? '食物库'},
        {...meta(ctx, 'meal'), date, mealType: group.getValue()});
      await save([record]);
    }, 'primary');

    box.replaceChildren(
      el('div', {className: 'row-between'}, btn('‹ 重选食物', showHome, 'ghost'), el('strong', {className: 'text-md'}, basis.name)),
      group.el,
      ...(units.length > 1 ? [unit.el] : [note('单位：' + units[0])]),
      el('div', {className: 'diet-portion-bar'}, stepperFor(ctx, amount, unit, update), confirmBtn),
      preview
    );
    sheet.bodyEl.scrollTop = 0;
  };

  function draw() {
    const {query, items: matches, total} = quickFoodMatches(foods, search.getValue());
    if (!query) {
      // replaceChildren(null) 会把 null 当字符串渲染出来，没有提示时要清空
      if (!recentTop.length && !templates.length) {
        found.replaceChildren(note('输入名称搜索食物库（共 ' + foods.length + ' 种常见与自建食物）。'));
      } else {
        found.replaceChildren();
      }
      return;
    }
    const items = matches.map(f => ctx.ui.listItem({
      title: f.name,
      subtitle: `${f.brand ? f.brand + ' · ' : ''}每${f.basis} · 蛋白 ${fmt(f.protein)} g · ${fmtKcal(f.kcal)} 千卡`,
      chevron: true,
      onClick: () => {
        const last = recent.find(r => r.foodId === f.id);
        if (last?.amount && (f.servingGrams || (last.unit === '克') === (f.basis === '100g'))) {
          const v = calculatePortion(f, last.amount, last.unit);
          choose(f, {...last, ...v, name: f.name, source: '食物库'});
        } else choose(f);
      },
    }));
    if (matches.length) {
      found.replaceChildren(
        card({className: 'gd-list-card', children: list(...items)}),
        ...(total > matches.length ? [note(`仅显示前 ${matches.length} 项匹配结果，继续输入可缩小范围。`)] : [])
      );
    } else {
      found.replaceChildren(
        note('没有匹配的食物，可直接按此名称手记：'),
        btn('手动记入「' + query + '」', openManual, 'tinted', {block: true})
      );
    }
  }

  search.input.addEventListener('input', draw);
  showHome();
}
