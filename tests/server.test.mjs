import test from 'node:test';
import assert from 'node:assert/strict';
import { hash, authorized, cronFor, modelCall, makeHandler } from '../api/_lib/server.mjs';
import { derive, seal, unseal } from '../src/core/cloud-crypto.js';
import { createServer } from 'node:http';
import { uploadBackup } from '../src/core/cloud-backup.js';
import { importBackup } from '../src/core/backup.js';
import { createMemoryDB, createSettingsHelper } from '../src/core/db.js';

test('访问口令仅按哈希比对，空配置拒绝',()=>{
  assert.ok(authorized('Bearer example-only',hash('example-only')));
  for(const h of ['', 'Basic example-only','Bearer wrong']) assert.ok(!authorized(h,hash('example-only')));
  assert.ok(!authorized('Bearer x',''));
});
test('上海三个每日提醒、周日回顾和非法时间',()=>{
  for(const k of ['supplement','training','follow']) assert.equal(cronFor(k,'08:05'),'CRON_TZ=Asia/Shanghai 5 8 * * *');
  assert.equal(cronFor('weekly','21:30'),'CRON_TZ=Asia/Shanghai 30 21 * * 0');
  assert.throws(()=>cronFor('weekly','24:00')); assert.throws(()=>cronFor('other','12:00'));
});
test('两种上游协议：不转发客户端地址/密钥、错误不泄露响应',async()=>{
  for(const provider of ['gemini','compatible']){
    const env={AI_PROVIDER:provider,AI_MODEL:'demo',AI_API_KEY:'server-only',AI_BASE_URL:'https://example.test/v1'};
    const text=await modelCall(env,{prompt:'测试',images:[{mimeType:'image/png',data:'YQ=='}],url:'https://wrong.test'},async(url,opt)=>{
      assert.ok(!url.includes('wrong'));assert.ok(!url.includes('server-only'));
      const b=JSON.parse(opt.body);
      if(provider==='gemini') assert.equal(b.contents[0].parts[1].inlineData.data,'YQ==');
      else assert.equal(b.messages.at(-1).content[1].image_url.url,'data:image/png;base64,YQ==');
      return Response.json({candidates:[{content:{parts:[{text:'结果'}]}}],choices:[{message:{content:'结果'}}]});
    }); assert.equal(text,'结果');
    await assert.rejects(modelCall(env,{prompt:'x'},async()=>new Response('秘密',{status:429})),e=>e.status===429&&!e.message.includes('秘密'));
    await assert.rejects(modelCall(env,{prompt:'x'},async()=>new Response('无法解析的私密内容')),e=>e.status===502&&!e.message.includes('私密内容'));
  }
});
test('真实 HTTP 回环：未授权、限流、加密写入、冲突保护和换机恢复',async t=>{
  const state=new Map(); const calls=[];
  const command=async (...args)=>{
    const [op,k,v]=args; calls.push(args);
    if(op==='EVAL' && args[1].includes('INCR')) return (state.set('count',(state.get('count')||0)+1),state.get('count'));
    if(op==='EVAL'){ const [, , ,key,old,next]=args;if((JSON.parse(state.get(key)||'{}').revision||'')!==old)return 0;state.set(key,next);return 1;}
    if(op==='GET')return state.get(k)||null; throw Error('意外 Redis 命令');
  };
  const handler=makeHandler({env:{ACCESS_HASH:hash('test-only')},command});
  const server=createServer(async(req,res)=>{let raw='';for await(const x of req)raw+=x;req.body=raw?JSON.parse(raw):{};await handler(req,res)});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>server.close());
  const request=(method,token,body)=>fetch('http://127.0.0.1:'+server.address().port+'/api/cloud?op=backup',{method,headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:body?JSON.stringify(body):undefined});
  assert.equal((await request('GET','bad')).status,401);
  assert.equal((await request('PUT','test-only',{envelope:'明文',previous:''})).status,400);
  const device=await derive('测试备份长口令示例123456'); assert.equal(device.key.extractable,false);
  const envelope=await seal(device,'只在手机解密的合成数据');
  assert.equal((await request('PUT','test-only',{previous:'',envelope})).status,200);
  assert.equal((await request('PUT','test-only',{previous:'',envelope})).status,409);
  const saved=await (await request('GET','test-only')).json();
  assert.ok(!JSON.stringify([...state]).includes('合成数据'));
  assert.equal(await unseal('测试备份长口令示例123456',saved.envelope),'只在手机解密的合成数据');
  await assert.rejects(unseal('完全错误的测试口令12345',saved.envelope));
  // 独立的两台模拟设备，仅替换浏览器存储与网络地址；其余走实际导出、加密和恢复逻辑。
  const db=createMemoryDB(),s=createSettingsHelper(db),pass='离线验收备份口令123456';
  const memoryStorage=()=>{
    const map=new Map();return {get length(){return map.size},key:i=>[...map.keys()][i],
      getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,String(v)),removeItem:k=>map.delete(k)};
  };
  const storage=memoryStorage(),newStorage=memoryStorage(),newDB=createMemoryDB();
  storage.setItem('gd:gym-plan:demo','合成训练安排');
  await s.set('example.note','合成的本机记录');await s.set('cloud.access','test-only');
  await s.set('cloud.device',await derive(pass));await s.set('cloud.revision',saved.revision);
  let uploads=0;
  const options={storage,fetchImpl:(path,opts)=>{
    uploads++;assert.ok(!opts.body.includes(pass)&&!opts.body.includes('合成'));return fetch('http://127.0.0.1:'+server.address().port+path,opts);
  }};
  await uploadBackup(db,s,true,options);assert.equal(uploads,0);
  await s.set('cloud.auto',true);await uploadBackup(db,s,true,options);await uploadBackup(db,s,true,options);
  assert.equal(uploads,1);
  const snapshot=await (await request('GET','test-only')).json(),plain=await unseal(pass,snapshot.envelope);
  assert.equal(JSON.parse(plain).backupVersion,2);assert.ok(!plain.includes('cloud.'));
  assert.ok((await importBackup(newDB,plain,{mode:'merge',gym:true,storage:newStorage})).ok);
  assert.equal(await createSettingsHelper(newDB).get('example.note'),'合成的本机记录');
  assert.equal(newStorage.getItem('gd:gym-plan:demo'),'合成训练安排');
  state.set('count',10000);assert.equal((await request('GET','test-only')).status,429);
});
test('Redis 兼容 Vercel Upstash 集成注入的 KV_ 变量名',async t=>{
  const seen=[];
  const net=async(url,opt)=>{seen.push({url,auth:opt.headers.Authorization,args:JSON.parse(opt.body)});
    return {ok:true,json:async()=>({result:seen.at(-1).args[0]==='EVAL'?1:null})};};
  const handler=makeHandler({env:{ACCESS_HASH:hash('kv-only'),KV_REST_API_URL:'https://kv.example.test',KV_REST_API_TOKEN:'kv-fixture'},net});
  const server=createServer(async(req,res)=>{req.body={};await handler(req,res)});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>server.close());
  const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/cloud?op=backup',{headers:{authorization:'Bearer kv-only'}});
  assert.notEqual(r.status,503);
  assert.ok(seen.length>0);
  for(const x of seen){assert.equal(x.url,'https://kv.example.test');assert.equal(x.auth,'Bearer kv-fixture');}
});
