import test from 'node:test';
import assert from 'node:assert/strict';
import { capacityTargets } from '../logic.js';

test('四项目标按热量与蛋白中值计算，保留真实零目标和缺项', () => {
  const protein = {min:90,max:110};
  assert.deepEqual(capacityTargets(1800,protein), {kcal:1800,protein:110,fat:50,carbs:237.5});
  assert.deepEqual(capacityTargets(null,protein), {kcal:null,protein:null,fat:null,carbs:null});
  assert.equal(capacityTargets(1800,null).carbs,null);
  assert.equal(capacityTargets(200,protein).carbs,0);
});
