import test from 'node:test';
import assert from 'node:assert/strict';
import {createMemoryDB} from '../../../core/db.js';
import {exportBackup,importBackup,largePhotoBackup} from '../../../core/backup.js';
import {AI_API_KEY_SETTING} from '../../../core/ai-client.js';
import {savePhotoMeal,saveSelection} from '../eaten-store.js';
import {makeMeal} from '../logic.js';

const date='2026-12-07',now=date+'T03:00:00.000Z';
const photo='data:image/jpeg;base64,/9j/2Q==';
function setup(){
  let seq=0;const ctx={db:createMemoryDB(),date:{nowISO:()=>now},ids:{uid:p=>p+(++seq)}};
  const row=(name,kcal=120)=>makeMeal({source:'AI 估算',name,grams:100,amount:100,unit:'克',protein:10,kcal}, {date,mealType:'早餐',id:ctx.ids.uid('meal'),createdAt:now});
  return {ctx,db:ctx.db,row};
}
test('自动存与旧记录兼容：复拍去重、食物复用、校准值与压缩照片经 JSON 备份恢复，密钥不导出',async()=>{
  const {ctx,db,row}=setup();
  await db.put('settings',{key:AI_API_KEY_SETTING,value:'本地模拟密钥'});
  const first=row('示例豆腐');first.calibrated=true;
  const legacy=makeMeal({...first,name:'旧手记',source:'手动'},{date,mealType:'午餐',id:'legacy',createdAt:now});
  await db.put('meals',legacy);await db.put('foods',{id:'oldFood',name:'示例豆腐',note:'原标签'});
  await savePhotoMeal(ctx,[first],{name:'蒸豆腐',photo,calibrated:true});
  await savePhotoMeal(ctx,[row('示例豆腐',124)],{name:'第二次识别的餐名',photo:null});
  const [saved]=await db.getAll('mealTemplates');
  assert.equal(await db.count('mealTemplates'),1);assert.equal(await db.count('foods'),1);
  assert.equal((await db.get('foods','oldFood')).note,'原标签');
  assert.deepEqual([saved.name,saved.items[0].kcal,saved.items[0].foodId,saved.useCount,saved.calibrated,saved.photo],['蒸豆腐',120,'oldFood',2,true,photo]);
  const {json}=await exportBackup(db);assert.ok(!json.includes('本地模拟密钥'));
  const dest=createMemoryDB();assert.ok((await importBackup(dest,json,{mode:'replace'})).ok);
  assert.deepEqual(await dest.getAll('mealTemplates'),[saved]);assert.equal((await dest.get('meals','legacy')).source,'手动');
  assert.equal(largePhotoBackup([{photo:'a'.repeat(1024*1024)},{photo:'b'.repeat(1024*1024+1)}]),true);
});
test('离线多选拆分入账，一次更新使用，默认存新搭配；目标失效时不写半餐',async()=>{
  const {ctx,db,row}=setup();
  await savePhotoMeal(ctx,[row('示例豆腐'),row('示例米饭')],{name:'两样'});
  await savePhotoMeal(ctx,[row('示例鸡蛋')],{name:'鸡蛋'});
  const [a,b]=await db.getAll('mealTemplates');
  const entries=[{template:a,index:0,factor:0.5},{template:b,factor:2}];
  const opts={date,mealType:'午餐',saveNew:false};
  const saved=await saveSelection(ctx,entries,opts);
  assert.deepEqual(saved.map(r=>[r.name,r.protein]),[['示例豆腐',5],['示例鸡蛋',20]]);
  assert.equal(await db.count('mealTemplates'),2);
  await saveSelection(ctx,entries,{...opts,saveNew:true});assert.equal(await db.count('mealTemplates'),3);
  const before=await db.count('meals');await db.delete('mealTemplates',b.id);
  await assert.rejects(saveSelection(ctx,entries,opts),/已变更/);assert.equal(await db.count('meals'),before);
});
