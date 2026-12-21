/**
 * 本地日期工具（按设备本地时区计算 YYYY-MM-DD）
 * 注意：绝不使用 toISOString().slice(0, 10) 生成本地日期键，避免东八区凌晨跨日偏差。
 */

const WEEKDAY_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * 校验字符串是否为合法的日历日期键 YYYY-MM-DD
 * @param {unknown} str
 * @returns {boolean}
 */
export function isValidDateKey(str) {
  if (typeof str !== 'string') return false;
  const m = DATE_KEY_RE.exec(str);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(year, month - 1, day);
  return (
    d.getFullYear() === year &&
    d.getMonth() === month - 1 &&
    d.getDate() === day
  );
}

/**
 * 将 Date 对象格式化为设备本地时区的 YYYY-MM-DD
 * @param {Date} [now=new Date()]
 * @returns {string}
 */
export function todayKey(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(d.getTime())) {
    throw new Error('无效的日期对象');
  }
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/**
 * 将任意日期输入（YYYY-MM-DD、Date、时间戳、ISO 字符串）转为本地日期键 YYYY-MM-DD
 * @param {string | number | Date} input
 * @returns {string}
 */
export function toDateKey(input) {
  if (typeof input === 'string' && DATE_KEY_RE.test(input)) {
    if (!isValidDateKey(input)) {
      throw new Error(`无效的日期键: ${input}`);
    }
    return input;
  }
  return todayKey(input instanceof Date ? input : new Date(input));
}

/**
 * 将 YYYY-MM-DD 解析为本地时区当天 00:00:00 的 Date 对象
 * @param {string} dateKey
 * @returns {Date}
 */
export function parseDateKey(dateKey) {
  if (!isValidDateKey(dateKey)) {
    throw new Error(`无效的日期键: ${dateKey}`);
  }
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0);
}

/**
 * 在日期键上加减天数，返回新的 YYYY-MM-DD
 * @param {string} dateKey
 * @param {number} deltaDays
 * @returns {string}
 */
export function addDays(dateKey, deltaDays) {
  const d = parseDateKey(dateKey);
  // 使用正午 12 点加减避免夏令时切换导致跨天误差
  const noon = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0, 0);
  noon.setDate(noon.getDate() + Number(deltaDays));
  return todayKey(noon);
}

/**
 * 计算两个日期键相差的自然日数（dateKeyA - dateKeyB）
 * 例如 diffDays('2026-11-25', '2026-11-20') === 5
 * @param {string} dateKeyA
 * @param {string} dateKeyB
 * @returns {number}
 */
export function diffDays(dateKeyA, dateKeyB) {
  if (!isValidDateKey(dateKeyA) || !isValidDateKey(dateKeyB)) {
    throw new Error(`无效的日期键对比: ${dateKeyA}, ${dateKeyB}`);
  }
  const [y1, m1, d1] = dateKeyA.split('-').map(Number);
  const [y2, m2, d2] = dateKeyB.split('-').map(Number);
  const utc1 = Date.UTC(y1, m1 - 1, d1);
  const utc2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((utc1 - utc2) / 86400000);
}

/**
 * 生成最近 N 天的日期键数组（按从旧到新排列，包含结束日）
 * @param {number} days
 * @param {string} [endDateKey=todayKey()]
 * @returns {string[]}
 */
export function recentDateKeys(days, endDateKey = todayKey()) {
  const count = Math.max(0, Math.trunc(days));
  const result = [];
  for (let i = count - 1; i >= 0; i--) {
    result.push(addDays(endDateKey, -i));
  }
  return result;
}

/**
 * 返回中国习惯的星期序号（周一=1 ... 周日=7）
 * @param {string} dateKey
 * @returns {number}
 */
export function weekdayIndex(dateKey) {
  const d = parseDateKey(dateKey);
  const day = d.getDay();
  return day === 0 ? 7 : day;
}

/**
 * 返回星期中文名（周一 .. 周日）
 * @param {string} dateKey
 * @returns {string}
 */
export function weekdayLabel(dateKey) {
  const d = parseDateKey(dateKey);
  return WEEKDAY_CN[d.getDay()];
}

/**
 * 获取指定日期所在周的周一日期键（周一作为一周开始）
 * @param {string} [dateKey=todayKey()]
 * @returns {string}
 */
export function startOfWeekKey(dateKey = todayKey()) {
  const idx = weekdayIndex(dateKey);
  return addDays(dateKey, -(idx - 1));
}

/**
 * 格式化为友好的中文日期（如 "11月25日 周三" 或 "2026年11月25日 周三"）
 * @param {string} dateKey
 * @param {{ withYear?: boolean, withWeekday?: boolean }} [opts]
 * @returns {string}
 */
export function formatDateCN(dateKey, opts = {}) {
  const { withYear = false, withWeekday = true } = opts;
  const d = parseDateKey(dateKey);
  const base = withYear
    ? `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`
    : `${d.getMonth() + 1}月${d.getDate()}日`;
  return withWeekday ? `${base} ${WEEKDAY_CN[d.getDay()]}` : base;
}

/**
 * 返回相对日期文案（今天 / 昨天 / 明天 / X天后 / X天前）
 * @param {string} dateKey
 * @param {string} [baseKey=todayKey()]
 * @returns {string}
 */
export function formatRelativeDays(dateKey, baseKey = todayKey()) {
  const delta = diffDays(dateKey, baseKey);
  if (delta === 0) return '今天';
  if (delta === -1) return '昨天';
  if (delta === 1) return '明天';
  return delta > 0 ? `${delta} 天后` : `${Math.abs(delta)} 天前`;
}

/**
 * 按本地小时返回平静的时段问候语
 * @param {Date} [now=new Date()]
 * @returns {string}
 */
export function greetingByHour(now = new Date()) {
  const h = now.getHours();
  if (h < 6) return '夜深了';
  if (h < 11) return '早上好';
  if (h < 14) return '中午好';
  if (h < 18) return '下午好';
  return '晚上好';
}

/**
 * 获取当前时间的 ISO 字符串（用于 createdAt / updatedAt）
 * @param {Date} [now=new Date()]
 * @returns {string}
 */
export function nowISO(now = new Date()) {
  return (now instanceof Date ? now : new Date(now)).toISOString();
}

/**
 * 计算某个 ISO 时间距离现在过去了多少天（向下取整，无效返回 null）
 * @param {string | null | undefined} isoStr
 * @param {Date} [now=new Date()]
 * @returns {number | null}
 */
export function daysSinceISO(isoStr, now = new Date()) {
  if (!isoStr || typeof isoStr !== 'string') return null;
  const ts = Date.parse(isoStr);
  if (Number.isNaN(ts)) return null;
  const diffMs = Math.max(0, now.getTime() - ts);
  return Math.floor(diffMs / 86400000);
}
