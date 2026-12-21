import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidDateKey,
  todayKey,
  toDateKey,
  parseDateKey,
  addDays,
  diffDays,
  recentDateKeys,
  weekdayIndex,
  weekdayLabel,
  startOfWeekKey,
  formatDateCN,
  formatRelativeDays,
  daysSinceISO,
} from '../src/core/date.js';

test('本地时区日期键：凌晨时间按本地日历生成，不因 UTC 偏移回退到前一天', () => {
  // 构造本地时区 2026 年 11 月 25 日 00:15:00
  const localEarlyMorning = new Date(2026, 10, 25, 0, 15, 0);
  assert.equal(todayKey(localEarlyMorning), '2026-11-25');
  assert.equal(toDateKey(localEarlyMorning), '2026-11-25');
});

test('日期键合法性校验：识别平闰年与非法月份日期', () => {
  assert.equal(isValidDateKey('2024-02-29'), true);
  assert.equal(isValidDateKey('2026-02-29'), false);
  assert.equal(isValidDateKey('2026-13-01'), false);
  assert.equal(isValidDateKey('2026-04-31'), false);
  assert.equal(isValidDateKey('2026/11/25'), false);
  assert.throws(() => parseDateKey('2026-02-30'), /无效的日期键/);
});

test('日期加减与跨月跨年及自然日差计算正确', () => {
  assert.equal(addDays('2026-02-28', 1), '2026-03-01');
  assert.equal(addDays('2024-02-28', 1), '2024-02-29');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-01-01', -1), '2025-12-31');

  assert.equal(diffDays('2026-11-25', '2026-11-20'), 5);
  assert.equal(diffDays('2026-11-20', '2026-11-25'), -5);
  assert.equal(diffDays('2026-03-01', '2026-02-28'), 1);
});

test('最近 N 天序列、中国周起始（周一=1..周日=7）与中文格式化', () => {
  assert.deepEqual(recentDateKeys(4, '2026-11-02'), [
    '2026-10-30',
    '2026-10-31',
    '2026-11-01',
    '2026-11-02',
  ]);

  // 2026-11-25 是周三，2026-11-29 是周日
  assert.equal(weekdayIndex('2026-11-25'), 3);
  assert.equal(weekdayLabel('2026-11-25'), '周三');
  assert.equal(weekdayIndex('2026-11-29'), 7);
  assert.equal(weekdayLabel('2026-11-29'), '周日');
  assert.equal(startOfWeekKey('2026-11-29'), '2026-11-23');
  assert.equal(startOfWeekKey('2026-11-25'), '2026-11-23');

  assert.equal(formatDateCN('2026-11-25'), '11月25日 周三');
  assert.equal(formatRelativeDays('2026-11-25', '2026-11-25'), '今天');
  assert.equal(formatRelativeDays('2026-11-28', '2026-11-25'), '3 天后');
});

test('ISO 间隔天数计算（用于 7 天未备份提醒）', () => {
  const now = new Date('2026-11-25T12:00:00.000Z');
  assert.equal(daysSinceISO('2026-11-17T11:00:00.000Z', now), 8);
  assert.equal(daysSinceISO('2026-11-25T08:00:00.000Z', now), 0);
  assert.equal(daysSinceISO(null, now), null);
  assert.equal(daysSinceISO('not-a-date', now), null);
});
