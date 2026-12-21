/**
 * 睡眠和步数快捷导入：界面（深链 #/body/health-import?quick=sleep-steps）
 * 一个大按钮读剪贴板 → 一句话结果 + 确认导入 → 对照生效中的计划 → 一键回今日。
 * 读不到剪贴板时露出手动粘贴框。样式只用 DESIGN.md 语义令牌，类名带 body-quick- 前缀。
 */
import { parseHealthText, planHealthImport, applyHealthPlan, loadHealthExisting } from './health-logic.js';
import { buildQuickPreview, compareWithPlan, isQuickSleepSteps, keepSleepSteps } from './health-quick-logic.js';
import { HEALTH_GUIDE_PATH, defaultReadClipboard, withTimeout } from './health-ui.js';

export const QUICK_BUTTON_TEXT = '粘贴并导入睡眠和步数';
/** 粘贴内容的字数上限，和完整导入面板一致 */
const MAX_TEXT_LENGTH = 1500000;

export function ensureHealthQuickStyles() {
  if (typeof document === 'undefined' || document.getElementById('gd-body-quick-styles')) return;
  const style = document.createElement('style');
  style.id = 'gd-body-quick-styles';
  style.textContent = `
    .body-quick-card {
      display: flex;
      flex-direction: column;
      gap: var(--space-md);
      min-width: 0;
    }
    .body-quick-intro {
      margin: 0;
      font-size: var(--fs-callout);
      line-height: var(--lh-normal);
      color: var(--text-secondary);
    }
    .body-quick-big {
      min-height: 64px;
      font-size: var(--fs-headline);
    }
    .body-quick-guide {
      align-self: flex-start;
    }
    .body-quick-paste .gd-textarea {
      min-height: 112px;
      font-family: var(--font-mono);
      font-size: var(--fs-body);
    }
    .body-quick-headline {
      margin: 0;
      font-family: var(--font-serif-head);
      font-size: var(--fs-title);
      font-weight: var(--fw-semibold);
      line-height: var(--lh-snug);
      color: var(--text-main);
      font-variant-numeric: tabular-nums;
      text-wrap: balance;
    }
    .body-quick-notes {
      display: flex;
      flex-direction: column;
      gap: var(--space-2xs);
      margin: 0;
      padding: 0;
      list-style: none;
      font-size: var(--fs-footnote);
      line-height: var(--lh-snug);
      color: var(--text-muted);
    }
    .body-quick-compare-row {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      align-items: center;
      gap: var(--space-sm);
      min-height: var(--row-min);
      padding: var(--space-sm) 0;
      border-top: 1px solid var(--border-subtle);
    }
    .body-quick-compare-label {
      display: block;
      font-size: var(--fs-footnote);
      color: var(--text-muted);
    }
    .body-quick-compare-actual {
      margin-right: var(--space-sm);
      font-size: var(--fs-title);
      font-weight: var(--fw-semibold);
      color: var(--text-main);
      font-variant-numeric: tabular-nums;
    }
    .body-quick-compare-target {
      font-size: var(--fs-footnote);
      color: var(--text-secondary);
    }
  `;
  document.head.appendChild(style);
}

/**
 * @param {any} container 路由容器
 * @param {any} ctx 页面上下文（db / ui / date / toast / navigate / signal）
 * @param {{ readClipboard?: () => Promise<string>, readTimeoutMs?: number, debounceMs?: number }} [deps] 测试可注入
 * @returns 控制器（read / setText / confirm / getPreview），界面操作与这些方法等价
 */
export function renderHealthQuickPage(container, ctx, deps = {}) {
  ensureHealthQuickStyles();
  const { el } = ctx.ui;
  const readClipboard = deps.readClipboard ?? defaultReadClipboard;
  const today = ctx.date.todayKey();

  let source = ''; // 当前预览对应的原文
  let preview = null;
  let confirmButton = null;
  let busy = false;
  let token = 0;
  let timer = null;

  const status = el('div', { className: 'body-quick-status hidden', 'aria-live': 'polite' });
  const paste = ctx.ui.field({
    label: '手动粘贴',
    type: 'textarea',
    rows: 5,
    placeholder: '类型|开始时间|结束时间|数值|单位',
    hint: '长按输入框选「粘贴」，粘贴后自动预览。',
  });
  const pasteBox = el('div', { className: 'body-quick-paste hidden' }, paste.el);
  const readButton = ctx.ui.button({
    text: QUICK_BUTTON_TEXT,
    variant: 'primary',
    block: true,
    className: 'body-quick-big',
    onClick: () => controller.read(),
  });
  const guideLink = el(
    'button',
    {
      type: 'button',
      className: 'gd-link-btn body-quick-guide',
      'data-press': '0.95',
      onClick: () => ctx.navigate(HEALTH_GUIDE_PATH),
    },
    '还没搭快捷指令？看说明第七节 ›'
  );
  const card = (title, ...children) =>
    ctx.ui.card({ title, children: [el('div', { className: 'body-quick-card' }, ...children)] });
  const entry = el(
    'div',
    { className: 'body-quick-entry' },
    card(
      undefined,
      el('p', { className: 'body-quick-intro' }, '先运行快捷指令「睡眠和步数到成长台」，再点下面的按钮。'),
      readButton,
      status,
      pasteBox,
      guideLink
    )
  );
  const result = el('div', { className: 'body-quick-result', 'aria-live': 'polite' });

  const setHidden = (node, hidden) => node.classList.toggle('hidden', hidden);
  const noteList = (lines) =>
    lines.length > 0 ? el('ul', { className: 'body-quick-notes' }, lines.map((line) => el('li', null, line))) : null;

  function showResult(node) {
    result.replaceChildren(node);
    setHidden(entry, true);
  }

  /** 回到第一屏，说明哪里没成，并露出手动粘贴框 */
  function fail(title, text) {
    preview = null;
    result.replaceChildren();
    setHidden(entry, false);
    status.replaceChildren(ctx.ui.notice({ tone: 'warning', title, text }));
    setHidden(status, false);
    setHidden(pasteBox, false);
    return null;
  }

  function showPreview(model) {
    confirmButton = ctx.ui.button({
      text: '确认导入',
      variant: 'primary',
      block: true,
      className: 'body-quick-big',
      onClick: () => controller.confirm(),
    });
    showResult(
      card(
        undefined,
        el('p', { className: 'body-quick-headline' }, model.headline),
        noteList(model.notes),
        confirmButton,
        ctx.ui.button({ text: '重新读取剪贴板', variant: 'ghost', block: true, onClick: () => controller.read() })
      )
    );
  }

  function compareRow(row) {
    return el(
      'div',
      { className: 'body-quick-compare-row', dataset: { key: row.key, status: row.status } },
      el(
        'div',
        null,
        el('span', { className: 'body-quick-compare-label' }, row.label),
        el('span', { className: 'body-quick-compare-actual' }, row.actual),
        el('span', { className: 'body-quick-compare-target' }, row.target)
      ),
      ctx.ui.badge(row.verdict, row.status === 'achieved' ? 'success' : 'default')
    );
  }

  /** 导入完成（或没有新内容可写）：对照目标，一键回今日 */
  async function showDone(model, outcome) {
    const [records, sleepLogs, bodyMetrics] = await Promise.all([
      ctx.db.getAll('planPacks'),
      model.sleepDate ? ctx.db.getByIndex('sleepLogs', 'date', model.sleepDate) : [],
      model.stepsDate ? ctx.db.getByIndex('bodyMetrics', 'date', model.stepsDate) : [],
    ]);
    const rows = compareWithPlan({
      records,
      sleepLogs,
      bodyMetrics,
      sleepDate: model.sleepDate,
      stepsDate: model.stepsDate,
      today,
    });
    const written = outcome ? outcome.added + outcome.updated : 0;
    preview = null;
    showResult(
      card(
        written > 0 ? `已导入 ${written} 项` : '没有需要写入的新内容',
        el('p', { className: 'body-quick-headline' }, model.headline),
        noteList(model.kept),
        rows.length > 0
          ? el('div', { className: 'body-quick-compare' }, rows.map(compareRow))
          : el('p', { className: 'body-quick-intro' }, '这些记录没有可对照的目标，只做记录。'),
        ctx.ui.button({ text: '回到今日', variant: 'primary', block: true, onClick: () => ctx.navigate('/today') })
      )
    );
  }

  const controller = {
    /** 点大按钮：读剪贴板要由用户点击触发 */
    async read() {
      if (busy) return null;
      busy = true;
      readButton.disabled = true;
      readButton.textContent = '读取中…';
      let value;
      try {
        value = await withTimeout(readClipboard(), deps.readTimeoutMs ?? 15000);
      } catch {
        return fail('没能读到剪贴板', 'iOS 要你点一下弹出的「粘贴」才放行。也可以长按下面的输入框，选「粘贴」。');
      } finally {
        busy = false;
        readButton.disabled = false;
        readButton.textContent = QUICK_BUTTON_TEXT;
      }
      if (!String(value ?? '').trim()) {
        return fail('剪贴板是空的', '先运行快捷指令「睡眠和步数到成长台」，再回来点上面的按钮。');
      }
      paste.setValue(value);
      return controller.setText(value);
    },

    /** 解析并预览（只读库，不写入）；粘贴框输入走的也是这里 */
    async setText(value) {
      const mine = ++token;
      if (!String(value ?? '').trim()) return null;
      if (value.length > MAX_TEXT_LENGTH) return fail('内容太长', '这段文字超过 150 万字，看起来不是健康数据。');
      try {
        const parsed = keepSleepSteps(parseHealthText(value, { today }));
        const existing = await loadHealthExisting(ctx.db, parsed);
        if (mine !== token) return null; // 期间又有新的输入
        const plan = planHealthImport(parsed, existing);
        const model = buildQuickPreview(parsed, plan, today);
        if (model.empty) {
          const skipped = [
            parsed.ignoredOther > 0 ? `已忽略 ${parsed.ignoredOther} 条其他数据` : '',
            plan.bad.length > 0 ? `${plan.bad.length} 行看不懂` : '',
          ].filter(Boolean);
          return fail(
            '没读到睡眠或步数',
            `${skipped.length > 0 ? `${skipped.join('，')}。` : ''}运行快捷指令「睡眠和步数到成长台」后再试，或在下面手动粘贴。`
          );
        }
        source = value;
        preview = model;
        status.replaceChildren();
        setHidden(status, true);
        if (model.writable === 0) await showDone(model, null);
        else showPreview(model);
        return model;
      } catch (err) {
        return fail('解析出错', err?.message || '请检查内容后重试。');
      }
    },

    /** 点「确认导入」：写入前重新读库生成计划，重复点击或预览过期都不会多出记录 */
    async confirm() {
      if (busy || !preview || preview.writable === 0) return null;
      busy = true;
      confirmButton.disabled = true;
      confirmButton.textContent = '正在导入…';
      try {
        const parsed = keepSleepSteps(parseHealthText(source, { today }));
        const existing = await loadHealthExisting(ctx.db, parsed);
        const outcome = await applyHealthPlan(ctx.db, planHealthImport(parsed, existing));
        await showDone(preview, outcome);
        return outcome;
      } catch (err) {
        confirmButton.disabled = false;
        confirmButton.textContent = '确认导入';
        ctx.toast(`导入没有完成：${err?.message || '写入失败'}。可以再点一次`, { duration: 4800 });
        return null;
      } finally {
        busy = false;
      }
    },

    getPreview: () => preview,
  };

  paste.input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.setText(paste.getValue()), deps.debounceMs ?? 400);
  });
  ctx.signal?.addEventListener('abort', () => clearTimeout(timer), { once: true });

  container.appendChild(el('div', { className: 'stack-md' }, entry, result));
  return controller;
}

/** 同一条路由按查询参数分流：精简页，或原来的完整导入面板 */
export function healthImportRoute(fullImport) {
  return (container, ctx) => {
    if (!isQuickSleepSteps(ctx.query)) return fullImport(container, ctx);
    renderHealthQuickPage(container, ctx);
    return undefined;
  };
}
