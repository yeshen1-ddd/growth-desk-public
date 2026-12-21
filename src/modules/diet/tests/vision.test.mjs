/**
 * 任务51：饮食拍照直连 AI 识别——提示词、自动回退桥接、结构化解析与任务22校验、克数比例联动及入账兼容性测试（全部用假 fetch）
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryDB, createSettingsHelper } from '../../../core/db.js';
import { AI_API_KEY_SETTING, AI_MODEL_SETTING, createAIClient } from '../../../core/ai-client.js';
import * as dateUtils from '../../../core/date.js';
import {
  scaleVisionItem,
  formatGramsRange,
  composeVisionMealNote,
  foodFromMeal,
  recentFoods,
  makeTemplate,
  PHOTO_HARD_MAX,
  PHOTO_REVIEW_MAX,
} from '../logic.js';
import {
  VISION_JSON_SCHEMA,
  VISION_SYSTEM_INSTRUCTION,
  normalizeDishName,
  normalizeCookingMethod,
  buildVisionPrompt,
  parseVisionReply,
  validateVisionReply,
} from '../ai-prompts.js';
import {
  VISION_IMAGE_MAX_EDGE,
  VISION_IMAGE_JPEG_QUALITY,
  inferImageMimeType,
  prepareVisionPhoto,
  commitVisionMeals,
  openDietPhotoFlow,
} from '../vision.js';

const DAY = '2026-12-02';

function fakeFetchJson(body, status = 200) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return raw;
    },
  };
}

function wrapInteraction(text) {
  return {
    id: 'int_diet_mock',
    status: 'completed',
    steps: [{ type: 'model_output', content: [{ type: 'text', text }] }],
  };
}

function createVisionHarness(db, { online = true, fetchImpl } = {}) {
  const settings = createSettingsHelper(db);
  const fieldsByLabel = {};
  const sheets = [];
  const bridgeCalls = [];
  const toasts = [];
  let uidSeq = 0;

  const textOf = (n) =>
    n == null || n === false ? '' : typeof n !== 'object' ? String(n) : (n.ownText || '') + (n.children || []).map(textOf).join('');

  const el = (tag, attrs = {}, ...children) => {
    const n = {
      tag,
      attrs: { ...(attrs || {}) },
      className: attrs?.className || '',
      open: Boolean(attrs?.open),
      disabled: Boolean(attrs?.disabled),
      ownText: '',
      children: [],
      listeners: {},
      files: [],
      value: attrs?.value ?? '',
      append(...c) { n.children.push(...c.flat(Infinity).filter((x) => x != null && x !== false)); },
      appendChild(c) { if (c != null && c !== false) n.children.push(c); },
      replaceChildren(...c) { n.children = c.flat(Infinity).filter((x) => x != null && x !== false); },
      setAttribute(k, v) { n.attrs[k] = String(v); },
      removeAttribute(k) { delete n.attrs[k]; },
      addEventListener(type, fn) { (n.listeners[type] ??= []).push(fn); },
      fire(type) { for (const fn of n.listeners[type] ?? []) fn({ target: n }); },
      focus() { n.focused = true; },
      click() { n.onClick?.(); },
      querySelectorAll(sel) {
        return walk(n).filter((x) => x.tag === sel);
      },
      get textContent() { return textOf(n); },
      set textContent(v) { n.ownText = String(v); n.children = []; },
    };
    if (attrs?.onClick) n.onClick = attrs.onClick;
    const cls = () => n.className.split(/\s+/).filter(Boolean);
    n.classList = {
      add: (c) => { if (!cls().includes(c)) n.className = [...cls(), c].join(' '); },
      remove: (c) => { n.className = cls().filter((x) => x !== c).join(' '); },
      toggle: (c, on) => ((on ?? !cls().includes(c)) ? n.classList.add(c) : n.classList.remove(c)),
      contains: (c) => cls().includes(c),
    };
    n.append(...children);
    return n;
  };

  const walk = (n) => (typeof n !== 'object' || !n ? [] : [n, ...(n.children || []).flatMap(walk)]);

  const ui = {
    el,
    toast: (m) => toasts.push(m),
    badge: (t, tone) => el('span', { className: `gd-badge ${tone || ''}`.trim() }, t),
    card: ({ title, children }) => el('section', { className: 'gd-card' }, title ? el('h3', null, title) : null, children),
    loadingState: ({ text }) => el('div', { className: 'gd-loading' }, text),
    notice: ({ title, text, children }) => el('div', { className: 'gd-notice' }, title, text, children),
    button: ({ text, onClick, variant = 'primary', block = false, className = '', ariaLabel }) =>
      el(
        'button',
        {
          className: ['gd-btn', `gd-btn-${variant}`, block ? 'gd-btn-block' : '', className].filter(Boolean).join(' '),
          'aria-label': ariaLabel,
          onClick,
        },
        text
      ),
    field: ({ label, type = 'text', value = '' }) => {
      const input = el('input');
      if (type === 'switch') input.checked = Boolean(value);
      else input.value = value ?? '';
      const f = {
        el: el('div', { className: 'gd-field' }, el('label', null, label), input),
        input,
        error: '',
        getValue: () =>
          type === 'switch'
            ? input.checked
            : type === 'number'
              ? String(input.value).trim() === ''
                ? null
                : Number(input.value)
              : input.value,
        setValue: (v) => {
          if (type === 'switch') input.checked = Boolean(v);
          else input.value = v ?? '';
        },
        setError: (msg) => { f.error = msg || ''; },
      };
      (fieldsByLabel[label] ??= []).push(f);
      return f;
    },
    openSheet: ({ title, content, footer }) => {
      const s = {
        title,
        content,
        footer,
        closed: false,
        bodyEl: el('div', null, content),
        close() { s.closed = true; },
      };
      sheets.push(s);
      return s;
    },
  };

  const aiClient = createAIClient({ settings, online, fetchImpl });

  const ctx = {
    db,
    settings,
    ui,
    path: '/diet',
    date: {
      ...dateUtils,
      todayKey: () => DAY,
      nowISO: () => `${DAY}T12:00:00.000Z`,
    },
    ids: { uid: (p) => `${p}_${++uidSeq}` },
    ai: {
      ...aiClient,
      openSheet: (opts) => {
        bridgeCalls.push(opts);
        const confirm = el('button', null, opts.confirmText || '确认记入饮食');
        const s = { title: opts.title, bodyEl: el('div', null, confirm), confirm, close() {} };
        sheets.push(s);
        return s;
      },
    },
    navigate() {},
    toast: (m) => toasts.push(m),
  };

  const tap = async (root, labelOrAria) => {
    const target = walk(root).find(
      (x) =>
        x.tag === 'button' &&
        (textOf(x).trim() === labelOrAria || x.attrs?.['aria-label'] === labelOrAria)
    );
    assert.ok(target, `找不到按钮：${labelOrAria}`);
    assert.equal(target.disabled, false, `按钮处于禁用态：${labelOrAria}`);
    await target.onClick();
  };

  return {
    ctx,
    settings,
    sheets,
    bridgeCalls,
    toasts,
    fieldsByLabel,
    walk,
    textOf,
    tap,
    sheet: () => sheets.at(-1),
  };
}

test('视觉提示词与 Schema：覆盖逐项拆分、做法、克数范围、碗筷参照物、中式油汁、置信度及用户补充说明', () => {
  const prompt = buildVisionPrompt('麻辣烫中份加牛肉，没喝汤', 2);
  for (const term of [
    '2 张照片',
    '切勿把同一盘食物重复计入',
    'cookingMethod',
    'gramsMin',
    'gramsMax',
    '筷子',
    '碗',
    '酱汁',
    '降低 confidence',
    '麻辣烫中份加牛肉，没喝汤',
  ]) {
    assert.equal(prompt.includes(term), true, `提示词缺少关键约束：${term}`);
  }

  const itemProps = VISION_JSON_SCHEMA.properties.items.items.properties;
  for (const key of ['name', 'cookingMethod', 'grams', 'gramsMin', 'gramsMax', 'kcal', 'protein', 'carbs', 'fat', 'confidence', 'note']) {
    assert.ok(itemProps[key], `Schema 缺少字段：${key}`);
  }
});

test('结构化结果解析与校验：沿用任务22 阈值，兼容克数范围翻转，非法 JSON 给出中文原因', () => {
  const raw = JSON.stringify({
    items: [
      {
        name: '青椒炒牛肉',
        cookingMethod: '炒',
        grams: 160,
        gramsMin: 190,
        gramsMax: 130, // 故意颠倒上下限，验证自动纠正为 130–190
        kcal: 290,
        protein: 28,
        carbs: 6,
        fat: 17,
        confidence: 0.82,
        note: '参考筷子与圆盘估算，含炒菜油',
      },
    ],
  });

  const parsed = parseVisionReply(raw);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.data[0].cookingMethod, '炒');
  assert.equal(parsed.data[0].gramsMin, 130);
  assert.equal(parsed.data[0].gramsMax, 190);
  assert.equal(formatGramsRange(parsed.data[0]), '估计 130–190 g');
  assert.match(composeVisionMealNote(parsed.data[0]), /做法：炒 · 估计 130–190 g · 参考筷子与圆盘估算/);

  // 沿用任务22 硬上限拦截（如热量超 10000 千卡或宏量克重之和超总克重）
  const overHard = validateVisionReply({
    items: [
      {
        name: '异常食物',
        cookingMethod: '炸',
        grams: 200,
        gramsMin: 180,
        gramsMax: 220,
        kcal: PHOTO_HARD_MAX.kcal + 1,
        protein: 20,
        carbs: 20,
        fat: 20,
        confidence: 0.5,
        note: '',
      },
    ],
  });
  assert.equal(overHard.ok, false);
  assert.match(overHard.errors[0], /超过单项上限/);

  // 沿用任务22 复核线警告（如蛋白质超过 150g 不截断但给 warn）
  const overReview = validateVisionReply({
    items: [
      {
        name: '大份卤牛肉',
        cookingMethod: '卤',
        grams: 700,
        gramsMin: 600,
        gramsMax: 800,
        protein: PHOTO_REVIEW_MAX.protein + 10,
        carbs: 10,
        fat: 20,
        kcal: (PHOTO_REVIEW_MAX.protein + 10) * 4 + 40 + 180,
        confidence: 0.7,
        note: '',
      },
    ],
  });
  assert.equal(overReview.ok, true);
  assert.equal(overReview.warnings.length, 1);
  assert.match(overReview.warnings[0], /偏高.*复核线/);

  // 非法 JSON 返回清晰中文原因
  const missing = { ...JSON.parse(raw).items[0] };
  delete missing.cookingMethod;
  assert.match(validateVisionReply({ items: [missing] }, { strict: true }).errors.join(''), /缺少烹饪做法/);
  assert.equal(validateVisionReply([missing]).ok, true, '旧桥接数组仍可使用');
  const broken = parseVisionReply('抱歉，这张图太模糊了');
  assert.equal(broken.ok, false);
  assert.match(broken.errors[0], /不是合法 JSON/);
});

test('份量按比例联动计算：调增调减克数等比缩放四项营养，回到原克重无精度漂移', () => {
  const anchor = { grams: 200, kcal: 333, protein: 27.5, carbs: 14.2, fat: 18.6 };
  assert.deepEqual(scaleVisionItem(anchor, 100), {
    grams: 100,
    kcal: 166.5,
    protein: 13.8,
    carbs: 7.1,
    fat: 9.3,
  });
  assert.deepEqual(scaleVisionItem(anchor, 300), {
    grams: 300,
    kcal: 499.5,
    protein: 41.3,
    carbs: 21.3,
    fat: 27.9,
  });
  assert.deepEqual(scaleVisionItem(anchor, 200), anchor, '回到初始克数应精确恢复原值');
  assert.equal(scaleVisionItem(anchor, 0), null);
  assert.equal(scaleVisionItem(anchor, -50), null);
  assert.equal(scaleVisionItem({ ...anchor, grams: 0 }, 100), null);
});

test('退回桥接：未填密钥或处于离线状态时自动打开复制粘贴桥接，绝不触发网络请求', async () => {
  let fetchCount = 0;
  const unexpectedFetch = async () => {
    fetchCount += 1;
    throw new Error('不应发起网络请求');
  };

  // 1) 未配置 API 密钥 -> 自动退回桥接
  const dbNoKey = createMemoryDB();
  const h1 = createVisionHarness(dbNoKey, { online: true, fetchImpl: unexpectedFetch });
  await openDietPhotoFlow(h1.ctx, DAY, '午餐');
  assert.equal(h1.bridgeCalls.length, 1);
  assert.equal(fetchCount, 0);

  // 2) 已配置 API 密钥但设备离线 -> 自动退回桥接，并说明离线原因
  const dbOffline = createMemoryDB();
  const h2 = createVisionHarness(dbOffline, { online: false, fetchImpl: unexpectedFetch });
  await h2.settings.set(AI_API_KEY_SETTING, 'AIzaOfflineTestKey1122');
  await openDietPhotoFlow(h2.ctx, DAY, '晚餐');
  assert.equal(h2.bridgeCalls.length, 1);
  assert.match(h2.bridgeCalls[0].description, /离线状态.*复制粘贴桥接/);
  assert.equal(fetchCount, 0);
});

test('完整直连识别链路：多图 + 补充说明 → 坏 JSON 重试 → 预览改名/改克数联动/删一项/补一项 → 入账并兼容存为食物与常吃食物', async () => {
  const db = createMemoryDB();
  let callIndex = 0;
  let capturedBody = null;

  const mockVisionPayload = {
    items: [
      {
        name: '麻辣烫牛肉与蔬菜',
        cookingMethod: '汤煮（未喝汤）',
        grams: 300,
        gramsMin: 260,
        gramsMax: 340,
        kcal: 380,
        protein: 32,
        carbs: 24,
        fat: 16,
        confidence: 0.84,
        note: '结合补充说明扣除了骨汤油脂，参考外卖碗直径约 16cm',
      },
      {
        name: '红薯粉条',
        cookingMethod: '水煮',
        grams: 120,
        gramsMin: 100,
        gramsMax: 150,
        kcal: 150,
        protein: 0.8,
        carbs: 35,
        fat: 0.5,
        confidence: 0.58,
        note: '压在菜下部分被遮挡，估算区间较宽',
      },
    ],
  };

  const h = createVisionHarness(db, {
    online: true,
    fetchImpl: async (_url, init) => {
      callIndex += 1;
      capturedBody = JSON.parse(init.body);
      if (callIndex === 1) {
        // 第 1 次模拟模型返回损坏的非 JSON 文本，验证中文报错与点击「重新识别」恢复
        return fakeFetchJson(wrapInteraction('```json\n{"items": [损坏的JSON'));
      }
      return fakeFetchJson(wrapInteraction(JSON.stringify(mockVisionPayload)));
    },
  });

  await h.settings.set(AI_API_KEY_SETTING, 'AIzaDirectVisionKey3344');
  await h.settings.set(AI_MODEL_SETTING, 'gemini-3.8-flash');

  const handle = await openDietPhotoFlow(h.ctx, DAY, '晚餐');
  assert.equal(h.bridgeCalls.length, 0, '在线且有密钥时应打开直连识别面板');
  assert.equal(h.sheet().title, '拍照估算');

  // 添加俯拍 + 侧拍 2 张照片，并填写补充说明
  await handle.addFiles([
    { name: '俯拍.jpg', data: '/9j/4AAQSkZJRgABAQ==', mimeType: 'image/jpeg' },
    { name: '侧拍.png', data: 'iVBORw0KGgoAAAANSUhEUg==', mimeType: 'image/png' },
  ]);
  assert.equal(handle.getPhotos().length, 2);

  h.fieldsByLabel['补充说明（选填）'][0].setValue('麻辣烫中份加牛肉，没喝汤');

  // 第一次点「开始 AI 识别」：收到坏 JSON，展示中文报错并允许重试
  await h.tap(h.sheet().content, '开始 AI 识别');
  assert.equal(callIndex, 1);
  assert.equal(capturedBody.input.filter((p) => p.type === 'image').length, 2, '多张照片均以内联 base64 发送');
  assert.match(capturedBody.input[0].text, /麻辣烫中份加牛肉，没喝汤/);
  assert.match(h.textOf(h.sheet().content), /JSON 语法不合法.*重试/);

  // 点击错误框里的「重新识别」：第二次返回结构化结果并进入预览
  await h.tap(h.sheet().content, '重新识别');
  assert.equal(callIndex, 2);
  assert.match(h.textOf(h.sheet().content), /估计 260–340 g/);
  assert.match(h.textOf(h.sheet().content), /可信度 58% · 偏低/);

  // 1) 预览中改第 1 项名字，并把克数从 300g 改为 150g（营养自动缩放到 0.5 倍）
  const name1 = h.fieldsByLabel['食物名称'][0];
  const grams1 = h.fieldsByLabel['实际克数'][0];
  name1.setValue('麻辣烫加牛肉（去汤）');
  name1.input.fire('input');
  grams1.setValue(150);
  grams1.input.fire('input');

  assert.equal(h.fieldsByLabel['热量（千卡）'][0].getValue(), 190);
  assert.equal(h.fieldsByLabel['蛋白质（克）'][0].getValue(), 16);
  assert.equal(h.fieldsByLabel['碳水（克）'][0].getValue(), 12);
  assert.equal(h.fieldsByLabel['脂肪（克）'][0].getValue(), 8);

  // 2) 删除第 2 项（红薯粉条）
  await h.tap(h.sheet().content, '删除第 2 项');

  // 3) 点「＋ 补一项遗漏食物」补充一颗卤蛋（填完前确认按钮保持锁定）
  await h.tap(h.sheet().content, '＋ 补一项遗漏食物');
  const confirmBtn = h.walk(h.sheet().content).find(
    (x) => x.tag === 'button' && h.textOf(x).trim() === '记下'
  );
  assert.equal(confirmBtn.disabled, true, '新补录项未填名称与营养前不能确认');

  const addedName = h.fieldsByLabel['食物名称'].at(-1);
  const addedGrams = h.fieldsByLabel['实际克数'].at(-1);
  const addedKcal = h.fieldsByLabel['热量（千卡）'].at(-1);
  const addedProtein = h.fieldsByLabel['蛋白质（克）'].at(-1);
  addedName.setValue('卤鸡蛋');
  addedGrams.setValue(55);
  addedKcal.setValue(78);
  addedProtein.setValue(6.8);
  addedProtein.input.fire('input');

  assert.equal(confirmBtn.disabled, false, '补录项填写完整后立即解锁确认按钮');
  await h.tap(h.sheet().content, '记下');

  // 核对入账后的 meals 表结构及与「存为食物」「常吃食物」「常用组合」的完全兼容性
  const meals = await db.getAll('meals');
  assert.equal(meals.length, 2);
  const beef = meals.find((m) => m.name === '麻辣烫加牛肉（去汤）');
  const egg = meals.find((m) => m.name === '卤鸡蛋');

  assert.ok(beef && egg);
  assert.deepEqual([beef.mealType, beef.amount, beef.unit, beef.grams, beef.protein, beef.kcal, beef.source], [
    '晚餐',
    150,
    '克',
    150,
    16,
    190,
    'AI 估算',
  ]);
  assert.match(beef.note, /做法：汤煮（未喝汤） · 估计 260–340 g/);

  // 兼容「存为食物」（foodFromMeal）
  const savedFood = foodFromMeal(beef, { id: 'f_beef', createdAt: beef.createdAt });
  assert.equal(savedFood.basis, '份');
  assert.equal(savedFood.servingGrams, 150);
  assert.equal(savedFood.protein, 16);
  assert.equal(savedFood.kcal, 190);

  // 兼容「常吃食物」（recentFoods）与「常用组合」（makeTemplate）
  const recent = recentFoods(meals, DAY);
  assert.equal(recent.length, 2);
  const tpl = makeTemplate('麻辣烫晚餐', meals, { id: 'tpl_vision', createdAt: beef.createdAt });
  assert.equal(tpl.items.length, 2);
});


test('拍照面板打开后断网：保留补充说明、自动切换桥接，不发送照片', async () => {
  let online = true;
  let requests = 0;
  const h = createVisionHarness(createMemoryDB(), {
    online: () => online,
    fetchImpl: async () => { requests++; throw Error('不应发送请求'); },
  });
  await h.settings.set(AI_API_KEY_SETTING, 'fixture');
  const sheet = await openDietPhotoFlow(h.ctx, DAY, '午餐');
  await sheet.addFiles([{ data: 'AAAA', mimeType: 'image/jpeg' }]);
  h.fieldsByLabel['补充说明（选填）'][0].setValue('没喝汤');
  online = false;
  await sheet.runRecognition();
  assert.equal(requests, 0);
  assert.match(h.bridgeCalls[0].description, /离线/);
  assert.match(h.bridgeCalls[0].prompt, /没喝汤/);
});

test('任务55：中式家常菜提示词、Schema 受控解码关键字、中文菜名/做法规范化与前端 1536px 压缩', async () => {
  // 1) 系统指令与视觉提示词覆盖盖浇饭拆分、混合菜比例、汤水去骨去汤、油芡油炸修正、手机/餐盘参照物与不确定防编造
  const prompt = buildVisionPrompt('盖浇饭少饭，紫菜蛋花汤喝了一半', 2);
  for (const term of [
    '盖浇饭',
    '独立条目',
    '主辅料目测比例',
    '勾芡',
    '裹粉油炸',
    '先炸后烧',
    '食堂分格餐盘',
    '手机',
    '不确定……',
    '严禁凭空编造',
  ]) {
    assert.equal(prompt.includes(term), true, `中式提示词缺少要点：${term}`);
  }
  assert.match(VISION_SYSTEM_INSTRUCTION, /严禁编造/);
  assert.match(VISION_SYSTEM_INSTRUCTION, /protein×4 \+ carbs×4 \+ fat×9/);

  // 2) Schema 只用受 Gemini 受控解码支持的关键字（additionalProperties/minItems/minimum/maximum，不含 minLength/maxLength）
  assert.equal(VISION_JSON_SCHEMA.additionalProperties, false);
  assert.equal(VISION_JSON_SCHEMA.properties.items.minItems, 1);
  assert.equal(VISION_JSON_SCHEMA.properties.items.items.additionalProperties, false);
  const props = VISION_JSON_SCHEMA.properties.items.items.properties;
  assert.equal(props.confidence.minimum, 0);
  assert.equal(props.confidence.maximum, 1);
  assert.equal(props.grams.minimum, 0);
  assert.equal('minLength' in props.name, false);

  // 3) 中文菜名与做法规范化：去序号、去末尾英文与重复克重、去店招冗余词，保留（去汤）/（去皮）等有效说明
  assert.equal(normalizeDishName('1. 招牌番茄炒鸡蛋 (Scrambled Eggs with Tomato)（约180g）'), '番茄炒鸡蛋');
  assert.equal(normalizeDishName('① 「白米饭」(Steamed Rice)'), '白米饭');
  assert.equal(normalizeDishName('麻辣烫加牛肉（去汤）'), '麻辣烫加牛肉（去汤）');
  assert.equal(normalizeDishName('清蒸鲈鱼（去骨）'), '清蒸鲈鱼（去骨）');
  assert.equal(normalizeCookingMethod('stir-fry'), '炒');
  assert.equal(normalizeCookingMethod('deep-fried'), '油炸');
  assert.equal(normalizeCookingMethod('看不清'), '未知');
  assert.equal(normalizeCookingMethod('不确定'), '未知');
  assert.equal(normalizeCookingMethod('汤煮（未喝汤）'), '汤煮（未喝汤）');

  const checked = validateVisionReply(
    {
      items: [
        {
          name: '2. 秘制红烧茄子 (Braised Eggplant)（200克）',
          cookingMethod: '看不清',
          grams: 200,
          gramsMin: 160,
          gramsMax: 240,
          kcal: 260,
          protein: 3,
          carbs: 18,
          fat: 19,
          confidence: 0.52,
          note: '不确定茄子是否过油，按常见吸油量估算',
        },
      ],
    },
    { strict: true }
  );
  assert.equal(checked.ok, true);
  assert.equal(checked.data[0].name, '红烧茄子');
  assert.equal(checked.data[0].cookingMethod, '未知');

  // 4) 用户在预览手动改名（如带克数规格的便利店食品）在 commitVisionMeals 入账时原样保留
  const db = createMemoryDB();
  const h = createVisionHarness(db, {
    online: true,
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      assert.equal(body.system_instruction, VISION_SYSTEM_INSTRUCTION);
      assert.deepEqual(body.generation_config, { thinking_level: 'medium' });
      assert.equal(body.input[1].resolution, 'high');
      return fakeFetchJson(wrapInteraction(JSON.stringify({ items: checked.data })));
    },
  });
  await h.settings.set(AI_API_KEY_SETTING, 'AIzaTask55Key');
  const handle = await openDietPhotoFlow(h.ctx, DAY, '午餐');
  await handle.addFiles([{ name: '餐盘.jpg', data: '/9j/4AAQSkZJRgABAQ==', mimeType: 'image/jpeg' }]);
  await h.tap(h.sheet().content, '开始 AI 识别');

  await commitVisionMeals(
    h.ctx,
    [
      {
        name: '711香草鸡胸肉（100g）',
        cookingMethod: '蒸煮',
        grams: 100,
        kcal: 112,
        protein: 23.5,
        carbs: 1.8,
        fat: 1.2,
        confidence: 0.95,
        note: '包装袋实标',
      },
    ],
    { date: DAY, mealType: '午餐', acknowledged: null }
  );
  const savedMeals = await db.getAll('meals');
  assert.equal(savedMeals[0].name, '711香草鸡胸肉（100g）');

  // 5) 前端图片压缩默认长边 1536px、JPEG 质量 0.80（用假 document/Image 验证 4032×3024 等比缩放到 1536×1152）
  assert.equal(VISION_IMAGE_MAX_EDGE, 1536);
  assert.equal(VISION_IMAGE_JPEG_QUALITY, 0.8);

  const prevDoc = globalThis.document;
  const prevImg = globalThis.Image;
  let drawnSize = null;
  let encodedArgs = null;
  globalThis.Image = class FakeImage {
    set src(_v) {
      this.naturalWidth = 4032;
      this.naturalHeight = 3024;
      queueMicrotask(() => this.onload?.());
    }
  };
  globalThis.document = {
    getElementById: () => true,
    createElement(tag) {
      assert.equal(tag, 'canvas');
      const canvas = {
        width: 0,
        height: 0,
        getContext() {
          return {
            fillStyle: '',
            fillRect() {},
            drawImage(_img, _x, _y, w, h) {
              drawnSize = { w, h };
            },
          };
        },
        toDataURL(mime, q) {
          encodedArgs = { mime, q, w: canvas.width, h: canvas.height };
          return 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';
        },
      };
      return canvas;
    },
  };
  try {
    const fakeBlob = {
      name: 'IMG_001.HEIC',
      type: 'image/heic',
      async arrayBuffer() {
        return new Uint8Array([1, 2, 3, 4]).buffer;
      },
    };
    const prepared = await prepareVisionPhoto(fakeBlob);
    assert.deepEqual(drawnSize, { w: 1536, h: 1152 });
    assert.deepEqual(encodedArgs, { mime: 'image/jpeg', q: 0.8, w: 1536, h: 1152 });
    assert.equal(prepared.mimeType, 'image/jpeg');
  } finally {
    globalThis.document = prevDoc;
    globalThis.Image = prevImg;
  }
});

test('任务76：iOS 空 MIME 扩展名推断、HEIC 解码失败中文提示与各通道安全回退、画布内存释放', async () => {
  // 1) 从 iOS「文件」App 选入文件时 file.type 可能为空或 application/octet-stream，按扩展名推断
  assert.equal(inferImageMimeType('IMG_2048.HEIC', ''), 'image/heic');
  assert.equal(inferImageMimeType('burst.heif', 'application/octet-stream'), 'image/heif');
  assert.equal(inferImageMimeType('meal.JPG', ''), 'image/jpeg');
  assert.equal(inferImageMimeType('plate.png', ''), 'image/png');
  assert.equal(inferImageMimeType('dish.webp', ''), 'image/webp');
  assert.equal(inferImageMimeType('notes.txt', ''), '');

  const prevDoc = globalThis.document;
  const prevImg = globalThis.Image;
  const prevReader = globalThis.FileReader;
  let lastCanvas = null;
  let shouldFailDecode = false;

  globalThis.FileReader = class FakeFileReader {
    readAsDataURL(blob) {
      // 模拟 iOS Safari 对空 file.type 生成 data:application/octet-stream;base64,...
      const mime = blob.type || 'application/octet-stream';
      this.result = `data:${mime};base64,QUFBQQ==`;
      queueMicrotask(() => this.onload?.());
    }
  };
  globalThis.Image = class FakeImage {
    set src(v) {
      this.receivedSrc = v;
      this.naturalWidth = 3024;
      this.naturalHeight = 4032;
      queueMicrotask(() => (shouldFailDecode ? this.onerror?.() : this.onload?.()));
    }
  };
  globalThis.document = {
    getElementById: () => true,
    createElement(tag) {
      assert.equal(tag, 'canvas');
      lastCanvas = {
        width: 0,
        height: 0,
        getContext: () => ({ fillStyle: '', fillRect() {}, drawImage() {} }),
        toDataURL: () => 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==',
      };
      return lastCanvas;
    },
  };

  try {
    // 2) 空 type 的 .HEIC 能修正为 image/heic，解码压缩成功后释放画布显存（width/height 归零）
    const emptyMimeHeic = { name: 'IMG_0099.HEIC', type: '' };
    const okPhoto = await prepareVisionPhoto(emptyMimeHeic);
    assert.equal(okPhoto.decoded, true);
    assert.equal(okPhoto.mimeType, 'image/jpeg');
    assert.equal(lastCanvas.width, 0);
    assert.equal(lastCanvas.height, 0);

    // 3) 当浏览器无法在本地解码特殊 HEIC 时：标记 decoded: false 并保留推断出的 image/heic
    shouldFailDecode = true;
    const rawFallback = await prepareVisionPhoto(emptyMimeHeic);
    assert.equal(rawFallback.decoded, false);
    assert.equal(rawFallback.mimeType, 'image/heic');

    // 4) Gemini 直连模式：保留原图回退并弹出中文提示
    const hGemini = createVisionHarness(createMemoryDB(), { online: true });
    await hGemini.settings.set(AI_API_KEY_SETTING, 'AIzaHeicFallbackTest');
    const geminiSheet = await openDietPhotoFlow(hGemini.ctx, DAY, '午餐');
    await geminiSheet.addFiles([emptyMimeHeic]);
    assert.equal(geminiSheet.getPhotos().length, 1);
    assert.equal(geminiSheet.getPhotos()[0].mimeType, 'image/heic');
    assert.ok(hGemini.toasts.some((m) => m.includes('未能在本地解码压缩') && m.includes('照片图库')));

    // 5) 服务器中转模式（relay 不支持 image/heic）：选图阶段即拦截并给出中文提示，不塞入必败队列
    const hRelay = createVisionHarness(createMemoryDB(), { online: true });
    await hRelay.settings.set('cloud.access', 'relay-token');
    await hRelay.settings.set('cloud.relay', true);
    const relaySheet = await openDietPhotoFlow(hRelay.ctx, DAY, '晚餐');
    await relaySheet.addFiles([emptyMimeHeic]);
    assert.equal(relaySheet.getPhotos().length, 0);
    assert.ok(hRelay.toasts.some((m) => m.includes('无法在本地解码这张 HEIC 照片') && m.includes('复制粘贴桥接')));

    // 6) 离线/无密钥桥接模式：本地无法解码时不带入坏缩略图并即时给出中文提示
    const hBridge = createVisionHarness(createMemoryDB(), { online: false });
    await openDietPhotoFlow(hBridge.ctx, DAY, '早餐', { initialPhotos: [emptyMimeHeic] });
    assert.equal(hBridge.bridgeCalls.length, 1);
    assert.ok(hBridge.toasts.some((m) => m.includes('未能在本地解码生成缩略图')));
  } finally {
    globalThis.document = prevDoc;
    globalThis.Image = prevImg;
    globalThis.FileReader = prevReader;
  }
});

test('选好照片不自动识别：先写补充说明再点「开始 AI 识别」；识别完还能补说明、用同样的照片重新识别', async () => {
  const db = createMemoryDB();
  const bodies = [];
  const payload = {
    mealName: '鸡腿饭',
    items: [{ name: '卤鸡腿饭', cookingMethod: '卤', grams: 380, gramsMin: 340, gramsMax: 420, kcal: 720, protein: 36, carbs: 88, fat: 22, confidence: 0.8, note: '按餐盒估算' }],
  };
  const h = createVisionHarness(db, {
    online: true,
    fetchImpl: async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      return fakeFetchJson(wrapInteraction(JSON.stringify(payload)));
    },
  });
  await h.settings.set(AI_API_KEY_SETTING, 'AIzaDirectVisionKey3344');
  await h.settings.set(AI_MODEL_SETTING, 'gemini-3.8-flash');

  // 首页「拍照记一餐」已经选好照片：面板打开后只放照片，不发请求
  const handle = await openDietPhotoFlow(h.ctx, DAY, '午餐', {
    initialPhotos: [{ name: '饭.jpg', data: '/9j/4AAQSkZJRgABAQ==', mimeType: 'image/jpeg' }],
  });
  for (let i = 0; i < 20 && handle.getPhotos().length === 0; i++) await new Promise((r) => setTimeout(r, 0));
  assert.equal(handle.getPhotos().length, 1);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(bodies.length, 0, '选好照片后不应自动识别');

  const noteField = h.fieldsByLabel['补充说明（选填）'][0];
  noteField.setValue('米饭只吃了一半');
  await h.tap(h.sheet().content, '开始 AI 识别');
  assert.equal(bodies.length, 1);
  assert.match(bodies[0].input[0].text, /米饭只吃了一半/);
  assert.match(h.textOf(h.sheet().content), /卤鸡腿饭/);

  // 识别完补一句说明：回到照片和说明这一步，照片还在，不会立刻发请求
  await h.tap(h.sheet().content, '补充说明，重新识别');
  assert.equal(bodies.length, 1);
  assert.equal(handle.getPhotos().length, 1);
  assert.equal(noteField.input.focused, true);
  noteField.setValue('米饭只吃了一半，鸡腿去皮');
  await h.tap(h.sheet().content, '开始 AI 识别');
  assert.equal(bodies.length, 2);
  assert.match(bodies[1].input[0].text, /鸡腿去皮/);
  assert.equal(bodies[1].input.filter((p) => p.type === 'image').length, 1, '用的还是同一张照片');
});
