import test from 'node:test';
import assert from 'node:assert/strict';
import sample from './fixtures/sample-plan.json' with {type:'json'};
import {validatePlanPack, planForDate, activePackForDate, sleepResult, stepsResult,
  lastDaysAdherence, diffPacks, planReviewStats} from '../src/core/plan-pack.js';
import {parseGymState} from '../src/core/gym.js';
const day = n => '2032-03-' + String(n).padStart(2,'0');
const record = (pack, importedAt='2032-03-02T10:00:00Z') => ({pack,periodStart:pack.period.start,periodEnd:pack.period.end,packVersion:pack.version,importedAt});
// 只保留计划包自己负责的部分：训练日程只以 openGym 为准
const withoutSchedule = () => {const p=structuredClone(sample);p.training={plan:'示例安排',rules:['按需休息']};return p;};
test('校验格式、缺字段、非法日历、重叠、时间和重点',()=>{
  assert.deepEqual(validatePlanPack(sample).errors,[]);
  for(const change of [p=>p.type='x',p=>delete p.diet,p=>p.targets.kcal='900',p=>p.period.end='2032-02-30',
    p=>p.period.start=day(18),p=>p.targets.proteinG.reverse(),p=>p.sleepRamp[0].bed='25:00',
    p=>p.sleepRamp[1].from=day(4),p=>p.focus.push('三','四')]){
    const p=structuredClone(sample);change(p);const r=validatePlanPack(p);assert.equal(r.ok,false);assert.match(r.errors.join(''),/[\u3400-\u9fff]/);
  }
});
test('训练日程不再要求也不校验：出现每周安排或按日期调整时照样通过，并提示去训练里改',()=>{
  const bare=structuredClone(sample);delete bare.training;
  assert.deepEqual(validatePlanPack(bare),{ok:true,pack:bare,errors:[],warnings:[]});
  assert.deepEqual(validatePlanPack(withoutSchedule()).warnings,[]);
  for(const change of [()=>{},p=>p.training.defaultWeek.mon='D9',p=>p.training.overrides.push(p.training.overrides[0]),
    p=>p.training.overrides[0].date=day(17),p=>p.training.overrides='每周四练',p=>delete p.training.overrides,p=>delete p.training.defaultWeek]){
    const p=structuredClone(sample);change(p);const r=validatePlanPack(p);
    assert.equal(r.ok,true,r.errors.join('；'));assert.equal(r.pack,p);
    assert.equal(r.warnings.length,1);assert.match(r.warnings[0],/训练日程请在训练里改/);
  }
  // 训练名称与规则仍是计划包的文字，照常校验
  for(const change of [p=>p.training.rules=['  '],p=>p.training.plan='',p=>p.training='每周四练']){
    const p=withoutSchedule();change(p);assert.equal(validatePlanPack(p).ok,false);
  }
});
test('日期闭区间、明早跨段和关键日期；逐日目标里没有训练安排',()=>{
 const p=planForDate(sample,day(4));assert.equal('training' in p,false);assert.deepEqual(p.sleep,{bed:'23:30',wake:'07:10'});
 assert.deepEqual(planForDate(withoutSchedule(),day(4)),p);
 assert.equal(p.milestonesSoon[0].daysLeft,6);assert.ok(planForDate(sample,day(1)));assert.ok(planForDate(sample,day(14)));assert.equal(planForDate(sample,day(15)),null);
});
test('日期版本优先，同版本较晚导入胜',()=>{
 const a=record(sample),b=record({...sample,version:day(2)},'2032-03-01T00:00:00Z'),c={...b,importedAt:a.importedAt};
 assert.equal(activePackForDate([b,a],day(1)),b);assert.equal(activePackForDate([b,c,a],day(1)),c);assert.equal(activePackForDate([a],day(15)),null);
});
test('同一天的多版：版本可在日期后加一个小写字母，按先后比较',()=>{
 for(const version of [day(2)+'a',day(2)+'b',day(2)+'z']) assert.equal(validatePlanPack({...sample,version}).ok,true,version);
 for(const version of [day(2)+'B',day(2)+'ab',day(2)+'-b',day(2)+' b','2032-02-30b',day(2).slice(0,7)+'b'])
   assert.deepEqual(validatePlanPack({...sample,version}).errors,['版本必须是 YYYY-MM-DD 日期，同一天的多版可在日期后加一个小写字母'],version);
 const [plain,b,c,next]=[day(2),day(2)+'b',day(2)+'c',day(3)].map(version=>record({...sample,version}));
 assert.equal(activePackForDate([c,b,plain],day(4)),c);assert.equal(activePackForDate([next,c,b],day(4)),next);
});
const logs=[{date:day(5),sleepTime:'00:20'},{date:day(4),sleepTime:'22:50'}], metrics=[{date:day(5),steps:0},{date:day(4),steps:5000}];
test('起床日查前夜，容许晚十五分钟，零步不是缺失',()=>{
 assert.deepEqual(sleepResult(logs[0],sample),{status:'missed',lateMinutes:50});
 assert.equal(sleepResult(logs[1],sample).status,'achieved');assert.equal(sleepResult({date:day(5),sleepTime:'23:45'},sample).status,'achieved');
 assert.equal(sleepResult(null,sample).status,'nodata');assert.equal(stepsResult(null,sample,day(4)).status,'nodata');
 assert.equal(stepsResult(0,sample,day(4)).status,'missed');assert.equal(stepsResult(4321,sample,day(4)).status,'achieved');
});
test('逐日、复盘统计排除缺失日；计划包不再提供计划训练次数',()=>{
 const args={records:[record(sample)],sleepLogs:logs,bodyMetrics:metrics,startKey:day(1),endKey:day(7)};
 const week=lastDaysAdherence(args);assert.equal(week.days.length,7);assert.equal(week.sleepRate,0.5);assert.equal(week.stepsRate,0.5);
 const stats=planReviewStats(args);assert.equal(stats.stepsAvg,2500);assert.equal(stats.plannedTrainingCount,null);
 assert.equal(stats.sleepRate,0.5);assert.equal(stats.sleepDays,2);assert.equal(stats.stepsDays,2);assert.equal(stats.stepsAchievedDays,1);assert.match(stats.targetsText,/4321/);
});
test('复盘的计划训练次数按 openGym 计算：传入 gymState 才有，没有 openGym 数据为 null，与计划包无关',()=>{
 const ex=[{id:'0001',sets:3,reps:10}];
 const S=parseGymState(JSON.stringify({routines:[{id:'A',name:'A 日',ex}],week:{1:['A'],5:['A']},dayPlan:{[day(5)]:'rest',[day(6)]:'A'}})).state;
 const base={records:[record(sample)],sleepLogs:[],bodyMetrics:[],startKey:day(1),endKey:day(7)};
 assert.equal(planReviewStats({...base,gymState:S,today:day(4)}).plannedTrainingCount,2); // 周一 A、周五改休息、周六改排 A
 assert.equal(planReviewStats({...base,records:[],gymState:S,today:day(4)}).plannedTrainingCount,2);
 assert.equal(planReviewStats({...base,gymState:null,today:day(4)}).plannedTrainingCount,null);
 assert.equal(planReviewStats({...base,gymState:parseGymState('').state,today:day(4)}).plannedTrainingCount,null);
});
test('换包首夜仍用前一晚的包；完全没数据不产生零达成率',()=>{
 const next=structuredClone(sample);next.period.start=day(5);next.version=day(5);next.training.overrides=[];
 next.sleepRamp=[{from:day(5),to:day(14),bed:'21:00',wake:'05:00'}];
 const args={records:[record(sample),record(next)],sleepLogs:[{date:day(5),sleepTime:'23:30'}],bodyMetrics:[],endKey:day(5)};
 const week=lastDaysAdherence(args);assert.equal(week.days.at(-1).sleep.status,'achieved');assert.equal(week.stepsRate,null);
 assert.equal(lastDaysAdherence({...args,sleepLogs:[]}).sleepRate,null);
 assert.equal(planForDate(sample,day(14)).sleep.wake,'07:10');
});
test('预览列出目标、作息、训练规则、重点与关键日期的新旧值',()=>{
 const p=structuredClone(sample);p.targets.kcal=1955;p.sleepRamp[0].bed='22:40';p.focus=['散步'];p.milestones=[];p.training.rules=['周三轻练'];
 const diff=diffPacks(sample,p).join('\n');for(const s of ['1888','1955','22:40','周三轻练','散步','检查示例计划'])assert.ok(diff.includes(s));assert.deepEqual(diffPacks(sample,sample),[]);
});
test('预览与详情不出现计划包里的训练日程；只改训练日程算没有变化',()=>{
 const p=structuredClone(sample);p.training.defaultWeek.mon='D4';p.training.overrides=[{date:day(9),day:'rest'}];
 assert.deepEqual(diffPacks(sample,p),[]);
 assert.deepEqual(diffPacks(withoutSchedule(),sample),[]);
 const detail=diffPacks(null,sample).join('\n');
 assert.doesNotMatch(detail,/每周训练|训练覆盖|D5|短练习|周一/);
 assert.match(detail,/训练规则：按需休息/);
});

test('计划外但有记录：记为 outside 并带实际值，不算没有数据，也不进达成率和「有数据天数」', () => {
  const records = [record(sample)];
  // 03-01 起床的那晚（02-29 夜里）不在计划里；02-29 的步数也在周期外
  const {days, sleepRate, stepsRate} = lastDaysAdherence({
    records,
    sleepLogs: [{date: day(1), sleepTime: '02:01'}, {date: day(2), sleepTime: '23:20'}],
    bodyMetrics: [{date: '2032-02-29', steps: 2970}, {date: day(1), steps: 5000}],
    endKey: day(2),
    today: day(2),
  });
  const byDate = Object.fromEntries(days.map((d) => [d.date, d]));
  assert.deepEqual(byDate[day(1)].sleep, {status: 'outside', sleepTime: '02:01'});
  assert.deepEqual(byDate['2032-02-29'].steps, {status: 'outside', steps: 2970});
  assert.equal(byDate[day(2)].sleep.status, 'achieved');
  assert.equal(byDate[day(1)].steps.status, 'achieved');
  assert.equal(byDate['2032-02-28'].steps.status, 'nodata');
  assert.equal(sleepRate, 1);
  assert.equal(stepsRate, 1);
  const stats = planReviewStats({records, sleepLogs: [{date: day(1), sleepTime: '02:01'}, {date: day(2), sleepTime: '23:20'}],
    bodyMetrics: [], startKey: day(1), endKey: day(2), gymState: null, today: day(2)});
  assert.equal(stats.sleepDays, 1);
});
