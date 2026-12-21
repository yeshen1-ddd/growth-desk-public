import test from 'node:test';
import assert from 'node:assert/strict';
import { textMealPrompt, validateVisionReply } from '../ai-prompts.js';
import { estimateText } from '../say.js';

test('口述强调部位与份量，文字直连复用拍照校验', async () => {
  const prompt = textMealPrompt('两个水煮蛋，半碗饭');
  for (const word of ['只吃蛋白','吃了一半','两个水煮蛋','gramsMin','confidence','cookingMethod','个数']) assert.ok(prompt.includes(word));
  const good = {name:'鸡蛋白',grams:66,gramsMin:60,gramsMax:70,cookingMethod:'水煮',kcal:34,protein:7.2,carbs:0.48,fat:0.12,confidence:0.9,note:'2 个'};
  let calls = 0;
  const ai = {getConfig:async()=>({canDirectCall:true}),generateJson:async opts=>{
    calls++;
    assert.equal(opts.images,undefined);
    assert.equal(opts.prompt,prompt);
    assert.equal(opts.validator({items:[{...good,grams:-1}]}).ok,false);
    return opts.validator({mealName:'早餐',items:[good]});
  }};
  const result = await estimateText(ai,prompt);
  assert.equal(result.name,'早餐');
  assert.deepEqual(result.data,validateVisionReply({items:[good]}, {strict:true}).data);
  ai.getConfig=async()=>({canDirectCall:false});
  assert.equal((await estimateText(ai,prompt)).bridge,true);
  assert.equal(calls,1);
});
