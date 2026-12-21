import { validateJdReport } from './ai-prompts.js';
import { isValidDateKey, formatDateCN, formatRelativeDays } from '../../core/date.js';
import { STATUSES, dayValue, dueApplications, isEndedStatus } from '../../core/career-due.js';

// 投递状态与到期跟进判定在 core/career-due.js（今日页分组也要用）；这里照旧转发
export { STATUSES, dueApplications, isEndedStatus };
export const INITIAL_STATUSES = Object.freeze(['待投','已投']);
export const CHANNELS = Object.freeze(['Boss直聘','实习僧','官网','内推','牛客','其他']);
// 新建时填写、之后可在详情页修改的基础信息（顺序即修改记录里的显示顺序）。
export const EDIT_FIELDS = Object.freeze([['company','公司'],['role','岗位'],['city','城市'],['channel','投递渠道'],['link','岗位链接'],['notes','备注']]);
export const FOLLOW_UP_DAYS = Object.freeze([3, 7, 14]);
const ended = isEndedStatus;
const DAY = 86400000;

function requireText(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(label + '不能为空');
  return value.trim();
}
function isHttpUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  try { return ['http:', 'https:'].includes(new URL(value.trim()).protocol); } catch { return false; }
}
function httpUrl(value) {
  const s = requireText(value, '链接');
  if (isHttpUrl(s)) return s;
  throw new Error('链接必须是完整的 HTTP(S) 地址');
}
function stamp(now) {
  if (typeof now !== 'string' || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d\d:\d\d)$/.test(now) || !Number.isFinite(Date.parse(now))) throw new Error('请提供含时区的 ISO 时间');
  dayValue(now.slice(0, 10));
  return new Date(now).toISOString();
}
function meta({id, now}) {
  const at = stamp(now);
  return {id: requireText(id, '记录编号'), createdAt: at, updatedAt: at};
}

const dayAfter = (today, days) => new Date(dayValue(today) + days * DAY).toISOString().slice(0, 10);
const notesText = v => (v || '').replace(/\r\n?/g, '\n').trim();

// 表单字段级校验：供新增与编辑表单将错误直接标在对应输入框下方并聚焦。
export function validateApplicationInput(input = {}, {keepChannel = '', checkFollowUp = false} = {}) {
  const errors = {};
  if (typeof input.company !== 'string' || !input.company.trim()) errors.company = '请填写公司名称';
  if (typeof input.role !== 'string' || !input.role.trim()) errors.role = '请填写投递岗位';
  if (input.city !== undefined && (typeof input.city !== 'string' || !input.city.trim())) errors.city = '请填写所在城市';
  const channel = input.channel || '';
  if (channel && channel !== keepChannel && !CHANNELS.includes(channel)) errors.channel = '请选择列表中的投递渠道';
  const link = typeof input.link === 'string' ? input.link.trim() : '';
  if (link && !isHttpUrl(link)) errors.link = '请输入以 http:// 或 https:// 开头的完整链接';
  if (checkFollowUp && input.nextFollowUp && !isValidDateKey(input.nextFollowUp)) {
    errors.nextFollowUp = '请选择有效的跟进日期';
  }
  return {ok: Object.keys(errors).length === 0, errors};
}

// 新增与编辑共用的基础信息校验；keepChannel 允许原样保留库外的旧渠道值（不改就不报错）。
function basicInfo(input, keepChannel = '') {
  const channel = input.channel || '';
  if (channel && channel !== keepChannel && !CHANNELS.includes(channel)) throw new Error('投递渠道无效');
  if (input.notes != null && typeof input.notes !== 'string') throw new Error('备注必须是文本');
  const link = typeof input.link === 'string' ? input.link.trim() : input.link;
  return {company: requireText(input.company, '公司'), role: requireText(input.role, '岗位'), city: requireText(input.city, '城市'),
    channel, link: link ? httpUrl(link) : '', notes: notesText(input.notes)};
}

export function createApplication(input, {id, now, today, defaultCity = '广州'}) {
  dayValue(today);
  const record = meta({id, now});
  const status = input.status ?? STATUSES[0];
  if (!INITIAL_STATUSES.includes(status)) throw new Error('初始状态只能是待投或已投');
  const info = basicInfo({...input, city: input.city || defaultCity});
  if (input.nextFollowUp) dayValue(input.nextFollowUp);
  const nextFollowUp = input.nextFollowUp || (status === '已投' ? dayAfter(today, 7) : '');
  const history = status === '已投'
    ? [{status: '待投', date: today, at: record.createdAt}, {status: '已投', date: today, at: record.createdAt}]
    : [{status: '待投', date: today, at: record.createdAt}];
  return {...record, ...info, status, nextFollowUp, matchScore: null, history, questions: []};
}

// 修改基础信息：只写入真正改动的字段，并在 history 追加一条不含 status 的修改记录，状态统计不受影响。
export function updateApplication(app, input, {now, today}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('修改内容无效');
  dayValue(today);
  const before = Object.fromEntries(EDIT_FIELDS.map(([k]) => [k, typeof app[k] === 'string' ? app[k] : '']));
  const merged = Object.fromEntries(EDIT_FIELDS.map(([k]) => [k, input[k] !== undefined ? input[k] : before[k]]));
  const after = basicInfo(merged, before.channel);
  const changes = EDIT_FIELDS.filter(([k]) => after[k] !== (k === 'notes' ? notesText(before.notes) : before[k]))
    .map(([field, label]) => ({field, label, from: before[field], to: after[field]}));
  if (!changes.length) return app;
  const at = stamp(now);
  return {...app, ...Object.fromEntries(changes.map(x => [x.field, x.to])), updatedAt: at,
    history: [...(Array.isArray(app.history) ? app.history : []), {type: 'edit', date: today, at, changes}]};
}

// 统一中文短日期：同年显示「11月25日」，跨年显示「2025年11月25日」，非法日期原样返回防崩。
export function displayDate(dateKey, today) {
  if (!dateKey) return '';
  if (!isValidDateKey(dateKey)) return String(dateKey);
  const withYear = !isValidDateKey(today) || dateKey.slice(0, 4) !== today.slice(0, 4);
  return formatDateCN(dateKey, {withYear, withWeekday: false});
}

// 列表行副标题：只展示已知信息，隐藏「匹配 未知」「跟进 未设」等噪音；hideFollowUp 为真时省略跟进日（已由到期徽标表达）。
export function applicationSubtitle(app, today, {hideFollowUp = false, hideStatus = false} = {}) {
  const parts = hideStatus ? [] : [app?.status || '未知'];
  if (app?.matchScore != null) parts.push('匹配 ' + app.matchScore + '/10');
  if (!hideFollowUp && app?.nextFollowUp && !ended(app?.status)) parts.push('跟进 ' + displayDate(app.nextFollowUp, today));
  return parts.join(' · ');
}

// 投递阶段徽标语义色（v3 5.5）：Offer=完成绿；进行中阶段=墨水蓝；待投/已拒/放弃=中性灰。
export function statusTone(status) {
  if (status === 'Offer') return 'success';
  if (['已投', '笔试', '一面', '二面', 'HR面'].includes(status)) return 'primary';
  return 'default';
}

// 到期跟进提示（v3 5.5）：「过期」与「今天」同属需要跟进，统一使用 warning 留意橙；文案与「今天要处理」清单同为「过期 N 天」。
export function dueBadge(overdueDays) {
  if (overdueDays === undefined || overdueDays === null || overdueDays < 0) return null;
  return overdueDays === 0
    ? {text: '今天', tone: 'warning'}
    : {text: '过期 ' + overdueDays + ' 天', tone: 'warning'};
}

const brief = v => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim(), chars = Array.from(s);
  return !s ? '（空）' : chars.length > 16 ? chars.slice(0, 16).join('') + '…' : s;
};
// 状态与修改记录的一行展示文字；传 today 时将日期转为中文月日，不传则保留原始日期键以兼容旧测试。
export function historyLine(h, {today} = {}) {
  const rawDate = typeof h?.date === 'string' ? h.date : '';
  const date = today && rawDate ? displayDate(rawDate, today) : rawDate;
  if (h?.type === 'edit') return date + '　修改 ' + (Array.isArray(h.changes) ? h.changes : [])
    .map(x => (x?.label || x?.field || '信息') + '：' + brief(x?.from) + ' → ' + brief(x?.to)).join('；');
  return date + '　' + (h?.status || '未知');
}

// 删除前的确认文字：写清会一起删掉的报告和面试题数量，提醒可先导出备份。
export function deletionSummary(app, reports = []) {
  const reportCount = reports.filter(r => r?.applicationId === app.id).length;
  const questions = Array.isArray(app.questions) ? app.questions : [];
  const answeredCount = questions.filter(q => typeof q?.answer === 'string' && q.answer.trim()).length;
  return {reportCount, questionCount: questions.length, answeredCount, title: '删除「' + app.company + ' · ' + app.role + '」？',
    message: '会一并删除这条投递的 ' + reportCount + ' 份 JD 报告和 ' + questions.length + ' 道面试题' +
      (answeredCount ? '（其中 ' + answeredCount + ' 道写了回答）' : '') +
      '，删除后无法恢复。想留底可以先到「设置 → 备份与恢复」导出备份（设置在「今日」页右上角）。'};
}

const canMove = (from, to) => {
  const i = STATUSES.indexOf(from), j = STATUSES.indexOf(to);
  if (i < 0 || j < 0 || from === to || ended(from)) return false;
  return i === 0 ? ['已投','放弃'].includes(to) : j > i;
};
// 详情页快捷状态按钮：按状态顺序列出当前允许推进到的状态。
export function nextStatuses(app) {
  return STATUSES.filter(s => canMove(app?.status, s));
}

export function transitionApplication(app, status, {now, today}) {
  if (!STATUSES.includes(status) || !STATUSES.includes(app.status)) throw new Error('投递状态无效');
  if (app.status === status) return app;
  if (!canMove(app.status, status)) throw new Error('不能进行此次状态变更');
  const todayMs = dayValue(today);
  const at = stamp(now);
  let nextFollowUp = app.nextFollowUp || '';
  if (ended(status)) {
    nextFollowUp = '';
  } else if (!nextFollowUp || !isValidDateKey(nextFollowUp) || dayValue(nextFollowUp) <= todayMs) {
    nextFollowUp = dayAfter(today, 7);
  }
  return {...app, status, updatedAt: at, nextFollowUp,
    history: [...app.history, {status, at, date: today}]};
}

// 记下刚刚这一次状态推进，供「撤销」使用；没有变化时返回 null。
export function undoToken(before, after) {
  if (before === after || before.status === after.status) return null;
  return {at: after.history.at(-1).at, status: after.status, prevStatus: before.status, followUp: after.nextFollowUp, prevFollowUp: before.nextFollowUp};
}
// 撤销误点：仅当最后一条记录仍是这次状态推进时，恢复原状态并去掉这条历史；之后手改过的跟进日期保留。
export function undoTransition(app, token, now) {
  const last = Array.isArray(app.history) ? app.history.at(-1) : null;
  if (!token || !STATUSES.includes(token.prevStatus) || app.status !== token.status || !last || last.type || last.status !== token.status || last.at !== token.at)
    throw new Error('这条投递之后又有新的记录，无法撤销');
  return {...app, status: token.prevStatus, nextFollowUp: app.nextFollowUp === token.followUp ? token.prevFollowUp : app.nextFollowUp,
    history: app.history.slice(0, -1), updatedAt: stamp(now)};
}

export function setFollowUp(app, date, now) {
  if (date !== '') dayValue(date);
  return {...app, nextFollowUp: date, updatedAt: stamp(now)};
}
// 详情页「下次跟进：…」文字；旧备份里格式不对的日期原样显示，不让整页报错。
export function followUpLabel(date, today) {
  if (!date) return '未设置';
  if (!isValidDateKey(date) || !isValidDateKey(today)) return String(date);
  const withYear = date.slice(0, 4) !== today.slice(0, 4);
  return formatDateCN(date, {withYear, withWeekday: true}) + '（' + formatRelativeDays(date, today) + '）';
}
// 「N 天后跟进」快捷按钮：从今天起算，不新增状态历史。
export function snoozeFollowUp(app, days, {today, now}) {
  if (!Number.isSafeInteger(days) || days < 1 || days > 365) throw new Error('跟进天数应为 1 到 365 的整数');
  return setFollowUp(app, dayAfter(today, days), now);
}

export function filterApplications(apps, segment = '全部', query = '') {
  if (!['全部','进行中','已结束'].includes(segment)) throw new Error('列表分段无效');
  const term = query.trim().toLowerCase();
  return apps.filter(a => (segment === '全部' || ended(a.status) === (segment === '已结束')) && a.company.toLowerCase().includes(term));
}

// 列表排序：「进行中」按下次跟进日期升序（有跟进日的在前，最早到期优先），其余按最近更新时间倒序。
export function sortApplications(apps, segment = '全部') {
  const byUpdated = (a, b) => String(b?.updatedAt || '').localeCompare(String(a?.updatedAt || ''));
  return [...apps].sort((a, b) => {
    if (segment === '进行中') {
      const fa = a?.nextFollowUp || '', fb = b?.nextFollowUp || '';
      if (fa && fb) return fa.localeCompare(fb) || byUpdated(a, b);
      if (fa !== fb) return fa ? -1 : 1;
    }
    return byUpdated(a, b);
  });
}

export function careerStats(apps, today, weeklyGoal = null) {
  if (weeklyGoal !== null && (!Number.isSafeInteger(weeklyGoal) || weeklyGoal < 0)) throw new Error('每周目标应为非负整数');
  const end = dayValue(today);
  const monday = end - (new Date(end).getUTCDay() + 6) % 7 * DAY;
  const counts = Object.fromEntries(STATUSES.map(s => [s, 0]));
  let applied = 0, interviewed = 0, weekCount = 0;
  for (const a of apps) {
    counts[a.status]++;
    const first = a.history.find(h => h.status === '已投');
    if (!first) continue;
    applied++;
    if (a.history.some(h => ['一面','二面','HR面'].includes(h.status))) interviewed++;
    const date = dayValue(first.date);
    if (monday <= date && date <= end) weekCount++;
  }
  return {counts, applied, interviewed, interviewRate: applied ? interviewed / applied : 0, weekCount, weeklyGoal};
}
export function todaySummary(apps, today, goal) {
  const {weekCount, weeklyGoal} = careerStats(apps, today, goal);
  const due = dueApplications(apps, today);
  return {
    followUps: due.slice(0, 3),
    dueCount: due.length,
    group: due.length > 0 ? 'now' : 'today',
    weekCount,
    weeklyGoal,
  };
}

// 求职首页结论块与今日页「求职」清单行共用的同一口径摘要。
export function buildCareerGlance(apps, today, weeklyGoal = null) {
  const s = todaySummary(apps, today, weeklyGoal);
  const weekText = '本周已投 ' + s.weekCount + (s.weeklyGoal ? ' / ' + s.weeklyGoal : '') + ' 份';
  const dueParts = s.followUps.map(x => x.application.company + (x.overdueDays > 0 ? ' 过期 ' + x.overdueDays + ' 天' : ' 今天'));
  const glance = s.dueCount > 0
    ? {
        label: '求职',
        value: s.dueCount + ' 家待跟进',
        detail: dueParts.slice(0, 2).join(' · ') + (s.dueCount > 2 ? ' 等' : ''),
        state: 'alert',
        path: s.dueCount === 1 ? '/career/app/' + encodeURIComponent(s.followUps[0].application.id) : '/career',
      }
    : {
        label: '求职',
        value: '今天不用跟进',
        detail: weekText,
        state: 'rest',
        path: '/career',
      };
  return {summary: s, weekText, glance};
}

// JD 草稿存在投递记录的 jdDraft / jdDraftAt 上；旧记录没有这两个字段时视为没有草稿。
const dropDraft = ({jdDraft, jdDraftAt, ...rest}) => rest;
export function jdDraftOf(app) {
  return typeof app?.jdDraft === 'string' ? app.jdDraft : '';
}
export function setJdDraft(app, text, now) {
  if (typeof text !== 'string') throw new Error('JD 草稿必须是文本');
  const at = stamp(now);
  if (!text.trim()) return 'jdDraft' in app || 'jdDraftAt' in app ? {...dropDraft(app), updatedAt: at} : app;
  return text === app.jdDraft ? app : {...app, jdDraft: text, jdDraftAt: at, updatedAt: at};
}
export function formatStamp(iso) {
  const d = new Date(iso);
  if (typeof iso !== 'string' || !Number.isFinite(d.getTime())) return '';
  const p = n => String(n).padStart(2, '0');
  return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

export function saveJdReport(app, value, {jd, resume, id, now}) {
  requireText(jd, 'JD'); requireText(resume, '简历');
  const result = validateJdReport(value, resume);
  if (!result.ok) throw new Error(result.errors.join('；'));
  const report = {...result.data, ...meta({id, now}), applicationId: app.id, jd};
  // 分析的正是当前草稿时一并清除；草稿已换成别的内容则保留。
  const rest = jdDraftOf(app).trim() === jd.trim() ? dropDraft(app) : app;
  return {report, application: {...rest, updatedAt: report.updatedAt, matchScore: report.matchScore}};
}
export function addQuestion(app, text, context) {
  const question = requireText(text, '面试题');
  if (app.questions.some(q => q.question === question)) return app;
  const row = {...meta(context), question, answer: '', prepared: false};
  if (app.questions.some(q => q.id === row.id)) throw new Error('面试题编号重复');
  return {...app, updatedAt: row.updatedAt, questions: [...app.questions, row]};
}
export function updateQuestion(app, id, answer, prepared, now) {
  if (!app.questions.some(q => q.id === id)) throw new Error('未找到面试题');
  if (typeof answer !== 'string' || typeof prepared !== 'boolean') throw new Error('回答须为文本，准备标记须为布尔值');
  const updatedAt = stamp(now);
  return {...app, updatedAt, questions: app.questions.map(q => q.id === id ? {...q, updatedAt, answer, prepared} : q)};
}

export function parseCompanyImport(text, existing = []) {
  let input;
  try { input = JSON.parse(text); } catch { return {ok:false, data:null, errors:['公司数据格式不对，请粘贴完整的列表'], duplicates:[]}; }
  if (!Array.isArray(input)) return {ok:false, data:null, errors:['公司数据格式不对，请粘贴完整的列表'], duplicates:[]};
  const data = [], errors = [], duplicates = [];
  const key = name => name.trim().normalize('NFKC').toLowerCase();
  const known = new Set(existing.map(c => key(c.name)));
  input.forEach((c, i) => {
    try {
      if (!c || typeof c !== 'object' || Array.isArray(c)) throw new Error('公司条目格式不对');
      const labels = {name:'公司名称', sector:'行业方向', district:'区域', matchReason:'匹配理由'};
      const row = Object.fromEntries(Object.entries(labels).map(([k,label]) => [k, requireText(c[k], label)]));
      const strings = (v,k) => {
        if (!Array.isArray(v)) throw new Error(k + '格式不对，应为列表');
        return v.map(s => requireText(s, k));
      };
      row.techStack = Array.isArray(c.techStack) ? strings(c.techStack, '技术栈').join('、') : requireText(c.techStack, '技术栈');
      if (!['高','中','低'].includes(c.match)) throw new Error('匹配度只能是高、中或低');
      row.match = c.match;
      row.channels = strings(c.channels,'投递渠道');
      if (!Array.isArray(c.sources)) throw new Error('来源格式不对，应为列表');
      row.sources = c.sources.map(s => {
        if (!s || typeof s !== 'object') throw new Error('来源条目格式不对');
        dayValue(s.date);
        return {title: requireText(s.title, '来源标题'), url: httpUrl(s.url), date:s.date};
      });
      if (known.has(key(row.name))) duplicates.push(row.name);
      else { known.add(key(row.name)); data.push(row); }
    } catch (e) { errors.push('第 ' + (i+1) + ' 家：' + e.message); }
  });
  return {ok: !errors.length, data: errors.length ? null : data, errors, duplicates};
}
export function companyRecord(row, context) {
  return {...row, ...meta(context)};
}
// 二级页左上角「返回」的去处：报告回所属投递，面试准备回详情，从公司新建回公司库，其余回投递列表。
export function backTarget(path, query = {}, report = null) {
  const seg = String(path || '').split('/').filter(Boolean);
  if (seg[0] !== 'career') return '/career';
  if (seg[1] === 'report' && seg.length === 3) return report?.applicationId ? '/career/app/' + encodeURIComponent(report.applicationId) : '/career';
  if (seg[1] === 'app' && seg.length === 4 && seg[3] === 'questions') return '/career/app/' + seg[2];
  if (seg[1] === 'new' && seg.length === 2) return query?.company ? '/career/companies' : '/career';
  return '/career';
}

export function applicationFromCompany(company, input, context) {
  const channel = company.channels.find(c => CHANNELS.includes(c)) || (company.channels.length ? '其他' : '');
  return {...createApplication({...input, company:company.name, channel:input.channel ?? channel}, context), companyId: company.id};
}
