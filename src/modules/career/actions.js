/**
 * 求职模块的数据操作流程：读写数据库、二次确认、跳转与轻提示。页面只负责把按钮接到这里。
 * 只用到 ctx 的 db / settings / ui.confirmDialog / navigate / toast / date / ids，可直接用内存数据库测试。
 */
import * as L from './logic.js';

export const appPath = id => '/career/app/' + encodeURIComponent(id);
const when = c => ({today: c.date.todayKey(), now: c.date.nowISO()});

export async function latest(c, id) {
  const app = await c.db.get('applications', id);
  if (!app) throw new Error('未找到这条投递');
  return app;
}

// 读最新记录、计算、写回放在同一个写事务里：后台自动保存草稿时不会和改状态、改信息互相覆盖。
export function mutate(c, id, fn) {
  return c.db.putComputed('applications', rows => {
    const cur = rows.find(r => r.id === id);
    if (!cur) throw new Error('未找到这条投递');
    return fn(cur);
  });
}

export async function saveInfo(c, id, values) {
  const at = when(c);
  const cur = await latest(c, id);
  if (L.updateApplication(cur, values, at) === cur) {
    c.toast('没有改动');
    return null;
  }
  const saved = await mutate(c, id, x => L.updateApplication(x, values, at));
  c.toast('已保存');
  return saved;
}

export async function removeApplication(c, id) {
  const app = await latest(c, id);
  const s = L.deletionSummary(app, await c.db.getByIndex('jdReports', 'applicationId', id));
  const ok = await c.ui.confirmDialog({title: s.title, message: s.message, confirmText: '删除', cancelText: '取消', danger: true});
  if (!ok) return false;
  // 先删报告再删投递：中途出错时投递还在、可以再删一次，不会留下看不到的孤立报告。
  for (const r of await c.db.getByIndex('jdReports', 'applicationId', id)) await c.db.delete('jdReports', r.id);
  await c.db.delete('applications', id);
  c.toast('已删除');
  c.navigate('/career', {replace: true});
  return true;
}

export function saveDraft(c, id, text) {
  return mutate(c, id, cur => L.setJdDraft(cur, text, c.date.nowISO()));
}

// 先写报告，再在同一事务里更新匹配分并清除已分析的草稿；投递写入失败时撤回报告，草稿保留。
export async function saveReport(c, id, value, {jd, resume}) {
  const ctx = {jd, resume, id: c.ids.uid('jd'), now: c.date.nowISO()};
  const {report} = L.saveJdReport(await latest(c, id), value, ctx);
  await c.db.put('jdReports', report);
  try {
    await mutate(c, id, cur => L.saveJdReport(cur, value, ctx).application);
  } catch (e) {
    await c.db.delete('jdReports', report.id);
    throw e;
  }
  return report;
}

export async function changeStatus(c, id, status) {
  const at = when(c);
  let undo = null;
  const application = await mutate(c, id, cur => {
    const next = L.transitionApplication(cur, status, at);
    if (next === cur) throw new Error('已经是「' + status + '」');
    undo = L.undoToken(cur, next);
    return next;
  });
  const autoSet = undo && undo.followUp && undo.followUp !== undo.prevFollowUp;
  c.toast('已改为「' + status + '」' + (autoSet ? '，跟进 ' + L.displayDate(undo.followUp, at.today) : ''));
  return {application, undo};
}

export async function undoStatus(c, id, token) {
  const application = await mutate(c, id, cur => L.undoTransition(cur, token, c.date.nowISO()));
  c.toast('已撤销，恢复为「' + application.status + '」');
  return application;
}

export async function snooze(c, id, days) {
  const at = when(c);
  const application = await mutate(c, id, cur => L.snoozeFollowUp(cur, days, at));
  c.toast('已设为 ' + L.displayDate(application.nextFollowUp, at.today) + ' 跟进');
  return application;
}

export async function setFollowUpDate(c, id, date) {
  const at = when(c);
  const application = await mutate(c, id, cur => L.setFollowUp(cur, date, at.now));
  c.toast(date ? '已设为 ' + L.displayDate(date, at.today) + ' 跟进' : '已清除跟进日期');
  return application;
}

export async function saveResume(c, text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('请先粘贴简历文字');
  await c.settings.set('career.resumeText', text);
  return text;
}

const decode = s => { try { return decodeURIComponent(s); } catch { return null; } };
// 二级页左上角「返回」先到 /career/up，再按刚才所在的页面找到真正的上一级。
export async function resolveBack(c, page) {
  if (!page) return '/career';
  const m = /^\/career\/report\/([^/]+)$/.exec(page.path || '');
  const reportId = m ? decode(m[1]) : null;
  const report = reportId ? await c.db.get('jdReports', reportId) : null;
  const target = L.backTarget(page.path, page.query, report);
  const app = /^\/career\/app\/([^/]+)$/.exec(target);
  if (app) {
    const appId = decode(app[1]);
    if (!appId || !await c.db.get('applications', appId)) return '/career';
  }
  return target;
}
