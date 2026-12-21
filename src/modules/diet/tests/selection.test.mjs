import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryDB } from '../../../core/db.js';
import { saveSelection } from '../eaten-store.js';
import { changePart, resize, quantity, initialItems, changed, describeChanges } from '../portions.js';
import { adjustPrompt } from '../ai-prompts.js';

const egg={name:'水煮蛋',unit:'克',amount:100,grams:100,kcal:144,protein:12.56,carbs:0.72,fat:9.5};
const rice={name:'米饭',unit:'份',amount:1,grams:150,kcal:174,protein:4,carbs:null,fat:null};
const now='2026-12-10T08:00:00.000Z', later='2026-12-11T08:00:00.000Z';
const opts={date:'2026-12-11',mealType:'午餐'};
async function setup() {
  let n=0;
  const ctx={db:createMemoryDB(),date:{nowISO:()=>later},ids:{uid:()=>String(++n)}};
  const t={id:'a',createdAt:now,updatedAt:now,name:'搭配甲',items:[egg,rice]};
  const b={...t,id:'b',name:'搭配乙',items:[rice]};
  await ctx.db.changeRecords([],['mealTemplates'],()=>({put:{mealTemplates:[t,b]}}));
  return {ctx,t,b};
}
test('克数识别个数，换部位保留数量，份和克互换，未知值仍未知',()=>{
  assert.equal(quantity(egg),2);
  const white=changePart(egg,'只吃蛋白');
  assert.deepEqual([white.name,white.amount,white.grams,white.protein,white.kcal,white.carbs,white.fat],['鸡蛋白',2,66,7.2,34,0.48,0.12]);
  assert.equal(changePart(white,'只吃蛋黄').grams,34);
  assert.equal(changePart(white,'整个').fat,9.5);
  assert.equal(resize(white,3).grams,99);
  assert.equal(resize(rice,75,true).kcal,87);
  assert.equal(resize(rice,0.5).fat,null);
  assert.equal(resize({...rice,grams:null},2).grams,null);
  assert.throws(()=>resize(rice,0));
  assert.equal(changed([rice],[{...rice}]),false);
});
test('多组合与单品原子入账，默认保留原组合，记住上次同一项份量；显式更新才换部位',async()=>{
  const {ctx,t,b}=await setup();
  const items=[changePart(egg,'只吃蛋白'),resize(rice,0.5)];
  const single={food:{id:'f'},items:[rice]};
  const rows=await saveSelection(ctx,[{template:t,items},{template:b,items:b.items},{template:single,items:[rice]}],opts);
  assert.deepEqual(rows.map(x=>x.kcal),[34,87,174,174]);
  const fresh=await ctx.db.get('mealTemplates','a');
  assert.deepEqual(fresh.items,t.items);
  assert.equal(initialItems(fresh)[1].grams,75);
  await saveSelection(ctx,[{template:fresh,items,update:true}],opts);
  assert.equal((await ctx.db.get('mealTemplates','a')).items[0].name,'鸡蛋白');
  assert.equal((await saveSelection(ctx,[{template:single,items:[rice]}],opts)).length,1);
  assert.equal(await ctx.db.count('mealTemplates'),2);
});
test('刚改过的组合按编号与更新时间核对，属性顺序无关，版本冲突不写半餐',async()=>{
  const {ctx,t,b}=await setup();
  await ctx.db.put('mealTemplates',{...t,name:'新名字',items:[rice]});
  const fresh=await ctx.db.get('mealTemplates',t.id);
  await assert.rejects(saveSelection(ctx,[{template:b,items:[rice]},{template:t,items:[egg]}],opts),/已变更/);
  assert.equal(await ctx.db.count('meals'),0);
  const reordered={...fresh,items:[{protein:4,...rice}]};
  const [row]=await saveSelection(ctx,[{template:reordered,items:[rice]}],opts);
  assert.equal(row.kcal,174);
});
test('调整提示仅带本餐食物份量与营养，不带编号照片备注；核对时区分增删改',()=>{
  const prompt=adjustPrompt('饭只吃了一半',[{...rice,foodId:'私密编号',photo:'私密照片',note:'私密备注'}]);
  assert.ok(prompt.includes('米饭') && prompt.includes('150') && !prompt.includes('私密'));
  assert.match(describeChanges([egg,rice],[resize(rice,0.5)]).join(' '),/米饭.*75/);
  assert.match(describeChanges([egg,rice],[resize(rice,0.5)]).join(' '),/去掉.*水煮蛋/);
  assert.equal(describeChanges([egg],[egg]).length,0);
  assert.match(describeChanges([egg],[egg,rice]).join(' '),/新增.*米饭/);
});

test('多组合调整只按明确的原组编号回填，新增或无归属项不写入旧组合',async()=>{
  const { adjustedGroups }=await import('../portions.js');
  const {ctx,t,b}=await setup();
  const entries=[{template:t,items:t.items},{template:b,items:b.items}];
  const result=[{...rice,group:2},{...changePart(egg,'只吃蛋白'),group:1},{...rice,group:0}];
  assert.deepEqual(adjustedGroups(entries,result).map(x=>x.map(i=>i.name)),[['鸡蛋白'],['米饭']]);
  assert.deepEqual(adjustedGroups(entries,[rice]),[[],[]]);
  const split=adjustedGroups(entries,result);
  await saveSelection(ctx,entries.map((e,i)=>({...e,update:true,adjustedItems:split[i]})),{...opts,adjusted:result});
  assert.equal((await ctx.db.get('mealTemplates',t.id)).items[0].name,'鸡蛋白');
  assert.equal((await ctx.db.get('mealTemplates',b.id)).items.length,1);
  assert.equal(await ctx.db.count('meals'),3);
});

test('缺少营养基准的旧单品可管理，不影响其他单品；合并只改引用，保留历史营养',async()=>{
  const { foodChoices }=await import('../eaten-logic.js');
  const { mergeFoods }=await import('../eaten-store.js');
  const {ctx,t}=await setup();
  const food={id:'f',name:'米饭',basis:'份',protein:5,kcal:189};
  const old={id:'old',name:'米饭'};
  const options=foodChoices([food,old],[],'frequent');
  assert.equal(options.find(x=>x.id==='old').items.length,0);
  await ctx.db.putMany('foods',[food,old]);
  await ctx.db.put('meals',{...rice,id:'m',foodId:old.id});
  await ctx.db.put('mealTemplates',{...t,items:[{...rice,foodId:old.id}]});
  const [keep,other]=await ctx.db.getAll('foods');
  await mergeFoods(ctx,keep,other);
  assert.equal(await ctx.db.count('foods'),1);
  const saved=await ctx.db.get('meals','m');
  assert.equal(saved.foodId,'f');
  assert.equal(saved.kcal,174);
  assert.equal((await ctx.db.get('mealTemplates',t.id)).items[0].foodId,'f');
});
