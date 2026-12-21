import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryDB, createSettingsHelper } from '../../../core/db.js';
import * as dateUtils from '../../../core/date.js';
import { savePlanPack } from '../../../core/plan-storage.js';
import sample from '../../../../tests/fixtures/sample-plan.json' with { type: 'json' };
import { todayPlanCard } from '../plan-card.js';

// 轻量伪节点：只记标签、属性和子节点，够检查卡片里有什么、点了去哪（不依赖浏览器）
const node = (tag, attrs, ...children) => ({
  tag,
  attrs: attrs || {},
  children: children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false),
  getAttribute(k) {
    return this.attrs[k];
  },
  setAttribute(k, v) {
    this.attrs[k] = v;
  },
});
const textOf = (n) => (typeof n === 'object' ? n.children.map(textOf).join(' ') : String(n));
const findAll = (n, ok) => (typeof n !== 'object' ? [] : [...(ok(n) ? [n] : []), ...n.children.flatMap((c) => findAll(c, ok))]);
const ui = {
  el: node,
  card: ({ title, extra, children, id, className }) => node('section', { title, id, className }, title, extra, children),
  badge: (text) => node('span', null, text),
  button: (opts) => node(opts.href ? 'a' : 'button', opts, opts.text),
  progressBar: (opts) => node('progress', opts, opts.label, opts.rightText),
};

// 虚构计划周期内的一天：示例包第 5 天，周四
const KEY = '2032-03-05';
async function render({ pack = sample, sleep = [], steps = [], key = KEY, open } = {}) {
  const db = createMemoryDB();
  const settings = createSettingsHelper(db);
  await savePlanPack(db, pack, 'file', key);
  if (open !== undefined) await settings.set('today.planCardOpen', open);
  if (sleep.length) await db.putMany('sleepLogs', sleep);
  if (steps.length) await db.putMany('bodyMetrics', steps);
  const navigated = [];
  const ctx = {
    db,
    settings,
    ui,
    date: { ...dateUtils, todayKey: () => key },
    navigate: (path) => navigated.push(path),
    toast: () => {},
  };
  return { card: await todayPlanCard(ctx), navigated, settings };
}

test('今天的目标不再显示计划包里的训练：没有训练行，也不链到训练', async () => {
  const { card } = await render();
  const text = textOf(card);
  assert.match(text, /今天的目标/);
  assert.match(text, /今晚上床/);
  assert.doesNotMatch(text, /今天练什么|训练 ·|休息日|D[1-5]|短练习/);
  assert.deepEqual(findAll(card, (n) => n.attrs.href !== undefined), []);
});

// 昨晚的睡眠按起床日（今天）归属；昨天的步数记在昨天
const SLEEP = [{ date: KEY, sleepTime: '23:10', wakeTime: '07:05' }];
const STEPS = [{ date: '2032-03-04', steps: 5200 }];
// 标题那块是展开收起的按钮，不算「导入按钮」
const buttons = (card) => findAll(card, (n) => n.tag === 'button' && n.attrs.className !== 'gd-plan-toggle');
const toggleOf = (card) => findAll(card, (n) => n.attrs.className === 'gd-plan-toggle')[0];
const bodyOf = (card) => findAll(card, (n) => n.attrs.id === 'today-plan-body')[0];
const chips = (card) => findAll(card, (n) => n.attrs.className === 'gd-plan-chip').map(textOf);

// 导入入口是今日页另有的「导入睡眠和步数」格（健康快捷导入），这张卡不重复放按钮
test('昨晚的睡眠或昨天的步数没有数据：只写「没有数据」，卡里没有导入按钮', async () => {
  for (const data of [{}, { sleep: SLEEP }, { steps: STEPS }]) {
    const { card } = await render(data);
    assert.match(textOf(card), /没有数据/, JSON.stringify(data));
    assert.deepEqual(buttons(card), [], JSON.stringify(data));
  }
});

test('睡眠和步数都有数据：照常显示达成结果', async () => {
  const { card } = await render({ sleep: SLEEP, steps: STEPS });
  assert.match(textOf(card), /昨晚睡眠：达成/);
  assert.match(textOf(card), /昨天步数：达成/);
  assert.deepEqual(buttons(card), []);
});

test('没导入计划包、或今天不在任何计划包的周期里：这张卡不显示，也不改饮食的蛋白目标', async () => {
  const cardOn = async (db, key) => todayPlanCard({
    db, settings: createSettingsHelper(db), ui, date: { ...dateUtils, todayKey: () => key }, navigate: () => {}, toast: () => {},
  });
  const empty = createMemoryDB();
  assert.equal(await cardOn(empty, KEY), null);
  assert.equal(await empty.count('settings'), 0);

  // 示例包只覆盖 2032-03-01 至 03-14：之前、之后的日子都不显示
  const db = createMemoryDB();
  await savePlanPack(db, sample, 'file', KEY);
  assert.notEqual(await cardOn(db, KEY), null);
  assert.equal(await cardOn(db, '2032-02-29'), null);
  assert.equal(await cardOn(db, '2032-03-15'), null);
});

test('默认收起：只露标题和一行摘要（上床、起床、步数、7 天内最近的关键日期），点一下展开并记住', async () => {
  // 03-05 起作息是 23:05 / 07:10，03-10「检查示例计划」还有 5 天
  const { card, settings } = await render();
  const toggle = toggleOf(card);
  const body = bodyOf(card);
  assert.equal(toggle.attrs['aria-expanded'], 'false');
  assert.equal(toggle.attrs['aria-controls'], 'today-plan-body');
  assert.equal(body.attrs.hidden, true);
  assert.deepEqual(chips(card), ['今晚 23:05 上床', '明早 07:10 起床', '步数 ≥ 4,321', '检查示例计划 还有 5 天']);

  toggle.attrs.onClick();
  assert.equal(toggle.attrs['aria-expanded'], 'true');
  assert.equal(body.hidden, false);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(await settings.get('today.planCardOpen'), true);

  toggle.attrs.onClick();
  assert.equal(toggle.attrs['aria-expanded'], 'false');
  assert.equal(body.hidden, true);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(await settings.get('today.planCardOpen'), false);
});

test('上次选了展开：这次打开就是展开的', async () => {
  const { card } = await render({ open: true });
  assert.equal(toggleOf(card).attrs['aria-expanded'], 'true');
  assert.ok(!bodyOf(card).attrs.hidden);
  assert.match(card.attrs.className, /is-open/);
});

test('关键日期摘要：当天写「今天」、第二天写「明天」，标题只取第一个空格前', async () => {
  const pack = { ...sample, milestones: [{ date: '2032-03-06', title: '四级模考 9:00–11:20' }] };
  assert.ok(chips((await render({ pack })).card).includes('四级模考 明天'));
  assert.ok(chips((await render({ pack, key: '2032-03-06' })).card).includes('四级模考 今天'));
});

test('计划从今天才开始：昨晚睡眠、昨天步数有记录也不写「没有数据」，写出实际值并注明不在计划内', async () => {
  const start = sample.period.start;
  const { card } = await render({
    key: start,
    sleep: [{ date: start, sleepTime: '02:01', wakeTime: '08:30' }],
    steps: [{ date: '2032-02-29', steps: 2970 }],
  });
  const text = textOf(card);
  assert.match(text, /昨晚睡眠：02:01 入睡（不在计划内）/);
  assert.match(text, /昨天步数：2,970 步（不在计划内）/);
  assert.doesNotMatch(text, /没有数据/);
});

test('折叠偏好读不到（设置读取报错）：按默认收起照常显示，不让今日页出错', async () => {
  const db = createMemoryDB();
  const settings = createSettingsHelper(db);
  await savePlanPack(db, sample, 'file', KEY);
  const flaky = { ...settings, get: (k, d) => (k === 'today.planCardOpen' ? Promise.reject(new Error('读失败')) : settings.get(k, d)) };
  const card = await todayPlanCard({ db, settings: flaky, ui, date: { ...dateUtils, todayKey: () => KEY }, navigate: () => {}, toast: () => {} });
  assert.equal(toggleOf(card).attrs['aria-expanded'], 'false');
});

test('关键日期短名按字符截断，不切坏表情等双码元字符', async () => {
  const { shortMilestone } = await import('../plan-card.js');
  assert.equal(shortMilestone('1234567😀abc'), '1234567😀…');
  assert.equal(shortMilestone('四级模考 9:00–11:20'), '四级模考');
});
