/**
 * 身体与训练模块纯计算逻辑（零 DOM 依赖，供页面与 node:test 单元测试共用）
 * 覆盖：
 * 1. 体重与体成分校验（含字段级错误映射）、按日聚合、7 日移动平均线、近 7 天 vs 前 7 天均值对比、一句话结论、单项微趋势、体成分记录筛选
 * 2. 补剂规则校验、每天/隔天（含跨月跨年）/仅训练日/每周几判定、单列频率文案与完整规则文案、今日待吃排序与打勾归并
 * 3. 分化训练计划、暂停训练状态、今日训练状态判定、本周训练次数统计、OpenGym 链接校验
 * 4. 称重日提醒判定
 * 5. 睡眠时长（含跨午夜）、近 7 天平均时长、跨午夜平均入睡时间、默认时间建议与同日记录查找
 */
import {
  addDays,
  isValidDateKey,
  recentDateKeys,
  startOfWeekKey,
  weekdayIndex,
  weekdayLabel,
} from '../../core/date.js';
import {
  TIMING_MAP,
  calcSleepDurationMinutes,
  formatDisplayDate,
  isValidTimeHHMM,
} from '../../core/body-stats.js';

// 补剂与睡眠统计的公共部分在 core/body-stats.js（成长模块的每周回顾也要用）；这里照旧转发，身体页的引用不用改
export {
  SUPPLEMENT_TIMINGS,
  WEEKDAY_ITEMS,
  calcAverageBedtime,
  calcRecentSleepStats,
  calcSleepDurationMinutes,
  formatDisplayDate,
  formatDurationCN,
  formatSupplementFreq,
  formatSupplementRule,
  getSupplementTimingLabel,
  getTodaySupplements,
  isSupplementDueOnDate,
  isValidTimeHHMM,
} from '../../core/body-stats.js';

/**
 * 体成分 5 项数值指标定义
 */
export const BODY_METRIC_SPECS = Object.freeze([
  { key: 'weight', label: '体重', unit: 'kg', min: 20, max: 300, step: '0.1', decimals: 1, placeholder: '如 70.5' },
  { key: 'bodyFat', label: '体脂率', unit: '%', min: 2, max: 70, step: '0.1', decimals: 1, placeholder: '如 18.5' },
  { key: 'skeletalMuscle', label: '骨骼肌量', unit: 'kg', min: 5, max: 120, step: '0.1', decimals: 1, placeholder: '如 32.4' },
  { key: 'visceralFat', label: '内脏脂肪', unit: '级', min: 1, max: 50, step: '0.5', decimals: 1, placeholder: '如 6' },
  { key: 'waist', label: '腰围', unit: 'cm', min: 35, max: 200, step: '0.1', decimals: 1, placeholder: '如 78.0' },
]);

export const BODY_METRIC_KEYS = Object.freeze(BODY_METRIC_SPECS.map((s) => s.key));

/** 除体重外的体成分与围度字段键名 */
export const BODY_COMP_NON_WEIGHT_KEYS = Object.freeze([
  'bodyFat',
  'skeletalMuscle',
  'visceralFat',
  'waist',
]);

/**
 * 补剂频率规则
 */
export const SUPPLEMENT_FREQ_TYPES = Object.freeze([
  { value: 'daily', label: '每天' },
  { value: 'everyOtherDay', label: '隔天' },
  { value: 'trainingDay', label: '仅训练日' },
  { value: 'weekdays', label: '每周几' },
]);

const FREQ_TYPE_SET = new Set(SUPPLEMENT_FREQ_TYPES.map((f) => f.value));

function roundTo(val, decimals = 2) {
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
}

/**
 * 格式化图表横轴日期标签（统一如 "25日"）
 * @param {string} dateKey
 * @returns {string}
 */
export function formatDayAxisLabel(dateKey) {
  if (!isValidDateKey(dateKey)) return '';
  return `${Number(dateKey.slice(8))}日`;
}

/**
 * 解析可选数值输入：空串 / null / undefined 返回 null；非法数字返回 NaN
 * @param {unknown} raw
 * @returns {number | null}
 */
export function parseOptionalNumber(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : Number.NaN;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const normalized = trimmed.replace(/[，,。]/g, '.');
    const num = Number(normalized);
    return Number.isFinite(num) ? num : Number.NaN;
  }
  return Number.NaN;
}

/**
 * 格式化数值展示（默认保留 1 位小数）
 * @param {number | null | undefined} val
 * @param {number} [decimals=1]
 * @returns {string}
 */
export function formatMetricNumber(val, decimals = 1) {
  if (typeof val !== 'number' || !Number.isFinite(val)) return '未知';
  return val.toFixed(decimals);
}

/**
 * 按指标定义格式化带单位字符串
 * @param {string} key
 * @param {number | null | undefined} val
 * @returns {string}
 */
export function formatMetricWithUnit(key, val) {
  if (typeof val !== 'number' || !Number.isFinite(val)) return '未填';
  const spec = BODY_METRIC_SPECS.find((s) => s.key === key);
  if (!spec) return String(val);
  if (key === 'visceralFat' && Number.isInteger(val)) {
    return `${val} ${spec.unit}`;
  }
  return `${val.toFixed(spec.decimals)} ${spec.unit}`;
}

/**
 * 校验体成分记录或一步称重输入
 * @param {Record<string, any>} input
 * @param {{ requireWeight?: boolean }} [opts]
 */
export function validateBodyMetricInput(input = {}, opts = {}) {
  const { requireWeight = false } = opts;
  const errors = [];
  const fieldErrors = {};
  const date = typeof input.date === 'string' ? input.date.trim() : '';
  if (!isValidDateKey(date)) {
    const msg = '请选择有效的记录日期';
    errors.push(msg);
    fieldErrors.date = msg;
  }

  const cleaned = {
    date,
    weight: null,
    bodyFat: null,
    skeletalMuscle: null,
    visceralFat: null,
    waist: null,
    note: typeof input.note === 'string' ? input.note.trim().slice(0, 200) : '',
  };

  let filledMetricCount = 0;

  for (const spec of BODY_METRIC_SPECS) {
    const parsed = parseOptionalNumber(input[spec.key]);
    if (Number.isNaN(parsed)) {
      const msg = `${spec.label}格式不正确`;
      errors.push(msg);
      fieldErrors[spec.key] = msg;
      continue;
    }
    if (parsed === null) {
      if (requireWeight && spec.key === 'weight') {
        const msg = '请输入体重数值';
        errors.push(msg);
        fieldErrors.weight = msg;
      }
      continue;
    }
    if (parsed < spec.min || parsed > spec.max) {
      const msg = `${spec.label}需在 ${spec.min}–${spec.max} ${spec.unit} 之间`;
      errors.push(msg);
      fieldErrors[spec.key] = msg;
      continue;
    }
    cleaned[spec.key] = roundTo(parsed, 2);
    filledMetricCount++;
  }

  if (!requireWeight && filledMetricCount === 0 && !cleaned.note) {
    const msg = '请至少填写一项体成分指标或备注';
    errors.push(msg);
    if (!fieldErrors.bodyFat) fieldErrors.bodyFat = msg;
  }

  return {
    ok: errors.length === 0,
    errors,
    fieldErrors,
    cleaned,
  };
}

/**
 * 快速称重记录合并：若当天已有体成分记录，仅更新其体重字段并保留其余体成分与备注
 * @param {Record<string, any> | null | undefined} existingOnDate
 * @param {number} weight
 * @param {string} dateKey
 */
export function mergeQuickWeightRecord(existingOnDate, weight, dateKey) {
  const cleanWeight = roundTo(Number(weight), 2);
  if (existingOnDate && typeof existingOnDate === 'object') {
    return {
      ...existingOnDate,
      date: dateKey,
      weight: cleanWeight,
    };
  }
  return {
    date: dateKey,
    weight: cleanWeight,
    bodyFat: null,
    skeletalMuscle: null,
    visceralFat: null,
    waist: null,
    note: '',
  };
}

/**
 * 判断一条 bodyMetrics 记录是否包含除体重外的体成分字段或备注（用于在体成分卡过滤纯称重记录）
 * @param {Record<string, any> | null | undefined} row
 * @returns {boolean}
 */
export function hasBodyCompositionFields(row) {
  if (!row || typeof row !== 'object') return false;
  for (const key of BODY_COMP_NON_WEIGHT_KEYS) {
    const num = parseOptionalNumber(row[key]);
    if (typeof num === 'number' && Number.isFinite(num)) return true;
  }
  return typeof row.note === 'string' && row.note.trim().length > 0;
}

/**
 * 筛选并按日期降序排列含体成分或备注的记录（排除纯体重记录）
 * @param {Array<Record<string, any>>} records
 * @returns {Array<Record<string, any>>}
 */
export function filterBodyCompositionRecords(records = []) {
  return (records || [])
    .filter((r) => hasBodyCompositionFields(r))
    .slice()
    .sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return (a.updatedAt || '') < (b.updatedAt || '') ? 1 : -1;
    });
}

/**
 * 提取最近一次 InBody / 体成分摘要（至少含一项非体重体成分指标）
 * @param {Array<Record<string, any>>} records
 * @param {string} [refDateKey='']
 */
export function summarizeLatestBodyComposition(records = [], refDateKey = '') {
  const dailyMap = aggregateDailyMetrics(records);
  const dates = Array.from(dailyMap.keys()).sort();
  for (let i = dates.length - 1; i >= 0; i--) {
    const row = dailyMap.get(dates[i]);
    const parts = [];
    for (const key of BODY_COMP_NON_WEIGHT_KEYS) {
      const spec = BODY_METRIC_SPECS.find((s) => s.key === key);
      const val = row?.[key];
      if (spec && typeof val === 'number' && Number.isFinite(val)) {
        parts.push(`${spec.label} ${formatMetricWithUnit(key, val)}`);
      }
    }
    if (parts.length > 0) {
      return {
        date: row.date,
        dateText: formatDisplayDate(row.date, refDateKey, { relative: true }),
        summaryText: parts.join(' · '),
      };
    }
  }
  return null;
}

/**
 * 将多条 bodyMetrics 记录按日期聚合为单日最新有效指标映射
 * 同一天若有多条记录（如上午快速称重、下午测 InBody），按时间戳升序合并非空字段
 * @param {Array<Record<string, any>>} records
 * @returns {Map<string, Record<string, any>>}
 */
export function aggregateDailyMetrics(records = []) {
  const valid = (records || [])
    .filter((r) => r && isValidDateKey(r.date))
    .slice()
    .sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      const ta = a.updatedAt || a.createdAt || '';
      const tb = b.updatedAt || b.createdAt || '';
      return ta < tb ? -1 : ta > tb ? 1 : 0;
    });

  const byDate = new Map();
  for (const row of valid) {
    const prev = byDate.get(row.date) || {
      date: row.date,
      weight: null,
      bodyFat: null,
      skeletalMuscle: null,
      visceralFat: null,
      waist: null,
      note: '',
    };
    for (const key of BODY_METRIC_KEYS) {
      const num = parseOptionalNumber(row[key]);
      if (typeof num === 'number' && Number.isFinite(num)) {
        prev[key] = num;
      }
    }
    if (typeof row.note === 'string' && row.note.trim()) {
      prev.note = row.note.trim();
    }
    byDate.set(row.date, prev);
  }
  return byDate;
}

/**
 * 计算给定日期序列上每一天的 7 日移动平均体重（窗口 [d - 6, d] 内有效记录的算术均值）
 * 窗口内无任何体重记录时对应项返回 null
 * @param {Array<Record<string, any>> | Map<string, Record<string, any>>} recordsOrMap
 * @param {string[]} dateKeys
 * @returns {Array<{ date: string, value: number | null }>}
 */
export function calcMovingAverage7(recordsOrMap, dateKeys = []) {
  const dailyMap =
    recordsOrMap instanceof Map ? recordsOrMap : aggregateDailyMetrics(recordsOrMap);

  return dateKeys.map((dateKey) => {
    let sum = 0;
    let count = 0;
    for (let offset = -6; offset <= 0; offset++) {
      const k = addDays(dateKey, offset);
      const dayObj = dailyMap.get(k);
      if (dayObj && typeof dayObj.weight === 'number' && Number.isFinite(dayObj.weight)) {
        sum += dayObj.weight;
        count++;
      }
    }
    return {
      date: dateKey,
      value: count > 0 ? roundTo(sum / count, 2) : null,
    };
  });
}

/**
 * 构建 30 天 / 90 天体重趋势折线与 7 日移动均线序列
 * @param {Array<Record<string, any>>} records
 * @param {number} days
 * @param {string} endDateKey
 */
export function buildWeightTrendSeries(records = [], days = 30, endDateKey) {
  const dailyMap = aggregateDailyMetrics(records);
  const dateKeys = recentDateKeys(days, endDateKey);
  const maList = calcMovingAverage7(dailyMap, dateKeys);

  const points = dateKeys.map((dk) => {
    const item = dailyMap.get(dk);
    return {
      date: dk,
      label: formatDayAxisLabel(dk),
      value: item && typeof item.weight === 'number' ? item.weight : null,
    };
  });

  const maPoints = maList.map((m) => ({
    date: m.date,
    value: m.value,
  }));

  // 查找全局最近一次有效体重记录
  let latestWeight = null;
  let latestDate = null;
  for (const [dk, item] of dailyMap.entries()) {
    if (typeof item.weight === 'number' && Number.isFinite(item.weight)) {
      if (!latestDate || dk >= latestDate) {
        latestDate = dk;
        latestWeight = item.weight;
      }
    }
  }

  return {
    points,
    maPoints,
    latestWeight,
    latestDate,
  };
}

/**
 * 计算「近 7 天均值 vs 前 7 天均值」体重变化
 * 近 7 天：[endDateKey - 6, endDateKey]
 * 前 7 天：[endDateKey - 13, endDateKey - 7]
 * @param {Array<Record<string, any>>} records
 * @param {string} endDateKey
 */
export function calcSevenDayComparison(records = [], endDateKey) {
  const dailyMap = aggregateDailyMetrics(records);
  const recentKeys = recentDateKeys(7, endDateKey);
  const prevEndKey = addDays(endDateKey, -7);
  const prevKeys = recentDateKeys(7, prevEndKey);

  const recentVals = recentKeys
    .map((k) => dailyMap.get(k)?.weight)
    .filter((v) => typeof v === 'number' && Number.isFinite(v));

  const prevVals = prevKeys
    .map((k) => dailyMap.get(k)?.weight)
    .filter((v) => typeof v === 'number' && Number.isFinite(v));

  const recentAvg =
    recentVals.length > 0
      ? roundTo(recentVals.reduce((s, v) => s + v, 0) / recentVals.length, 2)
      : null;

  const prevAvg =
    prevVals.length > 0
      ? roundTo(prevVals.reduce((s, v) => s + v, 0) / prevVals.length, 2)
      : null;

  const delta =
    recentAvg !== null && prevAvg !== null ? roundTo(recentAvg - prevAvg, 2) : null;

  return {
    recentAvg,
    prevAvg,
    delta,
    recentCount: recentVals.length,
    prevCount: prevVals.length,
    recentRange: [recentKeys[0], recentKeys[recentKeys.length - 1]],
    prevRange: [prevKeys[0], prevKeys[prevKeys.length - 1]],
  };
}

/**
 * 生成体重变化的一句话客观结论（统一保留 1 位小数，不催促）
 * @param {{ recentAvg?: number|null, prevAvg?: number|null, delta?: number|null } | null} cmp7
 * @param {number | null} latestWeight
 * @param {number | null} targetWeight
 * @returns {string}
 */
export function buildWeightConclusion(cmp7, latestWeight = null, targetWeight = null) {
  const parts = [];
  if (cmp7 && typeof cmp7.delta === 'number' && Number.isFinite(cmp7.delta)) {
    const absD = Math.abs(cmp7.delta);
    if (absD < 0.05) {
      parts.push('近 7 天均值与前一周基本持平');
    } else if (cmp7.delta < 0) {
      parts.push(`比前一周轻 ${absD.toFixed(1)} kg`);
    } else {
      parts.push(`比前一周重 ${absD.toFixed(1)} kg`);
    }
  } else if (cmp7 && typeof cmp7.recentAvg === 'number' && Number.isFinite(cmp7.recentAvg)) {
    parts.push(`近 7 天均值 ${cmp7.recentAvg.toFixed(1)} kg`);
  }

  if (
    typeof latestWeight === 'number' &&
    Number.isFinite(latestWeight) &&
    typeof targetWeight === 'number' &&
    Number.isFinite(targetWeight)
  ) {
    const gap = latestWeight - targetWeight;
    if (Math.abs(gap) < 0.05) {
      parts.push(`已达目标 ${targetWeight.toFixed(1)} kg`);
    } else if (gap > 0) {
      parts.push(`离目标还差 ${gap.toFixed(1)} kg`);
    } else {
      parts.push(`低于目标 ${Math.abs(gap).toFixed(1)} kg`);
    }
  }

  return parts.join('，');
}

/**
 * 构建单项体成分指标的小趋势图数据（按有该项记录的日期升序取最近 maxPoints 个点，适应低频 InBody 测量）
 * @param {Array<Record<string, any>>} records
 * @param {string} metricKey
 * @param {number} [maxPoints=12]
 */
export function buildMetricMiniSeries(records = [], metricKey, maxPoints = 12) {
  const dailyMap = aggregateDailyMetrics(records);
  const allPoints = [];

  for (const [dk, item] of dailyMap.entries()) {
    const val = item[metricKey];
    if (typeof val === 'number' && Number.isFinite(val)) {
      allPoints.push({
        date: dk,
        label: formatDayAxisLabel(dk),
        value: val,
      });
    }
  }

  allPoints.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const points = allPoints.slice(-Math.max(2, maxPoints));
  const latest = points.length > 0 ? points[points.length - 1] : null;
  const prev = points.length >= 2 ? points[points.length - 2] : null;
  const delta = latest && prev ? roundTo(latest.value - prev.value, 2) : null;

  return {
    points,
    totalCount: allPoints.length,
    latestValue: latest ? latest.value : null,
    latestDate: latest ? latest.date : null,
    prevValue: prev ? prev.value : null,
    delta,
  };
}

/**
 * 规范化一周 7 天分化计划对象（键 '1'..'7'）
 * @param {unknown} raw
 * @returns {Record<number, string>}
 */
export function normalizeSplitPlan(raw) {
  const plan = {};
  const src = raw && typeof raw === 'object' ? raw : {};
  for (let d = 1; d <= 7; d++) {
    const val = src[d] ?? src[String(d)] ?? '';
    plan[d] = typeof val === 'string' ? val.trim().slice(0, 40) : '';
  }
  return plan;
}

/**
 * 判断分化计划文本是否代表休息或未安排训练
 * @param {string | null | undefined} text
 * @returns {boolean}
 */
export function isRestSplitText(text) {
  if (typeof text !== 'string') return true;
  const t = text.trim();
  if (!t) return true;
  return /^(休息|休息日|休|无|不练|暂停)$/.test(t);
}

/**
 * 获取指定日期的分化计划描述
 * @param {string} dateKey
 * @param {Record<number, string>} rawSplitPlan
 * @param {boolean} [trainingPaused=false]
 */
export function getTodaySplitInfo(dateKey, rawSplitPlan, trainingPaused = false) {
  const splitPlan = normalizeSplitPlan(rawSplitPlan);
  const wk = weekdayIndex(dateKey);
  const wkName = weekdayLabel(dateKey);
  const rawText = splitPlan[wk] || '';
  const hasAnyPlan = Object.values(splitPlan).some((v) => v.length > 0);
  const paused = Boolean(trainingPaused);
  const isPlannedTraining = !paused && !isRestSplitText(rawText);

  let displayPlan = rawText;
  if (paused) {
    displayPlan = '已暂停训练';
  } else if (!rawText) {
    displayPlan = hasAnyPlan ? '休息' : '未设置分化计划';
  }

  return {
    weekday: wk,
    weekdayName: wkName,
    rawPlan: rawText,
    hasAnyPlan,
    displayPlan,
    isPlannedTraining,
    paused,
  };
}

/**
 * 综合手动标记（今天练了 / 今天没练）与分化计划、暂停状态，判定指定日期是否为训练日
 * 优先级：手动标记「练了」 > 手动标记「没练」 > 暂停训练(false) > 分化计划非休息
 * @param {string} dateKey
 * @param {{
 *   trainingRecords?: Array<Record<string, any>>,
 *   restOverrideDates?: string[],
 *   splitPlan?: Record<number, string>,
 *   trainingPaused?: boolean,
 * }} [ctxData]
 */
export function resolveDayTrainingStatus(dateKey, ctxData = {}) {
  const {
    trainingRecords = [],
    restOverrideDates = [],
    splitPlan = {},
    trainingPaused = false,
  } = ctxData;

  const splitInfo = getTodaySplitInfo(dateKey, splitPlan, trainingPaused);
  const dayRows = (trainingRecords || []).filter((r) => r && r.date === dateKey);
  const hasTrainedRecord = dayRows.some((r) => r.trained !== false && r.status !== 'rest');
  const hasRestRecord =
    (Array.isArray(restOverrideDates) && restOverrideDates.includes(dateKey)) ||
    dayRows.some((r) => r.trained === false || r.status === 'rest');

  if (hasTrainedRecord) {
    return {
      mark: 'trained',
      isTrainingDay: true,
      splitInfo,
    };
  }

  if (hasRestRecord) {
    return {
      mark: 'rest',
      isTrainingDay: false,
      splitInfo,
    };
  }

  return {
    mark: 'unmarked',
    isTrainingDay: splitInfo.isPlannedTraining,
    splitInfo,
  };
}

/**
 * 统计指定日期所在自然周（周一至周日）的训练次数
 * @param {Array<Record<string, any>>} trainingRecords
 * @param {string} refDateKey
 */
export function countWeeklyTrainingDays(trainingRecords = [], refDateKey) {
  const weekStart = startOfWeekKey(refDateKey);
  const weekEnd = addDays(weekStart, 6);
  const trainedSet = new Set();

  for (const row of trainingRecords || []) {
    if (!row || !isValidDateKey(row.date)) continue;
    if (row.trained === false || row.status === 'rest') continue;
    if (row.date >= weekStart && row.date <= weekEnd) {
      trainedSet.add(row.date);
    }
  }

  const trainedDates = Array.from(trainedSet).sort();
  return {
    weekStart,
    weekEnd,
    count: trainedDates.length,
    trainedDates,
  };
}

/**
 * 统计一周分化计划中设定的计划训练天数
 * @param {Record<number, string>} rawSplitPlan
 * @returns {number}
 */
export function countPlannedSplitDays(rawSplitPlan) {
  const plan = normalizeSplitPlan(rawSplitPlan);
  let count = 0;
  for (let d = 1; d <= 7; d++) {
    if (!isRestSplitText(plan[d])) count++;
  }
  return count;
}

/**
 * 校验并规范化 OpenGym 跳转链接（禁止危险伪协议）
 * @param {unknown} rawUrl
 */
export function normalizeOpenGymUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return { ok: true, url: '' };
  const trimmed = rawUrl.trim();
  if (!trimmed) return { ok: true, url: '' };

  if (/^(javascript|data|vbscript|file):/i.test(trimmed)) {
    return { ok: false, url: '', error: '不支持该链接协议，请填写有效的网页或应用链接' };
  }

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    return { ok: true, url: trimmed };
  }

  if (/^[\w.-]+\.[a-zA-Z]{2,}(\/.*)?$/.test(trimmed)) {
    return { ok: true, url: `https://${trimmed}` };
  }

  return { ok: false, url: '', error: '请输入合法的链接地址（如 https://...）' };
}

/**
 * 校验补剂表单输入
 * @param {Record<string, any>} input
 * @param {string} [fallbackStartDate]
 */
export function validateSupplementInput(input = {}, fallbackStartDate = '') {
  const errors = [];
  const fieldErrors = {};
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 50) : '';
  const dose = typeof input.dose === 'string' ? input.dose.trim().slice(0, 40) : '';
  const timing = typeof input.timing === 'string' ? input.timing : 'morning';
  const freqType = typeof input.freqType === 'string' ? input.freqType : 'daily';
  const enabled = input.enabled !== undefined ? Boolean(input.enabled) : true;

  if (!name) {
    const msg = '请填写补剂名称';
    errors.push(msg);
    fieldErrors.name = msg;
  }
  if (!dose) {
    const msg = '请填写每次剂量（如 5g、1粒）';
    errors.push(msg);
    fieldErrors.dose = msg;
  }
  if (!TIMING_MAP.has(timing)) {
    const msg = '请选择有效的服用时间';
    errors.push(msg);
    fieldErrors.timing = msg;
  }
  if (!FREQ_TYPE_SET.has(freqType)) {
    const msg = '请选择有效的频率规则';
    errors.push(msg);
    fieldErrors.freqType = msg;
  }

  let startDate = typeof input.startDate === 'string' ? input.startDate.trim() : fallbackStartDate;
  if (freqType === 'everyOtherDay') {
    if (!isValidDateKey(startDate)) {
      const msg = '隔天规则需要有效的起始日期';
      errors.push(msg);
      fieldErrors.startDate = msg;
    }
  } else if (!isValidDateKey(startDate)) {
    startDate = isValidDateKey(fallbackStartDate) ? fallbackStartDate : '';
  }

  let weekdays = [];
  if (Array.isArray(input.weekdays)) {
    weekdays = Array.from(
      new Set(
        input.weekdays
          .map((n) => Number(n))
          .filter((n) => Number.isInteger(n) && n >= 1 && n <= 7)
      )
    ).sort((a, b) => a - b);
  }
  if (freqType === 'weekdays' && weekdays.length === 0) {
    const msg = '请至少选择每周服用的一天';
    errors.push(msg);
    fieldErrors.weekdays = msg;
  }

  return {
    ok: errors.length === 0,
    errors,
    fieldErrors,
    cleaned: {
      name,
      dose,
      timing: TIMING_MAP.has(timing) ? timing : 'morning',
      freqType: FREQ_TYPE_SET.has(freqType) ? freqType : 'daily',
      startDate,
      weekdays,
      enabled,
    },
  };
}

/**
 * 规范化称重日设置
 * 支持 { mode: 'daily' | 'weekdays', weekdays: number[] }
 * @param {unknown} raw
 */
export function normalizeWeighSchedule(raw) {
  if (!raw || raw === 'daily') {
    return { mode: 'daily', weekdays: [1, 2, 3, 4, 5, 6, 7] };
  }
  if (typeof raw === 'object') {
    const mode = raw.mode === 'weekdays' ? 'weekdays' : 'daily';
    const weekdays = Array.isArray(raw.weekdays)
      ? Array.from(
          new Set(
            raw.weekdays
              .map(Number)
              .filter((n) => Number.isInteger(n) && n >= 1 && n <= 7)
          )
        ).sort((a, b) => a - b)
      : [1];
    return {
      mode,
      weekdays: weekdays.length > 0 ? weekdays : [1],
    };
  }
  return { mode: 'daily', weekdays: [1, 2, 3, 4, 5, 6, 7] };
}

/**
 * 判断指定日期是否为设定的称重日
 * @param {string} dateKey
 * @param {unknown} rawSchedule
 * @returns {boolean}
 */
export function isWeighDay(dateKey, rawSchedule) {
  if (!isValidDateKey(dateKey)) return false;
  const sched = normalizeWeighSchedule(rawSchedule);
  if (sched.mode === 'daily') return true;
  const wk = weekdayIndex(dateKey);
  return sched.weekdays.includes(wk);
}

/**
 * 从已有睡眠记录中提取最近一晚的入睡与起床时间作为默认值（无历史记录时返回空串，绝不编造个人数据）
 * @param {Array<Record<string, any>>} sleepLogs
 * @returns {{ sleepTime: string, wakeTime: string, fromDate: string | null }}
 */
export function getSuggestedSleepTimes(sleepLogs = []) {
  const valid = (sleepLogs || [])
    .filter((r) => r && isValidDateKey(r.date) && isValidTimeHHMM(r.sleepTime) && isValidTimeHHMM(r.wakeTime))
    .slice()
    .sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return (a.updatedAt || '') < (b.updatedAt || '') ? 1 : -1;
    });
  if (valid.length === 0) {
    return { sleepTime: '', wakeTime: '', fromDate: null };
  }
  const latest = valid[0];
  return {
    sleepTime: latest.sleepTime.trim(),
    wakeTime: latest.wakeTime.trim(),
    fromDate: latest.date,
  };
}

/**
 * 按起床日期查找已有睡眠记录（同日多条时取最新修改的一条）
 * @param {Array<Record<string, any>>} sleepLogs
 * @param {string} dateKey
 * @returns {Record<string, any> | null}
 */
export function findSleepLogByDate(sleepLogs = [], dateKey) {
  if (!isValidDateKey(dateKey)) return null;
  const matched = (sleepLogs || [])
    .filter((r) => r && r.date === dateKey)
    .sort((a, b) => ((a.updatedAt || '') < (b.updatedAt || '') ? 1 : -1));
  return matched[0] || null;
}

/** 新建用独立主键，编辑保留旧主键；每个起床日期只允许一晚。 */
export function saveSleepRecord(db, existing, values) {
  return db.putComputed('sleepLogs', (rows) => {
    if (rows.some((row) => row.id !== existing?.id)) {
      throw new Error('该起床日期已有睡眠记录，请编辑已有记录。');
    }
    return { ...existing, ...values, id: existing?.id };
  }, { index: 'date', value: values.date });
}

export function validateSleepInput(input = {}) {
  const errors = [];
  const fieldErrors = {};
  const date = typeof input.date === 'string' ? input.date.trim() : '';
  const sleepTime = typeof input.sleepTime === 'string' ? input.sleepTime.trim() : '';
  const wakeTime = typeof input.wakeTime === 'string' ? input.wakeTime.trim() : '';

  if (!isValidDateKey(date)) {
    const msg = '请选择有效的起床日期';
    errors.push(msg);
    fieldErrors.date = msg;
  }
  if (!isValidTimeHHMM(sleepTime)) {
    const msg = '请填写有效的入睡时间（如 23:30）';
    errors.push(msg);
    fieldErrors.sleepTime = msg;
  }
  if (!isValidTimeHHMM(wakeTime)) {
    const msg = '请填写有效的起床时间（如 07:30）';
    errors.push(msg);
    fieldErrors.wakeTime = msg;
  }

  let durationMinutes = null;
  if (isValidTimeHHMM(sleepTime) && isValidTimeHHMM(wakeTime)) {
    durationMinutes = calcSleepDurationMinutes(sleepTime, wakeTime);
    if (durationMinutes === null) {
      const msg = '入睡时间与起床时间不能相同';
      errors.push(msg);
      fieldErrors.wakeTime = msg;
    } else if (durationMinutes > 20 * 60) {
      const msg = '单次睡眠时长超过 20 小时，请核对入睡与起床时间';
      errors.push(msg);
      fieldErrors.wakeTime = msg;
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    fieldErrors,
    cleaned: {
      date,
      sleepTime,
      wakeTime,
      durationMinutes,
    },
  };
}
