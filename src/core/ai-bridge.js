/**
 * AI 桥接核心工具（复制提示词 → 粘贴到 ChatGPT/Gemini → 粘贴回复 → 解析校验 → 预览确认入库）
 * 同时挂载通用 AI 直连客户端（已配密钥且在线时直连，否则回退桥接）。
 * 纯函数部分（extractJsonFromReply / validateWithSchema / parseReply）可在 Node 环境直接单元测试。
 */
import { createAIClient } from './ai-client.js';

const TYPE_LABEL_CN = {
  object: '对象',
  array: '数组',
  string: '文本',
  number: '数字',
  integer: '整数',
  boolean: '布尔值',
};

function getActualType(val) {
  if (val === null) return 'null';
  if (Array.isArray(val)) return 'array';
  return typeof val;
}

/**
 * 从粘贴的任意回复文本中提取第一个 JSON 代码块或第一个 JSON 对象/数组
 * @param {string} text
 * @returns {{ found: boolean, rawJson: string, source: 'codeblock' | 'inline' | 'none' }}
 */
export function extractJsonFromReply(text) {
  if (typeof text !== 'string' || !text.trim()) {
    return { found: false, rawJson: '', source: 'none' };
  }

  // 1. 优先匹配 ```json ... ``` 或 ``` ... ``` 代码块
  const fenceRegex = /```(?:json|JSON)?\s*([\s\S]*?)```/g;
  let match;
  while ((match = fenceRegex.exec(text)) !== null) {
    const candidate = match[1].trim();
    if (candidate.startsWith('{') || candidate.startsWith('[')) {
      return { found: true, rawJson: candidate, source: 'codeblock' };
    }
  }

  return extractFirstStructure(text);
}

export function extractFirstStructure(text) {
  // 在正文中扫描第一个 '{' 或 '['，利用括号与引号状态机截取第一个完整 JSON 结构
  let startIdx = -1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '{' || ch === '[') {
      startIdx = i;
      break;
    }
  }

  if (startIdx === -1) {
    return { found: false, rawJson: '', source: 'none' };
  }

  const stack = [];
  let inString = false;
  let escaped = false;

  for (let i = startIdx; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === '{') {
      stack.push('}');
    } else if (ch === '[') {
      stack.push(']');
    } else if (ch === '}' || ch === ']') {
      if (stack.length === 0 || stack[stack.length - 1] !== ch) {
        // 括号不匹配：交给后续 JSON.parse 报出明确的中文语法错误
        return { found: true, rawJson: text.slice(startIdx, i + 1), source: 'inline' };
      }
      stack.pop();
      if (stack.length === 0) {
        return { found: true, rawJson: text.slice(startIdx, i + 1), source: 'inline' };
      }
    }
  }

  // 未闭合的残缺 JSON：同样截取返回，由 JSON.parse 统一报出未闭合语法错误
  return { found: true, rawJson: text.slice(startIdx).trim(), source: 'inline' };
}

/**
 * 使用轻量中文 schema 递归校验数据（支持必填字段、类型、枚举、数值范围与异常数值警告）
 * @param {any} value
 * @param {Record<string, any>} schema
 * @param {string} [pathLabel='根数据']
 * @returns {{ errors: string[], warnings: string[] }}
 */
export function validateWithSchema(value, schema, pathLabel = '根数据') {
  const errors = [];
  const warnings = [];
  if (!schema || typeof schema !== 'object') {
    return { errors, warnings };
  }

  const label = schema.label ? `${pathLabel}（${schema.label}）` : pathLabel;
  const actualType = getActualType(value);

  if (schema.type) {
    const expected = schema.type;
    const typeMatched =
      expected === 'integer'
        ? typeof value === 'number' && Number.isInteger(value) && Number.isFinite(value)
        : expected === 'number'
          ? typeof value === 'number' && Number.isFinite(value)
          : actualType === expected;

    if (!typeMatched) {
      const expCN = TYPE_LABEL_CN[expected] || expected;
      const actCN = TYPE_LABEL_CN[actualType] || actualType;
      errors.push(`${label}类型不匹配：期望为${expCN}，实际为${actCN}。`);
      return { errors, warnings };
    }
  }

  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    errors.push(`${label}取值无效：允许值为「${schema.enum.join(' / ')}」，当前为「${String(value)}」。`);
  }

  if (typeof value === 'string') {
    if (schema.nonEmpty && !value.trim()) {
      errors.push(`${label}不能为空文本。`);
    }
    if (typeof schema.minLength === 'number' && value.length < schema.minLength) {
      errors.push(`${label}长度不足（至少 ${schema.minLength} 个字符）。`);
    }
    if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) {
      errors.push(`${label}长度超出限制（最多 ${schema.maxLength} 个字符）。`);
    }
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    if (typeof schema.min === 'number' && value < schema.min) {
      errors.push(`${label}不能小于 ${schema.min}（当前为 ${value}）。`);
    }
    if (typeof schema.max === 'number' && value > schema.max) {
      errors.push(`${label}不能大于 ${schema.max}（当前为 ${value}）。`);
    }
    if (typeof schema.warnMin === 'number' && value < schema.warnMin) {
      warnings.push(`${label}数值偏低（${value}），入库前请核对。`);
    }
    if (typeof schema.warnMax === 'number' && value > schema.warnMax) {
      warnings.push(`${label}数值偏高（${value}），入库前请核对。`);
    }
  }

  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) {
      errors.push(`${label}至少需要包含 ${schema.minItems} 项（当前为 ${value.length} 项）。`);
    }
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) {
      errors.push(`${label}最多允许 ${schema.maxItems} 项（当前为 ${value.length} 项）。`);
    }
    if (schema.items) {
      value.forEach((item, idx) => {
        const sub = validateWithSchema(item, schema.items, `第 ${idx + 1} 项`);
        errors.push(...sub.errors);
        warnings.push(...sub.warnings);
      });
    }
  }

  if (actualType === 'object') {
    const requiredList = new Set(Array.isArray(schema.required) ? schema.required : []);
    const props = schema.properties || {};

    for (const [key, propSpec] of Object.entries(props)) {
      if (propSpec?.required) requiredList.add(key);
    }

    for (const reqKey of requiredList) {
      const propSpec = props[reqKey];
      const fieldTitle = propSpec?.label ? `「${reqKey}（${propSpec.label}）」` : `「${reqKey}」`;
      const fieldVal = value[reqKey];
      if (
        fieldVal === undefined ||
        fieldVal === null ||
        (typeof fieldVal === 'string' && !fieldVal.trim() && propSpec?.allowEmpty !== true)
      ) {
        const prefix = pathLabel === '根数据' ? '' : `${pathLabel}中`;
        errors.push(`${prefix}缺少必填字段${fieldTitle}。`);
      }
    }

    for (const [key, propSpec] of Object.entries(props)) {
      if (value[key] === undefined || value[key] === null) continue;
      const childPath = pathLabel === '根数据' ? `字段「${key}」` : `${pathLabel}.「${key}」`;
      const sub = validateWithSchema(value[key], propSpec, childPath);
      errors.push(...sub.errors);
      warnings.push(...sub.warnings);
    }
  }

  return { errors, warnings };
}

/**
 * 解析并校验粘贴的 AI 回复
 * @param {string} text 用户粘贴的原始文本
 * @param {Record<string, any> | ((data: any) => any)} [validator] 校验 schema 对象或自定义校验函数
 * @returns {{ ok: boolean, data: any, errors: string[], warnings: string[] }}
 */
export function parseReply(text, validator) {
  if (typeof text !== 'string' || !text.trim()) {
    return { ok: false, data: null, errors: ['请先粘贴 AI 的回复内容。'], warnings: [] };
  }

  const extracted = extractJsonFromReply(text);
  if (!extracted.found) {
    return {
      ok: false,
      data: null,
      errors: ['未在回复中找到 JSON 数据，请确认 AI 已按要求返回 JSON 对象或数组。'],
      warnings: [],
    };
  }

  let data;
  try {
    data = JSON.parse(extracted.rawJson);
  } catch {
    return {
      ok: false,
      data: null,
      errors: ['JSON 语法解析失败，回复内容可能未复制完整或存在格式错误。'],
      warnings: [],
    };
  }

  if (!validator) {
    return { ok: true, data, errors: [], warnings: [] };
  }

  if (typeof validator === 'function') {
    const customRes = validator(data);
    if (customRes === true || customRes === undefined) {
      return { ok: true, data, errors: [], warnings: [] };
    }
    if (typeof customRes === 'string') {
      return { ok: false, data: null, errors: [customRes], warnings: [] };
    }
    if (Array.isArray(customRes)) {
      return {
        ok: customRes.length === 0,
        data: customRes.length === 0 ? data : null,
        errors: customRes,
        warnings: [],
      };
    }
    const errs = Array.isArray(customRes.errors) ? customRes.errors : [];
    const warns = Array.isArray(customRes.warnings) ? customRes.warnings : [];
    const ok = customRes.ok !== undefined ? Boolean(customRes.ok) && errs.length === 0 : errs.length === 0;
    return {
      ok,
      data: ok ? (customRes.data !== undefined ? customRes.data : data) : null,
      errors: errs,
      warnings: warns,
    };
  }

  const { errors, warnings } = validateWithSchema(data, validator);
  return {
    ok: errors.length === 0,
    data: errors.length === 0 ? data : null,
    errors,
    warnings,
  };
}

/**
 * 弹出可长按全选的兜底复制面板（当剪贴板 API 不可用或被 iOS 拦截时使用）
 * @param {string} text
 * @param {{ ui?: any }} [deps]
 */
function showManualCopyFallback(text, deps = {}) {
  if (typeof document === 'undefined') return;
  if (deps.ui?.openSheet) {
    const box = document.createElement('div');
    box.className = 'stack-md';
    const tip = document.createElement('p');
    tip.className = 'text-muted text-sm';
    tip.textContent = '浏览器限制了自动复制，请长按下方文本框选择「全选 → 复制」：';
    const ta = document.createElement('textarea');
    ta.className = 'gd-input gd-textarea';
    ta.rows = 8;
    ta.readOnly = true;
    ta.value = text;
    ta.addEventListener('focus', () => ta.select());
    box.append(tip, ta);
    deps.ui.openSheet({ title: '手动复制提示词', content: box });
    setTimeout(() => {
      ta.focus();
      ta.select();
    }, 60);
  }
}

/**
 * 复制提示词到剪贴板；失败时自动弹出可长按全选的文本框
 * @param {string} text
 * @param {{ ui?: any, toast?: (msg: string) => void, forceFallback?: boolean }} [deps]
 * @returns {Promise<{ ok: boolean, method: 'clipboard' | 'execCommand' | 'manual' }>}
 */
export async function copyPrompt(text, deps = {}) {
  const content = String(text ?? '');
  if (!deps.forceFallback && globalThis.navigator?.clipboard?.writeText) {
    try {
      await globalThis.navigator.clipboard.writeText(content);
      deps.toast?.('提示词已复制到剪贴板');
      return { ok: true, method: 'clipboard' };
    } catch {
      // 继续尝试传统复制或手动全选框
    }
  }

  if (!deps.forceFallback && typeof document !== 'undefined') {
    try {
      const temp = document.createElement('textarea');
      temp.value = content;
      temp.setAttribute('readonly', '');
      temp.style.position = 'fixed';
      temp.style.opacity = '0';
      temp.style.left = '-9999px';
      document.body.appendChild(temp);
      temp.select();
      temp.setSelectionRange(0, content.length);
      const copied = document.execCommand('copy');
      temp.remove();
      if (copied) {
        deps.toast?.('提示词已复制到剪贴板');
        return { ok: true, method: 'execCommand' };
      }
    } catch {
      // 回退到手动复制面板
    }
  }

  showManualCopyFallback(content, deps);
  return { ok: false, method: 'manual' };
}

/**
 * 默认的通用数据预览渲染器（模块也可传入自定义 renderPreview）
 * @param {any} data
 * @param {HTMLElement} container
 */
function renderDefaultPreview(data, container) {
  container.replaceChildren();
  const list = Array.isArray(data) ? data : [data];

  list.forEach((item, idx) => {
    const block = document.createElement('div');
    block.className = 'ai-preview-item';
    if (Array.isArray(data)) {
      const head = document.createElement('div');
      head.className = 'ai-preview-index';
      head.textContent = `条目 ${idx + 1}`;
      block.appendChild(head);
    }

    if (item && typeof item === 'object' && !Array.isArray(item)) {
      for (const [k, v] of Object.entries(item)) {
        const row = document.createElement('div');
        row.className = 'ai-preview-row';
        const keyEl = document.createElement('span');
        keyEl.className = 'ai-preview-key';
        keyEl.textContent = k;
        const valEl = document.createElement('span');
        valEl.className = 'ai-preview-val';
        valEl.textContent =
          typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v ?? '');
        row.append(keyEl, valEl);
        block.appendChild(row);
      }
    } else {
      const textEl = document.createElement('div');
      textEl.textContent = String(item);
      block.appendChild(textEl);
    }
    container.appendChild(block);
  });
}

/**
 * 打开通用的 AI 桥接底部面板：提示词展示 + 复制 + 粘贴框 + 解析预览 + 确认入库
 * 支持三种常见场景：
 *  1) 默认 JSON 模式（解析 JSON + schema 校验 + 预览 + 入库）
 *  2) copyOnly: true（仅生成并复制提示词，例如成长模块的“让反方挑刺”）
 *  3) rawText: true（直接粘贴纯文本保存，例如成长模块的复盘回复存档）
 *
 * @param {{
 *   title?: string,
 *   description?: string,
 *   prompt: string | (() => string),
 *   validator?: Record<string, any> | ((data: any) => any),
 *   copyOnly?: boolean,
 *   rawText?: boolean,
 *   sampleReply?: string,
 *   confirmText?: string,
 *   renderPreview?: (data: any, container: HTMLElement, updateData: (nextData: any) => void) => void,
 *   onConfirm?: (data: any, rawText: string) => Promise<void> | void,
 * }} opts
 * @param {{ ui: any, toast?: (msg: string) => void }} deps
 */
export function openAIBridgeSheet(opts, deps) {
  const { ui, toast } = deps;
  const promptText = typeof opts.prompt === 'function' ? opts.prompt() : String(opts.prompt || '');
  const copyOnly = Boolean(opts.copyOnly);
  const rawTextMode = Boolean(opts.rawText);

  const root = document.createElement('div');
  root.className = 'stack-md ai-bridge-panel';

  if (opts.description) {
    const desc = document.createElement('p');
    desc.className = 'text-muted text-sm';
    desc.textContent = opts.description;
    root.appendChild(desc);
  }

  // 第一步：提示词与复制按钮
  const step1 = document.createElement('div');
  step1.className = 'stack-sm';

  const step1Head = document.createElement('div');
  step1Head.className = 'row-between';
  const step1Title = document.createElement('span');
  step1Title.className = 'section-label';
  step1Title.textContent = copyOnly ? '发给 AI 的提示词' : '第一步：复制提示词发给 ChatGPT / Gemini';
  step1Head.appendChild(step1Title);

  const promptBox = document.createElement('textarea');
  promptBox.className = 'gd-input gd-textarea ai-prompt-box';
  promptBox.rows = copyOnly ? 7 : 5;
  promptBox.readOnly = true;
  promptBox.value = promptText;

  const copyBtn = ui.saveButton
    ? ui.saveButton({
        text: '复制提示词',
        doneText: '已复制，去粘贴给 AI 吧',
        variant: 'secondary',
        block: true,
        onClick: async () => {
          if (copyBtn.disabled) return;
          const run = async () => {
            const res = await copyPrompt(promptBox.value, { ui, toast });
            if (!res.ok) throw new Error('FALLBACK_MANUAL');
          };
          try {
            if (ui.saveMorph) await ui.saveMorph(copyBtn, run);
            else await run();
            ui.resetMorph?.(copyBtn);
          } catch (err) {
            if (err?.message !== 'FALLBACK_MANUAL') throw err;
          }
        },
      })
    : ui.button({
        text: '复制提示词',
        variant: 'secondary',
        block: true,
        onClick: async () => {
          const res = await copyPrompt(promptBox.value, { ui, toast });
          if (res.ok) {
            copyBtn.textContent = '已复制，去粘贴给 AI 吧';
            setTimeout(() => {
              copyBtn.textContent = '复制提示词';
            }, 2200);
          }
        },
      });

  step1.append(step1Head, promptBox, copyBtn);
  root.appendChild(step1);

  if (copyOnly) {
    return ui.openSheet({
      title: opts.title || 'AI 提示词',
      content: root,
    });
  }

  // 第二步：粘贴 AI 回复
  const step2 = document.createElement('div');
  step2.className = 'stack-sm';

  const step2Head = document.createElement('div');
  step2Head.className = 'row-between';
  const step2Title = document.createElement('span');
  step2Title.className = 'section-label';
  step2Title.textContent = '第二步：把 AI 的回复粘贴到这里';
  step2Head.appendChild(step2Title);

  if (opts.sampleReply) {
    const demoBtn = document.createElement('button');
    demoBtn.type = 'button';
    demoBtn.className = 'gd-link-btn';
    demoBtn.setAttribute?.('data-press', '0.95');
    demoBtn.textContent = '填入示例回复';
    demoBtn.addEventListener('click', () => {
      replyInput.value = opts.sampleReply;
      runParse();
    });
    step2Head.appendChild(demoBtn);
  }

  const replyInput = document.createElement('textarea');
  replyInput.className = 'gd-input gd-textarea ai-reply-box';
  replyInput.rows = 5;
  replyInput.placeholder = rawTextMode
    ? '将 AI 的完整回复粘贴在此处…'
    : '直接粘贴 AI 回复全文即可（支持含 ```json 代码块或前后说明文字）…';

  const parseBtn = ui.button({
    text: rawTextMode ? '预览文本' : '解析并预览',
    variant: 'secondary',
    block: true,
    onClick: () => runParse(),
  });

  step2.append(step2Head, replyInput, parseBtn);
  root.appendChild(step2);

  // 第三步：校验状态、预览区域与确认入库按钮
  const statusBox = document.createElement('div');
  statusBox.className = 'ai-status-box hidden';

  const previewSection = document.createElement('div');
  previewSection.className = 'stack-sm hidden';
  const previewTitle = document.createElement('span');
  previewTitle.className = 'section-label';
  previewTitle.textContent = '第三步：核对解析结果';
  const previewBody = document.createElement('div');
  previewBody.className = 'ai-preview-list';
  previewSection.append(previewTitle, previewBody);

  let parsedData = null;

  const onConfirmClick = async () => {
    if (parsedData === null || confirmBtn.disabled) return;
    const write = () => opts.onConfirm?.(parsedData, replyInput.value);
    try {
      if (ui.saveMorph) {
        await ui.saveMorph(confirmBtn, write);
      } else {
        confirmBtn.disabled = true;
        await write();
      }
      sheetHandle.close();
    } catch (err) {
      confirmBtn.disabled = false;
      showErrors([`保存失败：${err?.message || '未知错误'}`], []);
    }
  };
  const confirmBtn = ui.saveButton
    ? ui.saveButton({
        text: opts.confirmText || '确认入库',
        variant: 'primary',
        block: true,
        onClick: onConfirmClick,
      })
    : ui.button({
        text: opts.confirmText || '确认入库',
        variant: 'primary',
        block: true,
        onClick: onConfirmClick,
      });
  confirmBtn.disabled = true;

  root.append(statusBox, previewSection, confirmBtn);

  function showErrors(errors, warnings) {
    statusBox.replaceChildren();
    if (errors.length === 0 && warnings.length === 0) {
      statusBox.className = 'ai-status-box hidden';
      return;
    }
    statusBox.className = errors.length > 0 ? 'ai-status-box is-error' : 'ai-status-box is-warn';
    for (const msg of errors) {
      const p = document.createElement('div');
      p.textContent = `• ${msg}`;
      statusBox.appendChild(p);
    }
    // 警告行与报错行同用列表符「• 」：不用字符当图标（DESIGN 第 6 节），轻重靠 is-warn / is-error 底色区分
    for (const msg of warnings) {
      const p = document.createElement('div');
      p.textContent = `• ${msg}`;
      statusBox.appendChild(p);
    }
  }

  function runParse() {
    const raw = replyInput.value;
    if (rawTextMode) {
      if (!raw.trim()) {
        parsedData = null;
        confirmBtn.disabled = true;
        previewSection.classList.add('hidden');
        showErrors(['请先粘贴 AI 的回复内容。'], []);
        return;
      }
      parsedData = raw.trim();
      showErrors([], []);
      previewSection.classList.remove('hidden');
      renderDefaultPreview(parsedData, previewBody);
      confirmBtn.disabled = false;
      return;
    }

    const res = parseReply(raw, opts.validator);
    if (!res.ok) {
      parsedData = null;
      confirmBtn.disabled = true;
      previewSection.classList.add('hidden');
      showErrors(res.errors, res.warnings);
      return;
    }

    parsedData = structuredClone(res.data);
    showErrors([], res.warnings);
    previewSection.classList.remove('hidden');

    if (typeof opts.renderPreview === 'function') {
      opts.renderPreview(parsedData, previewBody, (nextData) => {
        parsedData = nextData;
      });
    } else {
      renderDefaultPreview(parsedData, previewBody);
    }
    confirmBtn.disabled = false;
  }

  replyInput.addEventListener('input', () => {
    if (replyInput.value.trim()) {
      runParse();
    } else {
      parsedData = null;
      confirmBtn.disabled = true;
      previewSection.classList.add('hidden');
      statusBox.className = 'ai-status-box hidden';
    }
  });

  const sheetHandle = ui.openSheet({
    title: opts.title || 'AI 辅助录入',
    content: root,
  });

  return sheetHandle;
}

/**
 * 创建绑定了 UI、Toast 与本地设置的 ctx.ai 实例（兼容复制粘贴桥接与 Gemini 直连）
 * @param {{ ui: any, toast: (msg: string) => void, settings?: any, fetchImpl?: typeof fetch, online?: boolean | (() => boolean) }} deps
 */
export function createAIBridge(deps) {
  const client = createAIClient({
    settings: deps?.settings,
    fetchImpl: deps?.fetchImpl,
    online: deps?.online,
  });
  return {
    copyPrompt: (text, extra) => copyPrompt(text, { ...deps, ...extra }),
    parseReply,
    extractJsonFromReply,
    validateWithSchema,
    openSheet: (opts) => openAIBridgeSheet(opts, deps),
    ...client,
    client,
  };
}
