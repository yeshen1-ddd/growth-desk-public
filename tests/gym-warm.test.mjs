import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {warmGym, scheduleGymWarm, cancelGymWarm, ABORT_MESSAGE, GYM_SW_URL, GYM_SCOPE, SETTLE_MS, IDLE_TIMEOUT_MS} from '../src/core/gym-warm.js';

// 假的浏览器环境：只记录注册调用与定时器，不碰真实网络和存储。
function fakeEnv({protocol = 'https:', saveData = false, onLine = true, register, ready, idle = true} = {}) {
  const calls = [], timers = [], idles = [];
  const serviceWorker = {
    register: async (url, options) => { calls.push([url, options]); if (register) return register(); return {}; },
    ready: ready ?? Promise.resolve({}),
  };
  const env = {
    navigator: {serviceWorker, onLine, connection: {saveData}},
    location: {protocol},
    setTimeout: (fn, ms) => { timers.push([fn, ms]); },
  };
  if (idle) env.requestIdleCallback = (fn, options) => { idles.push([fn, options]); };
  return {env, calls, timers, idles};
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test('预热：https 下注册 openGym 自己的 SW（同一脚本地址与作用域，重复注册无副作用）', async () => {
  const {env, calls} = fakeEnv();
  assert.equal(await warmGym(env), 'registered');
  assert.deepEqual(calls, [[GYM_SW_URL, {scope: GYM_SCOPE}]]);
  assert.equal(GYM_SW_URL, './gym/sw.js');
  assert.equal(GYM_SCOPE, './gym/');
});

test('预热：不支持 SW、非 https、省流量、断网时一律跳过，且不抛错', async () => {
  assert.equal(await warmGym({navigator: {}, location: {protocol: 'https:'}}), 'unsupported');
  for (const [opts, expected] of [[{protocol: 'http:'}, 'insecure'], [{saveData: true}, 'save-data'], [{onLine: false}, 'offline']]) {
    const {env, calls} = fakeEnv(opts);
    assert.equal(await warmGym(env), expected);
    assert.equal(calls.length, 0, expected + ' 时不应注册');
  }
});

test('预热：注册被拒绝（脚本取不到、浏览器策略）只返回 failed，不影响成长台', async () => {
  const {env} = fakeEnv({register: async () => { throw new Error('网络'); }});
  assert.equal(await warmGym(env), 'failed');
});

test('调度：先等成长台自己的 SW 就绪，再等 SETTLE_MS，再等空闲，最后才注册', async () => {
  let ready;
  const {env, calls, timers, idles} = fakeEnv({ready: new Promise(resolve => { ready = resolve; })});
  scheduleGymWarm(env);
  await flush();
  assert.equal(timers.length, 0, '成长台 SW 未就绪前不开始计时（不与它的安装抢带宽）');
  ready({});
  await flush();
  assert.equal(timers.length, 1);
  assert.equal(timers[0][1], SETTLE_MS);
  assert.equal(idles.length, 0);
  timers[0][0]();
  assert.equal(idles.length, 1);
  assert.deepEqual(idles[0][1], {timeout: IDLE_TIMEOUT_MS});
  assert.equal(calls.length, 0, '空闲回调触发前不注册');
  idles[0][0]();
  await flush();
  assert.equal(calls.length, 1);
});

test('调度：没有 requestIdleCallback（iOS Safari）时计时结束直接注册；SW 永不就绪或不支持时什么也不做', async () => {
  const noIdle = fakeEnv({idle: false});
  scheduleGymWarm(noIdle.env);
  await flush();
  noIdle.timers[0][0]();
  await flush();
  assert.equal(noIdle.calls.length, 1);

  const stuck = fakeEnv({ready: new Promise(() => {})});
  scheduleGymWarm(stuck.env);
  await flush();
  assert.equal(stuck.timers.length + stuck.calls.length, 0);

  const rejected = fakeEnv({ready: Promise.reject(new Error('无注册'))});
  scheduleGymWarm(rejected.env);
  await flush();
  assert.equal(rejected.timers.length + rejected.calls.length, 0);

  assert.doesNotThrow(() => scheduleGymWarm({navigator: {}}));
});

test('放弃：首次安装还没完成时点「训练」，同步给安装中的 worker 发中止消息，且只发一次', async () => {
  cancelGymWarm();
  const sent = [];
  const reg = {installing: {state: 'installing', postMessage: m => sent.push(m)}, waiting: null, active: null};
  const {env} = fakeEnv({register: async () => reg});
  await warmGym(env);
  assert.equal(cancelGymWarm(), true);
  assert.deepEqual(sent, [ABORT_MESSAGE], '调用返回前就已发出，之后可以立刻导航');
  assert.equal(cancelGymWarm(), false);
  assert.equal(sent.length, 1);
});

test('放弃：已装好、已有可用版本（更新安装）、等待激活、或根本没预热过，都不动', async () => {
  cancelGymWarm();
  const cases = [
    {installing: null, waiting: null, active: {state: 'activated'}},
    {installing: {state: 'installing'}, waiting: null, active: {state: 'activated'}},
    {installing: null, waiting: {state: 'installed'}, active: null},
  ];
  for (const reg of cases) {
    const sent = [];
    for (const worker of [reg.installing, reg.waiting, reg.active]) if (worker) worker.postMessage = m => sent.push(m);
    const {env} = fakeEnv({register: async () => reg});
    await warmGym(env);
    assert.equal(cancelGymWarm(), false);
    assert.equal(sent.length, 0);
  }
  assert.equal(cancelGymWarm(), false, '没预热过');
});

test('放弃：发消息失败也不影响点击后的导航', async () => {
  cancelGymWarm();
  const reg = {installing: {state: 'installing', postMessage: () => { throw new Error('worker 已失效'); }}, waiting: null, active: null};
  const {env} = fakeEnv({register: async () => reg});
  await warmGym(env);
  assert.doesNotThrow(() => cancelGymWarm());
});

test('中止消息与 gym/sw.js 补丁监听的一致', () => {
  const sw = fs.readFileSync(new URL('../gym/sw.js', import.meta.url), 'utf8');
  assert.ok(sw.includes(`e.data === '${ABORT_MESSAGE}'`), 'gym/sw.js 里监听的消息要与成长台发的一致');
  assert.equal(ABORT_MESSAGE, 'gd:abort-install');
});

test('预热只注册，不读写 openGym 的本地状态，也不预取动作图片', () => {
  const source = fs.readFileSync(new URL('../src/core/gym-warm.js', import.meta.url), 'utf8');
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(code, /localStorage|sessionStorage|indexedDB|caches\.|fetch\(|exercise-media/);
});
