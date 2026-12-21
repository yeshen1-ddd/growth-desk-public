import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {makeHandler,hash} from '../api/_lib/server.mjs';
import {createAIClient} from '../src/core/ai-client.js';
import {createMemoryDB,createSettingsHelper} from '../src/core/db.js';
import {exportBackup,importBackup} from '../src/core/backup.js';
import {derive,seal,unseal} from '../src/core/cloud-crypto.js';
import {serverCard} from '../src/modules/settings/server.js';
import {AI_API_KEY_SETTING} from '../src/core/ai-client.js';
import {KEY_SETTING} from '../src/core/compatible-provider.js';
import {cloudRequest} from '../src/core/cloud-request.js';

test('服务器断线时显示本地可用提示，不更改设备记录',async()=>{
  const settings=createSettingsHelper(createMemoryDB());
  await settings.set('cloud.access','offline-fixture');
  await settings.set('local.note','仍在本机');
  await assert.rejects(cloudRequest(settings,'backup','GET',undefined,{fetchImpl:async()=>{throw new TypeError('Failed to fetch')}}),/本地记录仍可使用/);
  assert.equal(await settings.get('local.note'),'仍在本机');
});

test('设置卡：选择中转后两套本机密钥均删除，关闭中转不复原旧密钥',async()=>{
  const s=createSettingsHelper(createMemoryDB()),buttons=new Map(),inputs=[];
  const ui={el:(tag,attrs,...children)=>{
    const node={tag,value:'',...attrs,children};if(tag==='input')inputs.push(node);return node;
  },card:x=>x,button:x=>(buttons.set(x.text,x),x)};
  const messages=[];
  await serverCard({ui,settings:s,navigate:()=>{},toast:text=>messages.push(text)});
  const [access,relay]=inputs;
  await s.set(AI_API_KEY_SETTING,'gemini-fixture');await s.set(KEY_SETTING,{key:'compatible-fixture'});
  relay.checked=true;
  const save=buttons.get('保存访问与 AI 设置');
  await save.onClick();assert.match(messages.at(-1),/访问口令/);assert.ok(await s.get(KEY_SETTING));
  access.value='access-fixture';await save.onClick();
  assert.equal(await s.get('cloud.relay'),true);assert.equal(await s.get(AI_API_KEY_SETTING),undefined);
  assert.equal(await s.get(KEY_SETTING),undefined);assert.equal(access.value,'');
  relay.checked=false;await save.onClick();assert.equal(await s.get('cloud.relay'),false);
  assert.equal((await createAIClient({settings:s}).getConfig()).hasKey,false);
});

test('模拟从手机经 HTTP 到上游与定时回调：密钥隔离、去重、关闭后停发',async t=>{
  const env={ACCESS_HASH:hash('user-fixture'),APP_ORIGIN:'https://demo.invalid',QSTASH_TOKEN:'test',TICK_SECRET:'tick-fixture',
    VAPID_PUBLIC_KEY:'public-fixture',VAPID_PRIVATE_KEY:'mock-private',VAPID_SUBJECT:'mailto:test@example.invalid',
    AI_PROVIDER:'compatible',AI_API_KEY:'upstream-test',AI_MODEL:'demo',AI_BASE_URL:'https://model.invalid/v1'};
  const store=new Map(),schedules=new Map(),deliveries=[];
  const command=async(op,key,v,...opts)=>{
    if(op==='EVAL')return 1;
    if(op==='GET')return store.get(key);
    if(op==='DEL')return store.delete(key);
    if(op==='SET'){if(opts.includes('NX')&&store.has(key))return null;store.set(key,v);return 'OK'}
    throw Error('意外的命令');
  };
  const net=async(url,opt)=>{
    if(url==='https://model.invalid/v1/chat/completions'){
      assert.equal(opt.headers.Authorization,'Bearer upstream-test');
      assert.equal(JSON.parse(opt.body).messages[1].content[0].text,'合成说明');
      return Response.json({choices:[{message:{content:'{"ok":true}'}}]});
    }
    assert.ok(url.startsWith('https://qstash.upstash.io/v2/schedules/'));
    if(opt.method==='DELETE')schedules.delete(url.split('/').at(-1));
    else schedules.set(opt.headers['Upstash-Schedule-Id'],opt);
    return Response.json({});
  };
  const deps={env,command,net,push:async(sub,payload)=>deliveries.push({sub,payload})};
  const cloud=makeHandler(deps),tick=makeHandler({...deps,onlyTick:true});
  const server=createServer(async(req,res)=>{let raw='';for await(const c of req)raw+=c;req.body=JSON.parse(raw||'{}');await (req.url==='/api/tick'?tick:cloud)(req,res)});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>server.close());
  const origin='http://127.0.0.1:'+server.address().port;
  const settings=createSettingsHelper(createMemoryDB());
  await settings.set('cloud.relay',true);await settings.set('cloud.access','user-fixture');
  const client=createAIClient({settings,online:true,fetchImpl:(url,opts)=>{assert.equal(url,'/api/cloud?op=ai');assert.ok(!opts.body.includes('upstream-test'));return fetch(origin+url,opts)}});
  assert.equal((await client.getConfig()).apiKey,'');assert.deepEqual((await client.generateJson({prompt:'合成说明',validator:v=>v.ok})).data,{ok:true});
  const call=(path,token,body)=>fetch(origin+path,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)});
  const sub={endpoint:'https://web.push.apple.com/fake',keys:{p256dh:'p'.repeat(87),auth:'a'.repeat(22)}};
  assert.equal((await call('/api/cloud?op=reminders','user-fixture',{times:{weekly:'20:30'},sub})).status,200);
  assert.ok(![...store.values()].join('').includes(sub.endpoint));assert.equal(schedules.size,1);
  const opt=[...schedules.values()][0];assert.equal(opt.headers['Upstash-Cron'],'CRON_TZ=Asia/Shanghai 30 20 * * 0');
  const msg=JSON.parse(opt.body);
  assert.equal((await call('/api/tick','user-fixture',msg)).status,401);
  for(let i=0;i<2;i++)assert.equal((await call('/api/tick','tick-fixture',msg)).status,200);
  assert.equal(deliveries.length,1);assert.deepEqual(deliveries[0],{sub,payload:{kind:'weekly'}});
  assert.equal((await call('/api/cloud?op=reminders','user-fixture',{times:{}})).status,200);assert.equal(schedules.size,0);
  assert.deepEqual(await (await call('/api/tick','tick-fixture',msg)).json(),{skipped:true});
});
test('任务62导出排除访问口令与设备密钥；导入不能重设云功能',async()=>{
  const db=createMemoryDB(),s=createSettingsHelper(db);
  await s.set('cloud.access','不应导出');await s.set('cloud.device',await derive('合成口令测试123456789'));
  const {json,payload}=await exportBackup(db);assert.ok(!json.includes('cloud.'));assert.ok(!json.includes('不应导出'));
  payload.stores.settings.push({key:'cloud.access',value:'外部值'});assert.ok((await importBackup(db,payload,{mode:'replace'})).ok);
  assert.equal(await s.get('cloud.access'),'不应导出');assert.equal((await s.get('cloud.device')).key.extractable,false);
});
test('相同明文每次生成不同密文，篡改失败且超限拒绝',async()=>{
  const pass='合成口令测试123456789',device=await derive(pass),a=await seal(device,'合成'),b=await seal(device,'合成');
  assert.notEqual(a.iv,b.iv);assert.notEqual(a.data,b.data);
  await assert.rejects(unseal(pass,{...a,iv:b.iv}));
  await assert.rejects(seal(device,'a'.repeat(2700001)),/上限/);
});
