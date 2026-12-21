// 任务21：求职模块体验补全（编辑、删除、JD 草稿、返回路径、快捷状态与跟进）
import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../logic.js';
import * as A from '../actions.js';
import {createDraftSaver, bindDraftLifecycle} from '../draft.js';
import career from '../index.js';
import {up, rememberPage} from '../views.js';
import {createMemoryDB, createSettingsHelper} from '../../../core/db.js';
import {createBackupPayload, validateBackupPayload, importBackup} from '../../../core/backup.js';
import * as dateUtils from '../../../core/date.js';

const TODAY = '2026-11-27';
const at = (today = TODAY, time = '10:00:00') => today + 'T' + time + '+08:00';
const base = (extra = {}) => L.createApplication({company:'样例科技', role:'后端实习', channel:'官网', link:'https://example.org/a', notes:'旧备注', ...extra},
  {id:'A', today:TODAY, now:at()});
const report = {matchScore:8, verdict:'投', hardRequirements:[], matches:[{point:'接口',evidence:'实现订单查询'}],
  gaps:[], resumeEdits:[], interviewQuestions:['如何排查慢查询？']};
const RESUME = '实现订单查询接口';

// 用内存数据库搭一个最小上下文：记录弹窗、跳转和提示，不依赖浏览器。
function setup({confirm = true} = {}) {
  const db = createMemoryDB(), calls = {navigate:[], toast:[], confirm:[]};
  let n = 0, clock = Date.parse(at());
  const c = {db, settings:createSettingsHelper(db), date:{...dateUtils, todayKey:() => TODAY, nowISO:() => new Date(clock += 1000).toISOString()},
    ids:{uid:p => p + '_' + (++n)}, navigate:(path, opts) => calls.navigate.push([path, opts]), toast:m => calls.toast.push(m),
    ui:{confirmDialog:async o => { calls.confirm.push(o); return confirm; }}};
  return {db, c, calls};
}

test('编辑基础信息：只改动过的字段写入修改记录，状态、跟进和面试题不受影响', () => {
  const a = L.transitionApplication(base(), '已投', {today:TODAY, now:at()});
  const b = L.updateApplication(a, {company:' 样例科技（广州） ', role:'后端实习', city:'深圳', channel:'内推', link:'', notes:'一面周五 15:00'}, {today:'2026-11-28', now:at('2026-11-28')});
  assert.deepEqual([b.company, b.city, b.channel, b.link, b.notes], ['样例科技（广州）', '深圳', '内推', '', '一面周五 15:00']);
  assert.deepEqual([b.status, b.nextFollowUp, b.questions, b.matchScore], [a.status, a.nextFollowUp, a.questions, a.matchScore]);
  const entry = b.history.at(-1);
  assert.deepEqual(b.history.slice(0, -1), a.history);
  assert.equal(entry.type, 'edit'); assert.equal(entry.date, '2026-11-28'); assert.equal(entry.at, b.updatedAt);
  assert.deepEqual(entry.changes.map(x => [x.field, x.from, x.to]), [
    ['company', '样例科技', '样例科技（广州）'], ['city', '广州', '深圳'], ['channel', '官网', '内推'],
    ['link', 'https://example.org/a', ''], ['notes', '旧备注', '一面周五 15:00']]);
  assert.equal(a.company, '样例科技', '不修改原记录');
  // 编辑条目不带 status/to，按时间线统计的投递、进面与本周数量保持不变。
  assert.ok(!('status' in entry) && !('to' in entry));
  assert.deepEqual(L.careerStats([b], TODAY, 3), L.careerStats([a], TODAY, 3));
  assert.deepEqual(L.dueApplications([b], '2026-12-04').length, 1);
});

test('编辑基础信息：没有改动返回原对象；必填、渠道和链接校验与新增一致；兼容缺字段的旧记录', () => {
  const a = base();
  assert.equal(L.updateApplication(a, {company:' 样例科技 ', notes:'旧备注\r\n'}, {today:TODAY, now:at()}), a);
  for (const patch of [{company:' '}, {role:''}, {city:''}, {channel:'朋友圈'}, {link:'javascript:alert(1)'}, {link:'example.org'}, {notes:3}])
    assert.throws(() => L.updateApplication(a, patch, {today:TODAY, now:at()}), Error, JSON.stringify(patch));
  assert.throws(() => L.updateApplication(a, {role:'新岗位'}, {today:'2026-02-30', now:at()}));
  const legacy = {id:'old', company:'旧公司', role:'旧岗位', city:'广州', status:'待投', history:[{status:'待投', date:TODAY, at:at()}]};
  const b = L.updateApplication(legacy, {link:'https://example.org/job', notes:'补充'}, {today:TODAY, now:at()});
  assert.deepEqual(b.history.at(-1).changes.map(x => [x.field, x.from, x.to]), [['link', '', 'https://example.org/job'], ['notes', '', '补充']]);
  // 库外的旧渠道值未被改动时可以保留，不会被强制改成空。
  const odd = {...base(), channel:'校园宣讲'};
  assert.equal(L.updateApplication(odd, {channel:'校园宣讲'}, {today:TODAY, now:at()}), odd);
  assert.throws(() => L.updateApplication(odd, {channel:'另一个渠道'}, {today:TODAY, now:at()}));
  // 局部补丁里未定义字段不会抹掉原备注，非对象入参抛出中文错误。
  const partial = L.updateApplication(a, {role:'新岗位', notes:undefined}, {today:TODAY, now:at()});
  assert.equal(partial.notes, '旧备注');
  for (const bad of [null, undefined, [], 'x']) assert.throws(() => L.updateApplication(a, bad, {today:TODAY, now:at()}), /修改内容无效/);
});

test('状态与修改记录显示：状态条目照旧，修改条目列出字段并截断长文本', () => {
  const b = L.updateApplication(base(), {notes:'这是一段很长很长的备注内容，用来测试列表里的截断显示', link:''}, {today:TODAY, now:at()});
  assert.equal(L.historyLine(b.history[0]), TODAY + '　待投');
  assert.equal(L.historyLine(b.history[1]), TODAY + '　修改 岗位链接：https://example.… → （空）；备注：旧备注 → 这是一段很长很长的备注内容，用来…');
  assert.equal(L.historyLine({}), '　未知');
});

test('删除确认：写清关联报告与面试题数量（含已写回答），并提示先去设置导出备份', () => {
  const a = {...base(), questions:[{id:'q1', question:'一', answer:'要点', prepared:true}, {id:'q2', question:'二', answer:' '}, {id:'q3', question:'三', answer:''}]};
  const s = L.deletionSummary(a, [{id:'r1', applicationId:'A'}, {id:'r2', applicationId:'A'}, {id:'r3', applicationId:'B'}]);
  assert.deepEqual([s.reportCount, s.questionCount, s.answeredCount], [2, 3, 1]);
  assert.equal(s.title, '删除「样例科技 · 后端实习」？');
  for (const part of ['2 份 JD 报告', '3 道面试题', '1 道写了回答', '无法恢复', '设置 → 备份与恢复', '导出备份']) assert.ok(s.message.includes(part), part);
  const none = L.deletionSummary({id:'old', company:'旧', role:'岗'}, []);
  assert.deepEqual([none.reportCount, none.questionCount], [0, 0]);
  assert.ok(none.message.includes('0 份 JD 报告和 0 道面试题'));
});

test('删除投递：取消不动数据；确认后连带删除本条的报告，列表、统计和今日卡片同步', async () => {
  const {db, c, calls} = setup({confirm:false});
  const keep = L.transitionApplication(L.createApplication({company:'保留公司', role:'岗'}, {id:'K', today:TODAY, now:at()}), '已投', {today:TODAY, now:at()});
  const gone = {...L.transitionApplication(base(), '已投', {today:TODAY, now:at()}), nextFollowUp:TODAY,
    questions:[{id:'q1', question:'一', answer:'', prepared:false}]};
  await db.putMany('applications', [keep, gone]);
  await db.putMany('jdReports', [{id:'r1', applicationId:'A'}, {id:'r2', applicationId:'A'}, {id:'r3', applicationId:'K'}]);
  assert.equal(await A.removeApplication(c, 'A'), false);
  assert.equal(await db.count('applications'), 2); assert.equal(await db.count('jdReports'), 3);
  assert.match(calls.confirm[0].message, /2 份 JD 报告和 1 道面试题/); assert.equal(calls.confirm[0].danger, true);
  c.ui.confirmDialog = async () => true;
  assert.equal(await A.removeApplication(c, 'A'), true);
  assert.equal(await db.get('applications', 'A'), undefined);
  assert.deepEqual((await db.getAll('jdReports')).map(r => r.id), ['r3']);
  assert.deepEqual(calls.navigate.at(-1), ['/career', {replace:true}]);
  assert.match(calls.toast.at(-1), /已删除/);
  const apps = await db.getAll('applications');
  assert.deepEqual(L.filterApplications(apps, '全部').map(a => a.id), ['K']);
  assert.deepEqual([L.careerStats(apps, TODAY).applied, L.todaySummary(apps, TODAY, 2).followUps.length, L.todaySummary(apps, TODAY, 2).weekCount], [1, 0, 1]);
  await assert.rejects(A.removeApplication(c, 'A'), /未找到/);
});

test('保存编辑：读取最新记录再写入，没有改动时不写库', async () => {
  const {db, c, calls} = setup();
  await db.put('applications', base());
  const saved = await A.saveInfo(c, 'A', {company:'样例科技', role:'Java 后端实习', city:'广州', channel:'官网', link:'https://example.org/a', notes:'旧备注'});
  assert.equal(saved.role, 'Java 后端实习'); assert.equal((await db.get('applications', 'A')).history.at(-1).type, 'edit');
  const stamp = (await db.get('applications', 'A')).updatedAt;
  assert.equal(await A.saveInfo(c, 'A', {role:'Java 后端实习'}), null);
  assert.equal((await db.get('applications', 'A')).updatedAt, stamp);
  assert.deepEqual(calls.toast, ['已保存', '没有改动']);
});

test('JD 草稿：存到投递记录上，空白即清除；旧记录无字段时视为空', () => {
  const a = base();
  assert.equal(L.jdDraftOf(a), ''); assert.equal(L.jdDraftOf({...a, jdDraft:42}), '');
  const b = L.setJdDraft(a, '  岗位职责：后端开发\n', at(TODAY, '14:05:00'));
  assert.equal(L.jdDraftOf(b), '  岗位职责：后端开发\n'); assert.equal(b.jdDraftAt, b.updatedAt);
  assert.deepEqual(b.history, a.history, '草稿不写历史');
  assert.equal(L.setJdDraft(b, '  岗位职责：后端开发\n', at()), b);
  const cleared = L.setJdDraft(b, ' \n ', at());
  assert.ok(!('jdDraft' in cleared) && !('jdDraftAt' in cleared));
  assert.equal(L.setJdDraft(a, '', at()), a);
  assert.throws(() => L.setJdDraft(a, null, at()));
  assert.equal(L.formatStamp(new Date(2026, 10, 27, 14, 5).toISOString()), '11月27日 14:05');
  assert.equal(L.formatStamp('坏时间'), '');
});

test('JD 草稿：分析成功保存报告时清除同一份草稿，换了内容的新草稿保留', () => {
  const ctx = {resume:RESUME, id:'R', now:at()};
  const drafted = L.setJdDraft(base(), '岗位：后端\n', at());
  const saved = L.saveJdReport(drafted, report, {...ctx, jd:'岗位：后端'});
  assert.ok(!('jdDraft' in saved.application) && !('jdDraftAt' in saved.application));
  assert.equal(saved.application.matchScore, 8); assert.equal(saved.report.jd, '岗位：后端');
  assert.equal(L.saveJdReport(drafted, report, {...ctx, jd:'另一份 JD'}).application.jdDraft, '岗位：后端\n');
  assert.equal(L.saveJdReport(base(), report, {...ctx, jd:'岗位'}).application.matchScore, 8, '旧记录无草稿也能保存');
});

test('JD 草稿：防抖合并连续输入，立即保存时串行且不重复写同一内容', async () => {
  const timers = [], saves = [];
  let active = 0, maxActive = 0, failNext = false;
  const fake = {setTimeout:(fn, ms) => { timers.push({fn, ms, live:true}); return timers.length; }, clearTimeout:id => { if (timers[id - 1]) timers[id - 1].live = false; }};
  const fire = () => { for (const t of timers) if (t.live) { t.live = false; t.fn(); } };
  const errors = [];
  const saver = createDraftSaver({initial:'旧', delay:600, timers:fake, onError:e => errors.push(e.message), save:async text => {
    active++; maxActive = Math.max(maxActive, active); await new Promise(r => setTimeout(r, 5)); active--;
    if (failNext) { failNext = false; throw new Error('写入失败'); }
    saves.push(text);
  }});
  saver.schedule('岗'); saver.schedule('岗位'); saver.schedule('岗位职责');
  assert.equal(timers.filter(t => t.live).length, 1); assert.equal(timers.at(-1).ms, 600);
  fire(); await saver.flush();
  assert.deepEqual(saves, ['岗位职责']);
  saver.schedule('岗位职责'); await saver.flush();
  assert.deepEqual(saves, ['岗位职责'], '同一内容不重复写');
  saver.schedule('A'); const p1 = saver.flush(); saver.schedule('B'); const p2 = saver.flush();
  await Promise.all([p1, p2]);
  assert.deepEqual(saves, ['岗位职责', 'A', 'B']); assert.equal(maxActive, 1, '保存串行执行');
  saver.schedule('C'); await saver.cancel(); fire(); await saver.flush();
  assert.deepEqual(saves.at(-1), 'B', '取消后不再写入');
  failNext = true; saver.schedule('D'); await saver.flush();
  assert.deepEqual(errors, ['写入失败']);
  saver.schedule('D'); await saver.flush();
  assert.equal(saves.at(-1), 'D', '失败后下次还能重试');
  assert.equal(saver.saved, 'D');
  const quiet = createDraftSaver({initial:'旧', timers:fake, save:async t => saves.push(t)});
  await quiet.flush(); quiet.schedule('旧'); await quiet.flush();
  assert.equal(saves.at(-1), 'D', '初始内容不写库');
});

test('JD 草稿：写入数据库后再进入详情可恢复，保存报告后清除，备份与恢复兼容旧记录', async () => {
  const {db, c} = setup();
  await db.putMany('applications', [base(), {id:'old', company:'旧公司', role:'岗位', city:'广州', status:'待投', history:[], questions:[]}]);
  await A.saveDraft(c, 'A', '岗位：后端');
  assert.equal(L.jdDraftOf(await db.get('applications', 'A')), '岗位：后端');
  const json = JSON.stringify(createBackupPayload(await db.exportAllStores(), {exportedAt:at()}));
  assert.equal(validateBackupPayload(json).ok, true);
  const restored = createMemoryDB();
  assert.equal((await importBackup(restored, json, {mode:'replace'})).ok, true);
  assert.equal(L.jdDraftOf(await restored.get('applications', 'A')), '岗位：后端');
  assert.equal(L.jdDraftOf(await restored.get('applications', 'old')), '');
  const merged = createMemoryDB();
  await merged.put('applications', {id:'old', company:'旧公司', role:'岗位', city:'广州', status:'待投', history:[], questions:[], updatedAt:'2020-01-01T00:00:00Z'}, {preserveTimestamps:true});
  assert.equal((await importBackup(merged, json, {mode:'merge'})).ok, true);
  assert.equal(L.jdDraftOf(await merged.get('applications', 'A')), '岗位：后端');
  const r = await A.saveReport(c, 'A', report, {jd:'岗位：后端', resume:RESUME});
  const app = await db.get('applications', 'A');
  assert.equal(L.jdDraftOf(app), ''); assert.equal(app.matchScore, 8);
  assert.equal((await db.get('jdReports', r.id)).applicationId, 'A');
  await A.saveDraft(c, 'old', '新草稿'); await A.saveDraft(c, 'old', '');
  assert.ok(!('jdDraft' in await db.get('applications', 'old')));
});

test('保存 JD 报告：投递写入失败时撤回刚写的报告，草稿仍在', async () => {
  const {db, c} = setup();
  await db.put('applications', L.setJdDraft(base(), '岗位：后端', at()));
  c.db = {...db, putComputed:async () => { throw new Error('写入冲突'); }};
  await assert.rejects(A.saveReport(c, 'A', report, {jd:'岗位：后端', resume:RESUME}), /写入冲突/);
  assert.equal(await db.count('jdReports'), 0);
  assert.equal(L.jdDraftOf(await db.get('applications', 'A')), '岗位：后端');
});

test('返回路径：报告回所属投递，面试准备回详情，从公司新建回公司库，其余回列表', async () => {
  assert.equal(L.backTarget('/career/report/R', {}, {id:'R', applicationId:'app 1'}), '/career/app/app%201');
  assert.equal(L.backTarget('/career/report/R', {}, null), '/career');
  assert.equal(L.backTarget('/career/app/A%2F1/questions', {}), '/career/app/A%2F1');
  assert.equal(L.backTarget('/career/new', {company:'co_1'}), '/career/companies');
  assert.equal(L.backTarget('/career/new', {}), '/career');
  for (const p of [null, '', '/diet', '/career/stats', '/career/app/A']) assert.equal(L.backTarget(p, {}), '/career');
  const routes = Object.fromEntries(career.routes.map(r => [r.path, r]));
  for (const p of ['/career/report/:id', '/career/app/:id/questions', '/career/new']) assert.equal(routes[p].backTo, '/career/up', p);
  assert.equal(typeof routes['/career/up'].render, 'function');
  const {db, c, calls} = setup();
  await db.put('applications', base());
  await db.put('jdReports', {id:'R', applicationId:'A'});
  await db.put('jdReports', {id:'R2', applicationId:'已删'});
  for (const [page, target] of [[{path:'/career/report/R', query:{}}, '/career/app/A'], [{path:'/career/report/R2', query:{}}, '/career'],
    [{path:'/career/report/缺失', query:{}}, '/career'], [{path:'/career/app/A/questions', query:{}}, '/career/app/A'],
    [{path:'/career/new', query:{company:'co_1'}}, '/career/companies'], [null, '/career']]) {
    rememberPage(page);
    await up(null, c);
    assert.deepEqual(calls.navigate.at(-1), [target, {replace:true}], JSON.stringify(page));
  }
});

test('快捷状态：按钮只列出允许的下一步，与状态流转规则一致', () => {
  const a = base();
  assert.deepEqual(L.nextStatuses(a), ['已投', '放弃']);
  const applied = L.transitionApplication(a, '已投', {today:TODAY, now:at()});
  assert.deepEqual(L.nextStatuses(applied), ['笔试', '一面', '二面', 'HR面', 'Offer', '已拒', '放弃']);
  assert.deepEqual(L.nextStatuses({...applied, status:'一面'}), ['二面', 'HR面', 'Offer', '已拒', '放弃']);
  for (const s of ['Offer', '已拒', '放弃']) assert.deepEqual(L.nextStatuses({...applied, status:s}), []);
  for (const app of [a, applied, {...applied, status:'二面'}])
    for (const s of L.STATUSES) {
      let allowed = true;
      try { allowed = L.transitionApplication(app, s, {today:TODAY, now:at()}) !== app; } catch { allowed = false; }
      assert.equal(L.nextStatuses(app).includes(s), allowed, app.status + '→' + s);
    }
});

test('快捷状态撤销：误点后恢复原状态、去掉该条历史和自动跟进；之后另有变更则拒绝', () => {
  const a = base();
  const applied = L.transitionApplication(a, '已投', {today:TODAY, now:at(TODAY, '10:01:00')});
  const token = L.undoToken(a, applied);
  assert.equal(L.careerStats([applied], TODAY).weekCount, 1);
  const back = L.undoTransition(applied, token, at(TODAY, '10:02:00'));
  assert.deepEqual([back.status, back.nextFollowUp, back.history], [a.status, '', a.history]);
  assert.equal(L.careerStats([back], TODAY).weekCount, 0);
  const moved = L.setFollowUp(applied, '2026-12-01', at());
  assert.equal(L.undoTransition(moved, token, at()).nextFollowUp, '2026-12-01', '撤销不覆盖之后手改的跟进日');
  const rejected = L.transitionApplication(applied, '已拒', {today:TODAY, now:at(TODAY, '10:03:00')});
  assert.equal(L.undoTransition(rejected, L.undoToken(applied, rejected), at()).status, '已投', '结束状态误点也能撤回');
  assert.throws(() => L.undoTransition(rejected, token, at()), /无法撤销/);
  assert.throws(() => L.undoTransition(L.updateApplication(applied, {notes:'改'}, {today:TODAY, now:at()}), token, at()), /无法撤销/);
  assert.equal(L.undoToken(a, a), null);
});

test('快捷状态与跟进：一次点击写库并提示，撤销读最新记录；跟进可选 3/7/14 天后', async () => {
  const {db, c, calls} = setup();
  await db.put('applications', base());
  const {application, undo} = await A.changeStatus(c, 'A', '已投');
  assert.equal((await db.get('applications', 'A')).status, '已投');
  assert.equal(application.nextFollowUp, '2026-12-04');
  assert.match(calls.toast.at(-1), /已改为「已投」.*12月4日/);
  await A.undoStatus(c, 'A', undo);
  assert.deepEqual([(await db.get('applications', 'A')).status, (await db.get('applications', 'A')).nextFollowUp], ['待投', '']);
  assert.match(calls.toast.at(-1), /已撤销/);
  await A.changeStatus(c, 'A', '已投');
  await assert.rejects(A.changeStatus(c, 'A', '待投'), /不能/);
  assert.deepEqual(L.FOLLOW_UP_DAYS, [3, 7, 14]);
  for (const [today, days, want] of [['2024-02-26', 3, '2024-02-29'], ['2024-02-26', 7, '2024-03-04'], ['2024-12-25', 14, '2025-01-08']])
    assert.equal(L.snoozeFollowUp(base(), days, {today, now:at()}).nextFollowUp, want);
  for (const bad of [0, -3, 1.5, '7', 400]) assert.throws(() => L.snoozeFollowUp(base(), bad, {today:TODAY, now:at()}));
  const before = await db.get('applications', 'A');
  const snoozed = await A.snooze(c, 'A', 3);
  assert.equal(snoozed.nextFollowUp, '2026-11-30'); assert.deepEqual(snoozed.history, before.history);
  assert.match(calls.toast.at(-1), /11月30日/);
});

test('跟进日期文字：有效日期带星期和相对天数，未设置显示「未设置」，坏数据原样显示不报错', () => {
  assert.equal(L.followUpLabel('2026-12-01', '2026-11-28'), '12月1日 周二（3 天后）');
  assert.equal(L.followUpLabel('2026-11-28', '2026-11-28'), '11月28日 周六（今天）');
  assert.equal(L.followUpLabel('2026-11-26', '2026-11-28'), '11月26日 周四（2 天前）');
  for (const empty of ['', undefined, null]) assert.equal(L.followUpLabel(empty, '2026-11-28'), '未设置');
  assert.equal(L.followUpLabel('2026-02-30', '2026-11-28'), '2026-02-30');
});

test('未填简历时就地补填：拒绝空白，保存到求职设置的同一个键', async () => {
  const {c} = setup();
  await assert.rejects(A.saveResume(c, '  \n'), /简历/);
  assert.equal(await A.saveResume(c, '实现订单查询接口\n'), '实现订单查询接口\n');
  assert.equal(await c.settings.get('career.resumeText', ''), '实现订单查询接口\n');
});

test('JD 草稿页面生命周期：切页、切后台、关闭页面立即落库，已销毁或已卸载节点不误写', () => {
  function target(extra = {}) {
    const map = new Map();
    return {
      ...extra,
      addEventListener(type, fn) { (map.get(type) ?? map.set(type, new Set()).get(type)).add(fn); },
      removeEventListener(type, fn) { map.get(type)?.delete(fn); },
      emit(type) { for (const fn of [...(map.get(type) || [])]) fn({type}); },
      count() { let n = 0; for (const s of map.values()) n += s.size; return n; },
    };
  }
  let flushed = 0;
  const node = {isConnected:true};
  const doc = target({visibilityState:'visible'});
  const win = target({location:{hash:'#/career/app/A'}});
  bindDraftLifecycle({node, path:'/career/app/A', flush:() => flushed++, doc, win});

  doc.emit('visibilitychange');
  assert.equal(flushed, 0, '前台可见时不触发');
  doc.visibilityState = 'hidden';
  doc.emit('visibilitychange');
  assert.equal(flushed, 1, '切后台立即保存草稿');
  win.emit('pagehide');
  win.emit('beforeunload');
  assert.equal(flushed, 3, '关闭或卸载前立即保存草稿');

  // 同页查询参数变化不算离开详情页，切去其他路由时立即落库并解绑监听。
  win.location.hash = '#/career/app/A?x=1';
  win.emit('hashchange');
  assert.equal(flushed, 3);
  win.location.hash = '#/today';
  win.emit('hashchange');
  assert.equal(flushed, 4, '应用内切页未满防抖延迟也立即保存');
  assert.equal(doc.count() + win.count(), 0, '离开页面后监听已清理');

  // 节点已脱离文档时（如已被替换），后台事件只清理监听、不回写旧文本。
  const oldNode = {isConnected:false};
  bindDraftLifecycle({node:oldNode, path:'/career/app/A', flush:() => flushed++, doc, win});
  win.location.hash = '#/career/app/A';
  doc.emit('visibilitychange');
  assert.equal(flushed, 4, '已脱离 DOM 的旧节点不再回写');
  assert.equal(doc.count() + win.count(), 0);

  // 分析成功保存报告后主动调用 dispose，后续切页不会把已清掉的草稿写回。
  const liveNode = {isConnected:true};
  const dispose = bindDraftLifecycle({node:liveNode, path:'/career/app/A', flush:() => flushed++, doc, win});
  dispose();
  win.location.hash = '#/career/report/R1';
  win.emit('hashchange');
  win.emit('pagehide');
  assert.equal(flushed, 4, 'dispose 后不再触发任何写入');
});
