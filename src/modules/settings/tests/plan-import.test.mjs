import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryDB } from '../../../core/db.js';
import * as dateUtils from '../../../core/date.js';
import { parseReply } from '../../../core/ai-bridge.js';
import sample from '../../../../tests/fixtures/sample-plan.json' with { type: 'json' };
import { planImportCard } from '../plan-import.js';

// 轻量伪节点：够跑设置页「计划包」卡片的预览与导入流程（不依赖浏览器）
function node(tag, attrs, ...children) {
  const n = {
    tag,
    attrs: attrs || {},
    children: [],
    value: '',
    files: [],
    listeners: {},
    disabled: false,
    append(...items) { n.children.push(...items.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false)); },
    replaceChildren(...items) { n.children = []; n.append(...items); },
    addEventListener(evt, fn) { n.listeners[evt] = fn; },
    click() {},
    set textContent(text) { n.children = [String(text)]; },
  };
  n.append(...children);
  return n;
}
const textOf = (n) => (typeof n === 'object' ? n.children.map(textOf).join(' ') : String(n));
const find = (n, ok) => (typeof n !== 'object' ? null : ok(n) ? n : n.children.reduce((hit, c) => hit || find(c, ok), null));
const byText = (root, tag, text) => find(root, (n) => n.tag === tag && textOf(n).includes(text));

async function setup() {
  const db = createMemoryDB();
  const toasts = [];
  const ui = {
    el: node,
    card: ({ title, subtitle, children }) => node('section', null, title, subtitle, children),
    button: (opts) => node('button', opts, opts.text),
    saveButton: (opts) => node('button', opts, opts.text),
    notice: ({ title, text }) => node('aside', { role: 'note' }, title, text),
    confirmDialog: async () => true,
  };
  const ctx = {
    db,
    ui,
    ai: { parseReply },
    date: { ...dateUtils, todayKey: () => sample.period.start },
    toast: (msg) => toasts.push(msg),
  };
  const card = await planImportCard(ctx);
  const out = find(card, (n) => n.attrs['aria-live'] === 'polite');
  const preview = async (pack) => {
    find(card, (n) => n.tag === 'textarea').value = JSON.stringify(pack);
    await byText(card, 'button', '预览粘贴内容').attrs.onClick();
  };
  return { db, card, out, toasts, preview };
}

test('导入带训练日程的计划包：预览和导入结果都提示去训练里改，原文照存', async () => {
  const { db, card, out, toasts, preview } = await setup();
  await preview(sample);
  assert.match(textOf(out), /导入预览/);
  assert.match(textOf(out), /训练日程请在训练里改/);
  assert.doesNotMatch(textOf(out), /每周训练|训练覆盖/);

  await byText(out, 'button', '确认导入').attrs.onClick();
  assert.deepEqual(toasts, ['计划包已导入']);
  assert.match(textOf(out), /已导入/);
  assert.match(textOf(out), /训练日程请在训练里改/);
  const [saved] = await db.getAll('planPacks');
  assert.deepEqual(saved.pack.training, sample.training);
  assert.match(textOf(card), /正在生效/);
});

test('不带训练日程的计划包：预览和导入结果都没有这条提示', async () => {
  const { out, preview } = await setup();
  const pack = structuredClone(sample);
  pack.training = { rules: ['按需休息'] };
  await preview(pack);
  assert.match(textOf(out), /导入预览/);
  assert.doesNotMatch(textOf(out), /训练日程请在训练里改/);
  await byText(out, 'button', '确认导入').attrs.onClick();
  assert.match(textOf(out), /已导入/);
  assert.doesNotMatch(textOf(out), /训练日程请在训练里改/);
});

test('粘贴 AI 的整段回复：JSON 在代码块里也能经 AI 桥接取出并预览；校验不过时列出中文原因，没有导入按钮，什么都不存', async () => {
  const { db, card, out } = await setup();
  const pasteAndPreview = async (text) => {
    find(card, (n) => n.tag === 'textarea').value = text;
    await byText(card, 'button', '预览粘贴内容').attrs.onClick();
  };

  await pasteAndPreview('好的，下面是新的计划包：\n\n```json\n' + JSON.stringify(sample, null, 2) + '\n```\n\n导入前先看一眼预览。');
  assert.match(textOf(out), /导入预览/);
  assert.ok(byText(out, 'button', '确认导入'));

  // 作息日期段重叠、重点超过 3 条、缺步数下限
  const bad = structuredClone(sample);
  bad.sleepRamp = [bad.sleepRamp[0], { ...bad.sleepRamp[0] }];
  bad.focus = ['一', '二', '三', '四'];
  delete bad.targets.stepsMin;
  await pasteAndPreview('```json\n' + JSON.stringify(bad) + '\n```');
  const text = textOf(out);
  assert.match(text, /计划包未通过校验/);
  assert.match(text, /作息日期段互相重叠/);
  assert.match(text, /重点必须有 1 至 3 条/);
  assert.match(text, /步数下限必须是非负整数/);
  assert.equal(byText(out, 'button', '确认导入'), null);

  await pasteAndPreview('这周先不改计划。');
  assert.match(textOf(out), /未在回复中找到 JSON 数据/);
  assert.equal(await db.count('planPacks'), 0);
});
