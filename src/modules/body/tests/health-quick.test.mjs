import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createMemoryDB, createSettingsHelper } from '../../../core/db.js';
import * as dateUtils from '../../../core/date.js';
import { savePlanPack } from '../../../core/plan-storage.js';
import { QUICK_ACTIONS } from '../../../core/quick-actions.js';
import { parseGymState, summarizeGym } from '../../../core/gym.js';
import { parseHashLocation, matchRoute } from '../../../router.js';
import { parseHealthText, planHealthImport, applyHealthPlan, loadHealthExisting, HEALTH_SOURCE } from '../health-logic.js';
import {
  HEALTH_QUICK_PATH,
  isQuickSleepSteps,
  keepSleepSteps,
  buildQuickPreview,
  compareWithPlan,
  missingSleepStepsText,
  sleepStepsHintCard,
} from '../health-quick-logic.js';
import { QUICK_BUTTON_TEXT, renderHealthQuickPage, healthImportRoute } from '../health-quick.js';
import { openHealthImportSheet } from '../health-ui.js';

// 全部是编出来的样本：3月6日早上导入，昨晚睡眠跨零点分四段，昨天步数分三行
const TODAY = '2032-03-06';
const NIGHT = [
  'sleep|2032-03-05 23:40|2032-03-06 01:10|Core|',
  'sleep|2032-03-06 01:10|2032-03-06 02:00|Deep|',
  'sleep|2032-03-06 02:00|2032-03-06 02:15|Awake|',
  'sleep|2032-03-06 02:15|2032-03-06 07:05|REM|',
];
const STEPS = [
  'steps|2032-03-05 08:00|2032-03-05 12:00|3000|count',
  'steps|2032-03-05 12:00|2032-03-05 18:00|5000|count',
  'steps|2032-03-05 18:00|2032-03-05 23:00|312|count',
  'steps|2032-03-06 00:00|2032-03-06 07:00|240|count',
];
const OTHERS = [
  'weight|2032-03-06 07:10|2032-03-06 07:10|70|kg',
  'bodyFat|2032-03-06 07:10|2032-03-06 07:10|18|%',
];
const CLIPBOARD = [...NIGHT, ...STEPS, ...OTHERS].join('\n');
const SAMPLE_PLAN = JSON.parse(
  fs.readFileSync(new URL('../../../../tests/fixtures/sample-plan.json', import.meta.url), 'utf8')
);

/** 走一遍与界面相同的链路：解析 → 过滤 → 读库 → 生成计划 → 预览 */
async function previewOf(db, text, today = TODAY) {
  const parsed = keepSleepSteps(parseHealthText(text, { today }));
  const plan = planHealthImport(parsed, await loadHealthExisting(db, parsed));
  return { parsed, plan, model: buildQuickPreview(parsed, plan, today) };
}

/* ---------- 过滤 ---------- */

test('快捷导入只保留睡眠和步数，其他认得的类型只计数，看不懂的行不算进「其他数据」', async () => {
  const db = createMemoryDB();
  const { parsed, plan } = await previewOf(db, `${CLIPBOARD}\n看不懂的一行`);
  assert.deepEqual([...new Set(parsed.samples.map((s) => s.type))].sort(), ['sleep', 'steps']);
  assert.equal(parsed.ignoredOther, 2);
  assert.equal(plan.bad.length, 1);
  assert.equal(plan.ignored.weight, 0);
  await applyHealthPlan(db, plan);
  const metrics = await db.getAll('bodyMetrics');
  assert.ok(metrics.length > 0);
  assert.ok(metrics.every((row) => row.bodyFat === undefined && row.weight === undefined), '其他类型不写库');
});

test('快捷导入：手表、手机分开导出的每小时步数，按小时取较大的一边再相加后写进昨天', async () => {
  const db = createMemoryDB();
  const text = [
    ...NIGHT,
    'stepsWatch|2032-03-05 09:00|2032-03-05 09:59|1000|count',
    'stepsPhone|2032-03-05 09:05|2032-03-05 09:50|900|count',
    'stepsPhone|2032-03-05 15:00|2032-03-05 15:59|800|count',
  ].join('\n');
  const { parsed, model, plan } = await previewOf(db, text);
  assert.equal(parsed.samples.filter((s) => s.type === 'steps').length, 3);
  assert.equal(model.headline, '昨晚 23:40–07:05，步数 1,800');
  await applyHealthPlan(db, plan);
  const rows = (await db.getAll('bodyMetrics')).filter((r) => r.date === '2032-03-05');
  assert.deepEqual(rows.map((r) => r.steps), [1800]);
});

/* ---------- 一句话预览 ---------- */

test('一句话预览：跨零点的多段睡眠合成一晚，多行步数按天相加', async () => {
  const { model, plan } = await previewOf(createMemoryDB(), CLIPBOARD);
  assert.equal(model.headline, '昨晚 23:40–07:05，步数 8,312');
  assert.deepEqual(model.notes, [
    '睡着 7 小时 10 分',
    '步数是昨天（3月5日）的',
    '同时写入：今天步数 240',
    '已忽略 2 条其他数据',
  ]);
  assert.equal(model.sleepDate, TODAY);
  assert.equal(model.stepsDate, '2032-03-05');
  assert.equal(model.writable, plan.writable);
  assert.equal(model.writable, 3);
});

test('一句话预览：缺睡眠、缺步数、不是昨晚的数据都说清楚', async () => {
  const db = createMemoryDB();
  const onlySteps = (await previewOf(db, STEPS.slice(0, 3).join('\n'))).model;
  assert.equal(onlySteps.headline, '没有睡眠，步数 8,312');
  assert.match(onlySteps.notes[0], /没读到睡眠/);
  assert.equal((await previewOf(db, NIGHT.join('\n'))).model.headline, '昨晚 23:40–07:05，没有步数');
  const stale = (await previewOf(db, CLIPBOARD, '2032-03-08')).model;
  assert.equal(stale.headline, '3月5日晚 23:40–07:05，3月6日步数 240');
  assert.ok(stale.notes.includes('同时写入：3月5日步数 8,312'));
  assert.equal((await previewOf(db, OTHERS.join('\n'))).model.empty, true);
});

/* ---------- 重复导入 ---------- */

test('重复导入同一份数据不产生重复记录', async () => {
  const db = createMemoryDB();
  const first = await previewOf(db, CLIPBOARD);
  assert.deepEqual(await applyHealthPlan(db, first.plan), { added: 3, updated: 0, skipped: 0 });
  const second = await previewOf(db, CLIPBOARD);
  assert.equal(second.model.writable, 0);
  assert.deepEqual(second.model.kept, []);
  // 拿过期的第一份计划再写一次，事务里复核后全部跳过
  assert.deepEqual(await applyHealthPlan(db, first.plan), { added: 0, updated: 0, skipped: 3 });
  assert.equal(await db.count('sleepLogs'), 1);
  assert.equal(await db.count('bodyMetrics'), 2);
});

/* ---------- 与计划对照 ---------- */

test('与生效计划对照：上床时间与步数下限分别给结论，没有计划时不出行', async () => {
  const db = createMemoryDB();
  await applyHealthPlan(db, (await previewOf(db, CLIPBOARD)).plan);
  const args = {
    records: [],
    sleepLogs: await db.getAll('sleepLogs'),
    bodyMetrics: await db.getAll('bodyMetrics'),
    sleepDate: TODAY,
    stepsDate: '2032-03-05',
    today: TODAY,
  };
  assert.deepEqual(compareWithPlan(args), []);
  await savePlanPack(db, SAMPLE_PLAN, 'paste', TODAY);
  const records = await db.getAll('planPacks');
  const rows = compareWithPlan({ ...args, records });
  assert.deepEqual(
    rows.map((r) => [r.label, r.actual, r.target, r.status, r.verdict]),
    [
      ['昨晚入睡', '23:40', '目标 23:05 上床', 'missed', '晚 35 分钟'],
      ['昨天步数', '8,312', '目标至少 4,321', 'achieved', '达成'],
    ]
  );
  const today = compareWithPlan({ ...args, records, sleepDate: null, stepsDate: TODAY });
  assert.deepEqual([today[0].status, today[0].verdict], ['running', '今天还没走完']);
});

/* ---------- 深链路由 ---------- */

test('深链 #/body/health-import?quick=sleep-steps 进精简页，不带参数仍走完整导入', async () => {
  const loc = parseHashLocation(`#${HEALTH_QUICK_PATH}`);
  assert.equal(loc.path, '/body/health-import');
  assert.equal(isQuickSleepSteps(loc.query), true);
  assert.equal(isQuickSleepSteps(parseHashLocation('#/body/health-import').query), false);
  assert.equal(isQuickSleepSteps({ quick: 'other' }), false);

  const { default: bodyModule } = await import('../index.js');
  const { route } = matchRoute(bodyModule.routes, loc.path);
  const { ctx, root } = makeCtx();
  await route.render(root, { ...ctx, query: loc.query });
  assert.ok(buttonWithText(root, QUICK_BUTTON_TEXT), '精简页只要一个大按钮');

  let fellBack = 0;
  const wrapped = healthImportRoute(() => {
    fellBack += 1;
  });
  wrapped(makeCtx().root, { ...ctx, query: {} });
  assert.equal(fellBack, 1);
});

/* ---------- 界面流程 ---------- */

test('界面流程：读剪贴板 → 一句话 → 确认导入 → 对照目标 → 回今日；预览阶段不写库', async () => {
  const { ctx, root, navs, db } = makeCtx();
  await savePlanPack(db, SAMPLE_PLAN, 'paste', TODAY);
  const page = renderHealthQuickPage(root, ctx, { readClipboard: async () => CLIPBOARD });

  await buttonWithText(root, QUICK_BUTTON_TEXT).click();
  assert.match(root.textContent, /昨晚 23:40–07:05，步数 8,312/);
  assert.match(root.textContent, /已忽略 2 条其他数据/);
  assert.equal(await db.count('sleepLogs'), 0, '确认前不写库');
  assert.ok(byClass(root, 'body-quick-entry').classList.contains('hidden'));

  await buttonWithText(root, '确认导入').click();
  const [sleep] = await db.getAll('sleepLogs');
  assert.deepEqual(
    [sleep.date, sleep.sleepTime, sleep.wakeTime, sleep.durationMinutes, sleep.source],
    [TODAY, '23:40', '07:05', 430, HEALTH_SOURCE]
  );
  assert.match(root.textContent, /已导入 3 项/);
  assert.match(root.textContent, /晚 35 分钟/);
  assert.match(root.textContent, /达成/);
  assert.equal(buttonWithText(root, '确认导入'), undefined);
  assert.equal(await page.confirm(), null);

  await buttonWithText(root, '回到今日').click();
  assert.deepEqual(navs, ['/today']);

  // 又点了一次同一份剪贴板：直接给对照结果，不再写
  await page.read();
  assert.match(root.textContent, /没有需要写入的新内容/);
  assert.equal(await db.count('sleepLogs'), 1);
  assert.equal(await db.count('bodyMetrics'), 2);
});

test('界面流程：当天已有手动睡眠时保留手动记录，并按它对照', async () => {
  const { ctx, root, db } = makeCtx();
  await savePlanPack(db, SAMPLE_PLAN, 'paste', TODAY);
  await db.put('sleepLogs', { date: TODAY, sleepTime: '23:00', wakeTime: '07:00', durationMinutes: 480 });
  const page = renderHealthQuickPage(root, ctx, { readClipboard: async () => CLIPBOARD });
  await page.read();
  await page.confirm();
  assert.equal(await db.count('sleepLogs'), 1);
  assert.match(root.textContent, /睡眠不改动：当天已有手动睡眠记录/);
  assert.match(root.textContent, /23:00/);
});

test('读不到剪贴板、剪贴板为空、只有其他数据时给手动粘贴框', async () => {
  const { ctx, root, db } = makeCtx();
  let next = async () => {
    throw new Error('拒绝');
  };
  const page = renderHealthQuickPage(root, ctx, { readClipboard: () => next() });
  const pasteBox = byClass(root, 'body-quick-paste');
  assert.ok(pasteBox.classList.contains('hidden'));

  await page.read();
  assert.ok(!pasteBox.classList.contains('hidden'));
  assert.match(root.textContent, /没能读到剪贴板/);
  assert.equal(buttonWithText(root, QUICK_BUTTON_TEXT).disabled, false);

  next = async () => '  ';
  await page.read();
  assert.match(root.textContent, /剪贴板是空的/);

  next = async () => OTHERS.join('\n');
  await page.read();
  assert.match(root.textContent, /没读到睡眠或步数/);
  assert.match(root.textContent, /已忽略 2 条其他数据/);

  await page.setText(CLIPBOARD);
  assert.match(root.textContent, /昨晚 23:40–07:05，步数 8,312/);
  await page.confirm();
  assert.match(root.textContent, /这些记录没有可对照的目标/);
  assert.equal(await db.count('sleepLogs'), 1);
});

/* ---------- 今日页提示 ---------- */

test('今日提示的出现条件：昨晚睡眠或昨天步数缺一样就提示，齐了不出现', () => {
  const sleepLogs = [{ date: TODAY, sleepTime: '23:40', wakeTime: '07:05' }];
  const bodyMetrics = [{ date: '2032-03-05', steps: 8312 }];
  assert.equal(missingSleepStepsText({ sleepLogs: [], bodyMetrics: [] }), '昨晚睡眠和昨天步数还没有数据');
  assert.equal(missingSleepStepsText({ sleepLogs: [], bodyMetrics }), '昨晚睡眠还没有数据');
  assert.equal(missingSleepStepsText({ sleepLogs, bodyMetrics: [] }), '昨天步数还没有数据');
  assert.equal(missingSleepStepsText({ sleepLogs, bodyMetrics: [{ date: '2032-03-05', bodyFat: 18 }] }), '昨天步数还没有数据');
  assert.equal(missingSleepStepsText({ sleepLogs, bodyMetrics }), '');
  assert.equal(missingSleepStepsText({ sleepLogs: [], bodyMetrics, sleepEnabled: false }), '');
});

test('今日提示卡片：读今天的睡眠和昨天的步数，放在「提醒」组且不计入件数', async () => {
  const { ctx, db } = makeCtx();
  // 别的日子的记录不算数
  await db.put('sleepLogs', { date: '2032-03-05', sleepTime: '23:00', wakeTime: '07:00' });
  await db.put('bodyMetrics', { date: TODAY, steps: 100 });
  const card = await sleepStepsHintCard(ctx);
  assert.equal(card.group, 'later');
  assert.equal(card.glance.value, '导入睡眠和步数');
  assert.equal(card.glance.counts, false);
  assert.equal(card.glance.path, HEALTH_QUICK_PATH);
  assert.equal(card.glance.detail, '昨晚睡眠和昨天步数还没有数据');

  await db.put('sleepLogs', { date: TODAY, sleepTime: '23:40', wakeTime: '07:05' });
  await db.put('bodyMetrics', { date: '2032-03-05', steps: 8312 });
  assert.equal(await sleepStepsHintCard(ctx), null);
});

/* ---------- 入口 ---------- */

test('入口：快捷入口清单与文档列出深链，完整导入面板能一键转到精简页', async () => {
  assert.ok(QUICK_ACTIONS.some(([title, path]) => title === '导入睡眠和步数' && path === HEALTH_QUICK_PATH));
  const doc = fs.readFileSync(new URL('../../../../docs/quick-actions.md', import.meta.url), 'utf8');
  assert.ok(doc.includes(`| 导入睡眠和步数 | #${HEALTH_QUICK_PATH} |`));

  const { ctx, navs } = makeCtx();
  let sheet;
  ctx.ui.openSheet = (options) => {
    sheet = { ...options, closed: false, close: () => (sheet.closed = true) };
    return sheet;
  };
  openHealthImportSheet(ctx);
  await buttonWithText(sheet.content, '只导睡眠和步数').click();
  assert.equal(sheet.closed, true);
  assert.deepEqual(navs, [HEALTH_QUICK_PATH]);
});

test('身体模块的今日条目：缺数据时多一行提示，数据齐了消失', async () => {
  const { default: bodyModule } = await import('../index.js');
  const { ctx, db } = makeCtx();
  const ids = async () =>
    (await bodyModule.todayCards({ ...ctx, gym: summarizeGym(parseGymState(null), TODAY) })).map((c) => c.id);
  assert.deepEqual(await ids(), ['body-training', 'body-health-quick']);
  await db.put('sleepLogs', { date: TODAY, sleepTime: '23:40', wakeTime: '07:05' });
  await db.put('bodyMetrics', { date: '2032-03-05', steps: 8312 });
  assert.deepEqual(await ids(), ['body-training']);
});

/* ---------- 最小伪 DOM 与页面上下文 ---------- */

class FakeNode {
  constructor(tag, attrs = {}) {
    this.tag = tag;
    this.children = [];
    this.listeners = {};
    this.disabled = false;
    this.value = '';
    const classes = new Set();
    for (const [key, val] of Object.entries(attrs || {})) {
      if (val === undefined || val === null || val === false) continue;
      if (key === 'className') String(val).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c));
      else if (key.startsWith('on') && typeof val === 'function') this.addEventListener(key.slice(2).toLowerCase(), val);
      else if (key === 'disabled') this.disabled = Boolean(val);
    }
    this.classList = {
      contains: (name) => classes.has(name),
      toggle: (name, force) => (force ? classes.add(name) : classes.delete(name)),
    };
  }
  addEventListener(type, fn) {
    (this.listeners[type] ||= []).push(fn);
  }
  async click() {
    if (this.disabled) return;
    for (const fn of this.listeners.click || []) await fn({ target: this });
  }
  appendChild(child) {
    if (child !== null && child !== undefined && child !== false) this.children.push(child);
    return child;
  }
  append(...items) {
    items.forEach((item) => this.appendChild(item));
  }
  replaceChildren(...items) {
    this.children = [];
    this.append(...items);
  }
  set textContent(value) {
    this.children = value ? [String(value)] : [];
  }
  get textContent() {
    return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join('');
  }
}

function findAll(node, predicate, out = []) {
  if (typeof node === 'string') return out;
  if (predicate(node)) out.push(node);
  node.children.forEach((child) => findAll(child, predicate, out));
  return out;
}
const buttonWithText = (root, text) => findAll(root, (n) => n.tag === 'button' && n.textContent.includes(text))[0];
const byClass = (root, name) => findAll(root, (n) => n.classList.contains(name))[0];

function makeCtx({ today = TODAY } = {}) {
  const db = createMemoryDB();
  const navs = [];
  const el = (tag, attrs, ...children) => {
    const node = new FakeNode(tag, attrs);
    children.flat(Infinity).forEach((c) => node.appendChild(c));
    return node;
  };
  const ui = {
    el,
    button: ({ text = '', onClick, className = '' }) => el('button', { className, onClick }, text),
    badge: (text) => el('span', null, text),
    card: ({ title, children = [] }) => el('section', null, title || null, children),
    notice: ({ title = '', text = '' }) => el('div', null, title, text),
    field: () => {
      const input = new FakeNode('textarea');
      return {
        el: el('div', null, input),
        input,
        getValue: () => input.value,
        setValue: (v) => {
          input.value = v;
        },
      };
    },
  };
  const ctx = {
    db,
    settings: createSettingsHelper(db),
    ui,
    date: { ...dateUtils, todayKey: () => today },
    toast: () => {},
    navigate: (path) => navs.push(path),
    query: {},
  };
  return { ctx, db, navs, root: el('div') };
}
