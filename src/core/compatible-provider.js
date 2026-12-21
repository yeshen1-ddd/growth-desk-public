/** OpenAI 兼容协议；不预设厂商，不把凭据放进 URL。 */
export const PROVIDER_SETTING = 'ai.provider';
export const COMPAT = 'openai-compatible';
export const BASE_SETTING = 'ai.compat.baseURL';
export const MODEL_SETTING = 'ai.compat.model';
export const KEY_SETTING = 'ai.compat.credential';

export function normalizeBaseURL(value) {
  const raw = String(value ?? '').trim();
  const message = '请输入 HTTPS Base URL（本地开发可用 http://localhost 或 http://127.0.0.1），不要包含账号、查询参数或片段。';
  let url;
  try { url = new URL(raw); } catch { throw Error(message); }
  if (!/^https?:\/\/[^/]/i.test(raw) || /[\s\\?#]/.test(raw) || url.username || url.password ||
      !(url.protocol === 'https:' || /^http:\/\/(?:localhost|127\.0\.0\.1)(?=[:/]|$)/i.test(raw))) throw Error(message);
  return raw.replace(/\/+$/, '');
}

export const serviceName = provider => provider === COMPAT ? 'OpenAI 兼容接口' : 'Google Gemini';

export function compatibleBody(opts, images, format) {
  const system = [opts.systemInstruction, opts.ping ? '' : '只返回一个完整 JSON 对象，不要 Markdown。'];
  if (!opts.ping && format !== 'json_schema' && opts.jsonSchema) {
    system.push('请遵循此 JSON Schema：' + JSON.stringify(opts.jsonSchema));
  }
  const body = {
    model: opts.model.trim(),
    messages: [
      { role: 'system', content: system.filter(Boolean).join('\n') || '请简短回复。' },
      { role: 'user', content: [
        { type: 'text', text: opts.prompt },
        ...images.map(({ data }) => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${data}` } })),
      ] },
    ],
  };
  if (format === 'json_schema') {
    body.response_format = { type: format, json_schema: { name: 'meal', strict: true, schema: opts.jsonSchema } };
  } else if (format === 'json_object') {
    body.response_format = { type: format };
  }
  return body;
}

// 只有结构化参数被拒绝才重新提交照片；不把鉴权、限流或图片错误误当成格式问题。
export function rejectsFormat(status, payload) {
  return [400, 422, 501].includes(status) && /response[_ -]?format|json[_ -]?(?:schema|object)|structured output|schema|结构化/i.test(
    JSON.stringify(payload ?? '').slice(0, 8192));
}

export function compatibleHttpMessage(status) {
  if (status === 401 || status === 403) return '密钥无效或没有模型访问权限';
  if (status === 404) return '未找到模型或接口，请检查模型 ID 和 Base URL';
  if (status === 429) return '额度不足或请求被限流，请检查额度或稍后重试';
  if (status === 400 || status === 422) return '模型不支持看图或请求参数不受支持';
  return '服务请求失败，请检查接口配置或稍后重试';
}
