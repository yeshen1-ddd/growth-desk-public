/**
 * 成长台通用 Gemini AI 直连客户端（零依赖，浏览器与 Node 测试同构）
 * - 使用 fetch 直连 generativelanguage.googleapis.com（Interactions API）
 * - 通过 x-goog-api-key 请求头传递密钥（绝不拼接在 URL 查询参数中）
 * - 支持多张图片 Base64 内联输入与 JSON Schema 结构化输出
 * - 内置超时控制、瞬时故障自动重试一次、全中文错误提示
 * - 离线或未配置密钥时返回明确的回退状态，由调用方自动切回复制粘贴桥接
 */
import { cloudRequest } from './cloud-request.js';
import { extractFirstStructure, extractJsonFromReply, parseReply } from './ai-bridge.js';

import { COMPAT, PROVIDER_SETTING, BASE_SETTING, MODEL_SETTING, KEY_SETTING, normalizeBaseURL,
  compatibleBody, rejectsFormat, compatibleHttpMessage } from './compatible-provider.js';

export const AI_API_KEY_SETTING = 'ai.apiKey';
export const AI_MODEL_SETTING = 'ai.model';
export const DEFAULT_AI_MODEL = 'gemini-3.8-flash';
export const GEMINI_INTERACTIONS_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
export const DEFAULT_TIMEOUT_MS = 45000;
export const TEST_CONNECTION_TIMEOUT_MS = 15000;
export const DEFAULT_RETRY_DELAY_MS = 500;
export const MAX_INLINE_IMAGES_PER_REQUEST = 3600;
export const MAX_SINGLE_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_TOTAL_INLINE_BYTES = 70 * 1024 * 1024;

export const RECOMMENDED_AI_MODELS = Object.freeze([
  {
    id: 'gemini-3.8-flash',
    label: 'Gemini 3.8 Flash（默认推荐）',
    freeTier: true,
    note: '支持免费额度，速度与多模态识别均衡',
  },
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    freeTier: true,
    note: '支持免费额度，新一代快速多模态模型，复杂拼盘细节更强',
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite',
    freeTier: true,
    note: '支持免费额度，极速低耗，适合简单单品',
  },
  {
    id: 'gemini-4-argon',
    label: 'Gemini 4 Argon（仅付费层）',
    freeTier: false,
    note: '高阶推理模型，免费密钥不可用',
  },
  {
    id: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon（仅付费层）',
    freeTier: false,
    note: '旗舰深度推理模型，免费密钥不可用',
  },
]);

const RETRYABLE_HTTP_STATUS = new Set([408, 429, 500, 502, 503, 504]);
const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);
const ALLOWED_IMAGE_RESOLUTIONS = new Set(['unspecified', 'low', 'medium', 'high', 'ultra_high']);
const ALLOWED_THINKING_LEVELS = new Set(['minimal', 'low', 'medium', 'high', 'xhigh']);
const ALLOWED_THINKING_SUMMARIES = new Set(['auto', 'none']);
const BLOCKED_ERROR_CODES = new Set([
  'safety',
  'recitation',
  'language',
  'prohibited_content',
  'spii',
  'blocklist',
  'image_safety',
  'image_prohibited_content',
  'image_recitation',
  'image_other',
  'content_blocked',
  'jailbreak',
]);

export class AIClientError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {{ status?: number | null, retryable?: boolean, attempts?: number, cause?: unknown }} [meta]
   */
  constructor(code, message, meta = {}) {
    super(message);
    this.name = 'AIClientError';
    this.code = code;
    this.status = meta.status ?? null;
    this.retryable = Boolean(meta.retryable);
    this.attempts = meta.attempts ?? 1;
    if (meta.cause !== undefined) {
      this.cause = meta.cause;
    }
  }
}

/**
 * 规范化模型名称：留空默认 gemini-3.8-flash；兼容用户输入 "Gemini 4 Carbon" 或 "models/xxx"
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeModelName(raw) {
  if (typeof raw !== 'string') return DEFAULT_AI_MODEL;
  let cleaned = raw.trim();
  if (!cleaned) return DEFAULT_AI_MODEL;
  if (/^models\//i.test(cleaned)) {
    cleaned = cleaned.slice(7).trim();
  }
  cleaned = cleaned.toLowerCase().replace(/\s+/g, '-');
  return cleaned || DEFAULT_AI_MODEL;
}

/**
 * 脱敏展示 API 密钥：界面只显示末四位（长度不足 5 位时全部掩码，绝不暴露完整密钥）
 * @param {unknown} rawKey
 * @returns {string}
 */
export function maskApiKey(rawKey) {
  if (typeof rawKey !== 'string') return '';
  const trimmed = rawKey.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 4) return '••••••••';
  return `••••••••${trimmed.slice(-4)}`;
}

/**
 * 检测当前设备是否在线（允许单测注入布尔值或检测函数）
 * @param {boolean | (() => boolean)} [onlineOverride]
 * @returns {boolean}
 */
export function isDeviceOnline(onlineOverride) {
  if (typeof onlineOverride === 'boolean') return onlineOverride;
  if (typeof onlineOverride === 'function') return Boolean(onlineOverride());
  if (typeof globalThis.navigator !== 'undefined' && 'onLine' in globalThis.navigator) {
    return Boolean(globalThis.navigator.onLine);
  }
  return true;
}

/**
 * 读取当前 AI 配置与直连可用状态（未配密钥或离线时指示自动回退桥接）
 * @param {{ get?: (key: string, fallback?: any) => Promise<any> | any } | Record<string, any> | null} settings
 * @param {{ online?: boolean | (() => boolean) }} [opts]
 */
export async function resolveAIConfig(settings, opts = {}) {
  const get = (key, fallback) => typeof settings?.get === 'function' ? settings.get(key, fallback) : settings?.[key] ?? fallback;
  if (await get('cloud.relay', false) === true) {
    const online=isDeviceOnline(opts.online), hasAccess=!!await get('cloud.access','');
    return {provider:'relay',model:'服务器模型',apiKey:'',hasKey:false,online,canDirectCall:online&&hasAccess,
      fallbackReason:!online?'offline':!hasAccess?'no_key':null,fallbackMessage:'中转需要联网和访问口令，离线时使用复制粘贴。'};
  }
  if ((opts.provider ?? await get(PROVIDER_SETTING, 'gemini')) === COMPAT) {
    const [rawBase, rawModel, credential] = await Promise.all([get(BASE_SETTING, ''), get(MODEL_SETTING, ''), get(KEY_SETTING, null)]);
    let baseURL = '';
    try { baseURL = normalizeBaseURL(rawBase); } catch { /* 未配置或备份中的地址无效 */ }
    const model = typeof rawModel === 'string' ? rawModel.trim() : '';
    const apiKey = baseURL && credential?.baseURL === baseURL && typeof credential.key === 'string' ? credential.key.trim() : '';
    const online = isDeviceOnline(opts.online);
    const fallbackReason = !baseURL || !model ? 'incomplete' : !apiKey ? 'no_key' : !online ? 'offline' : null;
    return { provider: COMPAT, baseURL, model, apiKey, hasKey: !!apiKey, maskedKey: maskApiKey(apiKey), online,
      canDirectCall: !fallbackReason, fallbackReason, fallbackMessage: fallbackReason ? '兼容接口配置不完整或设备离线，请检查设置或使用复制粘贴桥接。' : '' };
  }
  let rawKey = '';
  let rawModel = DEFAULT_AI_MODEL;

  if (settings && typeof settings.get === 'function') {
    const [k, m] = await Promise.all([
      settings.get(AI_API_KEY_SETTING, ''),
      settings.get(AI_MODEL_SETTING, DEFAULT_AI_MODEL),
    ]);
    rawKey = typeof k === 'string' ? k : '';
    rawModel = typeof m === 'string' ? m : DEFAULT_AI_MODEL;
  } else if (settings && typeof settings === 'object') {
    rawKey = typeof settings[AI_API_KEY_SETTING] === 'string' ? settings[AI_API_KEY_SETTING] : '';
    rawModel = typeof settings[AI_MODEL_SETTING] === 'string' ? settings[AI_MODEL_SETTING] : DEFAULT_AI_MODEL;
  }

  const apiKey = rawKey.trim();
  const hasKey = apiKey.length > 0;
  const model = normalizeModelName(rawModel);
  const online = isDeviceOnline(opts.online);

  if (!hasKey) {
    return {
      apiKey: '',
      hasKey: false,
      maskedKey: '',
      model,
      online,
      canDirectCall: false,
      fallbackReason: 'no_key',
      fallbackMessage: '尚未配置 Gemini API 密钥，已自动切换为复制粘贴桥接模式。',
    };
  }

  if (!online) {
    return {
      apiKey,
      hasKey: true,
      maskedKey: maskApiKey(apiKey),
      model,
      online: false,
      canDirectCall: false,
      fallbackReason: 'offline',
      fallbackMessage: '当前处于离线状态，已自动切换为复制粘贴桥接模式。',
    };
  }

  return {
    apiKey,
    hasKey: true,
    maskedKey: maskApiKey(apiKey),
    model,
    online: true,
    canDirectCall: true,
    fallbackReason: null,
    fallbackMessage: '',
  };
}

/**
 * 估算纯净 Base64 字符串解码后的原始字节数
 * @param {string} cleanBase64
 * @returns {number}
 */
export function estimateBase64Bytes(cleanBase64) {
  if (!cleanBase64) return 0;
  let padding = 0;
  if (cleanBase64.endsWith('==')) padding = 2;
  else if (cleanBase64.endsWith('=')) padding = 1;
  return Math.max(0, Math.floor((cleanBase64.length * 3) / 4) - padding);
}

/**
 * 针对不同 Gemini 模型归一化安全的 thinking_level：
 * - gemini-3.8-flash 与 gemini-4-* 不支持 minimal（官方明确会报 400），自动钳制为 low
 * - xhigh 仅 gemini-4-hydrogen / gemini-4-neon 支持，其余模型自动钳制为 high
 * @param {unknown} rawLevel
 * @param {string} model
 * @returns {string | null}
 */
export function normalizeThinkingLevelForModel(rawLevel, model = DEFAULT_AI_MODEL) {
  if (typeof rawLevel !== 'string') return null;
  const level = rawLevel.trim().toLowerCase();
  if (!ALLOWED_THINKING_LEVELS.has(level)) return null;
  if (level === 'minimal' && !/flash-lite/i.test(model)) {
    return 'low';
  }
  if (level === 'xhigh' && !/^gemini-4-(?:hydrogen|neon)\b/i.test(model)) {
    return 'high';
  }
  return level;
}

/**
 * 清洗并构造符合 Gemini 3.8 / 4 规范的 generation_config（主动过滤已废弃的 temperature / top_p / top_k）
 * @param {Record<string, any> | null | undefined} rawConfig
 * @param {string} model
 * @returns {Record<string, any> | null}
 */
function buildGenerationConfig(rawConfig, model) {
  if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) return null;
  const out = {};

  const thinkingLevel = normalizeThinkingLevelForModel(
    rawConfig.thinkingLevel ?? rawConfig.thinking_level,
    model
  );
  if (thinkingLevel) {
    out.thinking_level = thinkingLevel;
  }

  const rawSummaries = rawConfig.thinkingSummaries ?? rawConfig.thinking_summaries;
  if (typeof rawSummaries === 'string') {
    const summaries = rawSummaries.trim().toLowerCase();
    if (ALLOWED_THINKING_SUMMARIES.has(summaries)) {
      out.thinking_summaries = summaries;
    }
  }

  const maxTokens = rawConfig.maxOutputTokens ?? rawConfig.max_output_tokens;
  if (typeof maxTokens === 'number' && Number.isInteger(maxTokens) && maxTokens > 0) {
    out.max_output_tokens = maxTokens;
  }

  if (typeof rawConfig.seed === 'number' && Number.isInteger(rawConfig.seed)) {
    out.seed = rawConfig.seed;
  }

  const stopSeq = rawConfig.stopSequences ?? rawConfig.stop_sequences;
  if (Array.isArray(stopSeq)) {
    const cleaned = stopSeq.filter((s) => typeof s === 'string' && s.length > 0);
    if (cleaned.length > 0) {
      out.stop_sequences = cleaned;
    }
  }

  return Object.keys(out).length > 0 ? out : null;
}

/**
 * 解析并清洗内联图片输入（支持 data URL 或纯 Base64 字符串或 { data, mimeType, resolution } 对象）
 * @param {string | { data?: string, dataUrl?: string, mimeType?: string, mime_type?: string, resolution?: string }} input
 * @returns {{ data: string, mimeType: string, resolution?: string }}
 */
export function normalizeInlineImage(input) {
  let raw = '';
  let mimeType = 'image/jpeg';
  let resolution = '';

  if (typeof input === 'string') {
    raw = input.trim();
  } else if (input && typeof input === 'object') {
    raw = String(input.data ?? input.dataUrl ?? '').trim();
    mimeType = String(input.mimeType ?? input.mime_type ?? 'image/jpeg').trim().toLowerCase() || 'image/jpeg';
    if (typeof input.resolution === 'string' && input.resolution.trim()) {
      resolution = input.resolution.trim().toLowerCase();
    }
  }

  const dataUrlMatch = /^data:([^;,]+);base64,([\s\S]+)$/i.exec(raw);
  if (dataUrlMatch) {
    mimeType = dataUrlMatch[1].trim().toLowerCase();
    raw = dataUrlMatch[2];
  }

  if (mimeType === 'image/jpg') mimeType = 'image/jpeg';
  if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
    throw new AIClientError(
      'UNSUPPORTED_IMAGE',
      `不支持的图片格式（${mimeType || '未知'}），请使用 JPG、PNG、WebP 或 HEIC 照片。`
    );
  }

  if (resolution && !ALLOWED_IMAGE_RESOLUTIONS.has(resolution)) {
    throw new AIClientError('INVALID_IMAGE_RESOLUTION', `不支持的图片分辨率档位（${resolution}）。`);
  }

  const cleanBase64 = raw.replace(/\s+/g, '');
  if (!cleanBase64 || !/^[A-Za-z0-9+/=]+$/.test(cleanBase64)) {
    throw new AIClientError('INVALID_IMAGE_DATA', '图片编码数据无效，请重新拍照或选择图片。');
  }

  if (estimateBase64Bytes(cleanBase64) > MAX_SINGLE_IMAGE_BYTES) {
    throw new AIClientError(
      'PAYLOAD_TOO_LARGE',
      '单张照片体积超过 20 MB 上限，请裁剪或重新拍摄后再试。'
    );
  }

  const normalized = { data: cleanBase64, mimeType };
  if (resolution && resolution !== 'unspecified') {
    normalized.resolution = resolution;
  }
  return normalized;
}

/**
 * 构造发往 generativelanguage.googleapis.com 的请求参数（纯函数，便于直接单测）
 * @param {{
 *   apiKey: string,
 *   model?: string,
 *   prompt: string,
 *   systemInstruction?: string,
 *   images?: Array<string | { data?: string, dataUrl?: string, mimeType?: string, resolution?: string }>,
 *   expectJson?: boolean,
 *   jsonSchema?: Record<string, any> | null,
 *   generationConfig?: Record<string, any> | null,
 * }} opts
 */
export function buildGeminiRequest(opts) {
  const apiKey = typeof opts?.apiKey === 'string' ? opts.apiKey.trim() : '';
  if (!apiKey) {
    throw new AIClientError('NO_API_KEY', '请先在「设置 → AI 识别」中填写 Gemini API 密钥。');
  }

  const prompt = typeof opts?.prompt === 'string' ? opts.prompt.trim() : '';
  if (!prompt) {
    throw new AIClientError('EMPTY_PROMPT', '发送给 AI 的提示词不能为空。');
  }

  const rawImages = Array.isArray(opts?.images) ? opts.images : [];
  if (rawImages.length > MAX_INLINE_IMAGES_PER_REQUEST) {
    throw new AIClientError(
      'PAYLOAD_TOO_LARGE',
      `单次请求最多支持 ${MAX_INLINE_IMAGES_PER_REQUEST} 张图片，请分批识别。`
    );
  }

  const model = normalizeModelName(opts?.model);
  const images = rawImages.map(normalizeInlineImage);
  const totalImageBytes = images.reduce((sum, img) => sum + estimateBase64Bytes(img.data), 0);
  if (totalImageBytes > MAX_TOTAL_INLINE_BYTES) {
    throw new AIClientError(
      'PAYLOAD_TOO_LARGE',
      '上传的照片总体积过大（接近或超过内联请求上限），请减少单次照片张数后重试。'
    );
  }

  const expectJson = opts?.expectJson !== false;

  const input = [
    { type: 'text', text: prompt },
    ...images.map((img) => ({
      type: 'image',
      data: img.data,
      mime_type: img.mimeType,
      ...(img.resolution ? { resolution: img.resolution } : {}),
    })),
  ];

  const bodyObject = {
    model,
    store: false,
    input,
  };

  if (typeof opts?.systemInstruction === 'string' && opts.systemInstruction.trim()) {
    bodyObject.system_instruction = opts.systemInstruction.trim();
  }

  const generationConfig = buildGenerationConfig(opts?.generationConfig, model);
  if (generationConfig) {
    bodyObject.generation_config = generationConfig;
  }

  if (expectJson) {
    bodyObject.response_format = {
      type: 'text',
      mime_type: 'application/json',
      ...(opts?.jsonSchema ? { schema: opts.jsonSchema } : {}),
    };
  }

  return {
    url: GEMINI_INTERACTIONS_ENDPOINT,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    model,
    bodyObject,
    body: JSON.stringify(bodyObject),
  };
}

/**
 * 将 HTTP 状态码与服务端错误体映射为通俗易懂的中文提示
 * @param {number} status
 * @param {any} errorPayload
 * @param {string} model
 */
export function mapHttpErrorToChinese(status, errorPayload, model = DEFAULT_AI_MODEL) {
  const numericStatus = typeof status === 'number' && Number.isFinite(status) ? status : 500;
  const errObj = errorPayload?.error && typeof errorPayload.error === 'object' ? errorPayload.error : errorPayload;
  const rawMsg = typeof errObj?.message === 'string' ? errObj.message : '';
  const rawStatus = typeof errObj?.status === 'string' ? errObj.status : '';
  const rawCode = typeof errObj?.code === 'string' ? errObj.code.trim().toLowerCase() : '';
  const combined = `${rawCode} ${rawStatus} ${rawMsg}`.trim();

  if (
    BLOCKED_ERROR_CODES.has(rawCode) ||
    (numericStatus === 400 && /\b(?:input blocked|safety violations|prohibited_content|blocklist|spii)\b/i.test(combined))
  ) {
    return new AIClientError(
      'SAFETY_BLOCKED',
      '照片或补充说明触发了安全或隐私过滤（请勿拍入证件、人脸等敏感信息），请换一张仅含餐食的照片重试。',
      { status: numericStatus, retryable: false }
    );
  }

  if (numericStatus === 402 || rawCode === 'payment_required') {
    return new AIClientError(
      'AUTH_ERROR',
      `Google AI Studio 预付额度已用尽（402，模型：${model}），请充值计费账户，或改用支持免费额度的 ${DEFAULT_AI_MODEL} 与复制粘贴桥接。`,
      { status: numericStatus === 500 ? 402 : numericStatus, retryable: false }
    );
  }

  if (
    numericStatus === 401 ||
    numericStatus === 403 ||
    rawCode === 'authentication' ||
    rawCode === 'permission_denied' ||
    rawCode === 'failed_precondition' ||
    (numericStatus === 400 &&
      /api[_ -]?key|unauthenticated|permission_denied|paid tier|billing|location is not supported/i.test(combined))
  ) {
    if (/user location|location is not supported/i.test(combined)) {
      return new AIClientError(
        'AUTH_ERROR',
        '当前网络出口地区暂不支持直连 Google Gemini（403），请切换支持地区的网络或改用复制粘贴桥接。',
        { status: numericStatus, retryable: false }
      );
    }
    if (
      numericStatus === 403 ||
      rawCode === 'permission_denied' ||
      rawCode === 'failed_precondition' ||
      /paid tier|billing/i.test(combined)
    ) {
      return new AIClientError(
        'AUTH_ERROR',
        `API 密钥无效或当前账号无权调用模型「${model}」（如 gemini-4-carbon / argon 仅限付费层），请检查密钥与计费设置，或改用支持免费额度的 ${DEFAULT_AI_MODEL}、gemini-4-hydrogen。`,
        { status: numericStatus, retryable: false }
      );
    }
    return new AIClientError(
      'AUTH_ERROR',
      `API 密钥无效或已过期（模型「${model}」），请在「设置 → AI 识别」中核对 Google AI Studio 密钥。`,
      { status: numericStatus, retryable: false }
    );
  }

  if (numericStatus === 501 || rawCode === 'unimplemented') {
    return new AIClientError(
      'UNSUPPORTED_FEATURE',
      `当前模型「${model}」不支持图片理解或结构化 JSON 输出（501），请改用 ${DEFAULT_AI_MODEL} 或 gemini-4-hydrogen。`,
      { status: 501, retryable: false }
    );
  }

  if (
    numericStatus === 404 ||
    rawCode === 'not_found' ||
    rawCode === 'model_not_found' ||
    /\b(?:model\b.*\bnot[_ -]?found|model\b.*\bis not supported|unknown model)\b/i.test(combined)
  ) {
    return new AIClientError(
      'MODEL_NOT_FOUND',
      `未找到模型「${model}」，请在「设置 → AI 识别」中检查模型名称（默认推荐 ${DEFAULT_AI_MODEL}，可选 gemini-4-hydrogen 或 gemini-3.5-flash-lite）。`,
      { status: numericStatus, retryable: false }
    );
  }

  if (numericStatus === 413 || /too large|payload size|exceeds the limit/i.test(combined)) {
    return new AIClientError(
      'PAYLOAD_TOO_LARGE',
      '上传的照片总体积过大，请减少单次照片张数后重试。',
      { status: numericStatus, retryable: false }
    );
  }

  if (
    numericStatus === 429 ||
    rawCode === 'rate_limit_exceeded' ||
    rawCode === 'quota_exceeded' ||
    rawCode === 'too_many_requests' ||
    /resource_exhausted|quota|rate limit/i.test(combined)
  ) {
    const isDailyQuota =
      rawCode === 'quota_exceeded' || /daily quota|quota exceeded.*day|per[_ -]?day/i.test(combined);
    if (isDailyQuota) {
      return new AIClientError(
        'RATE_LIMITED',
        '今日免费或账户配额已用尽（429），可先改用复制粘贴桥接，待配额重置后再直连识别。',
        { status: numericStatus === 500 ? 429 : numericStatus, retryable: false }
      );
    }
    return new AIClientError(
      'RATE_LIMITED',
      '请求过于频繁或触发每分钟配额限流（429），请稍等十几秒后再试，或改用复制粘贴桥接。',
      { status: numericStatus === 500 ? 429 : numericStatus, retryable: true }
    );
  }

  if (numericStatus === 400) {
    return new AIClientError(
      'BAD_REQUEST',
      '请求参数或图片未被 Gemini 接受（400），请检查模型名称或换一张清晰照片重试。',
      { status: 400, retryable: false }
    );
  }

  if (RETRYABLE_HTTP_STATUS.has(numericStatus) || numericStatus >= 500) {
    return new AIClientError(
      'SERVER_ERROR',
      `Gemini 服务暂时繁忙或不可用（HTTP ${numericStatus}），请稍后重试或改用复制粘贴桥接。`,
      { status: numericStatus, retryable: true }
    );
  }

  return new AIClientError(
    'HTTP_ERROR',
    `AI 请求未成功（HTTP ${numericStatus}），请检查网络或设置后重试。`,
    { status: numericStatus, retryable: false }
  );
}

function inferStatusFromErrorCode(code) {
  if (typeof code === 'number' && Number.isFinite(code)) return code;
  if (typeof code !== 'string') return 500;
  const c = code.trim().toLowerCase();
  if (c === 'authentication') return 401;
  if (c === 'payment_required') return 402;
  if (c === 'permission_denied') return 403;
  if (c === 'not_found' || c === 'model_not_found') return 404;
  if (c === 'rate_limit_exceeded' || c === 'quota_exceeded' || c === 'too_many_requests') return 429;
  if (c === 'unimplemented') return 501;
  if (c === 'service_unavailable') return 503;
  if (c === 'deadline_exceeded') return 504;
  if (
    c === 'invalid_request' ||
    c === 'failed_precondition' ||
    c === 'parameter_unknown' ||
    BLOCKED_ERROR_CODES.has(c)
  ) {
    return 400;
  }
  return 500;
}

/**
 * 从 Gemini Interactions API（兼容候选结构）响应对象中提取模型输出文本
 * @param {any} payload
 * @param {string} [model]
 * @returns {string}
 */
export function extractResponseText(payload, model = DEFAULT_AI_MODEL) {
  if (!payload || typeof payload !== 'object') {
    throw new AIClientError('EMPTY_RESPONSE', 'AI 服务返回了空数据，请重试。');
  }

  if (payload.error) {
    throw mapHttpErrorToChinese(inferStatusFromErrorCode(payload.error?.code), payload, model);
  }

  if (payload.status === 'failed') {
    const firstErr = Array.isArray(payload.errors) && payload.errors.length > 0 ? payload.errors[0] : null;
    if (firstErr && typeof firstErr === 'object' && (firstErr.code || firstErr.message)) {
      throw mapHttpErrorToChinese(inferStatusFromErrorCode(firstErr.code), { error: firstErr }, model);
    }
    throw new AIClientError('INTERACTION_FAILED', 'AI 模型处理本次请求失败，请稍后重试。');
  }
  if (payload.status === 'cancelled') {
    throw new AIClientError('CANCELLED', 'AI 识别已取消。');
  }
  if (payload.status === 'incomplete') {
    throw new AIClientError('INCOMPLETE', 'AI 回复因长度超限被截断，请精简图片或说明后重试。');
  }

  // 1. 标准 Interactions API steps 结构：汇总 model_output 步骤中的文本块
  if (Array.isArray(payload.steps)) {
    const chunks = [];
    for (const step of payload.steps) {
      if (!step || step.type !== 'model_output' || !Array.isArray(step.content)) continue;
      for (const part of step.content) {
        if (part?.type === 'text' && typeof part.text === 'string') {
          chunks.push(part.text);
        }
      }
    }
    const joined = chunks.join('').trim();
    if (joined) return joined;
  }

  // 2. 兼容直接携带 output_text 字段或旧式 candidates 结构
  if (typeof payload.output_text === 'string' && payload.output_text.trim()) {
    return payload.output_text.trim();
  }

  if (Array.isArray(payload.candidates) && payload.candidates.length > 0) {
    const first = payload.candidates[0];
    if (first?.finishReason === 'SAFETY' || first?.finishReason === 'BLOCKLIST') {
      throw new AIClientError('SAFETY_BLOCKED', '图片或说明触发了安全过滤，未能生成结果，请换一张照片重试。');
    }
    const parts = first?.content?.parts;
    if (Array.isArray(parts)) {
      const text = parts
        .map((p) => (typeof p?.text === 'string' ? p.text : ''))
        .join('')
        .trim();
      if (text) return text;
    }
  }

  throw new AIClientError(
    'EMPTY_OUTPUT',
    'AI 未返回有效的识别文本（可能图片过暗或内容无法辨认），请重拍或补充说明后再试。'
  );
}

function delay(ms, externalSignal) {
  if (!ms || ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      externalSignal?.removeEventListener?.('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(new AIClientError('CANCELLED', '已取消 AI 请求。'));
    }
    if (externalSignal?.aborted) {
      clearTimeout(timer);
      reject(new AIClientError('CANCELLED', '已取消 AI 请求。'));
      return;
    }
    externalSignal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

/**
 * 发送单次或自动重试一次的 Gemini 请求，返回原始输出文本与元信息
 * @param {{
 *   apiKey: string,
 *   model?: string,
 *   prompt: string,
 *   systemInstruction?: string,
 *   images?: Array<any>,
 *   expectJson?: boolean,
 *   jsonSchema?: Record<string, any> | null,
 *   timeoutMs?: number,
 *   maxRetries?: number,
 *   retryDelayMs?: number,
 *   signal?: AbortSignal,
 *   fetchImpl?: typeof fetch,
 *   online?: boolean | (() => boolean),
 * }} opts
 */
export function callGemini(opts) {
  return callModel(opts, false);
}

async function callModel(opts, compatible) {
  if (!isDeviceOnline(opts?.online)) {
    throw new AIClientError(
      'OFFLINE',
      compatible ? '当前处于离线状态，请联网后重试。' : '当前处于离线状态，无法连接 Google Gemini，请联网后重试或改用复制粘贴桥接。'
    );
  }

  const fetchFn = opts?.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    throw new AIClientError('NO_FETCH', '当前环境不支持网络请求（fetch 不可用）。');
  }

  let reqSpec;
  let format;
  let images;
  if (compatible) {
    if (!opts.apiKey?.trim()) throw new AIClientError('NO_API_KEY', '请先填写该服务的 API 密钥。');
    if (!opts.model?.trim()) throw new AIClientError('NO_MODEL', '请先填写模型 ID。');
    const url = normalizeBaseURL(opts.baseURL) + '/chat/completions';
    images = (opts.images ?? []).map(normalizeInlineImage);
    if (images.some(img => img.mimeType !== 'image/jpeg')) {
      throw new AIClientError('UNSUPPORTED_IMAGE', '此照片未能转换为 JPEG，请换一张可预览的照片再试。');
    }
    if (images.length > MAX_INLINE_IMAGES_PER_REQUEST || images.reduce((n, img) => n + estimateBase64Bytes(img.data), 0) > MAX_TOTAL_INLINE_BYTES) {
      throw new AIClientError('PAYLOAD_TOO_LARGE', '图片过多或体积过大，请减少照片数量。');
    }
    format = opts.ping ? null : opts.jsonSchema ? 'json_schema' : 'json_object';
    reqSpec = { url, method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + opts.apiKey.trim() }, model: opts.model.trim() };
  } else {
    reqSpec = buildGeminiRequest(opts);
  }
  const timeoutMs =
    typeof opts?.timeoutMs === 'number' && opts.timeoutMs > 0 ? opts.timeoutMs : DEFAULT_TIMEOUT_MS;
  const maxRetries =
    typeof opts?.maxRetries === 'number' && opts.maxRetries >= 0 ? Math.min(1, Math.floor(opts.maxRetries)) : 1;
  const retryDelayMs =
    typeof opts?.retryDelayMs === 'number' && opts.retryDelayMs >= 0
      ? opts.retryDelayMs
      : DEFAULT_RETRY_DELAY_MS;
  const externalSignal = opts?.signal;

  let attempts = 0;
  let lastError = null;

  let downgrades = 0;
  while (attempts - downgrades <= maxRetries) {
    if (externalSignal?.aborted) {
      throw new AIClientError('CANCELLED', '已取消 AI 请求。', { attempts });
    }
    attempts += 1;

    const controller = new AbortController();
    let timedOut = false;
    const onExternalAbort = () => controller.abort();
    externalSignal?.addEventListener?.('abort', onExternalAbort, { once: true });

    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const res = await fetchFn(reqSpec.url, {
        method: reqSpec.method,
        headers: reqSpec.headers,
        body: compatible ? JSON.stringify(compatibleBody(opts, images, format)) : reqSpec.body,
        ...(compatible ? { credentials: 'omit', referrerPolicy: 'no-referrer' } : {}),
        signal: controller.signal,
        redirect: 'error',
      });

      const rawBody = await res.text();
      clearTimeout(timer);
      externalSignal?.removeEventListener?.('abort', onExternalAbort);
      let jsonBody = null;
      if (rawBody && rawBody.trim()) {
        try {
          jsonBody = JSON.parse(rawBody);
        } catch {
          jsonBody = null;
        }
      }

      if (!res.ok) {
        if (compatible && format && rejectsFormat(res.status, jsonBody ?? rawBody)) {
          format = format === 'json_schema' ? 'json_object' : null;
          downgrades++;
          continue;
        }
        const httpErr = compatible
          ? new AIClientError('HTTP_' + res.status, compatibleHttpMessage(res.status) + '（HTTP ' + res.status + '）。',
            { status: res.status, retryable: RETRYABLE_HTTP_STATUS.has(res.status) })
          : mapHttpErrorToChinese(res.status, jsonBody, reqSpec.model);
        httpErr.attempts = attempts;
        if (httpErr.retryable && attempts - downgrades <= maxRetries) {
          lastError = httpErr;
          await delay(retryDelayMs, externalSignal);
          continue;
        }
        throw httpErr;
      }

      if (!jsonBody) {
        throw new AIClientError(
          'INVALID_RESPONSE_JSON',
          compatible ? '兼容服务响应不是合法 JSON。' : 'Gemini 服务响应格式异常（非合法 JSON 报文），请重试。',
          { attempts }
        );
      }

      const text = compatible ? jsonBody.choices?.[0]?.message?.content : extractResponseText(jsonBody, reqSpec.model);
      if (compatible && (typeof text !== 'string' || !text.trim())) throw new AIClientError('EMPTY_REPLY', '服务没有返回有效的回复文本。');
      return {
        text,
        model: compatible && typeof jsonBody.model === 'string' && jsonBody.model.trim() ? jsonBody.model : reqSpec.model,
        attempts,
        rawResponse: jsonBody,
      };
    } catch (err) {
      clearTimeout(timer);
      externalSignal?.removeEventListener?.('abort', onExternalAbort);

      if (externalSignal?.aborted) {
        throw new AIClientError('CANCELLED', '已取消 AI 请求。', { attempts, cause: err });
      }

      let clientErr;
      if (err instanceof AIClientError) {
        err.attempts = attempts;
        clientErr = err;
      } else if (timedOut || err?.name === 'AbortError') {
        clientErr = new AIClientError(
          'TIMEOUT',
          compatible ? '兼容接口响应超时，请稍后重试。' : `连接 Gemini 超时（超过 ${Math.max(1, Math.round(timeoutMs / 1000))} 秒），请确认手机网络能访问 Google 后重试。`,
          { retryable: true, attempts, cause: err }
        );
      } else {
        clientErr = new AIClientError(
          'NETWORK_ERROR',
          compatible ? '可能是网络不通，或该服务不允许浏览器直接调用（CORS）。' : '无法连接 Google Gemini 服务，请检查手机网络能否访问 Google，或改用复制粘贴桥接。',
          { retryable: true, attempts, cause: err }
        );
      }

      if (clientErr.retryable && attempts - downgrades <= maxRetries) {
        lastError = clientErr;
        await delay(retryDelayMs, externalSignal);
        continue;
      }
      throw clientErr;
    }
  }

  throw lastError || new AIClientError('UNKNOWN_ERROR', 'AI 请求未完成，请重试。');
}

/**
 * 调用 Gemini 并解析校验结构化 JSON 输出（饮食拍照、求职 JD 分析等模块可共用）
 * 返回统一结果对象，JSON 不合法或业务校验不通过时返回中文原因，供界面展示与一键重试。
 *
 * @param {{
 *   apiKey: string,
 *   model?: string,
 *   prompt: string,
 *   systemInstruction?: string,
 *   images?: Array<any>,
 *   jsonSchema?: Record<string, any> | null,
 *   validator?: Record<string, any> | ((data: any) => any),
 *   timeoutMs?: number,
 *   maxRetries?: number,
 *   retryDelayMs?: number,
 *   signal?: AbortSignal,
 *   fetchImpl?: typeof fetch,
 *   online?: boolean | (() => boolean),
 * }} opts
 * @returns {Promise<{
 *   ok: boolean,
 *   data: any,
 *   errors: string[],
 *   warnings: string[],
 *   code?: string,
 *   rawText?: string,
 *   model?: string,
 *   attempts?: number,
 * }>}
 */
export async function generateStructuredJson(opts) {
  let response;
  try {
    if(opts.provider==='relay'){
      const input={prompt:opts.prompt,systemInstruction:[opts.systemInstruction,opts.jsonSchema?'请按此结构返回 JSON：'+JSON.stringify(opts.jsonSchema):''].filter(Boolean).join('\n'),images:opts.images};
      const {text}=await cloudRequest(opts.settings,'ai','POST',input,opts);
      response={text,model:'服务器模型',attempts:1};
    } else response = await callModel({
      ...opts,
      expectJson: true,
    }, opts?.provider === COMPAT);
  } catch (err) {
    const code = err instanceof AIClientError ? err.code : 'REQUEST_FAILED';
    const msg = err?.message || 'AI 请求失败，请稍后重试。';
    return {
      ok: false,
      data: null,
      errors: [msg],
      warnings: [],
      code,
      attempts: err?.attempts ?? 1,
    };
  }

  const rawText = response.text;
  let parsedData;
  try {
    parsedData = JSON.parse(rawText);
  } catch {
    // 从正文首个对象起扫描，围栏中的解释及第二个对象不会进入校验。
    const start = rawText.indexOf('{');
    const extracted = opts?.provider === COMPAT ? extractFirstStructure(rawText.slice(start < 0 ? rawText.length : start)) : extractJsonFromReply(rawText);
    if (!extracted.found) {
      return {
        ok: false,
        data: null,
        errors: ['AI 返回的内容不是合法 JSON 格式（未找到 JSON 结构），请点击重试。'],
        warnings: [],
        code: 'INVALID_JSON',
        rawText,
        model: response.model,
        attempts: response.attempts,
      };
    }
    try {
      parsedData = JSON.parse(extracted.rawJson);
    } catch {
      return {
        ok: false,
        data: null,
        errors: ['AI 返回的 JSON 语法不合法（可能输出不完整或格式损坏），请点击重试。'],
        warnings: [],
        code: 'INVALID_JSON',
        rawText,
        model: response.model,
        attempts: response.attempts,
      };
    }
  }

  if (!opts?.validator) {
    return {
      ok: true,
      data: parsedData,
      errors: [],
      warnings: [],
      rawText,
      model: response.model,
      attempts: response.attempts,
    };
  }

  // 复用 parseReply 的 validator 执行契约（支持函数校验器或声明式中文 schema）
  const checked = parseReply(JSON.stringify(parsedData), opts.validator);
  return {
    ok: checked.ok,
    data: checked.data,
    errors: checked.errors,
    warnings: checked.warnings,
    ...(checked.ok ? {} : { code: 'VALIDATION_FAILED' }),
    rawText,
    model: response.model,
    attempts: response.attempts,
  };
}

/**
 * 设置页「测试连接」：用最小请求验证 API 密钥、模型名称与 Google 网络连通性
 * @param {{
 *   apiKey: string,
 *   model?: string,
 *   timeoutMs?: number,
 *   fetchImpl?: typeof fetch,
 *   online?: boolean | (() => boolean),
 * }} opts
 */
export async function testAIConnection(opts) {
  const startedAt = Date.now();
  if (opts?.provider === COMPAT) {
    try {
      const res = await callModel({ ...opts, prompt: '只回复 OK。', ping: true, images: [], systemInstruction: '',
        timeoutMs: opts.timeoutMs ?? TEST_CONNECTION_TIMEOUT_MS, maxRetries: 0 }, true);
      const durationMs = Math.max(1, Date.now() - startedAt);
      return { ok: true, model: res.model, durationMs, message: `连接成功（模型：${res.model}，耗时 ${durationMs} ms）` };
    } catch (err) {
      return { ok: false, code: err.code || 'TEST_FAILED', message: err.message };
    }
  }
  const model = normalizeModelName(opts?.model);
  const res = await generateStructuredJson({
    apiKey: opts?.apiKey,
    model,
    prompt: '连接自检：请只返回 JSON 对象 {"ok": true}',
    jsonSchema: {
      type: 'object',
      properties: { ok: { type: 'boolean' } },
      required: ['ok'],
    },
    timeoutMs: opts?.timeoutMs ?? TEST_CONNECTION_TIMEOUT_MS,
    maxRetries: 0,
    fetchImpl: opts?.fetchImpl,
    online: opts?.online,
  });

  const durationMs = Math.max(1, Date.now() - startedAt);
  if (!res.ok) {
    return {
      ok: false,
      model,
      durationMs,
      code: res.code || 'TEST_FAILED',
      message: res.errors[0] || '连接失败，请检查密钥与网络设置。',
    };
  }

  return {
    ok: true,
    model,
    durationMs,
    message: `连接成功（模型：${model}，耗时 ${durationMs} ms）`,
  };
}

/**
 * 创建绑定到 ctx.settings 的客户端实例（挂载在 ctx.ai 上供各模块调用）
 * @param {{
 *   settings?: any,
 *   fetchImpl?: typeof fetch,
 *   online?: boolean | (() => boolean),
 * }} [deps]
 */
export function createAIClient(deps = {}) {
  async function requestOptions(opts = {}) {
    const online = opts.online ?? deps.online;
    const cfg = await resolveAIConfig(deps.settings, { online, provider: opts.provider });
    if(cfg.provider==='relay') return {...opts,provider:'relay',settings:deps.settings,fetchImpl:deps.fetchImpl,online};
    const compatible = cfg.provider === COMPAT;
    const baseURL = opts.baseURL ?? cfg.baseURL;
    // 用户临时填写的密钥可用于测试；已保存的密钥绝不随地址变化而转发。
    const storedKey = compatible && baseURL !== cfg.baseURL ? '' : cfg.apiKey;
    const apiKey = opts.apiKey?.trim() || storedKey;
    const requestedModel = opts.model ?? cfg.model;
    const model = compatible ? requestedModel : normalizeModelName(requestedModel);
    return { fetchImpl: deps.fetchImpl, ...opts, online, provider: cfg.provider, baseURL, apiKey, model };
  }
  return {
    getConfig: (extra) => resolveAIConfig(deps.settings, { online: deps.online, ...extra }),
    maskApiKey,
    normalizeModelName,
    buildRequest: buildGeminiRequest,
    generateJson: async opts => generateStructuredJson(await requestOptions(opts)),
    testConnection: async opts => testAIConnection(await requestOptions(opts)),
  };
}
