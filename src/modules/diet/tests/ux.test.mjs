// 任务22 + 任务32：饮食模块体验补全与界面打磨——数值保护、部分碳水脂肪、高频减步与一致性规范测试。
import test from 'node:test';
import assert from 'node:assert/strict';
import {createMemoryDB} from '../../../core/db.js';
import * as dateUtils from '../../../core/date.js';
import * as diet from '../logic.js';
import dietModule from '../index.js';
import {validatePhotoReply} from '../ai-prompts.js';
import {quick, photo, editMeal, undoBar} from '../entry.js';
import {editFood, editTemplate} from '../library.js';

const {addDays} = dateUtils;
const {PHOTO_HARD_MAX: HARD, PHOTO_REVIEW_MAX: REVIEW, KCAL_MISMATCH, PHYSICAL_TOLERANCE} = diet;
const check = row => diet.photoIssues([{name: '样本', confidence: 0.8, note: '', ...row}]).issues;
const about = (issues, field, level) => issues.filter(i => i.fields.includes(field) && i.level === level);

// 每个字段单独配平：只让目标字段靠近阈值，其余规则都不触发。
const scene = {
  grams: v => ({grams: v, protein: 10, carbs: 20, fat: 5, kcal: 165}),
  kcal: v => ({grams: 2000, protein: 450, carbs: 950, fat: 420, kcal: v}),
  protein: v => ({grams: 2000, protein: v, carbs: 0, fat: 0, kcal: v * 4}),
  carbs: v => ({grams: 2000, protein: 0, carbs: v, fat: 0, kcal: v * 4}),
  fat: v => ({grams: 2000, protein: 0, carbs: 0, fat: v, kcal: v * 9}),
};

test('阈值写成常量：复核线低于硬上限，且复核线覆盖原规格「单项蛋白 >200g 要警告」', () => {
  for (const key of Object.keys(HARD)) assert.ok(REVIEW[key] < HARD[key], key);
  assert.ok(REVIEW.protein <= 200);
  assert.ok(Object.isFrozen(HARD) && Object.isFrozen(REVIEW) && Object.isFrozen(KCAL_MISMATCH));
});

test('复核线边界：等于复核线不提示，超过即提示且不改数值', () => {
  const reviewKcal = {grams: 1000, protein: 100, carbs: 200, fat: 66.7};
  for (const key of Object.keys(REVIEW)) {
    const make = key === 'kcal' ? v => ({...reviewKcal, kcal: v}) : scene[key];
    assert.deepEqual(about(check(make(REVIEW[key])), key, 'warn'), [], key + ' 等于复核线');
    const over = check(make(REVIEW[key] + 0.1));
    assert.equal(over.filter(i => i.level === 'error').length, 0, key);
    assert.equal(about(over, key, 'warn').length, 1, key + ' 超过复核线');
    assert.match(about(over, key, 'warn')[0].message, /偏高.*复核线/);
  }
  const {data} = diet.photoIssues([{name: '样本', confidence: 0.8, note: '', ...scene.protein(REVIEW.protein + 0.1)}]);
  assert.equal(data[0].protein, REVIEW.protein + 0.1);
});

test('硬上限边界：等于上限仍可（但需确认），超过即拒绝并说明原因', () => {
  const at = {grams: scene.grams(HARD.grams), kcal: scene.kcal(HARD.kcal), protein: scene.protein(HARD.protein),
    carbs: scene.carbs(HARD.carbs), fat: {grams: 1000, protein: 0, carbs: 0, fat: HARD.fat, kcal: HARD.fat * 9}};
  for (const [key, row] of Object.entries(at)) {
    assert.deepEqual(check(row).filter(i => i.level === 'error'), [], key + ' 等于上限');
    const over = check({...row, [key]: HARD[key] + 0.1, ...(key === 'protein' ? {kcal: row.kcal + 0.4} : {})});
    const errors = about(over, key, 'error');
    assert.equal(errors.length, 1, key + ' 超过上限');
    assert.match(errors[0].message, /超过单项上限.*不可能是一餐的量/);
  }
  const huge = validatePhotoReply([{name: '米饭', grams: 200, kcal: 1e9, protein: 5, carbs: 50, fat: 1, confidence: 0.5, note: ''}]);
  assert.equal(huge.ok, false);
  assert.deepEqual(huge.errors, ['第 1 项「米饭」：热量 1000000000 千卡 超过单项上限 10000 千卡，不可能是一餐的量']);
});

test('负数、空值、非数字直接拒绝，并写明原因', () => {
  const base = {grams: 200, kcal: 300, protein: 20, carbs: 30, fat: 10};
  assert.match(check({...base, fat: -1})[0].message, /脂肪不能为负数（当前 -1）/);
  assert.match(check({...base, grams: 0})[0].message, /克数必须大于 0/);
  assert.match(check({...base, protein: null})[0].message, /蛋白质未填写/);
  assert.match(check({...base, kcal: '300'})[0].message, /热量不是有效数字/);
  assert.match(check({...base, confidence: 1.2})[0].message, /可信度应在 0–1 之间/);
});

test('物理约束：营养素合计不能超过克数、热量不能超过纯油脂密度，取整误差内放行', () => {
  const limit = 100 * (1 + PHYSICAL_TOLERANCE.ratio) + PHYSICAL_TOLERANCE.grams;
  const fits = {grams: 100, protein: 30, carbs: limit - 60, fat: 30};
  fits.kcal = fits.protein * 4 + fits.carbs * 4 + fits.fat * 9;
  assert.deepEqual(check(fits), []);
  const heavy = check({...fits, protein: 30.1});
  assert.equal(heavy.length, 1);
  assert.match(heavy[0].message, /合计 106\.1g 超过本项克数 100g/);
  assert.deepEqual(heavy[0].fields, ['grams', 'protein', 'carbs', 'fat']);
  const maxKcal = 9 * 100 * (1 + PHYSICAL_TOLERANCE.ratio) + PHYSICAL_TOLERANCE.kcal;
  const oil = {grams: 100, protein: 0, carbs: 0, fat: 100};
  assert.deepEqual(check({...oil, kcal: maxKcal}), []);
  const dense = check({...oil, kcal: maxKcal + 0.1});
  assert.equal(dense.length, 1);
  assert.match(dense[0].message, /超过 100g 食物的上限.*克数是否填成了份数/);
});

test('宏量营养素换算热量与填写热量严重不符时提示，阈值两侧与最小差值都有覆盖', () => {
  const carbs100 = kcal => check({grams: 200, protein: 0, carbs: 100, fat: 0, kcal});
  assert.deepEqual(carbs100(615), []);
  assert.match(about(carbs100(616), 'kcal', 'warn')[0].message, /填写热量 616 千卡，按蛋白、碳水、脂肪换算约 400 千卡/);
  assert.deepEqual(carbs100(260), []);
  assert.equal(about(carbs100(259.9), 'kcal', 'warn').length, 1);
  const small = kcal => check({grams: 50, protein: 0, carbs: 10, fat: 0, kcal});
  assert.deepEqual(small(40 + KCAL_MISMATCH.minKcal), []);
  assert.equal(about(small(40 + KCAL_MISMATCH.minKcal + 0.1), 'kcal', 'warn').length, 1);
});

test('预览实时同步：改正离谱数值后提示消失；确认只对当前这组提示有效', () => {
  const rice = {name: '米饭', grams: 1800, kcal: 2100, protein: 45, carbs: 470, fat: 5, confidence: 0.4, note: ''};
  let state = diet.photoConfirmState(diet.photoIssues([rice]).issues);
  assert.deepEqual([state.errors, state.warnings, state.needsAck, state.canConfirm], [0, 3, true, false]);
  const ack = state.signature;
  assert.equal(diet.photoConfirmState(diet.photoIssues([rice]).issues, ack).canConfirm, true);
  const edited = {...rice, grams: 1600};
  state = diet.photoConfirmState(diet.photoIssues([edited]).issues, ack);
  assert.equal(state.canConfirm, false, '提示内容变了，旧的确认失效');
  const fixed = {...rice, grams: 300, kcal: 350, carbs: 78, protein: 8};
  state = diet.photoConfirmState(diet.photoIssues([fixed]).issues, null);
  assert.deepEqual([state.warnings, state.needsAck, state.canConfirm], [0, false, true]);
  const broken = diet.photoConfirmState(diet.photoIssues([{...fixed, fat: -2}]).issues, ack);
  assert.deepEqual([broken.errors, broken.canConfirm], [1, false]);
});

test('部分记录未填碳水脂肪：给出已填部分合计与未填条数，单行文字不画无目标进度条', () => {
  const day = '2026-11-28';
  const row = (carbs, fat, kcal) => ({date: day, name: '样本', protein: 10, kcal, carbs, fat});
  const rows = [row(38.9, 0.5, 174), row(1.1, 10.6, 155), row(null, null, 190), {...row(5, 5, 99), date: '2026-11-27'}];
  const m = diet.macroSummary(rows, day);
  assert.deepEqual(m.carbs, {filled: 40, filledCount: 2, missing: 1, kcal: 329, share: Math.round(40 * 4 / 329 * 100)});
  assert.deepEqual(m.fat, {filled: 11.1, filledCount: 2, missing: 1, kcal: 329, share: Math.round(11.1 * 9 / 329 * 100)});
  const text = diet.macroText('碳水', m.carbs);
  assert.equal(text.right, '已填部分合计 40g · 1 条未填');
  assert.equal(text.partial, true);
  assert.equal(text.note, '碳水热量占比约 49%，只按已填碳水的 2 条记录（329 千卡）计算，不是全天比例。');

  const full = diet.macroSummary(rows.slice(0, 2), day);
  assert.deepEqual(diet.macroText('碳水', full.carbs), {right: '40g · 热量占比约 49%', note: '', partial: false});
  assert.equal(diet.macroLine(rows.slice(0, 2), day).line, '碳水 40 g（约 49%） · 脂肪 11.1 g（约 30%）');
  assert.equal(diet.macroLine([], day).line, '碳水 0 g · 脂肪 0 g');

  const partialLine = diet.macroLine(rows, day);
  assert.equal(partialLine.hasMissing, true);
  assert.match(partialLine.line, /已填部分合计 40g · 1 条未填/);
  assert.equal(partialLine.notes.length, 2);
});

test('任务32纯逻辑：蛋白缺口/超出文案、热量取整、趋势日均蛋白结论、快记空搜索与上限裁剪', () => {
  const target = {min: 110, max: 140};
  assert.deepEqual(diet.proteinGapText(89.9, target), {text: '还差 20.1 g', tone: 'warning', state: '不足'});
  assert.deepEqual(diet.proteinGapText(125, target), {text: '已在目标内', tone: 'success', state: '达标'});
  assert.deepEqual(diet.proteinGapText(148.4, target), {text: '超出 8.4 g', tone: 'info', state: '超出'});
  assert.deepEqual(diet.proteinGapText(50, null), {text: '未设目标', tone: 'default', state: '未设置'});

  assert.equal(diet.fmtKcal(1295.8), '1296');
  assert.equal(diet.fmtKcal(151.4), '151');
  assert.equal(diet.fmtKcal(null), '未知');

  const trend = diet.dietTrend([
    {date: '2026-11-27', name: '甲', protein: 90, kcal: 1600},
    {date: '2026-11-28', name: '乙', protein: 120, kcal: 2000},
  ], '2026-11-28', 7, target);
  assert.equal(trend.averageProtein, 105);
  assert.equal(diet.trendSummaryText(trend, 7, target), '近 7 天日均蛋白 105 g，目标 110–140 g');
  assert.equal(diet.trendSummaryText(diet.dietTrend([], '2026-11-28', 7, target), 7, target), '近 7 天暂无饮食记录');

  const foods = Array.from({length: 15}, (_, i) => ({id: 'f' + i, name: '鸡肉样本' + (i + 1), brand: ''}));
  assert.deepEqual(diet.quickFoodMatches(foods, '   '), {query: '', items: [], total: 0});
  const matched = diet.quickFoodMatches(foods, '鸡肉');
  assert.equal(matched.total, 15);
  assert.equal(matched.items.length, diet.QUICK_MAX_SEARCH);
});

test('份量加减：份每次 0.5、克每次 10，对齐网格，不减到零以下', () => {
  const cases = [[1, '份', 1, 1.5], [1, '份', -1, 0.5], [0.5, '份', -1, 0.5], [0.3, '份', -1, 0.3], [0.3, '份', 1, 0.5],
    [1.2, '份', 1, 1.5], [1.2, '份', -1, 1], [150, '克', 1, 160], [155, '克', -1, 150], [10, '克', -1, 10], [null, '份', 1, 0.5], [null, '克', -1, null]];
  for (const [value, unit, direction, expected] of cases) assert.equal(diet.stepAmount(value, unit, direction), expected, [value, unit, direction].join());
  assert.throws(() => diet.stepAmount(1, '杯', 1), /未知份量单位/);
  assert.throws(() => diet.stepAmount(1, '份', 2));
});

test('编辑时按份量同步营养：同单位才换算，回到原份量恢复原值，未知仍为空', () => {
  const old = {amount: 2, unit: '份', grams: 100, protein: 12.6, kcal: 155, carbs: null, fat: 10.6};
  assert.deepEqual(diet.scalePortion(old, 1, '份'), {grams: 50, protein: 6.3, kcal: 77.5, carbs: null, fat: 5.3});
  assert.deepEqual(diet.scalePortion(old, 2, '份'), {grams: 100, protein: 12.6, kcal: 155, carbs: null, fat: 10.6});
  assert.equal(diet.scalePortion(old, 1, '克'), null);
  assert.equal(diet.scalePortion({...old, amount: null}, 1, '份'), null);
  assert.equal(diet.scalePortion(old, 0, '份'), null);
  assert.equal(diet.scalePortion({...old, unit: '克', amount: 200, grams: 200}, 100, '克').grams, 100);
  const third = {...old, amount: 3, kcal: 51.666666, protein: 4.2333};
  assert.deepEqual([diet.scalePortion(third, 3, '份').kcal, diet.scalePortion(third, 3, '份').protein], [51.666666, 4.2333]);
  assert.equal(diet.scalePortion(third, 1.5, '份').kcal, 25.8);
});

test('撤销与保存提示文字：单条写份量与蛋白，多条写组合名与条数', () => {
  const egg = {name: '水煮鸡蛋', amount: 2, unit: '份', protein: 12.6, mealType: '早餐'};
  assert.equal(diet.amountText(egg), '2份');
  assert.equal(diet.amountText({amount: null}), '');
  assert.equal(diet.loggedText([egg]), '已记入早餐：水煮鸡蛋 2份 · 蛋白 12.6g');
  assert.equal(diet.loggedText([egg, {...egg, protein: 22.5}], '早餐组合'), '已记入早餐：早餐组合 2 项 · 蛋白 35.1g');
  assert.equal(diet.toastSavedText([egg]), '已记入早餐：水煮鸡蛋 · 蛋白 12.6 g');
  assert.equal(diet.toastSavedText([egg, {...egg, protein: 22.5}], '早餐组合'), '已记入早餐：早餐组合（2 项）');
  assert.throws(() => diet.loggedText([]));
});

// ---------- 以下用模拟界面层走真实流程，核对点击次数、Toast、折叠面板与一致性规范 ----------
const DAY = '2026-11-28';
const textOf = n => n == null || n === false ? '' : typeof n !== 'object' ? String(n) : n.textContent;
function node(tag, attrs = {}) {
  let own = '';
  const n = {
    tag,
    attrs: {...attrs},
    style: {},
    open: Boolean(attrs?.open),
    children: [],
    className: attrs?.className ?? '',
    disabled: false,
    listeners: {},
    get textContent() { return own + n.children.map(textOf).join(''); },
    set textContent(v) { own = String(v); n.children = []; },
    append(...c) { n.children.push(...c.flat(Infinity).filter(x => x != null && x !== false)); },
    appendChild(c) { n.children.push(c); },
    replaceChildren(...c) { n.children = c.flat(Infinity).filter(x => x != null && x !== false); },
    setAttribute(k, v) { n.attrs[k] = String(v); },
    removeAttribute(k) { delete n.attrs[k]; },
    addEventListener(type, f) { (n.listeners[type] ??= []).push(f); },
    fire(type) { for (const f of n.listeners[type] ?? []) f({target: n}); },
    focus() { n.focused = true; },
    querySelectorAll() { return all(n).filter(x => x.tag === 'button'); },
    get lastElementChild() { return n.children.filter(x => typeof x === 'object').at(-1); },
  };
  if (attrs?.onClick) n.onClick = attrs.onClick;
  const names = () => n.className.split(/\s+/).filter(Boolean);
  n.classList = {
    add: c => { if (!names().includes(c)) n.className = [...names(), c].join(' '); },
    remove: c => { n.className = names().filter(x => x !== c).join(' '); },
    toggle: (c, on) => (on ?? !names().includes(c)) ? n.classList.add(c) : n.classList.remove(c),
    contains: c => names().includes(c),
  };
  return n;
}
const all = n => typeof n !== 'object' || n === null ? [] : [n, ...(n.children ?? []).flatMap(all)];

function harness(db) {
  const fields = {}, sheets = [], toasts = [], navigations = [], confirms = [], listItems = [];
  let id = 0, aiOpts = null;
  const el = (tag, attrs, ...children) => {
    const n = node(tag, attrs ?? {});
    n.append(...children);
    return n;
  };
  const ui = {
    el,
    toast: msg => toasts.push(msg),
    badge: (t, tone) => el('span', {className: 'gd-badge' + (tone && tone !== 'default' ? ' gd-badge-' + tone : '')}, t),
    listItem: o => {
      listItems.push(o);
      return el('div', {className: 'gd-list-item', onClick: o.onClick, dataset: {title: o.title}}, o.title, o.subtitle ? ' ' + o.subtitle : '', o.badgeText ? ' [' + o.badgeText + ']' : '');
    },
    button: ({text, onClick, variant, block, className = ''}) => {
      const cls = ['gd-btn', 'gd-btn-' + variant, block ? 'gd-btn-block' : '', className].filter(Boolean).join(' ');
      return el('button', {className: cls, onClick}, text);
    },
    saveButton: o => ui.button({variant: 'primary', block: true, ...o}),
    saveMorph: async (b, task) => { await task?.(); },
    card: ({title, subtitle, extra, children, footer}) => el('section', {className: 'gd-card'}, title ? el('h3', null, title) : null, subtitle ? el('p', null, subtitle) : null, extra, children, footer),
    section: ({title, children}) => el('div', {className: 'gd-section'}, title ? el('h2', null, title) : null, children),
    segmented: ({options = [], value, onChange}) => {
      const wrap = el('div', {className: 'gd-segmented'});
      for (const opt of options) {
        const item = typeof opt === 'object' ? opt : {value: opt, label: String(opt)};
        wrap.append(el('button', {className: 'gd-segmented-btn', onClick: () => onChange?.(item.value)}, item.label));
      }
      return wrap;
    },
    progressBar: ({label, rightText}) => el('div', {className: 'gd-progress'}, label, ' ', rightText),
    emptyState: ({title, description, actionText, onAction}) => el('div', {className: 'gd-empty'}, el('h4', null, title), description, actionText && onAction ? el('button', {onClick: onAction}, actionText) : null),
    field: ({label, type = 'text', value = '', options = []}) => {
      const input = node(type === 'select' ? 'select' : 'input');
      if (type === 'switch') input.checked = Boolean(value);
      else if (type === 'select') input.value = options.map(String).includes(String(value)) ? String(value) : String(options[0]);
      else input.value = value ?? '';
      let errorMsg = '';
      const f = {
        el: el('div', {className: 'gd-field'}, el('label', null, label)),
        input,
        get error() { return errorMsg; },
        getValue: () => type === 'switch' ? input.checked : type === 'number' ? (String(input.value).trim() === '' ? null : Number(input.value)) : input.value,
        setValue: v => { if (type === 'switch') input.checked = Boolean(v); else input.value = v ?? ''; },
        setError: msg => { errorMsg = msg || ''; },
      };
      (fields[label] ??= []).push(f);
      return f;
    },
    openSheet: ({title, content, footer}) => {
      const s = {title, content, footer, closed: false, bodyEl: el('div', null, content), panelEl: el('div', {className: 'gd-sheet'}), close() { s.closed = true; }};
      sheets.push(s);
      return s;
    },
    confirmDialog: async opts => {
      confirms.push(opts);
      return true;
    },
  };
  const charts = {
    ring: (host, val, max, opts) => host.append(el('div', {className: 'gd-ring-wrap'}, opts?.label ?? String(val))),
    barChart: (host, bars) => host.append(el('div', {className: 'gd-chart-wrap'}, bars.map(b => b.label).join(','))),
  };
  const store = {'diet.proteinMin': 110, 'diet.proteinMax': 145, 'diet.kcalTarget': 2200};
  const ctx = {
    db,
    ui,
    charts,
    path: '/diet',
    params: {},
    query: {},
    date: {
      ...dateUtils,
      todayKey: () => DAY,
      nowISO: () => DAY + 'T08:00:00.000Z',
    },
    ids: {uid: p => p + '_' + (++id)},
    settings: {getAll: async () => ({...store}), get: async (k, d) => store[k] ?? d, set: async (k, v) => { store[k] = v; }},
    ai: {openSheet: opts => {
      aiOpts = opts;
      const confirm = el('button', null, opts.confirmText);
      const s = {title: opts.title, bodyEl: el('div', null, confirm), panelEl: el('div'), confirm, close() {}};
      sheets.push(s);
      return s;
    }},
    navigate: (path, opts) => navigations.push([path, opts]),
    toast: msg => toasts.push(msg),
  };
  const sheet = () => sheets.at(-1);
  const tap = async (root, text) => {
    const b = all(root).find(
      x =>
        (x.tag === 'button' && textOf(x).trim() === text) ||
        (x.classList?.contains('gd-list-item') && typeof x.onClick === 'function' && (x.attrs?.dataset?.title === text || textOf(x).trim() === text))
    );
    assert.ok(b, '找不到可点项：' + text);
    await b.onClick();
  };
  return {ctx, store, fields, sheets, sheet, tap, toasts, navigations, confirms, listItems, ai: () => aiOpts, field: label => fields[label].at(-1)};
}

const egg = {
  id: 'm-egg', date: DAY, mealType: '早餐', name: '水煮鸡蛋', foodId: 'diet-ref-1', source: '食物库',
  amount: 2, unit: '份', grams: 100, protein: 12.6, kcal: 155, carbs: 1.1, fat: 10.6,
  confidence: null, note: '', createdAt: DAY + 'T00:00:00.000Z', updatedAt: DAY + 'T00:00:00.000Z',
};

test('常吃食物 2 步记完：点「＋ 记一笔」→ 点常吃列表项「水煮鸡蛋」，短标题与成功提示；撤销 1 步删掉', async () => {
  const db = createMemoryDB(), h = harness(db);
  await db.put('meals', egg);
  await quick(h.ctx, DAY);
  assert.equal(h.sheet().title, '记一餐');
  await h.tap(h.sheet().content, '加餐');
  await h.tap(h.sheet().content, '水煮鸡蛋');
  assert.equal(h.sheet().closed, true);
  assert.equal(h.toasts.at(-1), '已记入加餐：水煮鸡蛋 · 蛋白 12.6 g');

  const rows = (await db.getAll('meals')).filter(r => r.id !== egg.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].mealType, '加餐');
  const bar = undoBar(h.ctx, DAY);
  assert.equal(textOf(bar.children[0]), '已记入加餐：水煮鸡蛋 2份 · 蛋白 12.6g');
  assert.equal(undoBar(h.ctx, DAY), null, '撤销提示只显示一次');
  await h.tap(bar, '撤销');
  assert.deepEqual((await db.getAll('meals')).map(r => r.id), [egg.id]);
  assert.equal(h.toasts.at(-1), '已撤销');
});

test('组合一键记仍是 2 步，列表项写明条数并弹成功提示；点错可一步整组撤销', async () => {
  const db = createMemoryDB(), h = harness(db);
  const {id, date, mealType, createdAt, updatedAt, ...item} = egg;
  await db.put('mealTemplates', diet.makeTemplate('早餐三蛋+蛋白粉', [{...item, protein: 18.9}, {...item, name: '乳清蛋白粉', protein: 22.5}],
    {id: 'tpl', createdAt}));
  await quick(h.ctx, DAY);
  await h.tap(h.sheet().content, '早餐');
  await h.tap(h.sheet().content, '早餐三蛋+蛋白粉');
  assert.equal((await db.getAll('meals')).length, 2);
  assert.equal(h.toasts.at(-1), '已记入早餐：早餐三蛋+蛋白粉（2 项）');
  const bar = undoBar(h.ctx, DAY);
  assert.equal(textOf(bar.children[0]), '已记入早餐：早餐三蛋+蛋白粉 2 项 · 蛋白 41.4g');
  await h.tap(bar, '撤销');
  assert.equal((await db.getAll('meals')).length, 0);
});

test('改错一条：点记录 → 点「−」→ 点底部固定的「保存记录」，营养折叠收起但实时同步，保存弹提示', async () => {
  const db = createMemoryDB(), h = harness(db);
  const old = await db.put('meals', {...egg, protein: 12, kcal: 150});
  editMeal(h.ctx, DAY, '早餐', old);
  const sheet = h.sheet();
  assert.equal(sheet.title, '编辑记录');
  assert.equal(textOf(sheet.footer).includes('保存记录'), true, '保存按钮在面板底部固定区');
  const details = all(sheet.content).find(x => x.tag === 'details');
  assert.equal(details.open, false, '有份量的记录默认收起营养明细');

  await all(sheet.content).find(x => x.attrs?.['aria-label'] === '减少份量').onClick();
  assert.deepEqual(['实际份量', '实际总克数', '蛋白质（克）', '热量（千卡）', '脂肪（克）'].map(l => h.field(l).getValue()), [1.5, 75, 9, 112.5, 7.9]);
  await h.tap(sheet.footer, '保存记录');
  const saved = await db.get('meals', old.id);
  assert.deepEqual([saved.amount, saved.grams, saved.protein, saved.kcal, saved.fat, saved.source], [1.5, 75, 9, 112.5, 7.9, '食物库']);
  assert.equal(h.toasts.at(-1), '已保存');
  assert.equal(undoBar(h.ctx, DAY), null, '编辑已有记录不出撤销提示');
});

test('改错一条：先手改蛋白再改份量，手改的格子不被覆盖；回到原份量仍按原记录保存', async () => {
  const db = createMemoryDB(), h = harness(db);
  const old = await db.put('meals', {...egg, protein: 12, kcal: 150});
  editMeal(h.ctx, DAY, '早餐', old);
  const protein = h.field('蛋白质（克）');
  protein.setValue(7); protein.input.fire('input');
  const amount = h.field('实际份量');
  amount.setValue(1); amount.input.fire('input');
  assert.deepEqual([protein.getValue(), h.field('热量（千卡）').getValue()], [7, 75]);
  await h.tap(h.sheet().footer, '保存记录');
  const saved = await db.get('meals', old.id);
  assert.deepEqual([saved.amount, saved.protein, saved.kcal], [1, 7, 75]);

  editMeal(h.ctx, DAY, '早餐', saved);
  const a = h.field('实际份量');
  a.setValue(2); a.input.fire('input');
  a.setValue(1); a.input.fire('input');
  await h.tap(h.sheet().footer, '保存记录');
  const again = await db.get('meals', old.id);
  assert.deepEqual([again.amount, again.protein, again.kcal, again.source], [1, 7, 75, '食物库']);
});

test('快速记录（D-2/T-6）：空搜索不铺全部食物按钮；搜索后支持切份/克、−/＋与同行确认；无结果直转手记', async () => {
  const db = createMemoryDB(), h = harness(db);
  await quick(h.ctx, DAY);
  // 空搜索时不出现全部 30 个预置食物按钮
  assert.equal(all(h.sheet().content).some(x => x.tag === 'button' && textOf(x).trim() === '清水面条（熟）'), false);

  const search = h.field('搜索食物库（可改份量）');
  search.setValue('面条'); search.input.fire('input');
  await h.tap(h.sheet().content, '午餐');
  await h.tap(h.sheet().content, '清水面条（熟）');
  await h.tap(h.sheet().content, '‹ 重选食物');
  assert.equal(search.getValue(), '面条', '重选食物保留原搜索词');

  search.setValue('鸡蛋'); search.input.fire('input');
  await h.tap(h.sheet().content, '水煮鸡蛋');
  await h.tap(h.sheet().content, '克');
  assert.equal(h.field('份量').getValue(), 50);
  await h.tap(h.sheet().content, '份');
  const plus = all(h.sheet().content).find(x => x.attrs?.['aria-label'] === '增加份量');
  await plus.onClick();
  assert.equal(h.field('份量').getValue(), 1.5);
  assert.match(textOf(h.sheet().content), /蛋白 9\.4 g · 116 千卡/);

  // 确认记录按钮与步进器在同一行容器（.diet-portion-bar）
  const portionBar = all(h.sheet().content).find(x => x.className === 'diet-portion-bar');
  assert.ok(portionBar && all(portionBar).some(x => x.tag === 'button' && textOf(x) === '确认记录'));

  await h.tap(h.sheet().content, '确认记录');
  const [row] = await db.getAll('meals');
  assert.deepEqual([row.amount, row.unit, row.grams, row.mealType], [1.5, '份', 75, '午餐']);

  await quick(h.ctx, DAY);
  const search2 = h.field('搜索食物库（可改份量）');
  search2.setValue('学校食堂烧鸭饭'); search2.input.fire('input');
  await h.tap(h.sheet().content, '手动记入「学校食堂烧鸭饭」');
  assert.equal(h.field('食物名称').getValue(), '学校食堂烧鸭饭');
  h.field('蛋白质（克）').setValue(28); h.field('热量（千卡）').setValue(620);
  await h.tap(h.sheet().footer, '保存记录');
  const allMeals = await db.getAll('meals');
  assert.equal(allMeals.some(m => m.name === '学校食堂烧鸭饭' && m.protein === 28 && m.kcal === 620), true);
});

test('拍照估算预览：离谱值醒目提示并锁住确认；改正后实时解锁；仍离谱时需打开「已核对」才可记入', async () => {
  const db = createMemoryDB(), h = harness(db);
  await quick(h.ctx, DAY);
  assert.ok(all(h.sheet().content).some(x=>x.tag==='button' && textOf(x)==='拍照记一餐'));
  await photo(h.ctx,DAY,'午餐');
  const opts = h.ai(), panel = h.sheet();
  assert.equal(panel.title, '拍照估算');

  const impossible = opts.validator([{name: '米饭', grams: 200, kcal: -5, protein: 5, carbs: 50, fat: 1, confidence: 0.5, note: ''}]);
  assert.equal(impossible.ok, false);
  assert.match(impossible.errors[0], /热量不能为负数/);

  const odd = [{name: '米饭', grams: 1800, kcal: 2100, protein: 45, carbs: 470, fat: 5, confidence: 0.4, note: ''}];
  const parsed = opts.validator(odd);
  assert.deepEqual([parsed.ok, parsed.warnings], [true, []]);
  const host = node('div');
  let current = null;
  opts.renderPreview(parsed.data, host, next => { current = next; });
  await Promise.resolve();
  const summary = all(host).find(x => x.attrs?.role === 'status');
  assert.match(summary.className, /is-warn/);
  assert.match(textOf(summary), /有 3 处数值明显超出一餐常见范围/);
  assert.equal(panel.confirm.disabled, true, '未核对前不能记入');
  await assert.rejects(opts.onConfirm(current), /已核对/);
  const grams = h.field('实际克数');
  assert.equal(grams.el.classList.contains('diet-flag-warn'), true);

  grams.setValue(300); h.field('热量（千卡）').setValue(350); h.field('碳水（克）').setValue(78); h.field('蛋白质（克）').setValue(8);
  host.oninput();
  assert.equal(summary.className.includes('hidden'), true);
  assert.equal(grams.el.classList.contains('diet-flag-warn'), false);
  assert.equal(panel.confirm.disabled, false);

  h.field('脂肪（克）').setValue(-2); host.oninput();
  assert.match(summary.className, /is-error/);
  assert.equal(h.field('脂肪（克）').input.attrs['aria-invalid'], 'true');
  assert.equal(panel.confirm.disabled, true);
  await assert.rejects(opts.onConfirm(current), /脂肪不能为负数/);

  h.field('脂肪（克）').setValue(5); grams.setValue(1800); h.field('热量（千卡）').setValue(2100); h.field('碳水（克）').setValue(470);
  host.oninput();
  assert.equal(panel.confirm.disabled, true);
  const ack = h.field('这些数值我已核对，按当前数值记入');
  ack.setValue(true); ack.input.fire('change');
  assert.equal(panel.confirm.disabled, false);
  await opts.onConfirm(current);
  const [row] = await db.getAll('meals');
  assert.deepEqual([row.name, row.grams, row.kcal, row.protein, row.source], ['米饭', 1800, 2100, 8, 'AI 估算']);
  assert.equal(h.toasts.at(-1), `已记入${row.mealType}：AI 估算（1 项）`);
});

test('字段下方报错（X-5）与删除确认规范（X-4）：非法数字展开折叠区并在字段下报错，删除按钮写「删除」', async () => {
  const db = createMemoryDB(), h = harness(db);
  await db.put('meals', egg);
  await quick(h.ctx, DAY);
  await h.tap(h.sheet().content, '水煮鸡蛋');
  const bar = undoBar(h.ctx, DAY);
  await h.tap(bar, '修改');
  assert.equal(h.sheet().title, '编辑记录');

  const minus = all(h.sheet().content).find(x => x.attrs?.['aria-label'] === '减少份量');
  const plus = all(h.sheet().content).find(x => x.attrs?.['aria-label'] === '增加份量');
  await minus.onClick(); await minus.onClick(); await minus.onClick();
  assert.equal(h.field('实际份量').getValue(), 0.5);
  assert.equal(minus.disabled, true);

  const unit = h.field('份量单位');
  unit.setValue('未填写'); unit.input.fire('change');
  assert.deepEqual([minus.disabled, plus.disabled], [true, true]);

  unit.setValue('份'); unit.input.fire('change');
  const details = all(h.sheet().content).find(x => x.tag === 'details');
  assert.equal(details.open, false);
  h.field('碳水（克）').input.validity = {badInput: true};
  await h.tap(h.sheet().footer, '保存记录');
  assert.equal(details.open, true, '折叠区内的字段报错时自动展开');
  assert.match(h.field('碳水（克）').error, /碳水数值无效/);
  assert.equal(h.field('碳水（克）').input.focused, true);

  // 删除确认文案按规范统一为「删除「X」？」+「删除 / 取消」
  await h.tap(h.sheet().footer, '删除');
  assert.equal(h.confirms.at(-1).title, '删除「水煮鸡蛋」？');
  assert.equal(h.confirms.at(-1).confirmText, '删除');
  assert.equal(h.confirms.at(-1).cancelText, '取消');
});

test('今日卡（D-1/T-1.3）、饮食首屏前后日与空状态（D-4/D-7/X-6）、趋势与食物库（D-8/D-9/DESIGN.md）', async () => {
  const db = createMemoryDB(), h = harness(db);

  // 1. 当天 0 条记录时，今日清单「蛋白」一行也有「记一笔」，且 priority=20、group='today'（v3：位置固定，不随记录跳动）
  const [emptyTodayCard] = await dietModule.todayCards(h.ctx);
  assert.equal(emptyTodayCard.priority, 20);
  assert.equal(emptyTodayCard.group, 'today');
  assert.equal(emptyTodayCard.glance.label, '蛋白');
  assert.equal(emptyTodayCard.glance.value, '0 / 110 g');
  assert.equal(emptyTodayCard.glance.path, '/diet');
  assert.equal(emptyTodayCard.glance.action.text, '常吃的');
  await emptyTodayCard.glance.action.onClick();
  assert.equal(h.navigations.at(-1)[0],'/diet/favorites');
  // 「蛋白」一行的状态：差多少写明白，达到下限算完成，没设目标是选做
  const target = {min: 110, max: 140};
  assert.deepEqual(diet.todayProteinGlance({count: 1, protein: 28}, target), {value: '28 / 110 g', detail: '还差 82 g', state: 'todo', progress: 28 / 110});
  assert.deepEqual(diet.todayProteinGlance({count: 3, protein: 120}, target), {value: '120 g', detail: '在目标 110–140 g 之内', state: 'done'});
  assert.equal(diet.todayProteinGlance({count: 4, protein: 150}, target).detail, '超过目标上限 140 g');
  assert.deepEqual(diet.todayProteinGlance({count: 0, protein: 0}, null), {value: '今天还没记', detail: '想记的时候随手添一笔', state: 'idle'});
  assert.equal(diet.todayProteinGlance({count: 2, protein: 40.26}, null).value, '40.3 g');

  // 2. 饮食首页空日：只渲染 1 个 emptyState，不渲染 4 张空餐次卡；今天不显示「后一天 ›」
  const emptyPage = node('div');
  const homeRoute = dietModule.routes.find(r => r.path === '/diet');
  await homeRoute.render(emptyPage, h.ctx);
  assert.equal(all(emptyPage).filter(x => x.className === 'gd-empty').length, 1);
  assert.equal(all(emptyPage).some(x => x.tag === 'button' && textOf(x) === '‹ 前一天'), true);
  assert.equal(all(emptyPage).some(x => x.tag === 'button' && textOf(x) === '后一天 ›'), false);

  await h.tap(emptyPage, '‹ 前一天');
  assert.equal(h.navigations.at(-1)[0], '/diet/day/2026-11-27');

  // 3. 历史日显示「后一天 ›」，点回今天走 /diet
  const prevPage = node('div');
  const dayRoute = dietModule.routes.find(r => r.path === '/diet/day/:date');
  await dayRoute.render(prevPage, {...h.ctx, params: {date: '2026-11-27'}});
  await h.tap(prevPage, '后一天 ›');
  assert.equal(h.navigations.at(-1)[0], '/diet');

  // 4. 有记录时：摘要显示「还差 X g」、热量取整、无碳水脂肪进度条、未记餐次合为一行文字
  await db.put('meals', {...egg, kcal: 155.6});
  const activePage = node('div');
  await homeRoute.render(activePage, h.ctx);
  assert.match(textOf(activePage), /2200 千卡/);
  assert.equal(all(activePage).filter(x => x.className === 'diet-capacity').length, 4);
  assert.match(textOf(activePage), /未记录：午餐、晚餐、加餐/);

  // 5. 趋势页：分段控件不写重复内联 minHeight，展示日均蛋白与中文日期列表
  const trendsPage = node('div');
  await dietModule.routes.find(r => r.path === '/diet/trends').render(trendsPage, h.ctx);
  assert.match(textOf(trendsPage), /近 7 天日均蛋白 12\.6 g，目标 110–145 g/);
  assert.equal(all(trendsPage).some(x => Object.keys(x.style ?? {}).length > 0), false, '不残留内联 style');
  assert.equal(h.listItems.some(i => i.title === '11月28日 周六'), true);

  // 6. 食物库（D-9，任务53d 第12条）：预置食物不在副标题重复「参考值，按包装修改」，也不再每行挂「参考值」徽标，
  //    只留列表上方一句说明
  h.listItems.length = 0;
  const libPage = node('div');
  await dietModule.routes.find(r=>r.path==='/diet/favorites').render(libPage,h.ctx);
  assert.match(textOf(libPage),/水煮鸡蛋/);
  assert.doesNotMatch(textOf(libPage),/参考值，按包装修改/);
  assert.match(textOf(libPage),/预置营养与份量均为参考值/);
  for (const path of ['/diet/foods','/diet/eaten']) {
    await dietModule.routes.find(r=>r.path===path).render(libPage,{...h.ctx,query:{date:DAY}});
    assert.equal(h.navigations.at(-1)[0],'/diet/favorites?date='+DAY);
  }

  // 7. 新增食物与组合：空名称都在字段下方报错
  editFood(h.ctx);
  await h.tap(h.sheet().footer, '保存食物');
  assert.match(h.field('名称').error, /请填写食物名称/);
  editTemplate(h.ctx, [egg]);
  await h.tap(h.sheet().footer, '保存组合');
  assert.match(h.field('组合名称').error, /请填写组合名称/);
});

test('快速连点只记一次（任务75 审查 B）：常用组合、最近常吃在入账完成前再点不会重复写；写库失败给中文提示并可重试', async () => {
  const db = createMemoryDB(), h = harness(db);
  const {id, date, mealType, createdAt, updatedAt, ...item} = egg;
  await db.put('mealTemplates', diet.makeTemplate('早餐三蛋+蛋白粉', [{...item, protein: 18.9}, {...item, name: '乳清蛋白粉', protein: 22.5}],
    {id: 'tpl', createdAt}));
  await quick(h.ctx, DAY);
  const tpl = h.listItems.filter(o => o.title === '早餐三蛋+蛋白粉').at(-1);
  await Promise.all([tpl.onClick(), tpl.onClick(), tpl.onClick()]);
  assert.equal((await db.getAll('meals')).length, 2, '组合两项只入账一次');
  assert.equal(h.toasts.filter(t => t.startsWith('已记入')).length, 1);

  await db.put('meals', {...egg, id: 'm-egg-2', date: addDays(DAY, -1)});
  await quick(h.ctx, DAY);
  const recentRow = h.listItems.filter(o => o.title === '水煮鸡蛋').at(-1);
  const before = (await db.getAll('meals')).length;
  await Promise.all([recentRow.onClick(), recentRow.onClick()]);
  assert.equal((await db.getAll('meals')).length, before + 1, '最近常吃只记一条');

  // 写库失败：不关面板、给中文提示，放开后可以再点一次
  await quick(h.ctx, DAY);
  const failing = h.listItems.filter(o => o.title === '早餐三蛋+蛋白粉').at(-1);
  const realChange = db.changeRecords;
  db.changeRecords = async () => { throw new Error('磁盘已满'); };
  await failing.onClick();
  assert.equal(h.sheet().closed, false);
  assert.equal(h.toasts.at(-1), '保存失败，再试一次（磁盘已满）');
  db.changeRecords = realChange;
  const count = (await db.getAll('meals')).length;
  await failing.onClick();
  assert.equal((await db.getAll('meals')).length, count + 2);
  assert.equal(h.sheet().closed, true);
});
