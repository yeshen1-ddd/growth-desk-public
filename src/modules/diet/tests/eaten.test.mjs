import test from 'node:test';
import assert from 'node:assert/strict';
import { similarTemplate, rememberTemplate, mergeTemplates, sortedTemplates, portionItems, totals, fitImage, portionFactor } from '../eaten-logic.js';
import { inferMealType } from '../logic.js';

const item = {name:'米饭',source:'AI 估算',amount:120,unit:'克',grams:120,protein:3,kcal:150,carbs:null,fat:null};
const now = '2026-12-07T00:00:00.000Z', later = '2026-12-08T00:00:00.000Z';
const t = {id:'a',createdAt:now,name:'米饭碗',items:[item],useCount:2,lastUsedAt:now,calibrated:true};
test('重拍同名或各项营养接近：只更新使用，不覆盖校准值、名字与照片',()=>{
  const photo = {...t,id:'b',name:'另一餐',items:[{...item,kcal:158}],photo:'新照片',calibrated:false};
  assert.ok(similarTemplate(t,photo));
  assert.ok(similarTemplate({...t,name:'我的校准餐',recognizedName:'米饭碗',items:[{...item,kcal:270}]},{...photo,name:'米饭碗'}));
  assert.ok(similarTemplate(t,{...photo,name:t.name,items:[{...item,name:'面'}]}));
  assert.ok(!similarTemplate(t,{...photo,items:[{...item,kcal:245}]}));
  const saved=rememberTemplate([{...t,photo:'原照片'}],photo,later);
  assert.deepEqual([saved.id,saved.name,saved.photo,saved.items[0].kcal,saved.useCount,saved.lastUsedAt,saved.calibrated],['a','米饭碗','原照片',150,3,later,true]);
  const merged=mergeTemplates({...photo,useCount:4,lastUsedAt:later},t);
  assert.deepEqual([merged.id,merged.items[0].kcal,merged.calibrated,merged.useCount,merged.lastUsedAt],['b',150,true,6,later]);
});
test('排序可切换次数和时间，可搜菜名，旧组合没有计数或时间也可选',()=>{
  const b={...t,id:'b',name:'午饭',useCount:1,lastUsedAt:later};
  const old={id:'old',name:'旧组合',items:[item]};
  assert.deepEqual(sortedTemplates([old,b,t],'frequent','米饭').map(x=>x.id),['a','b','old']);
  assert.deepEqual(sortedTemplates([old,t,b],'recent').map(x=>x.id),['b','a','old']);
});
test('不同组合按份或自填克数可混搭；不把未知克重或可选营养误作零',()=>{
  const a=portionItems(t,0.5), b=portionItems(t,portionFactor(t,180));
  assert.deepEqual(totals([...a,...b]),{protein:6,kcal:300,grams:240});
  assert.equal(portionItems({...t,items:[{...item,calibrated:true},item]},1)[1].calibrated,false);
  assert.equal(a[0].amount,60);assert.equal(a[0].carbs,null);assert.equal(item.amount,120);
  assert.throws(()=>portionFactor({items:[{...item,grams:null}]},80));
  assert.throws(()=>portionItems(t,0));
});
test('缩略图等比缩小不放大，凌晨/自定义边界餐次',()=>{
  assert.deepEqual(fitImage(4032,3024),[320,240]);assert.deepEqual(fitImage(200,500),[128,320]);
  assert.deepEqual(fitImage(50,30),[50,30]);assert.throws(()=>fitImage(0,32));
  assert.equal(inferMealType('00:01'),'加餐');assert.equal(inferMealType('10:30',['05:00','10:30','16:30','20:30']),'午餐');
});

test('单品按次数与最近时间排序，按品牌搜索', async()=>{
  const { foodChoices } = await import('../eaten-logic.js');
  const foods=[{id:'a',name:'奶',brand:'示例',basis:'100g',servingGrams:250,kcal:60,protein:3},
    {id:'b',name:'面包',basis:'份',kcal:100,protein:4}];
  const rows=[{foodId:'a',createdAt:now},{foodId:'a',createdAt:now},{foodId:'b',createdAt:later}];
  assert.equal(foodChoices(foods,rows,'frequent')[0].items[0].kcal,150);
  assert.equal(foodChoices(foods,rows,'recent')[0].name,'面包');
  assert.deepEqual(foodChoices(foods,rows,'recent','示例').map(t=>t.name),['奶']);
});
