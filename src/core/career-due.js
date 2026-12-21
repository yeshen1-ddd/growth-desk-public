/**
 * 投递状态与「到期待跟进」判定：求职模块和今日页分组共用
 * （任务 77 从 modules/career/logic.js 挪来；那里照旧转发这些导出）。
 */
import { isValidDateKey } from './date.js';

export const STATUSES = Object.freeze(['待投','已投','笔试','一面','二面','HR面','Offer','已拒','放弃']);
export const isEndedStatus = s => STATUSES.slice(6).includes(s);
const DAY = 86400000;

export function dayValue(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('日期格式应为 YYYY-MM-DD');
  // 用 UTC 午夜表示本地日历上的一天，跨夏令时也不会少算一天。
  const ms = Date.parse(date + 'T00:00:00Z');
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== date) throw new Error('日期不存在');
  return ms;
}

export function dueApplications(apps, today) {
  const end = dayValue(today);
  return apps.filter(a => a.nextFollowUp && isValidDateKey(a.nextFollowUp) && !isEndedStatus(a.status))
    .map(application => ({application, overdueDays: (end - dayValue(application.nextFollowUp)) / DAY}))
    .filter(x => x.overdueDays >= 0).sort((a,b) => b.overdueDays - a.overdueDays);
}
