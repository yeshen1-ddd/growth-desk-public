import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryDB,createSettingsHelper } from '../src/core/db.js';
import { savePlanPack,syncPlanProtein } from '../src/core/plan-storage.js';
import p from './fixtures/sample-plan.json' with {type:'json'};
// 来源标记记「版本 + 目标值」
const sig=(pack,field)=>'v:'+pack.version+'|'+(field==='protein'?pack.targets.proteinG.join('-'):pack.targets.kcal);
test('只在生效包变化时写入饮食目标；未来版本不覆盖手动值',async()=>{
 const db=createMemoryDB(),s=createSettingsHelper(db),d=p.period.start;
 await savePlanPack(db,p,'paste',d);
 assert.equal(await s.get('diet.proteinMin'),65);assert.equal(await s.get('plan.appliedProteinFrom'),sig(p,'protein'));
 await s.set('diet.proteinMin',79);
 await savePlanPack(db,{...p,period:{...p.period,start:'2032-03-02'},training:{...p.training,overrides:[]},version:'2032-03-02'},'file',d);
 await syncPlanProtein(db,d);assert.equal(await s.get('diet.proteinMin'),79);
 await syncPlanProtein(db,'2032-03-02');assert.equal(await s.get('diet.proteinMin'),65);assert.equal(await s.get('diet.proteinMax'),87);
});
test('热量参考值跟着生效的计划包写入；同一版本内手动改的不被覆盖，换版本再写',async()=>{
 const db=createMemoryDB(),s=createSettingsHelper(db),d=p.period.start;
 await savePlanPack(db,p,'paste',d);
 assert.equal(await s.get('diet.kcalTarget'),p.targets.kcal);assert.equal(await s.get('plan.appliedKcalFrom'),sig(p,'kcal'));
 await s.set('diet.kcalTarget',1999);
 await syncPlanProtein(db,d);assert.equal(await s.get('diet.kcalTarget'),1999);
 const next={...p,version:p.version+'b',targets:{...p.targets,kcal:p.targets.kcal+100}};
 await savePlanPack(db,next,'file',d);
 assert.equal(await s.get('diet.kcalTarget'),p.targets.kcal+100);assert.equal(await s.get('plan.appliedKcalFrom'),sig(next,'kcal'));
});
test('同一份计划再确认导入一次：生成新记录，但不覆盖饮食设置里手改的蛋白和热量',async()=>{
 const db=createMemoryDB(),s=createSettingsHelper(db),d=p.period.start;
 const a=await savePlanPack(db,p,'paste',d);
 await s.set('diet.kcalTarget',1999);await s.set('diet.proteinMin',79);
 const b=await savePlanPack(db,p,'file',d);
 assert.notEqual(a.id,b.id);
 assert.equal(await s.get('diet.kcalTarget'),1999);assert.equal(await s.get('diet.proteinMin'),79);
 // 同一版本但改了目标值：按新目标重新写
 await savePlanPack(db,{...p,targets:{...p.targets,kcal:2100}},'paste',d);
 assert.equal(await s.get('diet.kcalTarget'),2100);assert.equal(await s.get('diet.proteinMin'),79);
});
test('旧标记存的是导入记录 ID：等于当前生效记录时只升级标记，不动手改过的目标',async()=>{
 const db=createMemoryDB(),s=createSettingsHelper(db),d=p.period.start;
 const a=await savePlanPack(db,p,'paste',d);
 await s.set('plan.appliedProteinFrom',a.id);await s.set('plan.appliedKcalFrom',a.id);
 await s.set('diet.proteinMin',79);await s.set('diet.kcalTarget',1999);
 await syncPlanProtein(db,d);
 assert.equal(await s.get('diet.proteinMin'),79);assert.equal(await s.get('diet.kcalTarget'),1999);
 assert.equal(await s.get('plan.appliedProteinFrom'),sig(p,'protein'));assert.equal(await s.get('plan.appliedKcalFrom'),sig(p,'kcal'));
 // 旧标记指向别的（已删除的）记录：说明生效计划换过，照常写入
 await s.set('plan.appliedKcalFrom','plan_old');
 await syncPlanProtein(db,d);
 assert.equal(await s.get('diet.kcalTarget'),p.targets.kcal);
});
test('老用户：蛋白已按当前版本同步过、还没有热量标记时，启动同步补写热量，不动手改过的蛋白',async()=>{
 const db=createMemoryDB(),s=createSettingsHelper(db),d=p.period.start;
 await savePlanPack(db,p,'paste',d);
 await db.delete('settings','plan.appliedKcalFrom');await s.set('diet.kcalTarget',null);await s.set('diet.proteinMin',80);
 await syncPlanProtein(db,d);
 assert.equal(await s.get('diet.kcalTarget'),p.targets.kcal);assert.equal(await s.get('diet.proteinMin'),80);
 assert.equal(await s.get('plan.appliedKcalFrom'),sig(p,'kcal'));
});
test('没有生效的计划包时清掉两个来源标记，饮食设置保持原样',async()=>{
 const db=createMemoryDB(),s=createSettingsHelper(db),d=p.period.start;
 await savePlanPack(db,p,'paste',d);
 await syncPlanProtein(db,'2001-01-01');
 assert.equal(await s.get('plan.appliedProteinFrom'),undefined);assert.equal(await s.get('plan.appliedKcalFrom'),undefined);
 assert.equal(await s.get('diet.kcalTarget'),p.targets.kcal);assert.equal(await s.get('diet.proteinMin'),65);
});
