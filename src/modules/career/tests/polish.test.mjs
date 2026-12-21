// 任务33：求职模块界面打磨专项单测（初始状态、推进同步跟进、字段级校验、去噪展示、排序、中文错误与今日卡分组）
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as L from '../logic.js';
import * as A from '../actions.js';
import { validateJdReport } from '../ai-prompts.js';
import { todayCards, home } from '../views.js';
import { createMemoryDB, createSettingsHelper } from '../../../core/db.js';
import * as dateUtils from '../../../core/date.js';

const TODAY = '2026-11-29';
const at = (day = TODAY, time = '10:00:00') => `${day}T${time}+08:00`;
const ctx = (id = 'A', today = TODAY) => ({ id, today, now: at(today) });

function makeCtx() {
  const db = createMemoryDB();
  const toasts = [];
  let seq = 0;
  let clock = Date.parse(at());
  const nodes = [];
  const el = (tag, attrs, ...children) => ({ tag, attrs, children, append(...xs) { this.children.push(...xs); } });
  const c = {
    db,
    settings: createSettingsHelper(db),
    date: { ...dateUtils, todayKey: () => TODAY, nowISO: () => new Date((clock += 1000)).toISOString() },
    ids: { uid: p => `${p}_${++seq}` },
    navigate: () => {},
    toast: msg => toasts.push(msg),
    ui: {
      el,
      button: o => el('button', o, o.text),
      badge: (t, tone) => el('span', { tone }, t),
      listItem: o => { nodes.push(o); return el('div', o, o.title); },
      progressBar: o => el('div', o, o.rightText),
      confirmDialog: async () => true,
    },
  };
  return { db, c, toasts, nodes };
}

test('C-3 新增投递支持初始状态「已投」：写入两条历史、自动生成 7 天后跟进并计入本周投递', () => {
  const pending = L.createApplication({ company: '甲公司', role: 'Java 实习' }, ctx('A1'));
  assert.equal(pending.status, '待投');
  assert.equal(pending.nextFollowUp, '');
  assert.equal(pending.history.length, 1);

  const applied = L.createApplication({ company: '乙公司', role: '后端实习', status: '已投' }, ctx('A2'));
  assert.equal(applied.status, '已投');
  assert.equal(applied.nextFollowUp, '2026-12-06');
  assert.deepEqual(applied.history.map(h => h.status), ['待投', '已投']);

  const customFollow = L.createApplication(
    { company: '丙公司', role: 'AI 实习', status: '已投', nextFollowUp: '2026-12-02' },
    ctx('A3')
  );
  assert.equal(customFollow.nextFollowUp, '2026-12-02');

  const co = { id: 'C1', name: '公司库样例', channels: ['内推'] };
  const fromCo = L.applicationFromCompany(co, { role: '后端实习', status: '已投' }, ctx('A4'));
  assert.equal(fromCo.status, '已投');
  assert.equal(fromCo.nextFollowUp, '2026-12-06');
  assert.equal(fromCo.companyId, 'C1');

  const stats = L.careerStats([pending, applied], TODAY, 5);
  assert.equal(stats.applied, 1);
  assert.equal(stats.weekCount, 1);

  assert.throws(
    () => L.createApplication({ company: '丁', role: '岗', status: '一面' }, ctx('A5')),
    /初始状态/
  );
});

test('C-2 状态推进自动顺延已到期/逾期跟进日，保留未来跟进日，结束状态自动清空，撤销可还原', async () => {
  // 1. 原跟进已逾期：一面 -> 二面 自动设为 7 天后
  let a = L.createApplication({ company: '样例', role: '后端', status: '已投' }, ctx('B1', '2026-11-15'));
  a = L.transitionApplication(a, '一面', { today: '2026-11-20', now: at('2026-11-20') });
  a = L.setFollowUp(a, '2026-11-27', at('2026-11-20')); // 相对 11-29 逾期 2 天

  const round2 = L.transitionApplication(a, '二面', { today: TODAY, now: at(TODAY, '11:00:00') });
  assert.equal(round2.status, '二面');
  assert.equal(round2.nextFollowUp, '2026-12-06', '逾期跟进日推进后自动顺延至 7 天后');
  assert.equal(L.dueApplications([round2], TODAY).length, 0, '推进后不再停留在今日待办');

  // 撤销后恢复原状态与原逾期跟进日
  const undone = L.undoTransition(round2, L.undoToken(a, round2), at(TODAY, '11:01:00'));
  assert.equal(undone.status, '一面');
  assert.equal(undone.nextFollowUp, '2026-11-27');

  // 2. 原跟进在未来：推进时不覆盖未来手填跟进日
  const withFuture = L.setFollowUp(round2, '2026-12-12', at(TODAY, '11:02:00'));
  const hr = L.transitionApplication(withFuture, 'HR面', { today: TODAY, now: at(TODAY, '11:03:00') });
  assert.equal(hr.nextFollowUp, '2026-12-12');

  // 3. 进入已结束状态（Offer / 已拒 / 放弃）：清空跟进日，撤销能找回
  for (const endStatus of ['Offer', '已拒', '放弃']) {
    const endedApp = L.transitionApplication(hr, endStatus, { today: TODAY, now: at(TODAY, '11:05:00') });
    assert.equal(endedApp.nextFollowUp, '');
    const restored = L.undoTransition(endedApp, L.undoToken(hr, endedApp), at(TODAY, '11:06:00'));
    assert.equal(restored.nextFollowUp, '2026-12-12');
  }

  // 4. actions.changeStatus 与 setFollowUpDate 轻提示验证
  const { db, c, toasts } = makeCtx();
  await db.put('applications', a);
  await A.changeStatus(c, 'B1', '二面');
  assert.match(toasts.at(-1), /已改为「二面」.*12月6日/);

  await A.setFollowUpDate(c, 'B1', '2026-12-10');
  assert.equal((await db.get('applications', 'B1')).nextFollowUp, '2026-12-10');
  assert.match(toasts.at(-1), /12月10日/);

  await A.setFollowUpDate(c, 'B1', '');
  assert.equal((await db.get('applications', 'B1')).nextFollowUp, '');
  assert.equal(toasts.at(-1), '已清除跟进日期');
});

test('C-4 / X-5 字段级校验返回精确字段错误，兼容旧库外渠道', () => {
  const bad = L.validateApplicationInput(
    { company: ' ', role: '', city: '', channel: '未知渠道', link: 'ftp://bad', nextFollowUp: '2026-02-30' },
    { checkFollowUp: true }
  );
  assert.equal(bad.ok, false);
  assert.deepEqual(Object.keys(bad.errors), ['company', 'role', 'city', 'channel', 'link', 'nextFollowUp']);

  const keepLegacy = L.validateApplicationInput(
    { company: '旧公司', role: '后端', city: '广州', channel: '校园宣讲', link: 'https://example.com' },
    { keepChannel: '校园宣讲' }
  );
  assert.equal(keepLegacy.ok, true);
  assert.deepEqual(keepLegacy.errors, {});
});

test('C-5 / X-2 列表副标题去噪、中文短日期与橙色「过期 N 天」提示', () => {
  assert.equal(L.displayDate('2026-11-25', TODAY), '11月25日');
  assert.equal(L.displayDate('2025-12-30', TODAY), '2025年12月30日');
  assert.equal(L.displayDate('', TODAY), '');
  assert.equal(L.displayDate('坏日期', TODAY), '坏日期');

  const bare = { status: '待投', matchScore: null, nextFollowUp: '' };
  assert.equal(L.applicationSubtitle(bare, TODAY), '待投');

  const full = { status: '一面', matchScore: 8.5, nextFollowUp: '2026-11-27' };
  assert.equal(L.applicationSubtitle(full, TODAY), '一面 · 匹配 8.5/10 · 跟进 11月27日');

  const rejected = { status: '已拒', matchScore: 6, nextFollowUp: '2026-11-27' };
  assert.equal(L.applicationSubtitle(rejected, TODAY), '已拒 · 匹配 6/10');

  assert.equal(L.dueBadge(undefined), null);
  assert.deepEqual(L.dueBadge(0), { text: '今天', tone: 'warning' });
  assert.deepEqual(L.dueBadge(3), { text: '过期 3 天', tone: 'warning' });
  assert.equal(L.applicationSubtitle(full, TODAY, { hideFollowUp: true }), '一面 · 匹配 8.5/10');
  assert.equal(L.applicationSubtitle(full, TODAY, { hideStatus: true }), '匹配 8.5/10 · 跟进 11月27日');
  assert.equal(L.statusTone('Offer'), 'success');
  assert.equal(L.statusTone('一面'), 'primary');
  assert.equal(L.statusTone('已拒'), 'default');
  assert.equal(L.statusTone('待投'), 'default');

  assert.equal(L.historyLine({ status: '一面', date: '2026-11-27' }, { today: TODAY }), '11月27日　一面');
  assert.equal(L.historyLine({ status: '一面', date: '2026-11-27' }), '2026-11-27　一面');
});

test('C-6 列表排序：「进行中」按跟进日期升序且无跟进日排后，其余按更新时间倒序', () => {
  const rows = [
    { id: 'no_follow', status: '待投', nextFollowUp: '', updatedAt: '2026-11-29T12:00:00Z' },
    { id: 'future', status: '已投', nextFollowUp: '2026-12-05', updatedAt: '2026-11-29T11:00:00Z' },
    { id: 'overdue', status: '一面', nextFollowUp: '2026-11-25', updatedAt: '2026-11-20T10:00:00Z' },
    { id: 'today', status: '已投', nextFollowUp: '2026-11-29', updatedAt: '2026-11-28T10:00:00Z' },
  ];
  const copy = [...rows];
  assert.deepEqual(L.sortApplications(rows, '进行中').map(r => r.id), ['overdue', 'today', 'future', 'no_follow']);
  assert.deepEqual(rows, copy, '不改变原数组');
  assert.deepEqual(L.sortApplications(rows, '全部').map(r => r.id), ['no_follow', 'future', 'today', 'overdue']);
});

test('C-7 / C-8 JD 报告与公司库导入错误提示全部为通俗中文，不暴露英文字段名或 JSON 术语', () => {
  const badReport = validateJdReport({
    matchScore: 15,
    verdict: '未知结论',
    hardRequirements: [{ item: '', status: '随便' }],
    matches: [{ point: '优化', evidence: '不在简历里的一句话' }],
    gaps: '不是数组',
    resumeEdits: [null],
    interviewQuestions: [''],
  }, '真实简历内容');
  assert.equal(badReport.ok, false);
  const joined = badReport.errors.join(' | ');
  for (const eng of ['matchScore', 'verdict', 'hardRequirements', 'interviewQuestions', 'resumeEdits', 'status']) {
    assert.ok(!joined.includes(eng), `不应包含英文字段名 ${eng}：${joined}`);
  }
  assert.match(joined, /匹配分要在 0–10 之间/);
  assert.match(joined, /结论只能是/);
  assert.match(joined, /硬性要求的状态只能是满足、不满足或不明确/);

  for (const raw of ['not json', '{}']) {
    const res = L.parseCompanyImport(raw);
    assert.equal(res.ok, false);
    assert.equal(res.errors[0], '公司数据格式不对，请粘贴完整的列表');
    assert.ok(!res.errors[0].includes('JSON'));
  }
});

test('DESIGN.md 今日求职卡片：显式返回 group（now / today）与 priority 30', async () => {
  const { db, c } = makeCtx();
  const futureApp = L.createApplication(
    { company: '未来跟进', role: '后端', status: '已投', nextFollowUp: '2026-12-05' },
    ctx('T1')
  );
  await db.put('applications', futureApp);

  let cards = await todayCards(c);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].id, 'career-follow-ups');
  assert.equal(cards[0].priority, 30);
  assert.equal(cards[0].group, 'today');

  const dueApp = L.createApplication(
    { company: '今日到期', role: 'AI', status: '已投', nextFollowUp: TODAY },
    ctx('T2')
  );
  await db.put('applications', dueApp);

  cards = await todayCards(c);
  assert.equal(cards[0].group, 'now');
  const shared = L.buildCareerGlance([futureApp, dueApp], TODAY, 5);
  assert.equal(shared.glance.value, '1 家待跟进');
  assert.equal(shared.glance.state, 'alert');
  assert.equal(shared.weekText, '本周已投 2 / 5 份');
});

test('任务53d 第4、5条 求职首页：结论块说明写本周进度；投递列表徽标一律写阶段，到期条目副标题以橙字开头', async () => {
  const { db, c, nodes } = makeCtx();
  // 首页用到的组件桩：只记录结构，不参与断言之外的行为
  const el = (tag, attrs, ...children) => ({
    tag,
    attrs: attrs || {},
    children: children.flat(),
    append(...xs) { this.children.push(...xs); },
    replaceChildren(...xs) { this.children = xs; },
  });
  Object.assign(c.ui, {
    el,
    button: o => ({ ...el('button', o, o.text), classList: { add() {} } }),
    card: o => el('section', o, ...(o.children || [])),
    section: o => el('div', o, ...(o.children || [])),
    segmented: o => el('div', o),
    field: o => ({ el: el('div', o), input: { addEventListener() {} }, getValue: () => '', setValue() {} }),
    emptyState: o => el('div', o, o.title),
  });
  const overdue = L.createApplication({ company: '北辰数据', role: '后端', status: '已投' }, ctx('D1', '2026-11-20'));
  const dueToday = L.createApplication({ company: '青柚科技', role: '前端', status: '已投', nextFollowUp: TODAY }, ctx('D2'));
  const notDue = L.createApplication({ company: '远山', role: 'AI', status: '待投' }, ctx('D3'));
  for (const a of [overdue, dueToday, notDue]) await db.put('applications', a);
  await c.settings.set('career.weeklyGoal', 5);

  const root = el('div');
  await home(root, c);
  const { weekText } = L.buildCareerGlance([overdue, dueToday, notDue], TODAY, 5);
  const [conclusion] = root.children;
  assert.deepEqual(conclusion.children.map(n => n.children.join('')), ['今天', '2 家待跟进', weekText], '说明不再列公司名');

  const rows = Object.fromEntries(nodes.filter(o => o.title.includes(' · ')).map(o => [o.title.split(' · ')[0], o]));
  assert.deepEqual(
    Object.values(rows).map(o => [o.badgeText, o.badgeTone]),
    [['已投', 'primary'], ['已投', 'primary'], ['待投', 'default']],
    '徽标一律是阶段'
  );
  const lead = o => o.subtitle.children[0];
  assert.equal(lead(rows['北辰数据']).attrs.className, 'career-due-text');
  assert.equal(lead(rows['北辰数据']).children.join(''), '过期 2 天');
  assert.equal(rows['北辰数据'].subtitle.children[1], ' · 广州');
  assert.equal(lead(rows['青柚科技']).children.join(''), '今天');
  assert.equal(typeof rows['远山'].subtitle, 'string', '不到期的条目副标题照旧是文字');
});

test('DESIGN.md 源码规范检查：career/views.js 无内联 style 与重复分段按钮高度覆写', () => {
  const src = readFileSync(new URL('../views.js', import.meta.url), 'utf8');
  assert.ok(!/\bstyle\s*:/.test(src), 'views.js 不应向 el() 传入内联 style 对象');
  assert.ok(!/\.style\b/.test(src), 'views.js 不应直接覆写 DOM 节点 .style');
});
