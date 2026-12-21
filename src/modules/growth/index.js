import { SIDE_PATH, renderSide } from './side-posts.js';
import { mergeReviews, reviewStatus, reviewEditor, deleteReviewReply, deleteReviewRecord } from './reviews.js';
import { WEEKLY_PATH, renderWeekly } from './weekly.js';
import { actionPage } from '../../core/quick-actions.js';
import { readGymState, completedWorkouts } from '../../core/gym.js';
/**
 * 自我成长模块（src/modules/growth/index.js）
 * 功能：
 * 1. 启动器（/growth）：顶部结论块、三问启动器、「接着做」列表续填、时间戳专注计时、分心记词、结束反馈
 * 2. 决策日志（/growth/decisions）：顶部到期回填清单、D1/D2 自动编号、紧凑列表与详情弹层、反方挑刺
 * 3. 随手记（/growth/notes）：行内快速记录 + 可选标签（学到的 / 灵感 / 卡点）+ 编辑弹层
 * 4. 阶段复盘（/growth/reviews）：7 天 / 21 天 / 自定义周期汇总 + 跨模块只读联动 + 复制材料与归档
 * 5. 今日清单行（专注 / 到期决策）与今日页内联随手记
 */
import {
  FOCUS_DURATIONS,
  FOCUS_CATEGORIES,
  NOTE_TAGS,
  REASON_VALIDITY_OPTIONS,
  normalizeFocusMinutes,
  normalizeFocusCategory,
  resolveFocusCategoryBucket,
  resolveDefaultFocusCategory,
  normalizeReviewDays,
  formatDisplayDate,
  formatDateRangeCN,
  formatNoteTimestamp,
  checkFirstStepHint,
  validateStarterInput,
  getContinuationCandidates,
  createFocusSessionRecord,
  calcTimerState,
  appendDistraction,
  settleFocusSession,
  finalizeFocusSession,
  nextDecisionCode,
  saveNewDecision,
  validateDecisionInput,
  getDecisionStatus,
  getDueDecisions,
  validateDecisionBackfill,
  applyDecisionBackfill,
  resolveReviewPeriod,
  summarizePlanAdherence,
  buildFullReviewSummary,
  computeTodayNudges,
  buildFocusGlance,
  extractRecordDateKey,
} from './logic.js';
import { buildDevilAdvocatePrompt, buildReviewMaterialText, extractPlanSectionFromMaterial } from './ai-prompts.js';
import { moveLens } from '../../ui/motion.js';

const GROWTH_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20V10"/><path d="M12 10c0-4 3-6 7-6 0 4-3 6-7 6Z"/><path d="M12 14c-3.5 0-6-2-6-5.5C9.5 8.5 12 10.5 12 14Z"/><path d="M7 20h10"/></svg>`;

function ensureGrowthStyles() {
  if (typeof document === 'undefined') return;
  if (document.getElementById('gd-growth-styles')) return;

  const style = document.createElement('style');
  style.id = 'gd-growth-styles';
  style.textContent = `
    .gw-subnav {
      grid-template-columns: repeat(var(--seg-n,5), minmax(0, 1fr));
    }
    .gw-subnav-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: var(--space-2xs);
      white-space: nowrap;
    }
    .gw-subnav-dot {
      width: 8px;
      height: 8px;
      border-radius: var(--radius-pill);
      background-color: var(--color-warning-fill);
      flex-shrink: 0;
    }
    .gw-task-quote {
      padding: var(--space-sm) var(--space-md);
      border-radius: var(--radius-sm);
      background-color: var(--bg-subtle);
      border-left: 3px solid var(--color-primary);
      display: flex;
      flex-direction: column;
      gap: var(--space-2xs);
      font-size: var(--fs-subhead);
    }
    .gw-timer-stage {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: var(--space-xs) 0;
      gap: var(--space-xs);
    }
    .gw-distract-panel {
      padding: var(--space-sm) var(--space-md);
      border-radius: var(--radius-md);
      background-color: var(--bg-subtle);
      border: 1px solid var(--border-subtle);
      display: flex;
      flex-direction: column;
      gap: var(--space-sm);
    }
    .gw-inline-form {
      display: flex;
      align-items: flex-start;
      gap: var(--space-sm);
      min-width: 0;
    }
    .gw-inline-form.has-label > .gd-btn {
      margin-top: calc(var(--fs-subhead) * var(--lh-snug) + var(--space-xs));
    }
    .gw-inline-field {
      flex: 1;
      min-width: 0;
    }
    .gw-tag-bar {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-sm);
    }
    .gw-tag-pill {
      min-height: var(--touch-min);
      padding: 0 var(--space-md);
      border-radius: var(--radius-pill);
      border: 1px solid var(--border-subtle);
      background-color: var(--bg-subtle);
      color: var(--text-secondary);
      font-size: var(--fs-subhead);
      font-weight: var(--fw-medium);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      touch-action: manipulation;
      transition:
        background-color var(--dur-fast) var(--ease-standard),
        border-color var(--dur-fast) var(--ease-standard),
        color var(--dur-fast) var(--ease-standard);
    }
    .gw-tag-pill.is-selected {
      background-color: var(--color-primary-soft);
      border-color: transparent;
      color: var(--color-primary);
      font-weight: var(--fw-semibold);
    }
    .gw-stat-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: var(--space-sm);
    }
    .gw-stat-cell {
      padding: var(--space-sm) var(--space-md);
      border-radius: var(--radius-md);
      background-color: var(--bg-subtle);
      display: flex;
      flex-direction: column;
      gap: var(--space-2xs);
      min-width: 0;
    }
    .gw-stat-val {
      font-family: var(--font-serif-head);
      font-size: var(--fs-title);
      font-weight: var(--fw-semibold);
      line-height: var(--lh-tight);
      color: var(--text-main);
      font-variant-numeric: lining-nums tabular-nums;
    }
    .gw-stat-lbl {
      font-size: var(--fs-footnote);
      color: var(--text-muted);
    }
    .gw-stat-sub {
      font-size: var(--fs-footnote);
      color: var(--text-secondary);
      font-variant-numeric: tabular-nums;
    }
    .gw-kv-list {
      display: flex;
      flex-direction: column;
      gap: var(--space-sm);
      font-size: var(--fs-callout);
    }
    .gw-kv-row {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .gw-kv-label {
      font-size: var(--fs-footnote);
      color: var(--text-muted);
    }
    .gw-kv-val {
      color: var(--text-main);
      overflow-wrap: anywhere;
    }
    .gw-result-box {
      padding: var(--space-sm) var(--space-md);
      border-radius: var(--radius-sm);
      background-color: var(--bg-subtle);
      border: 1px solid var(--border-subtle);
      display: flex;
      flex-direction: column;
      gap: var(--space-xs);
    }
    .gw-date-shortcuts {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: var(--space-sm);
    }
    .gw-material-preview {
      max-height: 180px;
      overflow-y: auto;
      padding: var(--space-sm) var(--space-md);
      border-radius: var(--radius-sm);
      background-color: var(--bg-subtle);
      border: 1px solid var(--border-subtle);
      font-size: var(--fs-footnote);
      line-height: var(--lh-normal);
      color: var(--text-secondary);
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .gw-material-preview.is-reply {
      max-height: 240px;
      color: var(--text-main);
    }
    /* 四行达成摘要随详情整体滚动，新增的训练说明不用再滚第二层。 */
    .gw-material-preview.is-plan {
      max-height: none;
      color: var(--text-main);
    }
    .gw-conclusion-link {
      align-self: flex-start;
      max-width: calc(100% + 16px);
      margin: -10px -8px;
      font-size: var(--fs-footnote);
      text-align: left;
      overflow-wrap: anywhere;
    }
  `;
  document.head.appendChild(style);
}

/* 兼容单测中轻量 mock ctx.ui 的安全调用封装 */
function uiSection(ctx, opts) {
  if (typeof ctx.ui.section === 'function') return ctx.ui.section(opts);
  return ctx.ui.el('section', { className: 'gd-section' }, opts?.children || []);
}

function uiLedger(ctx, rows, opts) {
  if (typeof ctx.ui.ledger === 'function') return ctx.ui.ledger(rows, opts);
  return ctx.ui.el('div', { className: 'gd-ledger' }, rows || []);
}

function uiStatusRow(ctx, opts) {
  if (typeof ctx.ui.statusRow === 'function') return ctx.ui.statusRow(opts);
  return { el: ctx.ui.el('div', { className: 'gd-status-row', onClick: opts?.onOpen }, opts?.value || '') };
}

function uiListItem(ctx, opts) {
  if (typeof ctx.ui.listItem === 'function') return ctx.ui.listItem(opts);
  return ctx.ui.el('div', { className: 'gd-list-item', onClick: opts?.onClick }, opts?.title || '');
}

function uiNotice(ctx, opts) {
  if (typeof ctx.ui.notice === 'function') return ctx.ui.notice(opts);
  return ctx.ui.el('div', { className: 'gd-notice' }, opts?.text || '');
}

function uiEmptyState(ctx, opts) {
  if (typeof ctx.ui.emptyState === 'function') return ctx.ui.emptyState(opts);
  return ctx.ui.el('div', { className: 'gd-empty' }, opts?.title || '');
}

function uiCopyButton(ctx, { text, variant = 'primary', block = true, getText }) {
  const make = typeof ctx.ui.saveButton === 'function' ? ctx.ui.saveButton : ctx.ui.button;
  const btn = make({
    text,
    doneText: '已复制',
    variant,
    block,
    onClick: async () => {
      if (btn.disabled) return;
      const content = typeof getText === 'function' ? getText() : String(getText ?? '');
      if (typeof ctx.ui.saveMorph === 'function') {
        try {
          await ctx.ui.saveMorph(
            btn,
            async () => {
              const res = await ctx.ai.copyPrompt(content);
              if (res && res.ok === false) throw new Error('manual');
            },
            { minLoading: 0, holdDone: 900 }
          );
          ctx.ui.resetMorph?.(btn);
        } catch {
          // 剪贴板受限时已回退到手动复制面板，按钮由 saveMorph 自动复位
        }
      } else {
        await ctx.ai.copyPrompt(content);
      }
    },
  });
  return btn;
}

/** 结论块；传 action 时说明那一行换成可点的文字按钮（如启动器的「接着做：xxx ›」） */
function renderConclusion(ctx, { scope, headline, tone = '', detail = '', action = null }) {
  const valueClass = tone ? `gd-conclusion-value is-${tone}` : 'gd-conclusion-value';
  let detailEl = null;
  if (action) {
    detailEl = ctx.ui.el(
      'button',
      { type: 'button', className: 'gd-link-btn gw-conclusion-link', 'data-press': '0.94', 'aria-label': action.ariaLabel, onClick: action.onClick },
      action.text
    );
  } else if (detail) {
    detailEl = ctx.ui.el('p', { className: 'gd-conclusion-detail' }, detail);
  }
  return ctx.ui.el(
    'section',
    { className: 'gd-conclusion' },
    scope ? ctx.ui.el('span', { className: 'gd-conclusion-scope' }, scope) : null,
    ctx.ui.el('h2', { className: valueClass }, headline),
    detailEl
  );
}

function focusInput(fieldObj) {
  fieldObj?.input?.focus?.();
}

function truncateLabel(str, maxLen = 14) {
  const chars = Array.from(String(str || '').trim());
  if (chars.length <= maxLen) return chars.join('');
  return `${chars.slice(0, maxLen).join('')}…`;
}

// 随手记标签是分类不是状态：一律灰色，靠标签文字区分（DESIGN 2.2：颜色只说可点 / 完成 / 到期 / 出错）
function noteTagTone() {
  return 'default';
}

// 只有「成立」算完成（绿）；「部分成立」「不成立」都是灰，不借用到期的橙
function validityTone(validity) {
  return validity === '成立' ? 'success' : 'default';
}

/**
 * 渲染成长模块顶部四栏子导航（对齐 ui.segmented 44px 视觉规范，到期圆点补齐读屏说明）
 */
function renderSubnav(ctx, activePath, dueCount = 0) {
  ensureGrowthStyles();
  const items = [
    { path: '/growth', label: '启动器' },
    { path: '/growth/decisions', label: '决策', hasDot: dueCount > 0 },
    { path: '/growth/notes', label: '随手记' },
    { path: '/growth/reviews', label: '复盘' },
    { path:SIDE_PATH,label:'副业' },
  ];

  const activeIdx = items.findIndex((it) => it.path === activePath);
  const nav = ctx.ui.el('div', {
    className: 'gd-segmented has-lens gw-subnav',
    role: 'navigation',
    'aria-label': '成长功能切换',
  });
  nav.style?.setProperty?.('--seg-n', String(items.length));
  const lens = ctx.ui.el('span', { className: 'gd-segmented-lens', 'aria-hidden': 'true', hidden: activeIdx < 0 });
  if (activeIdx >= 0) lens.style?.setProperty?.('--seg-i', String(activeIdx));
  nav.appendChild(lens);

  items.forEach((item, idx) => {
    const isActive = idx === activeIdx;
    const btn = ctx.ui.el(
      'button',
      {
        type: 'button',
        className: isActive ? 'gd-segmented-btn gw-subnav-btn is-active' : 'gd-segmented-btn gw-subnav-btn',
        'data-press': '0.95',
        'aria-current': isActive ? 'page' : undefined,
        onClick: () => {
          if (!isActive) {
            const w = lens.offsetWidth || 0;
            if (activeIdx >= 0 && w > 0) {
              lens.style?.setProperty?.('--seg-i', String(idx));
              moveLens(lens, activeIdx * w, idx * w, { stretch: 0.1 });
            }
            ctx.navigate(item.path);
          }
        },
      },
      ctx.ui.el('span', null, item.label),
      item.hasDot ? ctx.ui.el('span', { className: 'gw-subnav-dot', 'aria-hidden': 'true' }) : null,
      item.hasDot ? ctx.ui.el('span', { className: 'sr-only' }, `，有 ${dueCount} 条到期`) : null
    );
    nav.appendChild(btn);
  });
  return nav;
}

/**
 * 今日页内联随手记输入行（G-3：不离开今日页、不整页刷新即可记一句）
 */
function renderInlineQuickNote(ctx) {
  ensureGrowthStyles();
  const noteField = ctx.ui.field({
    type: 'text',
    placeholder: '随手记一句…',
    enterkeyhint: 'done',
  });
  noteField.el.classList.add('gw-inline-field');
  noteField.input?.setAttribute?.('aria-label', '随手记一句');
  noteField.input?.addEventListener?.('input', () => noteField.setError(''));

  let saving = false;
  async function submitQuickNote() {
    if (saving) return;
    const text = String(noteField.getValue() ?? '').trim();
    if (!text) {
      noteField.setError('请先输入随手记内容');
      focusInput(noteField);
      return;
    }
    saving = true;
    try {
      await ctx.db.put('notes', {
        date: ctx.date.todayKey(),
        content: text,
        tag: '',
      });
      noteField.setValue('');
      noteField.setError('');
      ctx.toast('已记入随手记');
    } finally {
      saving = false;
    }
  }

  noteField.input?.addEventListener?.('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      submitQuickNote();
    }
  });

  const saveBtn = ctx.ui.button({
    text: '记下',
    variant: 'secondary',
    onClick: submitQuickNote,
  });

  return ctx.ui.el('div', { className: 'gw-inline-form' }, noteField.el, saveBtn);
}

/* ============================================================================
 * 1. 启动器页面（/growth）
 * ========================================================================== */

async function renderStarterPage(container, ctx) {
  ensureGrowthStyles();
  const today = ctx.date.todayKey();
  const [rawSessions, allDecisions, rawDefaultMin, rawLastCategory] = await Promise.all([
    ctx.db.getAll('focusSessions'),
    ctx.db.getAll('decisions'),
    ctx.settings.get('growth.defaultFocusMinutes', 25),
    ctx.settings.get('growth.lastFocusCategory', ''),
  ]);

  const dueDecisions = getDueDecisions(allDecisions, today);
  container.appendChild(renderSubnav(ctx, '/growth', dueDecisions.length));

  // 检查是否存在未归档的专注会话（含从锁屏/后台回到前台时已到点自动转为待归档）
  const allSessions = rawSessions.slice();
  const activeIdx = allSessions.findIndex((s) => s.status === 'running' || s.status === 'pending_feedback');
  let activeSession = activeIdx >= 0 ? allSessions[activeIdx] : null;

  if (activeSession && activeSession.status === 'running') {
    const checkState = calcTimerState(activeSession, Date.now());
    if (checkState.isExpired) {
      activeSession = await ctx.db.put(
        'focusSessions',
        settleFocusSession(activeSession, Date.now())
      );
      allSessions[activeIdx] = activeSession;
    }
  }

  const focusGlance = buildFocusGlance({ focusSessions: allSessions, today, nowMs: Date.now() });
  const isTimerActive = activeSession?.status === 'running' || activeSession?.status === 'pending_feedback';
  const candidates = isTimerActive ? [] : getContinuationCandidates(allSessions, 3);
  const defaultCategory = resolveDefaultFocusCategory(rawLastCategory, allSessions);
  const starter = isTimerActive
    ? null
    : renderThreeQuestionsStarter(normalizeFocusMinutes(rawDefaultMin), defaultCategory, candidates, ctx);

  // 结论块的「接着做：xxx」在这一页做成可点的：和下面「接着做」第一条做同一件事（填入三问、聚焦第 2 问）。
  // buildFocusGlance 不改（今日页那一行照旧是文字）；没有候选时说明照旧是「用三问拆出 5 分钟第一步」。
  const resumeItem = starter && focusGlance.cardId === 'growth-today-starter' ? candidates[0] : null;
  container.appendChild(
    renderConclusion(ctx, {
      ...focusGlance.conclusion,
      action: resumeItem
        ? {
            text: `接着做：${resumeItem.mainTask} ›`,
            ariaLabel: `接着做：${resumeItem.mainTask}`,
            onClick: () => starter.fillFrom(resumeItem),
          }
        : null,
    })
  );

  if (activeSession?.status === 'running') {
    container.appendChild(renderRunningTimerCard(activeSession, ctx));
  } else if (activeSession?.status === 'pending_feedback') {
    container.appendChild(renderFeedbackCard(activeSession, ctx));
  } else {
    container.appendChild(starter.formCard);
    if (starter.continueSection) {
      container.appendChild(starter.continueSection);
    }
  }

  // 今日已完成的启动记录列表
  const todayFinished = allSessions
    .filter(
      (s) =>
        s.status === 'finished' &&
        extractRecordDateKey(s, ['date', 'startedAt', 'createdAt']) === today
    )
    .sort((a, b) => String(b.startedAt || b.createdAt || '').localeCompare(String(a.startedAt || a.createdAt || '')));

  if (todayFinished.length > 0) {
    const listWrap = ctx.ui.el('div', { className: 'gd-list' });

    for (const item of todayFinished) {
      const distCount = Array.isArray(item.distractions) ? item.distractions.length : 0;
      const subParts = [
        resolveFocusCategoryBucket(item.category),
        `${item.actualMinutes || item.plannedMinutes} 分钟`,
        `第一步：${item.firstStep}`,
      ];
      if (distCount > 0) subParts.push(`分心 ${distCount} 次`);
      if (item.feedbackNote) subParts.push(item.feedbackNote);

      listWrap.appendChild(
        uiListItem(ctx, {
          title: item.mainTask,
          subtitle: subParts.join(' · '),
          badgeText: item.completed ? '已完成' : '未完成',
          badgeTone: item.completed ? 'success' : 'default',
          chevron: true,
          onClick: () => openFocusDetailSheet(item, ctx),
        })
      );
    }

    container.appendChild(
      uiSection(ctx, {
        title: '今日启动记录',
        children: [ctx.ui.card({ className: 'gd-list-card', children: [listWrap] })],
      })
    );
  }

  container.appendChild(
    uiSection(ctx, {
      title: '更多',
      children: [
        ctx.ui.card({
          className: 'gd-list-card',
          children: [
            ctx.ui.el(
              'div',
              { className: 'gd-list' },
              uiListItem(ctx, {
                title: '本周回顾',
                subtitle: '按自然周汇总训练、饮食、睡眠、求职与专注',
                chevron: true,
                onClick: () => ctx.navigate(WEEKLY_PATH),
              })
            ),
          ],
        }),
      ],
    })
  );
}

function renderThreeQuestionsStarter(defaultMinutes, defaultCategory, candidates, ctx) {
  let selectedCategory = normalizeFocusCategory(defaultCategory) || FOCUS_CATEGORIES[0];
  const categorySeg = ctx.ui.segmented({
    value: selectedCategory,
    options: FOCUS_CATEGORIES.map((cat) => ({ value: cat, label: cat })),
    onChange: (val) => {
      selectedCategory = normalizeFocusCategory(val) || FOCUS_CATEGORIES[0];
    },
  });

  const q1 = ctx.ui.field({
    label: '1. 今天最重要的一件事？',
    type: 'text',
    placeholder: '如：改完简历项目经历',
  });

  const q2 = ctx.ui.field({
    label: '2. 第一步（5 分钟内能开始）？',
    type: 'text',
    placeholder: '如：打开简历文档定位到第一个项目',
  });

  const stepHintWrap = ctx.ui.el('div', { className: 'hidden' });

  const q3 = ctx.ui.field({
    label: '3. 做完的标准？',
    type: 'text',
    placeholder: '如：写出 3 条可验证的技术要点',
  });

  let selectedMinutes = defaultMinutes;
  const durationSeg = ctx.ui.segmented({
    value: String(selectedMinutes),
    options: FOCUS_DURATIONS.map((m) => ({ value: String(m), label: `${m} 分钟` })),
    onChange: (val) => {
      selectedMinutes = normalizeFocusMinutes(val);
    },
  });

  const startBtn = ctx.ui.button({
    text: '开始专注',
    variant: 'primary',
    block: true,
    onClick: async () => {
      const res = validateStarterInput({
        mainTask: q1.getValue(),
        firstStep: q2.getValue(),
        doneCriteria: q3.getValue(),
        plannedMinutes: selectedMinutes,
        category: selectedCategory,
      });
      q1.setError(res.errors.mainTask || '');
      q2.setError(res.errors.firstStep || '');
      q3.setError(res.errors.doneCriteria || '');
      if (!res.ok) {
        if (res.errors.mainTask) focusInput(q1);
        else if (res.errors.firstStep) focusInput(q2);
        else if (res.errors.doneCriteria) focusInput(q3);
        return;
      }

      const rec = createFocusSessionRecord({
        ...res.cleaned,
        nowMs: Date.now(),
        date: ctx.date.todayKey(),
      });
      await Promise.all([
        ctx.db.put('focusSessions', rec),
        ctx.settings?.set?.('growth.lastFocusCategory', selectedCategory),
      ]);
      ctx.toast('已开始专注');
      ctx.navigate('/growth', { replace: true });
    },
  });

  function syncStepHint() {
    const stepCheck = checkFirstStepHint(q2.getValue());
    stepHintWrap.replaceChildren();
    if (stepCheck.overLimit) {
      // 「能再拆小吗」是建议不是警示：灰色提示框，橙色只留给到期和需要处理的事
      stepHintWrap.appendChild(uiNotice(ctx, { tone: 'default', text: stepCheck.hint }));
      stepHintWrap.classList.remove('hidden');
    } else {
      stepHintWrap.classList.add('hidden');
    }
  }

  for (const f of [q1, q2, q3]) {
    f.input?.addEventListener?.('input', () => {
      f.setError('');
      if (f === q2) syncStepHint();
    });
  }

  const formCard = ctx.ui.card({
    children: [
      ctx.ui.el(
        'div',
        { className: 'gd-field' },
        ctx.ui.el('span', { className: 'gd-field-label' }, '专注分类'),
        categorySeg
      ),
      q1.el,
      q2.el,
      stepHintWrap,
      q3.el,
      ctx.ui.el(
        'div',
        { className: 'gd-field' },
        ctx.ui.el('span', { className: 'gd-field-label' }, '专注时长'),
        durationSeg
      ),
      startBtn,
    ],
  });

  /** 用一条旧记录填入三问并聚焦第 2 问（「接着做」列表和结论块共用） */
  function fillFrom(item) {
    if (item.category && normalizeFocusCategory(item.category)) {
      selectedCategory = normalizeFocusCategory(item.category);
      const catBtn = categorySeg?.querySelector?.(`[data-val="${selectedCategory}"]`);
      catBtn?.click?.();
    }
    q1.setValue(item.mainTask);
    q2.setValue(item.firstStep);
    q3.setValue(item.doneCriteria);
    q1.setError('');
    q2.setError('');
    q3.setError('');
    syncStepHint();
    q2.el?.scrollIntoView?.({ block: 'center' });
    focusInput(q2);
  }

  let continueSection = null;
  if (Array.isArray(candidates) && candidates.length > 0) {
    const listEl = ctx.ui.el('div', { className: 'gd-list' });
    for (const item of candidates) {
      // 分组标题已经叫「接着做」：标题只写任务名；做完的挂「已完成」，没做完的不挂徽标
      listEl.appendChild(
        uiListItem(ctx, {
          title: item.mainTask,
          subtitle: item.firstStep ? `第一步：${item.firstStep}` : undefined,
          badgeText: item.completed ? '已完成' : undefined,
          badgeTone: item.completed ? 'success' : undefined,
          chevron: true,
          onClick: () => fillFrom(item),
        })
      );
    }
    continueSection = uiSection(ctx, {
      title: '接着做',
      children: [ctx.ui.card({ className: 'gd-list-card', children: [listEl] })],
    });
  }

  return { formCard, continueSection, fillFrom };
}

function renderRunningTimerCard(initialSession, ctx) {
  let currentSession = { ...initialSession };

  const ringHost = ctx.ui.el('div');
  // 「预计 HH:MM 结束 · 共 N 分钟」已在页面顶部结论块里写过，圆环下不再重复
  const stageEl = ctx.ui.el('div', { className: 'gw-timer-stage' }, ringHost);

  // 分心了：记一个词，不打断计时
  const distractChipsEl = ctx.ui.el('div', { className: 'row-wrap' });
  const distractInputWrap = ctx.ui.el('div', { className: 'gw-distract-panel hidden' });
  const distractField = ctx.ui.field({
    type: 'text',
    placeholder: '记一个分心词（如：刷消息）',
    enterkeyhint: 'done',
  });
  distractField.el.classList.add('gw-inline-field');
  distractField.input?.setAttribute?.('maxlength', '30');
  distractField.input?.setAttribute?.('aria-label', '分心词');
  distractField.input?.addEventListener?.('input', () => distractField.setError(''));

  async function saveDistractionWord() {
    const word = String(distractField.getValue() ?? '').trim();
    if (!word) {
      distractField.setError('请先输入分心词');
      focusInput(distractField);
      return;
    }
    currentSession = appendDistraction(currentSession, word, Date.now());
    currentSession = await ctx.db.put('focusSessions', currentSession);
    distractField.setValue('');
    distractField.setError('');
    distractInputWrap.classList.add('hidden');
    renderDistractionBadges();
    ctx.toast('已记下');
  }

  distractField.input?.addEventListener?.('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      saveDistractionWord();
    }
  });

  const saveWordBtn = ctx.ui.button({
    text: '记下',
    variant: 'tinted',
    onClick: saveDistractionWord,
  });

  distractInputWrap.append(
    ctx.ui.el('span', { className: 'text-xs text-muted' }, '写一个词放这，不用停表'),
    ctx.ui.el('div', { className: 'gw-inline-form' }, distractField.el, saveWordBtn)
  );

  function renderDistractionBadges() {
    distractChipsEl.replaceChildren();
    const list = Array.isArray(currentSession.distractions) ? currentSession.distractions : [];
    if (list.length === 0) return;
    distractChipsEl.appendChild(
      ctx.ui.el('span', { className: 'text-xs text-muted' }, `分心 ${list.length} 次：`)
    );
    for (const d of list) {
      distractChipsEl.appendChild(ctx.ui.badge(d.word, 'default'));
    }
  }
  renderDistractionBadges();

  const distractBtn = ctx.ui.button({
    text: '记一下分心',
    variant: 'tinted',
    onClick: () => {
      const willShow = distractInputWrap.classList.contains('hidden');
      distractInputWrap.classList.toggle('hidden', !willShow);
      if (willShow) {
        distractField.setError('');
        setTimeout(() => focusInput(distractField), 30);
      }
    },
  });

  let settling = false;
  let timerId = null;

  function cleanup() {
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('focus', onVisibilityOrFocus);
    }
  }

  async function triggerSettle(early = false) {
    if (settling) return;
    settling = true;
    cleanup();
    const settled = settleFocusSession(currentSession, Date.now(), { early });
    await ctx.db.put('focusSessions', settled);
    ctx.toast(early ? '已结束计时' : '专注时间到');
    ctx.navigate('/growth', { replace: true });
  }

  const finishEarlyBtn = ctx.ui.button({
    text: '结束专注',
    variant: 'primary',
    onClick: () => triggerSettle(true),
  });

  const cancelBtn = ctx.ui.button({
    text: '放弃本次专注',
    variant: 'ghost',
    block: true,
    onClick: async () => {
      const ok = await ctx.ui.confirmDialog({
        title: '放弃本次专注？',
        message: '放弃后本次计时不会计入记录。',
        confirmText: '放弃',
        cancelText: '取消',
        danger: true,
      });
      if (!ok) return;
      cleanup();
      await ctx.db.delete('focusSessions', currentSession.id);
      ctx.toast('已放弃');
      ctx.navigate('/growth', { replace: true });
    },
  });

  const cardRoot = ctx.ui.card({
    children: [
      ctx.ui.el(
        'div',
        { className: 'gw-task-quote' },
        ctx.ui.el(
          'div',
          { className: 'font-semibold' },
          `${currentSession.category ? `[${currentSession.category}] ` : ''}第一步：${currentSession.firstStep}`
        ),
        ctx.ui.el('div', { className: 'text-xs text-muted' }, `完成标准：${currentSession.doneCriteria}`)
      ),
      stageEl,
      ctx.ui.el('div', { className: 'gd-btn-row' }, distractBtn, finishEarlyBtn),
      distractInputWrap,
      distractChipsEl,
      cancelBtn,
    ],
  });

  function updateDisplay() {
    if (settling) return;
    if (cardRoot.isConnected === false && timerId !== null) {
      cleanup();
      return;
    }
    const st = calcTimerState(currentSession, Date.now());
    const remainingSec = st.remainingSeconds;
    const totalSec = Math.max(1, Math.round(st.durationMs / 1000));
    ctx.charts.ring(ringHost, totalSec - remainingSec, totalSec, {
      size: 152,
      strokeWidth: 10,
      label: st.displayText,
      sublabel: '剩余',
      color: 'var(--mark-todo)',
    });

    if (st.isExpired) {
      triggerSettle(false);
    }
  }

  function onVisibilityOrFocus() {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      updateDisplay();
    }
  }

  updateDisplay();
  timerId = setInterval(updateDisplay, 500);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityOrFocus);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', onVisibilityOrFocus);
  }

  return cardRoot;
}

function renderFeedbackCard(session, ctx) {
  const distCount = Array.isArray(session.distractions) ? session.distractions.length : 0;
  let isCompleted = true;

  const doneSeg = ctx.ui.segmented({
    value: 'done',
    options: [
      { value: 'done', label: '完成了' },
      { value: 'blocked', label: '未完成' },
    ],
    onChange: (val) => {
      isCompleted = val === 'done';
    },
  });

  const noteField = ctx.ui.field({
    label: '卡在哪 / 备注（选填）',
    type: 'text',
    placeholder: '如：卡在环境报错；顺畅做完可留空',
  });

  const saveBtn = ctx.ui.saveButton({
    text: '保存',
    onClick: async () => {
      const noteVal = String(noteField.getValue() ?? '').trim();
      const finalized = finalizeFocusSession(session, {
        completed: isCompleted,
        feedbackNote: noteVal,
        nowMs: Date.now(),
      });
      await ctx.ui.saveMorph(saveBtn, () => ctx.db.put('focusSessions', finalized));
      ctx.toast('已保存');
      ctx.navigate('/growth', { replace: true });
    },
  });

  return ctx.ui.card({
    title: '记录本次反馈',
    subtitle: `${resolveFocusCategoryBucket(session.category)} · 专注 ${session.actualMinutes || session.plannedMinutes} 分钟${distCount > 0 ? ` · 分心 ${distCount} 次` : ''}`,
    children: [
      ctx.ui.el(
        'div',
        { className: 'gw-task-quote' },
        ctx.ui.el('div', { className: 'font-semibold' }, session.mainTask),
        ctx.ui.el('div', { className: 'text-xs text-secondary' }, `第一步：${session.firstStep} · 标准：${session.doneCriteria}`)
      ),
      ctx.ui.el(
        'div',
        { className: 'gd-field' },
        ctx.ui.el('span', { className: 'gd-field-label' }, '做完标准达成了吗？'),
        doneSeg
      ),
      noteField.el,
      saveBtn,
    ],
  });
}

function openFocusDetailSheet(session, ctx) {
  ensureGrowthStyles();
  const distWords = (session.distractions || []).map((d) => d.word).join('、') || '无';
  const body = ctx.ui.el(
    'div',
    { className: 'gw-kv-list' },
    kvRow(ctx, '专注分类', resolveFocusCategoryBucket(session.category)),
    kvRow(ctx, '最重要的一件事', session.mainTask),
    kvRow(ctx, `第一步（${session.firstStepLength ?? 0} 字）`, session.firstStep),
    kvRow(ctx, '做完的标准', session.doneCriteria),
    kvRow(ctx, '时长与结果', `${session.actualMinutes || session.plannedMinutes} 分钟 · ${session.completed ? '已完成' : '未完成'}`),
    kvRow(ctx, '分心词', distWords),
    kvRow(ctx, '备注', session.feedbackNote || '无')
  );

  const deleteBtn = ctx.ui.button({
    text: '删除记录',
    variant: 'danger',
    block: true,
    onClick: async () => {
      const ok = await ctx.ui.confirmDialog({
        title: `删除「${truncateLabel(session.mainTask, 12)}」？`,
        message: '删除后无法恢复。',
        confirmText: '删除',
        cancelText: '取消',
        danger: true,
      });
      if (!ok) return;
      await ctx.db.delete('focusSessions', session.id);
      sheet.close();
      ctx.toast('已删除');
      ctx.navigate('/growth', { replace: true });
    },
  });

  const sheet = ctx.ui.openSheet({
    title: '专注详情',
    content: body,
    footer: deleteBtn,
  });
}

function kvRow(ctx, label, val) {
  return ctx.ui.el(
    'div',
    { className: 'gw-kv-row' },
    ctx.ui.el('span', { className: 'gw-kv-label' }, label),
    ctx.ui.el('div', { className: 'gw-kv-val' }, val)
  );
}

/* ============================================================================
 * 2. 决策日志页面（/growth/decisions）
 * ========================================================================== */

async function renderDecisionsPage(container, ctx) {
  ensureGrowthStyles();
  const today = ctx.date.todayKey();
  const allDecisions = await ctx.db.getAll('decisions');
  allDecisions.sort(
    (a, b) => (Number(b.seq) || 0) - (Number(a.seq) || 0) || String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
  );

  const dueDecisions = getDueDecisions(allDecisions, today);
  const { code: nextCode } = nextDecisionCode(allDecisions);

  container.appendChild(renderSubnav(ctx, '/growth/decisions', dueDecisions.length));

  container.appendChild(
    ctx.ui.button({
      text: `＋ 新建决策（${nextCode}）`,
      variant: 'primary',
      block: true,
      onClick: () => openNewDecisionSheet(allDecisions, ctx),
    })
  );

  if (dueDecisions.length > 0) {
    const dueRows = dueDecisions.map((d) => {
      const st = getDecisionStatus(d, today);
      const detailParts = [d.topic || d.optionsText, st.label].filter(Boolean);
      return uiStatusRow(ctx, {
        label: '决策',
        value: `${d.code || '决策'} 到期待回填`,
        detail: detailParts.join(' · '),
        state: 'alert',
        onOpen: () => openBackfillDecisionSheet(d, ctx),
      }).el;
    });

    container.appendChild(
      uiSection(ctx, {
        title: '待回填',
        children: [uiLedger(ctx, dueRows)],
      })
    );
  }

  let currentFilter = 'all';
  const listContainer = ctx.ui.el('div', { className: 'stack-md' });

  const filterSeg = ctx.ui.segmented({
    value: 'all',
    options: [
      { value: 'all', label: '全部' },
      { value: 'due', label: '待回填' },
      { value: 'pending', label: '观察中' },
      { value: 'reviewed', label: '已回填' },
    ],
    onChange: (val) => {
      currentFilter = val;
      renderFilteredList();
    },
  });

  if (allDecisions.length > 0) {
    container.appendChild(filterSeg);
  }
  container.appendChild(listContainer);

  function renderFilteredList() {
    listContainer.replaceChildren();
    const filtered = allDecisions.filter((d) => {
      if (currentFilter === 'all') return true;
      return getDecisionStatus(d, today).status === currentFilter;
    });

    if (filtered.length === 0) {
      listContainer.appendChild(
        ctx.ui.card({
          children: [
            uiEmptyState(ctx, {
              compact: true,
              title: allDecisions.length === 0 ? '还没有决策记录' : '当前分类下还没有记录',
              description: '纠结实习选择或方向投入时，记下选项与理由，到期核验。',
              actionText: allDecisions.length === 0 ? `新建 ${nextCode}` : '',
              onAction: allDecisions.length === 0 ? () => openNewDecisionSheet(allDecisions, ctx) : undefined,
            }),
          ],
        })
      );
      return;
    }

    const rows = filtered.map((d) => {
      const st = getDecisionStatus(d, today);
      const isReviewed = st.status === 'reviewed';
      const datePart = isReviewed
        ? d.reviewedDate
          ? `${formatDisplayDate(d.reviewedDate, today)}回填`
          : ''
        : d.dueDate
          ? `${formatDisplayDate(d.dueDate, today)}到期`
          : '未设截止日';
      const subParts = isReviewed
        ? [`最终：${d.finalChoice}`, d.reasonValidity ? `理由${d.reasonValidity}` : '', datePart]
        : [d.leaning ? `倾向：${d.leaning}` : '', datePart];

      return uiListItem(ctx, {
        title: `${d.code || '决策'} · ${d.topic || d.optionsText || '未命名决策'}`,
        subtitle: subParts.filter(Boolean).join(' · '),
        badgeText: isReviewed ? '已回填' : st.label,
        badgeTone: isReviewed ? 'success' : st.tone,
        chevron: true,
        onClick: () => openDecisionDetailSheet(d, today, ctx),
      });
    });

    listContainer.appendChild(
      uiSection(ctx, {
        title: '决策列表',
        children: [
          ctx.ui.card({
            className: 'gd-list-card',
            children: [ctx.ui.el('div', { className: 'gd-list' }, rows)],
          }),
        ],
      })
    );
  }

  renderFilteredList();
}

function openDecisionDetailSheet(decision, today, ctx) {
  ensureGrowthStyles();
  const st = getDecisionStatus(decision, today);
  const isReviewed = st.status === 'reviewed';
  const dueDisplay = decision.dueDate
    ? formatDisplayDate(decision.dueDate, today, { withWeekday: true })
    : '未设置';

  const contentChildren = [
    ctx.ui.el(
      'div',
      { className: 'row-between' },
      ctx.ui.el('span', { className: 'text-sm text-secondary font-semibold' }, `${decision.code || '决策'}${decision.topic ? ` · ${decision.topic}` : ''}`),
      ctx.ui.badge(isReviewed ? '已回填' : st.label, isReviewed ? 'success' : st.tone)
    ),
    ctx.ui.el(
      'div',
      { className: 'gw-kv-list' },
      kvRow(ctx, '备选选项', decision.optionsText || '未知'),
      kvRow(ctx, '我的倾向', decision.leaning || '未知'),
      kvRow(ctx, '当初理由', decision.reason || '未知'),
      kvRow(ctx, '截止日期', dueDisplay)
    ),
  ];

  if (isReviewed) {
    const revDateStr = decision.reviewedDate ? `（${formatDisplayDate(decision.reviewedDate, today)}）` : '';
    contentChildren.push(
      ctx.ui.el(
        'div',
        { className: 'gw-result-box' },
        ctx.ui.el(
          'div',
          { className: 'row-between' },
          ctx.ui.el('span', { className: 'section-label' }, `回填结果${revDateStr}`),
          ctx.ui.badge(`理由${decision.reasonValidity}`, validityTone(decision.reasonValidity))
        ),
        kvRow(ctx, '最终选择', decision.finalChoice || '未知'),
        kvRow(ctx, '实际结果', decision.actualResult || '未知')
      )
    );
  }

  const deleteBtn = ctx.ui.button({
    text: '删除决策',
    variant: 'danger',
    block: true,
    onClick: async () => {
      const ok = await ctx.ui.confirmDialog({
        title: `删除决策「${decision.code || ''}」？`,
        message: '删除后无法恢复。',
        confirmText: '删除',
        cancelText: '取消',
        danger: true,
      });
      if (!ok) return;
      await ctx.db.delete('decisions', decision.id);
      sheet.close();
      ctx.toast('已删除');
      ctx.navigate('/growth/decisions', { replace: true });
    },
  });

  contentChildren.push(ctx.ui.el('div', { className: 'gd-divider-top' }, deleteBtn));

  const footerEl = ctx.ui.el(
    'div',
    { className: 'gd-sheet-actions' },
    ctx.ui.button({
      text: '让反方挑刺',
      variant: 'ghost',
      block: true,
      onClick: () => {
        sheet.close();
        openDevilAdvocateSheet(decision, ctx);
      },
    }),
    ctx.ui.button({
      text: isReviewed ? '修改回填' : '回填结果',
      variant: 'primary',
      block: true,
      onClick: () => {
        sheet.close();
        openBackfillDecisionSheet(decision, ctx);
      },
    })
  );

  const sheet = ctx.ui.openSheet({
    title: '决策详情',
    content: ctx.ui.el('div', { className: 'stack-md' }, contentChildren),
    footer: footerEl,
  });
}

function openDevilAdvocateSheet(decision, ctx) {
  ctx.ai.openSheet({
    title: '反方挑刺',
    description: '复制下方提示词发给 AI 帮你找盲区，无需把回复粘贴回来。',
    prompt: buildDevilAdvocatePrompt(decision),
    copyOnly: true,
  });
}

function openNewDecisionSheet(existingDecisions, ctx) {
  ensureGrowthStyles();
  const today = ctx.date.todayKey();
  const { code } = nextDecisionCode(existingDecisions);

  const topicField = ctx.ui.field({
    label: '决策主题（选填）',
    type: 'text',
    placeholder: '如：是否接某公司的日常实习 Offer',
  });
  const optionsField = ctx.ui.field({
    label: '选项',
    type: 'textarea',
    rows: 2,
    placeholder: '如：A 去某中小厂做 Java 实习；B 留校准备春招与 AI 项目',
  });
  const leaningField = ctx.ui.field({
    label: '我的倾向',
    type: 'text',
    placeholder: '如：倾向选 A，先拿一段真实实习经历',
  });
  const reasonField = ctx.ui.field({
    label: '理由',
    type: 'textarea',
    rows: 3,
    placeholder: '写下你目前判断的核心依据，方便到期后核验是否成立…',
  });
  const dueField = ctx.ui.field({
    label: '截止日期',
    hint: '到期后提醒回填实际结果',
    type: 'date',
    value: ctx.date.addDays(today, 14),
  });

  const dueShortcuts = ctx.ui.el(
    'div',
    { className: 'gw-date-shortcuts' },
    ...[7, 14, 30].map((days) =>
      ctx.ui.button({
        text: `${days} 天后`,
        variant: 'secondary',
        onClick: () => {
          dueField.setValue(ctx.date.addDays(ctx.date.todayKey(), days));
          dueField.setError('');
        },
      })
    )
  );

  for (const f of [optionsField, leaningField, reasonField, dueField]) {
    f.input?.addEventListener?.('input', () => f.setError(''));
  }

  const copyDevilBtn = uiCopyButton(ctx, {
    text: '复制反方挑刺提示词',
    variant: 'tinted',
    block: true,
    getText: () =>
      buildDevilAdvocatePrompt({
        code,
        topic: topicField.getValue().trim(),
        optionsText: optionsField.getValue().trim(),
        leaning: leaningField.getValue().trim(),
        reason: reasonField.getValue().trim(),
        dueDate: dueField.getValue(),
      }),
  });

  const saveBtn = ctx.ui.saveButton({
    text: '保存决策',
    onClick: async () => {
      const res = validateDecisionInput({
        topic: topicField.getValue(),
        optionsText: optionsField.getValue(),
        leaning: leaningField.getValue(),
        reason: reasonField.getValue(),
        dueDate: dueField.getValue(),
      });
      optionsField.setError(res.errors.optionsText || '');
      leaningField.setError(res.errors.leaning || '');
      reasonField.setError(res.errors.reason || '');
      dueField.setError(res.errors.dueDate || '');
      if (!res.ok) {
        if (res.errors.optionsText) focusInput(optionsField);
        else if (res.errors.leaning) focusInput(leaningField);
        else if (res.errors.reason) focusInput(reasonField);
        else if (res.errors.dueDate) focusInput(dueField);
        return;
      }

      if (saveBtn.disabled) return;
      saveBtn.disabled = true;
      try {
        await ctx.ui.saveMorph(saveBtn, () => saveNewDecision(ctx.db, {
          date: ctx.date.todayKey(),
          ...res.cleaned,
          finalChoice: '',
          actualResult: '',
          reasonValidity: null,
          reviewedDate: null,
          reviewedAt: null,
        }));
        sheet.close();
        ctx.toast('已保存');
        ctx.navigate('/growth/decisions', { replace: true });
      } catch {
        ctx.toast('保存失败，再试一次');
      } finally {
        saveBtn.disabled = false;
      }
    },
  });

  const content = ctx.ui.el(
    'div',
    { className: 'stack-md' },
    ctx.ui.el(
      'div',
      { className: 'row-between' },
      ctx.ui.el('span', { className: 'text-xs text-muted' }, '预计编号，以保存时为准'),
      ctx.ui.badge(code, 'primary')
    ),
    topicField.el,
    optionsField.el,
    leaningField.el,
    reasonField.el,
    dueField.el,
    dueShortcuts,
    copyDevilBtn
  );

  const sheet = ctx.ui.openSheet({
    title: '新建决策',
    content,
    footer: saveBtn,
  });
}

function openBackfillDecisionSheet(decision, ctx) {
  ensureGrowthStyles();
  const finalChoiceField = ctx.ui.field({
    label: '最终选择',
    type: 'text',
    value: decision.finalChoice || decision.leaning || '',
    placeholder: '你最终实际选了哪个方案？',
  });

  const actualResultField = ctx.ui.field({
    label: '实际结果',
    type: 'textarea',
    rows: 3,
    value: decision.actualResult || '',
    placeholder: '客观记录目前发生的真实结果…',
  });

  let selectedValidity = decision.reasonValidity || '成立';
  const validitySeg = ctx.ui.segmented({
    value: selectedValidity,
    options: REASON_VALIDITY_OPTIONS.map((v) => ({ value: v, label: v })),
    onChange: (val) => {
      selectedValidity = val;
    },
  });

  for (const f of [finalChoiceField, actualResultField]) {
    f.input?.addEventListener?.('input', () => f.setError(''));
  }

  const saveBtn = ctx.ui.saveButton({
    text: '保存',
    onClick: async () => {
      const check = validateDecisionBackfill({
        finalChoice: finalChoiceField.getValue(),
        actualResult: actualResultField.getValue(),
        reasonValidity: selectedValidity,
      });
      finalChoiceField.setError(check.errors.finalChoice || '');
      actualResultField.setError(check.errors.actualResult || '');
      if (!check.ok) {
        if (check.errors.finalChoice) focusInput(finalChoiceField);
        else if (check.errors.actualResult) focusInput(actualResultField);
        return;
      }

      const updated = applyDecisionBackfill(decision, {
        ...check.cleaned,
        reviewedDate: ctx.date.todayKey(),
      });
      await ctx.ui.saveMorph(saveBtn, () => ctx.db.put('decisions', updated));
      sheet.close();
      ctx.toast('已保存');
      ctx.navigate('/growth/decisions', { replace: true });
    },
  });

  const content = ctx.ui.el(
    'div',
    { className: 'stack-md' },
    ctx.ui.el(
      'div',
      { className: 'gw-task-quote' },
      ctx.ui.el('div', { className: 'font-semibold' }, `${decision.code} · 当初倾向：${decision.leaning}`),
      ctx.ui.el('div', { className: 'text-xs text-secondary' }, `当初理由：${decision.reason}`)
    ),
    finalChoiceField.el,
    actualResultField.el,
    ctx.ui.el(
      'div',
      { className: 'gd-field' },
      ctx.ui.el('span', { className: 'gd-field-label' }, '当初理由是否成立？'),
      validitySeg
    )
  );

  const sheet = ctx.ui.openSheet({
    title: decision.reasonValidity ? '修改回填' : '回填结果',
    content,
    footer: saveBtn,
  });
}

/* ============================================================================
 * 3. 随手记页面（/growth/notes）
 * ========================================================================== */

async function renderNotesPage(container, ctx) {
  ensureGrowthStyles();
  const today = ctx.date.todayKey();
  const [allNotes, allDecisions] = await Promise.all([
    ctx.db.query('notes', { sort: 'createdAt', desc: true }),
    ctx.db.getAll('decisions'),
  ]);

  const dueCount = getDueDecisions(allDecisions, today).length;
  container.appendChild(renderSubnav(ctx, '/growth/notes', dueCount));

  const contentField = ctx.ui.field({
    label: '一句话随手记',
    type: 'text',
    placeholder: '随手记一句…',
    enterkeyhint: 'done',
  });
  contentField.el.classList.add('gw-inline-field');
  contentField.input?.addEventListener?.('input', () => contentField.setError(''));

  let activeTag = '';
  const tagBar = ctx.ui.el('div', { className: 'gw-tag-bar' });
  const tagBtns = new Map();

  for (const tag of NOTE_TAGS) {
    const pill = ctx.ui.el(
      'button',
      {
        type: 'button',
        className: 'gw-tag-pill',
        'data-press': '0.95',
        'aria-pressed': 'false',
        onClick: () => {
          activeTag = activeTag === tag ? '' : tag;
          for (const [t, b] of tagBtns.entries()) {
            const selected = t === activeTag;
            b.classList.toggle('is-selected', selected);
            b.setAttribute?.('aria-pressed', selected ? 'true' : 'false');
          }
        },
      },
      tag
    );
    tagBtns.set(tag, pill);
    tagBar.appendChild(pill);
  }

  let saving = false;
  async function submitNote() {
    if (saving) return;
    const text = String(contentField.getValue() ?? '').trim();
    if (!text) {
      contentField.setError('请先输入随手记内容');
      focusInput(contentField);
      return;
    }
    saving = true;
    try {
      await ctx.db.put('notes', {
        date: ctx.date.todayKey(),
        content: text,
        tag: activeTag || '',
      });
      ctx.toast('已记下');
      ctx.navigate('/growth/notes', { replace: true });
    } finally {
      saving = false;
    }
  }

  contentField.input?.addEventListener?.('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      submitNote();
    }
  });

  const saveNoteBtn = ctx.ui.button({
    text: '记下来',
    variant: 'primary',
    onClick: submitNote,
  });

  container.appendChild(
    ctx.ui.card({
      children: [
        ctx.ui.el('div', { className: 'gw-inline-form has-label' }, contentField.el, saveNoteBtn),
        tagBar,
      ],
    })
  );

  let filterTag = 'all';
  const notesListHost = ctx.ui.el('div', { className: 'stack-md' });

  if (allNotes.length > 0) {
    container.appendChild(
      ctx.ui.segmented({
        value: 'all',
        options: [
          { value: 'all', label: '全部' },
          { value: '学到的', label: '学到的' },
          { value: '灵感', label: '灵感' },
          { value: '卡点', label: '卡点' },
        ],
        onChange: (val) => {
          filterTag = val;
          renderNoteList();
        },
      })
    );
  }

  container.appendChild(notesListHost);

  function renderNoteList() {
    notesListHost.replaceChildren();
    const filtered = allNotes.filter((n) => (filterTag === 'all' ? true : n.tag === filterTag));

    if (filtered.length === 0) {
      notesListHost.appendChild(
        ctx.ui.card({
          children: [
            uiEmptyState(ctx, {
              compact: true,
              title: allNotes.length === 0 ? '还没有随手记' : `还没有「${filterTag}」记录`,
              description: '平时随手记一句话，过两三周复盘时回头看。',
            }),
          ],
        })
      );
      return;
    }

    const listEl = ctx.ui.el('div', { className: 'gd-list' });
    for (const note of filtered) {
      listEl.appendChild(
        uiListItem(ctx, {
          title: note.content,
          subtitle: formatNoteTimestamp(note, today),
          badgeText: note.tag || undefined,
          badgeTone: noteTagTone(note.tag),
          chevron: true,
          onClick: () => openEditNoteSheet(note, ctx),
        })
      );
    }
    notesListHost.appendChild(
      uiSection(ctx, {
        title: '记录列表',
        children: [ctx.ui.card({ className: 'gd-list-card', children: [listEl] })],
      })
    );
  }

  renderNoteList();
}

function openEditNoteSheet(note, ctx) {
  ensureGrowthStyles();
  const editField = ctx.ui.field({
    label: '内容',
    type: 'textarea',
    rows: 3,
    value: note.content || '',
  });
  editField.input?.addEventListener?.('input', () => editField.setError(''));

  let chosenTag = note.tag || '';
  const tagSeg = ctx.ui.segmented({
    value: chosenTag,
    options: [
      { value: '', label: '无标签' },
      ...NOTE_TAGS.map((t) => ({ value: t, label: t })),
    ],
    onChange: (val) => {
      chosenTag = val;
    },
  });

  const body = ctx.ui.el(
    'div',
    { className: 'stack-md' },
    editField.el,
    ctx.ui.el('div', { className: 'gd-field' }, ctx.ui.el('span', { className: 'gd-field-label' }, '标签'), tagSeg)
  );

  const footer = ctx.ui.el(
    'div',
    { className: 'gd-sheet-actions' },
    ctx.ui.saveButton({
      text: '保存',
      onClick: async (e) => {
        const saveBtn = e?.currentTarget;
        const nextContent = String(editField.getValue() ?? '').trim();
        if (!nextContent) {
          editField.setError('内容不能为空');
          focusInput(editField);
          return;
        }
        await ctx.ui.saveMorph(saveBtn, () => ctx.db.put('notes', {
          ...note,
          content: nextContent,
          tag: chosenTag,
        }));
        sheet.close();
        ctx.toast('已保存');
        ctx.navigate('/growth/notes', { replace: true });
      },
    }),
    ctx.ui.button({
      text: '删除',
      variant: 'danger',
      block: true,
      onClick: async () => {
        const ok = await ctx.ui.confirmDialog({
          title: '删除这条随手记？',
          message: '删除后无法恢复。',
          confirmText: '删除',
          cancelText: '取消',
          danger: true,
        });
        if (!ok) return;
        await ctx.db.delete('notes', note.id);
        sheet.close();
        ctx.toast('已删除');
        ctx.navigate('/growth/notes', { replace: true });
      },
    })
  );

  const sheet = ctx.ui.openSheet({
    title: '编辑随手记',
    content: body,
    footer,
  });
}

/* ============================================================================
 * 4. 阶段复盘页面（/growth/reviews）
 * ========================================================================== */

async function renderReviewsPage(container, ctx) {
  ensureGrowthStyles();
  const today = ctx.date.todayKey();

  const [
    focusSessions,
    decisions,
    notes,
    savedReviews,
    sidePosts,
    planPacks,
    meals,
    bodyMetrics,
    sleepLogs,
    gym,
    applications,
    allSettings,
  ] = await Promise.all([
    ctx.db.getAll('focusSessions'),
    ctx.db.getAll('decisions'),
    ctx.db.getAll('notes'),
    ctx.db.query('reviews', { sort: 'periodEnd', desc: true }),
    ctx.db.getAll('sidePosts'),
    ctx.db.getAll('planPacks'),
    ctx.db.getAll('meals'),
    ctx.db.getAll('bodyMetrics'),
    ctx.db.getAll('sleepLogs'),
    readGymState().state,
    ctx.db.getAll('applications'),
    ctx.settings.getAll(),
  ]);

  const dueCount = getDueDecisions(decisions, today).length;
  container.appendChild(renderSubnav(ctx, '/growth/reviews', dueCount));
  container.appendChild(
    ctx.ui.card({
      className: 'gd-list-card',
      children: [
        ctx.ui.el(
          'div',
          { className: 'gd-list' },
          uiListItem(ctx, {
            title: '本周回顾',
            subtitle: '上海自然周快览，支持切换上一周与一键复制',
            chevron: true,
            onClick: () => ctx.navigate(WEEKLY_PATH),
          })
        ),
      ],
    })
  );

  const defaultDays = normalizeReviewDays(allSettings['growth.reviewDays']);
  let currentMode = defaultDays === 7 ? '7' : defaultDays === 21 ? '21' : 'custom';
  let customStart = ctx.date.addDays(today, -(defaultDays - 1));
  let customEnd = today;

  const customRangeBox = ctx.ui.el(
    'div',
    { className: currentMode === 'custom' ? 'stack-sm' : 'stack-sm hidden' }
  );

  const startField = ctx.ui.field({ label: '开始日期', type: 'date', value: customStart });
  const endField = ctx.ui.field({ label: '结束日期', type: 'date', value: customEnd });
  startField.input?.addEventListener?.('input', () => startField.setError(''));
  endField.input?.addEventListener?.('input', () => endField.setError(''));

  const applyCustomBtn = ctx.ui.button({
    text: '刷新汇总',
    variant: 'tinted',
    block: true,
    onClick: () => {
      customStart = startField.getValue();
      customEnd = endField.getValue();
      renderSummaryContent();
    },
  });

  customRangeBox.append(startField.el, endField.el, applyCustomBtn);

  const modeSeg = ctx.ui.segmented({
    value: currentMode,
    options: [
      { value: '7', label: '最近 7 天' },
      { value: '21', label: '最近 21 天' },
      { value: 'custom', label: '自定义' },
    ],
    onChange: (nextMode) => {
      currentMode = nextMode;
      customRangeBox.classList.toggle('hidden', currentMode !== 'custom');
      startField.setError('');
      endField.setError('');
      renderSummaryContent();
    },
  });

  container.appendChild(
    uiSection(ctx, {
      title: '复盘周期',
      children: [ctx.ui.card({ children: [modeSeg, customRangeBox] })],
    })
  );

  const summaryHost = ctx.ui.el('div', { className: 'stack-md' });
  container.appendChild(summaryHost);

  function renderSummaryContent() {
    summaryHost.replaceChildren();
    startField.setError('');
    endField.setError('');

    const periodRes = resolveReviewPeriod({
      mode: currentMode,
      customStart,
      customEnd,
      defaultDays,
      today,
    });

    if (!periodRes.ok) {
      if (periodRes.errorField === 'end') {
        endField.setError(periodRes.error);
        focusInput(endField);
      } else {
        startField.setError(periodRes.error);
        focusInput(startField);
      }
      return;
    }

    const summary = buildFullReviewSummary({
      periodStart: periodRes.periodStart,
      periodEnd: periodRes.periodEnd,
      periodLabel: periodRes.label,
      today,
      focusSessions,
      decisions,
      notes,
      planPacks,
      meals,
      bodyMetrics,
      sleepLogs,
      gymState: gym,
      gymSessions:gym ? completedWorkouts(gym) : null,
      gymWeights:gym?.bodyweight,
      sidePosts,
      applications,
      settings: allSettings,
    });

    const materialText = buildReviewMaterialText(summary, summary.planSection);
    const { focus, decisions: decSum, notes: noteSum, crossModule, planAdherence, takeaways } = summary;
    const periodRangeText = `${formatDateRangeCN(summary.periodStart, summary.periodEnd, today)}（${summary.days} 天）`;

    // 分组 1：专注与启动表现
    let focusBody;
    if (!focus.hasData) {
      focusBody = [ctx.ui.el('p', { className: 'text-sm text-muted' }, '本期还没有专注记录')];
    } else {
      const shortRateStr = focus.shortStep.rate !== null ? `${focus.shortStep.rate}%` : '暂无记录';
      const longRateStr = focus.longStep.rate !== null ? `${focus.longStep.rate}%` : '暂无记录';
      const distSub =
        focus.topDistractions.length > 0
          ? `共 ${focus.totalDistractions} 次 · ${focus.topDistractions.map((d) => `${d.word}×${d.count}`).join('、')}`
          : '期内无分心记录';

      focusBody = [
        takeaways.focus ? uiNotice(ctx, { tone: 'info', text: takeaways.focus }) : null,
        ctx.ui.el(
          'div',
          { className: 'gw-stat-grid' },
          statCell(ctx, '累计专注时长', `${focus.totalMinutes} 分钟`, `共 ${focus.totalSessions} 次 · 完成 ${focus.completedSessions} 次`),
          statCell(
            ctx,
            '启动后完成率',
            focus.feedbackCount ? `${focus.completionRate}%` : '未知',
            focus.pendingCount > 0
              ? `已反馈 ${focus.feedbackCount} 次 · 待反馈 ${focus.pendingCount} 次`
              : `共 ${focus.feedbackCount} 次记录`
          ),
          statCell(ctx, '第一步 ≤ 20 字完成率', shortRateStr, `${focus.shortStep.completed} / ${focus.shortStep.total} 次`),
          statCell(ctx, '第一步 > 20 字完成率', longRateStr, `${focus.longStep.completed} / ${focus.longStep.total} 次`)
        ),
        ctx.ui.el(
          'div',
          { className: 'gd-list' },
          uiListItem(ctx, {
            title: '按分类时长',
            subtitle: focus.categoryBreakdownText || '暂无分类记录',
          }),
          uiListItem(ctx, {
            title: '分心记录',
            subtitle: distSub,
          })
        ),
      ];
    }

    summaryHost.appendChild(
      uiSection(ctx, {
        title: `启动与专注 · ${periodRangeText}`,
        children: [ctx.ui.card({ children: focusBody })],
      })
    );

    // 分组 2：决策日志与随手记
    const decHas = !decSum.tableEmpty && decSum.hasData;
    const decSubText = decHas
      ? [
          `新建 ${decSum.createdCount} 条 · 已回填 ${decSum.reviewedCount} 条`,
          decSum.dueUnreviewedCount > 0 ? `待回填 ${decSum.dueUnreviewedCount} 条` : '',
          decSum.reviewedCount > 0
            ? `成立率 ${decSum.validityRate}%（成立 ${decSum.validityCounts['成立']} / 部分 ${decSum.validityCounts['部分成立']} / 不成立 ${decSum.validityCounts['不成立']}）`
            : '',
        ]
          .filter(Boolean)
          .join(' · ')
      : '本期没有记录';
    const decBadge = !decHas
      ? undefined
      : decSum.dueUnreviewedCount > 0
        ? '待回填'
        : decSum.reviewedCount > 0
          ? '已回填'
          : undefined;
    const decTone = decSum.dueUnreviewedCount > 0 ? 'warning' : 'success';

    const noteSubText = noteSum.hasData
      ? `共 ${noteSum.total} 条 · 学到的 ${noteSum.byTag['学到的']} · 灵感 ${noteSum.byTag['灵感']} · 卡点 ${noteSum.byTag['卡点']}${noteSum.byTag['未分类'] > 0 ? ` · 未分类 ${noteSum.byTag['未分类']}` : ''}`
      : '本期没有记录';

    summaryHost.appendChild(
      uiSection(ctx, {
        title: '决策与随手记',
        children: [
          ctx.ui.card({
            children: [
              takeaways.decisions ? uiNotice(ctx, { tone: 'info', text: takeaways.decisions }) : null,
              ctx.ui.el(
                'div',
                { className: 'gd-list' },
                uiListItem(ctx, {
                  title: '决策回填与理由成立率',
                  subtitle: decSubText,
                  badgeText: decBadge,
                  badgeTone: decTone,
                }),
                uiListItem(ctx, {
                  title: '随手记汇总',
                  subtitle: noteSubText,
                })
              ),
            ],
          }),
        ],
      })
    );

    // 分组 3：跨模块只读联动汇总
    const dietSub = crossModule.diet.hasData
      ? crossModule.diet.targetUnset
        ? `记餐 ${crossModule.diet.recordedDays} 天 · 日均 ${crossModule.diet.avgProtein} g`
        : `达标 ${crossModule.diet.hitDays} / ${crossModule.diet.recordedDays} 天 · 日均 ${crossModule.diet.avgProtein} g（目标 ${crossModule.diet.proteinMin}–${crossModule.diet.proteinMax} g）`
      : '本期没有记录';
    const dietBadge = crossModule.diet.hasData && crossModule.diet.targetUnset ? '未设目标' : undefined;

    const weightSub = crossModule.weight.hasData
      ? crossModule.weight.count === 1
        ? `${crossModule.weight.endWeight} kg（期内称重 1 次）`
        : `${crossModule.weight.startWeight} → ${crossModule.weight.endWeight} kg（${crossModule.weight.delta > 0 ? '+' : ''}${crossModule.weight.delta} kg，共 ${crossModule.weight.count} 次）`
      : '本期没有记录';

    const trainSub = crossModule.training.hasData
      ? `在 openGym 完成 ${crossModule.training.displayText}`
      : crossModule.training.displayText;

    const careerSub = crossModule.career.hasData
      ? `投递 ${crossModule.career.appliedCount} 家 · 进面 ${crossModule.career.interviewCount} 家${crossModule.career.draftCount > 0 ? ` · 待投 ${crossModule.career.draftCount} 家` : ''}`
      : '本期没有记录';

    summaryHost.appendChild(
      uiSection(ctx, {
        title: '跨模块汇总（只读）',
        children: [
          ctx.ui.card({
            children: [
              takeaways.crossModule ? uiNotice(ctx, { tone: 'info', text: takeaways.crossModule }) : null,
              ctx.ui.el(
                'div',
                { className: 'gd-list' },
                uiListItem(ctx, {
                  title: '蛋白质摄入',
                  subtitle: dietSub,
                  badgeText: dietBadge,
                  badgeTone: 'default',
                }),
                uiListItem(ctx, {
                  title: '体重变化',
                  subtitle: weightSub,
                }),
                uiListItem(ctx, {
                  title: '训练记录',
                  subtitle: trainSub,
                }),
                uiListItem(ctx, {
                  title: '求职进展',
                  subtitle: careerSub,
                })
              ),
            ],
          }),
        ],
      })
    );

    // 分组 3b：计划与达成
    summaryHost.appendChild(
      uiSection(ctx, {
        title: '计划与达成',
        children: [
          ctx.ui.card({
            className: 'gd-list-card',
            children: [
              ctx.ui.el(
                'div',
                { className: 'gd-list' },
                uiListItem(ctx, {
                  title: '计划包目标',
                  subtitle: planAdherence.targetsText,
                }),
                uiListItem(ctx, {
                  title: '睡眠达成',
                  subtitle: planAdherence.sleepText,
                }),
                uiListItem(ctx, {
                  title: '步数达成',
                  subtitle: planAdherence.stepsText,
                }),
                uiListItem(ctx, {
                  title: '训练达成',
                  subtitle: planAdherence.trainingText,
                })
              ),
            ],
          }),
        ],
      })
    );

    // 分组 4：复制复盘材料 + 保存 AI 回复
    const previewEl = ctx.ui.el('div', { className: 'gw-material-preview' }, materialText);

    summaryHost.appendChild(
      uiSection(ctx, {
        title: 'AI 复盘材料',
        children: [
          ctx.ui.card({
            children: [
              previewEl,
              uiCopyButton(ctx, {
                text: '复制复盘材料',
                variant: 'primary',
                block: true,
                getText: () => materialText,
              }),
              ...['reply','decision'].map(kind => ctx.ui.button({
                text:kind === 'reply' ? '保存 AI 的回复' : '我的决定', variant:'tinted',block:true,
                onClick:()=>reviewEditor(ctx, {
                  periodStart:summary.periodStart, periodEnd:summary.periodEnd, days:summary.days,
                  materialText, planSection:summary.planSection, focusCount:focus.totalSessions, focusMinutes:focus.totalMinutes,
                  myDecision:mergeReviews(savedReviews).find(r=>r.periodStart===summary.periodStart && r.periodEnd===summary.periodEnd)?.myDecision || ''
                },kind),
              })),
            ],
          }),
        ],
      })
    );
  }

  renderSummaryContent();

  // 分组 5：历史复盘列表
  const sortedReviews = mergeReviews(savedReviews)
    .slice()
    .sort(
      (a, b) =>
        String(b.periodEnd || '').localeCompare(String(a.periodEnd || '')) ||
        String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
    );

  if (sortedReviews.length === 0) {
    container.appendChild(
      uiSection(ctx, {
        title: '历史复盘',
        children: [
          ctx.ui.card({
            children: [
              uiEmptyState(ctx, {
                compact: true,
                title: '还没有复盘记录',
                description: '复制上方材料与 AI 对话后，粘贴总结即可归档。',
              }),
            ],
          }),
        ],
      })
    );
  } else {
    const revListEl = ctx.ui.el('div', { className: 'gd-list' });
    for (const rev of sortedReviews) {
      revListEl.appendChild(
        uiListItem(ctx, {
          title: formatDateRangeCN(rev.periodStart, rev.periodEnd, today),
          subtitle: reviewStatus(rev),
          chevron: true,
          onClick: () =>
            openReviewDetailSheet(
              rev,
              today,
              ctx,
              summarizePlanAdherence({
                planPacks,
                sleepLogs,
                bodyMetrics,
                gymState: gym,
                startKey: rev.periodStart,
                endKey: rev.periodEnd,
                today,
              })
            ),
        })
      );
    }
    container.appendChild(
      uiSection(ctx, {
        title: '历史复盘',
        children: [ctx.ui.card({ className: 'gd-list-card', children: [revListEl] })],
      })
    );
  }
}

function statCell(ctx, label, value, sub) {
  return ctx.ui.el(
    'div',
    { className: 'gw-stat-cell' },
    ctx.ui.el('span', { className: 'gw-stat-lbl' }, label),
    ctx.ui.el('span', { className: 'gw-stat-val' }, value),
    sub ? ctx.ui.el('span', { className: 'gw-stat-sub' }, sub) : null
  );
}

function openReviewDetailSheet(rev, today, ctx, fallbackPlan = null) {
  ensureGrowthStyles();
  const edit = (kind,reply) => {sheet.close(); reviewEditor(ctx,rev,kind,reply);};
  const rangeLabel = formatDateRangeCN(rev.periodStart, rev.periodEnd, today);
  const savedTimeStr = formatNoteTimestamp(rev, today);
  const planText =
    (typeof rev.planSection === 'string' && rev.planSection.trim()) ||
    extractPlanSectionFromMaterial(rev.materialText) ||
    fallbackPlan?.sectionText ||
    '';

  const body = ctx.ui.el(
    'div',
    { className: 'stack-md' },
    ctx.ui.el(
      'div',
      { className: 'text-sm text-secondary font-semibold' },
      `${rangeLabel}${savedTimeStr ? ` · 保存于 ${savedTimeStr}` : ''}`
    ),
    ctx.ui.el('p',{className:'text-sm text-secondary'},reviewStatus(rev)),
    ctx.ui.card({title:'我的决定',children:[
      ctx.ui.el('p',{className:'gd-prewrap'},rev.myDecision || '还没有写决定'),
      ctx.ui.button({text:'编辑决定',variant:'ghost',onClick:()=>edit('decision')})
    ]}),
    ...rev.aiReplies.map(reply=>ctx.ui.card({title:reply.source,subtitle:reply.savedAt ? new Date(reply.savedAt).toLocaleString('zh-CN') : '保存时间未知',children:[
      ctx.ui.el('div',{className:'gw-material-preview is-reply'},reply.text),
      ctx.ui.el('div',{className:'row-wrap'},
        ctx.ui.button({text:'编辑',variant:'ghost',onClick:()=>edit('reply',reply)}),
        ctx.ui.button({text:'删除意见',variant:'ghost',onClick:async()=>{
          if (!await deleteReviewReply(ctx,rev,reply)) return;
          sheet.close(); ctx.navigate('/growth/reviews',{replace:true});
        }}))
    ]})),
    planText
      ? ctx.ui.card({
          title: '计划与达成',
          children: [ctx.ui.el('div', { className: 'gw-material-preview is-plan' }, planText)],
        })
      : null,
    ctx.ui.button({text:'添加意见',variant:'tinted',onClick:()=>edit('reply')}),
    rev.materialText
      ? ctx.ui.el(
          'div',
          { className: 'stack-xs' },
          ctx.ui.el('span', { className: 'section-label' }, '当期汇总快照'),
          ctx.ui.el('div', { className: 'gw-material-preview' }, rev.materialText)
        )
      : null
  );

  const footer = ctx.ui.el(
    'div',
    { className: 'gd-sheet-actions' },
    uiCopyButton(ctx, {
      text: '复制当期材料',
      variant: 'primary',
      block: true,
      getText: () => rev.materialText || rev.aiReply || '',
    }),
    ctx.ui.button({
      text: '删除记录',
      variant: 'danger',
      block: true,
      onClick: async () => {
        if (!(await deleteReviewRecord(ctx, rev, rangeLabel))) return;
        sheet.close();
        ctx.navigate('/growth/reviews', { replace: true });
      },
    })
  );

  const sheet = ctx.ui.openSheet({
    title: '复盘详情',
    content: body,
    footer,
  });
}

/* ============================================================================
 * 模块导出定义
 * ========================================================================== */

export default {
  id: 'growth',
  title: '成长',
  icon: GROWTH_ICON,
  tab: true,
  stores: ['focusSessions', 'decisions', 'reviews', 'notes','sidePosts'],

  // 四页顶栏都写「成长」：在哪一页由下面的子导航选中项说明，不在顶栏重复
  routes: [
    {
      path: '/growth',
      title: '成长',
      render: renderStarterPage,
    },
    {
      path:SIDE_PATH,title:'成长',hideBack:true,render:async(host,ctx)=>{
        const due=getDueDecisions(await ctx.db.getAll('decisions'),ctx.date.todayKey());
        host.append(renderSubnav(ctx,SIDE_PATH,due.length));await renderSide(host,ctx);
      },
    },
    {
      path:WEEKLY_PATH,title:'每周回顾',backTo:'/growth',render:renderWeekly,
    },
    {
      path:'/growth/note/new',title:'随手记',backTo:'/growth/notes',
      render:actionPage('随手记',ctx => ctx.ui.openSheet({title:'随手记',content:renderInlineQuickNote(ctx)})),
    },
    {
      path: '/growth/decisions',
      title: '成长',
      backTo: null,
      hideBack: true,
      render: renderDecisionsPage,
    },
    {
      path: '/growth/notes',
      title: '成长',
      backTo: null,
      hideBack: true,
      render: renderNotesPage,
    },
    {
      path: '/growth/reviews',
      title: '成长',
      backTo: null,
      hideBack: true,
      render: renderReviewsPage,
    },
  ],

  // 今日清单（v3）：「专注」只占一行（与 /growth 结论块共用 buildFocusGlance），到期决策一行；随手记内联输入一张卡
  todayCards: async (ctx) => {
    const today = ctx.date.todayKey();
    const [focusSessions, decisions] = await Promise.all([
      ctx.db.getAll('focusSessions'),
      ctx.db.getAll('decisions'),
    ]);

    const nudges = computeTodayNudges({ focusSessions, decisions, today });
    const focusInfo = buildFocusGlance({ focusSessions, today, nowMs: Date.now() });
    const cards = [
      {
        id: focusInfo.cardId,
        group: focusInfo.group,
        priority: focusInfo.priority,
        title: focusInfo.cardTitle,
        glance: focusInfo.glance,
      },
    ];

    // 2. 到期未回填决策
    if (nudges.showDueDecisionCard) {
      const firstDue = nudges.dueDecisions[0];
      const n = nudges.dueDecisions.length;
      cards.push({
        id: 'growth-due-decisions',
        group: 'now',
        priority: 45,
        title: `${n} 条决策待回填`,
        glance: {
          label: '决策',
          value: n > 1 ? `${n} 条到期待回填` : `${firstDue.code} 到期待回填`,
          detail: firstDue.topic || firstDue.optionsText,
          state: 'alert',
          path: '/growth/decisions',
        },
      });
    }

    // 3. 随手记（G-3 今日页内联输入）
    cards.push({
      id: 'growth-quick-note',
      group: 'today',
      priority: 41,
      title: '随手记',
      render: (el) => {
        el.appendChild(renderInlineQuickNote(ctx));
      },
    });

    return cards;
  },

  settingsSections: [
    {
      id: 'growth-settings',
      title: '自我成长设置',
      description: '设置默认专注时长与复盘周期',
      fields: [
        {
          key: 'growth.defaultFocusMinutes',
          label: '默认专注时长',
          type: 'select',
          defaultValue: '25',
          options: [
            { value: '15', label: '15 分钟' },
            { value: '25', label: '25 分钟' },
            { value: '50', label: '50 分钟' },
          ],
        },
        {
          key: 'growth.reviewDays',
          label: '默认复盘周期',
          type: 'number',
          unit: '天',
          min: 1,
          max: 180,
          step: 1,
          defaultValue: 21,
          placeholder: '默认 21',
        },
      ],
    },
  ],
};
