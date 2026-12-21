/**
 * 睡眠和步数快捷导入：纯逻辑（零 DOM 依赖，供 health-quick.js 与 node:test 共用）
 *
 * 解析、同夜合并、按日期去重和写入都复用 health-logic.js，这里只做四件事：
 * 1. 只保留睡眠和步数样本，其他认得的类型计数后忽略
 * 2. 把结果压成一句话：「昨晚 23:40–07:05，步数 8,312」
 * 3. 导入后对照生效中的计划包（core/plan-pack.js 的 sleepResult / stepsResult）
 * 4. 今日页提示的出现条件
 */
import { addDays } from '../../core/date.js';
import { activePackForDate, planForDate, sleepResult, stepsResult, resultText } from '../../core/plan-pack.js';
import { aggregateHealthSamples } from './health-logic.js';
import { formatDisplayDate, formatDurationCN } from './logic.js';

export const QUICK_SLEEP_STEPS = 'sleep-steps';
export const HEALTH_QUICK_PATH = `/body/health-import?quick=${QUICK_SLEEP_STEPS}`;

/** 深链 #/body/health-import?quick=sleep-steps 走精简页，其余仍是完整的健康导入面板 */
export function isQuickSleepSteps(query) {
  return query?.quick === QUICK_SLEEP_STEPS;
}

const QUICK_TYPES = new Set(['sleep', 'steps']);

/** 只保留睡眠与步数；其他认得的类型（体重、体脂率等）只计数，看不懂的行原样保留 */
export function keepSleepSteps(parsed) {
  const all = parsed?.samples ?? [];
  const samples = all.filter((s) => QUICK_TYPES.has(s.type));
  return { ...parsed, samples, ignoredOther: all.length - samples.length };
}

const formatSteps = (n) => Math.round(n).toLocaleString('en-US');
const isClock = (value) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value ?? '');

/** 日期的口语名：今天 / 昨天 / 12月3日 */
const dayName = (date, today) => formatDisplayDate(date, today, { relative: true });

/** 起床日为 wakeDate 的那一晚怎么叫：今天起床的是「昨晚」 */
export function nightName(wakeDate, today) {
  return wakeDate === today ? '昨晚' : `${formatDisplayDate(addDays(wakeDate, -1), today)}晚`;
}

/**
 * 一句话里放哪一晚、哪一天：
 * 睡眠取起床日最近的一晚；步数优先昨天（整天已经走完），没有昨天才取最近的一天。
 */
export function pickQuickDates(byDate, today) {
  const newestFirst = Object.keys(byDate).sort().reverse();
  const yesterday = addDays(today, -1);
  const hasSteps = (date) => byDate[date]?.steps !== undefined;
  return {
    sleepDate: newestFirst.find((date) => byDate[date].sleep) ?? null,
    stepsDate: hasSteps(yesterday) ? yesterday : (newestFirst.find(hasSteps) ?? null),
  };
}

/**
 * 预览模型：一句话结果，加上导入前需要知道的几行说明。
 * @param {ReturnType<typeof keepSleepSteps>} parsed 已过滤的解析结果
 * @param {ReturnType<typeof import('./health-logic.js').planHealthImport>} plan 由同一份 parsed 生成
 * @param {string} today
 */
export function buildQuickPreview(parsed, plan, today) {
  const { byDate } = aggregateHealthSamples(parsed.samples);
  const { sleepDate, stepsDate } = pickQuickDates(byDate, today);
  const sleep = sleepDate ? byDate[sleepDate].sleep : null;
  const steps = stepsDate ? byDate[stepsDate].steps : null;
  const itemOf = (date, key) => plan.days.find((d) => d.date === date)?.items.find((i) => i.key === key);

  const headline = [
    sleep ? `${nightName(sleepDate, today)} ${sleep.sleepTime}–${sleep.wakeTime}` : '没有睡眠',
    steps === null
      ? '没有步数'
      : `${stepsDate === addDays(today, -1) ? '步数' : `${dayName(stepsDate, today)}步数`} ${formatSteps(steps)}`,
  ].join('，');

  const notes = [];
  const kept = []; // 保留了原记录、又不是单纯「导入过」的项，导入后仍要显示
  /** 同一天已经有记录时，说清楚这次会不会改动它 */
  const noteExisting = (name, item) => {
    if (!item || item.status === 'new') return;
    const line = `${name}${item.status === 'update' ? '会更新' : '不改动'}：${item.reason}`;
    notes.push(line);
    if (item.status === 'skip' && item.reason !== '已导入过') kept.push(line);
  };

  if (sleep) {
    const approx = sleep.approx ? '（只有卧床记录，按卧床时间估算）' : '';
    notes.push(`睡着 ${formatDurationCN(sleep.durationMinutes)}${approx}`);
    noteExisting('睡眠', itemOf(sleepDate, 'sleep'));
  } else {
    notes.push('没读到睡眠：昨晚没戴表，或手表还没同步完（过几分钟再运行一次快捷指令）');
  }
  if (steps !== null) {
    if (stepsDate === addDays(today, -1)) notes.push(`步数是昨天（${formatDisplayDate(stepsDate, today)}）的`);
    noteExisting('步数', itemOf(stepsDate, 'steps'));
  }

  // 一句话之外还会写入的内容，导入前讲清楚
  const extras = [];
  for (const day of plan.days) {
    for (const item of day.items) {
      if (item.status === 'skip') continue;
      if (item.key === 'sleep' && day.date !== sleepDate) extras.push(`${nightName(day.date, today)}的睡眠`);
      if (item.key === 'steps' && day.date !== stepsDate) {
        extras.push(`${dayName(day.date, today)}步数 ${formatSteps(byDate[day.date].steps)}`);
      }
    }
  }
  if (extras.length > 0) notes.push(`同时写入：${extras.join('、')}`);
  if (parsed.ignoredOther > 0) notes.push(`已忽略 ${parsed.ignoredOther} 条其他数据`);
  if (plan.bad.length > 0) notes.push(`${plan.bad.length} 行看不懂，已跳过`);

  return { empty: !sleep && steps === null, headline, notes, kept, sleepDate, stepsDate, writable: plan.writable };
}

/** 同一天多条时取最近修改且有值的一条，和身体页「最近 7 天达成」的取法一致 */
function latestOn(rows, date, valid) {
  return (rows ?? [])
    .filter((row) => row && row.date === date && valid(row))
    .reduce((best, row) => (!best || (row.updatedAt ?? '') >= (best.updatedAt ?? '') ? row : best), null);
}

/**
 * 与生效中的计划包对照，返回要显示的几行；那天没有生效的计划时不出这一行。
 * 读的是库里现在的记录：当天有手动睡眠时，比较的就是手动那条。
 * @param {{ records: any[], sleepLogs: any[], bodyMetrics: any[], sleepDate: string | null, stepsDate: string | null, today: string }} args
 * @returns {Array<{ key: string, label: string, actual: string, target: string, status: 'achieved' | 'missed' | 'running', verdict: string }>}
 */
export function compareWithPlan({ records, sleepLogs, bodyMetrics, sleepDate, stepsDate, today }) {
  const rows = [];
  if (sleepDate) {
    // 作息目标按「上床那一晚」所在的计划算
    const night = addDays(sleepDate, -1);
    const pack = activePackForDate(records ?? [], night)?.pack;
    const bed = planForDate(pack, night)?.sleep.bed;
    const log = latestOn(sleepLogs, sleepDate, (row) => isClock(row.sleepTime));
    if (bed && log) {
      const result = sleepResult(log, pack);
      rows.push({
        key: 'sleep',
        label: `${nightName(sleepDate, today)}入睡`,
        actual: log.sleepTime,
        target: `目标 ${bed} 上床`,
        status: result.status,
        verdict: resultText(result),
      });
    }
  }
  if (stepsDate) {
    const pack = activePackForDate(records ?? [], stepsDate)?.pack;
    const row = latestOn(bodyMetrics, stepsDate, (r) => Number.isFinite(r.steps) && r.steps >= 0);
    const result = row ? stepsResult(row.steps, pack, stepsDate) : null;
    if (result && result.status !== 'nodata') {
      // 今天的步数还在累计，没到目标不算「未达成」
      const running = stepsDate === today && result.status === 'missed';
      rows.push({
        key: 'steps',
        label: `${dayName(stepsDate, today)}步数`,
        actual: formatSteps(row.steps),
        target: `目标至少 ${formatSteps(pack.targets.stepsMin)}`,
        status: running ? 'running' : result.status,
        verdict: running ? '今天还没走完' : resultText(result),
      });
    }
  }
  return rows;
}

/**
 * 今日页提示缺什么：昨晚（今天起床）的睡眠、昨天的步数。都齐了返回空字符串。
 * @param {{ sleepLogs: any[], bodyMetrics: any[], sleepEnabled?: boolean }} args
 *   sleepLogs 是起床日为今天的记录，bodyMetrics 是昨天的记录；设置里关掉睡眠记录时不催睡眠
 */
export function missingSleepStepsText({ sleepLogs, bodyMetrics, sleepEnabled = true }) {
  const needSleep = sleepEnabled && !(sleepLogs ?? []).some((r) => isClock(r.sleepTime) || r.durationMinutes > 0);
  const needSteps = !(bodyMetrics ?? []).some((r) => Number.isFinite(r.steps));
  if (needSleep && needSteps) return '昨晚睡眠和昨天步数还没有数据';
  if (needSleep) return '昨晚睡眠还没有数据';
  return needSteps ? '昨天步数还没有数据' : '';
}

/** 今日页「提醒」组里的一行小提示；数据齐了返回 null。不计入「还差几件」 */
export async function sleepStepsHintCard(ctx) {
  const today = ctx.date.todayKey();
  const [sleepLogs, bodyMetrics, sleepEnabled] = await Promise.all([
    ctx.db.getByIndex('sleepLogs', 'date', today),
    ctx.db.getByIndex('bodyMetrics', 'date', addDays(today, -1)),
    ctx.settings.get('body.enableSleep', true),
  ]);
  const detail = missingSleepStepsText({ sleepLogs, bodyMetrics, sleepEnabled: sleepEnabled !== false });
  if (!detail) return null;
  return {
    id: 'body-health-quick',
    group: 'later',
    priority: 70,
    title: '睡眠和步数',
    glance: { label: '健康', value: '导入睡眠和步数', detail, state: 'idle', counts: false, path: HEALTH_QUICK_PATH },
  };
}
