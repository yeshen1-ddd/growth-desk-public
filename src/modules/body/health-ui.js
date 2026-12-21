/**
 * 苹果健康导入：界面（身体模块新增文件，尽量不动 index.js）
 * 1. openHealthImportSheet：「健康导入」面板——点按钮读取剪贴板（读不到时用粘贴框兜底）→ 按日期分组预览
 *    （新增 / 更新 / 跳过）→ 确认写入 bodyMetrics 与 sleepLogs
 * 2. renderHealthGuidePage：把 docs/apple-health-shortcut.md 的内置副本（health-guide.txt）渲染成说明页
 * 3. 路由与入口：createHealthRoutes（说明页，从身体页与设置页进入时返回各自的来源页）、createHealthHeaderButton
 * 样式全部引用 DESIGN.md 语义令牌，零内联样式，浅色与深色自动适配。
 */
import { formatDisplayDate } from './logic.js';
import {
  parseHealthText,
  planHealthImport,
  applyHealthPlan,
  loadHealthExisting,
  WEIGHT_NOT_IMPORTED_TEXT,
} from './health-logic.js';
import { parseMarkdown, renderMarkdown } from './health-markdown.js';
import { HEALTH_QUICK_PATH } from './health-quick-logic.js';

/** 粘贴内容的字数上限，防止误粘贴超大文本卡住页面 */
const MAX_TEXT_LENGTH = 1500000;
/** 预览里最多列出多少条无法识别的行 */
const MAX_BAD_LINES_SHOWN = 20;

export const HEALTH_GUIDE_PATH = '/body/health-guide';
export const HEALTH_IMPORT_STATUS = Object.freeze({
  // 「新增」是常态：预览行不挂徽标，只给例外（更新 / 跳过）挂；绿色只表示「做完了」
  new: { text: '新增', tone: null },
  update: { text: '更新', tone: 'primary' },
  skip: { text: '跳过', tone: 'default' },
});

/**
 * 注入模块作用域样式（只用语义令牌，浅色/深色自动适配）
 */
export function ensureHealthStyles() {
  if (typeof document === 'undefined') return;
  if (document.getElementById('gd-body-health-styles')) return;

  const style = document.createElement('style');
  style.id = 'gd-body-health-styles';
  style.textContent = `
    /* ===== 健康导入面板 ===== */
    .body-health-sheet {
      display: flex;
      flex-direction: column;
      gap: var(--space-md);
      min-width: 0;
    }
    .body-health-intro {
      margin: 0;
      font-size: var(--fs-footnote);
      line-height: var(--lh-normal);
      color: var(--text-secondary);
    }
    .body-health-status {
      display: flex;
      flex-direction: column;
      gap: var(--space-sm);
    }
    .body-health-paste .gd-textarea {
      min-height: 92px;
      font-family: var(--font-mono);
      font-size: var(--fs-body);
    }
    .body-health-guide-link {
      align-self: flex-start;
    }
    .body-health-preview {
      display: flex;
      flex-direction: column;
      gap: var(--space-md);
      min-width: 0;
      scroll-margin-top: var(--space-xs);
    }
    .body-health-summary-line {
      margin: 0;
    }
    .body-health-day {
      min-width: 0;
      padding: 2px var(--space-lg);
      box-shadow: inset 0 0 0 1px var(--border-card);
      border-radius: var(--radius-lg);
      background-color: var(--bg-surface);
    }
    .body-health-day-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: var(--space-sm);
      padding: 10px 0 6px;
    }
    .body-health-day-title {
      margin: 0;
      font-size: var(--fs-callout);
      font-weight: var(--fw-semibold);
      color: var(--text-main);
    }
    .body-health-day-sub {
      font-size: var(--fs-footnote);
      color: var(--text-muted);
    }
    .body-health-row {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      align-items: center;
      column-gap: var(--space-sm);
      row-gap: 2px;
      min-height: var(--row-min);
      padding: 8px 0;
      border-top: 1px solid var(--border-subtle);
    }
    .body-health-row-main {
      display: flex;
      align-items: baseline;
      gap: var(--space-sm);
      min-width: 0;
    }
    .body-health-row-label {
      flex: 0 0 4.4em;
      font-size: var(--fs-footnote);
      color: var(--text-muted);
    }
    .body-health-row-value {
      min-width: 0;
      font-size: var(--fs-callout);
      color: var(--text-main);
      font-variant-numeric: tabular-nums;
      overflow-wrap: anywhere;
    }
    .body-health-row.is-skip .body-health-row-value {
      color: var(--text-secondary);
    }
    .body-health-row-note {
      grid-column: 1 / -1;
      font-size: var(--fs-footnote);
      line-height: var(--lh-snug);
      color: var(--text-muted);
      overflow-wrap: anywhere;
    }
    .body-health-bad {
      display: flex;
      flex-direction: column;
      gap: var(--space-sm);
    }
    .body-health-bad-item {
      padding: var(--space-sm) 10px;
      border-radius: var(--radius-sm);
      background-color: var(--bg-subtle);
      min-width: 0;
    }
    .body-health-bad-reason {
      font-size: var(--fs-caption);
      line-height: var(--lh-snug);
      color: var(--text-secondary);
    }
    .body-health-bad-text {
      display: block;
      margin-top: 2px;
      font-family: var(--font-mono);
      font-size: var(--fs-caption);
      color: var(--text-main);
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }

    /* ===== 说明页（docs/apple-health-shortcut.md 的渲染） ===== */
    .body-guide {
      min-width: 0;
    }
    .body-guide-h1 {
      margin: 0 0 var(--space-sm);
      font-family: var(--font-serif-head);
      font-size: var(--fs-title);
      font-weight: var(--fw-semibold);
      line-height: var(--lh-tight);
      color: var(--text-main);
    }
    .body-guide-h2 {
      margin: var(--space-xl) 0 var(--space-sm);
      padding-top: var(--space-md);
      border-top: 1px solid var(--border-subtle);
      font-size: var(--fs-headline);
      font-weight: var(--fw-semibold);
      line-height: var(--lh-tight);
      color: var(--text-main);
    }
    .body-guide-h3 {
      margin: var(--space-lg) 0 var(--space-xs);
      font-size: var(--fs-callout);
      font-weight: var(--fw-semibold);
      line-height: var(--lh-tight);
      color: var(--text-main);
    }
    .body-guide-p {
      margin: var(--space-sm) 0;
      font-size: var(--fs-body);
      line-height: var(--lh-normal);
      color: var(--text-main);
      overflow-wrap: anywhere;
    }
    .body-guide-list {
      margin: var(--space-sm) 0;
      padding-left: 1.5em;
      font-size: var(--fs-body);
      color: var(--text-main);
    }
    .body-guide-list li {
      line-height: var(--lh-normal);
      overflow-wrap: anywhere;
    }
    .body-guide-list li + li {
      margin-top: var(--space-xs);
    }
    .body-guide-list li > .body-guide-p {
      margin: 0;
    }
    .body-guide-list .body-guide-list {
      margin: var(--space-2xs) 0 0;
    }
    .body-guide-quote {
      margin: var(--space-md) 0;
      padding: var(--space-sm) var(--space-md);
      border-left: 3px solid var(--color-primary);
      border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
      background-color: var(--bg-subtle);
    }
    .body-guide-quote .body-guide-p {
      margin: 0;
      font-size: var(--fs-footnote);
      color: var(--text-secondary);
    }
    .body-guide-code {
      margin: var(--space-sm) 0;
      padding: var(--space-md);
      max-width: 100%;
      overflow-x: auto;
      -webkit-overflow-scrolling: touch;
      border-radius: var(--radius-sm);
      background-color: var(--bg-subtle);
      font-family: var(--font-mono);
      font-size: var(--fs-footnote);
      line-height: var(--lh-normal);
      color: var(--text-main);
      /* 手机上不用左右滑着看：长行直接换行（示例都是用竖线分隔的短字段） */
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .body-guide-code code {
      font-family: inherit;
    }
    .body-guide-inline-code {
      padding: 2px 6px;
      border-radius: var(--radius-xs);
      background-color: var(--bg-subtle);
      color: var(--text-main);
      font-family: var(--font-mono);
      font-size: var(--fs-footnote);
      overflow-wrap: anywhere;
    }
    .body-guide-sample {
      display: flex;
      flex-direction: column;
      gap: var(--space-xs);
      min-width: 0;
    }
    .body-guide-copy {
      align-self: flex-start;
    }
    .body-guide-hr {
      margin: var(--space-lg) 0;
      border: 0;
      border-top: 1px solid var(--border-subtle);
    }
  `;
  document.head.appendChild(style);
}

/** 兼容真实 DOM 与测试伪节点的子节点替换 */
function setChildren(node, items) {
  const valid = items.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false);
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren(...valid);
    return;
  }
  node.children = [];
  node.textContent = '';
  for (const item of valid) node.appendChild(item);
}

function setHidden(node, hidden) {
  node.classList.toggle('hidden', hidden);
}

export async function defaultReadClipboard() {
  const clipboard = globalThis.navigator?.clipboard;
  if (!clipboard || typeof clipboard.readText !== 'function') {
    throw new Error('当前环境不支持读取剪贴板');
  }
  return clipboard.readText();
}

/** 超过 ms 毫秒还没有结果就当作失败（iOS 的「粘贴」提示被忽略时，读取可能一直不返回） */
export function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('读取剪贴板超时')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** 日期分组标题：12月2日 周三，右侧小字写今天 / 昨天 / N 天前 */
function dayTitle(ctx, date, today) {
  return {
    title: formatDisplayDate(date, today, { withWeekday: true }),
    sub: ctx.date.formatRelativeDays(date, today),
  };
}

function buildRow(ctx, item) {
  const status = HEALTH_IMPORT_STATUS[item.status];
  const notes = [];
  if (item.reason) notes.push(item.reason);
  if (item.hint) notes.push(item.hint);
  return ctx.ui.el(
    'div',
    { className: `body-health-row is-${item.status}`, dataset: { key: item.key, status: item.status } },
    ctx.ui.el(
      'div',
      { className: 'body-health-row-main' },
      ctx.ui.el('span', { className: 'body-health-row-label' }, item.label),
      ctx.ui.el('span', { className: 'body-health-row-value' }, item.text)
    ),
    item.status === 'new' ? null : ctx.ui.badge(status.text, status.tone),
    notes.length > 0 ? ctx.ui.el('div', { className: 'body-health-row-note' }, notes.join(' · ')) : null
  );
}

/** 预览顶部的一句话汇总，写清识别了多少、会发生什么、有多少行被跳过 */
function buildSummary(ctx, plan) {
  const { counts, stats, ignored } = plan;
  const lines = [];
  let tone = 'default';
  let title;

  const weightSkipped = ignored.weight || 0;

  if (plan.days.length === 0 && weightSkipped === 0) {
    tone = 'warning';
    title = '没有识别到健康数据';
    lines.push(
      plan.bad.length > 0
        ? `有 ${plan.bad.length} 行看不懂，请对照说明检查快捷指令生成的格式（原因见下方）。`
        : '内容是空的，或者里面没有数据行。'
    );
  } else if (plan.days.length === 0) {
    // 只有体重行：识别没有问题，只是没有可导入的内容
    tone = 'default';
    title = '没有可导入的内容';
  } else if (plan.writable === 0) {
    tone = 'default';
    title = '这份数据已经全部导入过';
    lines.push(`共 ${plan.days.length} 天，${counts.skip} 项都已存在，没有新内容，不会产生重复记录。`);
  } else {
    title = `共 ${plan.days.length} 天，将写入 ${plan.writable} 项`;
    // 只报数不写原因：跳过的原因不止「已导入过」，每行下面已经各自写明
    const parts = [`新增 ${counts.new} 项`];
    if (counts.update > 0) parts.push(`更新 ${counts.update} 项`);
    parts.push(`跳过 ${counts.skip} 项`);
    lines.push(parts.join('，'));
  }

  if (weightSkipped > 0) lines.push(`${WEIGHT_NOT_IMPORTED_TEXT}，已跳过 ${weightSkipped} 条体重记录。`);
  if (plan.bad.length > 0 && (plan.days.length > 0 || weightSkipped > 0)) {
    lines.push(`另有 ${plan.bad.length} 行无法识别，已跳过（见下方列表）。`);
  }
  if (stats.duplicates > 0) lines.push(`${stats.duplicates} 行内容重复，只算一次。`);
  const napCount = (ignored.short || 0) + (ignored.extra || 0);
  if (napCount > 0) lines.push(`忽略了 ${napCount} 段不足 2 小时的小睡或重复的睡眠。`);
  if (ignored.unusable > 0) lines.push(`${ignored.unusable} 段睡眠时间跨度超过 20 小时，已忽略。`);

  return ctx.ui.notice({
    tone,
    title,
    children: lines.map((text) => ctx.ui.el('div', { className: 'body-health-summary-line' }, text)),
  });
}

function buildBadLines(ctx, bad) {
  const shown = bad.slice(0, MAX_BAD_LINES_SHOWN);
  const list = ctx.ui.el(
    'div',
    { className: 'body-health-bad hidden' },
    shown.map((b) =>
      ctx.ui.el(
        'div',
        { className: 'body-health-bad-item' },
        ctx.ui.el('div', { className: 'body-health-bad-reason' }, `第 ${b.lineNo} 行：${b.reason}`),
        ctx.ui.el('code', { className: 'body-health-bad-text' }, b.text)
      )
    ),
    bad.length > shown.length
      ? ctx.ui.el('p', { className: 'text-xs text-muted' }, `仅列出前 ${shown.length} 行，其余 ${bad.length - shown.length} 行省略。`)
      : null
  );
  let open = false;
  const toggle = ctx.ui.button({
    text: `查看无法识别的行（${bad.length}）`,
    variant: 'ghost',
    block: true,
    onClick: () => {
      open = !open;
      setHidden(list, !open);
      toggle.textContent = open ? '收起无法识别的行' : `查看无法识别的行（${bad.length}）`;
    },
  });
  return [toggle, list];
}

/**
 * 打开「从苹果健康导入」面板。
 * @param {any} ctx 页面上下文（db / ui / date / toast / navigate）
 * @param {{
 *   readClipboard?: () => Promise<string>,
 *   onDone?: (result: { added: number, updated: number, skipped: number }) => void,
 *   debounceMs?: number,
 *   readTimeoutMs?: number,
 * }} [deps] 测试可注入剪贴板读取、回调与等待时间
 * @returns 控制器（read / setText / confirm / close / getPlan），界面操作与这些方法等价
 */
export function openHealthImportSheet(ctx, deps = {}) {
  ensureHealthStyles();
  const readClipboard = deps.readClipboard ?? defaultReadClipboard;
  const debounceMs = deps.debounceMs ?? 300;
  const readTimeoutMs = deps.readTimeoutMs ?? 15000;
  const today = ctx.date.todayKey();

  let currentPlan = null;
  let refreshToken = 0;
  let timer = null;
  let busy = false;
  let sheet = null;

  const statusHost = ctx.ui.el('div', { className: 'body-health-status hidden', 'aria-live': 'polite' });
  const previewHost = ctx.ui.el('div', { className: 'body-health-preview' });

  const readButton = ctx.ui.button({
    text: '读取剪贴板',
    variant: 'tinted',
    block: true,
    onClick: () => controller.read(),
  });

  const pasteField = ctx.ui.field({
    label: '或者手动粘贴',
    type: 'textarea',
    rows: 4,
    placeholder: '类型|开始时间|结束时间|数值|单位',
    hint: '读不到剪贴板时，长按这里选「粘贴」，粘贴后会自动预览。',
  });

  const guideLink = ctx.ui.el(
    'button',
    {
      type: 'button',
      className: 'gd-link-btn body-health-guide-link',
      'data-press': '0.95',
      onClick: () => {
        sheet?.close();
        ctx.navigate(HEALTH_GUIDE_PATH);
      },
    },
    '还没有快捷指令？查看设置说明 ›'
  );

  const quickLink = ctx.ui.el(
    'button',
    {
      type: 'button',
      className: 'gd-link-btn body-health-guide-link',
      'data-press': '0.95',
      onClick: () => {
        sheet?.close();
        ctx.navigate(HEALTH_QUICK_PATH);
      },
    },
    '只导睡眠和步数？一键粘贴 ›'
  );

  const confirmButton = ctx.ui.button({
    text: '确认导入',
    variant: 'primary',
    block: true,
    disabled: true,
    onClick: () => controller.confirm(),
  });

  function showStatus(tone, title, text) {
    setChildren(statusHost, [ctx.ui.notice({ tone, title, text })]);
    setHidden(statusHost, false);
  }

  function clearStatus() {
    setChildren(statusHost, []);
    setHidden(statusHost, true);
  }

  function syncConfirm() {
    const writable = currentPlan ? currentPlan.writable : 0;
    confirmButton.disabled = busy || writable === 0;
    confirmButton.textContent = busy
      ? '正在导入…'
      : writable > 0
        ? `确认导入 ${writable} 项`
        : currentPlan
          ? '没有可导入的新内容'
          : '确认导入';
  }

  function renderPlan(plan) {
    const nodes = [buildSummary(ctx, plan)];
    for (const day of plan.days) {
      const { title, sub } = dayTitle(ctx, day.date, today);
      nodes.push(
        ctx.ui.el(
          'section',
          { className: 'body-health-day' },
          ctx.ui.el(
            'div',
            { className: 'body-health-day-head' },
            ctx.ui.el('h4', { className: 'body-health-day-title' }, title),
            ctx.ui.el('span', { className: 'body-health-day-sub' }, sub)
          ),
          day.items.map((item) => buildRow(ctx, item))
        )
      );
    }
    if (plan.bad.length > 0) nodes.push(buildBadLines(ctx, plan.bad));
    setChildren(previewHost, nodes);
  }

  /** 解析当前文本并生成预览；只读库，不写入任何数据。reveal 为 true 时把预览滚到面板顶部 */
  async function refresh({ reveal = false } = {}) {
    const token = ++refreshToken;
    const text = pasteField.getValue();
    if (!text || !text.trim()) {
      currentPlan = null;
      setChildren(previewHost, []);
      syncConfirm();
      return null;
    }
    if (text.length > MAX_TEXT_LENGTH) {
      currentPlan = null;
      setChildren(previewHost, []);
      showStatus('danger', '内容太长', '粘贴的文字超过了 150 万字，看起来不是健康数据，请检查后重试。');
      syncConfirm();
      return null;
    }
    try {
      const parsed = parseHealthText(text, { today });
      const existing = await loadHealthExisting(ctx.db, parsed);
      if (token !== refreshToken) return null; // 期间又有新的输入，丢弃旧结果
      currentPlan = planHealthImport(parsed, existing);
      clearStatus();
      renderPlan(currentPlan);
      if (reveal) previewHost.scrollIntoView?.({ block: 'start' });
    } catch (err) {
      if (token !== refreshToken) return null;
      currentPlan = null;
      setChildren(previewHost, []);
      showStatus('danger', '解析出错', err?.message || '请检查内容后重试。');
    }
    syncConfirm();
    return currentPlan;
  }

  pasteField.input.addEventListener('input', () => {
    clearTimeout(timer);
    // 预览第一次出现时才自动滚动，之后接着改内容不再乱滚
    timer = setTimeout(() => refresh({ reveal: !currentPlan }), debounceMs);
  });

  const controller = {
    /** 点「读取剪贴板」：需要由用户点击触发；失败时提示用粘贴框 */
    async read() {
      if (busy) return null;
      readButton.disabled = true;
      readButton.textContent = '读取中…';
      try {
        const text = await withTimeout(readClipboard(), readTimeoutMs);
        if (!text || !String(text).trim()) {
          showStatus('warning', '剪贴板是空的', '先去「快捷指令」运行「导出健康到成长台」，再回到这里读取。');
          return null;
        }
        pasteField.setValue(text);
        return await refresh({ reveal: true });
      } catch {
        showStatus(
          'warning',
          '没能读到剪贴板',
          'iOS 需要你点一下弹出的「粘贴」才允许读取。也可以长按下面的输入框，选「粘贴」。'
        );
        pasteField.input.focus?.();
        return null;
      } finally {
        readButton.disabled = false;
        readButton.textContent = '读取剪贴板';
      }
    },

    /** 直接设置文本并预览（粘贴框输入的等价操作） */
    async setText(text) {
      pasteField.setValue(text);
      return refresh({ reveal: true });
    },

    /** 点「确认导入」：写入前重新读库、重新生成计划，再在事务里复核写入，所以预览过期或重复点击都不会产生重复 */
    async confirm() {
      if (busy || !currentPlan || currentPlan.writable === 0) return null; // 与灰掉的按钮一致
      const text = pasteField.getValue();
      if (!text || !text.trim()) return null;
      busy = true;
      syncConfirm();
      try {
        const parsed = parseHealthText(text, { today });
        const existing = await loadHealthExisting(ctx.db, parsed);
        const plan = planHealthImport(parsed, existing);
        const result = await applyHealthPlan(ctx.db, plan);
        const done = result.added + result.updated;
        ctx.toast(
          done > 0
            ? `已导入 ${result.added} 项新数据${result.updated > 0 ? `，更新 ${result.updated} 项` : ''}`
            : '没有新内容需要导入'
        );
        sheet?.close();
        await deps.onDone?.(result);
        return result;
      } catch (err) {
        busy = false;
        showStatus('danger', '导入没有完成', `${err?.message || '写入失败'}。已写入的部分不会重复，可以再点一次确认。`);
        syncConfirm();
        return null;
      }
    },

    close() {
      clearTimeout(timer);
      sheet?.close();
    },

    getPlan: () => currentPlan,
  };

  sheet = ctx.ui.openSheet({
    title: '从苹果健康导入',
    onClose: () => clearTimeout(timer),
    content: ctx.ui.el(
      'div',
      { className: 'body-health-sheet' },
      ctx.ui.el(
        'p',
        { className: 'body-health-intro' },
        '先在 iPhone 的「快捷指令」里运行「导出健康到成长台」，数据会拷贝到剪贴板，再点下面的按钮读取。'
      ),
      readButton,
      quickLink,
      statusHost,
      ctx.ui.el('div', { className: 'body-health-paste' }, pasteField.el),
      guideLink,
      previewHost
    ),
    footer: confirmButton,
  });
  syncConfirm();
  return controller;
}

/* ========== 说明页 ========== */

async function defaultLoadGuideText() {
  const response = await fetch(new URL('./health-guide.txt', import.meta.url));
  if (!response.ok) throw new Error(`说明文件加载失败（${response.status}）`);
  return response.text();
}

/** 复制示例：优先系统剪贴板，失败时交给公共的「手动复制」面板 */
async function copySample(ctx, text) {
  try {
    await globalThis.navigator.clipboard.writeText(text);
    ctx.toast('示例已复制。粘贴到「健康导入」只看预览，示例里的数字是编的，别点确认', { duration: 4800 });
  } catch {
    await ctx.ai.copyPrompt(text);
  }
}

/**
 * 渲染说明页（/body/health-guide 与 /settings/health-guide 共用）。
 * @param {any} container
 * @param {any} ctx
 * @param {{ loadGuideText?: () => Promise<string> }} [deps]
 */
export async function renderHealthGuidePage(container, ctx, deps = {}) {
  ensureHealthStyles();
  const load = deps.loadGuideText ?? defaultLoadGuideText;
  let text;
  try {
    text = await load();
  } catch (err) {
    container.appendChild(
      ctx.ui.card({
        children: [
          ctx.ui.errorState({
            title: '说明暂时打不开',
            message: `${err?.message || '加载失败'}。说明的原文在仓库的 apps/growth-desk/docs/apple-health-shortcut.md。`,
            actionText: '重试',
            onAction: () => ctx.navigate(ctx.path, { replace: true }),
          }),
        ],
      })
    );
    return;
  }
  const nodes = renderMarkdown(parseMarkdown(text), ctx.ui.el, { onCopy: (sample) => copySample(ctx, sample) });
  container.appendChild(ctx.ui.card({ className: 'body-guide', children: nodes }));
}

/* ========== 路由与入口 ========== */

/**
 * 说明页路由。从身体页进入时返回身体页，从设置页进入时返回设置页（外壳的返回目标是固定的，所以注册两条）。
 */
export function createHealthRoutes() {
  return [
    { path: HEALTH_GUIDE_PATH, title: '快捷指令说明', backTo: '/body', render: renderHealthGuidePage },
    { path: '/settings/health-guide', title: '快捷指令说明', backTo: '/settings', render: renderHealthGuidePage },
  ];
}

/** 身体页顶栏右侧的「健康导入」按钮；导入完成后原地刷新当前页 */
export function createHealthHeaderButton(ctx) {
  return ctx.ui.el(
    'button',
    {
      type: 'button',
      className: 'icon-btn',
      'data-press': '0.94',
      'aria-label': '从苹果健康导入',
      onClick: () => openHealthImportSheet(ctx, { onDone: () => ctx.navigate(ctx.path, { replace: true }) }),
    },
    '健康导入'
  );
}
