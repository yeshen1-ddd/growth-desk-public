/**
 * 身体记录的公共纯计算（零 DOM 依赖）：补剂「当天要吃哪些」与近几天睡眠统计。
 * 身体页和成长模块的每周回顾共用一份（任务 77 从 modules/body/logic.js 挪来；那里照旧转发这些导出）。
 * 模块之间严禁互相 import，两边都要用的计算只能放在 core。
 */
import { diffDays, formatDateCN, isValidDateKey, recentDateKeys, weekdayIndex } from './date.js';

/**
 * 补剂服用时段（按日常时间先后排序）
 */
export const SUPPLEMENT_TIMINGS = Object.freeze([
  { value: 'morning', label: '早', order: 1 },
  { value: 'noon', label: '中', order: 2 },
  { value: 'intra', label: '练中', order: 3 },
  { value: 'evening', label: '晚', order: 4 },
  { value: 'bedtime', label: '睡前', order: 5 },
]);

export const TIMING_MAP = new Map(SUPPLEMENT_TIMINGS.map((t) => [t.value, t]));

/**
 * 星期选项（中国习惯：周一=1 .. 周日=7）
 */
export const WEEKDAY_ITEMS = Object.freeze([
  { value: 1, label: '周一', short: '一' },
  { value: 2, label: '周二', short: '二' },
  { value: 3, label: '周三', short: '三' },
  { value: 4, label: '周四', short: '四' },
  { value: 5, label: '周五', short: '五' },
  { value: 6, label: '周六', short: '六' },
  { value: 7, label: '周日', short: '日' },
]);

const TIME_HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * 格式化界面展示日期：今天 / 昨天 / 11月25日（跨年带年份），支持可选星期
 * @param {string} dateKey
 * @param {string} [refDateKey='']
 * @param {{ relative?: boolean, withWeekday?: boolean }} [opts]
 * @returns {string}
 */
export function formatDisplayDate(dateKey, refDateKey = '', opts = {}) {
  if (!isValidDateKey(dateKey)) return String(dateKey || '');
  const { relative = false, withWeekday = false } = opts;
  const hasRef = isValidDateKey(refDateKey);
  if (relative && hasRef) {
    const delta = diffDays(dateKey, refDateKey);
    if (delta === 0) return '今天';
    if (delta === -1) return '昨天';
    if (delta === 1) return '明天';
  }
  const withYear = hasRef ? dateKey.slice(0, 4) !== refDateKey.slice(0, 4) : false;
  return formatDateCN(dateKey, { withYear, withWeekday });
}

/**
 * 获取服用时段中文标签
 * @param {string} timing
 * @returns {string}
 */
export function getSupplementTimingLabel(timing) {
  return TIMING_MAP.get(timing)?.label || '早';
}

/**
 * 生成不含服用时段的补剂频率说明（用于已有时段徽标的打勾行，避免重复显示时段）
 * @param {Record<string, any>} supp
 * @param {string} [refDateKey='']
 * @returns {string}
 */
export function formatSupplementFreq(supp = {}, refDateKey = '') {
  if (supp.freqType === 'everyOtherDay') {
    if (isValidDateKey(supp.startDate)) {
      return `隔天（自 ${formatDisplayDate(supp.startDate, refDateKey)} 起）`;
    }
    return '隔天';
  }
  if (supp.freqType === 'trainingDay') {
    return '仅训练日';
  }
  if (supp.freqType === 'weekdays') {
    const shorts = (Array.isArray(supp.weekdays) ? supp.weekdays : [])
      .map((d) => WEEKDAY_ITEMS.find((w) => w.value === Number(d))?.short)
      .filter(Boolean);
    return shorts.length > 0 ? `每周${shorts.join('、')}` : '每周指定日';
  }
  return '每天';
}

/**
 * 生成含时段与频率的补剂完整规则说明（用于补剂管理列表）
 * @param {Record<string, any>} supp
 * @param {string} [refDateKey='']
 * @returns {string}
 */
export function formatSupplementRule(supp = {}, refDateKey = '') {
  const timeText = getSupplementTimingLabel(supp.timing);
  return `${timeText} · ${formatSupplementFreq(supp, refDateKey)}`;
}

/**
 * 判定某项补剂在指定日期是否需要服用
 * - 每天：始终需要
 * - 隔天：以 startDate 为第 0 天基准，diffDays >= 0 且偶数天需要（支持跨月、跨年、闰年）
 * - 仅训练日：当且仅当 isTrainingDay 为 true
 * - 每周几：当天星期序号（周一=1..周日=7）命中 weekdays
 * @param {Record<string, any>} supp
 * @param {string} dateKey
 * @param {{ isTrainingDay?: boolean }} [opts]
 * @returns {boolean}
 */
export function isSupplementDueOnDate(supp, dateKey, opts = {}) {
  if (!supp || supp.enabled === false) return false;
  if (!isValidDateKey(dateKey)) return false;

  const { isTrainingDay = false } = opts;

  switch (supp.freqType) {
    case 'daily':
      return true;

    case 'everyOtherDay': {
      if (!isValidDateKey(supp.startDate)) return false;
      const delta = diffDays(dateKey, supp.startDate);
      return delta >= 0 && delta % 2 === 0;
    }

    case 'trainingDay':
      return Boolean(isTrainingDay);

    case 'weekdays': {
      if (!Array.isArray(supp.weekdays) || supp.weekdays.length === 0) return false;
      const wk = weekdayIndex(dateKey);
      return supp.weekdays.map(Number).includes(wk);
    }

    default:
      return false;
  }
}

/**
 * 生成指定日期「今天要吃」清单，附带已打勾状态并按服用时间排序
 * @param {Array<Record<string, any>>} supplements
 * @param {Array<Record<string, any>>} supplementLogsOnDate
 * @param {string} dateKey
 * @param {{ isTrainingDay?: boolean }} [opts]
 */
export function getTodaySupplements(supplements = [], supplementLogsOnDate = [], dateKey, opts = {}) {
  const takenMap = new Map();
  for (const log of supplementLogsOnDate || []) {
    if (log && log.date === dateKey && log.supplementId && log.taken !== false) {
      takenMap.set(log.supplementId, log);
    }
  }

  const dueItems = (supplements || [])
    .filter((supp) => isSupplementDueOnDate(supp, dateKey, opts))
    .map((supp) => {
      const log = takenMap.get(supp.id) || null;
      const timingSpec = TIMING_MAP.get(supp.timing) || SUPPLEMENT_TIMINGS[0];
      return {
        ...supp,
        timingLabel: timingSpec.label,
        timingOrder: timingSpec.order,
        freqText: formatSupplementFreq(supp, dateKey),
        ruleText: formatSupplementRule(supp, dateKey),
        taken: Boolean(log),
        logId: log ? log.id : `sl_${dateKey}_${supp.id}`,
      };
    });

  dueItems.sort((a, b) => {
    if (a.timingOrder !== b.timingOrder) return a.timingOrder - b.timingOrder;
    return String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN');
  });

  return dueItems;
}

/**
 * 校验 HH:MM 24 小时时间格式
 * @param {unknown} str
 * @returns {boolean}
 */
export function isValidTimeHHMM(str) {
  return typeof str === 'string' && TIME_HHMM_RE.test(str.trim());
}

/**
 * 计算单次睡眠时长（分钟），自动处理跨午夜情况
 * @param {string} sleepTime
 * @param {string} wakeTime
 * @returns {number | null}
 */
export function calcSleepDurationMinutes(sleepTime, wakeTime) {
  if (!isValidTimeHHMM(sleepTime) || !isValidTimeHHMM(wakeTime)) return null;
  const [sh, sm] = sleepTime.trim().split(':').map(Number);
  const [wh, wm] = wakeTime.trim().split(':').map(Number);
  const startMin = sh * 60 + sm;
  const endMin = wh * 60 + wm;
  if (startMin === endMin) return null;
  if (endMin > startMin) {
    return endMin - startMin;
  }
  return 24 * 60 - startMin + endMin;
}

/**
 * 将分钟数格式化为中文「X 小时 Y 分」（数字与单位之间空一格，DESIGN 第 3 节）
 * @param {number | null | undefined} minutes
 * @returns {string}
 */
export function formatDurationCN(minutes) {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) {
    return '未知';
  }
  const rounded = Math.round(minutes);
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  if (h === 0) return `${m} 分`;
  if (m === 0) return `${h} 小时`;
  return `${h} 小时 ${m} 分`;
}

/**
 * 计算多个入睡时间（HH:MM）的平均入睡时间，使用正午 12:00 锚点正确处理跨午夜均值
 * @param {string[]} sleepTimes
 * @returns {string | null}
 */
export function calcAverageBedtime(sleepTimes = []) {
  const validOffsets = [];
  for (const t of sleepTimes || []) {
    if (!isValidTimeHHMM(t)) continue;
    const [h, m] = t.trim().split(':').map(Number);
    const total = h * 60 + m;
    const anchored = total < 720 ? total + 1440 : total;
    validOffsets.push(anchored);
  }
  if (validOffsets.length === 0) return null;
  const avg = Math.round(validOffsets.reduce((s, v) => s + v, 0) / validOffsets.length);
  const normalized = ((avg % 1440) + 1440) % 1440;
  const hh = Math.floor(normalized / 60);
  const mm = normalized % 60;
  return `${pad2(hh)}:${pad2(mm)}`;
}

/**
 * 汇总最近 N 天（默认 7 天）的睡眠统计：平均时长与平均入睡时间
 * 同一天存在多条记录时以最新一条为准
 * @param {Array<Record<string, any>>} sleepLogs
 * @param {string} endDateKey
 * @param {number} [days=7]
 */
export function calcRecentSleepStats(sleepLogs = [], endDateKey, days = 7) {
  const windowSet = new Set(recentDateKeys(days, endDateKey));
  const sorted = (sleepLogs || [])
    .filter((r) => r && windowSet.has(r.date))
    .slice()
    .sort((a, b) => {
      const ta = a.updatedAt || a.createdAt || '';
      const tb = b.updatedAt || b.createdAt || '';
      return ta < tb ? -1 : ta > tb ? 1 : 0;
    });

  const byDate = new Map();
  for (const row of sorted) {
    const dur =
      typeof row.durationMinutes === 'number' && Number.isFinite(row.durationMinutes)
        ? row.durationMinutes
        : calcSleepDurationMinutes(row.sleepTime, row.wakeTime);
    if (dur !== null && isValidTimeHHMM(row.sleepTime)) {
      byDate.set(row.date, {
        ...row,
        durationMinutes: dur,
      });
    }
  }

  const items = Array.from(byDate.values());
  if (items.length === 0) {
    return {
      count: 0,
      avgDurationMinutes: null,
      avgDurationText: '暂无记录',
      avgBedtime: null,
    };
  }

  const avgDurationMinutes = Math.round(
    items.reduce((s, r) => s + r.durationMinutes, 0) / items.length
  );
  const avgBedtime = calcAverageBedtime(items.map((r) => r.sleepTime));

  return {
    count: items.length,
    avgDurationMinutes,
    avgDurationText: formatDurationCN(avgDurationMinutes),
    avgBedtime,
  };
}
