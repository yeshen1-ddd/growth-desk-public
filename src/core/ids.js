/**
 * 本地唯一 ID 生成工具
 * 兼容浏览器与 Node.js 环境，无外部依赖。
 */

let seq = 0;

/**
 * 生成唯一 ID
 * @param {string} [prefix=''] 可选前缀（例如 'meal' -> 'meal_m3k9_a1b2c3d4'）
 * @returns {string}
 */
export function uid(prefix = '') {
  const cleanPrefix = String(prefix || '').trim();
  if (!cleanPrefix && globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  seq = (seq + 1) % 1679616; // 36^4
  const timePart = Date.now().toString(36);
  let randPart = '';
  if (globalThis.crypto?.getRandomValues) {
    const bytes = new Uint8Array(6);
    globalThis.crypto.getRandomValues(bytes);
    randPart = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  } else {
    randPart = Math.random().toString(36).slice(2, 10) + seq.toString(36).padStart(4, '0');
  }
  return cleanPrefix ? `${cleanPrefix}_${timePart}_${randPart}` : `${timePart}-${randPart}`;
}

/**
 * 生成短随机码（用于临时 DOM id 等）
 * @param {number} [length=8]
 * @returns {string}
 */
export function shortId(length = 8) {
  return uid('id').replace(/[^a-z0-9]/gi, '').slice(-Math.max(4, length));
}
