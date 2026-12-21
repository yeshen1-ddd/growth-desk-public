import test from 'node:test';
import assert from 'node:assert/strict';
import {photoPrompt, parsePhotoReply, validatePhotoReply} from '../ai-prompts.js';
import {makeMeal} from '../logic.js';

const item = {name:'样本', grams:150, kcal:200, protein:20, carbs:25, fat:3, confidence:0.7, note:'用油未知'};
test('提示词要求纯 JSON、中国常见做法、不确定时降低可信度', () => {
  for (const term of ['只返回','中国常见','降低 confidence',...Object.keys(item)]) assert.ok(photoPrompt().includes(term));
});
test('模拟照片回复可预览、编辑、复核，再生成带来源的入账记录', () => {
  const parsed = parsePhotoReply('估算如下\n```json\n' + JSON.stringify([item]) + '\n```');
  assert.deepEqual(parsed, {ok:true, data:[item], errors:[], warnings:[]});
  const [edited] = validatePhotoReply([{...parsed.data[0], kcal:180}]).data;
  const meal = makeMeal({...edited, amount:edited.grams, unit:'克', source:'AI 估算'},
    {date:'2024-01-01',mealType:'午餐',id:'m1',createdAt:'2024-01-01T08:00:00Z'});
  assert.equal(meal.kcal, 180);
  assert.equal(meal.source, 'AI 估算');
  assert.equal(meal.confidence, 0.7);
});
test('逐项检查每个必填字段，坏批次不部分通过', () => {
  for (const key of Object.keys(item).filter(k => k !== 'note')) {
    const bad = {...item}; delete bad[key];
    const result = validatePhotoReply([item, bad]);
    assert.equal(result.ok, false);
    assert.equal(result.data, null);
    assert.match(result.errors[0], /第 2 项(「样本」)?：缺少/);
    assert.ok(result.errors[0].includes(key));
  }
});
test('备注漏写或为 null 时按空白处理，不整批拒收；非文字备注仍拒收', () => {
  const {note, ...noNote} = item;
  for (const row of [noNote, {...item, note: null}]) {
    const result = validatePhotoReply([row]);
    assert.equal(result.ok, true);
    assert.equal(result.data[0].note, '');
  }
  assert.match(validatePhotoReply([{...item, note: 3}]).errors[0], /备注应为文字/);
});
test('拒绝坏 JSON、非数组、空数组及类型/数值范围错误', () => {
  for (const text of ['[', '', '{}', '[]', '[null]']) assert.equal(parsePhotoReply(text).ok, false);
  for (const key of ['grams','kcal','protein','carbs','fat','confidence']) {
    for (const value of [-1,'20', null, Infinity, NaN]) assert.equal(validatePhotoReply([{...item,[key]:value}]).ok, false);
  }
  for (const bad of [{confidence:1.01},{grams:0},{note:true},{name:'  '}]) assert.equal(validatePhotoReply([{...item,...bad}]).ok,false);
  for (const confidence of [0,1]) assert.equal(validatePhotoReply([{...item,confidence}]).ok,true);
});
test('单项蛋白超过 200 克给复核警告，不截断数值（复核线已收紧到 150 克，见 ux.test.mjs）', () => {
  // 克数与热量按 201g 蛋白配平，只触发蛋白偏高这一条警告。
  const result = validatePhotoReply([{...item, grams:800, protein:201, carbs:0, fat:0, kcal:804}]);
  assert.equal(result.ok,true);
  assert.equal(result.data[0].protein,201);
  assert.deepEqual(result.errors, []);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /第 1 项「样本」：蛋白质 201g 偏高/);
});
