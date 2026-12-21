/**
 * 任务51：通用 Gemini AI 客户端、密钥脱敏、备份隔离与设置页「AI 识别」测试（全部使用假 fetch，绝不发起真实请求）
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_API_KEY_SETTING,
  AI_MODEL_SETTING,
  DEFAULT_AI_MODEL,
  GEMINI_INTERACTIONS_ENDPOINT,
  MAX_INLINE_IMAGES_PER_REQUEST,
  RECOMMENDED_AI_MODELS,
  estimateBase64Bytes,
  normalizeThinkingLevelForModel,
  maskApiKey,
  normalizeModelName,
  resolveAIConfig,
  buildGeminiRequest,
  callGemini,
  generateStructuredJson,
  testAIConnection,
  createAIClient,
} from '../src/core/ai-client.js';
import { createMemoryDB, createSettingsHelper } from '../src/core/db.js';
import { exportBackup, deliverBackup, importBackup } from '../src/core/backup.js';
import { validateJdReport } from '../src/modules/career/ai-prompts.js';
import settingsModule, { renderAIRecognitionCard } from '../src/modules/settings/index.js';

function jsonResponse(body, status = 200) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return raw;
    },
  };
}

function interactionPayload(text, status = 'completed') {
  return {
    id: 'int_mock_1',
    status,
    steps: [
      { type: 'thought', signature: 'sig_mock' },
      { type: 'model_output', content: [{ type: 'text', text }] },
    ],
  };
}

test('请求构造：直连 generativelanguage.googleapis.com、x-goog-api-key 头、多图 base64 内联与 JSON Schema 输出', () => {
  const schema = {
    type: 'object',
    properties: { items: { type: 'array', items: { type: 'object' } } },
    required: ['items'],
  };

  const req = buildGeminiRequest({
    apiKey: '  AIzaSyMockSecretKey9876  ',
    model: '',
    prompt: '请识别餐食',
    systemInstruction: '只输出中文菜名',
    images: [
      'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==',
      { data: 'iVBORw0KGgoAAAANSUhEUg==', mimeType: 'image/png' },
    ],
    jsonSchema: schema,
  });

  assert.equal(req.url, GEMINI_INTERACTIONS_ENDPOINT);
  assert.equal(req.url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
  assert.equal(req.url.includes('AIzaSy'), false, '密钥绝不能出现在 URL 查询参数中');
  assert.equal(req.method, 'POST');
  assert.deepEqual(req.headers, {
    'Content-Type': 'application/json',
    'x-goog-api-key': 'AIzaSyMockSecretKey9876',
  });
  assert.equal('Api-Revision' in req.headers, false, '不发送已下线的 Api-Revision 头，避免浏览器 CORS 预检风险');
  assert.equal(req.model, DEFAULT_AI_MODEL);
  assert.equal(req.model, 'gemini-3.8-flash');

  const body = JSON.parse(req.body);
  assert.equal(body.model, 'gemini-3.8-flash');
  assert.equal(body.store, false);
  assert.equal(body.system_instruction, '只输出中文菜名');
  assert.deepEqual(body.response_format, {
    type: 'text',
    mime_type: 'application/json',
    schema,
  });
  assert.deepEqual(body.input, [
    { type: 'text', text: '请识别餐食' },
    { type: 'image', data: '/9j/4AAQSkZJRgABAQ==', mime_type: 'image/jpeg' },
    { type: 'image', data: 'iVBORw0KGgoAAAANSUhEUg==', mime_type: 'image/png' },
  ]);

  // 模型名规范化：兼容用户输入 "Gemini 4 Carbon" 或 "models/gemini-3.8-flash"
  assert.equal(normalizeModelName('Gemini 4 Carbon'), 'gemini-4-carbon');
  assert.equal(normalizeModelName('models/gemini-3.8-flash'), 'gemini-3.8-flash');
  assert.equal(normalizeModelName('   '), 'gemini-3.8-flash');

  // 缺少密钥或非法图片立即给出中文报错
  assert.throws(() => buildGeminiRequest({ apiKey: '', prompt: '测试' }), /填写 Gemini API 密钥/);
  assert.throws(
    () => buildGeminiRequest({ apiKey: 'AIzaTest1234', prompt: '测试', images: ['data:text/html;base64,PGh0bWw+'] }),
    /不支持的图片格式/
  );
});

test('超时与瞬时故障自动重试一次：503 / 网络异常第 2 次可成功；连续失败最多请求 2 次并返回中文原因', async () => {
  // 1) 首次 503，重试第 2 次成功
  let calls = 0;
  const recoverFetch = async () => {
    calls += 1;
    if (calls === 1) return jsonResponse({ error: { message: 'Service Unavailable' } }, 503);
    return jsonResponse(interactionPayload('{"ok":true}'), 200);
  };
  const okRes = await generateStructuredJson({
    apiKey: 'AIzaTestKey1234',
    prompt: '自检',
    fetchImpl: recoverFetch,
    retryDelayMs: 0,
    online: true,
  });
  assert.equal(okRes.ok, true);
  assert.equal(calls, 2);
  assert.equal(okRes.attempts, 2);
  assert.deepEqual(okRes.data, { ok: true });

  // 即使服务器已经返回 HTTP 头，读取响应体仍受超时控制。
  const slowBody = await generateStructuredJson({
    apiKey: 'fixture', prompt: '测试', maxRetries: 0, timeoutMs: 15, online: true,
    fetchImpl: async (_, { signal, redirect }) => {
      assert.equal(redirect, 'error');
      return { ok: true, text: () => new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      }) };
    },
  });
  assert.equal(slowBody.code, 'TIMEOUT');

  // 2) 连续两次 502：最多调用 2 次（重试 1 次），返回中文繁忙提示
  let failCalls = 0;
  const always502 = async () => {
    failCalls += 1;
    return jsonResponse({ error: { message: 'Bad Gateway' } }, 502);
  };
  const failRes = await generateStructuredJson({
    apiKey: 'AIzaTestKey1234',
    prompt: '自检',
    fetchImpl: always502,
    retryDelayMs: 0,
    online: true,
  });
  assert.equal(failRes.ok, false);
  assert.equal(failCalls, 2);
  assert.equal(failRes.attempts, 2);
  assert.match(failRes.errors[0], /Gemini 服务暂时繁忙/);

  // 3) 请求超时：AbortSignal 生效并重试一次后返回中文超时提示
  let timeoutCalls = 0;
  const hungFetch = (_url, init) =>
    new Promise((_resolve, reject) => {
      timeoutCalls += 1;
      init.signal.addEventListener('abort', () => {
        const abortErr = new Error('Aborted');
        abortErr.name = 'AbortError';
        reject(abortErr);
      });
    });

  const timeoutRes = await generateStructuredJson({
    apiKey: 'AIzaTestKey1234',
    prompt: '超时测试',
    timeoutMs: 25,
    retryDelayMs: 0,
    fetchImpl: hungFetch,
    online: true,
  });
  assert.equal(timeoutRes.ok, false);
  assert.equal(timeoutCalls, 2);
  assert.equal(timeoutRes.code, 'TIMEOUT');
  assert.match(timeoutRes.errors[0], /超时.*访问 Google/);
});

test('永久性客户端错误不盲目重试，并给出准确中文提示；非法 JSON 返回可重试错误', async () => {
  // 1) 400 API key not valid -> 不重试（仅 1 次），给出密钥/计费提示
  let keyCalls = 0;
  const invalidKeyFetch = async () => {
    keyCalls += 1;
    return jsonResponse({ error: { status: 'INVALID_ARGUMENT', message: 'API key not valid.' } }, 400);
  };
  const authRes = await generateStructuredJson({
    apiKey: 'bad_key_0000',
    model: 'gemini-4-carbon',
    prompt: '测试',
    fetchImpl: invalidKeyFetch,
    retryDelayMs: 0,
    online: true,
  });
  assert.equal(authRes.ok, false);
  assert.equal(keyCalls, 1, '密钥无效不应重复请求');
  assert.equal(authRes.code, 'AUTH_ERROR');
  assert.match(authRes.errors[0], /密钥无效.*gemini-4-carbon/);

  // 2) 404 模型不存在 -> 不重试，提示检查模型名
  let notFoundCalls = 0;
  const model404 = await generateStructuredJson({
    apiKey: 'AIzaValid1234',
    model: 'gemini-99-unknown',
    prompt: '测试',
    fetchImpl: async () => {
      notFoundCalls += 1;
      return jsonResponse({ error: { status: 'NOT_FOUND', message: 'Model not found' } }, 404);
    },
    retryDelayMs: 0,
    online: true,
  });
  assert.equal(model404.ok, false);
  assert.equal(notFoundCalls, 1);
  assert.equal(model404.code, 'MODEL_NOT_FOUND');
  assert.match(model404.errors[0], /未找到模型「gemini-99-unknown」/);

  // 3) 返回损坏的 JSON -> 中文报错且标记 INVALID_JSON
  const brokenJson = await generateStructuredJson({
    apiKey: 'AIzaValid1234',
    prompt: '测试',
    fetchImpl: async () => jsonResponse(interactionPayload('{"items": [{"name": "牛肉"')),
    online: true,
  });
  assert.equal(brokenJson.ok, false);
  assert.equal(brokenJson.code, 'INVALID_JSON');
  assert.match(brokenJson.errors[0], /JSON.*重试/);

  // 4) 离线状态直接拦截，不发起网络请求
  let offlineCalled = false;
  await assert.rejects(
    callGemini({
      apiKey: 'AIzaValid1234',
      prompt: '测试',
      online: false,
      fetchImpl: async () => {
        offlineCalled = true;
        return jsonResponse({});
      },
    }),
    /离线状态/
  );
  assert.equal(offlineCalled, false);
});

test('通用客户端可被求职 JD 结构化校验直接复用（不改求职模块代码）', async () => {
  const resumeText = '熟悉 Java 与 Spring Boot 微服务开发，做过订单高并发缓存优化。';
  const mockReport = {
    matchScore: 8,
    verdict: '投',
    hardRequirements: [{ item: '熟悉 Java 后端', status: '满足' }],
    matches: [{ point: '微服务经验匹配', evidence: '熟悉 Java 与 Spring Boot 微服务开发' }],
    gaps: [{ gap: '缺少大语言模型上线经验', howToFix: '补充个人 AI 工具工坊项目说明' }],
    resumeEdits: [{ original: '做过订单高并发缓存优化', suggestion: '量化 QPS 与延迟降幅' }],
    interviewQuestions: ['请介绍一次缓存击穿排查过程'],
  };

  const db = createMemoryDB();
  const settings = createSettingsHelper(db);
  await settings.set(AI_API_KEY_SETTING, 'AIzaCareerReuseKey5678');

  const client = createAIClient({
    settings,
    online: true,
    fetchImpl: async () => jsonResponse(interactionPayload(JSON.stringify(mockReport))),
  });

  const res = await client.generateJson({
    prompt: '分析岗位与简历匹配度',
    validator: (val) => validateJdReport(val, resumeText),
  });
  assert.equal(res.ok, true);
  assert.equal(res.data.matchScore, 8);
  assert.equal(res.data.verdict, '投');
});

test('密钥安全：脱敏只显示末四位，备份导出与分享绝不包含密钥，合并/替换恢复不丢失本机密钥', async () => {
  assert.equal(maskApiKey('AIzaSySuperSecretKey4321'), '••••••••4321');
  assert.equal(maskApiKey('AIzaSySuperSecretKey4321').includes('AIza'), false);
  assert.equal(maskApiKey('abcd'), '••••••••');
  assert.equal(maskApiKey('   '), '');

  const db = createMemoryDB();
  const secret = 'AIzaSyNeverExportThisKey8899';
  await db.put('settings', { key: AI_API_KEY_SETTING, value: secret });
  await db.put('settings', { key: AI_MODEL_SETTING, value: 'gemini-3.8-flash' });
  await db.put('meals', { id: 'm1', date: '2026-12-02', name: '鸡蛋', protein: 12.6, kcal: 155 });

  // 1) exportBackup 与 deliverBackup 导出的 JSON 均不含密钥
  const { payload, json } = await exportBackup(db);
  assert.equal(json.includes(secret), false, '导出 JSON 不得包含 API 密钥明文');
  assert.equal(json.includes(AI_API_KEY_SETTING), false, '导出 JSON 不得包含 ai.apiKey 键');
  assert.equal(payload.stores.settings.some((r) => r.key === AI_MODEL_SETTING), true);

  let sharedJson = '';
  await deliverBackup(db, async (content) => {
    sharedJson = content;
    return { ok: true, method: 'download' };
  });
  assert.equal(sharedJson.includes(secret), false);
  assert.equal((await db.get('settings', AI_API_KEY_SETTING)).value, secret, '本机数据库仍保留密钥');

  // 2) 新设备导入该备份后没有密钥，但业务数据完整
  const newPhoneDB = createMemoryDB();
  const impNew = await importBackup(newPhoneDB, json, { mode: 'replace' });
  assert.equal(impNew.ok, true);
  assert.equal(await newPhoneDB.get('settings', AI_API_KEY_SETTING), undefined);
  assert.equal(await newPhoneDB.count('meals'), 1);

  // 3) 本机已有密钥时执行 replace / merge 恢复，本机密钥保留且忽略外部备份里夹带的伪造密钥
  const forgedBackup = JSON.parse(json);
  forgedBackup.stores.settings.push({
    key: AI_API_KEY_SETTING,
    value: 'AIzaForgedExternalKey0000',
    createdAt: '2026-12-02T10:00:00Z',
    updatedAt: '2026-12-02T10:00:00Z',
  });
  await importBackup(db, forgedBackup, { mode: 'merge' });
  assert.equal((await db.get('settings', AI_API_KEY_SETTING)).value, secret);
  await importBackup(db, forgedBackup, { mode: 'replace' });
  assert.equal((await db.get('settings', AI_API_KEY_SETTING)).value, secret);
});

test('设置页「AI 识别」分组：展示隐私与网络说明、保存只显末四位、测试连接与二次确认清除密钥', async () => {
  const db = createMemoryDB();
  const settings = createSettingsHelper(db);
  let pingCount = 0;

  const aiClient = createAIClient({
    settings,
    online: true,
    fetchImpl: async (_url, init) => {
      pingCount += 1;
      assert.equal(init.headers['x-goog-api-key'], 'AIzaSyUserKey7766');
      return jsonResponse(interactionPayload('{"ok": true}'));
    },
  });

  const textOf = (n) =>
    n == null || n === false ? '' : typeof n !== 'object' ? String(n) : (n.ownText || '') + (n.children || []).map(textOf).join('');
  const makeNode = (tag, attrs = {}, ...kids) => {
    const n = {
      tag,
      attrs: { ...attrs },
      className: attrs?.className || '',
      ownText: '',
      children: [],
      listeners: {},
      disabled: false,
      append(...c) { n.children.push(...c.flat(Infinity).filter((x) => x != null && x !== false)); },
      appendChild(c) { if (c != null && c !== false) n.children.push(c); },
      replaceChildren(...c) { n.children = c.flat(Infinity).filter((x) => x != null && x !== false); },
      addEventListener(t, fn) { (n.listeners[t] ??= []).push(fn); },
      get textContent() { return textOf(n); },
      set textContent(v) { n.ownText = String(v); n.children = []; },
    };
    if (attrs?.onClick) n.onClick = attrs.onClick;
    const clsSet = () => n.className.split(/\s+/).filter(Boolean);
    n.classList = {
      add: (c) => { if (!clsSet().includes(c)) n.className = [...clsSet(), c].join(' '); },
      remove: (c) => { n.className = clsSet().filter((x) => x !== c).join(' '); },
      toggle: (c, on) => ((on ?? !clsSet().includes(c)) ? n.classList.add(c) : n.classList.remove(c)),
      contains: (c) => clsSet().includes(c),
    };
    n.append(...kids);
    return n;
  };
  const walk = (n) => (typeof n !== 'object' || !n ? [] : [n, ...(n.children || []).flatMap(walk)]);

  const fields = {};
  const toasts = [];
  const ctx = {
    db,
    settings,
    ai: aiClient,
    modules: [],
    theme: { get: () => 'light', set() {} },
    sw: { checkForUpdate: async () => ({ updated: false, message: '最新' }) },
    navigate() {},
    toast: (m) => toasts.push(m),
    ui: {
      el: makeNode,
      badge: (t) => makeNode('span', { className: 'gd-badge' }, t),
      section: ({ title, children }) => makeNode('section', { className: 'gd-section' }, makeNode('h2', null, title), children),
      card: ({ id, title, subtitle, extra, children }) =>
        makeNode('div', { id, className: 'gd-card' }, title, subtitle, extra, children),
      notice: ({ title, text, children }) => makeNode('div', { className: 'gd-notice' }, title, text, children),
      loadingState: ({ text }) => makeNode('div', { className: 'gd-loading' }, text),
      listItem: ({ title, subtitle }) => makeNode('div', null, title, subtitle),
      segmented: () => makeNode('div'),
      button: ({ text, onClick }) => makeNode('button', { onClick }, text),
      confirmDialog: async () => true,
      field: ({ label, value = '' }) => {
        const input = makeNode('input');
        input.value = value ?? '';
        const f = {
          el: makeNode('div', { className: 'gd-field' }, label),
          input,
          error: '',
          getValue: () => input.value,
          setValue: (v) => { input.value = v ?? ''; },
          setError: (e) => { f.error = e || ''; },
        };
        fields[label] = f;
        return f;
      },
    },
  };

  // 验证设置页完整路由包含「AI 识别」分组
  const pageContainer = makeNode('div');
  await settingsModule.routes[0].render(pageContainer, ctx);
  assert.match(textOf(pageContainer), /AI 识别/);

  // 单独验证 AI 识别卡片的保存、末四位显示、测试连接与清除流程
  const card = await renderAIRecognitionCard(ctx);
  const fullText1 = textOf(card);
  assert.match(fullText1, /免费额度.*改进产品/);
  assert.match(fullText1, /访问 Google/);
  assert.equal(fields['模型名称'].getValue(), 'gemini-3.8-flash');

  fields['Gemini API 密钥'].setValue('AIzaSyUserKey7766');
  fields['模型名称'].setValue('Gemini 3.8 Flash');

  const tap = async (label) => {
    const btn = walk(card).find((x) => x.tag === 'button' && textOf(x).trim() === label);
    assert.ok(btn, `未找到按钮：${label}`);
    await btn.onClick();
  };

  await tap('保存 AI 设置');
  assert.equal(fields['Gemini API 密钥'].getValue(), '', '保存后立即清空输入框中的明文密钥');
  assert.equal(fields['模型名称'].getValue(), 'gemini-3.8-flash');
  assert.equal(textOf(card).includes('AIzaSyUserKey7766'), false, '界面绝不展示完整密钥');
  assert.match(textOf(card), /••••••••7766/);

  await tap('测试连接');
  assert.equal(pingCount, 1);
  assert.match(textOf(card), /连接正常.*gemini-3\.8-flash/);

  await tap('清除本机 API 密钥');
  assert.equal(await settings.get(AI_API_KEY_SETTING, ''), '');
  assert.equal(textOf(card).includes('7766'), false);
  assert.equal(toasts.at(-1), '已清除密钥');

  // 未填密钥且离线/在线时，resolveAIConfig 均指示回退桥接
  const noKeyCfg = await resolveAIConfig(settings, { online: true });
  assert.equal(noKeyCfg.canDirectCall, false);
  assert.equal(noKeyCfg.fallbackReason, 'no_key');
});

test('任务55：generation_config 过滤废弃采样参数、thinking_level 模型档位安全钳制、图片 resolution 与体积张数边界', () => {
  // 1) 过滤已废弃的 temperature / top_p / top_k，保留合法 thinking_level 与图片 resolution
  const req38 = buildGeminiRequest({
    apiKey: 'AIzaTest38Flash',
    model: 'gemini-3.8-flash',
    prompt: '识别饭菜',
    images: [{ data: '/9j/4AAQSkZJRgABAQ==', mimeType: 'image/jpeg', resolution: 'high' }],
    generationConfig: {
      temperature: 0.2,
      top_p: 0.8,
      top_k: 40,
      thinkingLevel: 'minimal', // gemini-3.8-flash 不支持 minimal，应自动钳制为 low
      maxOutputTokens: 4096,
    },
  });
  const body38 = JSON.parse(req38.body);
  assert.equal('temperature' in (body38.generation_config || {}), false);
  assert.equal('top_p' in (body38.generation_config || {}), false);
  assert.equal('top_k' in (body38.generation_config || {}), false);
  assert.deepEqual(body38.generation_config, {
    thinking_level: 'low',
    max_output_tokens: 4096,
  });
  assert.equal(body38.input[1].resolution, 'high');

  // 2) 模型档位适配：flash-lite 保留 minimal；hydrogen 保留 xhigh，3.8-flash 将 xhigh 钳制为 high
  assert.equal(normalizeThinkingLevelForModel('minimal', 'gemini-3.5-flash-lite'), 'minimal');
  assert.equal(normalizeThinkingLevelForModel('minimal', 'gemini-4-hydrogen'), 'low');
  assert.equal(normalizeThinkingLevelForModel('xhigh', 'gemini-4-hydrogen'), 'xhigh');
  assert.equal(normalizeThinkingLevelForModel('xhigh', 'gemini-3.8-flash'), 'high');
  assert.equal(normalizeThinkingLevelForModel('medium', 'gemini-3.8-flash'), 'medium');

  // 3) 仅传废弃参数时省略空 generation_config
  const reqClean = buildGeminiRequest({
    apiKey: 'AIzaTestClean',
    prompt: '测试',
    generationConfig: { temperature: 0.5 },
  });
  assert.equal('generation_config' in JSON.parse(reqClean.body), false);

  // 4) Base64 解码字节数计算与单次图片数量上限校验
  assert.equal(estimateBase64Bytes(Buffer.from('hello').toString('base64')), 5);
  assert.equal(estimateBase64Bytes(Buffer.from('abcd').toString('base64')), 4);
  const tooMany = Array.from({ length: MAX_INLINE_IMAGES_PER_REQUEST + 1 }, () => 'data:image/jpeg;base64,AAAA');
  assert.throws(
    () => buildGeminiRequest({ apiKey: 'AIzaTest', prompt: '测试', images: tooMany }),
    /最多支持 3600 张/
  );
  assert.throws(
    () => buildGeminiRequest({ apiKey: 'AIzaTest', prompt: '测试', images: [{ data: 'AAAA', mimeType: 'image/jpeg', resolution: 'super_hd' }] }),
    /分辨率档位/
  );

  // 5) 推荐模型列表包含默认且支持免费额度的 gemini-3.8-flash
  assert.equal(RECOMMENDED_AI_MODELS[0].id, 'gemini-3.8-flash');
  assert.equal(RECOMMENDED_AI_MODELS[0].freeTier, true);
});

test('任务55：Interactions API snake_case 错误码——区分 429 日配额耗尽与分钟限流、识别安全过滤、地区受限与付费模型权限', async () => {
  // 1) 429 quota_exceeded（日配额耗尽）不盲目重试；rate_limit_exceeded（分钟限流）自动重试 1 次
  let dailyCalls = 0;
  const dailyRes = await generateStructuredJson({
    apiKey: 'AIzaValid1234',
    prompt: '测试日配额',
    retryDelayMs: 0,
    online: true,
    fetchImpl: async () => {
      dailyCalls += 1;
      return jsonResponse({ error: { code: 'quota_exceeded', message: 'You have exceeded your daily quota.' } }, 429);
    },
  });
  assert.equal(dailyRes.ok, false);
  assert.equal(dailyRes.code, 'RATE_LIMITED');
  assert.equal(dailyCalls, 1, '日配额用尽时不应立即重试');
  assert.match(dailyRes.errors[0], /配额已用尽.*复制粘贴桥接/);

  let rpmCalls = 0;
  const rpmRes = await generateStructuredJson({
    apiKey: 'AIzaValid1234',
    prompt: '测试分钟限流',
    retryDelayMs: 0,
    online: true,
    fetchImpl: async () => {
      rpmCalls += 1;
      if (rpmCalls === 1) {
        return jsonResponse({ error: { code: 'rate_limit_exceeded', message: 'Too many requests per minute.' } }, 429);
      }
      return jsonResponse(interactionPayload('{"ok": true}'), 200);
    },
  });
  assert.equal(rpmRes.ok, true);
  assert.equal(rpmCalls, 2, '每分钟限流可重试一次恢复');

  // 2) HTTP 400 + error.code: "safety" / "spii" 识别为 SAFETY_BLOCKED（不重试）
  let safetyCalls = 0;
  const safetyRes = await generateStructuredJson({
    apiKey: 'AIzaValid1234',
    prompt: '测试安全过滤',
    retryDelayMs: 0,
    online: true,
    fetchImpl: async () => {
      safetyCalls += 1;
      return jsonResponse(
        { error: { code: 'spii', message: 'Sensitive Personally Identifiable Information blocked the request.' } },
        400
      );
    },
  });
  assert.equal(safetyRes.ok, false);
  assert.equal(safetyCalls, 1);
  assert.equal(safetyRes.code, 'SAFETY_BLOCKED');
  assert.match(safetyRes.errors[0], /安全或隐私过滤/);

  // 3) 403 地区网络受限 vs 免费密钥误调付费专属模型 vs 501 非多模态模型
  const regionRes = await generateStructuredJson({
    apiKey: 'AIzaValid1234',
    prompt: '测试地区',
    online: true,
    fetchImpl: async () =>
      jsonResponse({ error: { code: 'permission_denied', message: 'User location is not supported for the API use.' } }, 403),
  });
  assert.equal(regionRes.code, 'AUTH_ERROR');
  assert.match(regionRes.errors[0], /地区暂不支持.*复制粘贴桥接/);

  const paidOnlyRes = await generateStructuredJson({
    apiKey: 'AIzaValid1234',
    model: 'gemini-4-carbon',
    prompt: '测试付费层模型',
    online: true,
    fetchImpl: async () =>
      jsonResponse({ error: { code: 'permission_denied', message: 'Model requires paid tier.' } }, 403),
  });
  assert.equal(paidOnlyRes.code, 'AUTH_ERROR');
  assert.match(paidOnlyRes.errors[0], /gemini-3\.8-flash/);

  const ttsModelRes = await generateStructuredJson({
    apiKey: 'AIzaValid1234',
    model: 'gemini-3.8-flash-tts',
    prompt: '测试非多模态模型',
    online: true,
    fetchImpl: async () =>
      jsonResponse({ error: { code: 'unimplemented', message: 'Structured output is not supported.' } }, 501),
  });
  assert.equal(ttsModelRes.code, 'UNSUPPORTED_FEATURE');
  assert.match(ttsModelRes.errors[0], /不支持图片理解或结构化 JSON/);
});
