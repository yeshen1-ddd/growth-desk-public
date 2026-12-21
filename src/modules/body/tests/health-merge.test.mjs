import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHealthText, mergeSleepNights, aggregateHealthSamples } from '../health-logic.js';

const TODAY = '2026-12-03';

/** 用一组行生成样本 */
function samplesOf(...lines) {
  const parsed = parseHealthText(lines.join('\n'), { today: TODAY });
  assert.equal(parsed.bad.length, 0, `测试数据本身不应有坏行：${JSON.stringify(parsed.bad)}`);
  return parsed.samples;
}

const sleepOf = (...lines) => mergeSleepNights(samplesOf(...lines).filter((s) => s.type === 'sleep'));

/** 一整晚：卧床 + 核心/深度/快速动眼/清醒交替，起床日为 12 月 2 日 */
const NIGHT_12_02 = [
  'sleep|2026-12-01 23:20|2026-12-02 06:55|InBed|',
  'sleep|2026-12-01 23:40|2026-12-02 01:10|Core|',
  'sleep|2026-12-02 01:10|2026-12-02 02:00|Deep|',
  'sleep|2026-12-02 02:00|2026-12-02 02:15|Awake|',
  'sleep|2026-12-02 02:15|2026-12-02 04:30|REM|',
  'sleep|2026-12-02 04:30|2026-12-02 06:50|Core|',
];

test('睡眠合并：同一夜多段合成一条，按「起床日」归属，时长只算睡着的时间', () => {
  const { nights, ignored } = sleepOf(...NIGHT_12_02);
  assert.equal(nights.length, 1);
  const night = nights[0];
  assert.equal(night.date, '2026-12-02', '入睡在 12-01、起床在 12-02，归属起床日');
  assert.equal(night.sleepTime, '23:40', '入睡时间取第一段睡着的开始，而不是卧床开始');
  assert.equal(night.wakeTime, '06:50', '起床时间取最后一段睡着的结束');
  // 23:40-02:00 共 140 分钟，02:15-06:50 共 275 分钟，中间清醒 15 分钟不算
  assert.equal(night.durationMinutes, 415);
  assert.equal(night.segments, 4, '4 段睡着（核心/深度/快速动眼/核心），清醒与卧床不计入');
  assert.equal(night.approx, false);
  assert.deepEqual(ignored, { short: 0, extra: 0, awakeOnly: 0, unusable: 0 });
});

test('睡眠合并：与输入顺序无关', () => {
  const forward = sleepOf(...NIGHT_12_02);
  const reversed = sleepOf(...NIGHT_12_02.slice().reverse());
  const shuffled = sleepOf(NIGHT_12_02[3], NIGHT_12_02[0], NIGHT_12_02[5], NIGHT_12_02[2], NIGHT_12_02[4], NIGHT_12_02[1]);
  assert.deepEqual(reversed.nights, forward.nights);
  assert.deepEqual(shuffled.nights, forward.nights);
});

test('睡眠合并：多个来源重叠的睡着区间取并集，不重复相加', () => {
  const { nights } = sleepOf(
    'sleep|2026-12-01 23:30|2026-12-02 06:50|Asleep|', // 另一个来源：整晚「睡眠」
    'sleep|2026-12-01 23:40|2026-12-02 03:00|Core|',
    'sleep|2026-12-02 03:00|2026-12-02 06:50|Deep|'
  );
  assert.equal(nights.length, 1);
  assert.equal(nights[0].sleepTime, '23:30');
  assert.equal(nights[0].durationMinutes, 440, '23:30 到 06:50 共 440 分钟，而不是 440 + 430');
});

test('睡眠合并：两个晚上各出一条；半夜 2 点入睡、上午起床属于当天', () => {
  const { nights } = sleepOf(
    ...NIGHT_12_02,
    'sleep|2026-12-02 23:50|2026-12-03 07:10|Core|'
  );
  assert.deepEqual(nights.map((n) => n.date).sort(), ['2026-12-02', '2026-12-03']);
  const late = sleepOf('sleep|2026-12-02 02:00|2026-12-02 09:00|Core|').nights[0];
  assert.equal(late.date, '2026-12-02');
  assert.equal(late.sleepTime, '02:00');
  assert.equal(late.wakeTime, '09:00');
  assert.equal(late.durationMinutes, 420);
});

test('睡眠合并：中间断开不超过 2 小时算同一夜（断开的时间不计入时长），超过则分成两段', () => {
  const merged = sleepOf(
    'sleep|2026-12-01 23:00|2026-12-02 01:00|Core|',
    'sleep|2026-12-02 02:30|2026-12-02 06:30|Core|' // 间隔 90 分钟
  );
  assert.equal(merged.nights.length, 1);
  assert.equal(merged.nights[0].sleepTime, '23:00');
  assert.equal(merged.nights[0].wakeTime, '06:30');
  assert.equal(merged.nights[0].durationMinutes, 360);

  const split = sleepOf(
    'sleep|2026-12-01 23:00|2026-12-02 03:00|Core|',
    'sleep|2026-12-02 06:00|2026-12-02 07:30|Core|' // 间隔 3 小时
  );
  assert.equal(split.nights.length, 1, '同一起床日只保留睡得最久的一段');
  assert.equal(split.nights[0].durationMinutes, 240);
  assert.equal(split.ignored.short, 1, '另一段只有 90 分钟，算小睡忽略');
});

test('睡眠合并：同一起床日的小睡不会冒充夜间睡眠（不足 2 小时的忽略，更短的那段也忽略）', () => {
  const { nights, ignored } = sleepOf(
    ...NIGHT_12_02,
    'sleep|2026-12-02 13:00|2026-12-02 13:40|Core|', // 40 分钟午睡
    'sleep|2026-12-02 16:00|2026-12-02 18:10|Asleep|' // 130 分钟长午睡（与上一段间隔 140 分钟，不会并成一段），够长但比夜间短
  );
  assert.equal(nights.length, 1);
  assert.equal(nights[0].sleepTime, '23:40');
  assert.equal(nights[0].durationMinutes, 415);
  assert.deepEqual(ignored, { short: 1, extra: 1, awakeOnly: 0, unusable: 0 });
});

test('睡眠合并：只有卧床记录时按卧床区间近似；只有清醒记录则忽略', () => {
  const inBedOnly = sleepOf('sleep|2026-12-01 23:20|2026-12-02 06:55|InBed|');
  assert.equal(inBedOnly.nights.length, 1);
  assert.equal(inBedOnly.nights[0].approx, true);
  assert.equal(inBedOnly.nights[0].durationMinutes, 455);
  assert.equal(inBedOnly.nights[0].sleepTime, '23:20');

  const awakeOnly = sleepOf('sleep|2026-12-02 02:00|2026-12-02 02:20|Awake|');
  assert.equal(awakeOnly.nights.length, 0);
  assert.equal(awakeOnly.ignored.awakeOnly, 1);
});

test('睡眠合并：跨度超过 20 小时的连续记录不可用，忽略并计数', () => {
  const { nights, ignored } = sleepOf(
    'sleep|2026-12-01 11:00|2026-12-01 23:00|Core|',
    'sleep|2026-12-01 23:00|2026-12-02 08:00|Core|'
  );
  assert.equal(nights.length, 0);
  assert.equal(ignored.unusable, 1);
});

test('睡眠合并：开始结束带秒时，连续分段首尾相接，总时长不被秒数误差累积', () => {
  const { nights } = sleepOf(
    'sleep|2026-12-01 23:40:03|2026-12-02 01:10:33|Core|',
    'sleep|2026-12-02 01:10:33|2026-12-02 02:50:03|Deep|',
    'sleep|2026-12-02 02:50:03|2026-12-02 06:50:03|REM|'
  );
  assert.equal(nights[0].durationMinutes, 430, '23:40:03 到 06:50:03 = 7 小时 10 分');
});

test('按日汇总：体重、体脂率、瘦体重、静息心率取当天最早一条；步数同一天多行相加', () => {
  const samples = samplesOf(
    'weight|2026-12-02 21:30|2026-12-02 21:30|73.4|kg',
    'weight|2026-12-02 07:05|2026-12-02 07:05|72.5|kg',
    'bodyFat|2026-12-02 07:05|2026-12-02 07:05|18.5|%',
    'leanMass|2026-12-02 07:05|2026-12-02 07:05|59.1|kg',
    'restingHr|2026-12-02 00:00|2026-12-02 00:00|58|count/min',
    'restingHr|2026-12-02 12:00|2026-12-02 12:00|61|count/min',
    'steps|2026-12-02 08:00|2026-12-02 09:00|3000|count',
    'steps|2026-12-02 12:00|2026-12-02 13:00|2500|count',
    'steps|2026-12-02 18:00|2026-12-02 19:00|1000|count',
    'steps|2026-12-01 00:00|2026-12-01 23:59|8432|count',
    'weight|2026-12-01 23:59|2026-12-01 23:59|72.9|kg'
  );
  const { byDate } = aggregateHealthSamples(samples);
  assert.deepEqual(Object.keys(byDate).sort(), ['2026-12-01', '2026-12-02']);
  assert.deepEqual(byDate['2026-12-02'], {
    weight: 72.5,
    bodyFat: 18.5,
    leanMass: 59.1,
    restingHr: 58,
    steps: 6500,
  });
  assert.deepEqual(byDate['2026-12-01'], { weight: 72.9, steps: 8432 });
});

test('按日汇总：睡眠按起床日并入对应日期，并带出被忽略的小睡数量', () => {
  const samples = samplesOf(
    ...NIGHT_12_02,
    'sleep|2026-12-02 13:00|2026-12-02 13:40|Core|',
    'weight|2026-12-02 07:05|2026-12-02 07:05|72.5|kg'
  );
  const { byDate, sleepIgnored } = aggregateHealthSamples(samples);
  assert.equal(byDate['2026-12-02'].weight, 72.5);
  assert.deepEqual(byDate['2026-12-02'].sleep, {
    sleepTime: '23:40',
    wakeTime: '06:50',
    durationMinutes: 415,
    segments: 4,
    approx: false,
  });
  assert.equal(sleepIgnored.short, 1);
});

test('按日汇总：步数总和为 0 的天（例如按天分组时「填充缺失」补出来的空白天）不当作数据', () => {
  const { byDate } = aggregateHealthSamples(
    samplesOf(
      'steps|2026-12-02 00:00|2026-12-02 23:59|0|count',
      'steps|2026-12-01 00:00|2026-12-01 23:59|8432|count'
    )
  );
  assert.deepEqual(byDate, { '2026-12-01': { steps: 8432 } });
});

test('按日汇总：分来源的步数每小时取手表、手机中较大的一边再相加', () => {
  const { samples } = parseHealthText(
    [
      // 9 点两边都记了：取较大的手表 1200，不是相加的 2100
      'stepsWatch|2026-12-02 09:03|2026-12-02 09:58|1200|count',
      'stepsPhone|2026-12-02 09:10|2026-12-02 09:50|900|count',
      // 14 点手表摘了，只有手机：照样算上
      'stepsPhone|2026-12-02 14:05|2026-12-02 14:40|700|count',
      // 20 点两边都有，手机多一点：取手机
      'stepsWatch|2026-12-02 20:00|2026-12-02 20:30|300|count',
      'stepsPhone|2026-12-02 20:01|2026-12-02 20:31|350|count',
      // 另一天只有手表
      'stepsWatch|2026-12-01 10:00|2026-12-01 10:59|500|count',
    ].join('\n'),
    { today: '2026-12-03' }
  );
  const { byDate } = aggregateHealthSamples(samples);
  assert.equal(byDate['2026-12-02'].steps, 1200 + 700 + 350);
  assert.equal(byDate['2026-12-01'].steps, 500);
});

test('按日汇总：同一天既有分来源的步数又有普通 steps 行时，以分来源的为准；其他天的普通行照常相加', () => {
  const { samples } = parseHealthText(
    [
      'steps|2026-12-02 00:15|2026-12-02 23:26|3443|count',
      'stepsWatch|2026-12-02 08:00|2026-12-02 08:59|1000|count',
      'stepsPhone|2026-12-02 15:00|2026-12-02 15:59|800|count',
      'steps|2026-12-01 00:00|2026-12-01 12:00|2000|count',
      'steps|2026-12-01 12:00|2026-12-01 23:59|1500|count',
    ].join('\n'),
    { today: '2026-12-03' }
  );
  const { byDate } = aggregateHealthSamples(samples);
  assert.equal(byDate['2026-12-02'].steps, 1800);
  assert.equal(byDate['2026-12-01'].steps, 3500);
});

test('按日汇总：没有任何样本时返回空', () => {
  assert.deepEqual(aggregateHealthSamples([]), {
    byDate: {},
    sleepIgnored: { short: 0, extra: 0, awakeOnly: 0, unusable: 0 },
  });
});
