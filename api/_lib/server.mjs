import {createHash,timingSafeEqual,randomUUID,randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
export const hash=s=>createHash('sha256').update(s).digest('hex');
const fail=(status,message)=>{throw Object.assign(Error(message),{status})};
export function authorized(header,expected){
  return typeof header==='string' && /^Bearer \S+$/.test(header) && /^[a-f0-9]{64}$/.test(expected||'') &&
    timingSafeEqual(Buffer.from(hash(header.slice(7)),'hex'),Buffer.from(expected,'hex'));
}
const kinds=['supplement','training','follow','weekly'];
export function cronFor(kind,time){
  if(!kinds.includes(kind)||typeof time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))fail(400,'提醒时刻无效');
  const [h,m]=time.split(':').map(Number); return 'CRON_TZ=Asia/Shanghai '+m+' '+h+' * * '+(kind==='weekly'?'0':'*');
}
const b64=(s,min,max)=>typeof s==='string'&&s.length>=min&&s.length<=max&&s.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(s);
export async function modelCall(env,input,net=fetch){
  const {prompt,images=[],systemInstruction=''}=input;
  if(typeof prompt!=='string'||!prompt.trim()||prompt.length>32000||typeof systemInstruction!=='string'||systemInstruction.length>32000||
     !Array.isArray(images)||images.length>16||!images.every(x=>x&&['image/jpeg','image/png','image/webp'].includes(x.mimeType)&&b64(x.data,4,3600000)))fail(400,'识别输入无效');
  const gem=env.AI_PROVIDER==='gemini',model=env.AI_MODEL,key=env.AI_API_KEY;
  if(!key||!model||(!gem&&env.AI_PROVIDER!=='compatible'))fail(503,'模型尚未配置');
  const url=gem?'https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(model)+':generateContent':(env.AI_BASE_URL||'').replace(/\/$/,'')+'/chat/completions';
  if(!url.startsWith('https://'))fail(503,'上游必须使用 HTTPS');
  const body=gem?{systemInstruction:{parts:[{text:systemInstruction||'只回复 JSON'}]},contents:[{role:'user',parts:[{text:prompt},...images.map(({mimeType,data})=>({inlineData:{mimeType,data}}))]}],generationConfig:{responseMimeType:'application/json'}}:
    {model,messages:[{role:'system',content:systemInstruction||'只回复 JSON'},{role:'user',content:[{type:'text',text:prompt},...images.map(({mimeType,data})=>({type:'image_url',image_url:{url:'data:'+mimeType+';base64,'+data}}))]}]};
  let res;
  try{res=await net(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(45000),headers:{'Content-Type':'application/json',...(gem?{'x-goog-api-key':key}:{Authorization:'Bearer '+key})},body:JSON.stringify(body)});}
  catch(e){fail(e.name==='TimeoutError'?504:502,'模型服务未响应');}
  if(!res.ok)fail(res.status===429?429:502,res.status===429?'模型请求过于频繁':'上游拒绝请求，请检查服务端模型配置');
  const result=await res.json().catch(()=>null); const text=gem?result?.candidates?.[0]?.content?.parts?.filter(p=>!p.thought).map(p=>p.text||'').join(''):result?.choices?.[0]?.message?.content;
  if(!text||typeof text!=='string'||text.length>180000)fail(502,'模型返回格式无效');return text;
}
const prefix='growth63:';
const limitScript="local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],60) end; return n";
const saveScript="local old=redis.call('GET',KEYS[1]); local rev=''; if old then rev=cjson.decode(old).revision end; if rev~=ARGV[1] then return 0 end; redis.call('SET',KEYS[1],ARGV[2]); return 1";
function redis(env,net){
  return async(...args)=>{
    const redisUrl=env.UPSTASH_REDIS_REST_URL||env.KV_REST_API_URL, redisToken=env.UPSTASH_REDIS_REST_TOKEN||env.KV_REST_API_TOKEN; // Vercel Marketplace 的 Upstash 集成默认注入 KV_ 前缀
    if(!redisUrl||!redisToken)fail(503,'存储尚未配置');
    const r=await net(redisUrl,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+redisToken,'Content-Type':'application/json'},body:JSON.stringify(args)});
    if(!r.ok)fail(503,'存储暂不可用');const j=await r.json();if(j.error)fail(503,'存储暂不可用');return j.result;
  };
}
function sealState(env,data){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',Buffer.from(hash(env.VAPID_PRIVATE_KEY),'hex'),iv);
  return Buffer.concat([iv,cipher.update(JSON.stringify(data),'utf8'),cipher.final(),cipher.getAuthTag()]).toString('base64');
}
function openState(env,text){
  if(!text)return null;const b=Buffer.from(text,'base64'),c=createDecipheriv('aes-256-gcm',Buffer.from(hash(env.VAPID_PRIVATE_KEY),'hex'),b.subarray(0,12));
  c.setAuthTag(b.subarray(-16));return JSON.parse(Buffer.concat([c.update(b.subarray(12,-16)),c.final()]).toString());
}
function subscription(s){
  let url; try{url=new URL(s?.endpoint)}catch{fail(400,'订阅地址无效')}
  if(url.protocol!=='https:'||url.port||url.username||url.password||!(
    /^(?:[a-z0-9-]+\.)*push\.apple\.com$/.test(url.hostname)||url.hostname==='fcm.googleapis.com'||url.hostname==='updates.push.services.mozilla.com'
  )||!/^[-_a-zA-Z0-9]{87}$/.test(s.keys?.p256dh)||!/^[-_a-zA-Z0-9]{22}$/.test(s.keys?.auth))fail(400,'订阅无效');
  return {endpoint:url.href,keys:{p256dh:s.keys.p256dh,auth:s.keys.auth}};
}
export async function schedule(env,kind,time,revision,net){
  const id='growth63-'+hash(env.APP_ORIGIN).slice(0,12)+'-'+kind, base=env.QSTASH_URL||'https://qstash.upstash.io';
  const dest=new URL('/api/tick',env.APP_ORIGIN);if(dest.protocol!=='https:')fail(503,'站点地址须为 HTTPS');
  const headers={Authorization:'Bearer '+env.QSTASH_TOKEN};
  if(time)Object.assign(headers,{'Upstash-Cron':cronFor(kind,time),'Upstash-Schedule-Id':id,'Upstash-Redact-Fields':'body, header[Authorization]','Upstash-Forward-Authorization':'Bearer '+env.TICK_SECRET,'Content-Type':'application/json'});
  const r=await net(base+'/v2/schedules/'+(time?dest.href:id),{method:time?'POST':'DELETE',headers,redirect:'error',signal:AbortSignal.timeout(8000),...(time?{body:JSON.stringify({kind,revision})}:{})});
  if(!r.ok&&(time||r.status!==404))fail(503,'定时计划同步失败，请重试保存');
}
export function makeHandler({env=process.env,net=fetch,command=redis(env,net),push,onlyTick=false}={}){
  return async(req,res)=>{
    const send=(status,obj)=>{res.statusCode=status;res.end(JSON.stringify(obj))};
    res.setHeader('Cache-Control','private, no-store');res.setHeader('Content-Type','application/json; charset=utf-8');
    try {
      const op=onlyTick?'tick':new URL(req.url,'http://localhost').searchParams.get('op');
      const expected=onlyTick?(env.TICK_SECRET?hash(env.TICK_SECRET):''):env.ACCESS_HASH;
      if(!authorized(req.headers.authorization,expected)){
        if(await command('EVAL',limitScript,1,prefix+'limit:unknown')>45)fail(429,'请求过于频繁');
        fail(401,'访问口令无效或尚未配置');
      }
      if(await command('EVAL',limitScript,1,prefix+'limit:'+(onlyTick?'tick':op==='ai'?'ai':'user'))>(op==='ai'?6:45))fail(429,'请求过于频繁，请稍后重试');
      const method=req.method;
      const raw=req.body;
      if(Buffer.byteLength(typeof raw==='string'?raw:JSON.stringify(raw??{}),'utf8')>3800000)fail(413,'请求过大，请减少照片或使用文件备份');
      let body=raw??{};
      if(typeof body==='string'){try{body=JSON.parse(body)}catch{fail(400,'请求不是有效的 JSON')}}
      if(!body||typeof body!=='object'||Array.isArray(body))fail(400,'请求格式无效');
      if(op==='ai'&&method==='POST')return send(200,{text:await modelCall(env,body,net)});
      if(op==='backup'&&method==='GET'){
        const value=await command('GET',prefix+'backup');if(!value)fail(404,'还没有云备份');return send(200,JSON.parse(value));
      }
      if(op==='backup'&&method==='PUT'){
        const {envelope:e,previous}=body;
        if(e?.v!==1||!b64(e.salt,24,24)||Buffer.from(e.salt,'base64').length!==16||!b64(e.iv,16,16)||!b64(e.data,24,3600032)||typeof previous!=='string'||previous.length>36)fail(400,'只接受版本一的加密备份');
        const revision=randomUUID(), envelope={v:1,salt:e.salt,iv:e.iv,data:e.data};
        if(!await command('EVAL',saveScript,1,prefix+'backup',previous,JSON.stringify({envelope,revision})))fail(409,'已有更新的云备份，请先从云端恢复或保留本地文件');
        return send(200,{revision});
      }
      if(op==='vapid'&&method==='GET'&&env.VAPID_PUBLIC_KEY)return send(200,{key:env.VAPID_PUBLIC_KEY});
      if((op==='reminders'||onlyTick)&&method==='POST'){
        if(!env.VAPID_PRIVATE_KEY||!env.VAPID_PUBLIC_KEY||!env.VAPID_SUBJECT||!env.QSTASH_TOKEN||!env.TICK_SECRET||!env.APP_ORIGIN)fail(503,'提醒尚未配置');
        const key=prefix+'push';
        if(onlyTick){
          const state=openState(env,await command('GET',key));
          const {kind,revision}=body;
          if(!kinds.includes(kind)||!state?.times[kind]||state.revision!==revision)return send(200,{skipped:true});
          const date=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
          const lock=prefix+'sent:'+kind+':'+date;
          if(!await command('SET',lock,'1','EX',172800,'NX'))return send(200,{skipped:true});
          try{
            const deliver=push|| (async(sub,payload)=>{const wp=(await import('web-push')).default;await wp.sendNotification(sub,JSON.stringify(payload),{TTL:1800,timeout:10000,vapidDetails:{subject:env.VAPID_SUBJECT,publicKey:env.VAPID_PUBLIC_KEY,privateKey:env.VAPID_PRIVATE_KEY}})});
            await deliver(state.sub,{kind});
          }catch(e){if(e.statusCode===404||e.statusCode===410)return send(200,{expired:true});await command('DEL',lock);fail(503,'通知暂未送达');}
          return send(200,{sent:true});
        }
        const times=body.times;if(!times||typeof times!=='object'||Array.isArray(times)||Object.keys(times).some(k=>!kinds.includes(k)))fail(400,'提醒设置无效');
        for(const [k,v] of Object.entries(times))cronFor(k,v);
        const sub=Object.keys(times).length?subscription(body.sub):null,revision=randomUUID();
        // 先让旧配置失效；部分同步失败时安全停发，用户重新保存即可修复。
        await command('DEL',key);
        for(const k of kinds)await schedule(env,k,times[k],revision,net);
        if(sub)await command('SET',key,sealState(env,{times,sub,revision}));
        return send(200,{ok:true});
      }
      fail(404,'接口或请求方法无效');
    }catch(e){send(e.status||503,{error:e.status?e.message:'云服务暂不可用'});}
  };
}
