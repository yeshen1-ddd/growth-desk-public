const nutrients = ['protein', 'kcal', 'carbs', 'fat'];
const meals = ['早餐', '午餐', '晚餐', '加餐'];

function requireValue(ok, message) {
  if (!ok) throw new RangeError(message);
}
function number(value, label, positive = false) {
  requireValue(Number.isFinite(value) && (positive ? value > 0 : value >= 0), label + '数值无效');
  return value;
}
function nameOf(value) {
  requireValue(typeof value === 'string' && value.trim(), '名称不能为空');
  return value.trim();
}
function dateOf(key) {
  requireValue(typeof key === 'string' && /^\d{4}-\d\d-\d\d$/.test(key), '日期格式错误');
  // 使用 UTC 仅做日历加减，不将本地日期键当作本地时间戳。
  const date = new Date(key + 'T00:00:00Z');
  requireValue(Number.isFinite(+date) && date.toISOString().slice(0, 10) === key, '日期无效');
  return date;
}
function metadata({id, createdAt, updatedAt = createdAt}) {
  const timestamp = t => typeof t === 'string' && /^\d{4}-\d\d-\d\dT.+(?:Z|[+-]\d\d:\d\d)$/.test(t) && Number.isFinite(Date.parse(t));
  requireValue(typeof id === 'string' && id.trim(), '缺少记录编号');
  requireValue(timestamp(createdAt) && timestamp(updatedAt) && Date.parse(updatedAt) >= Date.parse(createdAt), '记录时间无效');
  return {id, createdAt, updatedAt};
}
function scaled(row, factor) {
  return Object.fromEntries(nutrients.map(key => {
    if (row[key] == null && ['carbs', 'fat'].includes(key)) return [key, null];
    const label = {protein:'蛋白质',kcal:'热量',carbs:'碳水',fat:'脂肪'}[key];
    return [key, number(number(row[key], label) * factor, label)];
  }));
}

// 所有营养量按实际食用量保存，不随食物库后续的修改重算。
export function calculatePortion(food, amount, unit) {
  number(amount, '份量', true);
  requireValue(['克', '份'].includes(unit), '未知份量单位');
  requireValue(['100g', '份'].includes(food.basis), '未知营养基准');
  const serving = food.servingGrams == null ? null : number(food.servingGrams, '每份克数', true);
  const grams = unit === '克' ? amount : serving === null ? null : number(amount * serving, '克数', true);
  const cross = (unit === '克') === (food.basis === '份');
  requireValue(!cross || serving !== null, '换算前请填写每份克数');
  const factor = food.basis === '100g' ? grams / 100 : unit === '份' ? amount : grams / serving;
  return {amount, unit, grams, ...scaled(food, factor)};
}

export function inferMealType(time, starts = ['06:00', '11:00', '17:00', '21:00']) {
  const valid = t => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
  requireValue(valid(time) && Array.isArray(starts) && starts.length === 4 &&
    meals.every((_, i) => valid(starts[i]) && (!i || starts[i] > starts[i - 1])), '请按顺序填写四个有效的餐次起始时间');
  return meals[starts.findLastIndex(start => time >= start)] ?? '加餐';
}

function snapshot(row) {
  const source = row.source ?? '手动';
  requireValue(['手动', '食物库', 'AI 估算'].includes(source), '未知记录来源');
  const amount = row.amount == null ? null : number(row.amount, '份量', true);
  const unit = row.unit ?? null;
  requireValue(amount === null ? unit === null : ['克', '份'].includes(unit), '份量与单位不匹配');
  const grams = row.grams == null ? (unit === '克' ? amount : null) : number(row.grams, '克数', true);
  requireValue(unit !== '克' || grams === amount, '克数与份量不一致');
  const confidence = row.confidence == null ? null : number(row.confidence, '可信度');
  requireValue(confidence === null || confidence <= 1, '可信度不能超过 1');
  return {name: nameOf(row.name), foodId: row.foodId ?? null, source, amount, unit, grams,
    ...scaled(row, 1), confidence, note: String(row.note ?? ''), ...(row.calibrated ? {calibrated:true} : {})};
}

export function makeMeal(row, {date, mealType, ...meta}) {
  dateOf(date);
  requireValue(meals.includes(mealType), '未知餐次');
  return {...snapshot(row), ...metadata(meta), date, mealType};
}

export function foodFromMeal(row, meta) {
  // 已知克重时，这一条就是一份；未知时只允许按份重记。
  const portions = row.unit === '份' ? number(row.amount, '份量', true) : 1;
  return {...metadata(meta), name: nameOf(row.name), basis: '份',
    servingGrams: row.grams == null ? null : number(row.grams / portions, '每份克数', true),
    ...scaled(row, 1 / portions), brand: '', spice: '未知', storage: '', note: row.note ?? ''};
}

export function makeFood(fields, meta) {
  const {basis, servingGrams = null, spice = '未知', brand = '', storage = '', note = ''} = fields;
  requireValue(['100g', '份'].includes(basis), '未知营养基准');
  requireValue(['不辣', '微辣', '辣', '未知'].includes(spice), '未知辣度');
  requireValue([brand, storage, note].every(v => typeof v === 'string'), '品牌、保存方式和备注应填写文字');
  if (servingGrams !== null) number(servingGrams, '每份克数', true);
  return {...metadata(meta), name: nameOf(fields.name), basis, servingGrams, spice, brand, storage, note, ...scaled(fields, 1)};
}

export function makeTemplate(name, rows, meta) {
  requireValue(Array.isArray(rows) && rows.length > 0, '请至少选择一条记录');
  return {...metadata(meta), name: nameOf(name), items: rows.map(snapshot)};
}

export function expandTemplate(template, context, ids) {
  requireValue(Array.isArray(ids) && ids.length === template.items.length &&
    new Set(ids).size === ids.length, '组合的每项需要独立编号');
  return template.items.map((row, i) => makeMeal(row, {...context, id: ids[i]}));
}

export function groupDay(rows, date) {
  dateOf(date);
  return Object.fromEntries(meals.map(type => [type, rows.filter(r => r.date === date && r.mealType === type)]));
}

export function summarizeDay(rows, date) {
  dateOf(date);
  const totals = {count: 0, protein: 0, kcal: 0, carbs: 0, fat: 0};
  for (const row of rows) {
    if (row.date !== date) continue;
    totals.count++;
    const values = scaled(row, 1);
    for (const key of nutrients) {
      totals[key] = totals[key] === null || values[key] === null ? null : number(totals[key] + values[key], key);
    }
  }
  // 合计舍入一次，避免 0.1 + 0.2 的二进制误差误判区间。
  for (const key of nutrients) if (totals[key] !== null) totals[key] = Number(totals[key].toFixed(6));
  return totals;
}

export function proteinStatus(value, target) {
  number(value, '蛋白质');
  if (target == null || (target.min == null && target.max == null))
    return {state: '未设置', color: null, remaining: null};
  const {min, max} = target;
  number(min, '目标下限');
  number(max, '目标上限');
  requireValue(min <= max, '目标下限不能高于上限');
  if (value < min) return {state: '不足', color: '黄色', remaining: Number((min - value).toFixed(6))};
  return {state: value <= max ? '达标' : '超出', color: value <= max ? '绿色' : '蓝色', remaining: 0};
}

/** 饮食页摘要状态：直接写明差多少或超出多少，不用读者心算。 */
export function proteinGapText(value, target) {
  const status = proteinStatus(value, target);
  if (status.state === '未设置') return {text: '未设目标', tone: 'default', state: status.state};
  if (status.state === '不足') return {text: '还差 ' + one(status.remaining) + ' g', tone: 'warning', state: status.state};
  if (status.state === '达标') return {text: '已在目标内', tone: 'success', state: status.state};
  return {text: '超出 ' + one(Number((value - target.max).toFixed(6))) + ' g', tone: 'info', state: status.state};
}

export function dietTrend(rows, endDate, days, target = null) {
  requireValue([7, 30].includes(days), '趋势仅支持 7 天或 30 天');
  const end = +dateOf(endDate);
  const points = Array.from({length: days}, (_, i) => {
    const date = new Date(end - (days - 1 - i) * 86400000).toISOString().slice(0, 10);
    const totals = summarizeDay(rows, date);
    const status = proteinStatus(totals.protein, target);
    return {date, ...totals, state: totals.count ? status.state : '未记录'};
  });
  const recorded = points.filter(p => p.count);
  return {
    points,
    recordedDays: recorded.length,
    achievedDays: points.filter(p => p.state === '达标').length,
    averageProtein: recorded.length ? recorded.reduce((sum, p) => sum + p.protein / recorded.length, 0) : null,
    averageKcal: recorded.length ? recorded.reduce((sum, p) => sum + p.kcal / recorded.length, 0) : null,
  };
}

/** 趋势页一句话结论：日均蛋白与目标区间直接对照。 */
export function trendSummaryText(data, days, target = null) {
  if (!data?.recordedDays || data.averageProtein == null) return `近 ${days} 天暂无饮食记录`;
  const avg = `近 ${days} 天日均蛋白 ${one(data.averageProtein)} g`;
  return target ? `${avg}，目标 ${target.min}–${target.max} g` : `${avg}（未设目标）`;
}

export function todayMessage(totals, target) {
  if (!totals.count) return '想记下今天吃了什么时，随手添一笔就好。';
  const status = proteinStatus(totals.protein, target);
  if (status.state === '不足') return '蛋白还差 ' + one(status.remaining) + 'g';
  if (status.state === '未设置') return '已记录蛋白 ' + one(totals.protein) + 'g';
  return status.state === '达标' ? '蛋白已在目标区间内' : '蛋白已超过目标区间';
}

/**
 * 今日清单「蛋白」一行（v3）：value 写「已吃 / 下限」，detail 写还差多少；达到下限算完成。
 * 没设每日目标时只写已记多少，状态是选做（不计入「还差几件」）。
 */
export function todayProteinGlance(totals, target) {
  const protein = Number.isFinite(totals.protein) ? totals.protein : 0;
  const status = proteinStatus(protein, target);
  if (status.state === '未设置') {
    return totals.count
      ? {value: one(protein) + ' g', detail: '已记 ' + totals.count + ' 项 · 没设每日目标', state: 'idle'}
      : {value: '今天还没记', detail: '想记的时候随手添一笔', state: 'idle'};
  }
  if (status.state === '不足') {
    return {
      value: one(protein) + ' / ' + one(target.min) + ' g',
      detail: totals.count ? '还差 ' + one(status.remaining) + ' g' : '今天还没记',
      state: 'todo',
      progress: Math.min(1, protein / target.min),
    };
  }
  return {
    value: one(protein) + ' g',
    detail: status.state === '达标' ? '在目标 ' + one(target.min) + '–' + one(target.max) + ' g 之内' : '超过目标上限 ' + one(target.max) + ' g',
    state: 'done',
  };
}

export function recentFoods(rows, endDate) {
  const end = +dateOf(endDate);
  const startDate = new Date(end - 6 * 86400000).toISOString().slice(0, 10);
  const sorted = rows.filter(r => r.date >= startDate && r.date <= endDate)
    .sort((a, b) => b.date.localeCompare(a.date) || Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const seen = new Set();
  return sorted.filter(row => {
    const key = row.foodId == null ? '名称:' + row.name : '编号:' + row.foodId;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function searchFoods(foods, query = '') {
  const term = query.trim().toLowerCase();
  return foods.filter(f => [f.name, f.brand ?? ''].some(s => s.toLowerCase().includes(term)));
}

export const QUICK_MAX_RECENT = 8;
export const QUICK_MAX_SEARCH = 8;

/** 快速记录面板搜索：空词不铺出全部食物库，有输入最多展示前 8 条。 */
export function quickFoodMatches(foods, query = '') {
  const q = String(query ?? '').trim();
  if (!q) return {query: '', items: [], total: 0};
  const all = searchFoods(foods, q);
  return {query: q, items: all.slice(0, QUICK_MAX_SEARCH), total: all.length};
}

// ---- 任务22：拍照估算的数值保护 ----
export const PHOTO_HARD_MAX = Object.freeze({grams: 5000, kcal: 10000, protein: 500, carbs: 1000, fat: 500});
export const PHOTO_REVIEW_MAX = Object.freeze({grams: 1500, kcal: 2000, protein: 150, carbs: 300, fat: 100});
export const KCAL_PER_GRAM = Object.freeze({protein: 4, carbs: 4, fat: 9});
export const KCAL_MISMATCH = Object.freeze({ratio: 0.35, minKcal: 60});
export const PHYSICAL_TOLERANCE = Object.freeze({ratio: 0.05, grams: 1, kcal: 10});

const photoLabels = {name: '名称', grams: '克数', kcal: '热量', protein: '蛋白质', carbs: '碳水', fat: '脂肪', confidence: '可信度', note: '备注'};
const photoUnits = {grams: 'g', kcal: ' 千卡', protein: 'g', carbs: 'g', fat: 'g'};
const amountsOf = ['grams', 'kcal', 'protein', 'carbs', 'fat'];
const one = n => Number(n.toFixed(1)).toString();

export const fmtKcal = n => (n == null || !Number.isFinite(n) ? '未知' : String(Math.round(n)));

/**
 * 逐项检查拍照估算结果（原始回复或预览里改过的数组）。
 * 返回 {issues, data}：issue 含 index、fields（需要标出的字段）、level（error 拒绝 / warn 需确认）、message。
 * 有任何 error 时 data 为 null；否则 data 为只含约定字段的清洗结果（note 缺省或为 null 时记为空串）。
 */
export function photoIssues(items) {
  if (!Array.isArray(items) || !items.length)
    return {issues: [{index: null, fields: [], level: 'error', message: '回复必须是非空的食物数组'}], data: null};
  const issues = [], data = [];
  items.forEach((item, index) => {
    const named = item && typeof item === 'object' && typeof item.name === 'string' && item.name.trim();
    const prefix = '第 ' + (index + 1) + ' 项' + (named ? '「' + item.name.trim() + '」' : '') + '：';
    const add = (level, fields, text) => { issues.push({index, fields, level, message: prefix + text}); };
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      add('error', [], '需要食物对象');
      return;
    }
    const clean = {};
    for (const [key, label] of Object.entries(photoLabels)) {
      const value = item[key];
      if (key === 'note') {
        if (value == null) clean.note = '';
        else if (typeof value === 'string') clean.note = value.trim();
        else add('error', [key], '备注应为文字');
      } else if (!Object.hasOwn(item, key)) add('error', [key], '缺少' + label + '（' + key + '）');
      else if (key === 'name') {
        if (typeof value !== 'string' || !value.trim()) add('error', [key], '名称不能为空');
        else clean.name = value.trim();
      } else if (value === null || value === '') add('error', [key], label + '未填写');
      else if (typeof value !== 'number' || !Number.isFinite(value)) add('error', [key], label + '不是有效数字');
      else if (value < 0) add('error', [key], label + '不能为负数（当前 ' + value + '）');
      else if (key === 'grams' && value === 0) add('error', [key], '克数必须大于 0');
      else if (key === 'confidence' && value > 1) add('error', [key], '可信度应在 0–1 之间（当前 ' + value + '）');
      else clean[key] = value;
    }
    for (const key of amountsOf) {
      const value = clean[key], unit = photoUnits[key];
      if (value === undefined) continue;
      if (value > PHOTO_HARD_MAX[key]) {
        add('error', [key], photoLabels[key] + ' ' + one(value) + unit + ' 超过单项上限 ' + PHOTO_HARD_MAX[key] + unit + '，不可能是一餐的量');
        delete clean[key];
      } else if (value > PHOTO_REVIEW_MAX[key])
        add('warn', [key], photoLabels[key] + ' ' + one(value) + unit + ' 偏高，超出一餐常见范围（单项复核线 ' + PHOTO_REVIEW_MAX[key] + unit + '），请核对份量与单位');
    }
    const {grams, kcal, protein, carbs, fat} = clean;
    const has = (...keys) => keys.every(k => clean[k] !== undefined);
    if (has('grams', 'protein', 'carbs', 'fat')) {
      const sum = protein + carbs + fat;
      if (sum > grams * (1 + PHYSICAL_TOLERANCE.ratio) + PHYSICAL_TOLERANCE.grams)
        add('error', ['grams', 'protein', 'carbs', 'fat'], '蛋白、碳水、脂肪合计 ' + one(sum) + 'g 超过本项克数 ' + one(grams) + 'g，营养素不可能比食物本身还重');
    }
    if (has('grams', 'kcal') && kcal > KCAL_PER_GRAM.fat * grams * (1 + PHYSICAL_TOLERANCE.ratio) + PHYSICAL_TOLERANCE.kcal)
      add('error', ['grams', 'kcal'], '热量 ' + one(kcal) + ' 千卡超过 ' + one(grams) + 'g 食物的上限（最多约每克 9 千卡，即纯油脂），请核对克数是否填成了份数');
    if (has('kcal', 'protein', 'carbs', 'fat')) {
      const estimate = protein * KCAL_PER_GRAM.protein + carbs * KCAL_PER_GRAM.carbs + fat * KCAL_PER_GRAM.fat;
      if (Math.abs(kcal - estimate) > Math.max(KCAL_MISMATCH.ratio * Math.max(kcal, estimate), KCAL_MISMATCH.minKcal))
        add('warn', ['kcal'], '填写热量 ' + one(kcal) + ' 千卡，按蛋白、碳水、脂肪换算约 ' + Math.round(estimate) + ' 千卡，相差较大，请核对（酒类、膳食纤维也会造成差异）');
    }
    data.push(clean);
  });
  return {issues, data: issues.some(i => i.level === 'error') ? null : data};
}

/** 预览确认状态：有 error 不能记入；有 warn 时只有确认过当前这组提示（签名一致）才能记入，提示一变就要重新确认。 */
export function photoConfirmState(issues, acknowledged = null) {
  const errors = issues.filter(i => i.level === 'error').length;
  const warnings = issues.filter(i => i.level === 'warn');
  const signature = warnings.map(i => i.message).join('\n');
  const needsAck = !errors && warnings.length > 0;
  return {errors, warnings: warnings.length, signature, needsAck,
    canConfirm: !errors && (!needsAck || acknowledged === signature)};
}

// ---- 任务22：碳水、脂肪只填了一部分时的汇总 ----
export function macroSummary(rows, date) {
  dateOf(date);
  const day = rows.filter(r => r.date === date).map(r => scaled(r, 1));
  return Object.fromEntries(['carbs', 'fat'].map(key => {
    const known = day.filter(v => v[key] !== null);
    const filled = Number(known.reduce((sum, v) => sum + v[key], 0).toFixed(6));
    const kcal = Number(known.reduce((sum, v) => sum + v.kcal, 0).toFixed(6));
    const share = kcal > 0 ? Math.round(filled * KCAL_PER_GRAM[key] / kcal * 100) : null;
    return [key, {filled, filledCount: known.length, missing: day.length - known.length, kcal, share}];
  }));
}

export function macroText(label, m) {
  if (!m.missing) return {right: one(m.filled) + 'g' + (m.share === null ? '' : ' · 热量占比约 ' + m.share + '%'), note: '', partial: false};
  if (!m.filledCount) return {right: '未填写 · ' + m.missing + ' 条记录都没填', note: '', partial: false};
  return {right: '已填部分合计 ' + one(m.filled) + 'g · ' + m.missing + ' 条未填',
    note: m.share === null ? '' : label + '热量占比约 ' + m.share + '%，只按已填' + label + '的 ' + m.filledCount +
      ' 条记录（' + fmtKcal(m.kcal) + ' 千卡）计算，不是全天比例。', partial: true};
}

/** 饮食页碳水与脂肪单行文字（不画无目标进度条，同时保留部分未填的诚实标注）。 */
export function macroLine(rows, date) {
  const macros = macroSummary(rows, date);
  const {carbs: c, fat: f} = macros;
  if (!c.filledCount && !c.missing && !f.filledCount && !f.missing) {
    return {line: '碳水 0 g · 脂肪 0 g', notes: [], hasMissing: false};
  }
  if (!c.missing && !f.missing) {
    const part = (label, m) => `${label} ${one(m.filled)} g${m.share === null ? '' : `（约 ${m.share}%）`}`;
    return {line: `${part('碳水', c)} · ${part('脂肪', f)}`, notes: [], hasMissing: false};
  }
  const ct = macroText('碳水', c), ft = macroText('脂肪', f);
  return {
    line: `碳水：${ct.right} ｜ 脂肪：${ft.right}`,
    notes: [ct.note, ft.note].filter(Boolean),
    hasMissing: true,
  };
}

// ---- 任务22：少打字的份量调整 ----
export const AMOUNT_STEP = Object.freeze({'份': 0.5, '克': 10});
export function stepAmount(value, unit, direction) {
  const step = AMOUNT_STEP[unit];
  requireValue(step !== undefined, '未知份量单位');
  requireValue(direction === 1 || direction === -1, '只能增加或减少');
  const base = Number.isFinite(value) && value > 0 ? value : 0;
  const grid = base / step;
  const next = (direction > 0 ? Math.floor(grid + 1e-9) + 1 : Math.ceil(grid - 1e-9) - 1) * step;
  return next >= step ? Number(next.toFixed(6)) : base > 0 ? base : null;
}

export function scalePortion(old, amount, unit) {
  if (!(old?.amount > 0) || unit !== old.unit || !(Number.isFinite(amount) && amount > 0)) return null;
  const keep = amount === old.amount, factor = amount / old.amount;
  const scale = v => v == null ? null : keep ? v : Number((v * factor).toFixed(1));
  return {grams: unit === '克' ? amount : scale(old.grams), ...Object.fromEntries(nutrients.map(k => [k, scale(old[k])]))};
}

// ---- 任务51：饮食拍照直连识别——克数按比例联动、范围格式化与备注合成 ----
/**
 * 预览中修改某项食物克数时，按基准克重等比例联动重算热量与三大营养素；回到原克重时恢复原值消除舍入漂移。
 */
export function scaleVisionItem(anchor, nextGrams) {
  if (!(anchor?.grams > 0) || !(Number.isFinite(nextGrams) && nextGrams > 0)) return null;
  const keep = nextGrams === anchor.grams;
  const factor = nextGrams / anchor.grams;
  const scale = v => (v == null || !Number.isFinite(v) ? null : keep ? v : Number((v * factor).toFixed(1)));
  return {
    grams: nextGrams,
    kcal: scale(anchor.kcal),
    protein: scale(anchor.protein),
    carbs: scale(anchor.carbs),
    fat: scale(anchor.fat),
  };
}

export function formatGramsRange(item) {
  const lo = item?.gramsMin, hi = item?.gramsMax;
  if (!(Number.isFinite(lo) && lo > 0 && Number.isFinite(hi) && hi > 0)) return '';
  const minG = Math.round(Math.min(lo, hi));
  const maxG = Math.round(Math.max(lo, hi));
  return minG === maxG ? `约 ${minG} g` : `估计 ${minG}–${maxG} g`;
}

export function composeVisionMealNote(item) {
  const parts = [];
  const baseNote = String(item?.note ?? '').trim();
  const method = typeof item?.cookingMethod === 'string' ? item.cookingMethod.trim() : '';
  if (method && method !== '未知' && !baseNote.includes(`做法：${method}`)) {
    parts.push(`做法：${method}`);
  }
  const rangeStr = formatGramsRange(item);
  if (rangeStr && !baseNote.includes(rangeStr)) {
    parts.push(rangeStr);
  }
  if (baseNote) {
    parts.push(baseNote);
  }
  return parts.join(' · ');
}

export function createBlankVisionItem() {
  return {
    name: '',
    cookingMethod: '',
    grams: 100,
    gramsMin: null,
    gramsMax: null,
    kcal: null,
    protein: null,
    carbs: 0,
    fat: 0,
    confidence: 1,
    note: '',
    isManualAdd: true,
  };
}

export function amountText(row) {
  return row.amount == null ? '' : one(row.amount) + row.unit;
}

export function loggedText(records, title = null) {
  requireValue(Array.isArray(records) && records.length > 0, '没有可撤销的记录');
  const protein = one(records.reduce((sum, r) => sum + r.protein, 0));
  const what = records.length === 1 && !title ? [records[0].name, amountText(records[0])].filter(Boolean).join(' ')
    : (title ?? records[0].name + ' 等') + ' ' + records.length + ' 项';
  return '已记入' + records[0].mealType + '：' + what + ' · 蛋白 ' + protein + 'g';
}

/** 保存后的简短 Toast 文案（D-3）。 */
export function toastSavedText(records, title = null) {
  requireValue(Array.isArray(records) && records.length > 0, '没有记录');
  const [first] = records;
  const protein = one(records.reduce((sum, r) => sum + r.protein, 0));
  if (records.length === 1 && !title) {
    return `已记入${first.mealType}：${first.name} · 蛋白 ${protein} g`;
  }
  const groupName = title ?? `${first.name}等`;
  return `已记入${first.mealType}：${groupName}（${records.length} 项）`;
}

// 没有热量目标时，四个容量圈都只报告摄入值。
export function capacityTargets(kcal, protein) {
  if (!(Number.isFinite(kcal) && kcal > 0)) return { kcal: null, protein: null, carbs: null, fat: null };
  const fat = kcal * 0.25 / 9;
  const midpoint = protein ? (protein.min + protein.max) / 2 : null;
  return { kcal, protein: protein?.max ?? null, fat,
    carbs: midpoint === null ? null : Math.max(0, (kcal - midpoint * 4 - fat * 9) / 4) };
}
