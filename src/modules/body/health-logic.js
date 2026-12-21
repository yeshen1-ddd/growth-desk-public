/**
 * 苹果健康导入：纯逻辑（零 DOM 依赖，供界面与 node:test 共用）
 *
 * 数据来自 iPhone「快捷指令」拷贝到剪贴板的纯文本，每行一条样本：
 *   类型|开始时间|结束时间|数值|单位
 * 类型用固定英文键：weight / bodyFat / leanMass / sleep / restingHr / steps。
 * 其中体重（weight）只解析、不导入：体重以 openGym 为准，体重只有一个来源（见 planHealthImport）。
 *
 * 本文件分三块：
 * 1. 解析：日期时间（ISO、斜杠、中文年月日、上午下午、AM/PM）、数值与单位（kg/斤/lb、%/小数）、坏行跳过并计数
 * 2. 汇总：按日取值（体脂率、瘦体重、静息心率取当天最早一条，步数相加）、睡眠按「起床日」合并同夜多段
 * 3. 去重与写入：按「日期 + 来源」对照已有记录，生成「新增 / 更新 / 跳过」计划，再原子写入 bodyMetrics 与 sleepLogs
 *
 * 所有时间都按手机本地墙上时间理解（忽略末尾时区），内部用「墙上时钟秒数」（把本地年月日时分当作 UTC 计算）做加减，
 * 因此不受运行环境时区与夏令时影响。
 */
import { addDays, diffDays, isValidDateKey, todayKey } from '../../core/date.js';
import { calcSleepDurationMinutes, formatDurationCN } from './logic.js';

/** 来源标记：写入记录的 source 字段，也是去重键的一部分 */
export const HEALTH_SOURCE = '苹果健康';

/** 固定的类型键（文档里的顺序） */
export const HEALTH_TYPE_KEYS = Object.freeze(['weight', 'bodyFat', 'leanMass', 'sleep', 'restingHr', 'steps']);

export const HEALTH_LABELS = Object.freeze({
  weight: '体重',
  bodyFat: '体脂率',
  leanMass: '瘦体重',
  sleep: '睡眠',
  restingHr: '静息心率',
  steps: '步数',
});

/** 数值类型的合理范围与舍入位数（体重、体脂率范围与身体模块手动录入一致） */
const NUMERIC_SPECS = Object.freeze({
  weight: { label: '体重', min: 20, max: 300, decimals: 2, unitText: 'kg' },
  bodyFat: { label: '体脂率', min: 2, max: 70, decimals: 2, unitText: '%' },
  leanMass: { label: '瘦体重', min: 10, max: 200, decimals: 2, unitText: 'kg' },
  restingHr: { label: '静息心率', min: 25, max: 220, decimals: 0, unitText: '次/分' },
  steps: { label: '步数', min: 0, max: 200000, decimals: 0, unitText: '步' },
});

/** 类型别名（统一转小写并去掉空格、下划线、连字符后比较） */
const TYPE_ALIASES = new Map();
for (const [canonical, aliases] of Object.entries({
  weight: ['weight', 'bodymass', 'bodyweight', '体重', '身体质量'],
  bodyFat: ['bodyfat', 'bodyfatpercentage', 'bodyfatpct', 'fat', '体脂率', '体脂', '体脂百分比', '体脂肪率'],
  leanMass: ['leanmass', 'leanbodymass', 'lbm', '瘦体重', '去脂体重', '除脂体重'],
  sleep: ['sleep', 'sleepanalysis', '睡眠', '睡眠分析'],
  restingHr: ['restinghr', 'restingheartrate', 'rhr', '静息心率', '安静心率'],
  steps: ['steps', 'step', 'stepcount', '步数', '步'],
})) {
  for (const alias of aliases) TYPE_ALIASES.set(alias, canonical);
}

/**
 * 分来源的步数（类型名归一化后 → 来源），解析后类型仍是 steps，另带 source。
 * 健康 App 显示的步数按时段去过重：手表和手机都记了的时段只算一边。快捷指令按日分组只会把两边直接相加，
 * 只取手表又会漏掉摘表的时段。所以精简快捷指令把手表、手机每小时的步数分开导出，
 * 汇总时每个小时取较大的一边再相加（见 aggregateHealthSamples），结果接近健康 App。
 */
const STEP_SOURCE_ALIASES = new Map([
  ['stepswatch', 'watch'],
  ['watchsteps', 'watch'],
  ['手表步数', 'watch'],
  ['stepsphone', 'phone'],
  ['phonesteps', 'phone'],
  ['stepsiphone', 'phone'],
  ['iphonesteps', 'phone'],
  ['手机步数', 'phone'],
]);

function pad2(n) {
  return String(n).padStart(2, '0');
}

function roundTo(value, decimals) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/** 全角字符转半角、统一各种空白与不可见字符（iOS 会在 AM/PM 前放窄不换行空格 U+202F） */
function normalizeText(raw) {
  return String(raw ?? '')
    .replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\p{Cf}/gu, '') // 零宽字符、方向标记、BOM 等不可见格式字符
    .replace(/\s/g, ' ') // JS 的 \s 已涵盖 NBSP、窄不换行空格（iOS 在 AM/PM 前使用）、全角空格等
    .replace(/[–—]/g, '-');
}

/** 墙上时钟秒数 → 日期键与 HH:MM */
export function wallParts(sec) {
  const d = new Date(sec * 1000);
  return {
    date: `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`,
    time: `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`,
  };
}

function resolveToday(today) {
  return typeof today === 'string' && isValidDateKey(today) ? today : todayKey();
}

/** 缺年份时按今天推断：同一年里比今天晚 2 天以上的日期，视为去年 */
function inferYear(month, day, today) {
  const [ty, tm, td] = today.split('-').map(Number);
  const dayDiff = (Date.UTC(ty, month - 1, day) - Date.UTC(ty, tm - 1, td)) / 86400000;
  return dayDiff > 2 ? ty - 1 : ty;
}

const PERIOD_RE = '上午|下午|中午|晚上|凌晨|早上|早晨|清晨|傍晚|午后|夜间|夜里|夜晚|am|pm|a\\.m\\.|p\\.m\\.';
const TIME_COLON_RE = new RegExp(
  `^(?:(${PERIOD_RE})\\s*)?(\\d{1,2})\\s*:\\s*(\\d{1,2})(?:\\s*:\\s*(\\d{1,2})(?:[.,]\\d+)?)?\\s*(am|pm|a\\.m\\.|p\\.m\\.)?\\s*(?:z|utc|gmt)?\\s*(?:[+-]\\d{1,2}(?::?\\d{2})?)?$`,
  'i'
);
const TIME_CN_RE = new RegExp(
  `^(?:(${PERIOD_RE})\\s*)?(\\d{1,2})\\s*[点時时]\\s*(?:(\\d{1,2})\\s*分?|(半))?\\s*(?:(\\d{1,2})\\s*秒?)?$`,
  'i'
);

/** 按「上午/下午/AM/PM」等时段词把 12 小时制小时数换成 24 小时制 */
function applyPeriod(hour, periodRaw) {
  if (!periodRaw) return hour;
  const period = periodRaw.toLowerCase();
  if (['上午', '早上', '早晨', '清晨', '凌晨', 'am', 'a.m.'].includes(period)) return hour === 12 ? 0 : hour;
  if (period === '中午') return hour === 12 ? 12 : hour <= 4 ? hour + 12 : hour;
  if (['下午', '午后', '傍晚', 'pm', 'p.m.'].includes(period)) return hour < 12 ? hour + 12 : hour;
  // 晚上、夜间等：12 点按午夜处理
  return hour === 12 ? 0 : hour < 12 ? hour + 12 : hour;
}

function parseTimeOfDay(rest) {
  let m = TIME_COLON_RE.exec(rest);
  let hour;
  let minute;
  let second;
  let period;
  if (m) {
    period = m[1] || m[5];
    hour = Number(m[2]);
    minute = Number(m[3]);
    second = m[4] === undefined ? 0 : Number(m[4]);
  } else {
    m = TIME_CN_RE.exec(rest);
    if (!m) return null;
    period = m[1];
    hour = Number(m[2]);
    minute = m[4] ? 30 : m[3] === undefined ? 0 : Number(m[3]);
    second = m[5] === undefined ? 0 : Number(m[5]);
  }
  hour = applyPeriod(hour, period);
  if (hour > 23 || minute > 59 || second > 59) return null;
  return { hour, minute, second };
}

/**
 * 解析一个日期时间文本。
 * @param {string} raw
 * @param {{ today?: string }} [opts] 缺年份时用来推断年份（默认取设备今天）
 * @returns {{ ok: true, date: string, time: string, hasTime: boolean, sec: number } | { ok: false, reason: string }}
 */
export function parseHealthDateTime(raw, opts = {}) {
  const fail = (reason) => ({ ok: false, reason });
  let s = normalizeText(raw)
    .replace(/(?:星期|礼拜|周)[一二三四五六日天]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return fail('为空');

  let year;
  let month;
  let day;
  let rest;
  let m = /^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?\s*(.*)$/.exec(s);
  if (m) {
    year = Number(m[1]);
    month = Number(m[2]);
    day = Number(m[3]);
    rest = m[4];
  } else {
    m = /^(\d{1,2})\s*月\s*(\d{1,2})\s*日?\s*(.*)$/.exec(s);
    if (!m) return fail('日期写法不认识，建议用 2026-12-02 07:10 这样的格式');
    month = Number(m[1]);
    day = Number(m[2]);
    rest = m[3];
    year = inferYear(month, day, resolveToday(opts.today));
  }

  const probe = new Date(Date.UTC(year, month - 1, day));
  if (month < 1 || month > 12 || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    return fail('日期不存在');
  }

  rest = rest.replace(/^(?:t|at|于|的|,)\s*/i, '').trim();
  let hasTime = false;
  let time = { hour: 0, minute: 0, second: 0 };
  if (rest) {
    time = parseTimeOfDay(rest);
    if (!time) return fail(`时间「${rest}」写法不认识`);
    hasTime = true;
  }

  const sec = Date.UTC(year, month - 1, day, time.hour, time.minute, time.second) / 1000;
  const parts = wallParts(sec);
  return { ok: true, date: parts.date, time: parts.time, hasTime, sec };
}

/** 解析宽松数字：支持小数逗号（72,5）、千分位（8,432）、数字内的空格，数字后可跟单位 */
function parseLooseNumber(raw) {
  const s = normalizeText(raw).replace(/。/g, '.').trim();
  const m = /^([+-]?)(\d[\d,\s]*(?:\.\d+)?|\.\d+)\s*(.*)$/.exec(s);
  if (!m) return null;
  let token = m[2].replace(/\s+/g, '');
  if (/^[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/.test(token)) token = token.replace(/,/g, '');
  else if (/^\d+,\d+$/.test(token)) token = token.replace(',', '.');
  else if (token.includes(',')) return null;
  const num = Number(token);
  if (!Number.isFinite(num)) return null;
  return { num: m[1] === '-' ? -num : num, suffix: m[3].trim() };
}

const MASS_UNIT_FACTORS = [
  [/^(kg|kgs|kilogram|kilograms|公斤|千克)$/i, 1],
  [/^(斤|市斤)$/, 0.5],
  [/^(g|gram|grams|克)$/i, 0.001],
  [/^(lb|lbs|pound|pounds|磅)$/i, 0.45359237],
];
const PERCENT_UNIT_RE = /^(%|percent|pct|百分比|百分号)$/i;
const FRACTION_UNIT_RE = /^(fraction|ratio|decimal|小数|比例)$/i;

/** 把一个数值字段与单位列解析为该类型的标准单位（kg / % / 次每分 / 步） */
function parseNumericValue(type, valueRaw, unitRaw) {
  const spec = NUMERIC_SPECS[type];
  const loose = parseLooseNumber(valueRaw);
  if (!loose) return { error: `数值无法识别「${String(valueRaw).trim()}」` };
  const unitText = normalizeText(unitRaw).trim() || loose.suffix;

  let value = loose.num;
  if (type === 'weight' || type === 'leanMass') {
    let factor = 1;
    if (unitText) {
      const hit = MASS_UNIT_FACTORS.find(([re]) => re.test(unitText));
      if (!hit) return { error: `单位「${unitText}」无法换算（${spec.label}请用 kg、公斤、斤、g 或 lb）` };
      factor = hit[1];
    }
    value = value * factor;
  } else if (type === 'bodyFat') {
    if (unitText && !PERCENT_UNIT_RE.test(unitText) && !FRACTION_UNIT_RE.test(unitText)) {
      return { error: `单位「${unitText}」无法识别（体脂率请用 % 或小数）` };
    }
    // 体脂率不可能低于 1%，所以 ≤ 1 的数一定是小数写法（0.185 = 18.5%）
    if (FRACTION_UNIT_RE.test(unitText) || value <= 1) value = value * 100;
  }

  value = roundTo(value, spec.decimals);
  if (!(value >= spec.min && value <= spec.max)) {
    return { error: `${spec.label}需在 ${spec.min}–${spec.max} ${spec.unitText} 之间，这一行是 ${value}` };
  }
  return { value };
}

/** 睡眠阶段归类：asleep（核心/深度/快速动眼/未指定）、inBed（卧床）、awake（清醒） */
function parseSleepStage(valueRaw) {
  const text = normalizeText(valueRaw).trim();
  if (!text) return { stage: 'asleep' };
  if (/^\d+$/.test(text)) {
    // HealthKit 原始编码：0 卧床 1 睡眠（未指定） 2 清醒 3 核心 4 深度 5 快速动眼
    const code = Number(text);
    if (code === 0) return { stage: 'inBed' };
    if (code === 2) return { stage: 'awake' };
    if (code >= 1 && code <= 5) return { stage: 'asleep' };
    return { error: `不认识的睡眠阶段「${text}」` };
  }
  const key = text.toLowerCase().replace(/[\s_\-()（）]/g, '');
  if (key.includes('awake') || key.includes('清醒') || key.includes('醒着')) return { stage: 'awake' };
  if (key.includes('inbed') || key.includes('卧床') || key.includes('在床') || key.includes('床上')) return { stage: 'inBed' };
  if (/(asleep|core|deep|rem|unspecified|sleep|核心|深度|深睡|浅睡|快速动眼|动眼|睡眠|入睡|睡着|未指定)/.test(key)) {
    return { stage: 'asleep' };
  }
  return { error: `不认识的睡眠阶段「${text}」` };
}

function isHeaderLine(fields) {
  const first = fields[0].toLowerCase().replace(/[\s_\-]/g, '');
  return first === '类型' || first === 'type';
}

/**
 * 解析剪贴板文本。
 * @param {string} text
 * @param {{ today?: string }} [opts]
 * @returns {{
 *   samples: Array<{ lineNo: number, type: string, date: string, startSec: number, endSec: number | null, value: number | null, stage: string | null, raw: string, source?: 'watch' | 'phone' }>,
 *   bad: Array<{ lineNo: number, text: string, reason: string }>,
 *   stats: { lines: number, ok: number, bad: number, duplicates: number }
 * }}
 */
export function parseHealthText(text, opts = {}) {
  const today = resolveToday(opts.today);
  const samples = [];
  const bad = [];
  const stats = { lines: 0, ok: 0, bad: 0, duplicates: 0 };
  const seen = new Set();
  if (typeof text !== 'string' || !text.trim()) return { samples, bad, stats };

  const rawLines = text.split(/\r\n|\r|\n|\p{Zl}|\p{Zp}/u);
  rawLines.forEach((rawLine, index) => {
    const lineNo = index + 1;
    const line = normalizeText(rawLine).trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) return;
    const fields = line.split('|').map((f) => f.trim());
    if (fields.length >= 2 && isHeaderLine(fields)) return;

    stats.lines += 1;
    const fail = (reason) => {
      bad.push({ lineNo, text: rawLine.trim().slice(0, 200), reason });
      stats.bad += 1;
    };

    if (fields.length !== 5) {
      fail(`字段数量不对：需要 5 段「类型|开始时间|结束时间|数值|单位」，这一行有 ${fields.length} 段`);
      return;
    }
    const [typeRaw, startRaw, endRaw, valueRaw, unitRaw] = fields;
    const typeKey = typeRaw.toLowerCase().replace(/[\s_\-]/g, '');
    const stepSource = STEP_SOURCE_ALIASES.get(typeKey) ?? null;
    const type = stepSource ? 'steps' : TYPE_ALIASES.get(typeKey);
    if (!type) {
      fail(`不认识的类型「${typeRaw}」，可用：${HEALTH_TYPE_KEYS.join('、')}（步数分手表、手机时用 stepsWatch、stepsPhone）`);
      return;
    }

    const start = parseHealthDateTime(startRaw, { today });
    if (!start.ok) {
      fail(`开始时间无法识别「${startRaw}」：${start.reason}`);
      return;
    }
    if (diffDays(start.date, today) > 1) {
      fail(`日期 ${start.date} 晚于今天，请检查日期格式或年份`);
      return;
    }

    let end = null;
    if (endRaw) {
      const parsedEnd = parseHealthDateTime(endRaw, { today });
      if (parsedEnd.ok) end = parsedEnd;
      else if (type === 'sleep') {
        fail(`结束时间无法识别「${endRaw}」：${parsedEnd.reason}`);
        return;
      }
    }

    const sample = {
      lineNo,
      type,
      date: start.date,
      startSec: start.sec,
      endSec: end ? end.sec : null,
      value: null,
      stage: null,
      raw: rawLine.trim().slice(0, 200),
    };
    if (stepSource) {
      // 分来源的步数按小时对齐手表和手机，没有时分就分不清是哪个小时走的
      if (!start.hasTime) {
        fail('手表、手机分开的步数（stepsWatch、stepsPhone）需要带小时分钟的开始时间');
        return;
      }
      sample.source = stepSource;
    }

    if (type === 'sleep') {
      if (!end) {
        fail('睡眠需要结束时间');
        return;
      }
      if (!start.hasTime || !end.hasTime) {
        fail('睡眠需要带小时分钟的开始和结束时间');
        return;
      }
      if (end.sec < start.sec) {
        fail('结束时间早于开始时间');
        return;
      }
      if (end.sec === start.sec) {
        fail('结束时间必须晚于开始时间');
        return;
      }
      const stage = parseSleepStage(valueRaw);
      if (stage.error) {
        fail(stage.error);
        return;
      }
      sample.stage = stage.stage;
    } else {
      const numeric = parseNumericValue(type, valueRaw, unitRaw);
      if (numeric.error) {
        fail(numeric.error);
        return;
      }
      sample.value = numeric.value;
    }

    // 来源也算进去：同一小时手表、手机恰好步数相同的两行不能被当成重复
    const key = [type, sample.source ?? '', sample.startSec, sample.endSec ?? '', sample.value ?? sample.stage].join('|');
    if (seen.has(key)) {
      stats.duplicates += 1;
      return;
    }
    seen.add(key);
    samples.push(sample);
    stats.ok += 1;
  });

  return { samples, bad, stats };
}

/* ========== 2. 汇总：按日取值，睡眠按起床日合并同夜多段 ========== */

/** 同一夜的相邻两段睡眠最多可断开的时间；超过这个间隔就算两次睡眠（比如午睡） */
const SLEEP_GAP_SEC = 120 * 60;
/** 夜间睡眠至少要睡着这么久（分钟），更短的按小睡忽略 */
const NIGHT_MIN_MINUTES = 120;
/** 一夜从入睡到起床的最长跨度，超过说明数据异常（与手动记录的 20 小时上限一致） */
const NIGHT_MAX_SPAN_SEC = 20 * 3600;

/** 一组区间的并集总长度（秒）：多个来源重叠的部分只算一次，首尾相接的分段不会累积取整误差 */
function unionSeconds(segments) {
  const sorted = segments.map((s) => [s.startSec, s.endSec]).sort((a, b) => a[0] - b[0]);
  let total = 0;
  let curStart = null;
  let curEnd = null;
  for (const [start, end] of sorted) {
    if (curEnd === null || start > curEnd) {
      if (curEnd !== null) total += curEnd - curStart;
      curStart = start;
      curEnd = end;
    } else if (end > curEnd) {
      curEnd = end;
    }
  }
  if (curEnd !== null) total += curEnd - curStart;
  return total;
}

/**
 * 把睡眠分段合并成「一夜一条」，按起床日（最后一段睡着的结束日期）归属。
 * - 间隔不超过 2 小时的分段算同一夜；清醒、卧床分段参与「连成一夜」的判断，但不计入睡着时长
 * - 入睡时间 = 第一段睡着的开始，起床时间 = 最后一段睡着的结束，时长 = 睡着区间的并集
 * - 一夜里没有睡着分段、只有卧床分段时，按卧床区间近似（approx 为 true）
 * - 同一起床日有多段时只保留睡得最久的一段；不足 2 小时的当小睡忽略
 * @param {Array<{ type: string, startSec: number, endSec: number, stage: string }>} sleepSamples
 * @returns {{
 *   nights: Array<{ date: string, sleepTime: string, wakeTime: string, durationMinutes: number, segments: number, approx: boolean }>,
 *   ignored: { short: number, extra: number, awakeOnly: number, unusable: number }
 * }}
 */
export function mergeSleepNights(sleepSamples) {
  const ignored = { short: 0, extra: 0, awakeOnly: 0, unusable: 0 };
  const segs = (sleepSamples || [])
    .filter((s) => s && s.type === 'sleep' && s.endSec > s.startSec)
    .sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);

  const clusters = [];
  for (const seg of segs) {
    const last = clusters[clusters.length - 1];
    if (last && seg.startSec - last.endSec <= SLEEP_GAP_SEC) {
      last.items.push(seg);
      last.endSec = Math.max(last.endSec, seg.endSec);
    } else {
      clusters.push({ items: [seg], endSec: seg.endSec });
    }
  }

  const candidates = [];
  for (const cluster of clusters) {
    const asleep = cluster.items.filter((s) => s.stage === 'asleep');
    const inBed = cluster.items.filter((s) => s.stage === 'inBed');
    const approx = asleep.length === 0 && inBed.length > 0;
    const used = asleep.length > 0 ? asleep : inBed;
    if (used.length === 0) {
      ignored.awakeOnly += 1;
      continue;
    }
    const startSec = Math.min(...used.map((s) => s.startSec));
    const endSec = Math.max(...used.map((s) => s.endSec));
    if (endSec - startSec > NIGHT_MAX_SPAN_SEC) {
      ignored.unusable += 1;
      continue;
    }
    const minutes = Math.round(unionSeconds(used) / 60);
    if (minutes < NIGHT_MIN_MINUTES) {
      ignored.short += 1;
      continue;
    }
    const start = wallParts(startSec);
    const end = wallParts(endSec);
    candidates.push({
      date: end.date,
      sleepTime: start.time,
      wakeTime: end.time,
      durationMinutes: minutes,
      segments: used.length,
      approx,
    });
  }

  const best = new Map();
  for (const candidate of candidates) {
    const current = best.get(candidate.date);
    if (!current) {
      best.set(candidate.date, candidate);
      continue;
    }
    ignored.extra += 1;
    if (candidate.durationMinutes > current.durationMinutes) best.set(candidate.date, candidate);
  }
  const nights = Array.from(best.values()).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { nights, ignored };
}

/**
 * 把样本按本地日期汇总：
 * - 体重、体脂率、瘦体重、静息心率：取当天开始时间最早的一条（通常是晨起第一次），这样同一天重复导入结果稳定
 * - 步数：同一天的各行相加（快捷指令按天分组时每天只有一行）；总数为 0 视为没有数据
 *   分来源的步数（stepsWatch / stepsPhone）按开始时间所在的小时归组，每小时取手表、手机中较大的一边再相加；
 *   同一天有分来源的行时，以它们为准，忽略不分来源的 steps 行
 * - 睡眠：按起床日合并同夜多段
 * @param {Array<Record<string, any>>} samples parseHealthText 的 samples
 * @returns {{ byDate: Record<string, Record<string, any>>, sleepIgnored: { short: number, extra: number, awakeOnly: number, unusable: number } }}
 */
export function aggregateHealthSamples(samples) {
  const byDate = {};
  const day = (date) => {
    if (!byDate[date]) byDate[date] = {};
    return byDate[date];
  };

  const earliest = new Map();
  const stepSums = new Map();
  /** 分来源的步数：日期 → 开始时间所在的小时（0–23）→ { watch, phone } */
  const sourcedSteps = new Map();
  for (const s of samples || []) {
    if (s.type === 'sleep') continue;
    if (s.type === 'steps') {
      if (s.source === 'watch' || s.source === 'phone') {
        const hour = Math.floor((((s.startSec % 86400) + 86400) % 86400) / 3600);
        if (!sourcedSteps.has(s.date)) sourcedSteps.set(s.date, new Map());
        const hours = sourcedSteps.get(s.date);
        const slot = hours.get(hour) || { watch: 0, phone: 0 };
        slot[s.source] += s.value;
        hours.set(hour, slot);
      } else {
        stepSums.set(s.date, (stepSums.get(s.date) || 0) + s.value);
      }
      continue;
    }
    const key = `${s.date}|${s.type}`;
    const prev = earliest.get(key);
    if (!prev || s.startSec < prev.startSec) earliest.set(key, s);
  }
  for (const s of earliest.values()) day(s.date)[s.type] = s.value;
  // 每小时取手表、手机中较大的一边再相加；同一天也有不分来源的 steps 行（新旧快捷指令混用）时，以分来源的为准
  for (const [date, hours] of sourcedSteps) {
    let total = 0;
    for (const slot of hours.values()) total += Math.max(slot.watch, slot.phone);
    stepSums.set(date, total);
  }
  for (const [date, total] of stepSums) {
    if (total > 0) day(date).steps = Math.round(total);
  }

  const { nights, ignored } = mergeSleepNights((samples || []).filter((s) => s.type === 'sleep'));
  for (const night of nights) {
    const { date, ...sleep } = night;
    day(date).sleep = sleep;
  }
  return { byDate, sleepIgnored: ignored };
}

/* ========== 3. 去重与写入：按「日期 + 来源」对照已有记录，生成新增 / 更新 / 跳过计划 ========== */

/**
 * 会写入「身体」体征记录的指标。体重不在其中：体重以 openGym 为准（只有一个来源），
 * 体重行照常解析、计数，但不会进入预览分组，也不会写库。
 */
const METRIC_KEYS = Object.freeze(['bodyFat', 'leanMass', 'restingHr', 'steps']);

/** 界面上说明体重为什么不导入的固定说法（预览里写作「体重以 openGym 为准，已跳过 N 条」） */
export const WEIGHT_NOT_IMPORTED_TEXT = '体重以 openGym 为准';
/** 睡眠「更新」要求新数据比已导入的至少多这么多分钟，避免因几分钟的取整差异反复覆盖 */
const SLEEP_UPDATE_MARGIN_MIN = 5;

/** 写入时发现已经没有需要写的内容（例如另一次确认刚写完），用它中止本条写入 */
class HealthNoop extends Error {}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** 数值的展示文案（带单位）：体重 72.5 kg、体脂率 18.5 %、静息心率 58 次/分、步数 9,102 步 */
export function formatHealthValue(key, value) {
  if (key === 'steps') return `${Math.round(value).toLocaleString('en-US')} 步`;
  if (key === 'restingHr') return `${Math.round(value)} 次/分`;
  // 至少 1 位小数（58 → 58.0），需要时保留到 2 位（72.65）
  const text = value.toFixed(2).replace(/(\.\d)0$/, '$1');
  return key === 'bodyFat' ? `${text} %` : `${text} kg`;
}

/** 睡眠的展示文案：23:40 入睡 → 06:50 起床 · 6 小时 55 分 */
export function formatHealthSleep(sleep) {
  return `${sleep.sleepTime} 入睡 → ${sleep.wakeTime} 起床 · ${formatDurationCN(sleep.durationMinutes)}`;
}

function isHealthRow(row) {
  return Boolean(row) && row.source === HEALTH_SOURCE;
}

/** 来源为苹果健康的记录，按修改时间从旧到新（时间相同保持原顺序） */
function healthRowsAscending(rows) {
  return (rows || [])
    .filter(isHealthRow)
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const ta = a.row.updatedAt || '';
      const tb = b.row.updatedAt || '';
      return ta < tb ? -1 : ta > tb ? 1 : a.index - b.index;
    })
    .map((entry) => entry.row);
}

/** 已导入的某项当前值：步数取各条里最大的，其余取最近修改的那条里有值的 */
function currentHealthValue(rows, key) {
  const values = healthRowsAscending(rows)
    .map((row) => finiteNumber(row[key]))
    .filter((v) => v !== null);
  if (values.length === 0) return null;
  return key === 'steps' ? Math.max(...values) : values[values.length - 1];
}

/** 同日他人（手动）已填的值，只用来提示，不影响去重 */
function manualValue(rows, key) {
  const values = (rows || [])
    .filter((row) => row && !isHealthRow(row))
    .map((row) => finiteNumber(row[key]))
    .filter((v) => v !== null);
  return values.length > 0 ? values[values.length - 1] : null;
}

function sameMetric(key, a, b) {
  return key === 'steps' || key === 'restingHr' ? Math.round(a) === Math.round(b) : Math.abs(a - b) < 0.005;
}

/**
 * 单项数值的去重判定：
 * - 当天没有已导入的值 → 新增
 * - 相同 → 跳过；步数新值更大 → 更新（当天步数会随时间增长）；其余不同的值保留原值
 */
function decideMetric(key, incoming, current) {
  if (current === null) return { status: 'new', reason: '' };
  if (sameMetric(key, incoming, current)) return { status: 'skip', reason: '已导入过' };
  if (key === 'steps') {
    return incoming > current
      ? { status: 'update', reason: `${formatHealthValue(key, current)} → ${formatHealthValue(key, incoming)}` }
      : { status: 'skip', reason: `已有更大的 ${formatHealthValue(key, current)}，保留` };
  }
  return { status: 'skip', reason: `已有 ${formatHealthValue(key, current)}，保留原值` };
}

function storedSleep(row) {
  const duration =
    finiteNumber(row.durationMinutes) ?? calcSleepDurationMinutes(row.sleepTime, row.wakeTime) ?? 0;
  return { sleepTime: row.sleepTime, wakeTime: row.wakeTime, durationMinutes: duration };
}

/**
 * 睡眠的去重判定（每个起床日只允许一条睡眠记录）：
 * - 当天没有记录 → 新增；当天已有手动记录 → 跳过，不动手动数据
 * - 已导入且相同 → 跳过；新数据明显更长（手表后来同步完整）→ 更新；否则保留已有
 */
function decideSleep(rows, incoming) {
  if (!rows || rows.length === 0) return { status: 'new', reason: '' };
  const healthRows = healthRowsAscending(rows);
  if (healthRows.length === 0) return { status: 'skip', reason: '当天已有手动睡眠记录，保留' };
  const target = healthRows[healthRows.length - 1];
  const stored = storedSleep(target);
  if (
    stored.sleepTime === incoming.sleepTime &&
    stored.wakeTime === incoming.wakeTime &&
    stored.durationMinutes === incoming.durationMinutes
  ) {
    return { status: 'skip', reason: '已导入过' };
  }
  if (incoming.durationMinutes > stored.durationMinutes + SLEEP_UPDATE_MARGIN_MIN) {
    return {
      status: 'update',
      reason: `${formatDurationCN(stored.durationMinutes)} → ${formatDurationCN(incoming.durationMinutes)}`,
      target,
    };
  }
  return { status: 'skip', reason: `已有 ${formatHealthSleep(stored)}，保留` };
}

function groupRowsByDate(rows) {
  const map = new Map();
  for (const row of rows || []) {
    if (!row || !isValidDateKey(row.date)) continue;
    if (!map.has(row.date)) map.set(row.date, []);
    map.get(row.date).push(row);
  }
  return map;
}

/**
 * 读取与本次导入相关日期范围（前后各留 1 天，睡眠起床日可能晚于开始日）内的已有记录。
 * @param {{ query: Function }} db
 * @param {{ samples: Array<{ date: string, endSec: number | null }> }} parsed
 */
export async function loadHealthExisting(db, parsed) {
  const samples = parsed?.samples ?? [];
  if (samples.length === 0) return { bodyMetrics: [], sleepLogs: [] };
  const dates = [];
  for (const s of samples) {
    dates.push(s.date);
    if (s.endSec) dates.push(wallParts(s.endSec).date);
  }
  dates.sort();
  const lower = addDays(dates[0], -1);
  const upper = addDays(dates[dates.length - 1], 1);
  const [bodyMetrics, sleepLogs] = await Promise.all([
    db.query('bodyMetrics', { index: 'date', lower, upper }),
    db.query('sleepLogs', { index: 'date', lower, upper }),
  ]);
  return { bodyMetrics, sleepLogs };
}

/**
 * 生成导入计划：按日期（新→旧）分组，每项标明「新增 / 更新 / 跳过」及原因。
 * @param {ReturnType<typeof parseHealthText>} parsed
 * @param {{ bodyMetrics?: any[], sleepLogs?: any[] }} existing 相关日期内已有的记录
 * @returns {{
 *   days: Array<{ date: string, items: Array<{ key: string, label: string, text: string, status: 'new' | 'update' | 'skip', reason: string, hint?: string }> }>,
 *   counts: { new: number, update: number, skip: number },
 *   writable: number,
 *   writes: { bodyMetrics: Array<{ date: string, fields: Record<string, number> }>, sleepLogs: Array<{ date: string, record: { sleepTime: string, wakeTime: string, durationMinutes: number } }> },
 *   bad: Array<{ lineNo: number, text: string, reason: string }>,
 *   stats: { lines: number, ok: number, bad: number, duplicates: number },
 *   ignored: { duplicates: number, short: number, extra: number, awakeOnly: number, unusable: number }
 * }}
 */
export function planHealthImport(parsed, existing = {}) {
  const { byDate, sleepIgnored } = aggregateHealthSamples(parsed?.samples ?? []);
  const metricsByDate = groupRowsByDate(existing.bodyMetrics);
  const sleepByDate = groupRowsByDate(existing.sleepLogs);
  const counts = { new: 0, update: 0, skip: 0 };
  const writes = { bodyMetrics: [], sleepLogs: [] };
  const days = [];

  for (const date of Object.keys(byDate).sort().reverse()) {
    const incoming = byDate[date];
    const metricRows = metricsByDate.get(date) ?? [];
    const itemByKey = {};
    const fields = {};

    for (const key of METRIC_KEYS) {
      const value = incoming[key];
      if (value === undefined) continue;
      const decision = decideMetric(key, value, currentHealthValue(metricRows, key));
      const item = {
        key,
        label: HEALTH_LABELS[key],
        text: formatHealthValue(key, value),
        status: decision.status,
        reason: decision.reason,
      };
      if (decision.status === 'new' && key === 'bodyFat') {
        const manual = manualValue(metricRows, key);
        if (manual !== null) item.hint = `同日已有手动记录 ${formatHealthValue(key, manual)}`;
      }
      if (decision.status !== 'skip') fields[key] = value;
      itemByKey[key] = item;
    }

    if (incoming.sleep) {
      const { sleepTime, wakeTime, durationMinutes, approx } = incoming.sleep;
      const decision = decideSleep(sleepByDate.get(date), incoming.sleep);
      itemByKey.sleep = {
        key: 'sleep',
        label: HEALTH_LABELS.sleep,
        text: formatHealthSleep(incoming.sleep),
        status: decision.status,
        reason: decision.reason,
      };
      if (approx) itemByKey.sleep.hint = '只有卧床记录，按卧床时间估算';
      if (decision.status !== 'skip') writes.sleepLogs.push({ date, record: { sleepTime, wakeTime, durationMinutes } });
    }

    const items = HEALTH_TYPE_KEYS.filter((key) => itemByKey[key]).map((key) => itemByKey[key]);
    if (items.length === 0) continue; // 这一天只有体重行：没有可导入的内容，不单独成组
    for (const item of items) counts[item.status] += 1;
    if (Object.keys(fields).length > 0) writes.bodyMetrics.push({ date, fields });
    days.push({ date, items });
  }

  const stats = parsed?.stats ?? { lines: 0, ok: 0, bad: 0, duplicates: 0 };
  const weightSkipped = (parsed?.samples ?? []).filter((s) => s.type === 'weight').length;
  return {
    days,
    counts,
    writable: counts.new + counts.update,
    writes,
    bad: parsed?.bad ?? [],
    stats,
    ignored: { duplicates: stats.duplicates, weight: weightSkipped, ...sleepIgnored },
  };
}

/**
 * 按计划写入。每一条都在同一个事务里重新读取当天记录并复核，
 * 所以重复点击、两个标签页同时导入也不会写出重复记录；复核发现已无需写入的项计入 skipped。
 * @returns {Promise<{ added: number, updated: number, skipped: number }>}
 */
export async function applyHealthPlan(db, plan) {
  const result = { added: 0, updated: 0, skipped: 0 };

  for (const write of plan?.writes?.bodyMetrics ?? []) {
    const total = Object.keys(write.fields).length;
    let applied = null;
    try {
      await db.putComputed(
        'bodyMetrics',
        (rows) => {
          const changes = {};
          let added = 0;
          let updated = 0;
          for (const [key, value] of Object.entries(write.fields)) {
            const decision = decideMetric(key, value, currentHealthValue(rows, key));
            if (decision.status === 'skip') continue;
            changes[key] = value;
            if (decision.status === 'new') added += 1;
            else updated += 1;
          }
          if (added + updated === 0) throw new HealthNoop();
          applied = { added, updated };
          const healthRows = healthRowsAscending(rows);
          const target = healthRows[healthRows.length - 1];
          return target ? { ...target, ...changes } : { date: write.date, source: HEALTH_SOURCE, ...changes };
        },
        { index: 'date', value: write.date }
      );
      result.added += applied.added;
      result.updated += applied.updated;
      result.skipped += total - applied.added - applied.updated;
    } catch (err) {
      if (!(err instanceof HealthNoop)) throw err;
      result.skipped += total;
    }
  }

  for (const write of plan?.writes?.sleepLogs ?? []) {
    let status = null;
    try {
      await db.putComputed(
        'sleepLogs',
        (rows) => {
          const decision = decideSleep(rows, write.record);
          if (decision.status === 'skip') throw new HealthNoop();
          status = decision.status;
          if (decision.status === 'update') return { ...decision.target, ...write.record };
          return { date: write.date, ...write.record, source: HEALTH_SOURCE };
        },
        { index: 'date', value: write.date }
      );
      if (status === 'new') result.added += 1;
      else result.updated += 1;
    } catch (err) {
      if (!(err instanceof HealthNoop)) throw err;
      result.skipped += 1;
    }
  }

  return result;
}
