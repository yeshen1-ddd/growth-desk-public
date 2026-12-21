/**
 * JD 草稿自动保存控制器：连续输入合并为一次写入（防抖），立即保存时按顺序串行执行，同一内容不重复写库。
 * 不直接操作 DOM 或数据库：save 由调用方传入，计时器可注入，便于在 Node 中测试。
 */
export function createDraftSaver({initial = '', save, delay = 600, onError, timers = globalThis}) {
  let saved = initial;   // 最近一次写入成功的内容
  let queued = initial;  // 最近一次排队写入的内容，用于去重
  let pending = null;    // 等待计时器触发的内容
  let timer = null;
  let chain = Promise.resolve();
  const stop = () => {
    if (timer !== null) timers.clearTimeout(timer);
    timer = null;
  };
  function flush() {
    stop();
    const text = pending;
    pending = null;
    if (text === null || text === queued) return chain;
    queued = text;
    chain = chain.then(() => save(text)).then(() => { saved = text; }, err => {
      queued = saved; // 失败后允许下次重试同一内容
      onError?.(err);
    });
    return chain;
  }
  return {
    // 记下最新内容，停止输入 delay 毫秒后写入
    schedule(text) {
      pending = text;
      stop();
      timer = timers.setTimeout(flush, delay);
    },
    // 立即写入尚未保存的内容（失焦、切后台、离开页面前调用）
    flush,
    // 放弃尚未写入的内容（如即将删除这条投递）
    cancel() {
      stop();
      pending = null;
      return chain;
    },
    get saved() { return saved; },
  };
}

function hashPath(rawHash = '') {
  let clean = String(rawHash || '').trim().replace(/^#/, '');
  const q = clean.indexOf('?');
  if (q !== -1) clean = clean.slice(0, q);
  if (!clean.startsWith('/')) clean = '/' + clean;
  return clean.length > 1 ? clean.replace(/\/+$/, '') : clean;
}

/**
 * 监听切页（hashchange）、切后台（visibilitychange）与关闭页面（pagehide / beforeunload）自动落库草稿。
 * 返回 dispose()：保存报告或删除投递后调用，避免旧页面监听把已清掉的草稿重新写回。
 */
export function bindDraftLifecycle({node, path, flush, doc = globalThis.document, win = globalThis.window}) {
  if (!doc?.addEventListener || !win?.addEventListener) return () => {};
  let active = true;
  const dispose = () => {
    if (!active) return;
    active = false;
    doc.removeEventListener('visibilitychange', handler);
    win.removeEventListener('pagehide', handler);
    win.removeEventListener('beforeunload', handler);
    win.removeEventListener('hashchange', handler);
  };
  const handler = e => {
    if (!active) return;
    if (e?.type === 'hashchange') {
      if (!path || hashPath(win.location?.hash) !== path) {
        flush();
        dispose();
      }
      return;
    }
    if (node && node.isConnected === false) {
      dispose();
      return;
    }
    if (e?.type === 'pagehide' || e?.type === 'beforeunload' || doc.visibilityState === 'hidden') {
      flush();
    }
  };
  doc.addEventListener('visibilitychange', handler);
  win.addEventListener('pagehide', handler);
  win.addEventListener('beforeunload', handler);
  win.addEventListener('hashchange', handler);
  return dispose;
}
