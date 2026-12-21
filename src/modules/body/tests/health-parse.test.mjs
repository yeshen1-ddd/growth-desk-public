import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HEALTH_SOURCE,
  parseHealthDateTime,
  parseHealthText,
  wallParts,
} from '../health-logic.js';

const TODAY = '2026-12-02';
// 用码点构造不可见字符，避免源码里出现看不见的字符
const NARROW_NBSP = String.fromCharCode(0x202f); // iOS 在 AM/PM 前使用
const NBSP = String.fromCharCode(0xa0);
const BOM = String.fromCharCode(0xfeff);

/** 把解析结果压成「日期 时间」便于断言 */
function dt(raw, opts = { today: TODAY }) {
  const r = parseHealthDateTime(raw, opts);
  if (!r.ok) return `ERR:${r.reason}`;
  return r.hasTime ? `${r.date} ${r.time}` : `${r.date} --:--`;
}

test('来源标记固定为「苹果健康」', () => {
  assert.equal(HEALTH_SOURCE, '苹果健康');
});

test('日期时间：ISO、斜杠、点号与自定义格式都按手机本地时间解析（忽略时区后缀与秒）', () => {
  assert.equal(dt('2026-12-02 07:10'), '2026-12-02 07:10');
  assert.equal(dt('2026-12-02 07:10:33'), '2026-12-02 07:10');
  assert.equal(dt('2026-12-02T07:10:00+08:00'), '2026-12-02 07:10');
  assert.equal(dt('2026-12-02T07:10:00+0800'), '2026-12-02 07:10');
  assert.equal(dt('2026-12-02T07:10:00Z'), '2026-12-02 07:10');
  assert.equal(dt('2026-12-02T07:10:00.123+08:00'), '2026-12-02 07:10');
  assert.equal(dt('2026/12/2 7:10'), '2026-12-02 07:10');
  assert.equal(dt('2026.12.02 07:10'), '2026-12-02 07:10');
  assert.equal(dt('2026-1-5 9:05'), '2026-01-05 09:05');
  assert.equal(dt('  2026-12-02   07:10  '), '2026-12-02 07:10');
});

test('日期时间：快捷指令中文日期（年月日、星期、上午/下午/晚上/凌晨/中午）', () => {
  assert.equal(dt('2026年12月2日 07:10'), '2026-12-02 07:10');
  assert.equal(dt('2026年12月2日 上午7:10'), '2026-12-02 07:10');
  assert.equal(dt('2026年12月2日上午7:10:05'), '2026-12-02 07:10');
  assert.equal(dt('2026年12月2日 星期三 上午 7:10:05'), '2026-12-02 07:10');
  assert.equal(dt('2026年12月2日 周三 07:10'), '2026-12-02 07:10');
  assert.equal(dt('2026年12月2日 下午7:10'), '2026-12-02 19:10');
  assert.equal(dt('2026年12月2日 晚上7:10'), '2026-12-02 19:10');
  assert.equal(dt('2026年12月2日 下午12:30'), '2026-12-02 12:30');
  assert.equal(dt('2026年12月2日 中午12:05'), '2026-12-02 12:05');
  assert.equal(dt('2026年12月2日 凌晨1:20'), '2026-12-02 01:20');
  assert.equal(dt('2026年12月2日 凌晨12:30'), '2026-12-02 00:30');
  assert.equal(dt('2026年12月2日 上午12:00'), '2026-12-02 00:00');
  assert.equal(dt('2026年12月2日 7点10分'), '2026-12-02 07:10');
  assert.equal(dt('2026年12月2日 下午7时10分05秒'), '2026-12-02 19:10');
});

test('日期时间：英文 AM/PM（含 iOS 在 AM/PM 前使用的窄不换行空格）', () => {
  assert.equal(dt('2026-12-02 7:10 PM'), '2026-12-02 19:10');
  assert.equal(dt(`2026-12-02 7:10${NARROW_NBSP}AM`), '2026-12-02 07:10');
  assert.equal(dt('2026-12-02 12:00 AM'), '2026-12-02 00:00');
  assert.equal(dt('2026-12-02 12:30 pm'), '2026-12-02 12:30');
  assert.equal(dt('2026-12-02 11:59 PM'), '2026-12-02 23:59');
});

test('日期时间：全角数字与冒号、不可见字符都能识别', () => {
  assert.equal(dt('２０２６-１２-０２ ０７：１０'), '2026-12-02 07:10');
  assert.equal(dt(`${BOM}2026-12-02${NBSP}07:10`), '2026-12-02 07:10');
});

test('日期时间：只有日期时 hasTime 为 false；缺年份按今天推断（不晚于今天 2 天）', () => {
  assert.equal(dt('2026-12-02'), '2026-12-02 --:--');
  assert.equal(dt('2026年12月2日'), '2026-12-02 --:--');
  assert.equal(dt('12月2日 07:10'), '2026-12-02 07:10');
  assert.equal(dt('12月1日 23:40'), '2026-12-01 23:40');
  // 今天是 1 月 2 日时，「12月30日」只能是去年
  assert.equal(dt('12月30日 23:40', { today: '2027-01-02' }), '2026-12-30 23:40');
});

test('日期时间：无法识别的写法给出原因，不猜测', () => {
  for (const bad of ['', '昨天 07:10', '07:10', 'abc', '2026-13-02 07:10', '2026-02-30 07:10', '2026-12-02 25:10', '2026-12-02 07:61']) {
    assert.match(dt(bad), /^ERR:/, `应无法识别：${JSON.stringify(bad)}`);
  }
  // 年份在末尾的写法有歧义（月/日顺序因地区而异），不猜
  assert.match(dt('12/2/2026 7:10'), /^ERR:/);
});

/** 解析单行，返回第一条样本或坏行 */
function one(line, opts = { today: TODAY }) {
  const r = parseHealthText(line, opts);
  return { sample: r.samples[0] || null, bad: r.bad[0] || null, all: r };
}

test('体重：kg / 公斤 / 斤 / 磅 / 克 与小数逗号都换算成 kg', () => {
  const cases = [
    ['weight|2026-12-02 07:05|2026-12-02 07:05|72.5|kg', 72.5],
    ['weight|2026-12-02 07:05|2026-12-02 07:05|72.5|公斤', 72.5],
    ['weight|2026-12-02 07:05|2026-12-02 07:05|72.5|千克', 72.5],
    ['weight|2026-12-02 07:05|2026-12-02 07:05|145|斤', 72.5],
    ['weight|2026-12-02 07:05|2026-12-02 07:05|72500|g', 72.5],
    ['weight|2026-12-02 07:05|2026-12-02 07:05|159.83|lb', 72.5],
    ['weight|2026-12-02 07:05|2026-12-02 07:05|72,5|kg', 72.5],
    ['weight|2026-12-02 07:05|2026-12-02 07:05|72.5|', 72.5],
    ['weight|2026-12-02 07:05|2026-12-02 07:05|72.5 kg|', 72.5],
    ['weight|2026-12-02 07:05|2026-12-02 07:05|72.5公斤|', 72.5],
    ['weight|2026-12-02 07:05|2026-12-02 07:05|７２.５|KG', 72.5],
  ];
  for (const [line, expected] of cases) {
    const { sample, bad } = one(line);
    assert.equal(bad, null, `不应是坏行：${line}`);
    assert.equal(sample.type, 'weight');
    assert.equal(sample.value, expected, line);
    assert.equal(sample.date, '2026-12-02');
  }
});

test('体重：单位不认识或数值不合理时是坏行并写明原因', () => {
  assert.match(one('weight|2026-12-02 07:05|2026-12-02 07:05|11.4|st').bad.reason, /单位/);
  assert.match(one('weight|2026-12-02 07:05|2026-12-02 07:05|5|kg').bad.reason, /体重.*20.*300/);
  assert.match(one('weight|2026-12-02 07:05|2026-12-02 07:05|abc|kg').bad.reason, /数值/);
  assert.match(one('weight|2026-12-02 07:05|2026-12-02 07:05||kg').bad.reason, /数值/);
});

test('体脂率：18.5、18.5%、0.185（小数）、带 % 的小数都得到 18.5', () => {
  const cases = [
    ['bodyFat|2026-12-02 07:05|2026-12-02 07:05|18.5|%', 18.5],
    ['bodyFat|2026-12-02 07:05|2026-12-02 07:05|18.5|', 18.5],
    ['bodyFat|2026-12-02 07:05|2026-12-02 07:05|18.5%|', 18.5],
    ['bodyFat|2026-12-02 07:05|2026-12-02 07:05|18.5 ％|', 18.5],
    ['bodyFat|2026-12-02 07:05|2026-12-02 07:05|0.185|', 18.5],
    ['bodyFat|2026-12-02 07:05|2026-12-02 07:05|0.185|%', 18.5],
    ['bodyFat|2026-12-02 07:05|2026-12-02 07:05|0.185|小数', 18.5],
    ['bodyFat|2026-12-02 07:05|2026-12-02 07:05|0,185|', 18.5],
    ['bodyFat|2026-12-02 07:05|2026-12-02 07:05|18,5|%', 18.5],
    ['bodyFat|2026-12-02 07:05|2026-12-02 07:05|18.5|百分比', 18.5],
  ];
  for (const [line, expected] of cases) {
    const { sample, bad } = one(line);
    assert.equal(bad, null, `不应是坏行：${line}`);
    assert.equal(sample.value, expected, line);
  }
  // 体脂率不可能低于 2% 或高于 70%
  assert.match(one('bodyFat|2026-12-02 07:05|2026-12-02 07:05|85|%').bad.reason, /体脂率.*2.*70/);
  assert.match(one('bodyFat|2026-12-02 07:05|2026-12-02 07:05|1.5|%').bad.reason, /体脂率/);
});

test('瘦体重、静息心率、步数的取值与单位', () => {
  assert.equal(one('leanMass|2026-12-02 07:05|2026-12-02 07:05|59.1|kg').sample.value, 59.1);
  assert.equal(one('leanMass|2026-12-02 07:05|2026-12-02 07:05|118.2|斤').sample.value, 59.1);
  assert.equal(one('restingHr|2026-12-02 00:00|2026-12-02 00:00|58|count/min').sample.value, 58);
  assert.equal(one('restingHr|2026-12-02 00:00|2026-12-02 00:00|58|次/分').sample.value, 58);
  assert.equal(one('restingHr|2026-12-02 00:00|2026-12-02 00:00|58.4 bpm|').sample.value, 58);
  assert.match(one('restingHr|2026-12-02 00:00|2026-12-02 00:00|300|bpm').bad.reason, /静息心率/);
  assert.equal(one('steps|2026-12-01 00:00|2026-12-01 23:59|8432|count').sample.value, 8432);
  assert.equal(one('steps|2026-12-01 00:00|2026-12-01 23:59|8,432|步').sample.value, 8432);
  assert.equal(one('steps|2026-12-01 00:00|2026-12-01 23:59|8 432|').sample.value, 8432);
  assert.equal(one('steps|2026-12-01 00:00|2026-12-01 23:59|8432.0|count').sample.value, 8432);
  assert.match(one('steps|2026-12-01 00:00|2026-12-01 23:59|-5|count').bad.reason, /步数/);
  assert.match(one('steps|2026-12-01 00:00|2026-12-01 23:59|很多|count').bad.reason, /数值/);
});

test('睡眠阶段：英文、中文、留空与数字编码都能归类', () => {
  const stage = (v, u = '') => one(`sleep|2026-12-01 23:40|2026-12-02 01:10|${v}|${u}`);
  for (const v of ['Core', 'Deep', 'REM', 'Asleep', '核心睡眠', '深度睡眠', '快速动眼睡眠', '睡眠', 'Asleep (Core)', 'asleepREM', 'HKCategoryValueSleepAnalysisAsleepCore', '', '3', '4', '5', '1']) {
    assert.equal(stage(v).sample?.stage, 'asleep', `应算入睡：${JSON.stringify(v)}`);
  }
  for (const v of ['Awake', '清醒', 'HKCategoryValueSleepAnalysisAwake', '2']) {
    assert.equal(stage(v).sample?.stage, 'awake', `应算清醒：${JSON.stringify(v)}`);
  }
  for (const v of ['In Bed', 'InBed', '卧床', '在床', '0']) {
    assert.equal(stage(v).sample?.stage, 'inBed', `应算卧床：${JSON.stringify(v)}`);
  }
  assert.match(stage('谜之阶段').bad.reason, /睡眠阶段/);
  assert.match(stage('9').bad.reason, /睡眠阶段/);
});

test('睡眠必须有结束时间且不早于开始时间；其他类型结束时间可留空', () => {
  assert.match(one('sleep|2026-12-01 23:40||Core|').bad.reason, /结束时间/);
  assert.match(one('sleep|2026-12-02 01:10|2026-12-01 23:40|Core|').bad.reason, /结束时间.*早于/);
  assert.match(one('sleep|2026-12-01 23:40|2026-12-01 23:40|Core|').bad.reason, /结束时间/);
  assert.match(one('sleep|2026-12-01|2026-12-02|Core|').bad.reason, /时间/);
  const w = one('weight|2026-12-02 07:05||72.5|kg');
  assert.equal(w.bad, null);
  assert.equal(w.sample.value, 72.5);
  assert.equal(w.sample.endSec, null);
});

test('类型键不区分大小写、下划线与中文别名', () => {
  const types = {
    weight: ['weight', 'Weight', '体重', '身体质量', 'BodyMass', 'body_mass'],
    bodyFat: ['bodyFat', 'BODYFAT', 'body_fat', 'body-fat', '体脂率', '体脂', 'BodyFatPercentage'],
    leanMass: ['leanMass', 'lean_mass', 'LeanBodyMass', '瘦体重', '去脂体重'],
    restingHr: ['restingHr', 'restingHR', 'resting_hr', 'RestingHeartRate', '静息心率', 'rhr'],
    steps: ['steps', 'Steps', 'stepCount', '步数'],
  };
  const sampleValue = { weight: '72.5|kg', bodyFat: '18.5|%', leanMass: '59.1|kg', restingHr: '58|bpm', steps: '8432|count' };
  for (const [canonical, aliases] of Object.entries(types)) {
    for (const alias of aliases) {
      const { sample, bad } = one(`${alias}|2026-12-02 07:05|2026-12-02 07:05|${sampleValue[canonical]}`);
      assert.equal(bad, null, `${alias} 应能识别`);
      assert.equal(sample.type, canonical, alias);
    }
  }
  for (const alias of ['sleep', 'Sleep', 'SleepAnalysis', '睡眠', '睡眠分析']) {
    assert.equal(one(`${alias}|2026-12-01 23:40|2026-12-02 01:10|Core|`).sample?.type, 'sleep', alias);
  }
  assert.match(one('mood|2026-12-02 07:05|2026-12-02 07:05|5|').bad.reason, /类型.*mood/);
});

test('分隔符：全角竖线 ｜ 也能识别；多余空格、CRLF、BOM 不影响', () => {
  const text = BOM + 'weight｜2026-12-02 07:05｜2026-12-02 07:05｜72.5｜kg\r\n  steps | 2026-12-01 00:00 | 2026-12-01 23:59 | 8432 | count  \r\n';
  const r = parseHealthText(text, { today: TODAY });
  assert.equal(r.bad.length, 0);
  assert.equal(r.samples.length, 2);
  assert.deepEqual(r.samples.map((s) => s.type), ['weight', 'steps']);
});

test('空行、#注释、表头行不算坏行；坏行跳过并计数，行号从 1 开始按原文计', () => {
  const text = [
    '# 成长台健康导入',
    '类型|开始时间|结束时间|数值|单位',
    '',
    'weight|2026-12-02 07:05|2026-12-02 07:05|72.5|kg', // 第 4 行
    'weight|2026-12-02 07:05|2026-12-02 07:05|72.5', // 第 5 行：字段太少
    'mood|2026-12-02 07:05|2026-12-02 07:05|5|', // 第 6 行：未知类型
    'steps|昨天|2026-12-01 23:59|8432|count', // 第 7 行：日期无法识别
    'steps|2026-12-01 00:00|2026-12-01 23:59|8432|count|多余', // 第 8 行：字段太多
    '这一行根本不是数据', // 第 9 行
    'bodyFat|2026-12-02 07:05|2026-12-02 07:05|18.5|%', // 第 10 行
  ].join('\n');
  const r = parseHealthText(text, { today: TODAY });
  assert.equal(r.samples.length, 2);
  assert.deepEqual(r.bad.map((b) => b.lineNo), [5, 6, 7, 8, 9]);
  assert.match(r.bad[0].reason, /字段/);
  assert.match(r.bad[1].reason, /类型/);
  assert.match(r.bad[2].reason, /开始时间/);
  assert.match(r.bad[3].reason, /字段/);
  assert.equal(r.bad[4].text, '这一行根本不是数据');
  assert.equal(r.stats.lines, 7, '统计的是有内容且非注释表头的行');
  assert.equal(r.stats.ok, 2);
  assert.equal(r.stats.bad, 5);
});

test('完全相同的行只算一次（防止重复粘贴把步数加倍），并计入重复数', () => {
  const line = 'steps|2026-12-01 00:00|2026-12-01 23:59|8432|count';
  const r = parseHealthText([line, line, line].join('\n'), { today: TODAY });
  assert.equal(r.samples.length, 1);
  assert.equal(r.stats.duplicates, 2);
});

test('晚于今天 1 天以上的日期视为坏行（多半是日期格式或年份写错）', () => {
  const r = parseHealthText('weight|2026-12-09 07:05|2026-12-09 07:05|72.5|kg', { today: TODAY });
  assert.equal(r.samples.length, 0);
  assert.match(r.bad[0].reason, /晚于今天/);
  // 明天可以（时区或手机时间差）
  const ok = parseHealthText('weight|2026-12-03 00:05|2026-12-03 00:05|72.5|kg', { today: TODAY });
  assert.equal(ok.samples.length, 1);
});

test('空文本与完全无法识别的文本：没有样本、没有崩溃', () => {
  assert.deepEqual(parseHealthText('', { today: TODAY }).samples, []);
  assert.deepEqual(parseHealthText('   \n\n', { today: TODAY }).samples, []);
  const r = parseHealthText('随便复制的一段网页文字\n第二行', { today: TODAY });
  assert.equal(r.samples.length, 0);
  assert.equal(r.bad.length, 2);
  assert.deepEqual(parseHealthText(null, { today: TODAY }).samples, []);
  assert.deepEqual(parseHealthText(undefined, { today: TODAY }).samples, []);
});

test('样本携带本地日期与墙上时钟秒数，wallParts 可还原日期与 HH:MM', () => {
  const { sample } = one('weight|2026-12-02T23:59:30+08:00|2026-12-02 23:59|72.5|kg');
  assert.equal(sample.date, '2026-12-02');
  assert.deepEqual(wallParts(sample.startSec), { date: '2026-12-02', time: '23:59' });
});

test('分来源的步数：stepsWatch、stepsPhone（及中文写法）解析成步数并带来源；两边数值相同也不算重复', () => {
  const r = parseHealthText(
    [
      'stepsWatch|2026-12-02 09:03|2026-12-02 09:58|1200|count',
      'stepsPhone|2026-12-02 09:03|2026-12-02 09:58|1200|count',
      '手表步数|2026-12-02 10:00|2026-12-02 10:30|300|count',
      'iPhone_Steps|2026-12-02 11:00|2026-12-02 11:30|200|步',
      'steps|2026-12-02 12:00|2026-12-02 12:30|100|count',
    ].join('\n'),
    { today: '2026-12-03' }
  );
  assert.deepEqual(r.bad, []);
  assert.equal(r.stats.duplicates, 0);
  assert.deepEqual(
    r.samples.map((s) => [s.type, s.source ?? null, s.value]),
    [
      ['steps', 'watch', 1200],
      ['steps', 'phone', 1200],
      ['steps', 'watch', 300],
      ['steps', 'phone', 200],
      ['steps', null, 100],
    ]
  );
  // 不分来源的行不带 source 字段，原有结构不变
  assert.equal('source' in r.samples[4], false);
});

test('分来源的步数必须带时分：只写日期分不清是哪个小时，按坏行跳过；按天的普通 steps 不受影响', () => {
  const r = parseHealthText(
    [
      'stepsWatch|2026-12-02|2026-12-02|100|count',
      'stepsPhone|2026-12-02|2026-12-02|90|count',
      'steps|2026-12-02|2026-12-02|900|count',
    ].join('\n'),
    { today: '2026-12-03' }
  );
  assert.equal(r.bad.length, 2);
  assert.match(r.bad[0].reason, /需要带小时分钟/);
  assert.deepEqual(r.samples.map((s) => [s.type, s.value]), [['steps', 900]]);
});
