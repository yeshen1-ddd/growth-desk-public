import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMemoryDB } from '../../../core/db.js';
import * as dateUtils from '../../../core/date.js';
import { HEALTH_SOURCE } from '../health-logic.js';
import {
  openHealthImportSheet,
  renderHealthGuidePage,
  createHealthRoutes,
  createHealthHeaderButton,
} from '../health-ui.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const GUIDE_TXT = fs.readFileSync(path.resolve(here, '../health-guide.txt'), 'utf8');

/* ---------- 最小伪 DOM：够用来真实运行界面代码 ---------- */

class FakeNode {
  constructor(tag, attrs = {}) {
    this.tag = tag;
    this.attrs = {};
    this.children = [];
    this.listeners = {};
    this.disabled = false;
    this.value = '';
    this.focused = false;
    this._classes = new Set();
    for (const [key, val] of Object.entries(attrs || {})) {
      if (val === undefined || val === null || val === false) continue;
      if (key === 'className') String(val).split(/\s+/).filter(Boolean).forEach((c) => this._classes.add(c));
      else if (key.startsWith('on') && typeof val === 'function') this.addEventListener(key.slice(2).toLowerCase(), val);
      else if (key === 'disabled') this.disabled = Boolean(val);
      else this.attrs[key] = val;
    }
    this.classList = {
      add: (...names) => names.forEach((n) => this._classes.add(n)),
      remove: (...names) => names.forEach((n) => this._classes.delete(n)),
      contains: (name) => this._classes.has(name),
      toggle: (name, force) => {
        const on = force === undefined ? !this._classes.has(name) : Boolean(force);
        if (on) this._classes.add(name);
        else this._classes.delete(name);
        return on;
      },
    };
  }
  get className() {
    return [...this._classes].join(' ');
  }
  addEventListener(type, fn) {
    (this.listeners[type] ||= []).push(fn);
  }
  async dispatch(type) {
    for (const fn of this.listeners[type] || []) await fn({ target: this });
  }
  async click() {
    if (this.disabled) return;
    await this.dispatch('click');
  }
  appendChild(child) {
    if (child !== null && child !== undefined && child !== false) this.children.push(child);
    return child;
  }
  replaceChildren(...items) {
    this.children = [];
    items.flat(Infinity).forEach((item) => this.appendChild(item));
  }
  set textContent(value) {
    this.children = value === '' || value === null || value === undefined ? [] : [String(value)];
  }
  get textContent() {
    return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join('');
  }
  focus() {
    this.focused = true;
  }
  scrollIntoView() {
    this.scrolled = (this.scrolled || 0) + 1;
  }
}

function findAll(node, predicate, out = []) {
  if (typeof node === 'string') return out;
  if (predicate(node)) out.push(node);
  node.children.forEach((child) => findAll(child, predicate, out));
  return out;
}
const buttonWithText = (root, text) => findAll(root, (n) => n.tag === 'button' && n.textContent.includes(text))[0];

/** 造一个带伪组件库的页面上下文；today 固定，避免测试随日期漂移 */
function makeCtx({ today = '2026-12-03', db = createMemoryDB() } = {}) {
  const sheets = [];
  const toasts = [];
  const navs = [];
  const el = (tag, attrs, ...children) => {
    const node = new FakeNode(tag, attrs);
    children.flat(Infinity).forEach((c) => node.appendChild(c));
    return node;
  };
  const ui = {
    el,
    button: ({ text = '', onClick, disabled = false, className = '', variant = 'primary' }) =>
      el('button', { className: `gd-btn gd-btn-${variant} ${className}`, disabled, onClick }, text),
    badge: (text, tone = 'default') => el('span', { className: `gd-badge gd-badge-${tone}` }, text),
    notice: ({ tone = 'default', title = '', text = '', children = [] }) =>
      el('div', { className: `gd-notice gd-notice-${tone}` }, title ? el('div', null, title) : null, text ? el('div', null, text) : null, children),
    field: ({ label, rows, placeholder, hint }) => {
      const input = new FakeNode('textarea', { rows, placeholder });
      return {
        el: el('div', { className: 'gd-field' }, label, input, hint || ''),
        input,
        getValue: () => input.value,
        setValue: (v) => {
          input.value = v;
        },
        setError() {},
      };
    },
    card: ({ title, children = [], className = '', id }) => el('section', { className: `gd-card ${className}`, id }, title || null, children),
    errorState: ({ title, message, actionText }) => el('div', { className: 'gd-empty is-error' }, title, message, actionText ? el('button', null, actionText) : null),
    openSheet: ({ title, content, footer, onClose }) => {
      const sheet = { title, content, footer, closed: false, close: () => ((sheet.closed = true), onClose?.()) };
      sheets.push(sheet);
      return sheet;
    },
  };
  const ctx = {
    db,
    ui,
    date: { ...dateUtils, todayKey: () => today },
    path: '/body',
    toast: (m) => toasts.push(m),
    navigate: (p, opts) => navs.push({ path: p, opts }),
    ai: { copyPrompt: async () => {} },
  };
  return { ctx, sheets, toasts, navs, db };
}

const NIGHT = [
  'sleep|2026-12-01 23:20|2026-12-02 06:55|InBed|',
  'sleep|2026-12-01 23:40|2026-12-02 01:10|Core|',
  'sleep|2026-12-02 01:10|2026-12-02 02:00|Deep|',
  'sleep|2026-12-02 02:00|2026-12-02 02:15|Awake|',
  'sleep|2026-12-02 02:15|2026-12-02 04:30|REM|',
  'sleep|2026-12-02 04:30|2026-12-02 06:50|Core|',
];
const FULL_TEXT = [
  'weight|2026-12-02 07:05|2026-12-02 07:05|72.5|kg',
  'bodyFat|2026-12-02 07:05|2026-12-02 07:05|0.185|',
  'leanMass|2026-12-02 07:05|2026-12-02 07:05|59.1|kg',
  'restingHr|2026-12-02 00:00|2026-12-02 00:00|58|count/min',
  'steps|2026-12-02 00:00|2026-12-02 23:59|9102|count',
  'steps|2026-12-01 00:00|2026-12-01 23:59|8432|count',
  'weight|2026-12-01 07:20|2026-12-01 07:20|72.9|kg',
  ...NIGHT,
].join('\n');

/** 面板的页面内容与底部按钮 */
function panel(sheet) {
  return { content: sheet.content, confirm: sheet.footer };
}

/* ---------- 导入面板 ---------- */

test('打开面板：有「读取剪贴板」按钮和粘贴框，确认按钮一开始是灰的', () => {
  const { ctx, sheets } = makeCtx();
  openHealthImportSheet(ctx, { readClipboard: async () => '' });
  assert.equal(sheets.length, 1);
  assert.equal(sheets[0].title, '从苹果健康导入');
  const { content, confirm } = panel(sheets[0]);
  assert.ok(buttonWithText(content, '读取剪贴板'));
  assert.equal(findAll(content, (n) => n.tag === 'textarea').length, 1);
  assert.ok(buttonWithText(content, '查看设置说明'));
  assert.equal(confirm.disabled, true);
  assert.equal(confirm.textContent, '确认导入', '还没读取任何内容时，按钮只是灰着的「确认导入」');
});

test('点「读取剪贴板」：解析后按日期从新到旧分组预览，汇总写明新增项数（新增行不挂徽标），确认按钮写明项数', async () => {
  const { ctx, sheets } = makeCtx();
  const controller = openHealthImportSheet(ctx, { readClipboard: async () => FULL_TEXT });
  const { content, confirm } = panel(sheets[0]);
  await buttonWithText(content, '读取剪贴板').click();

  const text = content.textContent;
  assert.match(text, /共 2 天，将写入 6 项/);
  assert.match(text, /新增 6 项，跳过 0 项/);
  assert.doesNotMatch(text, /跳过 \d+ 项（/, '汇总只报数；跳过的原因写在各行下面，不在汇总里写死');
  assert.ok(text.indexOf('12月2日 周三') < text.indexOf('12月1日 周二'), '新的日期在前');
  assert.doesNotMatch(text, /72\.5 kg|72\.9 kg/, '体重不出现在预览分组里');
  assert.match(text, /体重以 openGym 为准，已跳过 2 条/, '一句话说明体重没有导入');
  assert.match(text, /体脂率18\.5 %/);
  assert.match(text, /睡眠23:40 入睡 → 06:50 起床 · 6 小时 55 分/);
  assert.match(text, /步数9,102 步/);
  const newRows = findAll(content, (n) => n.className.includes('body-health-row')).filter((n) => n.tag === 'div' && n.className.includes('is-new'));
  assert.equal(newRows.length, 6);
  assert.ok(
    newRows.every((row) => findAll(row, (n) => n.className.includes('gd-badge')).length === 0),
    '「新增」是常态，行上不挂徽标（只给更新 / 跳过挂）'
  );
  assert.equal(confirm.disabled, false);
  assert.equal(confirm.textContent, '确认导入 6 项');
  assert.equal(controller.getPlan().writable, 6);
  // 读取剪贴板只是预览，不能写库
  assert.equal(await ctx.db.count('bodyMetrics'), 0);
  assert.equal(await ctx.db.count('sleepLogs'), 0);
});

test('预览第一次出现时滚到面板顶部（免得用户翻过按钮和粘贴框才看到）；之后继续修改不再乱滚', async () => {
  const { ctx, sheets } = makeCtx();
  const controller = openHealthImportSheet(ctx, { readClipboard: async () => FULL_TEXT, debounceMs: 5 });
  const { content } = panel(sheets[0]);
  const previewHost = findAll(content, (n) => n.className.includes('body-health-preview'))[0];
  assert.equal(previewHost.scrolled, undefined, '还没有预览时不滚动');
  await controller.read();
  assert.equal(previewHost.scrolled, 1, '读取剪贴板后滚到预览');

  // 在粘贴框里接着改内容：预览更新，但不再自动滚动
  const textarea = findAll(content, (n) => n.tag === 'textarea')[0];
  textarea.value = `${FULL_TEXT}\n随便一行`;
  await textarea.dispatch('input');
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(previewHost.scrolled, 1);

  // 内容清空后再次粘贴：算「第一次出现」，再滚一次
  textarea.value = '';
  await textarea.dispatch('input');
  await new Promise((resolve) => setTimeout(resolve, 40));
  textarea.value = FULL_TEXT;
  await textarea.dispatch('input');
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(previewHost.scrolled, 2);
});

test('确认导入：写入体征与睡眠记录（来源苹果健康），关闭面板、提示结果并通知页面刷新', async () => {
  const { ctx, sheets, toasts, db } = makeCtx();
  let done = null;
  const controller = openHealthImportSheet(ctx, { readClipboard: async () => FULL_TEXT, onDone: (r) => (done = r) });
  await controller.read();
  const result = await controller.confirm();

  assert.deepEqual(result, { added: 6, updated: 0, skipped: 0 });
  assert.deepEqual(done, result);
  assert.equal(sheets[0].closed, true);
  assert.deepEqual(toasts, ['已导入 6 项新数据']);
  const rows = await db.getAll('bodyMetrics');
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.source === HEALTH_SOURCE));
  const sleeps = await db.getAll('sleepLogs');
  assert.equal(sleeps.length, 1);
  assert.equal(sleeps[0].date, '2026-12-02');
});

test('重复导入：再读一次同样的剪贴板，全部标「跳过」，确认按钮变灰，不产生重复', async () => {
  const { ctx, sheets, db } = makeCtx();
  const first = openHealthImportSheet(ctx, { readClipboard: async () => FULL_TEXT });
  await first.read();
  await first.confirm();
  const before = JSON.stringify(await db.exportAllStores());

  const second = openHealthImportSheet(ctx, { readClipboard: async () => FULL_TEXT });
  const { content, confirm } = panel(sheets[1]);
  await second.read();
  assert.match(content.textContent, /这份数据已经全部导入过/);
  assert.equal(findAll(content, (n) => n.className.includes('is-skip')).length, 6);
  assert.equal(confirm.disabled, true);
  assert.equal(confirm.textContent, '没有可导入的新内容');
  assert.equal(await second.confirm(), null, '没有内容时点不了确认');
  assert.equal(JSON.stringify(await db.exportAllStores()), before);
});

test('读不到剪贴板（被拒绝或不支持）：提示用粘贴框并聚焦它，粘贴后仍能预览导入', async () => {
  const { ctx, sheets } = makeCtx();
  const controller = openHealthImportSheet(ctx, {
    readClipboard: async () => {
      throw new Error('NotAllowedError');
    },
  });
  const { content } = panel(sheets[0]);
  const readBtn = buttonWithText(content, '读取剪贴板');
  await readBtn.click();
  const status = findAll(content, (n) => n.className.includes('body-health-status'))[0];
  assert.equal(status.classList.contains('hidden'), false);
  assert.equal(status.attrs['aria-live'], 'polite', '状态提示会被读屏软件播报');
  assert.match(status.textContent, /没能读到剪贴板/);
  assert.match(status.textContent, /长按下面的输入框/);
  const textarea = findAll(content, (n) => n.tag === 'textarea')[0];
  assert.equal(textarea.focused, true);
  assert.equal(readBtn.disabled, false, '按钮恢复可点');

  await controller.setText(FULL_TEXT);
  assert.match(content.textContent, /共 2 天，将写入 6 项/);
  assert.equal(status.classList.contains('hidden'), true, '预览成功后提示消失');
});

test('读剪贴板一直没有结果（例如 iOS 的「粘贴」提示被忽略）：超时后同样提示用粘贴框，按钮恢复可点', async () => {
  const { ctx, sheets } = makeCtx();
  const controller = openHealthImportSheet(ctx, {
    readClipboard: () => new Promise(() => {}),
    readTimeoutMs: 20,
  });
  const { content } = panel(sheets[0]);
  const readBtn = buttonWithText(content, '读取剪贴板');
  await readBtn.click();
  assert.match(content.textContent, /没能读到剪贴板/);
  assert.equal(readBtn.disabled, false);
  assert.equal(readBtn.textContent, '读取剪贴板');
  await controller.setText('bodyFat|2026-12-02 07:05|2026-12-02 07:05|18.5|%');
  assert.match(content.textContent, /共 1 天，将写入 1 项/);
});

test('剪贴板是空的：给出下一步提示，不报错', async () => {
  const { ctx, sheets } = makeCtx();
  const controller = openHealthImportSheet(ctx, { readClipboard: async () => '   ' });
  await controller.read();
  assert.match(panel(sheets[0]).content.textContent, /剪贴板是空的/);
  assert.equal(panel(sheets[0]).confirm.disabled, true);
});

test('在粘贴框里直接粘贴（输入事件，带防抖）也会自动预览', async () => {
  const { ctx, sheets } = makeCtx();
  openHealthImportSheet(ctx, { readClipboard: async () => '', debounceMs: 5 });
  const { content, confirm } = panel(sheets[0]);
  const textarea = findAll(content, (n) => n.tag === 'textarea')[0];
  textarea.value = FULL_TEXT;
  await textarea.dispatch('input');
  assert.equal(confirm.disabled, true, '防抖期间还没解析');
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.match(content.textContent, /共 2 天，将写入 6 项/);
  assert.equal(confirm.disabled, false);
});

test('坏行：汇总里写明数量，点开能看到行号、原因和原文，好行照常导入', async () => {
  const { ctx, sheets, db } = makeCtx();
  const text = [FULL_TEXT, '这是一行坏数据', 'weight|昨天|昨天|72|kg'].join('\n');
  const controller = openHealthImportSheet(ctx, { readClipboard: async () => text });
  const { content } = panel(sheets[0]);
  await controller.read();
  assert.match(content.textContent, /另有 2 行无法识别，已跳过/);
  const badList = findAll(content, (n) => n.className.includes('body-health-bad') && !n.className.includes('item'))[0];
  assert.equal(badList.classList.contains('hidden'), true, '默认折叠');
  await buttonWithText(content, '查看无法识别的行（2）').click();
  assert.equal(badList.classList.contains('hidden'), false);
  assert.match(badList.textContent, /第 \d+ 行：字段数量不对/);
  assert.match(badList.textContent, /这是一行坏数据/);
  assert.match(badList.textContent, /开始时间无法识别/);
  await controller.confirm();
  assert.equal(await db.count('bodyMetrics'), 2, '好行照常导入');
});

test('只粘贴了体重行：说明体重以 openGym 为准、已跳过，没有可导入的内容（不当作识别失败）', async () => {
  const { ctx, sheets, db } = makeCtx();
  const text = ['weight|2026-12-02 07:05|2026-12-02 07:05|72.5|kg', 'weight|2026-12-01 07:20|2026-12-01 07:20|72.9|kg'].join('\n');
  const controller = openHealthImportSheet(ctx, { readClipboard: async () => text });
  const { content, confirm } = panel(sheets[0]);
  await controller.read();
  assert.match(content.textContent, /没有可导入的内容/);
  assert.match(content.textContent, /体重以 openGym 为准，已跳过 2 条/);
  assert.doesNotMatch(content.textContent, /没有识别到健康数据/);
  assert.equal(confirm.disabled, true);
  assert.equal(confirm.textContent, '没有可导入的新内容');
  assert.equal(await db.count('bodyMetrics'), 0);
});

test('体重行混在可导入的数据里：汇总里多一句体重以 openGym 为准，其余照常；没有体重行时不出现这句话', async () => {
  const { ctx, sheets } = makeCtx();
  const withWeight = openHealthImportSheet(ctx, { readClipboard: async () => FULL_TEXT });
  await withWeight.read();
  const summary = panel(sheets[0]).content.textContent;
  assert.match(summary, /共 2 天，将写入 6 项/);
  assert.match(summary, /体重以 openGym 为准，已跳过 2 条/);

  const noWeight = openHealthImportSheet(ctx, { readClipboard: async () => NIGHT.join('\n') });
  await noWeight.read();
  assert.doesNotMatch(panel(sheets[1]).content.textContent, /openGym/);
});

test('一份什么都识别不出的文本：给出警告，不能确认', async () => {
  const { ctx, sheets } = makeCtx();
  const controller = openHealthImportSheet(ctx, { readClipboard: async () => '随便复制的一段网页文字' });
  await controller.read();
  assert.match(panel(sheets[0]).content.textContent, /没有识别到健康数据/);
  assert.equal(panel(sheets[0]).confirm.disabled, true);
});

test('连续点两次确认只写一次，不会重复写入', async () => {
  const { ctx, db } = makeCtx();
  const controller = openHealthImportSheet(ctx, { readClipboard: async () => FULL_TEXT });
  await controller.read();
  const [a, b] = await Promise.all([controller.confirm(), controller.confirm()]);
  assert.equal([a, b].filter(Boolean).length, 1, '第二次点击被忽略');
  assert.equal(await db.count('bodyMetrics'), 2);
  assert.equal(await db.count('sleepLogs'), 1);
});

test('预览过期：两个面板先后预览同一份数据，后确认的以最新数据库为准，不会重复写入', async () => {
  const { ctx, toasts, db } = makeCtx();
  const first = openHealthImportSheet(ctx, { readClipboard: async () => FULL_TEXT });
  const second = openHealthImportSheet(ctx, { readClipboard: async () => FULL_TEXT });
  await first.read();
  await second.read();
  assert.equal(second.getPlan().counts.new, 6, '预览时两边都显示新增 6 项');

  assert.deepEqual(await first.confirm(), { added: 6, updated: 0, skipped: 0 });
  const stale = await second.confirm();
  assert.deepEqual(stale, { added: 0, updated: 0, skipped: 0 }, '确认时重新读库，发现已导入过');
  assert.deepEqual(toasts, ['已导入 6 项新数据', '没有新内容需要导入']);
  assert.equal(await db.count('bodyMetrics'), 2);
  assert.equal(await db.count('sleepLogs'), 1);
});

test('写入出错：面板保持打开并提示可以再试，不关闭也不吞掉错误', async () => {
  const { ctx, sheets, toasts, db } = makeCtx();
  const controller = openHealthImportSheet(ctx, { readClipboard: async () => FULL_TEXT });
  await controller.read();
  const original = db.putComputed.bind(db);
  db.putComputed = async () => {
    throw new Error('磁盘已满');
  };
  assert.equal(await controller.confirm(), null);
  assert.equal(sheets[0].closed, false);
  assert.deepEqual(toasts, []);
  assert.match(panel(sheets[0]).content.textContent, /导入没有完成/);
  assert.match(panel(sheets[0]).content.textContent, /磁盘已满/);
  assert.equal(panel(sheets[0]).confirm.disabled, false, '可以再点一次');
  db.putComputed = original;
  assert.deepEqual(await controller.confirm(), { added: 6, updated: 0, skipped: 0 });
});

test('点说明链接：先关闭面板再跳到说明页', async () => {
  const { ctx, sheets, navs } = makeCtx();
  openHealthImportSheet(ctx, { readClipboard: async () => '' });
  await buttonWithText(panel(sheets[0]).content, '查看设置说明').click();
  assert.equal(sheets[0].closed, true);
  assert.deepEqual(navs, [{ path: '/body/health-guide', opts: undefined }]);
});

/* ---------- 顶栏入口、说明页与路由 ---------- */

test('顶栏「健康导入」按钮：点击打开面板，导入完成后原地刷新当前页', async () => {
  const { ctx, sheets, navs } = makeCtx();
  const btn = createHealthHeaderButton(ctx);
  assert.equal(btn.textContent, '健康导入');
  assert.equal(btn.attrs['aria-label'], '从苹果健康导入');
  await btn.click();
  assert.equal(sheets.length, 1);
  assert.equal(sheets[0].title, '从苹果健康导入');
  assert.deepEqual(navs, []);
});

test('说明页：渲染内置说明（标题、示例复制按钮），加载失败时给出可重试的错误页', async () => {
  const { ctx } = makeCtx();
  const container = new FakeNode('div');
  await renderHealthGuidePage(container, ctx, { loadGuideText: async () => GUIDE_TXT });
  const card = container.children[0];
  assert.match(card.className, /body-guide/);
  assert.equal(findAll(card, (n) => n.tag === 'h2')[0].textContent, '用 iPhone 快捷指令把苹果健康数据导入成长台');
  assert.equal(findAll(card, (n) => n.tag === 'h3').length >= 6, true);
  const copyButtons = findAll(card, (n) => n.tag === 'button' && n.textContent === '复制示例');
  assert.equal(copyButtons.length, 2, '两个可导入的示例各有一个复制按钮');

  const broken = new FakeNode('div');
  await renderHealthGuidePage(broken, ctx, {
    loadGuideText: async () => {
      throw new Error('说明文件加载失败（404）');
    },
  });
  assert.match(broken.textContent, /说明暂时打不开/);
  assert.match(broken.textContent, /404/);
});

test('说明页「复制示例」：写入剪贴板并提醒示例数字是编的（别确认导入）；剪贴板不可用时交给手动复制面板', async () => {
  const realDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const written = [];
  try {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { clipboard: { writeText: async (t) => written.push(t) } },
    });
    const { ctx, toasts } = makeCtx();
    const manual = [];
    ctx.ai.copyPrompt = async (t) => manual.push(t);
    const container = new FakeNode('div');
    await renderHealthGuidePage(container, ctx, { loadGuideText: async () => GUIDE_TXT });
    const [firstCopy] = findAll(container, (n) => n.tag === 'button' && n.textContent === '复制示例');
    await firstCopy.click();
    assert.equal(written.length, 1);
    assert.match(written[0], /^weight\|2026-12-02 07:05\|/);
    assert.equal(toasts.length, 1);
    assert.match(toasts[0], /示例已复制/);
    assert.match(toasts[0], /编的/);
    assert.match(toasts[0], /别点确认/);
    assert.deepEqual(manual, []);

    // 剪贴板写入被拒绝：不报错，改走手动复制面板
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        clipboard: {
          writeText: async () => {
            throw new Error('NotAllowedError');
          },
        },
      },
    });
    await firstCopy.click();
    assert.equal(manual.length, 1);
    assert.match(manual[0], /^weight\|/);
  } finally {
    if (realDescriptor) Object.defineProperty(globalThis, 'navigator', realDescriptor);
    else delete globalThis.navigator;
  }
});

test('说明页路由：身体页进入返回身体页，设置页进入返回设置页', () => {
  const routes = createHealthRoutes();
  assert.deepEqual(
    routes.map((r) => [r.path, r.backTo, r.title]),
    [
      ['/body/health-guide', '/body', '快捷指令说明'],
      ['/settings/health-guide', '/settings', '快捷指令说明'],
    ]
  );
  assert.ok(routes.every((r) => typeof r.render === 'function'));
});

/* 设置页「苹果健康导入」卡跨了两个模块，测试在 apps/growth-desk/tests/settings-health-entry.test.mjs */

/* ---------- 接入身体模块 ---------- */

test('身体模块接入：说明页路由已注册，/body 顶栏有「健康导入」按钮，设置里的说明文案不再说无法读取', async () => {
  const { default: bodyModule } = await import('../index.js');
  const paths = bodyModule.routes.map((r) => r.path);
  assert.ok(paths.includes('/body/health-guide'));
  assert.ok(paths.includes('/settings/health-guide'));
  const home = bodyModule.routes.find((r) => r.path === '/body');
  assert.equal(typeof home.headerRight, 'function');
  const { ctx, sheets } = makeCtx();
  const btn = home.headerRight(ctx);
  assert.equal(btn.textContent, '健康导入');
  await btn.click();
  assert.equal(sheets.length, 1);

  const source = fs.readFileSync(path.resolve(here, '../index.js'), 'utf8');
  assert.doesNotMatch(source, /网页应用无法读取 iPhone/, '旧的「无法读取」说明应已更新');
  assert.match(source, /体重以 openGym 为准，不从健康导入/, '身体设置里的说明写明体重不从健康导入');
});
