/**
 * 成长模块单元测试（node --test）
 * 覆盖任务要求全部场景及任务 31 打磨新增逻辑：
 * 1. 三问校验与第一步 >20 字“能再拆小吗”轻提示（不阻断开始）
 * 2. 「接着做」候选提取（G-1：未完成优先、按任务去重保留最新步骤、最多 3 条）
 * 3. 时间戳计时结算、预计结束时间计算（G-6）、选填备注直接归档（G-2）
 * 4. 每日 / 周期统计与第一步长短（≤20 字 vs >20 字）完成率对比、复盘数据结论提炼（G-7）
 * 5. 决策日志自动编号（D1、D2…含删除后不重号）、平实到期文案、回填与理由成立率统计
 * 6. 跨模块只读汇总（meals / bodyMetrics / trainingDays / applications）在表为空与有数据时的处理
 * 7. 中文日期与时间格式化（X-2）、显式分组今日卡片与内联随手记（G-3 / T-1 / DESIGN.md）
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  checkFirstStepHint,
  validateStarterInput,
  getContinuationCandidates,
  formatExpectedEndTime,
  formatDisplayDate,
  formatDateRangeCN,
  formatNoteTimestamp,
  createFocusSessionRecord,
  calcTimerState,
  appendDistraction,
  settleFocusSession,
  finalizeFocusSession,
  nextDecisionCode,
  getDecisionStatus,
  getDueDecisions,
  applyDecisionBackfill,
  resolveReviewPeriod,
  summarizeFocusInPeriod,
  summarizeDecisionsInPeriod,
  summarizeNotesInPeriod,
  summarizeCrossModuleData,
  buildReviewTakeaways,
  buildFullReviewSummary,
  computeTodayNudges,
  buildFocusGlance,
} from '../logic.js';
import { buildDevilAdvocatePrompt, buildReviewMaterialText } from '../ai-prompts.js';
import growthModule from '../index.js';
import { createMemoryDB } from '../../../core/db.js';

test('三问校验与第一步字数提示：三项必填，第一步超过 20 字给出“能再拆小吗”轻提示但不阻止开始', () => {
  const incomplete = validateStarterInput({
    mainTask: '完成实习简历投递版',
    firstStep: '打开简历',
    doneCriteria: '   ',
    plannedMinutes: 25,
  });
  assert.equal(incomplete.ok, false);
  assert.ok(incomplete.errors.doneCriteria);

  const shortStep = checkFirstStepHint('打开项目文档写下前两行要点');
  assert.equal(shortStep.overLimit, false);
  assert.equal(shortStep.hint, '');

  const longText = '把整个分布式缓存模块的所有源码全部看完并整理笔记';
  const longCheck = checkFirstStepHint(longText);
  assert.equal(longCheck.length, 24);
  assert.equal(longCheck.overLimit, true);
  assert.match(longCheck.hint, /能再拆小吗/);

  const validWithLongStep = validateStarterInput({
    mainTask: '准备 Redis 面试题',
    firstStep: longText,
    doneCriteria: '能脱稿讲出持久化与淘汰策略',
    plannedMinutes: 50,
  });
  assert.equal(validWithLongStep.ok, true);
  assert.equal(validWithLongStep.cleaned.isShortStep, false);
  assert.equal(validWithLongStep.cleaned.plannedMinutes, 50);
});

test('G-1 接着做候选提取：未完成优先、同名任务按最新状态去重、过滤运行中记录并限制最多 3 条', () => {
  const sessions = [
    // 最新但已完成
    {
      id: 's5',
      mainTask: '整理面经',
      firstStep: '写下 3 个高频追问',
      doneCriteria: '存进笔记',
      plannedMinutes: 25,
      startedAtMs: 5000,
      status: 'finished',
      completed: true,
    },
    // 昨天未完成，应排到第一位
    {
      id: 's4',
      mainTask: '投 3 家公司',
      firstStep: '打开招聘页投第 3 家',
      doneCriteria: '投满 3 份',
      plannedMinutes: 25,
      startedAtMs: 4000,
      status: 'finished',
      completed: false,
    },
    // 同名任务“投 3 家公司”的更早记录，应被去重丢弃并保留最新步骤
    {
      id: 's1',
      mainTask: '投 3 家公司',
      firstStep: '旧的第一步',
      doneCriteria: '旧标准',
      plannedMinutes: 15,
      startedAtMs: 1000,
      status: 'finished',
      completed: false,
    },
    // 早先未完成，但后来已完成的同名任务：最新已是完成态，不应误判为未完成
    {
      id: 's3_done',
      mainTask: '改简历',
      firstStep: '导出 PDF',
      doneCriteria: '检查排版无误',
      plannedMinutes: 15,
      startedAtMs: 3500,
      status: 'finished',
      completed: true,
    },
    {
      id: 's3_old_fail',
      mainTask: '改简历',
      firstStep: '改第一段',
      doneCriteria: '写完第一段',
      plannedMinutes: 25,
      startedAtMs: 2000,
      status: 'finished',
      completed: false,
    },
    // 第四条不同任务（超出默认 limit=3 应截断）
    {
      id: 's2',
      mainTask: '背八股',
      firstStep: '看 JUC 小节',
      doneCriteria: '复述线程池参数',
      plannedMinutes: 25,
      startedAtMs: 2500,
      status: 'finished',
      completed: true,
    },
    // 正在运行中的记录不应进入历史候选
    {
      id: 's_running',
      mainTask: '正在做的事',
      firstStep: '写代码',
      doneCriteria: '跑通测试',
      plannedMinutes: 25,
      startedAtMs: 9000,
      status: 'running',
      completed: null,
    },
  ];

  const list = getContinuationCandidates(sessions, 3);
  assert.equal(list.length, 3);
  assert.equal(list[0].mainTask, '投 3 家公司');
  assert.equal(list[0].completed, false);
  assert.equal(list[0].firstStep, '打开招聘页投第 3 家');
  assert.equal(list[1].mainTask, '整理面经');
  assert.equal(list[1].completed, true);
  assert.equal(list[2].mainTask, '改简历');
  assert.equal(list[2].completed, true);
});

test('时间戳专注计时、预计结束时刻与选填备注归档（G-2 / G-6）', () => {
  const startLocal = new Date(2026, 10, 25, 14, 5, 0, 0);
  const startMs = startLocal.getTime();
  let session = createFocusSessionRecord({
    mainTask: '实现成长模块单元测试',
    firstStep: '新建 growth.test.mjs 文件',
    doneCriteria: '跑通全部核心断言',
    plannedMinutes: 25,
    nowMs: startMs,
    date: '2026-11-25',
  });

  assert.equal(session.status, 'running');
  assert.equal(session.durationMs, 25 * 60 * 1000);
  assert.equal(formatExpectedEndTime(session), '14:30');

  const after10m15s = startMs + (10 * 60 + 15) * 1000;
  const midState = calcTimerState(session, after10m15s);
  assert.equal(midState.isExpired, false);
  assert.equal(midState.remainingSeconds, 14 * 60 + 45);
  assert.equal(midState.displayText, '14:45');

  session = appendDistraction(session, '看了一眼微信群', after10m15s + 5000);
  assert.equal(session.status, 'running');
  assert.equal(session.startedAtMs, startMs);
  assert.equal(session.distractions.length, 1);
  assert.equal(session.distractions[0].word, '看了一眼微信群');

  const after45m = startMs + 45 * 60 * 1000;
  const expiredState = calcTimerState(session, after45m);
  assert.equal(expiredState.isExpired, true);
  assert.equal(expiredState.remainingSeconds, 0);
  assert.equal(expiredState.displayText, '00:00');
  assert.equal(expiredState.overtimeMs, 20 * 60 * 1000);

  const settled = settleFocusSession(session, after45m);
  assert.equal(settled.status, 'pending_feedback');
  assert.equal(settled.actualMinutes, 25);
  assert.equal(settled.endedAtMs, startMs + 25 * 60 * 1000);

  // G-2：不填备注（留空）也能直接归档且正常计入统计
  const finishedWithoutNote = finalizeFocusSession(settled, {
    completed: true,
    feedbackNote: '   ',
    nowMs: after45m + 10000,
  });
  assert.equal(finishedWithoutNote.status, 'finished');
  assert.equal(finishedWithoutNote.completed, true);
  assert.equal(finishedWithoutNote.feedbackNote, '');

  const stat = summarizeFocusInPeriod([finishedWithoutNote], '2026-11-25', '2026-11-25');
  assert.equal(stat.feedbackCount, 1);
  assert.equal(stat.completionRate, 100);
  assert.equal(stat.blockerNotes.length, 0);
});

test('手动提前结束计时：按实际经过分钟结算，不虚增时长', () => {
  const startMs = Date.parse('2026-11-25T15:00:00+08:00');
  const session = createFocusSessionRecord({
    mainTask: '整理面试自我介绍',
    firstStep: '列出三段提纲',
    doneCriteria: '读顺 2 分钟版本',
    plannedMinutes: 50,
    nowMs: startMs,
    date: '2026-11-25',
  });

  const settledEarly = settleFocusSession(session, startMs + 18 * 60 * 1000, { early: true });
  assert.equal(settledEarly.status, 'pending_feedback');
  assert.equal(settledEarly.actualMinutes, 18);
});

test('周期专注统计、“第一步 ≤20 字” vs “>20 字”完成率对比及结论提炼准确（G-7）', () => {
  const sessions = [
    {
      date: '2026-11-10',
      mainTask: '任务1',
      firstStep: '打开 IDEA 跑通测试',
      actualMinutes: 25,
      completed: true,
      status: 'finished',
      distractions: [{ word: '手机' }],
      feedbackNote: '顺利完成',
    },
    {
      date: '2026-11-12',
      mainTask: '任务2',
      firstStep: '写下接口入参定义',
      actualMinutes: 25,
      completed: true,
      status: 'finished',
      distractions: [],
    },
    {
      date: '2026-11-15',
      mainTask: '任务3',
      firstStep: '列出三个候选方案',
      actualMinutes: 15,
      completed: true,
      status: 'finished',
      distractions: [{ word: '手机' }, { word: '外卖' }],
    },
    {
      date: '2026-11-18',
      mainTask: '任务4',
      firstStep: '定位报错堆栈行号',
      actualMinutes: 25,
      completed: false,
      status: 'finished',
      distractions: [],
      feedbackNote: '卡在测试数据缺失',
    },
    {
      date: '2026-11-20',
      mainTask: '任务5',
      firstStep: '把整个微服务网关鉴权和限流模块全部重构并补齐文档',
      actualMinutes: 50,
      completed: false,
      status: 'finished',
      distractions: [{ word: '刷视频' }],
      feedbackNote: '摊子铺太大不知道从哪改',
    },
    {
      date: '2026-11-22',
      mainTask: '任务6',
      firstStep: '一口气看完五篇英文大模型推理优化论文并写出总结对比',
      actualMinutes: 25,
      completed: false,
      status: 'finished',
      distractions: [],
    },
    {
      date: '2026-10-01',
      mainTask: '旧任务',
      firstStep: '旧步骤',
      actualMinutes: 50,
      completed: true,
      status: 'finished',
    },
  ];

  const period = resolveReviewPeriod({ mode: '21', today: '2026-11-25' });
  assert.equal(period.periodStart, '2026-11-05');
  assert.equal(period.periodEnd, '2026-11-25');
  assert.equal(period.days, 21);

  const summary = summarizeFocusInPeriod(sessions, period.periodStart, period.periodEnd);
  assert.equal(summary.hasData, true);
  assert.equal(summary.totalSessions, 6);
  assert.equal(summary.totalMinutes, 165);
  assert.equal(summary.completedSessions, 3);
  assert.equal(summary.completionRate, 50);
  assert.deepEqual(summary.shortStep, { total: 4, completed: 3, rate: 75 });
  assert.deepEqual(summary.longStep, { total: 2, completed: 0, rate: 0 });
  assert.equal(summary.totalDistractions, 4);
  assert.equal(summary.topDistractions[0].word, '手机');
  assert.equal(summary.topDistractions[0].count, 2);

  const full = buildFullReviewSummary({
    periodStart: period.periodStart,
    periodEnd: period.periodEnd,
    focusSessions: sessions,
  });
  assert.match(full.takeaways.focus, /75% vs 0%/);
});

test('决策日志：自动编号递增（含跳号）、平实到期文案、回填与理由成立率计算', () => {
  assert.deepEqual(nextDecisionCode([]), { code: 'D1', seq: 1 });

  const existing = [{ code: 'D1', seq: 1 }, { code: 'D3' }];
  assert.deepEqual(nextDecisionCode(existing), { code: 'D4', seq: 4 });

  const today = '2026-11-25';
  const dOverdue = {
    id: '1',
    code: 'D1',
    date: '2026-11-06',
    optionsText: 'A 投小厂日常实习 vs B 等大厂春招',
    leaning: '选 A',
    reason: '先攒真实工程经验',
    dueDate: '2026-11-20',
  };
  const dDueToday = {
    id: '2',
    code: 'D2',
    date: '2026-11-15',
    optionsText: 'A 学 Go vs B 深挖 Java 并发',
    leaning: '选 B',
    reason: '广州 Java 岗位基数更大',
    dueDate: '2026-11-25',
  };
  const dFuture = {
    id: '3',
    code: 'D3',
    date: '2026-11-24',
    optionsText: 'A 买显示器 vs B 用笔记本屏幕',
    leaning: '选 B',
    reason: '宿舍桌面空间有限',
    dueDate: '2026-12-05',
  };

  const stOver = getDecisionStatus(dOverdue, today);
  assert.equal(stOver.status, 'due');
  assert.equal(stOver.overdueDays, 5);
  assert.equal(stOver.tone, 'warning');
  assert.equal(stOver.label, '已过 5 天');

  const stToday = getDecisionStatus(dDueToday, today);
  assert.equal(stToday.status, 'due');
  assert.equal(stToday.overdueDays, 0);
  assert.equal(stToday.label, '今日到期');

  assert.equal(getDecisionStatus(dFuture, today).status, 'pending');
  assert.equal(getDecisionStatus(dFuture, today).daysUntilDue, 10);

  const dueList = getDueDecisions([dFuture, dDueToday, dOverdue], today);
  assert.deepEqual(
    dueList.map((d) => d.code),
    ['D1', 'D2']
  );

  const d1Reviewed = applyDecisionBackfill(dOverdue, {
    finalChoice: '选 A 入职了',
    actualResult: '两周内熟悉了团队代码规范，简历充实很多',
    reasonValidity: '成立',
    reviewedDate: '2026-11-22',
  });
  const d2Reviewed = applyDecisionBackfill(dDueToday, {
    finalChoice: '选 B',
    actualResult: '面试确实问了很多 JUC，但也有 AI 岗问 Python',
    reasonValidity: '部分成立',
    reviewedDate: '2026-11-25',
  });
  const d4Reviewed = applyDecisionBackfill(
    {
      id: '4',
      code: 'D4',
      date: '2026-11-10',
      optionsText: '选项X/Y',
      leaning: 'X',
      reason: '猜测某渠道回复快',
      dueDate: '2026-11-18',
    },
    {
      finalChoice: 'X',
      actualResult: '石沉大海，反而是官网直投进了面',
      reasonValidity: '不成立',
      reviewedDate: '2026-11-19',
    }
  );
  const d5Reviewed = applyDecisionBackfill(
    {
      id: '5',
      code: 'D5',
      date: '2026-11-11',
      optionsText: '选项M/N',
      leaning: 'M',
      reason: '早睡能减少第二天启动拖延',
      dueDate: '2026-11-21',
    },
    {
      finalChoice: 'M',
      actualResult: '上午专注完成率明显提升',
      reasonValidity: '成立',
      reviewedDate: '2026-11-21',
    }
  );

  assert.equal(getDecisionStatus(d1Reviewed, today).status, 'reviewed');

  const decSummary = summarizeDecisionsInPeriod(
    [d1Reviewed, d2Reviewed, dFuture, d4Reviewed, d5Reviewed],
    '2026-11-05',
    '2026-11-25'
  );
  assert.equal(decSummary.createdCount, 5);
  assert.equal(decSummary.reviewedCount, 4);
  assert.equal(decSummary.dueUnreviewedCount, 0);
  assert.deepEqual(decSummary.validityCounts, { 成立: 2, 部分成立: 1, 不成立: 1 });
  assert.equal(decSummary.validityRate, 50);
});

test('跨模块汇总：所有外部表为空时安全返回“暂无记录”且不虚构结论，复盘材料完整可读', () => {
  const emptySummary = buildFullReviewSummary({
    periodStart: '2026-11-05',
    periodEnd: '2026-11-25',
    focusSessions: [],
    decisions: [],
    notes: [],
    meals: [],
    bodyMetrics: [],
    trainingDays: [],
    applications: [],
    settings: {},
  });

  assert.equal(emptySummary.focus.hasData, false);
  assert.equal(emptySummary.decisions.hasData, false);
  assert.equal(emptySummary.notes.hasData, false);
  assert.equal(emptySummary.crossModule.diet.displayText, '暂无记录');
  assert.equal(emptySummary.crossModule.weight.displayText, '暂无记录');
  assert.equal(emptySummary.crossModule.training.displayText, '暂无记录');
  assert.equal(emptySummary.crossModule.career.displayText, '暂无记录');
  assert.deepEqual(emptySummary.takeaways, { focus: '', decisions: '', crossModule: '' });

  const emptyText = buildReviewMaterialText(emptySummary);
  assert.match(emptyText, /蛋白达标天数：暂无记录/);
  assert.match(emptyText, /体重变化：暂无记录/);
  assert.match(emptyText, /训练次数：暂无记录/);
  assert.match(emptyText, /求职投递与进面：暂无记录/);
  assert.equal(buildReviewTakeaways(null).focus, '');
});

test('跨模块汇总：蛋白达标天数、体重首尾变化、训练日去重与求职进面统计精确一致', () => {
  const cross = summarizeCrossModuleData(
    {
      settings: { 'diet.proteinMin': 120, 'diet.proteinMax': 150 },
      meals: [
        { date: '2026-11-20', protein: 55 },
        { date: '2026-11-20', protein: 80 },
        { date: '2026-11-21', protein: 95 },
        { date: '2026-11-22', protein: 125 },
      ],
      bodyMetrics: [
        { date: '2026-11-19', weight: 72.4 },
        { date: '2026-11-21', bodyFat: 18.5 },
        { date: '2026-11-25', weight: 71.6 },
      ],
      trainingDays: [
        { date: '2026-11-19', trained: true },
        { date: '2026-11-21' },
        { date: '2026-11-22', trained: false },
        { date: '2026-11-24', status: 'trained' },
      ],
      applications: [
        { date: '2026-11-19', company: 'A司', status: '待投' },
        { date: '2026-11-20', company: 'B司', status: '已投' },
        { date: '2026-11-21', company: 'C司', status: '一面', interviewDate: '2026-11-22' },
        {
          date: '2026-11-22',
          company: 'D司',
          status: '已拒',
          history: [{ status: '已投' }, { status: '一面', date: '2026-11-24' }, { status: '已拒' }],
        },
      ],
    },
    '2026-11-19',
    '2026-11-25'
  );

  assert.equal(cross.diet.hitDays, 2);
  assert.equal(cross.diet.recordedDays, 3);
  assert.equal(cross.weight.startWeight, 72.4);
  assert.equal(cross.weight.endWeight, 71.6);
  assert.equal(cross.weight.delta, -0.8);
  assert.equal(cross.training.count, 3);
  assert.equal(cross.career.appliedCount, 3);
  assert.equal(cross.career.interviewCount, 2);
  assert.equal(cross.career.draftCount, 1);
});

test('跨模块汇总：兼容饮食模块上限区间与求职模块 history 时间线记录结构', () => {
  const cross = summarizeCrossModuleData(
    {
      settings: { 'diet.proteinMin': 110, 'diet.proteinMax': 145 },
      meals: [
        { date: '2026-11-20', protein: 130 },
        { date: '2026-11-21', protein: 165 },
        { date: '2026-11-22', protein: 90 },
      ],
      applications: [
        {
          id: 'app_1',
          company: '腾讯',
          status: '已投',
          createdAt: '2026-11-01T10:00:00.000Z',
          history: [
            { status: '待投', date: '2026-11-01', at: '2026-11-01T10:00:00.000Z' },
            { status: '已投', date: '2026-11-20', at: '2026-11-20T09:00:00.000Z' },
          ],
        },
        {
          id: 'app_2',
          company: '广发证券',
          status: '一面',
          createdAt: '2026-11-05T10:00:00.000Z',
          history: [
            { status: '待投', date: '2026-11-05', at: '2026-11-05T10:00:00.000Z' },
            { status: '已投', date: '2026-11-06', at: '2026-11-06T10:00:00.000Z' },
            { status: '一面', date: '2026-11-22', at: '2026-11-22T14:00:00.000Z' },
          ],
        },
        {
          id: 'app_3',
          company: '某外包',
          status: '放弃',
          createdAt: '2026-11-21T10:00:00.000Z',
          history: [
            { status: '待投', date: '2026-11-21', at: '2026-11-21T10:00:00.000Z' },
            { status: '放弃', date: '2026-11-22', at: '2026-11-22T10:00:00.000Z' },
          ],
        },
      ],
    },
    '2026-11-19',
    '2026-11-25'
  );

  assert.equal(cross.diet.hitDays, 1);
  assert.equal(cross.diet.overDays, 1);
  assert.match(cross.diet.displayText, /另有 1 天超出上限/);
  assert.equal(cross.career.appliedCount, 1);
  assert.equal(cross.career.interviewCount, 1);
  assert.equal(cross.career.draftCount, 0);
});

test('X-2 中文日期、跨年区间与随手记时间格式化统一无 ISO 暴露', () => {
  const base = '2026-11-28';
  assert.equal(formatDisplayDate('2026-11-26', base), '11月26日');
  assert.equal(formatDisplayDate('2025-12-30', base), '2025年12月30日');
  assert.equal(formatDisplayDate('2026-11-28', base, { relativeNear: true }), '今天');
  assert.equal(formatDisplayDate('2026-11-27', base, { relativeNear: true }), '昨天');

  assert.equal(formatDateRangeCN('2026-11-08', '2026-11-28', base), '11月8日–11月28日');
  assert.equal(formatDateRangeCN('2025-12-20', '2026-01-09', base), '2025年12月20日–2026年1月9日');

  const localNoteIso = new Date(2026, 10, 27, 21, 5, 0).toISOString();
  assert.equal(formatNoteTimestamp({ createdAt: localNoteIso, date: '2026-11-27' }, base), '昨天 21:05');
  assert.equal(formatNoteTimestamp({ date: '2026-11-20' }, base), '11月20日');
});

test('随手记统计、反方挑刺提示词、显式分组今日卡片与今日页内联随手记正确（G-3 / G-4 / DESIGN）', async () => {
  const notesSum = summarizeNotesInPeriod(
    [
      { date: '2026-11-20', content: '学会用时间戳替代递减计时', tag: '学到的' },
      { date: '2026-11-21', content: '可以把面试复盘也接进随手记', tag: '灵感' },
      { date: '2026-11-22', content: '下午犯困启动慢', tag: '卡点' },
    ],
    '2026-11-19',
    '2026-11-25'
  );
  assert.equal(notesSum.total, 3);
  assert.deepEqual(notesSum.byTag, { 学到的: 1, 灵感: 1, 卡点: 1, 未分类: 0 });

  const devilPrompt = buildDevilAdvocatePrompt({
    code: 'D2',
    optionsText: '去广州实习 vs 留校写论文',
    leaning: '去广州实习',
    reason: '秋招需要实习背书',
    dueDate: '2026-12-01',
  });
  assert.match(devilPrompt, /反方/);
  assert.match(devilPrompt, /D2/);
  assert.match(devilPrompt, /去广州实习/);

  const nudgesBefore = computeTodayNudges({
    today: '2026-11-25',
    focusSessions: [{ date: '2026-11-24', status: 'finished', completed: true }],
    decisions: [{ code: 'D1', optionsText: 'A/B', leaning: 'A', reason: 'R', dueDate: '2026-11-25' }],
  });
  assert.equal(nudgesBefore.showStarterCard, true);
  assert.equal(nudgesBefore.showDueDecisionCard, true);

  const nudgesAfter = computeTodayNudges({
    today: '2026-11-25',
    focusSessions: [{ date: '2026-11-25', status: 'finished', completed: true }],
    decisions: [],
  });
  assert.equal(nudgesAfter.showStarterCard, false);
  assert.equal(nudgesAfter.showDueDecisionCard, false);

  // G-4：首屏路由不再带重复的右上角“复盘”按钮，子路由标记 hideBack / backTo: null
  const starterRoute = growthModule.routes.find((r) => r.path === '/growth');
  assert.equal(starterRoute.headerRight, undefined);
  for (const subPath of ['/growth/decisions', '/growth/notes', '/growth/reviews']) {
    const r = growthModule.routes.find((item) => item.path === subPath);
    assert.equal(r.backTo, null);
    assert.equal(r.hideBack, true);
  }

  // DESIGN.md + T-1 + G-3：今日卡片显式返回 group 与 priority，支持直接在今日页写入随手记
  const db = createMemoryDB();
  await db.put('decisions', { id: 'd1', code: 'D1', optionsText: 'A/B', leaning: 'A', reason: 'R', dueDate: '2026-11-25' });

  let quickNoteVal = '';
  const buttons = {};
  const toasts = [];
  const stubNode = () => ({ append() {}, appendChild() {}, replaceChildren() {}, classList: { add() {}, remove() {}, toggle() {} } });
  const ctx = {
    db,
    date: { todayKey: () => '2026-11-25', nowISO: () => '2026-11-25T10:00:00Z' },
    navigate() {},
    toast: (m) => toasts.push(m),
    ui: {
      el: stubNode,
      badge: stubNode,
      card: stubNode,
      segmented: stubNode,
      listItem: stubNode,
      field(opts) {
        return {
          el: stubNode(),
          input: { setAttribute() {}, addEventListener() {}, focus() {} },
          getValue: () => (opts?.placeholder === '随手记一句…' ? quickNoteVal : ''),
          setValue: (v) => {
            if (opts?.placeholder === '随手记一句…') quickNoteVal = v;
          },
          setError() {},
        };
      },
      button(opts) {
        buttons[opts.text] = opts.onClick;
        return stubNode();
      },
      saveButton(opts) {
        return this.button(opts);
      },
      saveMorph: async (b, task) => {
        await task?.();
      },
    },
  };

  const cards = await growthModule.todayCards(ctx);
  const dueCard = cards.find((c) => c.id === 'growth-due-decisions');
  const todayStarterCard = cards.find((c) => c.id === 'growth-today-starter');
  assert.equal(dueCard.group, 'now');
  assert.equal(dueCard.priority, 45);
  assert.equal(todayStarterCard.group, 'today');
  assert.equal(todayStarterCard.priority, 40);
  // v3 今日清单：专注与到期决策是清单行，随手记是清单后面的一张小卡片（今日页内联输入）
  assert.equal(dueCard.glance.state, 'alert');
  assert.equal(dueCard.glance.value, 'D1 到期待回填');
  assert.equal(dueCard.glance.path, '/growth/decisions');
  assert.equal(todayStarterCard.glance.label, '专注');
  assert.equal(todayStarterCard.glance.state, 'idle');
  const quickNoteCard = cards.find((c) => c.id === 'growth-quick-note');
  assert.equal(quickNoteCard.glance, undefined);

  quickNoteCard.render(stubNode());
  quickNoteVal = '今日页直接记下一条灵感';
  await buttons['记下']();
  const savedNotes = await db.getAll('notes');
  assert.equal(savedNotes.length, 1);
  assert.equal(savedNotes[0].content, '今日页直接记下一条灵感');
  assert.equal(savedNotes[0].date, '2026-11-25');
  assert.equal(quickNoteVal, '');
  assert.ok(toasts.includes('已记入随手记'));
});

test('buildFocusGlance：成长结论块与今日页专注清单行共享同一口径', () => {
  const today = '2026-11-25';
  const baseMs = Date.parse('2026-11-25T10:00:00+08:00');

  const idle = buildFocusGlance({ focusSessions: [], today, nowMs: baseMs });
  assert.equal(idle.glance.state, 'idle');
  assert.equal(idle.conclusion.headline, '还没开始专注');

  const runningRec = createFocusSessionRecord({
    date: today,
    mainTask: '改简历',
    firstStep: '打开文档',
    doneCriteria: '改完一条',
    plannedMinutes: 25,
    nowMs: baseMs,
  });
  const running = buildFocusGlance({ focusSessions: [runningRec], today, nowMs: baseMs + 5 * 60_000 });
  assert.equal(running.glance.state, 'todo');
  assert.equal(running.conclusion.headline, '改简历');

  const expired = buildFocusGlance({ focusSessions: [runningRec], today, nowMs: baseMs + 26 * 60_000 });
  assert.equal(expired.glance.state, 'alert');
  assert.equal(expired.conclusion.headline, '到点了，记一下反馈');
  assert.equal(expired.conclusion.tone, 'warning');

  const finishedRec = finalizeFocusSession(
    settleFocusSession(runningRec, baseMs + 25 * 60_000),
    { completed: true, feedbackNote: '', nowMs: baseMs + 25 * 60_000 }
  );
  const done = buildFocusGlance({ focusSessions: [finishedRec], today, nowMs: baseMs + 30 * 60_000 });
  assert.equal(done.glance.state, 'done');
  assert.equal(done.conclusion.headline, '今天专注了 25 分钟');
  assert.equal(done.conclusion.tone, 'success');
});
