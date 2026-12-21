import test from 'node:test';
import assert from 'node:assert/strict';
import {presetFoods,ensureFoods} from '../presets.js';
import {calculatePortion} from '../logic.js';

test('预置库包含三十种独立食品，每项标明参考值且可按份换算',()=>{
  const list=presetFoods('2026-01-01T00:00:00Z');
  assert.equal(list.length,30);
  for(const key of ['id','name'])assert.equal(new Set(list.map(f=>f[key])).size,30);
  for(const f of list) {
    assert.match(f.note,/参考值，按包装修改/);
    assert.ok(calculatePortion(f,1,'份').kcal>0);
  }
});
test('预置初始化保留已有修改，不复活用户已删除的食物',async()=>{
  const foods=new Map([['diet-ref-1',{id:'diet-ref-1',name:'用户名称'}]]);let seeded=false;
  const ctx={date:{nowISO:()=> '2026-01-01T00:00:00Z'},
    settings:{get:async()=>seeded,set:async(k,v)=>{seeded=v;}},
    db:{getAll:async()=>[...foods.values()],putMany:async(t,rows)=>rows.forEach(r=>foods.set(r.id,r))}};
  await ensureFoods(ctx);assert.equal(foods.size,30);assert.equal(foods.get('diet-ref-1').name,'用户名称');
  foods.delete('diet-ref-2');await ensureFoods(ctx);assert.equal(foods.size,29);
});
