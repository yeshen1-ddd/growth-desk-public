import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeGymState} from '../src/core/gym.js';
import {weeklyReview,sundayEvening,parseWeeklyGroups,weeklyValueNodes} from '../src/modules/growth/weekly.js';

test('窄栏仅把数值与单位组成不换行片段，不改原文及复制用的空格', () => {
 const str = '实际 3 次，达成 3/4 天，体重 -0.5 kg，专注 25 分钟';
 const nodes = weeklyValueNodes(str, (_tag, attrs, text) => ({...attrs,text}));
 assert.deepEqual(nodes.filter(n=>n.className).map(n=>n.text), ['3 次','3/4 天','-0.5 kg','25 分钟']);
 assert.equal(nodes.map(n=>n.text ?? n).join(''), str);
});

test('上海周界、上一周、跨年与缺数据',()=>{
 const now=Date.parse('2027-01-03T16:00:00Z');
 assert.equal(weeklyReview({},null,now).start,'2027-01-04');
 const w=weeklyReview({},null,now,true);
 assert.equal(w.start,'2026-12-28');assert.equal(w.end,'2027-01-03');
 assert.match(w.text,/缺少/);assert.doesNotMatch(w.text,/NaN|Infinity|undefined/);
 assert.equal(sundayEvening(now),false);
 assert.equal(sundayEvening(Date.parse('2027-01-03T10:00Z')),true);
 assert.equal(sundayEvening(Date.parse('2027-01-03T09:59Z')),false);
});

test('只算目标周：训练日去重、首末体重、饮食记录日、跨午夜睡眠、补剂与阶段推进',()=>{
 const date='2026-12-01', next='2026-12-02', now=Date.parse('2026-12-05T08:00Z');
 const gym=normalizeGymState({routines:[{id:'r',ex:[{id:'e'}]}],week:{2:'r',5:'r'},workouts:[
   {d:date,end:now},{d:date,end:now},{d:next}],bodyweight:[{d:date,w:60},{d:next,w:59}]});
 const w=weeklyReview({meals:[{date,protein:5,kcal:10},{date,protein:5,kcal:30},{date:next,protein:20,kcal:60},
  {date:'2026-12-07',protein:900,kcal:2000}],settings:{'diet.proteinMin':8,'diet.proteinMax':15},
  sleepLogs:[{date,sleepTime:'23:30',wakeTime:'07:30'},{date:next,sleepTime:'00:30',wakeTime:'08:30'}],
  supplements:[{id:'s',freqType:'trainingDay'}],supplementLogs:[{date,supplementId:'s',taken:true}],
  applications:[{history:[{date,status:'已投'},{date,status:'一面'},{date:next,status:'二面'}]}],
  focusSessions:[{date,status:'finished',actualMinutes:8},{date,status:'running'}],
  notes:[{createdAt:'2026-11-29T16:00:00Z'},{createdAt:'2026-11-29T15:59:00Z'}]},gym,now);
 for(const re of [/实际 2 次/,/50%（1\/2）/,/-1 kg/,/15 g/,/1.2 天在目标区间/,/50 kcal/,/00:00 入睡/,/100%/,/投递 1 份/,/岗位 1 个/,/8 分钟/,/记下 1 条/]) assert.match(w.text,re);

 const fullParsed = parseWeeklyGroups(w.lines);
 assert.equal(fullParsed.totalCount, 12);
 // 未传计划包时，有 3 项缺少计划包；训练达成只算一项。
 assert.equal(fullParsed.recordedCount, 9);
 assert.deepEqual(fullParsed.groups.map(g => g.title), ['计划与达成', '身体与训练', '饮食营养', '求职与成长']);
 assert.ok(fullParsed.groups.every(g => g.rows.every(r => !r.value.endsWith('。'))));

 const emptyParsed = parseWeeklyGroups(weeklyReview({}, null, now).lines);
 assert.equal(emptyParsed.recordedCount, 0);
 assert.match(emptyParsed.detailText, /还没有记录/);
 assert.ok(emptyParsed.groups.every(g => g.rows.every(r => r.muted)));
});

test('每周回顾「计划与达成」：本周未过日期不计实际缺项，切换上一周跨周计算计划与实际达成', () => {
 const pack = {
  type: 'growth-desk-plan-pack',
  version: '2026-11-23',
  period: { start: '2026-11-23', end: '2026-12-06' },
  targets: { proteinG: [100, 130], kcal: 2000, stepsMin: 6000, weightWeeklyChangeKg: [-0.3, 0.1] },
  sleepRamp: [{ from: '2026-11-23', to: '2026-12-06', bed: '23:00', wake: '07:00' }],
  training: { plan: '双周计划', defaultWeek: { mon: '旧D1' }, rules: ['量力而行'] },
  diet: { rules: ['少油'] },
  milestones: [{ date: '2026-12-05', title: '模拟笔试' }],
  focus: ['推进求职投递'],
 };
 const planPacks = [{ id: 'p1', packVersion: pack.version, periodStart: pack.period.start, periodEnd: pack.period.end, importedAt: '2026-11-23T01:00:00Z', pack }];
 const gym = normalizeGymState({
  routines: [{ id: 'r1', name: '推拉', ex: [{ id: 'e1' }] }],
  week: { 1: 'r1', 3: 'r1', 5: 'r1' },
  workouts: [
   { d: '2026-11-25', end: 1 },
   { d: '2026-11-27', end: 2 },
   { d: '2026-11-30', end: 3 },
  ],
 });
 const now = Date.parse('2026-12-02T12:00:00+08:00'); // 周三
 const data = {
  planPacks,
  sleepLogs: [
   { date: '2026-11-25', sleepTime: '22:50' },
   { date: '2026-12-01', sleepTime: '23:10' },
   { date: '2026-12-05', sleepTime: '02:00' }, // 本周周六（未来日期），不应提前计入本周已发生达成
  ],
  bodyMetrics: [
   { date: '2026-11-25', steps: 7000 },
   { date: '2026-11-26', steps: 5000 },
   { date: '2026-12-01', steps: 6400 },
   { date: '2026-12-06', steps: 100 }, // 本周周日（未来日期），不应计入
  ],
 };

 const cur = weeklyReview(data, gym, now, false);
 assert.equal(cur.start, '2026-11-30');
 assert.equal(cur.end, '2026-12-06');
 assert.match(cur.text, /计划目标：作息 23:00 上床 \/ 07:00 起床；步数下限 ≥ 6000 步；每周体重变化 -0.3 至 0.1 kg；关键日期：2026-12-05 模拟笔试；重点：推进求职投递。/);
 assert.match(cur.text, /睡眠达成：达成率 100%（达成 1\/1 天，可判定 1 天）。/);
 assert.match(cur.text, /步数达成：平均 6400 步，达成 1\/1 天（可判定 1 天）。/);
 const training = '训练达成：计划 3 次（按 openGym），实际 1 次；其中今天 1 次还没练；计划日完成率 33%（1/3）。';
 assert.deepEqual(cur.lines.filter(s => /^训练/.test(s)), [training]);
 assert.deepEqual(cur.text.split('\n').filter(s => /^训练/.test(s)), [training]);
 assert.doesNotMatch(cur.text, /旧D1/);

 const prev = weeklyReview(data, gym, now, true);
 assert.equal(prev.start, '2026-11-23');
 assert.equal(prev.end, '2026-11-29');
 assert.match(prev.text, /步数达成：平均 6000 步，达成 1\/2 天（可判定 2 天）。/);
 assert.match(prev.text, /训练达成：计划 3 次（按 openGym），实际 2 次；计划日完成率 67%（2\/3）。/);
});

test('一日多练和休息日加练只增加实际次数，无动作的模板不进计划日分母', () => {
 const now = Date.parse('2032-03-06T09:00:00+08:00');
 const gym = normalizeGymState({routines: [{id:'r',ex:[{id:'e'}]}, {id:'empty',ex:[]}],
  week: {1:'r',2:'empty',6:'r'}, workouts:[{d:'2032-03-01',end:1},{d:'2032-03-01',end:2},{d:'2032-03-02',end:3}]});
 assert.match(weeklyReview({},gym,now).text, /实际 3 次；其中今天 1 次还没练；计划日完成率 50%（1\/2）/);
 gym.week = {};
 assert.match(weeklyReview({},gym,now).text, /计划 0 次（按 openGym），实际 3 次；本周无计划日，无法计算完成率/);
});
