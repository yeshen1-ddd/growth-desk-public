/**
 * 任务76：iOS 26 主屏网页应用兼容性修复专项单元测试
 * 覆盖：
 * 1. JSON 文件导入选择器（备份恢复、计划包、求职公司库）补齐 text/plain，避免 iOS「文件」App 置灰 .json
 * 2. 备份回退下载延长 Blob URL 存活期（60s），避免 iOS 下载确认框超过 1s 导致失效
 * 3. sw.js 安装阶段不强行 skipWaiting，仅在收到 SKIP_WAITING 消息时切换
 * 4. app.js Service Worker 生命周期：updateViaCache: 'none'、首次安装不强刷、新版弹提示条点击后刷新、前台恢复节流检查、手动检查等待 installing
 * 5. Web Push 订阅：VAPID Base64url 无填充/空白容错解码、已授权状态不重复请求权限、校验 reg.pushManager
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createServer } from 'node:http';
import { BACKUP_URL_REVOKE_MS, shareOrDownloadBackup } from '../src/core/backup.js';
import { SW_FOREGROUND_CHECK_INTERVAL_MS, setupServiceWorker } from '../src/app.js';
import { decodeVapidPublicKey, serverCard } from '../src/modules/settings/server.js';
import { createMemoryDB, createSettingsHelper } from '../src/core/db.js';
import { makeHandler, hash } from '../api/_lib/server.mjs';

test('iOS 文件选择器：备份恢复、计划包导入、公司库导入均包含 .json,application/json,text/plain', () => {
  const files = [
    new URL('../src/modules/settings/index.js', import.meta.url),
    new URL('../src/modules/settings/plan-import.js', import.meta.url),
    new URL('../src/modules/career/views.js', import.meta.url),
  ];
  for (const url of files) {
    const src = fs.readFileSync(url, 'utf8');
    assert.match(
      src,
      /\.json,application\/json,text\/plain/,
      `${url.pathname} 缺少 text/plain，iOS「文件」App 可能置灰 .json 文件`
    );
  }
});

test('备份下载回退：Blob URL 保留 60 秒供 iOS 下载确认弹窗读取，不会在 1 秒内提前吊销', async () => {
  assert.equal(BACKUP_URL_REVOKE_MS, 60000);
  const prevDoc = globalThis.document;
  const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const prevCreate = URL.createObjectURL;
  const prevRevoke = URL.revokeObjectURL;
  const prevSetTimeout = globalThis.setTimeout;

  let clickedAnchor = null;
  let scheduledDelay = null;
  let scheduledFn = null;
  const revoked = [];

  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
  URL.createObjectURL = () => 'blob:https://growth.local/backup-json';
  URL.revokeObjectURL = (u) => revoked.push(u);
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'a');
      return {
        style: {},
        click() {
          clickedAnchor = this;
        },
        remove() {
          this.removed = true;
        },
      };
    },
    body: {
      appendChild() {},
    },
  };
  globalThis.setTimeout = (fn, ms) => {
    scheduledFn = fn;
    scheduledDelay = ms;
    return { unref() {} };
  };

  try {
    const res = await shareOrDownloadBackup('{"ok":true}', 'growth-desk-backup-2026-12-07.json');
    assert.deepEqual(res, {
      ok: true,
      method: 'download',
      filename: 'growth-desk-backup-2026-12-07.json',
    });
    assert.ok(clickedAnchor);
    assert.equal(clickedAnchor.download, 'growth-desk-backup-2026-12-07.json');
    assert.equal(scheduledDelay, 60000);
    assert.equal(revoked.length, 0, '点击瞬间不能立即吊销 Blob URL');
    scheduledFn();
    assert.deepEqual(revoked, ['blob:https://growth.local/backup-json']);
    assert.equal(clickedAnchor.removed, true);
  } finally {
    globalThis.document = prevDoc;
    if (prevNav) Object.defineProperty(globalThis, 'navigator', prevNav);
    else delete globalThis.navigator;
    URL.createObjectURL = prevCreate;
    URL.revokeObjectURL = prevRevoke;
    globalThis.setTimeout = prevSetTimeout;
  }
});

test('sw.js：install 阶段不主动 skipWaiting（避免打断正在填写的页面），收到 SKIP_WAITING 消息才触发', async () => {
  const scope = 'https://local.test/';
  const source = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  let skipWaitingCalls = 0;
  const events = {};
  const caches = {
    open: async () => ({
      addAll: async () => {},
    }),
  };
  const location = new URL('sw.js', scope);
  const self = {
    location,
    registration: { scope },
    skipWaiting() {
      skipWaitingCalls += 1;
    },
    clients: { claim() {} },
    addEventListener(type, fn) {
      events[type] = fn;
    },
  };
  vm.runInNewContext(source, {
    URL,
    Response,
    caches,
    self,
    location,
    fetch: async () => new Response('ok'),
    Request: class {
      constructor(u) {
        this.url = new URL(u, scope).href;
      }
    },
  });

  let installTask;
  events.install({ waitUntil: (p) => (installTask = p) });
  await installTask;
  assert.equal(skipWaitingCalls, 0, 'install 完成后应停在 waiting，不应无条件 skipWaiting');

  events.message({ data: { type: 'OTHER' } });
  assert.equal(skipWaitingCalls, 0);

  events.message({ data: { type: 'SKIP_WAITING' } });
  assert.equal(skipWaitingCalls, 1, '用户点击更新提示条发送 SKIP_WAITING 后才执行 skipWaiting');
});

test('setupServiceWorker：updateViaCache=none、首装不强刷、新版弹提示条点击才刷新、切回前台检查、手动检查等待 installing', async () => {
  const makeEmitter = () => {
    const map = {};
    return {
      listeners: map,
      addEventListener(type, fn) {
        (map[type] ??= []).push(fn);
      },
      removeEventListener(type, fn) {
        map[type] = (map[type] || []).filter((f) => f !== fn);
      },
      async emit(type) {
        for (const fn of [...(map[type] || [])]) await fn();
      },
    };
  };

  const fakeEl = (tag, attrs, ...children) => ({
    tag,
    attrs: attrs || {},
    children,
    click: () => attrs?.onClick?.(),
  });

  // 1) 首次安装（初始无 controller）：clients.claim() 触发 controllerchange 时绝不 reload
  let reloads = 0;
  let regOpts = null;
  let updateCalls = 0;
  const swContainer1 = { ...makeEmitter(), controller: null };
  const reg1 = {
    ...makeEmitter(),
    waiting: null,
    installing: null,
    async update() {
      updateCalls += 1;
    },
  };
  swContainer1.register = async (url, opts) => {
    regOpts = { url, opts };
    return reg1;
  };
  const win1 = { ...makeEmitter(), location: { reload: () => (reloads += 1) } };
  const doc1 = { ...makeEmitter(), hidden: false, body: { contains: () => false } };
  const shell1 = { children: [], appendChild(n) { this.children.push(n); } };

  setupServiceWorker(shell1, {
    navigator: { serviceWorker: swContainer1, onLine: true },
    window: win1,
    document: doc1,
    el: fakeEl,
  });
  await win1.emit('load');
  assert.deepEqual(regOpts, {
    url: './sw.js',
    opts: { scope: './', updateViaCache: 'none' },
  });

  // 首次安装完成并 claim 页面
  swContainer1.controller = { id: 'sw_v1' };
  await swContainer1.emit('controllerchange');
  assert.equal(reloads, 0, '首次安装接管页面时不能强行 reload');
  assert.equal(shell1.children.length, 0);

  // 2) 已有旧版 controller 时发现新版：停在 waiting 并弹出提示条，不自动刷新；点击提示条才发送 SKIP_WAITING 并在 controllerchange 刷新
  const posted = [];
  const nextWorker = {
    ...makeEmitter(),
    state: 'installing',
    postMessage: (msg) => posted.push(msg),
  };
  reg1.installing = nextWorker;
  await reg1.emit('updatefound');
  nextWorker.state = 'installed';
  reg1.waiting = nextWorker;
  reg1.installing = null;
  await nextWorker.emit('statechange');

  assert.equal(reloads, 0, '新版本下载完成后不能静默强刷页面');
  assert.equal(shell1.children.length, 1, '应挂载底部更新提示条');
  shell1.children[0].click();
  assert.deepEqual(posted, [{ type: 'SKIP_WAITING' }]);

  swContainer1.controller = { id: 'sw_v2' };
  await swContainer1.emit('controllerchange');
  await swContainer1.emit('controllerchange');
  assert.equal(reloads, 1, 'controllerchange 只刷新一次');

  // 3) 后台切回前台（超过 5 分钟节流窗口）自动检查更新；手动 checkForUpdate 等待 installing 进入 waiting
  const realNow = Date.now;
  let nowMs = 1_000_000;
  Date.now = () => nowMs;
  try {
    const swContainer2 = { ...makeEmitter(), controller: { id: 'sw_v1' } };
    let checks = 0;
    const reg2 = {
      ...makeEmitter(),
      waiting: null,
      installing: null,
      async update() {
        checks += 1;
        const worker = { ...makeEmitter(), state: 'installing', postMessage() {} };
        reg2.installing = worker;
        queueMicrotask(() => {
          worker.state = 'installed';
          reg2.installing = null;
          reg2.waiting = worker;
          worker.emit('statechange');
        });
      },
    };
    swContainer2.register = async () => reg2;
    const win2 = { ...makeEmitter(), location: { reload() {} } };
    const doc2 = { ...makeEmitter(), hidden: false, body: { contains: () => false } };
    const shell2 = { children: [], appendChild(n) { this.children.push(n); } };

    const mgr = setupServiceWorker(shell2, {
      navigator: { serviceWorker: swContainer2, onLine: true },
      window: win2,
      document: doc2,
      el: fakeEl,
    });
    await win2.emit('load');

    // 1 分钟内切回前台：节流跳过
    nowMs += 60_000;
    await doc2.emit('visibilitychange');
    assert.equal(checks, 0);

    // 超过 5 分钟切回前台：自动调用 update()
    nowMs += SW_FOREGROUND_CHECK_INTERVAL_MS;
    await doc2.emit('visibilitychange');
    assert.equal(checks, 1);

    // 手动点「检查应用更新」：等待 installing 完成后识别 waiting 并返回发现新版本
    reg2.waiting = null;
    const res = await mgr.checkForUpdate();
    assert.equal(res.updated, true);
    assert.match(res.message, /发现新版本/);
  } finally {
    Date.now = realNow;
  }
});

test('Web Push 订阅：VAPID Base64url 无填充与空白解码、已获通知权限时不重复弹窗并校验 pushManager', async (t) => {
  // 1) 标准 65 字节未压缩 P-256 公钥在 base64url 下为 87 字符（无 = 号，含 - 与 _）
  const rawBytes = Uint8Array.from({ length: 65 }, (_, i) => (i === 0 ? 4 : (i * 37 + 251) & 0xff));
  const b64url = Buffer.from(rawBytes).toString('base64url');
  assert.equal(b64url.length, 87);
  assert.deepEqual(decodeVapidPublicKey(`  ${b64url}\n`), rawBytes);
  assert.throws(() => decodeVapidPublicKey('   '), /未返回有效的推送公钥/);
  assert.throws(() => decodeVapidPublicKey('***invalid***'), /推送公钥格式无效/);

  // 2) 模拟 iOS 26 主屏应用已获通知权限（permission === 'granted'），点击「保存提醒计划」直接订阅并上报服务端
  const env = {
    ACCESS_HASH: hash('push-token'),
    APP_ORIGIN: 'https://growth.invalid',
    QSTASH_TOKEN: 'qstash-test',
    TICK_SECRET: 'tick-test',
    VAPID_PUBLIC_KEY: b64url,
    VAPID_PRIVATE_KEY: 'private-test',
    VAPID_SUBJECT: 'mailto:test@growth.invalid',
  };
  const store = new Map();
  const command = async (op, k, v) => {
    if (op === 'EVAL') return 1;
    if (op === 'GET') return store.get(k);
    if (op === 'DEL') return store.delete(k);
    if (op === 'SET') {
      store.set(k, v);
      return 'OK';
    }
    throw Error('unexpected redis op');
  };
  const handler = makeHandler({
    env,
    command,
    net: async () => Response.json({}),
  });
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    req.body = JSON.parse(raw || '{}');
    await handler(req, res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;

  const prevFetch = globalThis.fetch;
  const prevNotif = globalThis.Notification;
  const prevPushMgr = globalThis.PushManager;
  const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  let requestPermissionCalls = 0;
  let subscribedOptions = null;
  const fakeSub = {
    endpoint: 'https://web.push.apple.com/ios26-home-screen-sub',
    keys: { p256dh: 'p'.repeat(87), auth: 'a'.repeat(22) },
    toJSON() {
      return { endpoint: this.endpoint, keys: this.keys };
    },
  };

  globalThis.fetch = (url, opts) => prevFetch(String(url).startsWith('/') ? origin + url : url, opts);
  globalThis.Notification = {
    permission: 'granted',
    requestPermission: async () => {
      requestPermissionCalls += 1;
      return 'granted';
    },
  };
  globalThis.PushManager = function PushManager() {};
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      serviceWorker: {
        ready: Promise.resolve({
          pushManager: {
            getSubscription: async () => null,
            subscribe: async (opts) => {
              subscribedOptions = opts;
              return fakeSub;
            },
          },
        }),
      },
    },
  });

  try {
    const s = createSettingsHelper(createMemoryDB());
    await s.set('cloud.access', 'push-token');
    const buttons = new Map();
    const inputs = [];
    const toasts = [];
    const ui = {
      el: (tag, attrs, ...children) => {
        const node = { tag, value: attrs?.value ?? '', checked: Boolean(attrs?.checked), ...attrs, children };
        if (tag === 'input') inputs.push(node);
        return node;
      },
      card: (x) => x,
      button: (x) => (buttons.set(x.text, x), x),
    };
    await serverCard({ ui, settings: s, navigate() {}, toast: (m) => toasts.push(m) });
    // 打开补剂提醒开关（inputs: 0=access, 1=relay, 2=password, 3=auto, 4=supplement checkbox, 5=supplement time）
    const suppCheck = inputs.find((n) => n.id === 'gd-srv-rem-supplement');
    suppCheck.checked = true;

    await buttons.get('保存提醒计划').onClick();
    assert.equal(requestPermissionCalls, 0, '已为 granted 时不再重复调用 requestPermission 消耗手势');
    assert.equal(subscribedOptions.userVisibleOnly, true);
    assert.deepEqual(subscribedOptions.applicationServerKey, rawBytes);
    assert.deepEqual(await s.get('cloud.times'), { supplement: '09:00' });
    assert.ok(toasts.includes('提醒计划已保存'));
  } finally {
    globalThis.fetch = prevFetch;
    globalThis.Notification = prevNotif;
    globalThis.PushManager = prevPushMgr;
    if (prevNav) Object.defineProperty(globalThis, 'navigator', prevNav);
    else delete globalThis.navigator;
  }
});
