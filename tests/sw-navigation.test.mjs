import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

// 执行真实的 install / activate / fetch 监听器，只替换浏览器的存储与网络。
function harness(gym) {
  const scope = 'https://local.test/' + (gym ? 'gym/' : '');
  const source = readFileSync(new URL(gym ? '../gym/sw.js' : '../sw.js', import.meta.url), 'utf8');
  const name = gym ? 'opengym-rt' : 'growth-desk';
  const buckets = new Map(), requests = [];
  const absolute = r => new URL(r.url || r, scope).href;
  let serve = () => new Response('旧');
  const fetch = async (r, init) => { requests.push(absolute(r)); return serve(absolute(r), init); };
  const caches = {
    keys: async () => [...buckets.keys()], delete: async n => buckets.delete(n),
    open: async n => {
      if (!buckets.has(n)) buckets.set(n, new Map());
      const items = buckets.get(n);
      return {
        put: async (r,v) => items.set(absolute(r),v),
        match: async r => items.get(absolute(r))?.clone(),
        keys: async () => [...items.keys()],
        addAll: async rs => {
          const loaded = await Promise.all(rs.map(async r => {
            const res=await fetch(r); if (!res.ok) throw Error('未完整安装'); return [absolute(r),res];
          }));
          for (const [k,v] of loaded) items.set(k,v);
        }
      };
    }
  };
  function version(suffix) {
    const events = {};
    const location = new URL('sw.js',scope);
    const self={ location,fetch,registration:{scope},skipWaiting(){},clients:{claim(){}},
      addEventListener:(type,fn)=>{events[type]=fn;} };
    const code = source.replace(/(const (?:CACHE|CACHE_VERSION) = )'[^']+'/, "$1'" + name + '-' + suffix + "'");
    vm.runInNewContext(code,{URL,Response,AbortController,caches,self,location,fetch,Request:class {constructor(r) {this.url=absolute(r);}}});
    const life = type => { let task; events[type]({waitUntil:p=>task=p}); return task; };
    async function get(path, mode='cors') {
      const tasks=[]; let result;
      events.fetch({request:{url:absolute(path),method:'GET',mode},respondWith:p=>result=p,waitUntil:p=>tasks.push(p)});
      const response=await result;
      await Promise.all(tasks);
      return response?.text();
    }
    return {life,get,post:data=>events.message?.({data})};
  }
  return {version,requests,buckets,net(fn){serve=fn;}};
}

test('云接口即使作为页面导航也不接管、不读写成长台缓存',async()=>{
  const h=harness(false),sw=h.version('api');await sw.life('install');
  for(const mode of ['navigate','cors'])assert.equal(await sw.get('/api/cloud?op=backup',mode),undefined);
  for(const bucket of h.buckets.values())assert.ok([...bucket.keys()].every(k=>!new URL(k).pathname.startsWith('/api/')));
});

// 成长台空闲时预热 openGym 的 SW；用户在安装完成前点了「训练」就取消下载（补丁 gym-warm-abort）。
test('训练：预热的首次安装可被页面中止，无关消息不受影响',async()=>{
  const h=harness(true);
  const ok=h.version('ok');
  ok.post('别的消息');
  await ok.life('install');
  const shell='https://local.test/gym/index.html';
  assert.ok(h.buckets.get('opengym-rt-ok').has(shell),'无关消息不影响安装');

  const next=h.version('abort'), aborted=[];
  h.net((url,init)=>new Promise((_,reject)=>{
    init.signal.addEventListener('abort',()=>{aborted.push(url); reject(new Error('已中止'));});
  }));
  const install=next.life('install');
  await new Promise(resolve=>setImmediate(resolve));
  next.post('gd:abort-install');
  await assert.rejects(install);
  assert.deepEqual(aborted,[shell]);
  assert.ok(!h.buckets.get('opengym-rt-abort').has(shell),'壳最后才放入缓存：中止后不会留下半个壳');
});

for (const gym of [false,true]) {
  const title = gym ? '训练' : '成长台';
  // The hashed filename changes on every catalogue build; test the actual deployed chunk.
  const module = gym ? readFileSync(new URL('../gym/index.html', import.meta.url),'utf8')
    .match(/href="\.\/(assets\/exercises-[\w-]+\.js)"/)[1] : 'src/app.js';
  test(title+'：后台安装不阻塞旧壳；失败保旧版，完成切换后离线可用', async()=>{
    const h=harness(gym), old=h.version('old'), next=h.version('next');
    await old.life('install'); await old.life('activate');
    const n=h.requests.length;
    h.net(()=>{throw Error('断网');});
    assert.equal(await old.get('./','navigate'),'旧');
    assert.equal(await old.get(module),'旧');
    assert.equal(h.requests.length,n,'命中缓存不需要网络');
    await assert.rejects(next.life('install'));
    assert.equal(await old.get('./','navigate'),'旧');
    let release;
    const slow=new Promise(resolve=>{release=resolve;});
    h.net(async()=>{await slow; return new Response('新');});
    const install=next.life('install');
    assert.equal(await old.get('./','navigate'),'旧');
    release(); await install;
    const peer=gym?'growth-desk-other':'opengym-rt-other';
    h.buckets.set(peer,new Map());
    await next.life('activate');
    assert.ok(h.buckets.has(peer));
    assert.ok(![...h.buckets.keys()].some(k=>k.endsWith('-old')));
    h.net(()=>{throw Error('断网');});
    assert.equal(await next.get('./','navigate'),'新');
    assert.equal(await next.get(module),'新');
  });
  test(title+'：缓存未命中时填充；计划请求不接管',async()=>{
    const h=harness(gym), sw=h.version('test');
    assert.equal(await sw.get('/gym/plan-sync.json'),undefined);
    const key=gym?'assets/new-code.js':'src/app.js';
    assert.equal(await sw.get(key),'旧');
    assert.equal(await sw.get(key),'旧');
    assert.equal(h.requests.length,1);
  });
  test(title+'：断网时任意深链接导航回落到已缓存的壳，且不发请求',async()=>{
    const h=harness(gym), sw=h.version('test');
    h.net(url=>new Response(url));
    await sw.life('install'); await sw.life('activate');
    const n=h.requests.length;
    h.net(()=>{throw Error('断网');});
    const shell=new URL('index.html',gym?'https://local.test/gym/':'https://local.test/').href;
    assert.equal(await sw.get('./deep/link','navigate'),shell);
    assert.equal(h.requests.length,n,'命中缓存不需要网络');
  });
}

