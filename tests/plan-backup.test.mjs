import test from 'node:test';
import assert from 'node:assert/strict';
import {createMemoryDB} from '../src/core/db.js';
import {savePlanPack} from '../src/core/plan-storage.js';
import {activePackForDate,planForDate} from '../src/core/plan-pack.js';
import {exportBackup,importBackup} from '../src/core/backup.js';
import sample from './fixtures/sample-plan.json' with {type:'json'};
test('全量备份往返保留计划历史、来源、导入时刻与逐日生效结果',async()=>{
 const db=createMemoryDB(),key=sample.period.start;
 await savePlanPack(db,sample,'file',key);
 await savePlanPack(db,{...sample,version:'2032-03-09',focus:['第二版示例']},'paste',key);
 const before=await db.getAll('planPacks');
 const goal=rows=>planForDate(activePackForDate(rows,key).pack,key);
 const {json}=await exportBackup(db);
 await db.clearAll();assert.equal(await db.count('planPacks'),0);
 assert.equal((await importBackup(db,json,{mode:'replace'})).ok,true);
 const after=await db.getAll('planPacks');assert.deepEqual(after,before);assert.deepEqual(goal(after),goal(before));
});
