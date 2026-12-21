/**
 * 本周回顾的入口信息：页面地址，以及「现在是不是周日晚上」（上海时间 18:00 起）。
 * 成长模块的回顾页和今日页的周日晚提醒共用（任务 77 从 modules/growth/weekly.js 挪来，那里照旧转发）。
 */
export const WEEKLY_PATH = '/growth/weekly';

export function sundayEvening(ms = Date.now()) {
  const local = new Date(ms + 8*3600000);
  return local.getUTCDay() === 0 && local.getUTCHours() >= 18;
}
