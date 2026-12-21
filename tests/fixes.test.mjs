import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as g from '../src/modules/growth/logic.js';
import growth from '../src/modules/growth/index.js';
import {addDays} from '../src/core/date.js';
import * as b from '../src/modules/body/logic.js';
import * as body from '../src/modules/body/index.js';
import * as diet from '../src/modules/diet/entry.js';
import {foodFromMeal} from '../src/modules/diet/logic.js';
import {settings as dietSettings} from '../src/modules/diet/controls.js';
import {parseCompanyImport} from '../src/modules/career/logic.js';
import {validateJdReport} from '../src/modules/career/ai-prompts.js';
import {createMemoryDB} from '../src/core/db.js';
import {createBackupPayload,validateBackupPayload,importBackup} from '../src/core/backup.js';

const a='2026-11-01', end='2026-11-07', next='2026-11-09';
test('建议9 无效数字和零上限不会覆盖设置，错误标签使用中文',async()=>{
  const db=createMemoryDB(), {ctx,buttons,fields}=form(db);
  ctx.settings={getAll:async()=>({'diet.proteinMin':0,'diet.proteinMax':120})};
  const make=ctx.ui.field, inputs={};
  ctx.ui.field=o=>{const f=make(o);inputs[o.label]=f.input;f.input.validity={badInput:false};return f;};
  await dietSettings(ctx.ui.el(),ctx);
  inputs['热量参考值（千卡）'].validity.badInput=true;
  await assert.rejects(buttons['保存饮食设置'](),/有效数字/);
  inputs['热量参考值（千卡）'].validity.badInput=false;
  fields['蛋白目标上限（克）']=0;
  await assert.rejects(buttons['保存饮食设置'](),/上限/);
  assert.equal(await db.count('settings'),0);
  assert.match(parseCompanyImport('[{"name":"样例"}]').errors[0],/行业/);
});
function form(db) {
  const fields={}, buttons={};
  const el=()=>({append(){},appendChild(){},replaceChildren(){},classList:{remove(){},add(){}}});
  const ui={el,badge:el,card:el,segmented:el,field(o){fields[o.label]=o.value??null;return {el:el(),input:{addEventListener(){}},setError(){},getValue:()=>fields[o.label]};},
    button(o){buttons[o.text]=o.onClick;return el();},openSheet:()=>({close(){}})};
  ui.saveButton=o=>ui.button(o); ui.saveMorph=async(b,task)=>{await task?.();};
  return {fields,buttons,ctx:{ui,db,date:{todayKey:()=>a,nowISO:()=>a+'T00:00:00Z'},navigate(){},toast(msg){throw Error(msg);}}};
}
test('饮食1 编辑两份为一份，记录与每份营养使用同一快照',async()=>{
  const db=createMemoryDB(), {ctx,fields,buttons}=form(db);
  const old=await db.put('meals',{id:'m',date:a,name:'样例',amount:2,unit:'份',grams:100,kcal:150,protein:12});
  ctx.date.nowISO=()=>new Date().toISOString();
  diet.editMeal(ctx,a,'早餐',old);
  assert.equal(fields['实际份量'],2);
  Object.assign(fields,{'实际份量':1,'实际总克数':50,'蛋白质（克）':6});
  await buttons['保存记录']();
  const meal=await db.get('meals','m');assert.equal(meal.amount,1);
  const food=foodFromMeal(meal,meal);assert.equal(food.servingGrams,50);assert.equal(food.protein,6);assert.equal(food.kcal,75);
});
test('饮食1 仅手改营养转手记，不沿用失效的食物份量',async()=>{
  const db=createMemoryDB(), {ctx,fields,buttons}=form(db);
  const old=await db.put('meals',{id:'旧记录',name:'测试鸡蛋',date:a,amount:2,unit:'份',grams:100,foodId:'鸡蛋',source:'食物库',protein:12.6,kcal:155});
  ctx.date.nowISO=()=>new Date().toISOString();
  diet.editMeal(ctx,a,'早餐',old);
  Object.assign(fields,{'蛋白质（克）':6.3,'热量（千卡）':77.5});
  await buttons['保存记录']();
  const meal=await db.get('meals',old.id);
  assert.deepEqual([meal.amount,meal.unit,meal.grams,meal.foodId,meal.source],[null,null,null,null,'手动']);
  assert.equal(foodFromMeal(meal,meal).protein,6.3);
});
test('饮食1 仅将两份改为一份，按原记录比例换算总克数与营养',async()=>{
  const db=createMemoryDB(), {ctx,fields,buttons}=form(db);
  const old=await db.put('meals',{id:'旧记录',name:'测试鸡蛋',date:a,amount:2,unit:'份',grams:100,protein:12.6,kcal:155});
  ctx.date.nowISO=()=>new Date().toISOString();
  diet.editMeal(ctx,a,'早餐',old);
  fields['实际份量']=1;
  await buttons['保存记录']();
  const meal=await db.get('meals',old.id);
  assert.deepEqual([meal.amount,meal.grams,meal.protein,meal.kcal],[1,50,6.3,77.5]);
});
test('B2 旧日期主键改期后再次快称不丢历史',async()=>{
  const db=createMemoryDB(), old=await db.put('bodyMetrics',{id:'bm_'+a,date:a,weight:69,note:'保留'});
  await db.put('bodyMetrics',{...old,date:end}); await db.put('bodyMetrics',b.mergeQuickWeightRecord(null,70,a));
  assert.equal((await db.get('bodyMetrics',old.id)).note,'保留');assert.equal(await db.count('bodyMetrics'),2);
});
test('B2 睡眠旧主键可改期，新日期冲突拒写',async()=>{
  const db=createMemoryDB(),old=await db.put('sleepLogs',{id:'sleep_'+a,date:a,sleepTime:'23:00',wakeTime:'07:00'});
  const {ctx,fields,buttons}=form(db);
  ctx.toast=()=>{};
  body.openSleepFormSheet(ctx,old);
  fields['起床日期']=end;
  await buttons['保存修改']();
  body.openSleepFormSheet(ctx,null);
  Object.assign(fields,{'入睡时间':'23:30','起床时间':'07:00'});
  await buttons['保存睡眠记录']();
  const updated=await db.get('sleepLogs',old.id);
  assert.deepEqual([await db.count('sleepLogs'),updated.date,updated.sleepTime],[2,end,'23:00']);
  await assert.rejects(b.saveSleepRecord(db,updated,{date:a}),/已有/);
  assert.equal((await db.get('sleepLogs',old.id)).date,end);
});
test('B3 随手记跨日留页，按提交日保存且保留原输入',async()=>{
  const db=createMemoryDB(), {ctx,fields,buttons}=form(db);
  ctx.ui.emptyState=ctx.ui.el;
  ctx.toast=()=>{};
  await growth.routes.find(r=>r.path==='/growth/notes').render(ctx.ui.el(),ctx);
  fields['一句话随手记']='昨晚开始写';
  ctx.date.todayKey=()=>next;
  await buttons['记下来']();
  const [note]=await db.getAll('notes');
  assert.deepEqual([note.date,note.content],[next,'昨晚开始写']);
});

test('B4 期末待回填与次期回填分别归档',()=>{
  const rows=[{date:a,dueDate:end,reviewedDate:next,reasonValidity:'成立'}];
  const x=g.summarizeDecisionsInPeriod(rows,a,end), y=g.summarizeDecisionsInPeriod(rows,next,next);
  assert.deepEqual([x.createdCount,x.reviewedCount,x.dueUnreviewedCount,x.validityRate],[1,0,1,null]);
  assert.deepEqual([y.createdCount,y.reviewedCount,y.dueUnreviewedCount],[0,1,0]);
});
test('B5 首次进面不计入投递周或二面周',()=>{
  const data={applications:[{status:'二面',history:[{status:'已投',date:a},{status:'一面',date:next},{status:'二面',date:'2026-11-17'}]}]};
  assert.deepEqual([a,next,'2026-11-17'].map(d=>g.summarizeCrossModuleData(data,d,d).career.interviewCount),[0,1,0]);
  const directOffer={applications:[{status:'Offer',history:[{status:'已投',date:a},{status:'Offer',date:next}]}]};
  assert.equal(g.summarizeCrossModuleData(directOffer,next,next).career.interviewCount,0);
});
test('B6 浮点上限与零下限均达标',()=>{
  const data={settings:{'diet.proteinMin':0,'diet.proteinMax':100},meals:[24.6,39.7,35.7].map(protein=>({date:a,protein})).concat({date:end,protein:0})};
  assert.equal(g.summarizeCrossModuleData(data,a,end).diet.hitDays,2);
  assert.equal(g.summarizeCrossModuleData({...data,settings:{'diet.proteinMin':80,'diet.proteinMax':100}},a,a).diet.hitDays,1);
});
test('B7 回填前后分钟与分心不变，未知不进入完成率',()=>{
  const started=g.createFocusSessionRecord({date:a,mainTask:'读书',firstStep:'翻开书',doneCriteria:'读一页',plannedMinutes:15,nowMs:1000});
  const row=g.settleFocusSession({...started,distractions:['消息']},1000+16*60000);
  for(const [s,rate,n] of [[row,null,1],[g.finalizeFocusSession(row,{completed:true}),100,0]]) {
    const x=g.summarizeFocusInPeriod([s],a,end);
    assert.deepEqual([x.totalMinutes,x.totalDistractions,x.completionRate,x.pendingCount],[15,1,rate,n]);
  }
});
test('B8 两张旧表单同时保存得到连续不同编号',async()=>{
  const db=createMemoryDB();await db.put('decisions',{code:'D1',seq:1});
  const save=[];
  for(let i=0;i<2;i++) {
    const {ctx,fields,buttons}=form(db);
    ctx.date.addDays=addDays;
    ctx.toast=()=>{};
    await growth.routes.find(r=>r.path==='/growth/decisions').render(ctx.ui.el(),ctx);
    buttons['＋ 新建决策（D2）']();
    Object.assign(fields,{'选项':'甲或乙','我的倾向':'甲','理由':'测试'});
    save.push(Object.entries(buttons).find(([label])=>label.startsWith('保存决策'))[1]);
  }
  await Promise.all(save.map(submit=>submit()));
  assert.deepEqual((await db.getAll('decisions')).map(x=>x.code).sort(),['D1','D2','D3']);
});
test('B9 备份拒绝错误星期，旧行仍可显示',async()=>{
  const row={id:'bad',freqType:'weekdays',weekdays:'4'};
  const x=validateBackupPayload(createBackupPayload({supplements:[row]}));
  assert.match(x.errors.join(' '),/supplements.*bad.*weekdays/);assert.doesNotThrow(()=>b.formatSupplementRule(row));
  const db=createMemoryDB();
  const keep=await db.put('notes',{content:'原库保留'});
  assert.equal((await importBackup(db,createBackupPayload({supplements:[row]}),{mode:'replace'})).ok,false);
  assert.deepEqual(await db.get('notes',keep.id),keep);
});
test('B10 分段按钮、星期网格保留44像素点击区',()=>{
  const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
  assert.match(read('../src/ui/styles.css'),/\.gd-segmented-btn\s*\{[^}]*min-height: var\(--touch-min\)/);
  assert.match(read('../src/modules/body/index.js'),/\.body-weekday-grid\s*\{[^}]*minmax\(44px/);
});
test('B11 未填睡眠不写入，旧时间回显',async()=>{
  const db=createMemoryDB(),{ctx,fields,buttons}=form(db);
  ctx.toast=()=>{};
  body.openSleepFormSheet(ctx,null);
  await buttons['保存睡眠记录']();assert.equal(await db.count('sleepLogs'),0);
  body.openSleepFormSheet(ctx,{id:'old',date:end,sleepTime:'22:30',wakeTime:'06:00'});assert.equal(fields['入睡时间'],'22:30');assert.equal(fields['起床时间'],'06:00');
});
test('建议：今日卡按到点时间显示待反馈，渲染不写库',async()=>{
  const db=createMemoryDB(), {ctx}=form(db);
  const row=await db.put('focusSessions',g.createFocusSessionRecord({date:a,mainTask:'读书',firstStep:'翻开书',doneCriteria:'读一页',plannedMinutes:15,nowMs:Date.now()-16*60000}));
  assert.match((await growth.todayCards(ctx)).find(c=>c.id==='growth-active-focus').title,/待记反馈/);
  assert.equal((await db.get('focusSessions',row.id)).status,'running');
});
test('建议：引用允许排版差异，不允许纯标点或虚构',()=>{
  const check=(evidence,resume='负责接口，编写测试')=>validateJdReport({matchScore:5,verdict:'投',matches:[{point:'项目',evidence}],hardRequirements:[],gaps:[],resumeEdits:[],interviewQuestions:[]},resume).ok;
  assert.equal(check('负责接口,\n编写测试'),true);assert.equal(check('，'),false);assert.equal(check('带领团队'),false);
  assert.equal(check('将耗时降至15秒','将耗时降至1.5秒'),false);
});
