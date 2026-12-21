import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReply, extractJsonFromReply, openAIBridgeSheet } from '../src/core/ai-bridge.js';

const DIET_DEMO_SCHEMA = {
  type: 'array',
  minItems: 1,
  items: {
    type: 'object',
    required: ['name', 'grams', 'kcal', 'protein'],
    properties: {
      name: { type: 'string', label: '食物名', nonEmpty: true },
      grams: { type: 'number', label: '克数', min: 1, max: 3000 },
      kcal: { type: 'number', label: '热量', min: 0, max: 5000 },
      protein: { type: 'number', label: '蛋白质', min: 0, max: 500, warnMax: 200 },
      confidence: { type: 'number', label: '置信度', min: 0, max: 1 },
    },
  },
};

test('AI 回复解析：提取 ```json 代码块及带前后寒暄说明的正文 JSON', () => {
  const withCodeBlock = `
我已经根据你上传的午餐照片按中式家常做法估算好了：

\`\`\`json
[
  {
    "name": "白灼基围虾（去壳）",
    "grams": 120,
    "kcal": 115,
    "protein": 24,
    "confidence": 0.85,
    "note": "约10只中等大小"
  }
]
\`\`\`

如果米饭没吃完可以自行调低克数！
`;

  const res1 = parseReply(withCodeBlock, DIET_DEMO_SCHEMA);
  assert.equal(res1.ok, true);
  assert.equal(res1.data.length, 1);
  assert.equal(res1.data[0].protein, 24);

  // 无代码块、正文中夹杂括号与引号的 JSON 对象
  const inlineText = `分析完成！结果如下：{"verdict":"投","reason":"匹配度高（含 {Java/Spring} 经验）","score":8.5} 祝面试顺利！`;
  const extracted = extractJsonFromReply(inlineText);
  assert.equal(extracted.found, true);
  assert.equal(extracted.source, 'inline');

  const res2 = parseReply(inlineText, {
    type: 'object',
    required: ['verdict', 'score'],
    properties: {
      verdict: { type: 'string', enum: ['投', '改完简历再投', '不建议投'] },
      score: { type: 'number', min: 0, max: 10 },
    },
  });
  assert.equal(res2.ok, true);
  assert.equal(res2.data.verdict, '投');
  assert.equal(res2.data.score, 8.5);
});

test('AI 回复解析：拒绝空文本、无 JSON 回复与语法损坏的坏 JSON 并给出中文错误', () => {
  const emptyRes = parseReply('   ', DIET_DEMO_SCHEMA);
  assert.equal(emptyRes.ok, false);
  assert.match(emptyRes.errors[0], /请先粘贴/);

  const noJsonRes = parseReply('抱歉，这张照片太模糊了，我看不清是什么食物。', DIET_DEMO_SCHEMA);
  assert.equal(noJsonRes.ok, false);
  assert.match(noJsonRes.errors[0], /未在回复中找到 JSON/);

  const brokenJsonRes = parseReply('```json\n[{"name": "鸡蛋", "grams": 50, "kcal": }]\n```', DIET_DEMO_SCHEMA);
  assert.equal(brokenJsonRes.ok, false);
  assert.match(brokenJsonRes.errors[0], /JSON 语法解析失败/);
});

test('AI 回复校验：拦截缺失必填字段、类型错误、越界负数，并支持异常大数值警告', () => {
  // 缺少 protein、grams 为负数、confidence > 1
  const invalidReply = JSON.stringify([
    {
      name: '卤牛肉',
      grams: -50,
      kcal: '三百',
      confidence: 1.4,
    },
  ]);

  const bad = parseReply(invalidReply, DIET_DEMO_SCHEMA);
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => e.includes('缺少必填字段「protein（蛋白质）」')));
  assert.ok(bad.errors.some((e) => e.includes('不能小于 1')));
  assert.ok(bad.errors.some((e) => e.includes('类型不匹配')));
  assert.ok(bad.errors.some((e) => e.includes('不能大于 1')));

  // 合法但单项蛋白超过 200g，触发 warnMax 黄色核对警告且 ok 仍为 true
  const highProteinReply = JSON.stringify([
    { name: '整桶蛋白粉误填', grams: 300, kcal: 1200, protein: 240, confidence: 0.9 },
  ]);
  const warnRes = parseReply(highProteinReply, DIET_DEMO_SCHEMA);
  assert.equal(warnRes.ok, true);
  assert.equal(warnRes.warnings.length, 1);
  assert.match(warnRes.warnings[0], /数值偏高/);
});

test('桥接面板（任务53d 第13条）：警告行用「• 」列表符、不用「⚠」字符当图标，轻重靠 is-warn 底色', () => {
  // 最小伪 DOM：只够面板建出节点、触发一次粘贴解析
  class FakeNode {
    constructor() {
      this.children = [];
      this.className = '';
      this.textContent = '';
      this.listeners = {};
      this.classList = { add() {}, remove() {} };
    }
    append(...xs) { this.children.push(...xs); }
    appendChild(x) { this.children.push(x); return x; }
    replaceChildren(...xs) { this.children = xs; }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  }
  const all = (n) => [n, ...(n.children || []).flatMap(all)];
  const prevDocument = globalThis.document;
  globalThis.document = { createElement: () => new FakeNode() };
  try {
    const ui = { button: (o) => Object.assign(new FakeNode(), { textContent: o.text }), openSheet: (o) => ({ ...o, close() {} }) };
    const sheet = openAIBridgeSheet({ validator: DIET_DEMO_SCHEMA, renderPreview: () => {} }, { ui });
    const nodes = all(sheet.content);
    const reply = nodes.find((n) => n.className.includes('ai-reply-box'));
    reply.value = JSON.stringify([{ name: '整桶蛋白粉误填', grams: 300, kcal: 1200, protein: 240 }]);
    reply.listeners.input.forEach((fn) => fn());
    const status = nodes.find((n) => n.className.startsWith('ai-status-box'));
    assert.equal(status.className, 'ai-status-box is-warn');
    assert.equal(status.children.length, 1);
    assert.match(status.children[0].textContent, /^• .*数值偏高/);
    assert.equal(status.children.some((c) => c.textContent.includes('⚠')), false);
  } finally {
    globalThis.document = prevDocument;
  }
});
