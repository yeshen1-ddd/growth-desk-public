// 任务75 代码审查：每个确认的问题一条会先失败的测试，修复后通过。
import test from 'node:test';
import assert from 'node:assert/strict';
import sample from './fixtures/sample-plan.json' with {type:'json'};
import {createMemoryDB} from '../src/core/db.js';
import {validateBackupPayload} from '../src/core/backup.js';
import {syncPlanProtein} from '../src/core/plan-storage.js';
import {activePackForDate, lastDaysAdherence, planReviewStats, resultText} from '../src/core/plan-pack.js';

const day = n => '2032-03-' + String(n).padStart(2,'0');
const record = (pack, id='plan_good', importedAt='2032-03-02T10:00:00Z') =>
  ({id,pack,periodStart:pack.period.start,periodEnd:pack.period.end,packVersion:pack.version,importedAt,source:'file'});
// 只有外壳、没有计划内容的记录（例如手改过的备份文件）
const broken = {id:'plan_broken',periodStart:day(1),periodEnd:day(14),packVersion:'2032-03-09',importedAt:'2032-03-03T10:00:00Z',source:'file'};
const backupWith = rows => ({app:'growth-desk',schemaVersion:2,exportedAt:'2032-03-05T00:00:00Z',stores:{planPacks:rows}});

test('问题1：备份里内容残缺的计划包记录不能导入（否则启动时同步蛋白目标抛错，应用打不开）',()=>{
  const bad=validateBackupPayload(backupWith([broken]));
  assert.equal(bad.ok,false);
  assert.match(bad.errors.join(''),/planPacks.*plan_broken/);
  const mismatch=validateBackupPayload(backupWith([{...record(sample),periodEnd:day(20)}]));
  assert.equal(mismatch.ok,false);
  assert.equal(validateBackupPayload(backupWith([record(sample)])).ok,true);
});

test('问题1：库里已有残缺的计划包记录时，取生效计划跳过它，启动同步不抛错',async()=>{
  assert.equal(activePackForDate([record(sample),broken],day(5))?.id,'plan_good');
  assert.equal(activePackForDate([broken],day(5)),null);
  const db=createMemoryDB();
  await db.putMany('planPacks',[record(sample),broken]);
  const active=await syncPlanProtein(db,day(5));
  assert.equal(active?.id,'plan_good');
  assert.equal((await db.get('settings','diet.proteinMin'))?.value,sample.targets.proteinG[0]);
});

test('问题2：今天的步数还在累计，没到目标不算「未达成」，也不进达成率和复盘步数统计',()=>{
  const today=day(5), stepsMin=sample.targets.stepsMin;
  const bodyMetrics=[{date:day(4),steps:stepsMin+1},{date:today,steps:100}];
  const args={records:[record(sample)],sleepLogs:[],bodyMetrics,endKey:today,today};
  const {days,stepsRate}=lastDaysAdherence(args);
  assert.equal(days[6].steps.status,'running');
  assert.equal(resultText(days[6].steps),'还没走完');
  assert.equal(days[5].steps.status,'achieved');
  assert.equal(stepsRate,1);
  const stats=planReviewStats({...args,startKey:day(1),endKey:today});
  assert.equal(stats.stepsDays,1);
  assert.equal(stats.stepsAchievedDays,1);
  assert.equal(stats.stepsAvg,stepsMin+1);
  // 今天已经达标就照常算达成
  const done=lastDaysAdherence({...args,bodyMetrics:[{date:today,steps:stepsMin}]});
  assert.equal(done.days[6].steps.status,'achieved');
  assert.equal(done.stepsRate,1);
  // 不是今天的日子照旧：没到目标就是未达成
  const past=lastDaysAdherence({...args,today:day(6)});
  assert.equal(past.days[6].steps.status,'missed');
});