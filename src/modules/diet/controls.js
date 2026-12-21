import { resolveAIConfig } from '../../core/ai-client.js';
import { inferMealType, proteinStatus, stepAmount, fmtKcal, AMOUNT_STEP } from './logic.js';
import { moveLens } from '../../ui/motion.js';

export const types = ['早餐', '午餐', '晚餐', '加餐'];

// 模块局部样式：全部引用 src/ui/styles.css 的语义设计令牌，不硬编码颜色、字号或时长。
const STYLE = `
.diet-capacities{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px}
.diet-capacity{display:grid;justify-items:center;gap:var(--space-xs);font-variant-numeric:tabular-nums}
.diet-capacity small{font-size:var(--fs-caption);color:var(--text-secondary);text-align:center}
.diet-capacity .gd-ring-main{font-size:var(--fs-callout);font-weight:var(--fw-bold)}
.diet-capacity svg{display:block;max-width:100%;height:auto}

.eaten-list,.eaten-footer{background:var(--bg-surface);border-radius:var(--radius-lg)}
.eaten-card{scroll-margin-top:calc(var(--safe-top) + var(--header-height) + var(--space-3xl));padding:var(--space-sm) var(--space-md)}
.eaten-card+.eaten-card{border-top:1px solid var(--border-subtle)}
.eaten-row,.eaten-pick{display:flex;align-items:center;gap:var(--space-md)}
.eaten-row{justify-content:space-between}
.eaten-row>.gd-segmented,.eaten-pick{flex:1;min-width:0}
.eaten-pick{background:none;color:inherit;border:0;text-align:left;padding:0;font:inherit;cursor:pointer}
.eaten-more.gd-btn{min-width:var(--touch-min);padding:0;font-size:var(--fs-title)}
.eaten-thumb{width:var(--touch-min);height:var(--touch-min);object-fit:cover;border-radius:var(--radius-md);flex:none}
.eaten-monogram{display:grid;place-items:center;background:var(--bg-subtle);color:var(--text-secondary);font-weight:var(--fw-semibold)}
.is-picked .eaten-monogram{background:var(--color-primary-soft);color:var(--color-primary)}
.eaten-info{display:grid;gap:var(--space-2xs);min-width:0;overflow-wrap:anywhere}
.eaten-info span,.eaten-info small{color:var(--text-secondary);font-size:var(--fs-footnote)}
.is-picked .eaten-info small{color:var(--color-primary)}
.eaten-footer{position:sticky;bottom:calc(var(--safe-bottom) + var(--tabbar-height) + var(--space-lg));padding:var(--space-md);box-shadow:var(--shadow-raised);z-index:2}
.eaten-item{padding:var(--space-xs) 0 var(--space-md);border-top:1px solid var(--border-subtle);overflow-wrap:anywhere}
.eaten-item p{margin:0}
.eaten-step,.eaten-options,.eaten-actions{display:grid;align-items:center;gap:var(--space-sm);margin:var(--space-sm) 0}
.eaten-step{grid-template-columns:var(--touch-min) minmax(0,1fr) var(--touch-min) 5em}
.eaten-step input{text-align:center;font-variant-numeric:tabular-nums}
.eaten-options{grid-template-columns:repeat(3,1fr)}
.eaten-step .gd-btn,.eaten-options .gd-btn{padding-inline:var(--space-xs)}
.eaten-actions{grid-template-columns:2fr 3fr;margin:0}
.eaten-error{color:var(--color-danger);font-size:var(--fs-footnote)}
.eaten-total{font-size:var(--fs-subhead);font-weight:var(--fw-semibold);font-variant-numeric:tabular-nums}
.gd-btn.diet-photo-primary{min-height:var(--row-min);font-size:var(--fs-headline)}
.diet-capture-foot{display:flex;align-items:center;justify-content:space-between;gap:12px}.diet-capture-foot p{margin:0;line-height:1.5}.diet-capture-foot button{flex:none;min-height:44px}

.diet-check {
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
  padding: 10px 12px;
  border-radius: var(--radius-md);
  font-size: var(--fs-footnote);
  line-height: 1.5;
}
.diet-check.is-warn {
  background-color: var(--color-warning-soft);
  color: var(--color-warning);
}
.diet-check.is-error {
  background-color: var(--color-danger-soft);
  color: var(--color-danger);
}
.diet-check-title { margin: 0; font-weight: var(--fw-semibold); }
.diet-check ul { margin: 0; padding-left: 18px; }
.diet-check li + li { margin-top: var(--space-2xs); }
.diet-flag-warn .gd-input { border-color: var(--color-warning); }
.diet-flag-error .gd-input { border-color: var(--color-danger); }

.diet-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-md);
}
.diet-grid > .diet-span { grid-column: 1 / -1; }

.diet-stepper {
  display: flex;
  align-items: flex-end;
  gap: var(--space-sm);
  min-width: 0;
}
.diet-stepper > .gd-field { flex: 1; min-width: 0; }
.diet-step-btn {
  min-width: var(--touch-min);
  width: var(--touch-min);
  padding: 0;
  font-size: var(--fs-title);
  line-height: 1;
  flex-shrink: 0;
}

.diet-portion-bar {
  display: flex;
  align-items: flex-end;
  gap: var(--space-sm);
}
.diet-portion-bar > .diet-stepper { flex: 1; min-width: 0; }
.diet-portion-bar > .gd-btn { flex-shrink: 0; white-space: nowrap; }

.diet-date-bar {
  display: grid;
  grid-template-columns: 88px minmax(0, 1fr) 88px;
  align-items: center;
  gap: var(--space-xs);
  margin: -4px 0 -2px;
}
.diet-date-btn {
  padding: 0 var(--space-xs);
  font-size: var(--fs-subhead);
  font-weight: var(--fw-medium);
}
.diet-date-btn.is-prev { justify-content: flex-start; }
.diet-date-btn.is-next { justify-content: flex-end; }
.diet-date-center {
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: var(--space-xs);
  min-width: 0;
  font-size: var(--fs-callout);
  font-weight: var(--fw-semibold);
  color: var(--text-main);
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.diet-date-rel {
  font-size: var(--fs-footnote);
  font-weight: var(--fw-regular);
  color: var(--text-muted);
}

.diet-summary-sub {
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
  padding-top: var(--space-md);
  border-top: 1px solid var(--border-subtle);
}
.diet-summary-sub .gd-progress-track {
  height: 5px;
}
.diet-goal-inline {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2xs);
}
.diet-goal-inline .gd-link-btn {
  margin: -10px -8px;
  font-size: var(--fs-footnote);
}

.diet-details {
  border-top: 1px solid var(--border-subtle);
  padding-top: var(--space-xs);
}
.diet-details > summary {
  min-height: var(--touch-min);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
  border-radius: var(--radius-sm);
  font-size: var(--fs-subhead);
  font-weight: var(--fw-semibold);
  color: var(--color-primary);
  cursor: pointer;
  list-style: none;
}
.diet-details > summary::-webkit-details-marker { display: none; }
.diet-details > summary::after { content: "展开"; font-size: var(--fs-caption); color: var(--text-muted); font-weight: var(--fw-medium); }
.diet-details[open] > summary::after { content: "收起"; }
.diet-details-body { padding-top: var(--space-sm); }

.diet-undo {
  display: flex;
  align-items: center;
  gap: var(--space-xs);
  padding: var(--space-2xs) var(--space-xs) var(--space-2xs) var(--space-md);
  border-radius: var(--radius-md);
  background-color: var(--color-success-soft);
  box-shadow: inset 0 0 0 1px var(--border-card);
  color: var(--text-main);
}
.diet-undo-text {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: var(--fs-footnote);
  line-height: var(--lh-snug);
  font-variant-numeric: tabular-nums;
}

.diet-photo-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-sm);
}
.diet-photo-card {
  position: relative;
  border-radius: var(--radius-md);
  overflow: hidden;
  box-shadow: inset 0 0 0 1px var(--border-card);
  background-color: var(--bg-subtle);
  aspect-ratio: 4 / 3;
}
.diet-photo-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.diet-photo-tag {
  position: absolute;
  left: var(--space-xs);
  bottom: var(--space-xs);
  padding: 2px 8px;
  border-radius: var(--radius-pill);
  background-color: var(--bg-surface);
  color: var(--text-main);
  font-size: var(--fs-caption);
  font-weight: var(--fw-semibold);
  line-height: var(--lh-snug);
  border: 1px solid var(--border-subtle);
}
.diet-photo-remove {
  position: absolute;
  top: var(--space-2xs);
  right: var(--space-2xs);
  min-width: var(--touch-min);
  min-height: var(--touch-min);
  width: var(--touch-min);
  height: var(--touch-min);
  padding: 0;
  border-radius: var(--radius-pill);
  background-color: var(--bg-surface);
  color: var(--color-danger);
  border: 1px solid var(--border-subtle);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.diet-photo-remove svg {
  width: 16px;
  height: 16px;
}

.diet-vision-summary-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
  flex-wrap: wrap;
  padding: 0 2px;
  color: var(--text-main);
  font-size: var(--fs-callout);
}
.diet-vision-summary-meta {
  display: inline-flex;
  align-items: center;
  gap: var(--space-xs);
  font-size: var(--fs-footnote);
  color: var(--text-muted);
}
.diet-vision-row {
  border-bottom: 1px solid var(--border-subtle);
}
.diet-vision-row:last-child {
  border-bottom: none;
}
.diet-vision-row > summary {
  min-height: var(--row-min);
  padding: 10px 0;
  border-radius: var(--radius-sm);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-md);
  list-style: none;
  cursor: pointer;
  color: var(--text-main);
  font-weight: var(--fw-regular);
}
.diet-vision-row > summary::-webkit-details-marker { display: none; }
.diet-vision-row-body {
  padding: var(--space-xs) 0 var(--space-md);
  border-top: 1px solid var(--border-subtle);
}
.diet-vision-chevron {
  display: inline-flex;
  color: var(--icon-muted);
  transition: transform var(--dur-fast) var(--ease-standard);
}
.diet-vision-chevron svg {
  width: 16px;
  height: 16px;
}
.diet-vision-row[open] .diet-vision-chevron {
  transform: rotate(90deg);
}
.diet-item-del-row {
  display: flex;
  justify-content: flex-end;
}
.diet-item-del-btn {
  min-width: var(--touch-min);
  padding: 0 var(--space-sm);
  color: var(--color-danger);
  font-size: var(--fs-footnote);
}
.diet-sheet-sticky-bar {
  position: sticky;
  bottom: calc(-1 * var(--space-lg));
  margin: 0 calc(-1 * var(--space-lg)) calc(-1 * var(--space-lg));
  padding: var(--space-md) var(--space-lg);
  background-color: var(--bg-elevated);
  border-top: 1px solid var(--border-subtle);
  z-index: 2;
}
`;

function ensureStyles() {
  if (typeof document === 'undefined' || document.getElementById('gd-diet-module-styles')) return;
  const style = document.createElement('style');
  style.id = 'gd-diet-module-styles';
  style.textContent = STYLE;
  document.head.appendChild(style);
}

export const nutrientNames = {protein: '蛋白质（克）', kcal: '热量（千卡）', carbs: '碳水（克）', fat: '脂肪（克）'};
export const fmt = n => (n == null ? '未知' : Number(n.toFixed(1)).toString());
export { fmtKcal };
export const meta = (ctx, prefix, old) => ({
  id: old?.id ?? ctx.ids.uid(prefix),
  createdAt: old?.createdAt ?? ctx.date.nowISO(),
  updatedAt: ctx.date.nowISO(),
});
export const refresh = ctx => ctx.navigate(ctx.path, {replace: true});
export const notifySuccess = (ctx, msg, useUiOnly = false) => {
  if (useUiOnly) ctx.ui?.toast?.(msg);
  else (ctx.ui?.toast ?? ctx.toast)?.(msg);
};

export function controls(ctx) {
  ensureStyles();
  const {el, field, button, card} = ctx.ui;
  const stack = (...nodes) => el('div', {className: 'stack-md'}, nodes);
  const row = (...nodes) => el('div', {className: 'row-wrap'}, nodes);
  const btnRow = (...nodes) => el('div', {className: 'gd-btn-row'}, nodes);
  const list = (...nodes) => el('div', {className: 'gd-list'}, nodes);
  const note = text => el('p', {className: 'text-sm text-muted'}, text);
  const btn = (text, action, variant = 'secondary', opts = {}) => {
    const b = button({
      text,
      variant,
      block: opts.block,
      size: opts.size,
      className: opts.className,
      ariaLabel: opts.ariaLabel,
      onClick: async () => {
        if (b.disabled) return;
        b.disabled = true;
        try { await action(); } catch (e) { ctx.toast(e.message || '保存失败，再试一次'); }
        finally { b.disabled = false; }
      },
    });
    return b;
  };
  const saveBtn = (text, action, opts = {}) => {
    if (ctx.ui.saveButton) {
      const b = ctx.ui.saveButton({
        text,
        doneText: opts.doneText,
        variant: opts.variant ?? 'primary',
        block: opts.block ?? true,
        className: opts.className,
        onClick: async () => {
          if (b.disabled) return;
          try { await action(b); } catch (e) { ctx.toast(e?.message || '保存失败，再试一次'); }
        },
      });
      return b;
    }
    return btn(text, () => action(null), opts.variant ?? 'primary', {
      block: opts.block ?? true,
      size: opts.size,
      className: opts.className,
      ariaLabel: opts.ariaLabel,
    });
  };
  const sel = (label, options, value) => field({label, options, value, type: 'select'});
  const num = (label, value, extra = {}) => field({label, value, type: 'number', min: 0, step: extra.step ?? 'any', unit: extra.unit});
  const modal = (title, content, footer) => ctx.ui.openSheet({title, content, ...(footer ? {footer} : {})});
  return {el, field, card, stack, row, btnRow, list, note, btn, saveBtn, sel, num, modal};
}

/** 两列表单：数值字段两两并排，名称、备注等宽字段用 span 跨两列。 */
export function grid(ctx, fields, span = []) {
  for (const [k, f] of Object.entries(fields)) if (span.includes(k)) f.el.classList.add('diet-span');
  return ctx.ui.el('div', {className: 'diet-grid'}, Object.values(fields).map(f => f.el));
}

/** 用户修改某字段时自动清掉该字段下方的报错文字。 */
export function bindClearErrors(fieldMap) {
  for (const f of Object.values(fieldMap)) {
    const clear = () => f?.setError?.('');
    f?.input?.addEventListener?.('input', clear);
    f?.input?.addEventListener?.('change', clear);
  }
}

export function markFieldError(f, msg, detailsEl = null) {
  if (detailsEl) detailsEl.open = true;
  f?.setError?.(msg);
  f?.input?.focus?.();
}

/** 单行分段点选（如四餐次、份/克切换）：使用公共 .gd-segmented-btn 类与滑块透镜，不重复加内联高度。 */
export function choicePicker(ctx, options, value, label) {
  const {el} = ctx.ui, listeners = [];
  let current = options.includes(value) ? value : options[0];
  let activeIdx = Math.max(0, options.indexOf(current));
  const lens = el('span', {className: 'gd-segmented-lens', 'aria-hidden': 'true'});
  lens.style?.setProperty?.('--seg-i', String(activeIdx));
  const buttons = options.map(opt => el('button', {
    type: 'button',
    className: 'gd-segmented-btn',
    'data-press': '0.95',
    'aria-pressed': String(opt === current),
    onClick: () => pick(opt, true),
  }, opt));
  const wrap = el('div', {className: 'gd-segmented has-lens', role: 'group', 'aria-label': label}, lens, buttons);
  wrap.style?.setProperty?.('--seg-n', String(Math.max(1, options.length)));
  function pick(v, notify = false) {
    const nextIdx = options.indexOf(v);
    if (nextIdx < 0) return;
    const changed = v !== current;
    const prevIdx = activeIdx;
    current = v;
    activeIdx = nextIdx;
    lens.style?.setProperty?.('--seg-i', String(nextIdx));
    const w = lens.offsetWidth || 0;
    if (notify && changed && w > 0) {
      moveLens(lens, prevIdx * w, nextIdx * w, {stretch: 0.1});
    }
    buttons.forEach((b, i) => {
      const on = i === nextIdx;
      if (on) b.classList.add('is-active'); else b.classList.remove('is-active');
      b.setAttribute?.('aria-pressed', String(on));
    });
    if (notify && changed) for (const fn of listeners) fn();
  }
  pick(current, false);
  const input = {addEventListener: (type, fn) => { if (type === 'change' || type === 'input') listeners.push(fn); }};
  return {
    el: el('div', {className: 'gd-field'},
      label ? el('span', {className: 'gd-field-label'}, label) : null,
      wrap),
    input,
    getValue: () => current,
    setValue: v => pick(v, false),
  };
}

export const mealPicker = (ctx, value, label = '餐次') => choicePicker(ctx, types, value, label);

/** 给份量输入框加 −/＋（份每次 0.5、克每次 10）。 */
export function stepperFor(ctx, amountField, unitField, onStep) {
  const {el} = ctx.ui;
  const key = (text, label, direction) => el('button', {
    type: 'button',
    className: 'gd-btn gd-btn-secondary diet-step-btn',
    'data-press': '0.92',
    'aria-label': label,
    onClick: () => press(direction),
  }, text);
  const minus = key('−', '减少份量', -1), plus = key('＋', '增加份量', 1);
  const syncBtns = () => {
    const unit = unitField.getValue(), usable = Object.hasOwn(AMOUNT_STEP, unit), value = amountField.getValue();
    plus.disabled = !usable;
    minus.disabled = !usable || [null, value].includes(stepAmount(value, unit, -1));
  };
  function press(direction) {
    const unit = unitField.getValue();
    if (!Object.hasOwn(AMOUNT_STEP, unit)) return;
    const next = stepAmount(amountField.getValue(), unit, direction);
    if (next === null || next === amountField.getValue()) return;
    amountField.setError?.('');
    amountField.setValue(next);
    onStep?.(next);
    syncBtns();
  }
  amountField.input.addEventListener('input', syncBtns);
  unitField.input.addEventListener('change', syncBtns);
  syncBtns();
  return el('div', {className: 'diet-stepper'}, minus, amountField.el, plus);
}

export async function prefs(ctx) {
  const s = await ctx.settings.getAll();
  const target = {min: s['diet.proteinMin'], max: s['diet.proteinMax']};
  let valid = null;
  try { if (proteinStatus(0, target).state !== '未设置') valid = target; } catch { /* 不使用不完整的旧设置 */ }
  const defaults = ['06:00', '11:00', '17:00', '21:00'];
  let starts = s['diet.starts'] ?? defaults;
  try { inferMealType('00:00', starts); } catch { starts = defaults; }
  const cfg=await resolveAIConfig(s);
  const recipient=cfg.provider==='relay'?'我的服务器及模型服务':cfg.baseURL?new URL(cfg.baseURL).host:'Google Gemini';
  const photoHint=cfg.canDirectCall?'选好照片可写一句说明，点「开始 AI 识别」才发给 '+recipient+'；本机只保存缩略图。':cfg.fallbackReason==='offline'?'当前离线：可选常吃的，或复制提示词。':'未配置可用模型：可复制提示词，或直接选常吃的。';
  return {photoHint,target: valid, kcal: s['diet.kcalTarget'] ?? null, macros: s['diet.showMacros'] !== false, starts};
}

export function currentMeal(starts) {
  const now = new Date();
  return inferMealType([now.getHours(), now.getMinutes()].map(v => String(v).padStart(2, '0')).join(':'), starts);
}

export async function settings(el, ctx) {
  const {stack, field, num, btn, note, el: h} = controls(ctx), p = await prefs(ctx);
  const min = num('蛋白目标下限（克）', p.target?.min);
  const max = num('蛋白目标上限（克）', p.target?.max);
  const kcal = num('热量参考值（千卡）', p.kcal, {step: 1});
  const starts = types.map((name, i) => field({label: name + '开始时间', type: 'time', value: p.starts[i]}));
  bindClearErrors({min, max, kcal, ...Object.fromEntries(starts.map((f, i) => ['s' + i, f]))});

  const save = btn('保存饮食设置', async () => {
    for (const f of [min, max, kcal, ...starts]) f.setError?.('');
    const badNum = [min, max, kcal].find(f => f.input?.validity?.badInput);
    if (badNum) {
      markFieldError(badNum, '请填写有效数字或清空输入框');
      throw Error('请填写有效数字或清空输入框');
    }
    try {
      proteinStatus(0, {min: min.getValue(), max: max.getValue()});
    } catch (e) {
      markFieldError(max.getValue() == null ? max : min, e.message);
      throw e;
    }
    if (max.getValue() === 0) {
      markFieldError(max, '蛋白目标上限应大于零');
      throw Error('蛋白目标上限应大于零');
    }
    const energy = kcal.getValue();
    if (energy !== null && !(Number.isFinite(energy) && energy > 0)) {
      markFieldError(kcal, '热量参考值应大于零或留空');
      throw Error('热量参考值应大于零或留空');
    }
    const times = starts.map(f => f.getValue());
    try {
      inferMealType('00:00', times);
    } catch (e) {
      markFieldError(starts[0], e.message);
      throw e;
    }
    const values = {proteinMin: min.getValue(), proteinMax: max.getValue(), kcalTarget: energy, starts: times};
    await ctx.db.putMany('settings', Object.entries(values).map(([k, value]) => ({key: 'diet.' + k, value})));
    ctx.toast('已保存');
  }, 'primary', {block: true});

  el.append(stack(
    note('目标留空表示暂不设定，修改后点下方保存。导入的计划包有新版本生效时，蛋白目标和热量参考值会自动改成计划包里的数；之后在这里手动改的，同一版本内不会被覆盖。'),
    h('div', {className: 'diet-grid'}, min.el, max.el),
    kcal.el,
    note('碳水、脂肪目标按热量自动算：脂肪约占 25%，剩下给碳水。'),
    h('div', {className: 'diet-grid'}, starts.map(f => f.el)),
    save
  ));
}

export function fieldsFor(ctx, spec, values = {}) {
  const {num, sel, field} = controls(ctx);
  const fields = Object.entries(spec).map(([k, [label, kind, extra]]) => [k,
    kind === 'number' ? num(label, values[k], extra) : Array.isArray(kind) ? sel(label, kind, values[k]) :
    field({label, type: kind ?? 'text', value: values[k], ...(extra ?? {})})]);
  const map = Object.fromEntries(fields);
  bindClearErrors(map);
  return {
    nodes: fields.map(([, f]) => f.el),
    fields: map,
    read: () => Object.fromEntries(fields.map(([k, f]) => [k, f.input?.validity?.badInput ? NaN : f.getValue()])),
  };
}

export const nutritionSpec = Object.fromEntries(Object.entries(nutrientNames).map(([k, v]) => [k, [v, 'number']]));

export async function remove(ctx, table, record, sheet, onChange = () => refresh(ctx)) {
  if (!await ctx.ui.confirmDialog({
    title: `删除「${record.name}」？`,
    message: '删除后无法恢复。',
    confirmText: '删除',
    cancelText: '取消',
    danger: true,
  })) return;
  await ctx.db.delete(table, record.id);
  sheet.close();
  notifySuccess(ctx, '已删除');
  await onChange();
}
