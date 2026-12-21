import { measurementEntry, measurementRoute } from './measurements.js';
import { actionPage } from '../../core/quick-actions.js';
// 补剂、睡眠、体成分在成长台维护；训练与体重只在同源 /gym/ 的 openGym 记录，这里只读展示。
import { GYM_URL, readGymState, shanghaiDateKey, summarizeGym, trainingEntry } from '../../core/gym.js';
import { appendPlanAdherence } from './plan-adherence.js';
import {
  BODY_METRIC_SPECS,
  SUPPLEMENT_TIMINGS,
  SUPPLEMENT_FREQ_TYPES,
  WEEKDAY_ITEMS,
  parseOptionalNumber,
  formatDisplayDate,
  formatMetricWithUnit,
  validateBodyMetricInput,
  filterBodyCompositionRecords,
  summarizeLatestBodyComposition,
  saveSleepRecord,
  buildWeightTrendSeries,
  formatDayAxisLabel,
  calcSevenDayComparison,
  buildWeightConclusion,
  buildMetricMiniSeries,
  validateSupplementInput,
  formatSupplementRule,
  getTodaySupplements,
  formatDurationCN,
  getSuggestedSleepTimes,
  findSleepLogByDate,
  validateSleepInput,
  calcRecentSleepStats,
} from './logic.js';
import { openHealthImportSheet, createHealthHeaderButton, createHealthRoutes } from './health-ui.js';
import { healthImportRoute } from './health-quick.js';
import { HEALTH_QUICK_PATH, sleepStepsHintCard } from './health-quick-logic.js';
import { checkDraw } from '../../ui/motion.js';

// 身体标签：心形加心率线（哑铃留给「训练」标签，两者不混用）
const BODY_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20.2l-7.3-7.1a4.7 4.7 0 0 1 6.6-6.7l.7.7.7-.7a4.7 4.7 0 0 1 6.6 6.7z"/><path d="M7.4 12.4h2.4l1.4-2.3 2 4.1 1.3-1.8h2.2"/></svg>`;

const CHECK_BOX_HTML = '<span class="gd-check-chip-fill" data-fx-fill></span><svg viewBox="0 0 24 24" aria-hidden="true"><path data-fx-tick pathLength="1" d="M5.5 12.5l4.2 4.2L18.5 8"/></svg>';

const CHEVRON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>`;

// 旧版的称重日（body.weighSchedule）与目标体重（body.targetWeight）设置不再使用：体重与目标都以 openGym 为准。
// 旧值仍留在设置表里，备份照常导出导入。
const SETTING_KEYS = Object.freeze({
  enableSleep: 'body.enableSleep',
  chartRangeDays: 'body.chartRangeDays',
});

/**
 * 注入模块作用域样式（全部引用 DESIGN.md 语义令牌，零内联样式，原生适配浅/深色与 prefers-reduced-motion）
 */
function ensureBodyStyles() {
  if (typeof document === 'undefined') return;
  if (document.getElementById('gd-body-module-styles')) return;

  const style = document.createElement('style');
  style.id = 'gd-body-module-styles';
  style.textContent = `
    .body-stat-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
    }
    .body-form-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
    }
    .body-stat-box {
      background-color: var(--bg-subtle);
      border-radius: var(--radius-md);
      padding: 10px 12px;
      display: flex;
      flex-direction: column;
      gap: 3px;
      min-width: 0;
    }
    .body-stat-label {
      font-size: var(--fs-footnote);
      line-height: var(--lh-snug);
      color: var(--text-muted);
    }
    .body-stat-val {
      font-family: var(--font-serif-head);
      font-size: var(--fs-title);
      font-weight: var(--fw-semibold);
      color: var(--text-main);
      line-height: var(--lh-tight);
      font-variant-numeric: lining-nums tabular-nums;
    }
    .body-stat-sub {
      font-size: var(--fs-footnote);
      line-height: var(--lh-snug);
      color: var(--text-secondary);
    }
    .body-weight-spark .gd-chart-svg {
      max-height: 48px;
    }
    .body-chart-legend {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-md);
      font-size: var(--fs-caption);
      color: var(--text-muted);
      padding-top: 2px;
    }
    .body-legend-item {
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }
    .body-legend-line {
      width: 16px;
      height: 0;
      border-top: 2.5px solid var(--color-primary);
      display: inline-block;
    }
    .body-legend-line.is-ma {
      border-top: 2px dashed var(--color-warning);
    }
    .body-legend-line.is-target {
      border-top: 2px dashed var(--color-success);
    }
    .body-supp-head-extra {
      display: inline-flex;
      align-items: center;
      gap: var(--space-md);
      flex-shrink: 0;
    }
    .body-supp-count {
      font-family: var(--font-serif-head);
      font-size: var(--fs-footnote);
      font-weight: var(--fw-semibold);
      color: var(--text-muted);
      font-variant-numeric: lining-nums tabular-nums;
    }
    .body-supp-row {
      width: 100%;
      min-height: var(--row-min);
      padding: 10px var(--space-lg);
      margin-left: calc(-1 * var(--space-lg));
      margin-right: calc(-1 * var(--space-lg));
      width: calc(100% + var(--space-lg) * 2);
      border: none;
      border-bottom: 1px solid var(--border-subtle);
      background-color: transparent;
      color: var(--text-main);
      display: flex;
      align-items: center;
      gap: var(--space-md);
      text-align: left;
      cursor: pointer;
      touch-action: manipulation;
      transition: background-color var(--dur-fast) var(--ease-standard);
    }
    .body-supp-row:last-child {
      border-bottom: none;
    }
    .body-supp-info {
      flex: 1;
      min-width: 0;
    }
    .body-supp-title {
      font-size: var(--fs-callout);
      font-weight: var(--fw-medium);
      line-height: var(--lh-snug);
      color: var(--text-main);
    }
    .body-supp-row.is-taken .body-supp-title {
      color: var(--text-secondary);
    }
    .body-supp-sub {
      font-size: var(--fs-footnote);
      line-height: 1.45;
      color: var(--text-muted);
      margin-top: 2px;
      font-variant-numeric: tabular-nums;
    }
    .body-supp-manage-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-md);
      min-height: var(--row-min);
      padding: 8px 0;
      border-bottom: 1px solid var(--border-subtle);
      min-width: 0;
    }
    .body-supp-manage-row:last-child {
      border-bottom: none;
    }
    .body-supp-edit-btn {
      flex: 1;
      min-width: 0;
      min-height: var(--touch-min);
      padding: 6px 8px;
      margin-left: -8px;
      border: none;
      border-radius: var(--radius-sm);
      background: transparent;
      color: var(--text-main);
      text-align: left;
      cursor: pointer;
      touch-action: manipulation;
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: 2px;
      transition: background-color var(--dur-fast) var(--ease-standard);
    }
    .body-supp-edit-head {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: var(--space-xs);
    }
    .body-weekday-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(44px, 1fr));
      gap: 6px;
    }
    .body-weekday-pill {
      min-height: var(--touch-min);
      padding: 0;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-subtle);
      background-color: var(--bg-subtle);
      color: var(--text-secondary);
      font-size: var(--fs-subhead);
      font-weight: var(--fw-semibold);
      cursor: pointer;
      touch-action: manipulation;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition:
        background-color var(--dur-fast) var(--ease-standard),
        border-color var(--dur-fast) var(--ease-standard),
        color var(--dur-fast) var(--ease-standard);
    }
    .body-weekday-pill.is-selected {
      background-color: var(--color-primary-fill);
      border-color: var(--color-primary-fill);
      color: var(--text-on-primary);
    }
    .body-mini-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
    }
    .body-mini-card {
      background-color: var(--bg-subtle);
      box-shadow: inset 0 0 0 1px var(--border-card);
      border-radius: var(--radius-md);
      padding: 10px 12px;
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 0;
    }
    .body-mini-card.is-wide {
      grid-column: span 2;
    }
    .body-mini-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 4px;
    }
    .body-mini-label {
      font-size: var(--fs-caption);
      color: var(--text-secondary);
      font-weight: var(--fw-semibold);
    }
    .body-mini-val {
      font-family: var(--font-serif-head);
      font-size: var(--fs-body);
      font-weight: var(--fw-semibold);
      color: var(--text-main);
      font-variant-numeric: lining-nums tabular-nums;
    }
    .body-mini-chart .gd-chart-svg {
      max-height: 60px;
    }
    .body-link-nowrap {
      white-space: nowrap;
      flex-shrink: 0;
    }
  `;
  document.head.appendChild(style);
}

/** 兼容真实 DOM 与单元测试轻量伪节点的容器重绘辅助 */
function replaceNodes(parent, ...items) {
  const valid = items.flat().filter((x) => x !== null && x !== undefined && x !== false);
  if (typeof parent.replaceChildren === 'function') {
    parent.replaceChildren(...valid);
    return;
  }
  if (Array.isArray(parent.children)) {
    parent.textContent = '';
    parent.children.length = 0;
    for (const it of valid) {
      if (typeof it === 'string' || typeof it === 'number') {
        parent.textContent += String(it);
        parent.children.push(String(it));
      } else {
        parent.appendChild(it);
      }
    }
  }
}

/** 卡片右上角轻量管理/跳转链接（复用公共 .gd-card-link 样式，触控区 ≥ 44×44） */
function makeCardHeaderLink(ctx, label, path) {
  const btn = ctx.ui.el(
    'button',
    {
      type: 'button',
      className: 'gd-card-link',
      'data-press': '0.94',
      onClick: () => ctx.navigate(path),
    },
    label
  );
  if (typeof btn.insertAdjacentHTML === 'function') {
    btn.insertAdjacentHTML('beforeend', CHEVRON_SVG);
  }
  return btn;
}

/**
 * 读取模块运行所需的全套设置与当日上下文
 */
async function loadBodySettings(ctx) {
  const [enableSleep, chartRangeDays] = await Promise.all([
    ctx.settings.get(SETTING_KEYS.enableSleep, true),
    ctx.settings.get(SETTING_KEYS.chartRangeDays, 30),
  ]);
  return {
    enableSleep: enableSleep !== false,
    chartRangeDays: Number(chartRangeDays) === 90 ? 90 : 30,
  };
}

/** 今日卡片可由今日页统一传入 ctx.gym（同一次渲染只读一次 openGym 状态）；单独渲染时自己读 */
function resolveGym(ctx) {
  return ctx && 'gym' in ctx && ctx.gym ? ctx.gym : summarizeGym(readGymState(), shanghaiDateKey());
}

/** 日期变化后须重新计算清单，不能把昨日按钮直接套用到今天。 */
function checkTodayAction(ctx, shownDay) {
  if (shownDay === ctx.date.todayKey()) return true;
  ctx.toast('日期已变化，已刷新，请重新选择');
  ctx.navigate(ctx.path, { replace: true });
  return false;
}

/**
 * 打开体成分记录新增/编辑面板（全部字段选填，底部操作栏固定，错误展示在对应字段下方）
 */
function openBodyMetricSheet(ctx, existingRecord, onSaved) {
  const isEdit = Boolean(existingRecord && existingRecord.id);
  const today = ctx.date.todayKey();
  const targetDate = existingRecord?.date || today;

  const dateField = ctx.ui.field({
    label: '测量日期',
    type: 'date',
    value: targetDate,
  });

  // 体重只在 openGym 记：这里不再提供体重输入；编辑旧记录时原有体重原样保留。
  const metricFields = {};
  for (const spec of BODY_METRIC_SPECS) {
    if (spec.key === 'weight') continue;
    const curVal = existingRecord?.[spec.key];
    metricFields[spec.key] = ctx.ui.field({
      label: spec.label,
      type: 'number',
      step: spec.step,
      min: spec.min,
      max: spec.max,
      unit: spec.unit,
      placeholder: spec.placeholder,
      value: typeof curVal === 'number' && Number.isFinite(curVal) ? String(curVal) : '',
    });
  }

  const noteField = ctx.ui.field({
    label: '备注（选填）',
    type: 'text',
    placeholder: '如：健身房 InBody 空腹测量',
    value: existingRecord?.note || '',
  });

  const allFieldMap = { date: dateField, ...metricFields, note: noteField };
  let sheetRef = null;

  const clearErrors = () => {
    for (const f of Object.values(allFieldMap)) {
      f.setError?.('');
    }
  };

  const saveHandler = async (e) => {
    const saveBtn = e?.currentTarget;
    clearErrors();
    const rawInput = {
      date: dateField.getValue(),
      note: noteField.getValue(),
    };
    for (const spec of BODY_METRIC_SPECS) {
      const f = metricFields[spec.key];
      if (!f) continue;
      rawInput[spec.key] = f.input?.value !== undefined ? f.input.value : f.getValue();
    }

    const res = validateBodyMetricInput(rawInput, { requireWeight: false });
    if (res.ok) res.cleaned.weight = existingRecord?.weight ?? null;
    if (!res.ok) {
      let focused = false;
      for (const [k, msg] of Object.entries(res.fieldErrors || {})) {
        const targetField = allFieldMap[k];
        if (targetField) {
          targetField.setError?.(msg);
          if (!focused) {
            targetField.input?.focus?.();
            focused = true;
          }
        }
      }
      return;
    }

    const recordToSave = isEdit
      ? { ...existingRecord, ...res.cleaned, id: existingRecord.id }
      : res.cleaned;

    await ctx.ui.saveMorph(saveBtn, () => ctx.db.put('bodyMetrics', recordToSave));
    sheetRef?.close();
    ctx.toast('已保存');
    await onSaved?.();
  };

  const footerActions = isEdit
    ? ctx.ui.el(
        'div',
        { className: 'gd-sheet-actions' },
        ctx.ui.saveButton({
          text: '保存修改',
          onClick: saveHandler,
        }),
        ctx.ui.button({
          text: '删除',
          variant: 'danger',
          block: true,
          onClick: async () => {
            const ok = await ctx.ui.confirmDialog({
              title: `删除「${formatDisplayDate(existingRecord.date, today)}」的记录？`,
              message: '删除后无法恢复。',
              confirmText: '删除',
              cancelText: '取消',
              danger: true,
            });
            if (!ok) return;
            await ctx.db.delete('bodyMetrics', existingRecord.id);
            sheetRef?.close();
            ctx.toast('已删除');
            await onSaved?.();
          },
        })
      )
    : ctx.ui.saveButton({
        text: '保存记录',
        onClick: saveHandler,
      });

  const content = ctx.ui.el(
    'div',
    { className: 'stack-md' },
    ctx.ui.el(
      'p',
      { className: 'text-sm text-muted' },
      '全部字段选填，只填本次测量的几项即可。体重在 openGym 记录。'
    ),
    dateField.el,
    ctx.ui.el(
      'div',
      { className: 'body-form-grid' },
      metricFields.bodyFat.el,
      metricFields.skeletalMuscle.el,
      metricFields.visceralFat.el,
      metricFields.waist.el
    ),
    noteField.el
  );

  sheetRef = ctx.ui.openSheet({
    title: isEdit ? '编辑体成分' : '记体成分',
    content,
    footer: footerActions,
  });
}

/**
 * 切换补剂今日打勾状态（再点取消）
 */
async function toggleSupplementTaken(ctx, suppItem, dateKey) {
  const existingLogs = await ctx.db.getByIndex('supplementLogs', 'date', dateKey);
  const matched = existingLogs.filter((l) => l.supplementId === suppItem.id && l.taken !== false);

  if (matched.length > 0) {
    for (const row of matched) {
      await ctx.db.delete('supplementLogs', row.id);
    }
    return false;
  }

  await ctx.db.put('supplementLogs', {
    id: `sl_${dateKey}_${suppItem.id}`,
    date: dateKey,
    supplementId: suppItem.id,
    name: suppItem.name,
    taken: true,
    takenAt: ctx.date.nowISO(),
  });
  return true;
}

/**
 * 构建补剂打勾行（v3）：左侧 24px statusMark，名称 15/500，说明 13 muted「剂量 · 时段」；已吃不划线不加绿框
 */
function createSupplementCheckRow(ctx, item, dateKey, onToggled) {
  const rowBtn = ctx.ui.el('button', {
    type: 'button',
    className: item.taken ? 'body-supp-row is-taken' : 'body-supp-row',
    'data-press': '0.985',
    'aria-pressed': item.taken ? 'true' : 'false',
  });

  const mark = ctx.ui.statusMark
    ? ctx.ui.statusMark({ state: item.taken ? 'done' : 'todo' })
    : { el: ctx.ui.el('span', { className: 'gd-mark', 'aria-hidden': 'true' }), set() {} };

  const srState = ctx.ui.el('span', { className: 'sr-only' }, item.taken ? '（已吃）' : '（未吃）');
  const freqExtra = item.freqText && item.freqText !== '每天' ? item.freqText : '';
  const subParts = [item.dose, item.timingLabel, freqExtra].filter(Boolean).join(' · ');

  const infoBox = ctx.ui.el(
    'div',
    { className: 'body-supp-info' },
    ctx.ui.el('div', { className: 'body-supp-title' }, item.name, srState),
    ctx.ui.el('div', { className: 'body-supp-sub' }, subParts)
  );

  rowBtn.append(mark.el, infoBox);

  let busy = false;
  rowBtn.addEventListener('click', async () => {
    if (busy || !checkTodayAction(ctx, dateKey)) return;
    busy = true;
    try {
      const nowTaken = await toggleSupplementTaken(ctx, item, dateKey);
      item.taken = nowTaken;
      rowBtn.classList.toggle('is-taken', nowTaken);
      rowBtn.setAttribute('aria-pressed', nowTaken ? 'true' : 'false');
      mark.set({ state: nowTaken ? 'done' : 'todo' });
      srState.textContent = nowTaken ? '（已吃）' : '（未吃）';
      onToggled?.(nowTaken);
    } finally {
      busy = false;
    }
  });

  return rowBtn;
}

/**
 * 今日页的补剂打勾胶囊（公共样式 .gd-check-chip）：名字 + 时段，点一下打勾 / 再点取消；aria-pressed 表达状态
 */
function createSupplementChip(ctx, item, dateKey, onToggled) {
  const box = ctx.ui.el('span', { className: 'gd-check-chip-box', 'aria-hidden': 'true' });
  if (typeof box.insertAdjacentHTML === 'function') box.insertAdjacentHTML('beforeend', CHECK_BOX_HTML);
  const chip = ctx.ui.el(
    'button',
    {
      type: 'button',
      className: 'gd-check-chip body-supp-chip',
      'data-press': '0.97',
      'aria-pressed': item.taken ? 'true' : 'false',
      'aria-label': `${item.name} ${item.timingLabel}，${item.dose}`,
    },
    box,
    ctx.ui.el('span', { className: 'gd-check-chip-text' }, `${item.name} `, ctx.ui.el('span', { className: 'gd-check-chip-sub' }, item.timingLabel))
  );

  let busy = false;
  chip.addEventListener('click', async () => {
    if (busy || !checkTodayAction(ctx, dateKey)) return;
    busy = true;
    try {
      const nowTaken = await toggleSupplementTaken(ctx, item, dateKey);
      item.taken = nowTaken;
      chip.setAttribute('aria-pressed', nowTaken ? 'true' : 'false');
      if (typeof box?.querySelector === 'function') {
        checkDraw(box, nowTaken);
      }
      onToggled?.(nowTaken);
    } finally {
      busy = false;
    }
  });
  return chip;
}

/** 今天练什么：「今天练 D1 …」或「休息日 · 下次 周四 D3 …」 */
export function formatGymPlan(gym) {
  if (!gym?.available || !gym.plan) return '暂时无法读取 openGym 训练记录';
  if (!gym.plan.rest) return `今天练 ${gym.plan.names}`;
  return gym.next ? `休息日 · 下次 ${gym.next.weekdayLabel} ${gym.next.name}` : '休息日';
}

/** 最新体重与目标，如「82.6 kg · 目标 77 kg」；都没有时返回空串 */
export function formatGymWeight(gym) {
  const fmt = (kg) => `${Number(kg.toFixed(1))} kg`;
  const parts = [];
  if (gym?.latestWeight) parts.push(fmt(gym.latestWeight.kg));
  if (gym?.targetKg) parts.push(`目标 ${fmt(gym.targetKg)}`);
  return parts.join(' · ');
}

/** 身体页训练卡：openGym 今天练什么、是否已完成、本周次数；入口文案按状态（trainingEntry） */
function renderGymSummary(ctx, gym) {
  const startLink = ctx.ui.el('a', { href: GYM_URL, className: 'gd-btn gd-btn-secondary gd-btn-block', 'data-press': '0.97' }, trainingEntry(gym).actionText || '打开训练');
  if (!gym?.available) {
    return ctx.ui.el('div', { className: 'stack-sm' },
      ctx.ui.el('p', { className: 'text-sm text-muted' }, formatGymPlan(gym)),
      startLink);
  }
  let badge = null;
  if (gym.doneToday) badge = ctx.ui.badge('已完成', 'success');
  else if (!gym.plan.rest) badge = ctx.ui.badge('未完成', 'default');
  return ctx.ui.el('div', { className: 'stack-sm' },
    ctx.ui.el('div', { className: 'body-gym-plan' },
      ctx.ui.el('span', { className: 'body-gym-plan-text' }, formatGymPlan(gym)),
      badge),
    ctx.ui.el('p', { className: 'text-sm text-secondary' }, `本周已练 ${gym.weekCount} 次`),
    startLink);
}

/**
 * 打开补剂新增/编辑面板
 */
function openSupplementFormSheet(ctx, existingSupp, onSaved) {
  const isEdit = Boolean(existingSupp && existingSupp.id);
  const today = ctx.date.todayKey();

  const nameField = ctx.ui.field({
    label: '补剂名称',
    type: 'text',
    value: existingSupp?.name || '',
    placeholder: '如：一水肌酸 / 鱼油 / 维生素 D3',
  });

  const doseField = ctx.ui.field({
    label: '每次剂量',
    type: 'text',
    value: existingSupp?.dose || '',
    placeholder: '如：5g / 2粒 / 2000 IU',
  });

  const timingField = ctx.ui.field({
    label: '服用时间',
    type: 'select',
    value: existingSupp?.timing || 'morning',
    options: SUPPLEMENT_TIMINGS.map((t) => ({ value: t.value, label: t.label })),
  });

  let currentFreq = existingSupp?.freqType || 'daily';
  const freqField = ctx.ui.field({
    label: '频率规则',
    type: 'select',
    value: currentFreq,
    options: SUPPLEMENT_FREQ_TYPES.map((f) => ({ value: f.value, label: f.label })),
  });

  const startDateField = ctx.ui.field({
    label: '隔天起始日期（该日吃，次日停）',
    type: 'date',
    value: existingSupp?.startDate || today,
  });

  const selectedWeekdays = new Set(
    Array.isArray(existingSupp?.weekdays) && existingSupp.weekdays.length > 0
      ? existingSupp.weekdays.map(Number)
      : [1, 3, 5]
  );

  const weekdayErrorEl = ctx.ui.el('div', { className: 'gd-field-error hidden', role: 'alert' });
  const weekdayGrid = ctx.ui.el('div', { className: 'body-weekday-grid' });
  for (const w of WEEKDAY_ITEMS) {
    const pill = ctx.ui.el(
      'button',
      {
        type: 'button',
        className: selectedWeekdays.has(w.value)
          ? 'body-weekday-pill is-selected'
          : 'body-weekday-pill',
        'data-press': '0.95',
        'aria-pressed': selectedWeekdays.has(w.value) ? 'true' : 'false',
        onClick: () => {
          if (selectedWeekdays.has(w.value)) {
            selectedWeekdays.delete(w.value);
          } else {
            selectedWeekdays.add(w.value);
          }
          const sel = selectedWeekdays.has(w.value);
          pill.classList.toggle('is-selected', sel);
          pill.setAttribute('aria-pressed', sel ? 'true' : 'false');
          weekdayErrorEl.classList.add('hidden');
        },
      },
      w.short
    );
    weekdayGrid.appendChild(pill);
  }

  const weekdayBox = ctx.ui.el(
    'div',
    { className: 'gd-field' },
    ctx.ui.el('span', { className: 'gd-field-label' }, '选择每周几服用'),
    weekdayGrid,
    weekdayErrorEl
  );

  function syncConditionalFields() {
    startDateField.el.classList.toggle('hidden', currentFreq !== 'everyOtherDay');
    weekdayBox.classList.toggle('hidden', currentFreq !== 'weekdays');
  }
  syncConditionalFields();

  freqField.input.addEventListener('change', () => {
    currentFreq = freqField.getValue();
    syncConditionalFields();
  });

  const enabledSwitch = ctx.ui.field({
    label: '启用该补剂',
    type: 'switch',
    value: existingSupp ? existingSupp.enabled !== false : true,
  });

  let sheetRef = null;

  const clearErrors = () => {
    nameField.setError?.('');
    doseField.setError?.('');
    timingField.setError?.('');
    freqField.setError?.('');
    startDateField.setError?.('');
    weekdayErrorEl.textContent = '';
    weekdayErrorEl.classList.add('hidden');
  };

  const saveSupp = async (e) => {
    const saveBtn = e?.currentTarget;
    clearErrors();
    const res = validateSupplementInput(
      {
        name: nameField.getValue(),
        dose: doseField.getValue(),
        timing: timingField.getValue(),
        freqType: freqField.getValue(),
        startDate: startDateField.getValue(),
        weekdays: Array.from(selectedWeekdays),
        enabled: enabledSwitch.getValue(),
      },
      today
    );

    if (!res.ok) {
      const fe = res.fieldErrors || {};
      if (fe.name) nameField.setError?.(fe.name);
      if (fe.dose) doseField.setError?.(fe.dose);
      if (fe.timing) timingField.setError?.(fe.timing);
      if (fe.freqType) freqField.setError?.(fe.freqType);
      if (fe.startDate) startDateField.setError?.(fe.startDate);
      if (fe.weekdays) {
        weekdayErrorEl.textContent = fe.weekdays;
        weekdayErrorEl.classList.remove('hidden');
      }
      if (fe.name) nameField.input?.focus?.();
      else if (fe.dose) doseField.input?.focus?.();
      else if (fe.startDate) startDateField.input?.focus?.();
      return;
    }

    const payload = isEdit ? { ...existingSupp, ...res.cleaned, id: existingSupp.id } : res.cleaned;
    await ctx.ui.saveMorph(saveBtn, () => ctx.db.put('supplements', payload));
    sheetRef?.close();
    ctx.toast('已保存');
    await onSaved?.();
  };

  const footerActions = isEdit
    ? ctx.ui.el(
        'div',
        { className: 'gd-sheet-actions' },
        ctx.ui.saveButton({
          text: '保存修改',
          onClick: saveSupp,
        }),
        ctx.ui.button({
          text: '删除',
          variant: 'danger',
          block: true,
          onClick: async () => {
            const ok = await ctx.ui.confirmDialog({
              title: `删除「${existingSupp.name}」？`,
              message: '删除后无法恢复。',
              confirmText: '删除',
              cancelText: '取消',
              danger: true,
            });
            if (!ok) return;
            await ctx.db.delete('supplements', existingSupp.id);
            sheetRef?.close();
            ctx.toast('已删除');
            await onSaved?.();
          },
        })
      )
    : ctx.ui.saveButton({
        text: '保存补剂',
        onClick: saveSupp,
      });

  sheetRef = ctx.ui.openSheet({
    title: isEdit ? '编辑补剂' : '新增补剂',
    content: ctx.ui.el(
      'div',
      { className: 'stack-md' },
      nameField.el,
      doseField.el,
      timingField.el,
      freqField.el,
      startDateField.el,
      weekdayBox,
      enabledSwitch.el
    ),
    footer: footerActions,
  });
}

/**
 * 打开睡眠记录新增/编辑面板
 * - 新建时若传入 opts.allSleepLogs（或异步查库）有历史记录，默认带出最近一晚的入睡与起床时间（空库不编造默认值）
 * - 新建时若所选日期已有记录，自动切换为编辑该条记录并提示「这天已记过，可以直接改」
 */
export function openSleepFormSheet(ctx, existingSleep, onSaved, opts = {}) {
  const initialEdit = Boolean(existingSleep && existingSleep.id);
  const today = ctx.date.todayKey();
  const knownLogs = Array.isArray(opts.allSleepLogs) ? opts.allSleepLogs : null;

  let activeExisting = initialEdit ? existingSleep : null;
  let switchedFromCreate = false;

  if (!initialEdit && knownLogs) {
    const todayExisting = findSleepLogByDate(knownLogs, today);
    if (todayExisting) {
      activeExisting = todayExisting;
      switchedFromCreate = true;
    }
  }

  const suggested =
    !activeExisting && knownLogs ? getSuggestedSleepTimes(knownLogs) : { sleepTime: '', wakeTime: '' };

  const dateField = ctx.ui.field({
    label: '起床日期',
    type: 'date',
    value: activeExisting?.date || today,
  });

  const sleepTimeField = ctx.ui.field({
    label: '入睡时间',
    type: 'time',
    value: activeExisting?.sleepTime || suggested.sleepTime || '',
  });

  const wakeTimeField = ctx.ui.field({
    label: '起床时间',
    type: 'time',
    value: activeExisting?.wakeTime || suggested.wakeTime || '',
  });

  let userTouchedTime = false;
  sleepTimeField.input?.addEventListener?.('input', () => {
    userTouchedTime = true;
  });
  wakeTimeField.input?.addEventListener?.('input', () => {
    userTouchedTime = true;
  });

  const switchedNoticeEl = ctx.ui.el(
    'p',
    { className: switchedFromCreate ? 'text-xs text-secondary' : 'text-xs text-secondary hidden' },
    '这天已记过，可以直接改。'
  );
  const formErrorEl = ctx.ui.el('div', { className: 'gd-field-error hidden', role: 'alert' });
  const footerHost = ctx.ui.el('div');
  let sheetRef = null;

  const clearErrors = () => {
    dateField.setError?.('');
    sleepTimeField.setError?.('');
    wakeTimeField.setError?.('');
    formErrorEl.textContent = '';
    formErrorEl.classList.add('hidden');
  };

  const saveSleep = async (e) => {
    const saveBtn = e?.currentTarget;
    clearErrors();
    const res = validateSleepInput({
      date: dateField.getValue(),
      sleepTime: sleepTimeField.getValue(),
      wakeTime: wakeTimeField.getValue(),
    });
    if (!res.ok) {
      const fe = res.fieldErrors || {};
      if (fe.date) dateField.setError?.(fe.date);
      if (fe.sleepTime) sleepTimeField.setError?.(fe.sleepTime);
      if (fe.wakeTime) wakeTimeField.setError?.(fe.wakeTime);
      if (fe.sleepTime) sleepTimeField.input?.focus?.();
      else if (fe.wakeTime) wakeTimeField.input?.focus?.();
      else if (fe.date) dateField.input?.focus?.();
      return;
    }

    try {
      await ctx.ui.saveMorph(saveBtn, () => saveSleepRecord(ctx.db, activeExisting, res.cleaned));
    } catch (err) {
      // 若是从新建入口遇到同日已有记录，直接切到编辑该记录，省去关面板再找列表
      if (!initialEdit && !activeExisting && typeof ctx.db.getByIndex === 'function') {
        const sameDayRows = await ctx.db.getByIndex('sleepLogs', 'date', res.cleaned.date);
        if (sameDayRows.length > 0) {
          activeExisting = sameDayRows[0];
          sleepTimeField.setValue?.(activeExisting.sleepTime || '');
          wakeTimeField.setValue?.(activeExisting.wakeTime || '');
          switchedNoticeEl.classList.remove('hidden');
          renderFooterActions();
          ctx.toast('这天已记过，可以直接改');
          return;
        }
      }
      formErrorEl.textContent = err.message;
      formErrorEl.classList.remove('hidden');
      return;
    }

    sheetRef?.close();
    ctx.toast('已记下');
    await onSaved?.();
  };

  const renderFooterActions = () => {
    if (activeExisting && activeExisting.id) {
      replaceNodes(
        footerHost,
        ctx.ui.el(
          'div',
          { className: 'gd-sheet-actions' },
          ctx.ui.saveButton({ text: '保存修改', onClick: saveSleep }),
          ctx.ui.button({
            text: '删除',
            variant: 'danger',
            block: true,
            onClick: async () => {
              const ok = await ctx.ui.confirmDialog({
                title: `删除「${formatDisplayDate(activeExisting.date, today)}」的睡眠记录？`,
                message: '删除后无法恢复。',
                confirmText: '删除',
                cancelText: '取消',
                danger: true,
              });
              if (!ok) return;
              await ctx.db.delete('sleepLogs', activeExisting.id);
              sheetRef?.close();
              ctx.toast('已删除');
              await onSaved?.();
            },
          })
        )
      );
    } else {
      replaceNodes(
        footerHost,
        ctx.ui.saveButton({ text: '保存睡眠记录', onClick: saveSleep })
      );
    }
  };
  renderFooterActions();

  // 新建模式下切换起床日期时：若目标日期已有记录则自动切到编辑该条
  if (!initialEdit) {
    dateField.input?.addEventListener?.('change', async () => {
      const chosenDate = dateField.getValue();
      const logs = knownLogs || (typeof ctx.db.getAll === 'function' ? await ctx.db.getAll('sleepLogs') : []);
      const matched = findSleepLogByDate(logs, chosenDate);
      if (matched) {
        activeExisting = matched;
        sleepTimeField.setValue?.(matched.sleepTime || '');
        wakeTimeField.setValue?.(matched.wakeTime || '');
        switchedNoticeEl.classList.remove('hidden');
        renderFooterActions();
        ctx.toast('这天已记过，可以直接改');
      } else if (activeExisting) {
        activeExisting = null;
        switchedNoticeEl.classList.add('hidden');
        renderFooterActions();
      }
    });

    // 若调用方未预传 allSleepLogs 且存在 setValue（真实浏览器），异步补充上次入睡/起床默认时间
    if (!knownLogs && typeof sleepTimeField.setValue === 'function' && typeof ctx.db.getAll === 'function') {
      ctx.db.getAll('sleepLogs').then((rows) => {
        if (userTouchedTime || activeExisting) return;
        const todayRow = findSleepLogByDate(rows, dateField.getValue());
        if (todayRow) {
          activeExisting = todayRow;
          sleepTimeField.setValue(todayRow.sleepTime || '');
          wakeTimeField.setValue(todayRow.wakeTime || '');
          switchedNoticeEl.classList.remove('hidden');
          renderFooterActions();
          return;
        }
        const sug = getSuggestedSleepTimes(rows);
        if (!sleepTimeField.getValue() && sug.sleepTime) sleepTimeField.setValue(sug.sleepTime);
        if (!wakeTimeField.getValue() && sug.wakeTime) wakeTimeField.setValue(sug.wakeTime);
      }).catch(() => {});
    }
  }

  sheetRef = ctx.ui.openSheet({
    title: activeExisting ? '编辑睡眠' : '记睡眠',
    content: ctx.ui.el(
      'div',
      { className: 'stack-md' },
      ctx.ui.el('p', { className: 'text-sm text-muted' }, '自动识别跨午夜入睡（如 23:40 入睡 → 次日 07:30 起床）。'),
      switchedNoticeEl,
      dateField.el,
      ctx.ui.el('div', { className: 'body-form-grid' }, sleepTimeField.el, wakeTimeField.el),
      formErrorEl
    ),
    footer: footerHost,
  });

  if (switchedFromCreate) {
    ctx.toast('这天已记过，可以直接改');
  }
}

/**
 * 打开旧体重记录只读查看弹层（成长台以前记的体重历史，只读保留）
 */
function openLegacyWeightSheet(ctx, allMetrics, initialDays, targetKg, today) {
  let activeDays = initialDays;
  const cmp7 = calcSevenDayComparison(allMetrics, today);
  const initialSeries = buildWeightTrendSeries(allMetrics, activeDays, today);

  let cmpMainText = '未记录';
  let cmpSubText = '记录数天后自动对比前 7 天';
  if (cmp7.recentAvg !== null && cmp7.prevAvg !== null) {
    const roundedDelta = Number(cmp7.delta.toFixed(1));
    const sign = roundedDelta > 0 ? '+' : '';
    cmpMainText = `${sign}${roundedDelta.toFixed(1)} kg`;
    cmpSubText = `近 7 天 ${cmp7.recentAvg.toFixed(1)} vs 前 7 天 ${cmp7.prevAvg.toFixed(1)} kg`;
  } else if (cmp7.recentAvg !== null) {
    cmpMainText = `${cmp7.recentAvg.toFixed(1)} kg`;
    cmpSubText = '近 7 天均值（前 7 天无记录）';
  } else if (cmp7.prevAvg !== null) {
    cmpMainText = '近 7 天未称';
    cmpSubText = `前 7 天均值 ${cmp7.prevAvg.toFixed(1)} kg`;
  }

  const statGrid = ctx.ui.el(
    'div',
    { className: 'body-stat-grid' },
    ctx.ui.el(
      'div',
      { className: 'body-stat-box' },
      ctx.ui.el('span', { className: 'body-stat-label' }, '旧记录最后一次'),
      ctx.ui.el(
        'span',
        { className: 'body-stat-val' },
        initialSeries.latestWeight !== null ? `${initialSeries.latestWeight.toFixed(1)} kg` : '未记录'
      ),
      ctx.ui.el(
        'span',
        { className: 'body-stat-sub' },
        initialSeries.latestDate
          ? `${formatDisplayDate(initialSeries.latestDate, today, { relative: true })}记录`
          : '未记录'
      )
    ),
    ctx.ui.el(
      'div',
      { className: 'body-stat-box' },
      ctx.ui.el('span', { className: 'body-stat-label' }, '近 7 天 vs 前 7 天均值'),
      ctx.ui.el('span', { className: 'body-stat-val' }, cmpMainText),
      ctx.ui.el('span', { className: 'body-stat-sub' }, cmpSubText)
    )
  );

  const conclusionText = buildWeightConclusion(cmp7, initialSeries.latestWeight, targetKg);
  const conclusionNode = conclusionText
    ? ctx.ui.el('p', { className: 'text-sm text-muted' }, conclusionText)
    : null;

  const chartHost = ctx.ui.el('div');
  const drawWeightChart = (days) => {
    const s = buildWeightTrendSeries(allMetrics, days, today);
    ctx.charts.lineChart(chartHost, s.points, {
      height: 180,
      unit: 'kg',
      secondaryPoints: s.maPoints,
      secondaryColor: 'var(--color-warning)',
      targetValue: targetKg !== null ? targetKg : undefined,
      targetLabel: targetKg !== null ? `目标 ${targetKg.toFixed(1)} kg` : undefined,
      emptyText: `近 ${days} 天没有旧体重记录`,
      ariaLabel: `近 ${days} 天旧体重折线图`,
    });
  };
  drawWeightChart(activeDays);

  const rangeSeg = ctx.ui.segmented({
    value: String(activeDays),
    options: [
      { value: '30', label: '近 30 天' },
      { value: '90', label: '近 90 天' },
    ],
    onChange: async (val) => {
      activeDays = Number(val) === 90 ? 90 : 30;
      await ctx.settings.set(SETTING_KEYS.chartRangeDays, activeDays);
      drawWeightChart(activeDays);
    },
  });

  const weightRows = allMetrics
    .filter((r) => typeof r?.weight === 'number' && Number.isFinite(r.weight))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

  const listEl = ctx.ui.el(
    'div',
    { className: 'gd-list' },
    weightRows.slice(0, 30).map((row) =>
      ctx.ui.listItem({
        title: formatDisplayDate(row.date, today, { withWeekday: true }),
        subtitle: row.note || undefined,
        right: `${row.weight.toFixed(1)} kg`,
      })
    )
  );

  ctx.ui.openSheet({
    title: '旧体重记录',
    content: ctx.ui.el(
      'div',
      { className: 'stack-md' },
      ctx.ui.el('p', { className: 'text-sm text-muted' }, '以前在成长台记的体重（只读保留）；新体重在 openGym 记录。'),
      statGrid,
      conclusionNode,
      rangeSeg,
      chartHost,
      listEl
    ),
  });
}

/**
 * 渲染身体与训练首屏（/body，设计方向 v3）
 * 顺序：体重结论块（openGym 只读 + 迷你折线）→ 训练清单行 → 今天要吃 → 睡眠记录 → 体成分与围度 → 更多
 */
async function renderBodyHomePage(container, ctx) {
  ensureBodyStyles();
  const today = ctx.date.todayKey();
  const refreshPage = () => ctx.navigate('/body', { replace: true });
  const section = ctx.ui.section ?? (({ title, children }) => ctx.ui.el('div', { className: 'gd-section' }, title ? ctx.ui.el('h2', { className: 'gd-section-title' }, title) : null, children));

  const [cfg, allMetrics, allSupplements, todaySuppLogs, allSleepLogs] =
    await Promise.all([
      loadBodySettings(ctx),
      ctx.db.getAll('bodyMetrics'),
      ctx.db.getAll('supplements'),
      ctx.db.getByIndex('supplementLogs', 'date', today),
      ctx.db.getAll('sleepLogs'),
    ]);

  const gymRead = readGymState();
  const gym = ctx && 'gym' in ctx && ctx.gym ? ctx.gym : summarizeGym(gymRead, shanghaiDateKey());
  const targetKg = gym.targetKg ?? null;

  // ========== 1. 结论块：最新体重（openGym 只读） + 去 openGym 记体重胶囊 + compact 迷你折线 ==========
  const latestKg = gym.latestWeight?.kg ?? null;
  const latestWeightVal = latestKg !== null ? `${Number(latestKg.toFixed(1))} kg` : '未记录';
  const weightScope = gym.latestWeight
    ? `最新体重 · ${formatDisplayDate(gym.latestWeight.date, gym.today, { relative: true })}`
    : '最新体重';
  const detailParts = [];
  if (!gym.available) {
    detailParts.push('暂时无法读取 openGym 记录');
  } else {
    if (targetKg !== null) detailParts.push(`目标 ${Number(targetKg.toFixed(1))} kg`);
    detailParts.push(`本周已练 ${gym.weekCount} 次`);
  }

  const gymWeightPoints = (gymRead.state?.bodyweight || [])
    .slice()
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.t - b.t))
    .slice(-14)
    .map((b) => ({ date: b.date, label: formatDayAxisLabel(b.date), value: b.kg }));

  let weightSparkHost = null;
  if (gymWeightPoints.length >= 2 && ctx.charts?.lineChart) {
    weightSparkHost = ctx.ui.el('div', { className: 'body-weight-spark' });
    ctx.charts.lineChart(weightSparkHost, gymWeightPoints, {
      width: 320,
      height: 48,
      compact: true,
      targetValue: targetKg !== null ? targetKg : undefined,
      ariaLabel: 'openGym 近期体重迷你折线',
    });
  }

  container.appendChild(
    ctx.ui.el(
      'section',
      { className: 'gd-conclusion-surface' },
      ctx.ui.el(
        'div',
        { className: 'gd-conclusion-row' },
        ctx.ui.el(
          'div',
          { className: 'gd-conclusion-main' },
          ctx.ui.el('span', { className: 'gd-conclusion-scope' }, weightScope),
          ctx.ui.el('p', { className: 'gd-conclusion-value' }, latestWeightVal),
          ctx.ui.el('p', { className: 'gd-conclusion-detail' }, detailParts.join(' · '))
        ),
        ctx.ui.button({
          text: '去 openGym 记体重',
          variant: 'tinted',
          size: 'compact',
          href: GYM_URL,
        })
      ),
      weightSparkHost
    )
  );

  // ========== 2. 今天的训练：一行清单（入口与今日页 buildTrainingGlance 一致） ==========
  // 「本周已练 N 次 · 体重」上面的结论块已经写过，这一行不再带统计：休息日只留「下次 周X …」，其余状态没有说明。
  // buildTrainingGlance 本身不改，今日页那一行仍需要统计。
  if (ctx.ui.ledger && ctx.ui.statusRow) {
    const training = buildTrainingGlance(gym);
    container.appendChild(
      ctx.ui.ledger([
        ctx.ui.statusRow({ ...training, detail: training.state === 'rest' ? training.detail?.[0] : '' }).el,
      ])
    );
  }

  // ========== 3. 今天要吃：v3 状态圈行 + 标题右侧等宽计数 ==========
  const suppCountEl = ctx.ui.el('span', { className: 'body-supp-count tabular' });
  const suppBody = ctx.ui.el('div');

  const todaySupps = getTodaySupplements(allSupplements, todaySuppLogs, today, {
    isTrainingDay: gym.doneToday,
  });

  const updateSuppCount = () => {
    if (todaySupps.length === 0) {
      suppCountEl.textContent = '';
      return;
    }
    const doneCount = todaySupps.filter((s) => s.taken).length;
    suppCountEl.textContent = `${doneCount} / ${todaySupps.length}`;
  };
  updateSuppCount();

  if (allSupplements.length === 0) {
    replaceNodes(
      suppBody,
      ctx.ui.emptyState({
        title: '还没有补剂清单',
        description: '按每天、隔天、仅训练日或每周几自动生成待吃列表。',
        actionText: '新增补剂',
        actionVariant: 'tinted',
        onAction: () => ctx.navigate('/body/supplements'),
        compact: true,
      })
    );
  } else if (todaySupps.length === 0) {
    replaceNodes(
      suppBody,
      ctx.ui.el(
        'p',
        { className: 'text-sm text-muted' },
        gym.doneToday ? '今天没有需要服用的补剂。' : '按当前规则，今天不用吃补剂。'
      )
    );
  } else {
    replaceNodes(
      suppBody,
      todaySupps.map((item) => createSupplementCheckRow(ctx, item, today, updateSuppCount))
    );
  }

  container.appendChild(
    ctx.ui.card({
      title: '今天要吃',
      className: todaySupps.length > 0 ? 'gd-list-card' : '',
      extra: ctx.ui.el(
        'div',
        { className: 'body-supp-head-extra' },
        suppCountEl,
        makeCardHeaderLink(ctx, '管理', '/body/supplements')
      ),
      children: [suppBody],
    })
  );

  await appendPlanAdherence(container, ctx, allSleepLogs, allMetrics, today);

  // ========== 4. 睡眠记录 ==========
  if (cfg.enableSleep) {
    const sleepStats = calcRecentSleepStats(allSleepLogs, today, 7);
    const sortedSleeps = allSleepLogs
      .slice()
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

    const sleepStatGrid = ctx.ui.el(
      'div',
      { className: 'body-stat-grid' },
      ctx.ui.el(
        'div',
        { className: 'body-stat-box' },
        ctx.ui.el('span', { className: 'body-stat-label' }, '近 7 天平均时长'),
        ctx.ui.el('span', { className: 'body-stat-val' }, sleepStats.avgDurationText),
        ctx.ui.el('span', { className: 'body-stat-sub' }, `近 7 天已记 ${sleepStats.count} 晚`)
      ),
      ctx.ui.el(
        'div',
        { className: 'body-stat-box' },
        ctx.ui.el('span', { className: 'body-stat-label' }, '近 7 天平均入睡'),
        ctx.ui.el('span', { className: 'body-stat-val' }, sleepStats.avgBedtime || '未记录'),
        ctx.ui.el('span', { className: 'body-stat-sub' }, '跨午夜自动换算')
      )
    );

    const sleepListWrap = ctx.ui.el('div', { className: 'gd-list' });
    const appendSleep = (sRow) => {
      const mins = sRow.durationMinutes ?? validateSleepInput(sRow).cleaned?.durationMinutes ?? null;
      sleepListWrap.appendChild(
        ctx.ui.listItem({
          title: `${sRow.sleepTime} 入睡 → ${sRow.wakeTime} 起床`,
          subtitle: formatDisplayDate(sRow.date, today, { withWeekday: true }),
          right: mins ? formatDurationCN(mins) : undefined,
          chevron: true,
          onClick: () => openSleepFormSheet(ctx, sRow, refreshPage, { allSleepLogs }),
        })
      );
    };
    sortedSleeps.slice(0, 5).forEach(appendSleep);
    if (sortedSleeps.length > 5) {
      const more = ctx.ui.button({
        text: `查看全部睡眠（${sortedSleeps.length}）`,
        variant: 'ghost',
        block: true,
        onClick: () => {
          more.remove();
          sortedSleeps.slice(5).forEach(appendSleep);
        },
      });
      sleepListWrap.appendChild(more);
    }

    container.appendChild(
      ctx.ui.card({
        title: '睡眠记录',
        extra: ctx.ui.button({
          text: '记睡眠',
          variant: 'tinted',
          size: 'compact',
          onClick: () => openSleepFormSheet(ctx, null, refreshPage, { allSleepLogs }),
        }),
        children: [
          sleepStatGrid,
          sortedSleeps.length > 0 ? sleepListWrap : null,
        ],
      })
    );
  }

  // ========== 5. 体成分与围度 ==========
  const latestComp = summarizeLatestBodyComposition(allMetrics, today);
  const compRecords = filterBodyCompositionRecords(allMetrics);
  const hasAnyMetricData = compRecords.length > 0;
  const compSpecs = BODY_METRIC_SPECS.filter((spec) => spec.key !== 'weight');

  let miniGridNode = null;
  if (hasAnyMetricData) {
    const miniGrid = ctx.ui.el('div', { className: 'body-mini-grid' });
    compSpecs.forEach((spec, index) => {
      const mini = buildMetricMiniSeries(allMetrics, spec.key, 12);
      const isLastOdd = index === compSpecs.length - 1 && compSpecs.length % 2 === 1;
      const cardCls = isLastOdd ? 'body-mini-card is-wide' : 'body-mini-card';

      let deltaBadge = null;
      if (mini.delta !== null) {
        const rounded = Number(mini.delta.toFixed(1));
        const sign = rounded > 0 ? '+' : '';
        deltaBadge = ctx.ui.badge(`${sign}${rounded.toFixed(1)}`, 'default');
      }

      const valStr =
        mini.latestValue !== null ? formatMetricWithUnit(spec.key, mini.latestValue) : '未记录';

      const chartBox = ctx.ui.el('div', { className: 'body-mini-chart' });
      if (mini.points.length > 0) {
        ctx.charts.lineChart(chartBox, mini.points, {
          width: isLastOdd ? 310 : 160,
          height: 60,
          compact: true,
          ariaLabel: `${spec.label}迷你趋势图`,
        });
      }

      miniGrid.appendChild(
        ctx.ui.el(
          'div',
          { className: cardCls },
          ctx.ui.el(
            'div',
            { className: 'body-mini-head' },
            ctx.ui.el('span', { className: 'body-mini-label' }, spec.label),
            deltaBadge
          ),
          ctx.ui.el('div', { className: 'body-mini-val' }, valStr),
          mini.points.length > 0 ? chartBox : null
        )
      );
    });
    miniGridNode = miniGrid;
  }

  const compSummaryNode = latestComp
    ? ctx.ui.el(
        'p',
        { className: 'text-sm text-muted' },
        `最近测量（${latestComp.dateText}）：${latestComp.summaryText}`
      )
    : !hasAnyMetricData
      ? ctx.ui.el('p', { className: 'text-sm text-muted' }, '还没有体成分记录，测完挑几项记下即可。')
      : null;

  const compHistoryHost = ctx.ui.el('div', { className: 'stack-xs' });
  if (compRecords.length > 0) {
    let compExpanded = false;
    const renderCompHistory = () => {
      if (!compExpanded) {
        replaceNodes(
          compHistoryHost,
          ctx.ui.button({
            text: `查看历史（${compRecords.length}）`,
            variant: 'ghost',
            block: true,
            onClick: () => {
              compExpanded = true;
              renderCompHistory();
            },
          })
        );
        return;
      }
      const listEl = ctx.ui.el(
        'div',
        { className: 'gd-list' },
        compRecords.map((row) => {
          const parts = [];
          for (const spec of BODY_METRIC_SPECS) {
            const num = parseOptionalNumber(row[spec.key]);
            if (typeof num === 'number' && Number.isFinite(num)) {
              parts.push(`${spec.label} ${formatMetricWithUnit(spec.key, num)}`);
            }
          }
          const summary = parts.length > 0 ? parts.join(' · ') : '仅备注';
          const sub = row.note ? `${summary}｜${row.note}` : summary;
          return ctx.ui.listItem({
            title: formatDisplayDate(row.date, today, { withWeekday: true }),
            subtitle: sub,
            chevron: true,
            onClick: () => openBodyMetricSheet(ctx, row, refreshPage),
          });
        })
      );
      replaceNodes(
        compHistoryHost,
        listEl,
        ctx.ui.button({
          text: '收起历史',
          variant: 'ghost',
          block: true,
          onClick: () => {
            compExpanded = false;
            renderCompHistory();
          },
        })
      );
    };
    renderCompHistory();
  }

  container.appendChild(
    ctx.ui.card({
      title: '体成分与围度',
      extra: ctx.ui.button({
        text: '记体成分',
        variant: 'tinted',
        size: 'compact',
        onClick: () => openBodyMetricSheet(ctx, null, refreshPage),
      }),
      children: [
        compSummaryNode,
        miniGridNode,
        compRecords.length > 0 ? compHistoryHost : null,
      ],
    })
  );

  // ========== 6. 更多（二级入口与只读历史统一收到底部） ==========
  const weightRows = allMetrics.filter((r) => typeof r?.weight === 'number' && Number.isFinite(r.weight));
  container.append(measurementEntry(ctx));
  const moreItems = [
    ...(weightRows.length > 0
      ? [
          ctx.ui.listItem({
            title: '旧体重记录',
            subtitle: `共 ${weightRows.length} 条只读历史，新体重在 openGym 记录`,
            chevron: true,
            onClick: () => openLegacyWeightSheet(ctx, allMetrics, cfg.chartRangeDays, targetKg, today),
          }),
        ]
      : []),
    ctx.ui.listItem({
      title: '导入睡眠和步数',
      subtitle: '快捷指令拷好后，点一下粘贴导入',
      chevron: true,
      onClick: () => ctx.navigate(HEALTH_QUICK_PATH),
    }),
    ctx.ui.listItem({
      title: '快捷指令导入说明',
      subtitle: '从苹果健康拷贝体脂、睡眠与步数',
      chevron: true,
      onClick: () => ctx.navigate('/body/health-guide'),
    }),
    ctx.ui.listItem({
      title: '旧版训练标记',
      subtitle: '只读查阅早期出勤日期',
      chevron: true,
      onClick: () => ctx.navigate('/body/training'),
    }),
    ctx.ui.listItem({
      title: '身体与训练设置',
      subtitle: '睡眠开关（体重与目标在 openGym 设置）',
      chevron: true,
      onClick: () => ctx.navigate('/settings?section=body-settings'),
    }),
  ];

  container.appendChild(
    section({
      title: '更多',
      children: [
        ctx.ui.card({
          className: 'gd-list-card',
          children: [ctx.ui.el('div', { className: 'gd-list' }, moreItems)],
        }),
      ],
    })
  );
}

/**
 * 渲染补剂管理二级页（/body/supplements）
 */
async function renderSupplementsPage(container, ctx) {
  ensureBodyStyles();
  const today = ctx.date.todayKey();
  const refresh = () => ctx.navigate('/body/supplements', { replace: true });

  const [allSupplements, todayLogs] = await Promise.all([
    ctx.db.getAll('supplements'),
    ctx.db.getByIndex('supplementLogs', 'date', today),
  ]);

  const gym = resolveGym(ctx);

  const todaySupps = getTodaySupplements(allSupplements, todayLogs, today, {
    isTrainingDay: gym.doneToday,
  });

  if (allSupplements.length === 0) {
    container.appendChild(
      ctx.ui.card({
        children: [
          ctx.ui.emptyState({
            title: '还没有补剂清单',
            description: '添加后按每天、隔天、仅训练日或每周几自动生成每日待吃清单。',
            actionText: '新增补剂',
            actionVariant: 'primary',
            onAction: () => openSupplementFormSheet(ctx, null, refresh),
          }),
        ],
      })
    );
    return;
  }

  container.appendChild(
    ctx.ui.button({
      text: '新增补剂',
      variant: 'primary',
      block: true,
      onClick: () => openSupplementFormSheet(ctx, null, refresh),
    })
  );

  // 今日要吃预览与直接打勾
  const section = ctx.ui.section ?? (({ title, children }) => ctx.ui.el('div', { className: 'gd-section' }, title ? ctx.ui.el('h2', { className: 'gd-section-title' }, title) : null, children));
  if (todaySupps.length > 0) {
    const countEl = ctx.ui.el('span', { className: 'gd-section-meta' });
    const syncCount = () => {
      const done = todaySupps.filter((s) => s.taken).length;
      countEl.textContent = `${done} / ${todaySupps.length}`;
    };
    syncCount();
    const checkHost = ctx.ui.el('div');
    for (const item of todaySupps) {
      checkHost.appendChild(createSupplementCheckRow(ctx, item, today, syncCount));
    }
    container.appendChild(
      ctx.ui.el(
        'div',
        { className: 'gd-section' },
        ctx.ui.el(
          'div',
          { className: 'gd-section-bar' },
          ctx.ui.el('h2', { className: 'gd-section-title' }, '今天要吃'),
          countEl
        ),
        ctx.ui.card({
          className: 'gd-list-card',
          children: [checkHost],
        })
      )
    );
  }

  // 全部补剂配置列表（左侧按钮打开编辑，右侧独立开关切换启用/停用，避免嵌套可点击元素）
  const sortedAll = allSupplements.slice().sort((a, b) => {
    const enA = a.enabled !== false ? 0 : 1;
    const enB = b.enabled !== false ? 0 : 1;
    if (enA !== enB) return enA - enB;
    return String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN');
  });

  const listEl = ctx.ui.el('div', { className: 'gd-list' });
  for (const supp of sortedAll) {
    const isEnabled = supp.enabled !== false;
    const switchId = `supp_sw_${supp.id}`;
    const checkbox = ctx.ui.el('input', {
      id: switchId,
      type: 'checkbox',
      role: 'switch',
      'aria-label': `${isEnabled ? '停用' : '启用'} ${supp.name}`,
    });
    checkbox.checked = isEnabled;
    checkbox.addEventListener('change', async () => {
      const nextEnabled = checkbox.checked;
      await ctx.db.put('supplements', {
        ...supp,
        enabled: nextEnabled,
      });
      ctx.toast(nextEnabled ? '已启用' : '已停用');
      refresh();
    });

    const editBtn = ctx.ui.el(
      'button',
      {
        type: 'button',
        className: 'body-supp-edit-btn',
        'data-press': '0.985',
        onClick: () => openSupplementFormSheet(ctx, supp, refresh),
      },
      ctx.ui.el(
        'div',
        { className: 'body-supp-edit-head' },
        ctx.ui.el('span', { className: 'gd-list-title' }, supp.name),
        !isEnabled ? ctx.ui.badge('已停用', 'default') : null
      ),
      ctx.ui.el('div', { className: 'gd-list-sub' }, `${supp.dose} · ${formatSupplementRule(supp, today)}`)
    );

    const switchLabel = ctx.ui.el(
      'label',
      { className: 'gd-switch', for: switchId },
      checkbox,
      ctx.ui.el('span', { className: 'gd-switch-track' })
    );

    listEl.appendChild(ctx.ui.el('div', { className: 'body-supp-manage-row' }, editBtn, switchLabel));
  }

  container.appendChild(
    section({
      title: `全部补剂（${sortedAll.length}）`,
      children: [
        ctx.ui.card({
          className: 'gd-list-card',
          children: [listEl],
        }),
      ],
    })
  );
}

// 兼容旧书签：历史出勤仍可查阅，不再提供录入或覆盖按钮。
async function renderTrainingPage(container, ctx) {
  const dates = (await ctx.db.getAll('trainingDays')).filter(row => row.trained !== false)
    .map(row => row.date).filter(Boolean).sort().reverse();
  container.appendChild(ctx.ui.card({ title: '旧版训练标记', children: [
    ctx.ui.el('p', { className: 'text-sm text-secondary' }, dates.length ? [...new Set(dates)].join('、') : '没有旧版训练标记'),
    ctx.ui.button({ text: '打开 openGym', variant: 'tinted', size: 'compact', href: GYM_URL }),
  ] }));
}

/** 训练一行的统计：本周次数与最新体重（体重只在 openGym 记，这里只读） */
function gymStatsLine(gym) {
  if (!gym?.available) return '';
  const weight = gym.latestWeight ? `体重 ${Number(gym.latestWeight.kg.toFixed(1))} kg` : '还没记过体重';
  return `本周已练 ${gym.weekCount} 次 · ${weight}`;
}

/**
 * 今日页「训练」一行（glance）：按 openGym 今天的状态给入口。
 * 未练 = 主按钮「开始训练」；练完 = 「查看训练」；休息日 = 不放按钮，显示下次训练，整行进 openGym。
 */
export function buildTrainingGlance(gym) {
  const entry = trainingEntry(gym);
  const base = { label: '训练', value: entry.value, stateText: entry.stateText || undefined };
  if (entry.state === 'unavailable') {
    return { ...base, state: 'idle', action: { text: entry.actionText, href: GYM_URL, variant: 'tinted' } };
  }
  if (entry.state === 'rest') {
    return { ...base, state: 'rest', detail: [entry.next, gymStatsLine(gym)], href: GYM_URL };
  }
  return {
    ...base,
    state: entry.state,
    detail: gymStatsLine(gym),
    action: { text: entry.actionText, href: GYM_URL, variant: entry.state === 'todo' ? 'primary' : 'tinted' },
  };
}

/** 今日页「补剂」一行的状态：吃了几样 / 一共几样 */
export function supplementGlance(todaySupps) {
  const total = todaySupps.length;
  const done = todaySupps.filter((s) => s.taken).length;
  return {
    value: `${done} / ${total}`,
    detail: done === total ? '今天的都吃了' : '',
    state: done === total ? 'done' : 'todo',
    progress: total ? done / total : 0,
  };
}

/**
 * 贡献给「今日」清单的两行（v3）：
 * - 训练（priority 10）：openGym 今天计划 / 是否练完 / 本周次数 / 最新体重，只读；入口按状态给
 * - 补剂（priority 22）：今天要吃的补剂，行下方胶囊就地打勾；「仅训练日」的只在 openGym 今天有已结束训练时出现
 */
async function buildBodyTodayCards(ctx) {
  ensureBodyStyles();
  const today = ctx.date.todayKey();

  const [allSupplements, todaySuppLogs] = await Promise.all([
    ctx.db.getAll('supplements'),
    ctx.db.getByIndex('supplementLogs', 'date', today),
  ]);

  const gym = resolveGym(ctx);
  const items = [{ id: 'body-training', group: 'today', priority: 10, title: '训练', glance: buildTrainingGlance(gym) }];

  const todaySupps = getTodaySupplements(allSupplements, todaySuppLogs, today, { isTrainingDay: gym.doneToday });
  if (todaySupps.length > 0) {
    items.push({
      id: 'body-supplements',
      group: 'today',
      priority: 22,
      title: '补剂',
      glance: {
        label: '补剂',
        ...supplementGlance(todaySupps),
        panel: (host, row) => {
          const chips = ctx.ui.el('div', { className: 'gd-check-chips', role: 'group', 'aria-label': '今天要吃的补剂' });
          for (const item of todaySupps) {
            chips.appendChild(createSupplementChip(ctx, item, today, () => row?.update?.(supplementGlance(todaySupps))));
          }
          host.appendChild(chips);
        },
      },
    });
  }
  // 昨晚睡眠或昨天步数还没有数据时，「提醒」里多一行导入入口
  const sleepStepsHint = await sleepStepsHintCard(ctx);
  if (sleepStepsHint) items.push(sleepStepsHint);
  return items;
}

/**
 * 渲染设置页中的「身体与训练」专属设置分组
 */
async function renderBodySettingsSection(containerEl, ctx) {
  ensureBodyStyles();
  const cfg = await loadBodySettings(ctx);

  // 体重、目标体重与称重都在 openGym 里记录和设置，这里不再重复（旧的 body.weighSchedule / body.targetWeight 不再读取）。
  const gymNote = ctx.ui.el(
    'p',
    { className: 'text-sm text-secondary' },
    '体重、目标体重和训练计划都在 openGym 里记录与设置（底栏「训练」进入），成长台只读显示。'
  );

  // 是否启用睡眠记录
  const sleepSwitch = ctx.ui.field({
    label: '启用睡眠记录',
    hint: '关闭后身体页不再显示睡眠模块',
    type: 'switch',
    value: cfg.enableSleep,
    onChange: async (checked) => {
      await ctx.settings.set(SETTING_KEYS.enableSleep, checked);
      ctx.toast('已保存');
    },
  });

  const healthNote = ctx.ui.el(
    'p',
    { className: 'text-sm text-muted' },
    '体脂率、睡眠与步数可通过「快捷指令」点身体页右上角「健康导入」；体重以 openGym 为准，不从健康导入。'
  );

  containerEl.append(gymNote, sleepSwitch.el, healthNote);
}

export default {
  id: 'body',
  title: '身体',
  icon: BODY_ICON,
  tab: true,
  stores: ['measurements', 'bodyMetrics', 'supplements', 'supplementLogs', 'trainingDays', 'sleepLogs'],

  routes: [
    {
      path: '/body',
      title: '身体与训练',
      headerRight: createHealthHeaderButton,
      render: renderBodyHomePage,
    },
    {
      path: '/body/supplements',
      title: '补剂清单',
      backTo: '/body',
      render: renderSupplementsPage,
    },
    {
      path: '/body/training',
      title: '旧版训练标记',
      backTo: '/body',
      render: renderTrainingPage,
    },
    // 苹果健康快捷指令说明页（身体页与设置页各一条，返回目标不同）
    ...createHealthRoutes(),
    measurementRoute,
    {path:'/body/sleep/new',title:'记睡眠',backTo:'/body',render:actionPage('记睡眠',async ctx =>
      openSleepFormSheet(ctx,null,()=>ctx.navigate('/body',{replace:true}),{allSleepLogs:await ctx.db.getAll('sleepLogs')}))},
    {path:'/body/health-import',title:'健康导入',backTo:'/body',render:healthImportRoute(actionPage('健康导入',ctx =>
      openHealthImportSheet(ctx,{onDone:()=>ctx.navigate('/body',{replace:true})})))},
    {path:'/gym',title:'训练',backTo:'/body',render:()=>location.replace('/gym/')},

  ],

  todayCards: buildBodyTodayCards,

  settingsSections: [
    {
      id: 'body-settings',
      title: '身体与训练设置',
      description: '修改后自动保存；体重与目标体重在 openGym 设置',
      render: renderBodySettingsSection,
    },
  ],
};
