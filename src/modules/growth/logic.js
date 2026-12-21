import { sideSummary } from './side-posts.js';
import { mondayOf, addDaysKey, completedWorkouts, hasGymData, plannedTrainingCount, isDoneOn, shanghaiDateKey } from '../../core/gym.js';
import { activePackForDate, lastDaysAdherence, planForDate, planReviewStats } from '../../core/plan-pack.js';
/**
 * 成长模块纯逻辑层（无 DOM / window 依赖，可直接用 node --test 单元测试）
 * 覆盖：
 * 1. 三问校验、第一步字数轻提示（>20 字提示“能再拆小吗”）与历史「接着做」候选提取
 * 2. 基于开始时间戳的专注计时与后台恢复结算、预计结束时刻格式化、分心词记录、结束归档（备注选填）
 * 3. 决策日志自动编号（D1、D2…）、到期判定、回填与理由成立率统计
 * 4. 中文友好日期格式化、周期解析与跨模块只读数据汇总（空表安全回退为“暂无记录”）、数据结论提炼
 * 5. 今日页提醒卡片判定
 */
import {
  todayKey,
  toDateKey,
  addDays,
  diffDays,
  isValidDateKey,
  formatDateCN,
  nowISO,
} from '../../core/date.js';

export const FOCUS_DURATIONS = Object.freeze([15, 25, 50]);
export const FOCUS_CATEGORIES = Object.freeze(['四级', '项目', '求职', '副业', '其他']);
export const UNCLASSIFIED_FOCUS_CATEGORY = '未分类';
export const ALL_FOCUS_CATEGORY_BUCKETS = Object.freeze([...FOCUS_CATEGORIES, UNCLASSIFIED_FOCUS_CATEGORY]);
export const DEFAULT_FOCUS_MINUTES = 25;
export const DEFAULT_REVIEW_DAYS = 21;
export const FIRST_STEP_MAX_RECOMMENDED = 20;
export const FIRST_STEP_HINT_TEXT = '能再拆小吗？建议把第一步缩减到 20 字以内，确保 5 分钟内能立刻上手。';

export const NOTE_TAGS = Object.freeze(['学到的', '灵感', '卡点']);
export const REASON_VALIDITY_OPTIONS = Object.freeze(['成立', '部分成立', '不成立']);

const INTERVIEW_STATUS_SET = new Set([
  '一面',
  '二面',
  '三面',
  '终面',
  'HR面',
  'interview',
  'first_interview',
  'second_interview',
  'hr_interview',
]);

const UNAPPLIED_STATUS_SET = new Set(['待投', 'draft', 'wishlist']);
const UNTRAINED_STATUS_SET = new Set(['rest', 'skipped', 'untrained', '休息', '没练', '未练']);

/**
 * 按 Unicode 码点统计去除首尾空白后的字符数
 * @param {string} str
 * @returns {number}
 */
export function countChars(str) {
  if (typeof str !== 'string') return 0;
  return Array.from(str.trim()).length;
}

/**
 * 规范化默认专注时长设置（15 / 25 / 50 分钟，默认 25）
 * @param {unknown} val
 * @returns {number}
 */
export function normalizeFocusMinutes(val) {
  const num = Number(val);
  if (FOCUS_DURATIONS.includes(num)) return num;
  return DEFAULT_FOCUS_MINUTES;
}

/**
 * 规范化专注分类（仅允许预设五类，空值或未知值返回空串）
 * @param {unknown} val
 * @returns {string}
 */
export function normalizeFocusCategory(val) {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  return FOCUS_CATEGORIES.includes(trimmed) ? trimmed : '';
}

/**
 * 读取专注记录所属统计分类（旧记录或未设分类统一归为「未分类」）
 * @param {unknown} val
 * @returns {string}
 */
export function resolveFocusCategoryBucket(val) {
  return normalizeFocusCategory(val) || UNCLASSIFIED_FOCUS_CATEGORY;
}

/**
 * 解析开始专注前的默认分类（优先读取上次保存的设置，其次取最近一条有分类记录，兜底「四级」）
 * @param {unknown} savedCategory
 * @param {Array<Record<string, any>>} [focusSessions=[]]
 * @returns {string}
 */
export function resolveDefaultFocusCategory(savedCategory, focusSessions = []) {
  const fromSetting = normalizeFocusCategory(savedCategory);
  if (fromSetting) return fromSetting;

  if (Array.isArray(focusSessions) && focusSessions.length > 0) {
    const sorted = focusSessions
      .filter((s) => s && typeof s === 'object')
      .slice()
      .sort((a, b) => sessionSortTime(b) - sessionSortTime(a));
    for (const item of sorted) {
      const cat = normalizeFocusCategory(item.category);
      if (cat) return cat;
    }
  }
  return FOCUS_CATEGORIES[0];
}

/**
 * 按分类汇总一组已结束/待反馈专注记录的时长（旧记录自动计入「未分类」）
 * @param {Array<Record<string, any>>} [sessions=[]]
 */
export function summarizeFocusCategories(sessions = []) {
  const byCategory = {
    四级: 0,
    项目: 0,
    求职: 0,
    副业: 0,
    其他: 0,
    未分类: 0,
  };
  const countByCategory = {
    四级: 0,
    项目: 0,
    求职: 0,
    副业: 0,
    其他: 0,
    未分类: 0,
  };

  for (const s of Array.isArray(sessions) ? sessions : []) {
    if (!s || typeof s !== 'object') continue;
    const mins =
      typeof s.actualMinutes === 'number' && s.actualMinutes >= 0
        ? s.actualMinutes
        : normalizeFocusMinutes(s.plannedMinutes);
    const bucket = resolveFocusCategoryBucket(s.category);
    byCategory[bucket] = (byCategory[bucket] || 0) + mins;
    countByCategory[bucket] = (countByCategory[bucket] || 0) + 1;
  }

  const categoryItems = ALL_FOCUS_CATEGORY_BUCKETS
    .filter((cat) => countByCategory[cat] > 0)
    .map((cat) => ({
      category: cat,
      minutes: byCategory[cat],
      count: countByCategory[cat],
    }));

  const breakdownText = categoryItems.map((it) => `${it.category} ${it.minutes} 分钟`).join(' · ');

  return {
    byCategory,
    countByCategory,
    categoryItems,
    breakdownText,
  };
}

/**
 * 规范化默认复盘周期天数（默认 21 天，范围 1–180）
 * @param {unknown} val
 * @returns {number}
 */
export function normalizeReviewDays(val) {
  const num = Math.trunc(Number(val));
  if (!Number.isFinite(num) || num < 1) return DEFAULT_REVIEW_DAYS;
  return Math.min(180, num);
}

/**
 * 友好中文日期展示（同一年省略年份，跨年自动带年份；可选星期或近期相对词）
 * @param {string} dateKey
 * @param {string} [baseToday=todayKey()]
 * @param {{ withWeekday?: boolean, relativeNear?: boolean }} [opts]
 * @returns {string}
 */
export function formatDisplayDate(dateKey, baseToday = todayKey(), opts = {}) {
  if (!isValidDateKey(dateKey)) return String(dateKey || '');
  const ref = isValidDateKey(baseToday) ? baseToday : todayKey();
  if (opts.relativeNear) {
    const delta = diffDays(dateKey, ref);
    if (delta === 0) return '今天';
    if (delta === -1) return '昨天';
    if (delta === 1) return '明天';
  }
  const withYear = dateKey.slice(0, 4) !== ref.slice(0, 4);
  return formatDateCN(dateKey, { withYear, withWeekday: Boolean(opts.withWeekday) });
}

/**
 * 友好中文日期区间展示（如“11月8日–11月28日”，跨年自动补齐年份）
 * @param {string} startKey
 * @param {string} endKey
 * @param {string} [baseToday=todayKey()]
 * @returns {string}
 */
export function formatDateRangeCN(startKey, endKey, baseToday = todayKey()) {
  if (!isValidDateKey(startKey) || !isValidDateKey(endKey)) {
    return `${startKey || ''}–${endKey || ''}`;
  }
  const ref = isValidDateKey(baseToday) ? baseToday : todayKey();
  const crossYear =
    startKey.slice(0, 4) !== endKey.slice(0, 4) ||
    startKey.slice(0, 4) !== ref.slice(0, 4) ||
    endKey.slice(0, 4) !== ref.slice(0, 4);
  const s = formatDateCN(startKey, { withYear: crossYear, withWeekday: false });
  const e = formatDateCN(endKey, { withYear: crossYear, withWeekday: false });
  return `${s}–${e}`;
}

/**
 * 格式化随手记或归档记录的时间文案（避免暴露 ISO 字符串或 MM-DD）
 * @param {{ createdAt?: string, date?: string } | string | null | undefined} noteOrIso
 * @param {string} [baseToday=todayKey()]
 * @returns {string}
 */
export function formatNoteTimestamp(noteOrIso, baseToday = todayKey()) {
  const isoStr = typeof noteOrIso === 'string' ? noteOrIso : noteOrIso?.createdAt;
  const fallbackDate = typeof noteOrIso === 'object' && noteOrIso ? noteOrIso.date : '';
  const ref = isValidDateKey(baseToday) ? baseToday : todayKey();

  if (isoStr) {
    const d = new Date(isoStr);
    if (!Number.isNaN(d.getTime())) {
      const dKey = todayKey(d);
      const dayPart = formatDisplayDate(dKey, ref, { relativeNear: true });
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      return `${dayPart} ${hh}:${mm}`;
    }
  }
  if (fallbackDate && isValidDateKey(fallbackDate)) {
    return formatDisplayDate(fallbackDate, ref, { relativeNear: true });
  }
  return fallbackDate || '';
}

/**
 * 检查“第一步”字数是否超过 20 字并返回轻提示（不阻断开始）
 * @param {string} firstStep
 * @returns {{ length: number, overLimit: boolean, shortHint: string, hint: string }}
 */
export function checkFirstStepHint(firstStep) {
  const length = countChars(firstStep);
  const overLimit = length > FIRST_STEP_MAX_RECOMMENDED;
  return {
    length,
    overLimit,
    shortHint: overLimit ? '能再拆小吗' : '',
    hint: overLimit ? `已输入 ${length} 字，${FIRST_STEP_HINT_TEXT}` : '',
  };
}

/**
 * 校验启动器三问输入（三项均填写后才允许启动）
 * @param {{ mainTask?: string, firstStep?: string, doneCriteria?: string, plannedMinutes?: number | string }} input
 */
export function validateStarterInput(input = {}) {
  const mainTask = String(input.mainTask ?? '').trim();
  const firstStep = String(input.firstStep ?? '').trim();
  const doneCriteria = String(input.doneCriteria ?? '').trim();
  const plannedMinutes = normalizeFocusMinutes(input.plannedMinutes);
  const category = normalizeFocusCategory(input.category);

  const errors = {};
  if (!mainTask) errors.mainTask = '请填写今天最重要的一件事';
  if (!firstStep) errors.firstStep = '请填写 5 分钟内能开始的第一步';
  if (!doneCriteria) errors.doneCriteria = '请填写做完的标准';

  const stepCheck = checkFirstStepHint(firstStep);
  const ok = Object.keys(errors).length === 0;

  return {
    ok,
    errors,
    stepCheck,
    cleaned: ok
      ? {
          mainTask,
          firstStep,
          doneCriteria,
          firstStepLength: stepCheck.length,
          isShortStep: !stepCheck.overLimit,
          plannedMinutes,
          category,
        }
      : null,
  };
}

function sessionSortTime(s) {
  if (typeof s?.startedAtMs === 'number' && Number.isFinite(s.startedAtMs)) return s.startedAtMs;
  const p1 = Date.parse(s?.startedAt || '');
  if (!Number.isNaN(p1)) return p1;
  const p2 = Date.parse(s?.createdAt || '');
  if (!Number.isNaN(p2)) return p2;
  const p3 = Date.parse(s?.date || '');
  if (!Number.isNaN(p3)) return p3;
  return 0;
}

/**
 * 从已结束的专注记录中提取「接着做」快捷候选项（G-1）：
 * - 按 mainTask 去重（保留该任务最新一次记录的第一步与标准）
 * - 未完成的任务（completed === false）优先排在最前，同组内按开始时间倒序
 * - 最多返回 limit 条（默认 3 条）
 * @param {Array<Record<string, any>>} [focusSessions=[]]
 * @param {number} [limit=3]
 */
export function getContinuationCandidates(focusSessions = [], limit = 3) {
  const maxItems = Math.max(0, Math.trunc(Number(limit) || 0));
  if (maxItems === 0 || !Array.isArray(focusSessions) || focusSessions.length === 0) return [];

  const ended = focusSessions
    .filter((s) => {
      if (!s || typeof s !== 'object') return false;
      const isEnded = s.status === 'finished' || typeof s.completed === 'boolean';
      if (!isEnded) return false;
      return (
        String(s.mainTask ?? '').trim().length > 0 &&
        String(s.firstStep ?? '').trim().length > 0 &&
        String(s.doneCriteria ?? '').trim().length > 0
      );
    })
    .slice()
    .sort((a, b) => sessionSortTime(b) - sessionSortTime(a));

  const seenTasks = new Set();
  const uniqueLatest = [];
  for (const s of ended) {
    const key = String(s.mainTask).trim();
    if (seenTasks.has(key)) continue;
    seenTasks.add(key);
    uniqueLatest.push({
      id: s.id || '',
      mainTask: key,
      firstStep: String(s.firstStep).trim(),
      doneCriteria: String(s.doneCriteria).trim(),
      plannedMinutes: normalizeFocusMinutes(s.plannedMinutes),
      category: normalizeFocusCategory(s.category),
      completed: Boolean(s.completed),
      date: extractRecordDateKey(s, ['date', 'startedAt', 'createdAt']) || '',
      _ts: sessionSortTime(s),
    });
  }

  uniqueLatest.sort((a, b) => {
    if (a.completed !== b.completed) {
      return a.completed ? 1 : -1; // 未完成优先
    }
    return b._ts - a._ts;
  });

  return uniqueLatest.slice(0, maxItems).map(({ _ts, ...rest }) => rest);
}

/**
 * 格式化剩余秒数为 MM:SS
 * @param {number} totalSeconds
 * @returns {string}
 */
export function formatCountdown(totalSeconds) {
  const safe = Math.max(0, Math.ceil(Number(totalSeconds) || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * 计算本次专注预计结束的本地 24 小时制时刻 HH:MM（G-6）
 * @param {Record<string, any>} session
 * @returns {string}
 */
export function formatExpectedEndTime(session) {
  if (!session || typeof session !== 'object') return '';
  const plannedMinutes = normalizeFocusMinutes(session.plannedMinutes);
  const durationMs =
    typeof session.durationMs === 'number' && session.durationMs > 0
      ? session.durationMs
      : plannedMinutes * 60 * 1000;
  const startedAtMs =
    typeof session.startedAtMs === 'number' && Number.isFinite(session.startedAtMs)
      ? session.startedAtMs
      : Date.parse(session.startedAt || '');
  if (!Number.isFinite(startedAtMs)) return '';
  const endDate = new Date(startedAtMs + durationMs);
  if (Number.isNaN(endDate.getTime())) return '';
  const hh = String(endDate.getHours()).padStart(2, '0');
  const mm = String(endDate.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * 创建新的专注会话记录对象（以开始时间戳 startedAtMs 为唯一计时基准）
 * @param {{
 *   mainTask: string,
 *   firstStep: string,
 *   doneCriteria: string,
 *   plannedMinutes?: number | string,
 *   nowMs?: number,
 *   date?: string,
 * }} params
 */
export function createFocusSessionRecord(params) {
  const validated = validateStarterInput(params);
  if (!validated.ok) {
    const firstMsg = Object.values(validated.errors)[0] || '请先填完三问再开始';
    throw new Error(firstMsg);
  }
  const nowMs = typeof params.nowMs === 'number' && Number.isFinite(params.nowMs) ? params.nowMs : Date.now();
  const nowDate = new Date(nowMs);
  const { mainTask, firstStep, doneCriteria, firstStepLength, isShortStep, plannedMinutes, category } = validated.cleaned;

  return {
    date: params.date && isValidDateKey(params.date) ? params.date : todayKey(nowDate),
    category,
    mainTask,
    firstStep,
    firstStepLength,
    isShortStep,
    doneCriteria,
    plannedMinutes,
    durationMs: plannedMinutes * 60 * 1000,
    startedAtMs: nowMs,
    startedAt: nowISO(nowDate),
    endedAtMs: null,
    endedAt: null,
    actualMinutes: null,
    distractions: [],
    status: 'running',
    completed: null,
    feedbackNote: '',
  };
}

/**
 * 根据开始时间戳与当前时间戳计算计时器实时状态（锁屏/切后台回到前台后同样准确）
 * @param {Record<string, any>} session
 * @param {number} [nowMs=Date.now()]
 */
export function calcTimerState(session, nowMs = Date.now()) {
  const plannedMinutes = normalizeFocusMinutes(session?.plannedMinutes);
  const durationMs =
    typeof session?.durationMs === 'number' && session.durationMs > 0
      ? session.durationMs
      : plannedMinutes * 60 * 1000;
  const startedAtMs =
    typeof session?.startedAtMs === 'number' && Number.isFinite(session.startedAtMs)
      ? session.startedAtMs
      : Date.parse(session?.startedAt || '') || nowMs;

  const rawElapsedMs = Math.max(0, nowMs - startedAtMs);
  const elapsedMs = Math.min(durationMs, rawElapsedMs);
  const remainingMs = Math.max(0, durationMs - rawElapsedMs);
  const isExpired = rawElapsedMs >= durationMs;
  const remainingSeconds = Math.ceil(remainingMs / 1000);
  const progressRatio = durationMs > 0 ? Math.min(1, rawElapsedMs / durationMs) : 1;
  const overtimeMs = Math.max(0, rawElapsedMs - durationMs);

  return {
    startedAtMs,
    durationMs,
    plannedMinutes,
    rawElapsedMs,
    elapsedMs,
    remainingMs,
    remainingSeconds,
    progressRatio,
    isExpired,
    overtimeMs,
    displayText: formatCountdown(remainingSeconds),
  };
}

/**
 * 在专注过程中记一个“分心词”，不修改开始时间戳、不打断计时状态
 * @param {Record<string, any>} session
 * @param {string} word
 * @ @param {number} [nowMs=Date.now()]
 */
export function appendDistraction(session, word, nowMs = Date.now()) {
  const trimmed = String(word ?? '').trim();
  if (!trimmed) {
    throw new Error('请输入一个分心词');
  }
  const existing = Array.isArray(session?.distractions) ? session.distractions : [];
  return {
    ...session,
    distractions: [
      ...existing,
      {
        word: trimmed.slice(0, 30),
        atMs: nowMs,
        recordedAt: nowISO(new Date(nowMs)),
      },
    ],
  };
}

/**
 * 将正在运行的专注记录转为刚结束待归档状态（支持自然到点后台恢复或手动提前结束）
 * - 自然到点（含在后台锁屏超时很久才回来）：按计划专注时长 plannedMinutes 记录，不把锁屏闲置时间误算进专注时长
 * - 手动提前结束：按实际经过的分钟数（四舍五入，至少 1 分钟，不超过计划时长）记录
 * @param {Record<string, any>} session
 * @param {number} [nowMs=Date.now()]
 * @param {{ early?: boolean }} [opts]
 */
export function settleFocusSession(session, nowMs = Date.now(), opts = {}) {
  if (!session || session.status === 'finished') return session;
  const timer = calcTimerState(session, nowMs);
  const early = Boolean(opts.early);

  if (!timer.isExpired && !early) {
    return session;
  }

  const settledEndMs = timer.isExpired ? timer.startedAtMs + timer.durationMs : nowMs;
  const actualMinutes = timer.isExpired
    ? timer.plannedMinutes
    : Math.min(timer.plannedMinutes, Math.max(1, Math.round(timer.elapsedMs / 60000)));

  return {
    ...session,
    status: 'pending_feedback',
    endedAtMs: session.endedAtMs ?? settledEndMs,
    endedAt: session.endedAt ?? nowISO(new Date(settledEndMs)),
    actualMinutes: session.actualMinutes ?? actualMinutes,
  };
}

/**
 * 保存专注结束后的完成情况与可选备注（G-2：备注选填，留空可直接保存）
 * @param {Record<string, any>} session
 * @param {{ completed: boolean, feedbackNote?: string, nowMs?: number }} feedback
 */
export function finalizeFocusSession(session, feedback = {}) {
  const nowMs = typeof feedback.nowMs === 'number' ? feedback.nowMs : Date.now();
  const settled =
    session?.status === 'pending_feedback'
      ? session
      : settleFocusSession(session, nowMs, { early: true });

  return {
    ...settled,
    status: 'finished',
    completed: Boolean(feedback.completed),
    feedbackNote: String(feedback.feedbackNote ?? '').trim(),
    endedAtMs: settled.endedAtMs ?? nowMs,
    endedAt: settled.endedAt ?? nowISO(new Date(nowMs)),
    actualMinutes: settled.actualMinutes ?? normalizeFocusMinutes(settled.plannedMinutes),
  };
}

/** 以写事务内的实时记录分配编号，不信任打开表单时的预览。 */
export function saveNewDecision(db, values) {
  return db.putComputed('decisions', (rows) => ({ ...values, ...nextDecisionCode(rows) }));
}

export function nextDecisionCode(decisions = []) {
  let maxSeq = 0;
  for (const item of decisions || []) {
    if (typeof item?.seq === 'number' && Number.isInteger(item.seq) && item.seq > maxSeq) {
      maxSeq = item.seq;
    }
    if (typeof item?.code === 'string') {
      const m = /^D(\d+)$/i.exec(item.code.trim());
      if (m) {
        const parsed = Number(m[1]);
        if (parsed > maxSeq) maxSeq = parsed;
      }
    }
  }
  const seq = maxSeq + 1;
  return { code: `D${seq}`, seq };
}

/**
 * 校验新建决策输入
 * @param {{ topic?: string, optionsText?: string, leaning?: string, reason?: string, dueDate?: string }} input
 */
export function validateDecisionInput(input = {}) {
  const topic = String(input.topic ?? '').trim();
  const optionsText = String(input.optionsText ?? '').trim();
  const leaning = String(input.leaning ?? '').trim();
  const reason = String(input.reason ?? '').trim();
  const dueDate = String(input.dueDate ?? '').trim();

  const errors = {};
  if (!optionsText) errors.optionsText = '请填写备选选项';
  if (!leaning) errors.leaning = '请填写你目前的倾向';
  if (!reason) errors.reason = '请填写支持该倾向的理由';
  if (!dueDate || !isValidDateKey(dueDate)) errors.dueDate = '请选择有效的截止日期';

  const ok = Object.keys(errors).length === 0;
  return {
    ok,
    errors,
    cleaned: ok
      ? {
          topic,
          optionsText,
          leaning,
          reason,
          dueDate,
        }
      : null,
  };
}

/**
 * 判定单条决策的状态（已回填 / 待回填（含今日到期与已过天数，平实不催促）/ 观察中）
 * @param {Record<string, any>} decision
 * @param {string} [today=todayKey()]
 */
export function getDecisionStatus(decision, today = todayKey()) {
  const isReviewed =
    Boolean(decision?.reasonValidity) && REASON_VALIDITY_OPTIONS.includes(decision.reasonValidity);
  if (isReviewed) {
    return {
      status: 'reviewed',
      label: '已回填',
      tone: 'success',
      overdueDays: 0,
      daysUntilDue: null,
    };
  }

  if (decision?.dueDate && isValidDateKey(decision.dueDate) && isValidDateKey(today)) {
    const delta = diffDays(decision.dueDate, today); // dueDate - today
    if (delta <= 0) {
      const overdueDays = Math.abs(delta);
      return {
        status: 'due',
        label: overdueDays === 0 ? '今日到期' : `已过 ${overdueDays} 天`,
        tone: 'warning',
        overdueDays,
        daysUntilDue: delta,
      };
    }
    return {
      status: 'pending',
      label: `${delta} 天后到期`,
      tone: 'default',
      overdueDays: 0,
      daysUntilDue: delta,
    };
  }

  return {
    status: 'pending',
    label: '观察中',
    tone: 'default',
    overdueDays: 0,
    daysUntilDue: null,
  };
}

/**
 * 筛选所有已到期（dueDate <= today）且尚未回填的决策，按截止日期从早到晚排列
 * @param {Array<Record<string, any>>} [decisions=[]]
 * @param {string} [today=todayKey()]
 */
export function getDueDecisions(decisions = [], today = todayKey()) {
  return (decisions || [])
    .filter((d) => getDecisionStatus(d, today).status === 'due')
    .slice()
    .sort((a, b) => String(a.dueDate || '').localeCompare(String(b.dueDate || '')));
}

/**
 * 校验决策到期回填输入
 * @param {{ finalChoice?: string, actualResult?: string, reasonValidity?: string }} input
 */
export function validateDecisionBackfill(input = {}) {
  const finalChoice = String(input.finalChoice ?? '').trim();
  const actualResult = String(input.actualResult ?? '').trim();
  const reasonValidity = String(input.reasonValidity ?? '').trim();

  const errors = {};
  if (!finalChoice) errors.finalChoice = '请填写最终选择';
  if (!actualResult) errors.actualResult = '请填写实际结果';
  if (!REASON_VALIDITY_OPTIONS.includes(reasonValidity)) {
    errors.reasonValidity = '请选择当初理由是否成立（成立 / 部分成立 / 不成立）';
  }

  const ok = Object.keys(errors).length === 0;
  return {
    ok,
    errors,
    cleaned: ok ? { finalChoice, actualResult, reasonValidity } : null,
  };
}

/**
 * 应用决策回填结果并生成更新后的记录
 * @param {Record<string, any>} decision
 * @param {{ finalChoice: string, actualResult: string, reasonValidity: string, reviewedDate?: string, now?: Date }} payload
 */
export function applyDecisionBackfill(decision, payload) {
  const check = validateDecisionBackfill(payload);
  if (!check.ok) {
    const firstMsg = Object.values(check.errors)[0] || '回填信息不完整';
    throw new Error(firstMsg);
  }
  const nowDate = payload.now instanceof Date ? payload.now : new Date();
  const reviewedDate =
    payload.reviewedDate && isValidDateKey(payload.reviewedDate)
      ? payload.reviewedDate
      : todayKey(nowDate);

  return {
    ...decision,
    finalChoice: check.cleaned.finalChoice,
    actualResult: check.cleaned.actualResult,
    reasonValidity: check.cleaned.reasonValidity,
    reviewedDate,
    reviewedAt: nowISO(nowDate),
  };
}

/**
 * 安全提取记录对应的本地日期键 YYYY-MM-DD（无效则返回 null）
 * @param {Record<string, any>} rec
 * @param {string[]} [preferredFields]
 * @returns {string | null}
 */
export function extractRecordDateKey(rec, preferredFields = ['date', 'createdAt']) {
  if (!rec || typeof rec !== 'object') return null;
  for (const key of preferredFields) {
    const val = rec[key];
    if (!val) continue;
    try {
      return toDateKey(val);
    } catch {
      // 继续尝试下一个候选字段
    }
  }
  return null;
}

function isInPeriod(dateKey, periodStart, periodEnd) {
  return Boolean(dateKey && dateKey >= periodStart && dateKey <= periodEnd);
}

/**
 * 解析复盘时间范围（最近 7 天 / 最近 21 天 / 设置默认天数 / 自定义起止日期）
 * @param {{
 *   mode?: '7' | '21' | 'default' | 'custom',
 *   customStart?: string,
 *   customEnd?: string,
 *   defaultDays?: number,
 *   today?: string,
 * }} [opts]
 */
export function resolveReviewPeriod(opts = {}) {
  const today = opts.today && isValidDateKey(opts.today) ? opts.today : todayKey();
  const defaultDays = normalizeReviewDays(opts.defaultDays);
  const mode = opts.mode || 'default';

  if (mode === '7') {
    return {
      ok: true,
      mode: '7',
      days: 7,
      periodStart: addDays(today, -6),
      periodEnd: today,
      label: '最近 7 天',
    };
  }

  if (mode === '21') {
    return {
      ok: true,
      mode: '21',
      days: 21,
      periodStart: addDays(today, -20),
      periodEnd: today,
      label: '最近 21 天',
    };
  }

  if (mode === 'custom') {
    const start = String(opts.customStart ?? '').trim();
    const end = String(opts.customEnd ?? '').trim();
    if (!isValidDateKey(start) || !isValidDateKey(end)) {
      return { ok: false, error: '请选择合法的开始日期与结束日期', errorField: !isValidDateKey(start) ? 'start' : 'end' };
    }
    if (start > end) {
      return { ok: false, error: '开始日期不能晚于结束日期', errorField: 'start' };
    }
    const days = diffDays(end, start) + 1;
    return {
      ok: true,
      mode: 'custom',
      days,
      periodStart: start,
      periodEnd: end,
      label: `${formatDateRangeCN(start, end, today)}（${days} 天）`,
    };
  }

  // default 模式：按设置中的复盘周期天数计算
  return {
    ok: true,
    mode: defaultDays === 7 ? '7' : defaultDays === 21 ? '21' : 'custom',
    days: defaultDays,
    periodStart: addDays(today, -(defaultDays - 1)),
    periodEnd: today,
    label: `最近 ${defaultDays} 天`,
  };
}

/**
 * 汇总周期内的专注启动表现（次数、总时长、完成率、第一步 ≤20 字 vs >20 字完成率对比、分心次数与高频词）
 * @param {Array<Record<string, any>>} [focusSessions=[]]
 * @param {string} periodStart
 * @param {string} periodEnd
 */
export function summarizeFocusInPeriod(focusSessions = [], periodStart, periodEnd) {
  const all = Array.isArray(focusSessions) ? focusSessions : [];
  const settledInPeriod = all.filter((s) => {
    const dKey = extractRecordDateKey(s, ['date', 'startedAt', 'createdAt']);
    if (!isInPeriod(dKey, periodStart, periodEnd)) return false;
    return s.status === 'pending_feedback' || s.status === 'finished' || typeof s.completed === 'boolean';
  });

  if (settledInPeriod.length === 0) {
    const emptyCat = summarizeFocusCategories([]);
    return {
      tableEmpty: all.length === 0,
      hasData: false,
      totalSessions: 0,
      pendingCount: 0,
      feedbackCount: 0,
      totalMinutes: 0,
      completedSessions: 0,
      completionRate: null,
      byCategory: emptyCat.byCategory,
      categoryItems: emptyCat.categoryItems,
      categoryBreakdownText: emptyCat.breakdownText,
      shortStep: { total: 0, completed: 0, rate: null },
      longStep: { total: 0, completed: 0, rate: null },
      totalDistractions: 0,
      topDistractions: [],
      blockerNotes: [],
    };
  }

  let totalMinutes = 0;
  let completedSessions = 0;
  let shortTotal = 0;
  let shortCompleted = 0;
  let longTotal = 0;
  let longCompleted = 0;
  let totalDistractions = 0;
  const wordFreq = new Map();
  const blockerNotes = [];

  for (const s of settledInPeriod) {
    const mins =
      typeof s.actualMinutes === 'number' && s.actualMinutes >= 0
        ? s.actualMinutes
        : normalizeFocusMinutes(s.plannedMinutes);
    totalMinutes += mins;

    const done = Boolean(s.completed);
    if (done) completedSessions++;

    const stepLen =
      typeof s.firstStepLength === 'number' ? s.firstStepLength : countChars(s.firstStep || '');
    if (typeof s.completed === 'boolean' && stepLen <= FIRST_STEP_MAX_RECOMMENDED) {
      shortTotal++;
      if (done) shortCompleted++;
    } else if (typeof s.completed === 'boolean') {
      longTotal++;
      if (done) longCompleted++;
    }

    const dList = Array.isArray(s.distractions) ? s.distractions : [];
    totalDistractions += dList.length;
    for (const d of dList) {
      const w = typeof d === 'string' ? d.trim() : String(d?.word ?? '').trim();
      if (w) {
        wordFreq.set(w, (wordFreq.get(w) || 0) + 1);
      }
    }

    const fb = String(s.feedbackNote ?? '').trim();
    if (fb) {
      blockerNotes.push({
        date: extractRecordDateKey(s, ['date', 'startedAt', 'createdAt']),
        mainTask: s.mainTask || '',
        completed: done,
        note: fb,
      });
    }
  }

  const topDistractions = Array.from(wordFreq.entries())
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word))
    .slice(0, 5);

  const totalSessions = settledInPeriod.length;
  const feedbackCount = shortTotal + longTotal;
  const catStats = summarizeFocusCategories(settledInPeriod);
  return {
    tableEmpty: false,
    hasData: true,
    totalSessions,
    totalMinutes,
    completedSessions,
    feedbackCount,
    pendingCount: totalSessions - feedbackCount,
    completionRate: feedbackCount ? Math.round((completedSessions / feedbackCount) * 100) : null,
    byCategory: catStats.byCategory,
    categoryItems: catStats.categoryItems,
    categoryBreakdownText: catStats.breakdownText,
    shortStep: {
      total: shortTotal,
      completed: shortCompleted,
      rate: shortTotal > 0 ? Math.round((shortCompleted / shortTotal) * 100) : null,
    },
    longStep: {
      total: longTotal,
      completed: longCompleted,
      rate: longTotal > 0 ? Math.round((longCompleted / longTotal) * 100) : null,
    },
    totalDistractions,
    topDistractions,
    blockerNotes,
  };
}

/**
 * 汇总周期内的决策日志情况与理由成立率
 * - 成立率定义：周期内已回填决策中，当初理由为「成立」的占比（同时输出成立 / 部分成立 / 不成立细分计数）
 * @param {Array<Record<string, any>>} [decisions=[]]
 * @param {string} periodStart
 * @param {string} periodEnd
 */
export function summarizeDecisionsInPeriod(decisions = [], periodStart, periodEnd) {
  const all = Array.isArray(decisions) ? decisions : [];
  if (all.length === 0) {
    return {
      tableEmpty: true,
      hasData: false,
      createdCount: 0,
      reviewedCount: 0,
      dueUnreviewedCount: 0,
      validityCounts: { 成立: 0, 部分成立: 0, 不成立: 0 },
      validityRate: null,
      reviewedItems: [],
    };
  }

  let createdCount = 0;
  let dueUnreviewedCount = 0;
  const validityCounts = { 成立: 0, 部分成立: 0, 不成立: 0 };
  const reviewedItems = [];

  for (const d of all) {
    const createdKey = extractRecordDateKey(d, ['date', 'createdAt']);
    if (isInPeriod(createdKey, periodStart, periodEnd)) {
      createdCount++;
    }

    const isReviewed =
      Boolean(d?.reasonValidity) && REASON_VALIDITY_OPTIONS.includes(d.reasonValidity);

    const revKey = isReviewed && extractRecordDateKey(d, ['reviewedDate', 'reviewedAt', 'updatedAt']);
    if (revKey && revKey <= periodEnd) {
      if (isInPeriod(revKey, periodStart, periodEnd)) {
        validityCounts[d.reasonValidity] = (validityCounts[d.reasonValidity] || 0) + 1;
        reviewedItems.push(d);
      }
    } else if (createdKey && createdKey <= periodEnd && d?.dueDate && isValidDateKey(d.dueDate) && d.dueDate <= periodEnd) {
      dueUnreviewedCount++;
    }
  }

  const reviewedCount = reviewedItems.length;
  const validityRate =
    reviewedCount > 0 ? Math.round((validityCounts['成立'] / reviewedCount) * 100) : null;

  return {
    tableEmpty: false,
    hasData: createdCount > 0 || reviewedCount > 0 || dueUnreviewedCount > 0,
    createdCount,
    reviewedCount,
    dueUnreviewedCount,
    validityCounts,
    validityRate,
    reviewedItems,
  };
}

/**
 * 汇总周期内的随手记数量与标签分布
 * @param {Array<Record<string, any>>} [notes=[]]
 * @param {string} periodStart
 * @param {string} periodEnd
 */
export function summarizeNotesInPeriod(notes = [], periodStart, periodEnd) {
  const all = Array.isArray(notes) ? notes : [];
  const inPeriod = all.filter((n) => {
    const dKey = extractRecordDateKey(n, ['date', 'createdAt']);
    return isInPeriod(dKey, periodStart, periodEnd);
  });

  const byTag = { 学到的: 0, 灵感: 0, 卡点: 0, 未分类: 0 };
  for (const n of inPeriod) {
    const t = String(n?.tag ?? '').trim();
    if (NOTE_TAGS.includes(t)) {
      byTag[t]++;
    } else {
      byTag['未分类']++;
    }
  }

  return {
    tableEmpty: all.length === 0,
    hasData: inPeriod.length > 0,
    total: inPeriod.length,
    byTag,
    items: inPeriod,
  };
}

/**
 * 跨模块只读汇总（严格只读 meals / bodyMetrics / trainingDays / applications，任何表无数据均返回“暂无记录”）
 * @param {{
 *   meals?: Array<Record<string, any>>,
 *   bodyMetrics?: Array<Record<string, any>>,
 *   trainingDays?: Array<Record<string, any>>,
 *   applications?: Array<Record<string, any>>,
 *   settings?: Record<string, any>,
 * }} storesData
 * @param {string} periodStart
 * @param {string} periodEnd
 */
export function summarizeCrossModuleData(storesData = {}, periodStart, periodEnd) {
  const meals = Array.isArray(storesData.meals) ? storesData.meals : [];
  const bodyMetrics = Array.isArray(storesData.bodyMetrics) ? storesData.bodyMetrics : [];
  const trainingDays = Array.isArray(storesData.trainingDays) ? storesData.trainingDays : [];
  const applications = Array.isArray(storesData.applications) ? storesData.applications : [];
  const settings = storesData.settings && typeof storesData.settings === 'object' ? storesData.settings : {};

  // 1. 蛋白达标天数（meals）
  const mealsInPeriod = meals.filter((m) =>
    isInPeriod(extractRecordDateKey(m, ['date', 'createdAt']), periodStart, periodEnd)
  );
  let dietSummary;
  if (mealsInPeriod.length === 0) {
    dietSummary = {
      hasData: false,
      displayText: '暂无记录',
      hitDays: null,
      recordedDays: 0,
      avgProtein: null,
      targetUnset: false,
    };
  } else {
    const dailyProteinMap = new Map();
    for (const m of mealsInPeriod) {
      const dKey = extractRecordDateKey(m, ['date', 'createdAt']);
      const p = Number(m?.protein ?? m?.proteinGrams ?? 0);
      dailyProteinMap.set(dKey, (dailyProteinMap.get(dKey) || 0) + (Number.isFinite(p) ? p : 0));
    }
    const recordedDays = dailyProteinMap.size;
    const totalProtein = Array.from(dailyProteinMap.values()).reduce((acc, v) => acc + v, 0);
    const avgProtein = Math.round(totalProtein / recordedDays);

    const rawMin = settings['diet.proteinMin'] ?? settings['diet.proteinTargetMin'] ?? null;
    const proteinMin = rawMin !== null && rawMin !== '' ? Number(rawMin) : NaN;
    const rawMax = settings['diet.proteinMax'] ?? settings['diet.proteinTargetMax'] ?? null;
    const proteinMax = rawMax !== null && rawMax !== '' ? Number(rawMax) : NaN;

    if (Number.isFinite(proteinMin) && proteinMin >= 0 && Number.isFinite(proteinMax) && proteinMax >= proteinMin) {
      // 与饮食页一致：按日合计后舍入六位，再比较闭区间。
      let hitDays = 0;
      let overDays = 0;
      for (const rawTotal of dailyProteinMap.values()) {
        const dayTotal = Number(rawTotal.toFixed(6));
        if (dayTotal > proteinMax) {
          overDays++;
        } else if (dayTotal >= proteinMin) {
          hitDays++;
        }
      }
      const targetDesc = `目标 ${proteinMin}–${proteinMax} g`;
      const overDesc = overDays > 0 ? `，另有 ${overDays} 天超出上限` : '';
      dietSummary = {
        hasData: true,
        hitDays,
        overDays,
        recordedDays,
        avgProtein,
        proteinMin,
        proteinMax,
        targetUnset: false,
        displayText: `${hitDays} 天达标（共记餐 ${recordedDays} 天，日均 ${avgProtein} g，${targetDesc}${overDesc}）`,
      };
    } else {
      dietSummary = {
        hasData: true,
        hitDays: null,
        recordedDays,
        avgProtein,
        proteinMin: null,
        proteinMax: null,
        targetUnset: true,
        displayText: `已记餐 ${recordedDays} 天，日均 ${avgProtein} g（尚未设置蛋白目标）`,
      };
    }
  }

  // 2. 体重变化（bodyMetrics）
  const weightRecords = bodyMetrics
    .map((r) => {
      const dKey = extractRecordDateKey(r, ['date', 'createdAt']);
      const rawW = r?.weight ?? r?.weightKg;
      const w = rawW !== null && rawW !== undefined && rawW !== '' ? Number(rawW) : NaN;
      return { dKey, weight: w, createdAt: String(r?.createdAt || '') };
    })
    .filter((item) => isInPeriod(item.dKey, periodStart, periodEnd) && Number.isFinite(item.weight) && item.weight > 0)
    .sort((a, b) => a.dKey.localeCompare(b.dKey) || a.createdAt.localeCompare(b.createdAt));

  let weightSummary;
  if (weightRecords.length === 0) {
    weightSummary = {
      hasData: false,
      displayText: '暂无记录',
      count: 0,
      startWeight: null,
      endWeight: null,
      delta: null,
    };
  } else if (weightRecords.length === 1) {
    const onlyW = Number(weightRecords[0].weight.toFixed(1));
    weightSummary = {
      hasData: true,
      count: 1,
      startWeight: onlyW,
      endWeight: onlyW,
      delta: 0,
      displayText: `${onlyW} kg（期内仅 1 次称重）`,
    };
  } else {
    const startWeight = Number(weightRecords[0].weight.toFixed(1));
    const endWeight = Number(weightRecords[weightRecords.length - 1].weight.toFixed(1));
    const delta = Number((endWeight - startWeight).toFixed(1));
    const deltaStr = delta > 0 ? `+${delta} kg` : `${delta} kg`;
    weightSummary = {
      hasData: true,
      count: weightRecords.length,
      startWeight,
      endWeight,
      delta,
      displayText: `${startWeight} → ${endWeight} kg（${deltaStr}，首次测量到最后一次，共 ${weightRecords.length} 次）`,
    };
  }

  // 3. 训练次数（trainingDays）
  const trainingInPeriod = trainingDays.filter((t) =>
    isInPeriod(extractRecordDateKey(t, ['date', 'createdAt']), periodStart, periodEnd)
  );
  let trainingSummary;
  if ('gymSessions' in storesData) {
    const count = storesData.gymSessions?.filter(row => isInPeriod(row.date, periodStart, periodEnd)).length;
    trainingSummary = { count: count ?? 0, hasData: !!count,
      displayText: count == null ? '暂时无法读取 openGym 训练记录' : count ? `${count} 次` : '暂无记录' };
  } else if (trainingInPeriod.length === 0) {
    trainingSummary = {
      hasData: false,
      displayText: '暂无记录',
      count: 0,
    };
  } else {
    const trainedDateSet = new Set();
    for (const t of trainingInPeriod) {
      const explicitlySkipped =
        t?.trained === false ||
        t?.completed === false ||
        t?.done === false ||
        t?.marked === false ||
        UNTRAINED_STATUS_SET.has(String(t?.status ?? '').trim().toLowerCase()) ||
        UNTRAINED_STATUS_SET.has(String(t?.state ?? '').trim().toLowerCase());
      if (!explicitlySkipped) {
        const dKey = extractRecordDateKey(t, ['date', 'createdAt']);
        if (dKey) trainedDateSet.add(dKey);
      }
    }
    const count = trainedDateSet.size;
    trainingSummary = {
      hasData: true,
      count,
      displayText: `${count} 次`,
    };
  }

  // 4. 投递数与进面数（applications，兼容求职模块 history 时间线与直接日期字段）
  let appliedCount = 0;
  let interviewCount = 0;
  let draftCount = 0;

  for (const app of applications) {
    const curStatus = String(app?.status ?? '').trim();
    const historyList = Array.isArray(app?.history) ? app.history : [];
    const reachedInterview =
      INTERVIEW_STATUS_SET.has(curStatus) ||
      historyList.some((h) => INTERVIEW_STATUS_SET.has(String(h?.status ?? h?.to ?? '').trim()));

    const firstAppliedHist =
      historyList.find((h) => String(h?.status ?? h?.to ?? '').trim() === '已投') ||
      historyList.find((h) => {
        const st = String(h?.status ?? h?.to ?? '').trim();
        return st && !UNAPPLIED_STATUS_SET.has(st) && st !== '放弃';
      }) ||
      null;

    const isDraftOnly =
      UNAPPLIED_STATUS_SET.has(curStatus) && !firstAppliedHist && !reachedInterview;
    const abandonedBeforeApply =
      curStatus === '放弃' && historyList.length > 0 && !firstAppliedHist && !reachedInterview;

    if (isDraftOnly) {
      const draftDateKey =
        extractRecordDateKey(app, ['date', 'createdAt']) ??
        extractRecordDateKey(historyList[0], ['date', 'at']);
      if (isInPeriod(draftDateKey, periodStart, periodEnd)) {
        draftCount++;
      }
      continue;
    }

    if (abandonedBeforeApply) {
      continue;
    }

    const appliedDateKey =
      extractRecordDateKey(app, ['appliedDate', 'date']) ??
      extractRecordDateKey(firstAppliedHist, ['date', 'at']) ??
      extractRecordDateKey(app, ['createdAt']);

    const appliedInPeriod = isInPeriod(appliedDateKey, periodStart, periodEnd);
    // 没有日期的阶段不能被强行归入投递周。
    const interviewDate =
      historyList
        .filter((h) => INTERVIEW_STATUS_SET.has(String(h?.status ?? h?.to ?? '').trim()))
        .map((h) => extractRecordDateKey(h, ['date', 'at']))
        .filter(Boolean)
        .sort()[0] ?? extractRecordDateKey(app, ['interviewDate']);

    if (appliedInPeriod) {
      appliedCount++;
    }
    if (isInPeriod(interviewDate, periodStart, periodEnd)) {
      interviewCount++;
    }
  }

  let careerSummary;
  if (appliedCount === 0 && interviewCount === 0 && draftCount === 0) {
    careerSummary = {
      hasData: false,
      displayText: '暂无记录',
      appliedCount: 0,
      interviewCount: 0,
      draftCount: 0,
    };
  } else {
    const extraDraft = draftCount > 0 ? `（另有待投 ${draftCount} 家）` : '';
    careerSummary = {
      hasData: true,
      appliedCount,
      interviewCount,
      draftCount,
      displayText: `投递 ${appliedCount} 家 · 进面 ${interviewCount} 家${extraDraft}`,
    };
  }

  return {
    diet: dietSummary,
    weight: weightSummary,
    training: trainingSummary,
    career: careerSummary,
  };
}

/**
 * 基于真实汇总数据生成不虚构的一句话观察结论（G-7：仅在数据支撑时返回，无数据返回空串）
 * @param {ReturnType<typeof buildFullReviewSummary>} summary
 * @returns {{ focus: string, decisions: string, crossModule: string }}
 */
export function buildReviewTakeaways(summary) {
  if (!summary || typeof summary !== 'object') {
    return { focus: '', decisions: '', crossModule: '' };
  }
  const { focus, decisions, crossModule } = summary;

  let focusText = '';
  if (focus?.hasData) {
    if (
      focus.shortStep.total > 0 &&
      focus.longStep.total > 0 &&
      focus.shortStep.rate !== null &&
      focus.longStep.rate !== null &&
      focus.shortStep.rate !== focus.longStep.rate
    ) {
      if (focus.shortStep.rate > focus.longStep.rate) {
        focusText = `第一步 ≤ 20 字时完成率更高（${focus.shortStep.rate}% vs ${focus.longStep.rate}%），拆短第一步更容易做完。`;
      } else {
        focusText = `本期 > 20 字第一步完成率为 ${focus.longStep.rate}%，高于短步（${focus.shortStep.rate}%）。`;
      }
    } else if (focus.feedbackCount > 0 && focus.completionRate !== null) {
      const topDist = focus.topDistractions?.[0]?.word
        ? `，高频分心是「${focus.topDistractions[0].word}」`
        : '';
      focusText = `本期启动后完成率为 ${focus.completionRate}%${topDist}。`;
    }
  }

  let decText = '';
  if (decisions?.hasData) {
    if (decisions.dueUnreviewedCount > 0) {
      decText = `还有 ${decisions.dueUnreviewedCount} 条到期决策未回填，回填后再复制复盘材料会更完整。`;
    } else if (decisions.reviewedCount > 0 && decisions.validityRate !== null) {
      decText = `期内回填 ${decisions.reviewedCount} 条决策，当初理由成立率 ${decisions.validityRate}%。`;
    }
  }

  let crossText = '';
  if (crossModule) {
    const parts = [];
    if (crossModule.diet?.hasData && crossModule.diet.hitDays !== null) {
      parts.push(`蛋白达标 ${crossModule.diet.hitDays}/${crossModule.diet.recordedDays} 天`);
    }
    if (crossModule.training?.hasData) {
      parts.push(`训练 ${crossModule.training.count} 次`);
    }
    if (crossModule.career?.hasData && crossModule.career.appliedCount > 0) {
      parts.push(`投递 ${crossModule.career.appliedCount} 家进面 ${crossModule.career.interviewCount} 家`);
    }
    if (parts.length >= 2) {
      crossText = `同期联动：${parts.join('，')}。`;
    }
  }

  return { focus: focusText, decisions: decText, crossModule: crossText };
}

/**
 * 构建完整阶段复盘汇总结构
 * @param {{
 *   periodStart: string,
 *   periodEnd: string,
 *   periodLabel?: string,
 *   focusSessions?: Array<Record<string, any>>,
 *   decisions?: Array<Record<string, any>>,
 *   notes?: Array<Record<string, any>>,
 *   meals?: Array<Record<string, any>>,
 *   bodyMetrics?: Array<Record<string, any>>,
 *   trainingDays?: Array<Record<string, any>>,
 *   applications?: Array<Record<string, any>>,
 *   settings?: Record<string, any>,
 * }} input
 */
// 每天取训练端最后一次称重；跨周按自然周拆分，不补未称重的日期。
export function gymWeightWeeks(weights=[],start,end) {
  const daily=new Map();
  for (const w of weights || []) {
    if (w.date<start || w.date>end || !Number.isFinite(w.kg)) continue;
    if (!daily.has(w.date) || (daily.get(w.date).t || 0)<=(w.t || 0)) daily.set(w.date,w);
  }
  const weeks=new Map();
  for (const d of [...daily.keys()].sort()) {
    const monday=mondayOf(d);
    if (!weeks.has(monday)) weeks.set(monday,[]);
    weeks.get(monday).push(daily.get(d).kg);
  }
  return [...weeks].map(([d,values])=>{
    const avg=values.reduce((a,b)=>a+b,0)/values.length;
    const delta=Number((values.at(-1)-values[0]).toFixed(2));
    return (d<start?start:d)+' 至 '+(addDaysKey(d,6)>end?end:addDaysKey(d,6))+
      '：周平均 '+Number(avg.toFixed(2))+' kg（'+values.length+' 个称重日），'+
      (values.length>1?'首末变化量 '+(delta>0?'+':'')+delta+' kg':'缺少第二个称重日，无法计算变化量');
  }).join('；') || '缺少 openGym 称重记录';
}

/**
 * 汇总周期内的「计划与达成」（纯函数，只依赖 src/core/plan-pack.js 与 src/core/gym.js）：
 * - 计划包目标：作息、步数下限、每周体重变化区间、关键日期、重点（绝不读取或输出计划包里的训练日程）
 * - 睡眠达成率与有数据的天数
 * - 步数平均与达成天数（含总有数据天数）
 * - 计划训练次数（按 openGym）与实际训练次数
 * - 没有计划包或没有数据时明确说明缺什么
 */
export function summarizePlanAdherence({
  planPacks = [],
  sleepLogs = [],
  bodyMetrics = [],
  gymState = null,
  startKey,
  endKey,
  actualEndKey = endKey,
  today,
} = {}) {
  const records = Array.isArray(planPacks) ? planPacks : [];
  const rawSleeps = Array.isArray(sleepLogs) ? sleepLogs : [];
  const rawMetrics = Array.isArray(bodyMetrics) ? bodyMetrics : [];
  const validRange = isValidDateKey(startKey) && isValidDateKey(endKey) && startKey <= endKey;
  const refToday = isValidDateKey(today) ? today : shanghaiDateKey();
  const effectiveActualEnd =
    validRange && isValidDateKey(actualEndKey) && actualEndKey < endKey
      ? actualEndKey < startKey
        ? ''
        : actualEndKey
      : endKey;

  const clockRe = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  const sleepsInWindow =
    validRange && effectiveActualEnd
      ? rawSleeps.filter((r) => r && isValidDateKey(r.date) && r.date >= startKey && r.date <= effectiveActualEnd)
      : [];
  const metricsInWindow =
    validRange && effectiveActualEnd
      ? rawMetrics.filter((r) => r && isValidDateKey(r.date) && r.date >= startKey && r.date <= effectiveActualEnd)
      : [];

  const stats = validRange
    ? planReviewStats({
        records,
        sleepLogs: sleepsInWindow,
        bodyMetrics: metricsInWindow,
        startKey,
        endKey,
        gymState,
        today: refToday,
      })
    : {
        targetsText: '没有计划',
        sleepRate: null,
        sleepDays: 0,
        stepsAvg: null,
        stepsAchievedDays: 0,
        stepsDays: 0,
        plannedTrainingCount: null,
      };

  const keys = [];
  if (validRange) {
    for (let d = startKey; d <= endKey; d = addDays(d, 1)) keys.push(d);
  }

  let coveredDays = 0;
  const activePackMap = new Map();
  const sleepRuns = [];

  for (const d of keys) {
    const rec = activePackForDate(records, d);
    if (!rec?.pack) continue;
    coveredDays += 1;
    const packKey = rec.id || `${rec.packVersion || ''}/${rec.importedAt || ''}/${activePackMap.size}`;
    if (!activePackMap.has(packKey)) activePackMap.set(packKey, rec.pack);

    const seg = Array.isArray(rec.pack.sleepRamp)
      ? rec.pack.sleepRamp.find((s) => d >= s.from && d <= s.to)
      : null;
    const label = seg
      ? `${seg.bed} 上床 / ${seg.wake} 起床${seg.note ? `（${seg.note}）` : ''}`
      : '未设该日作息';
    const prevRun = sleepRuns.at(-1);
    if (prevRun && prevRun.label === label && addDays(prevRun.to, 1) === d) {
      prevRun.to = d;
    } else {
      sleepRuns.push({ from: d, to: d, label });
    }
  }

  const hasPlan = coveredDays > 0;
  let targetsText;
  if (!hasPlan) {
    targetsText = records.length === 0 ? '缺少计划包（尚未导入计划包）' : '缺少覆盖本周期的生效计划包';
  } else {
    const sameYear = startKey.slice(0, 4) === endKey.slice(0, 4);
    const fmtSpanDate = (k) => (sameYear ? k.slice(5) : k);
    const sleepScheduleText =
      sleepRuns.length === 1
        ? sleepRuns[0].label
        : sleepRuns
            .map((r) =>
              r.from === r.to
                ? `${fmtSpanDate(r.from)} ${r.label}`
                : `${fmtSpanDate(r.from)}–${fmtSpanDate(r.to)} ${r.label}`
            )
            .join('、');

    const stepsSet = new Set();
    const weightSet = new Set();
    const milestoneMap = new Map();
    const focusSet = new Set();

    for (const pack of activePackMap.values()) {
      const stepsMin = pack?.targets?.stepsMin;
      if (Number.isFinite(stepsMin) && stepsMin >= 0) stepsSet.add(`≥ ${stepsMin} 步`);
      const wRange = pack?.targets?.weightWeeklyChangeKg;
      if (Array.isArray(wRange) && wRange.length === 2 && wRange.every(Number.isFinite)) {
        weightSet.add(`${wRange[0]} 至 ${wRange[1]} kg`);
      }
      for (const m of Array.isArray(pack?.milestones) ? pack.milestones : []) {
        if (m?.date && m?.title) {
          milestoneMap.set(`${m.date}|${m.title}`, { date: m.date, title: String(m.title).trim() });
        }
      }
      for (const f of Array.isArray(pack?.focus) ? pack.focus : []) {
        const trimmed = String(f ?? '').trim();
        if (trimmed) focusSet.add(trimmed);
      }
    }

    const sortedMilestones = [...milestoneMap.values()]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((m) => `${m.date} ${m.title}`);

    const stepsPart = stepsSet.size ? [...stepsSet].join(' / ') : '未设步数下限';
    const weightPart = weightSet.size ? [...weightSet].join(' / ') : '未设体重区间';
    const milestonePart = sortedMilestones.length ? sortedMilestones.join('、') : '无关键日期';
    const focusPart = focusSet.size ? [...focusSet].join('、') : '未设重点';
    // 单独成句：挂在「重点」后面的括号里会被读成重点的一部分
    const partialNote =
      coveredDays < keys.length
        ? `；计划包覆盖 ${coveredDays}/${keys.length} 天，其余 ${keys.length - coveredDays} 天缺少生效计划包`
        : '';

    targetsText = `作息 ${sleepScheduleText}；步数下限 ${stepsPart}；每周体重变化 ${weightPart}；关键日期：${milestonePart}；重点：${focusPart}${partialNote}`;
  }

  const validSleepDates = new Set(sleepsInWindow.filter((r) => clockRe.test(r?.sleepTime)).map((r) => r.date));
  const hasAnyNightBedTarget = keys
    .filter((d) => !effectiveActualEnd || d <= effectiveActualEnd)
    .some((d) => {
      const prevDay = addDays(d, -1);
      const prevPack = activePackForDate(records, prevDay)?.pack;
      return Boolean(planForDate(prevPack, prevDay)?.sleep?.bed);
    });

  let sleepText;
  let sleepAchievedDays = 0;
  if (stats.sleepDays > 0 && stats.sleepRate !== null) {
    sleepAchievedDays = Math.round(stats.sleepRate * stats.sleepDays);
    const pct = Math.round(stats.sleepRate * 100);
    sleepText = `达成率 ${pct}%（达成 ${sleepAchievedDays}/${stats.sleepDays} 天，可判定 ${stats.sleepDays} 天）`;
  } else if (!hasPlan && !hasAnyNightBedTarget) {
    sleepText =
      validSleepDates.size > 0
        ? `缺少生效计划包，无法判定睡眠达成（期内有 ${validSleepDates.size} 天睡眠记录）`
        : '缺少生效计划包与睡眠记录';
  } else if (!hasAnyNightBedTarget) {
    sleepText = '缺少前夜生效作息目标，0 天可判定';
  } else {
    sleepText =
      validSleepDates.size > 0
        ? '缺少覆盖作息目标日的睡眠记录（0 天可判定）'
        : '暂无可判定的睡眠记录';
  }

  const validStepDates = new Set(
    metricsInWindow.filter((r) => Number.isFinite(r?.steps) && r.steps >= 0).map((r) => r.date)
  );
  // 今天的步数还在累计：core 记作 running，不进平均和达成天数；单独写一句，免得被写成「缺少步数记录」
  const todayInWindow = Boolean(
    validRange && effectiveActualEnd && refToday >= startKey && refToday <= effectiveActualEnd
  );
  const todayDay = todayInWindow
    ? lastDaysAdherence({ records, sleepLogs: [], bodyMetrics: metricsInWindow, endKey: refToday, today: refToday }).days.at(-1)
    : null;
  const runningNote =
    todayDay?.steps?.status === 'running' ? `今天 ${todayDay.stepsValue} 步还没走完，不计入` : '';
  let stepsText;
  if (stats.stepsDays > 0 && stats.stepsAvg !== null) {
    const avg = Math.round(stats.stepsAvg);
    stepsText = `平均 ${avg} 步，达成 ${stats.stepsAchievedDays}/${stats.stepsDays} 天（可判定 ${stats.stepsDays} 天）${runningNote ? `；${runningNote}` : ''}`;
  } else if (runningNote) {
    const otherStepDays = [...validStepDates].filter((d) => d !== refToday).length;
    stepsText = `${runningNote}；其余天${otherStepDays > 0 ? '缺少计划覆盖日的步数记录' : '没有步数记录'}（0 天可判定）`;
  } else if (!hasPlan) {
    stepsText =
      validStepDates.size > 0
        ? `缺少生效计划包，无法判定步数达成（期内有 ${validStepDates.size} 天步数记录）`
        : '缺少生效计划包与步数记录';
  } else {
    stepsText =
      validStepDates.size > 0
        ? '缺少计划覆盖日的步数记录（0 天可判定）'
        : '暂无可判定的步数记录';
  }

  const gymAvailable = hasGymData(gymState);
  const actualTrainingCount =
    gymAvailable || stats.plannedTrainingCount !== null
      ? completedWorkouts(gymState).filter(
          (w) => validRange && effectiveActualEnd && w.date >= startKey && w.date <= effectiveActualEnd
        ).length
      : null;

  let trainingText;
  if (stats.plannedTrainingCount !== null) {
    trainingText = `计划 ${stats.plannedTrainingCount} 次（按 openGym），实际 ${actualTrainingCount ?? 0} 次`;
    if (startKey <= refToday && refToday <= effectiveActualEnd && !isDoneOn(gymState, refToday)) {
      const todayCount = plannedTrainingCount(gymState, refToday, refToday, refToday);
      if (todayCount) trainingText += `；其中今天 ${todayCount} 次还没练`;
    }
  } else if (gymAvailable) {
    trainingText =
      actualTrainingCount > 0
        ? `实际 ${actualTrainingCount} 次；缺少 openGym 训练计划，无法计算计划次数`
        : '缺少 openGym 训练计划（期内实际 0 次）';
  } else {
    trainingText = '缺少 openGym 训练计划与记录';
  }

  const sectionText = [
    `- 计划包目标：${targetsText}`,
    `- 睡眠达成：${sleepText}`,
    `- 步数达成：${stepsText}`,
    `- 训练达成：${trainingText}`,
  ].join('\n');

  return {
    hasPlan,
    coveredDays,
    totalDays: keys.length,
    sleepRate: stats.sleepRate,
    sleepDays: stats.sleepDays,
    sleepAchievedDays,
    stepsAvg: stats.stepsAvg,
    stepsAchievedDays: stats.stepsAchievedDays,
    stepsDays: stats.stepsDays,
    plannedTrainingCount: stats.plannedTrainingCount,
    actualTrainingCount,
    targetsText,
    sleepText,
    stepsText,
    trainingText,
    sectionText,
  };
}

export function buildFullReviewSummary(input) {
  const { periodStart, periodEnd } = input;
  const days = diffDays(periodEnd, periodStart) + 1;
  const planAdherence = summarizePlanAdherence({
    planPacks: input.planPacks,
    sleepLogs: input.sleepLogs,
    bodyMetrics: input.bodyMetrics,
    gymState: input.gymState,
    startKey: periodStart,
    endKey: periodEnd,
    today: input.today,
  });
  const base = {
    periodStart,
    periodEnd,
    days,
    periodLabel: input.periodLabel || `${formatDateRangeCN(periodStart, periodEnd)}（${days} 天）`,
    focus: summarizeFocusInPeriod(input.focusSessions, periodStart, periodEnd),
    decisions: summarizeDecisionsInPeriod(input.decisions, periodStart, periodEnd),
    notes: summarizeNotesInPeriod(input.notes, periodStart, periodEnd),
    gymWeight: gymWeightWeeks(input.gymWeights,periodStart,periodEnd),
    sideText: sideSummary(input.sidePosts,periodStart,periodEnd),
    crossModule: summarizeCrossModuleData(input, periodStart, periodEnd),
    planAdherence,
    planSection: planAdherence.sectionText,
  };
  return {
    ...base,
    takeaways: buildReviewTakeaways(base),
  };
}

/**
 * 计算今日页需要展示的成长卡片状态
 * 1) 今天还没写三问时，提示开始专注入口（若有正在进行的专注则优先展示返回入口）
 * 2) 有到期未回填的决策时，展示提醒条目
 * @param {{ focusSessions?: Array<Record<string, any>>, decisions?: Array<Record<string, any>>, today?: string }} params
 */
export function computeTodayNudges(params = {}) {
  const today = params.today && isValidDateKey(params.today) ? params.today : todayKey();
  const sessions = Array.isArray(params.focusSessions) ? params.focusSessions : [];
  const decisions = Array.isArray(params.decisions) ? params.decisions : [];

  const activeSession =
    sessions.find((s) => s.status === 'running' || s.status === 'pending_feedback') || null;
  const todaySessions = sessions.filter(
    (s) => extractRecordDateKey(s, ['date', 'startedAt', 'createdAt']) === today
  );
  const hasTodayThreeQuestions = todaySessions.length > 0;
  const dueDecisions = getDueDecisions(decisions, today);

  return {
    today,
    activeSession,
    hasTodayThreeQuestions,
    showStarterCard: !hasTodayThreeQuestions && !activeSession,
    dueDecisions,
    showDueDecisionCard: dueDecisions.length > 0,
  };
}

/**
 * 构建今日页「专注」行与成长首页顶部结论块的统一口径摘要
 * @param {{ focusSessions?: Array<Record<string, any>>, today?: string, nowMs?: number }} [params={}]
 */
export function buildFocusGlance(params = {}) {
  const today = params.today && isValidDateKey(params.today) ? params.today : todayKey();
  const nowMs = Number.isFinite(params.nowMs) ? params.nowMs : Date.now();
  const focusSessions = Array.isArray(params.focusSessions) ? params.focusSessions : [];
  const nudges = computeTodayNudges({ focusSessions, decisions: [], today });
  const candidates = getContinuationCandidates(focusSessions, 1);

  if (nudges.activeSession) {
    const session = nudges.activeSession;
    const timer = calcTimerState(session, nowMs);
    const isPending = session.status === 'pending_feedback' || timer.isExpired;
    if (isPending) {
      return {
        cardId: 'growth-active-focus',
        group: 'now',
        priority: 14,
        cardTitle: '专注已到点 · 待记反馈',
        glance: {
          label: '专注',
          value: '到点了，记一下反馈',
          detail: session.mainTask,
          state: 'alert',
          action: { text: '去记录', path: '/growth', variant: 'primary' },
        },
        conclusion: {
          scope: '今天',
          headline: '到点了，记一下反馈',
          tone: 'warning',
          detail: session.mainTask,
        },
      };
    }
    const eta = formatExpectedEndTime(session);
    return {
      cardId: 'growth-active-focus',
      group: 'now',
      priority: 14,
      cardTitle: '专注正在进行',
      glance: {
        label: '专注',
        value: session.mainTask,
        detail: eta ? `进行中 · 预计 ${eta} 结束` : `进行中 · ${session.plannedMinutes} 分钟`,
        state: 'todo',
        progress: timer.progressRatio,
        stateText: '进行中',
        action: { text: '查看', path: '/growth', variant: 'tinted' },
      },
      conclusion: {
        scope: '专注进行中',
        headline: session.mainTask,
        tone: '',
        detail: eta ? `预计 ${eta} 结束 · 共 ${session.plannedMinutes} 分钟` : `共 ${session.plannedMinutes} 分钟`,
      },
    };
  }

  if (nudges.showStarterCard) {
    const detail = candidates[0] ? `接着做：${candidates[0].mainTask}` : '用三问拆出 5 分钟第一步';
    return {
      cardId: 'growth-today-starter',
      group: 'today',
      priority: 40,
      cardTitle: '开始一次专注',
      glance: {
        label: '专注',
        value: '开始一次专注',
        detail,
        state: 'idle',
        stateText: '选做',
        action: { text: '开始', path: '/growth', variant: 'tinted' },
      },
      conclusion: {
        scope: '今天',
        headline: '还没开始专注',
        tone: '',
        detail,
      },
    };
  }

  const todays = focusSessions.filter(
    (s) => s.status === 'finished' && extractRecordDateKey(s, ['date', 'startedAt', 'createdAt']) === today
  );
  const minutes = todays.reduce((sum, s) => sum + (Number(s.actualMinutes) || 0), 0);
  const last = todays.at(-1);
  const headline = minutes > 0 ? `今天专注了 ${minutes} 分钟` : '今天专注过了';
  return {
    cardId: 'growth-today-focus',
    group: 'today',
    priority: 40,
    cardTitle: '今天的专注',
    glance: {
      label: '专注',
      value: headline,
      detail: last?.mainTask || '',
      state: 'done',
      path: '/growth',
    },
    conclusion: {
      scope: '今天',
      headline,
      tone: 'success',
      detail: last?.mainTask ? `最近：${last.mainTask}` : '',
    },
  };
}
