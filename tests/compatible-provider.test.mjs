import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { COMPAT, PROVIDER_SETTING, KEY_SETTING, MODEL_SETTING, BASE_SETTING, normalizeBaseURL } from '../src/core/compatible-provider.js';
import { createAIClient, resolveAIConfig, testAIConnection, generateStructuredJson, AI_MODEL_SETTING, AI_API_KEY_SETTING } from '../src/core/ai-client.js';
import { createSettingsHelper, createMemoryDB } from '../src/core/db.js';
import { exportBackup, importBackup } from '../src/core/backup.js';
import { VISION_JSON_SCHEMA, validateVisionReply } from '../src/modules/diet/ai-prompts.js';

const apiKey = randomUUID();
const baseURL = 'https://example.invalid/Proxy/v1';
const opts = { provider: COMPAT, baseURL, apiKey, model: 'Owner/Meal-V2', prompt: '识别这道菜', systemInstruction: '营养估算',
  jsonSchema: VISION_JSON_SCHEMA, online: true, retryDelayMs: 0 };
const response = (status, body) => new Response(JSON.stringify(body), {status});
const completion = text => response(200, {model:'Meal-Served',choices:[{message:{content:text}}]});

test('兼容地址仅允许 HTTPS 或两个回环 HTTP 地址，保留路径大小写', () => {
  assert.equal(normalizeBaseURL(' '+baseURL+'/// '),baseURL);
  for (const host of ['localhost','127.0.0.1']) assert.equal(normalizeBaseURL('http://'+host+':4000/v1/'),'http://'+host+':4000/v1');
  for (const bad of ['', 'http://example.invalid/v1','http://localhost.evil.invalid','javascript:abc','https://a:b@example.invalid/v1',
    'https://example.invalid/v1?k=x','https://example.invalid/#x','https://example.invalid\\path','https:///foo']) assert.throws(()=>normalizeBaseURL(bad));
});

test('真实请求形状由假 fetch 捕获：Bearer、多图、三级输出降级，带围栏和杂文时只取首对象', async () => {
  let n = 0;
  const result = await generateStructuredJson({...opts,images:['/9j/','data:image/jpeg;base64,/9j/'], fetchImpl: async (url, init) => {
    assert.equal(url,baseURL+'/chat/completions'); assert.equal(init.method,'POST'); assert.equal(init.redirect,'error');
    assert.equal(init.headers.Authorization,'Bearer '+apiKey);
    const body = JSON.parse(init.body);
    assert.equal(body.model,opts.model); assert.match(body.messages[0].content,/营养估算/);
    assert.deepEqual(body.messages[1],{role:'user',content:[{type:'text',text:opts.prompt},
      ...Array(2).fill({type:'image_url',image_url:{url:'data:image/jpeg;base64,/9j/'}})]});
    if (++n === 1) assert.deepEqual(body.response_format,{type:'json_schema',json_schema:{name:'meal',strict:true,schema:VISION_JSON_SCHEMA}});
    if (n === 2) assert.deepEqual(body.response_format,{type:'json_object'});
    if (n < 3) return response(400,{error:{param:'response_format',message:'unsupported'}});
    assert.ok(!('response_format' in body)); assert.match(body.messages[0].content,/JSON/);
    return completion('说明 [1]：\n```json\n{"name":"括号 } 不结束"} {"另一个":true}\n```');
  }});
  assert.equal(result.ok,true); assert.deepEqual(result.data,{name:'括号 } 不结束'}); assert.equal(result.model,'Meal-Served'); assert.equal(n,3);
});

test('兼容连接测试为一次极小文本请求，错误为中文且不回显原始凭据',async () => {
  for (const [status, pattern] of [[401,/密钥/],[403,/权限/],[404,/模型.*地址|模型.*Base URL/],[429,/额度.*限流/],[400,/看图.*参数/],[0,/可能是网络不通，或该服务不允许浏览器直接调用（CORS）/]]) {
    let calls=0;
    const result = await testAIConnection({...opts,fetchImpl:async (_,init)=>{
      calls++; const body=JSON.parse(init.body);
      assert.equal(body.messages[1].content.length,1); assert.ok(!body.response_format);
      if (!status) throw new TypeError('Failed to fetch');
      return response(status,{error:{message:apiKey}});
    }});
    assert.equal(result.ok,false); assert.match(result.message,pattern); assert.ok(!result.message.includes(apiKey)); assert.equal(calls,1);
  }
});

test('识别仅瞬态错误与超时重试一次；鉴权与非格式 400 不重试，业务校验不跳过',async () => {
  for (const [status, expected] of [[429,2],[503,2],[401,1],[403,1],[400,1]]) {
    let calls = 0;
    const res = await generateStructuredJson({...opts,fetchImpl:async()=>{calls++; return response(status,{error:{message:'invalid input'}});}});
    assert.equal(res.ok,false); assert.equal(calls,expected);
  }
  let calls=0;
  const timeout=await generateStructuredJson({...opts,timeoutMs:2,fetchImpl:(_,init)=>new Promise((_,reject)=>{
    calls++; init.signal.addEventListener('abort',()=>reject(new Error()));
  })});
  assert.equal(timeout.code,'TIMEOUT'); assert.equal(calls,2);
  const invalid=await generateStructuredJson({...opts,fetchImpl:async()=>completion('不是 JSON')});
  assert.equal(invalid.code,'INVALID_JSON');
  const bad=await generateStructuredJson({...opts,fetchImpl:async()=>completion('{"items":[{"name":"米饭","grams":100000}]}'),
    validator:raw=>validateVisionReply(raw,{strict:true})});
  assert.equal(bad.code,'VALIDATION_FAILED');
});

test('服务切换不丢设置，两个密钥不进备份也不接受导入，导入新地址不能挟带原凭据',async () => {
  const db=createMemoryDB(), settings=createSettingsHelper(db), otherKey=randomUUID();
  await settings.set(AI_API_KEY_SETTING,otherKey); await settings.set(AI_MODEL_SETTING,'gemini-test');
  await settings.set(KEY_SETTING,{baseURL,key:apiKey}); await settings.set(MODEL_SETTING,opts.model); await settings.set(BASE_SETTING,baseURL);
  for (const provider of [COMPAT,'gemini',COMPAT]) {
    await settings.set(PROVIDER_SETTING,provider); const cfg=await resolveAIConfig(settings);
    assert.equal(cfg.apiKey,provider===COMPAT ? apiKey : otherKey); assert.equal(cfg.model,provider===COMPAT ? opts.model : 'gemini-test');
  }
  const {payload,json}=await exportBackup(db);
  for(const key of [apiKey,otherKey,KEY_SETTING,AI_API_KEY_SETTING]) assert.ok(!json.includes(key));
  for(const key of [PROVIDER_SETTING,MODEL_SETTING,BASE_SETTING]) assert.ok(json.includes(key));
  payload.stores.settings.push({key:KEY_SETTING,value:{baseURL,key:'伪造'}},{key:AI_API_KEY_SETTING,value:'伪造'});
  for(const mode of ['merge','replace']){
    assert.equal((await importBackup(db,payload,{mode})).ok,true);
    assert.equal((await resolveAIConfig(settings)).apiKey,apiKey);
    assert.equal(await settings.get(AI_API_KEY_SETTING),otherKey);
  }
  let called=false;
  const client=createAIClient({settings,fetchImpl:()=>{called=true;throw Error();}});
  assert.equal((await client.testConnection({baseURL:'https://new.invalid/v1'})).ok,false);
  assert.equal(called,false);
  payload.stores.settings.find(x=>x.key===BASE_SETTING).value='https://new.invalid/v1';
  await importBackup(db,payload,{mode:'replace'});
  assert.equal((await client.getConfig()).canDirectCall,false);
});
