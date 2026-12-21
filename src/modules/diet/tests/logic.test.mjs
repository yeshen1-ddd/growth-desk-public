import test from 'node:test';
import assert from 'node:assert/strict';
import * as diet from '../logic.js';

const meta = {id: '样本', createdAt: '2024-02-29T12:00:00Z'};
const ctx = {...meta, date: '2024-02-29', mealType: '午餐'};
const food = {name: '样本饭', basis: '100g', servingGrams: 150, protein: 10, kcal: 100, carbs: 12, fat: 1};
const manual = {name: '手记', protein: 15, kcal: 200};
const target = {min: 10, max: 15};

test('每百克与每份基准均支持按克、按份和小数份换算', () => {
  const one = diet.calculatePortion(food, 1.5, '份');
  assert.deepEqual(one, {grams: 225, unit: '份', amount: 1.5, protein: 22.5, kcal: 225, carbs: 27, fat: 2.25});
  assert.equal(diet.calculatePortion(food, 225, '克').protein, one.protein);
  const serving = {...food, basis: '份', protein: 15};
  for (const [n, u] of [[225, '克'], [1.5, '份']]) assert.equal(diet.calculatePortion(serving, n, u).protein, one.protein);
});
test('缺少每份克重时同单位可记、跨单位不可换算', () => {
  const f = {...food, servingGrams: null};
  assert.equal(diet.calculatePortion(f, 80, '克').kcal, 80);
  assert.throws(() => diet.calculatePortion(f, 1, '份'), /每份克数/);
  assert.equal(diet.calculatePortion({...f, basis: '份'}, 2, '份').grams, null);
  assert.throws(() => diet.calculatePortion({...f, basis: '份'}, 100, '克'), /每份克数/);
});
test('份量与营养值拒绝无效输入', () => {
  for (const n of [null, -1, 0, '2', Infinity, NaN]) assert.throws(() => diet.calculatePortion(food, n, '克'));
  for (const f of [{basis: '杯'}, {protein: -1}, {servingGrams: 0}]) assert.throws(() => diet.calculatePortion({...food, ...f}, 1, '份'));
  assert.throws(() => diet.calculatePortion(food, 1, '杯'));
});
test('手记保留未知营养，元数据与本地日期有效', () => {
  const meal = diet.makeMeal(manual, ctx);
  assert.equal(meal.carbs, null);
  assert.equal(meal.updatedAt, meta.createdAt);
  for (const changes of [{id: ''}, {date: '2023-02-29'}, {mealType: '夜宵'}, {createdAt: '昨天'}])
    assert.throws(() => diet.makeMeal(manual, {...ctx, ...changes}));
});
test('每日分组、合计和趋势使用同一日键；未知不算零', () => {
  const a = diet.makeMeal(manual, ctx);
  const b = {...a, mealType: '晚餐', protein: 2, carbs: 4};
  const rows = [a, b, {...a, date: '2024-03-01'}];
  assert.deepEqual(diet.groupDay(rows, ctx.date), {早餐: [], 午餐: [a], 晚餐: [b], 加餐: []});
  assert.deepEqual(diet.summarizeDay(rows, ctx.date), {count: 2, protein: 17, kcal: 400, carbs: null, fat: null});
  assert.equal(diet.summarizeDay(rows, '2024-02-28').count, 0);
});
test('目标两端计入达标，超出不计，未设置不虚构目标', () => {
  for (const [n, state, color, remaining] of [[9, '不足', '黄色', 1], [10, '达标', '绿色', 0],
    [15, '达标', '绿色', 0], [16, '超出', '蓝色', 0]])
    assert.deepEqual(diet.proteinStatus(n, target), {state, color, remaining});
  assert.equal(diet.proteinStatus(5, null).remaining, null);
  for (const t of [{min: 15, max: 5}, {min: 0}, {min: -1, max: 10}]) assert.throws(() => diet.proteinStatus(5, t));
});
test('趋势跨闰日，包含起止，不计未记日或窗口外记录', () => {
  const a = diet.makeMeal(manual, ctx);
  const rows = [a, {...a, date: '2024-02-24', protein: 5}, {...a, date: '2024-02-24', protein: 5},
    {...a, date: '2024-03-01', protein: 16}, {...a, date: '2024-02-23'}, {...a, date: '2024-03-02'}];
  const trend = diet.dietTrend(rows, '2024-03-01', 7, target);
  assert.equal(trend.points[0].date, '2024-02-24');
  assert.equal(trend.points.at(-1).date, '2024-03-01');
  assert.equal(trend.recordedDays, 3);
  assert.equal(trend.achievedDays, 2);
  assert.ok(Math.abs(trend.averageKcal - 800/3) < 1e-10);
  for (const p of trend.points) assert.equal(p.protein, diet.summarizeDay(rows, p.date).protein);
  const empty = diet.dietTrend([], '2024-01-02', 30, {min: 0, max: 0});
  assert.equal(empty.points.length, 30);
  assert.equal(empty.points[0].date, '2023-12-04');
  assert.equal(empty.achievedDays, 0);
  assert.equal(empty.averageKcal, null);
});
test('小数蛋白合计在上限仍达标', () => {
  const rows = [0.1, 0.2].map(protein => diet.makeMeal({...manual, protein}, ctx));
  assert.equal(diet.dietTrend(rows, ctx.date, 7, {min: 0.3, max: 0.3}).achievedDays, 1);
});
test('餐次时间可调，跨午夜回到加餐，拒绝无序设置', () => {
  for (const [time, type] of [['00:00', '加餐'], ['06:00', '早餐'], ['11:00', '午餐'], ['17:00', '晚餐'], ['21:00', '加餐']])
    assert.equal(diet.inferMealType(time), type);
  assert.equal(diet.inferMealType('11:00', ['08:00','12:00','18:30','22:00']), '早餐');
  assert.throws(() => diet.inferMealType('24:00'));
  assert.throws(() => diet.inferMealType('11:00', ['12:00','11:00','18:00','21:00']));
});
test('最近七天按本地记录日去重，保留最近份量，不改变原数组', () => {
  const a = {...diet.makeMeal(manual, ctx), foodId: 'a'};
  const b = {...a, id: '多吃', amount: 2, createdAt: '2024-02-29T14:00:00Z'};
  const c = {...a, date: '2024-02-23', foodId: 'b'};
  const rows = Object.freeze([a,c,b,{...a,date:'2024-02-22',foodId:'c'},{...a,date:'2024-03-01',foodId:'d'}]);
  assert.deepEqual(diet.recentFoods(rows, ctx.date), [b,c]);
});
test('快照存为食物、组合后重新入账，营养与原份量保持一致', () => {
  const row = diet.makeMeal({...diet.calculatePortion(food, 1.5, '份'), name: food.name}, ctx);
  const saved = diet.foodFromMeal(row, meta);
  assert.equal(saved.servingGrams, 150);
  assert.equal(diet.calculatePortion(saved, 1.5, '份').kcal, row.kcal);
  const template = diet.makeTemplate('午餐组合', [row, manual], meta);
  const copy = diet.expandTemplate(template, {...ctx, date:'2024-03-02'}, ['1','2']);
  row.kcal = 0;
  assert.equal(copy[0].kcal, 225);
  assert.equal(copy[1].date, '2024-03-02');
  assert.deepEqual(copy.map(r => r.id), ['1','2']);
  assert.throws(() => diet.expandTemplate(template, ctx, ['1','1']));
  assert.throws(() => diet.makeTemplate('空', [], meta));
});
test('搜索匹配食物名及品牌，忽略大小写与首尾空格', () => {
  const branded = {...food, brand: 'ABC'};
  assert.deepEqual(diet.searchFoods([food, branded], ' ab '), [branded]);
  assert.equal(diet.searchFoods([food, branded], '饭').length, 2);
});
test('食物档案保留备注与营养基准，不猜测品牌、辣度', () => {
  const saved = diet.makeFood({...food, note:'参考值，按包装修改'}, meta);
  assert.equal(saved.note, '参考值，按包装修改');
  assert.equal(saved.spice, '未知');
  assert.equal(saved.brand, '');
  assert.throws(() => diet.makeFood({...food, servingGrams:0}, meta));
});
test('今日卡片区分空白、未设置目标和有目标的记录', () => {
  assert.match(diet.todayMessage({count:0,protein:0}, target), /随手/);
  assert.equal(diet.todayMessage({count:1,protein:6}, target), '蛋白还差 4g');
  assert.equal(diet.todayMessage({count:1,protein:6}, null), '已记录蛋白 6g');
  assert.match(diet.todayMessage({count:1,protein:16}, target), /超过/);
});
