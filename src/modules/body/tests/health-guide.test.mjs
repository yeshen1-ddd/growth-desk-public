import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMarkdown, parseInlineMarkdown, renderMarkdown, extractCodeBlocks } from '../health-markdown.js';
import { parseHealthText, HEALTH_TYPE_KEYS } from '../health-logic.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const DOC_PATH = path.resolve(here, '../../../../docs/apple-health-shortcut.md');
const GUIDE_TXT_PATH = path.resolve(here, '../health-guide.txt');

/** 去掉修饰，只留文字，便于断言 */
function plain(nodes) {
  return nodes
    .map((n) => (n.t === 'text' || n.t === 'code' ? n.v : plain(n.children || [])))
    .join('');
}

/* ---------- 解析器 ---------- */

test('行内：粗体、行内代码、安全链接；反引号里的星号原样保留', () => {
  const nodes = parseInlineMarkdown('先**重点**再 `a|b**c` 最后[官网](https://example.com/x)。');
  assert.deepEqual(
    nodes.map((n) => n.t),
    ['text', 'strong', 'text', 'code', 'text', 'link', 'text']
  );
  assert.equal(nodes[1].children[0].v, '重点');
  assert.equal(nodes[3].v, 'a|b**c');
  assert.equal(nodes[5].href, 'https://example.com/x');
  assert.equal(plain(nodes), '先重点再 a|b**c 最后官网。');
});

test('行内：非 http(s) 链接不生成可点链接，只保留文字', () => {
  const nodes = parseInlineMarkdown('[点我](javascript:alert(1))');
  assert.ok(nodes.every((n) => n.t !== 'link'));
  assert.equal(plain(nodes), '点我');
});

test('块：标题、段落、引用、围栏代码', () => {
  const blocks = parseMarkdown(['# 大标题', '', '正文一行', '', '> 提示一', '> 提示二', '', '```text', 'a|b|c', '', '  缩进保留', '```', '', '### 小标题'].join('\n'));
  assert.deepEqual(blocks.map((b) => b.type), ['heading', 'paragraph', 'quote', 'code', 'heading']);
  assert.deepEqual([blocks[0].level, blocks[4].level], [1, 3]);
  assert.equal(plain(blocks[0].inline), '大标题');
  assert.equal(blocks[2].blocks.length, 1);
  assert.equal(blocks[3].lang, 'text');
  assert.equal(blocks[3].text, 'a|b|c\n\n  缩进保留');
});

test('块：有序列表里嵌无序子列表，以及带缩进的代码块和说明段落（列表项续写）', () => {
  const md = [
    '1. 第一步',
    '   - 子项甲',
    '   - 子项乙',
    '2. 第二步：拼成一行',
    '',
    '   ```text',
    '   x|y',
    '   ```',
    '',
    '   说明文字',
    '3. 第三步',
    '',
    '- 另一个列表',
  ].join('\n');
  const blocks = parseMarkdown(md);
  assert.deepEqual(blocks.map((b) => b.type), ['list', 'list']);
  const ol = blocks[0];
  assert.equal(ol.ordered, true);
  assert.equal(ol.start, 1);
  assert.equal(ol.items.length, 3);
  assert.deepEqual(ol.items[0].blocks.map((b) => b.type), ['paragraph', 'list']);
  assert.equal(ol.items[0].blocks[1].items.length, 2);
  assert.equal(ol.items[0].blocks[1].ordered, false);
  assert.deepEqual(ol.items[1].blocks.map((b) => b.type), ['paragraph', 'code', 'paragraph']);
  assert.equal(ol.items[1].blocks[1].text, 'x|y');
  assert.equal(plain(ol.items[1].blocks[2].inline), '说明文字');
  assert.equal(blocks[1].ordered, false);
});

test('块：列表项之间有空行仍是同一个列表；编号从原文起始数字开始', () => {
  const blocks = parseMarkdown(['3. 甲', '', '4. 乙'].join('\n'));
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].start, 3);
  assert.equal(blocks[0].items.length, 2);
});

test('块：连续的段落行合并为一段；空文本得到空数组', () => {
  assert.deepEqual(parseMarkdown('').length, 0);
  const blocks = parseMarkdown('第一行\n第二行\n\n另一段');
  assert.equal(blocks.length, 2);
  assert.equal(plain(blocks[0].inline), '第一行第二行');
});

/* ---------- 渲染到 DOM（用最小伪节点，不依赖浏览器） ---------- */

function fakeEl(tag, attrs = null, ...children) {
  const node = { tag, attrs: attrs || {}, children: [] };
  const add = (c) => {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) c.forEach(add);
    else node.children.push(c);
  };
  children.forEach(add);
  return node;
}
const textOf = (n) => (typeof n === 'string' ? n : (n.children || []).map(textOf).join(''));
const findAll = (n, tag, out = []) => {
  if (typeof n === 'string') return out;
  if (n.tag === tag) out.push(n);
  (n.children || []).forEach((c) => findAll(c, tag, out));
  return out;
};

test('渲染：生成语义标签，代码块可横向滚动的容器，链接新窗口打开且带 noopener', () => {
  const md = ['# 标题', '', '段落 **粗** `码` [链](https://example.com)', '', '1. 一', '   - 子', '', '```health-sample', 'weight|a|b|1|kg', '```'].join('\n');
  const nodes = renderMarkdown(parseMarkdown(md), fakeEl, { onCopy: () => {} });
  const root = fakeEl('div', null, nodes);
  assert.equal(findAll(root, 'h2').length, 1, '文档一级标题用 h2（外壳顶栏已有 h1）');
  assert.equal(findAll(root, 'ol').length, 1);
  assert.equal(findAll(root, 'ul').length, 1);
  assert.equal(findAll(root, 'strong')[0].children[0], '粗');
  assert.equal(findAll(root, 'code').length, 2);
  const a = findAll(root, 'a')[0];
  assert.equal(a.attrs.href, 'https://example.com');
  assert.equal(a.attrs.target, '_blank');
  assert.match(a.attrs.rel, /noopener/);
  const pre = findAll(root, 'pre')[0];
  assert.match(pre.attrs.className, /body-guide-code/);
  assert.equal(textOf(pre), 'weight|a|b|1|kg');
});

test('渲染：health-sample 代码块带「复制示例」按钮，点击把原文交给 onCopy；普通代码块没有', () => {
  const copied = [];
  const md = ['```health-sample', 'weight|a|b|1|kg', '```', '', '```text', 'plain', '```'].join('\n');
  const root = fakeEl('div', null, renderMarkdown(parseMarkdown(md), fakeEl, { onCopy: (t) => copied.push(t) }));
  const buttons = findAll(root, 'button');
  assert.equal(buttons.length, 1);
  assert.equal(textOf(buttons[0]), '复制示例');
  buttons[0].attrs.onClick();
  assert.deepEqual(copied, ['weight|a|b|1|kg']);
});

/* ---------- 与真实文档保持一致 ---------- */

const docText = fs.readFileSync(DOC_PATH, 'utf8').replace(/\r\n/g, '\n');
const docBlocks = parseMarkdown(docText);

function collectText(blocks, out = []) {
  for (const b of blocks) {
    if (b.inline) out.push(plain(b.inline));
    if (b.text !== undefined && b.type === 'code') out.push(b.text);
    if (b.blocks) collectText(b.blocks, out);
    if (b.items) b.items.forEach((item) => collectText(item.blocks, out));
  }
  return out;
}

test('说明文档：能被完整解析，没有残留的 Markdown 记号（```、**、行首 #）', () => {
  assert.ok(docBlocks.length > 20);
  const texts = collectText(docBlocks).filter((t, i, arr) => arr.indexOf(t) === i);
  for (const t of texts) {
    assert.doesNotMatch(t, /\*\*/, `残留粗体记号：${t.slice(0, 40)}`);
    assert.doesNotMatch(t, /^#{1,6}\s/, `残留标题记号：${t.slice(0, 40)}`);
  }
  const headings = docBlocks.filter((b) => b.type === 'heading');
  assert.equal(headings[0].level, 1);
  assert.equal(plain(headings[0].inline), '用 iPhone 快捷指令把苹果健康数据导入成长台');
  const h2 = headings.filter((h) => h.level === 2).map((h) => plain(h.inline));
  assert.deepEqual(
    h2.map((t) => t.slice(0, 2)),
    ['一、', '二、', '三、', '四、', '五、', '六、', '七、']
  );
});

test('说明文档：第七节的精简快捷指令写清中英文动作名、自动化、限制与来源', () => {
  const section = docText.slice(docText.indexOf('\n## 七、'));
  for (const word of [
    '睡眠和步数到成长台',
    '已拷贝，打开成长台导入',
    '粘贴并导入睡眠和步数',
    'Find Health Samples',
    'Repeat with Each',
    'Format Date',
    'Copy to Clipboard',
    'Show Notification',
    'Run Shortcut',
    'Ask Before Running',
    '运行前询问',
    '醒来时',
    '锁定 10 分钟后',
    '需要在手机上确认',
    '主屏幕上的成长台图标',
    'https://support.apple.com/guide/shortcuts/',
  ]) {
    assert.ok(section.includes(word), `第七节缺少「${word}」`);
  }
  // 示例输出是纯文本块（不给复制按钮），但内容仍要能被解析器完整识别
  const output = extractCodeBlocks(parseMarkdown(section)).find((b) => b.text.startsWith('sleep|2026'));
  const parsed = parseHealthText(output.text, { today: '2026-12-03' });
  assert.deepEqual(parsed.bad, []);
  assert.deepEqual([...new Set(parsed.samples.map((x) => x.type))].sort(), ['sleep', 'steps']);
});

test('说明文档：只用渲染器支持的写法（没有表格、没有 HTML 标签）', () => {
  for (const line of docText.split('\n')) {
    assert.doesNotMatch(line, /^\s*\|/, `不应有表格行：${line}`);
  }
  const outsideCode = docText.replace(/```[\s\S]*?```/g, '').replace(/`[^`]*`/g, '');
  assert.doesNotMatch(outsideCode, /<\/?[a-z][^>]*>/i, '文档里不应有 HTML 标签');
});

test('说明文档：写清了每个动作的名字与关键参数（搭快捷指令时要对照的字眼）', () => {
  const all = collectText(docBlocks).join('\n');
  for (const word of [
    '查找健康样本',
    '对每个项目重复',
    '格式化日期',
    '文本',
    '添加到变量',
    '合并文本',
    '拷贝到剪贴板',
    '显示通知',
    '体脂率',
    '去脂体重',
    '静息心率',
    '睡眠分析',
    '分组依据',
    '排序依据',
    '开始日期',
    '结束日期',
    'yyyy-MM-dd HH:mm',
    '新行',
    '添加到主屏幕',
    '自动化',
    '特定时间',
    '确认后运行',
    '允许共享大量数据',
    '右上角的「健康导入」', // 身体页顶栏按钮的真实文案
    '读取剪贴板',
  ]) {
    assert.ok(all.includes(word), `说明里缺少「${word}」`);
  }
  // 按钮叫「健康导入」，不能写成并不存在的「从健康导入」按钮（面板标题才是「从苹果健康导入」）
  assert.doesNotMatch(all, /点「从健康导入」/, '说明里不应出现不存在的「从健康导入」按钮');
});

test('说明文档：体重以 openGym 为准、不导入；快捷指令里不需要再搭体重块（体重行即使带上也只会被跳过）', () => {
  const all = collectText(docBlocks).join('\n');
  assert.ok(all.includes('openGym'));
  assert.ok(all.includes('体重以 openGym 为准'));
  assert.ok(all.includes('不需要'), '明确告诉用户不需要采集体重');
  // 搭建步骤里不再出现体重的「查找健康样本」类型（健康里体重叫「身体质量」）
  assert.ok(!all.includes('身体质量'), '不应再教人选「身体质量」');
  assert.doesNotMatch(all, /第一块：体重/);
  // 示例里保留一行体重，用来演示它会被识别但跳过
  const sample = extractCodeBlocks(docBlocks).find((b) => b.lang === 'health-sample');
  assert.match(sample.text, /^weight\|/m);
  const parsed = parseHealthText(sample.text, { today: '2026-12-03' });
  assert.equal(parsed.samples.filter((s) => s.type === 'weight').length, 1);
});

test('说明文档：六个类型键、「类型|开始时间|结束时间|数值|单位」格式都写在示例里', () => {
  const codeBlocks = extractCodeBlocks(docBlocks);
  const joined = codeBlocks.map((b) => b.text).join('\n');
  assert.ok(joined.includes('类型|开始时间|结束时间|数值|单位'));
  for (const key of HEALTH_TYPE_KEYS) {
    assert.ok(new RegExp(`${key}\\|`).test(joined), `示例或模板里缺少类型键 ${key}`);
  }
});

test('说明文档：标记为 health-sample 的示例都能被导入解析器完整识别（0 个坏行）并覆盖六种类型', () => {
  const samples = extractCodeBlocks(docBlocks).filter((b) => b.lang === 'health-sample');
  assert.ok(samples.length >= 2);
  const seen = new Set();
  for (const block of samples) {
    const parsed = parseHealthText(block.text, { today: '2026-12-03' });
    assert.deepEqual(parsed.bad, [], `示例里有坏行：${JSON.stringify(parsed.bad)}`);
    assert.ok(parsed.samples.length > 0);
    parsed.samples.forEach((s) => seen.add(s.type));
  }
  assert.deepEqual([...seen].sort(), [...HEALTH_TYPE_KEYS].sort());
});

test('说明文档：内置副本 health-guide.txt 与 docs/apple-health-shortcut.md 完全一致', () => {
  const embedded = fs.readFileSync(GUIDE_TXT_PATH, 'utf8').replace(/\r\n/g, '\n');
  assert.equal(
    embedded,
    docText,
    '内置说明与文档不一致：修改文档后请执行 cp apps/growth-desk/docs/apple-health-shortcut.md apps/growth-desk/src/modules/body/health-guide.txt'
  );
});
