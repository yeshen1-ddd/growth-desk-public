/**
 * 任务66 单元测试：专注分类、副业记录（小红书）、复盘材料增强、多份 AI 意见与我的决定、备份往返
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  FOCUS_CATEGORIES,
  normalizeFocusCategory,
  resolveFocusCategoryBucket,
  resolveDefaultFocusCategory,
  summarizeFocusCategories,
  createFocusSessionRecord,
  finalizeFocusSession,
  settleFocusSession,
  getContinuationCandidates,
  summarizeFocusInPeriod,
  summarizePlanAdherence,
  buildFullReviewSummary,
} from '../logic.js';
import { buildReviewMaterialText, extractPlanSectionFromMaterial } from '../ai-prompts.js';
import { weeklyReview } from '../weekly.js';
import { normalizeGymState, parseGymState } from '../../../core/gym.js';

test('专注分类：支持五种分类与默认上次使用，旧记录归入未分类并按类汇总时长', () => {
  assert.deepEqual(FOCUS_CATEGORIES, ['四级', '项目', '求职', '副业', '其他']);
  assert.equal(normalizeFocusCategory('求职'), '求职');
  assert.equal(normalizeFocusCategory('  副业 '), '副业');
  assert.equal(normalizeFocusCategory('未知分类'), '');
  assert.equal(resolveFocusCategoryBucket(''), '未分类');
  assert.equal(resolveFocusCategoryBucket(undefined), '未分类');
  assert.equal(resolveFocusCategoryBucket('四级'), '四级');

  // 默认分类优先级：设置中保存的上次分类 > 最近一条有分类记录 > 兜底「四级」
  assert.equal(resolveDefaultFocusCategory('', []), '四级');
  assert.equal(
    resolveDefaultFocusCategory('', [
      { startedAtMs: 1000, category: '四级' },
      { startedAtMs: 2000, category: '项目' },
      { startedAtMs: 3000 }, // 旧记录无分类，应继续找最近有分类的那条
    ]),
    '项目'
  );
  assert.equal(
    resolveDefaultFocusCategory('副业', [{ startedAtMs: 5000, category: '求职' }]),
    '副业'
  );

  const startMs = Date.parse('2026-12-02T10:00:00+08:00');
  const s1 = finalizeFocusSession(
    settleFocusSession(
      createFocusSessionRecord({
        date: '2026-12-01',
        category: '四级',
        mainTask: '做一套四级真题听力',
        firstStep: '戴上耳机打开 2025 真题音频',
        doneCriteria: '对完答案标出错题',
        plannedMinutes: 25,
        nowMs: startMs,
      }),
      startMs + 25 * 60_000
    ),
    { completed: true, nowMs: startMs + 25 * 60_000 }
  );
  const s2 = finalizeFocusSession(
    settleFocusSession(
      createFocusSessionRecord({
        date: '2026-12-02',
        category: '项目',
        mainTask: '重构成长台复盘模块',
        firstStep: '拆出多回复纯函数',
        doneCriteria: '单测全部通过',
        plannedMinutes: 50,
        nowMs: startMs + 3600_000,
      }),
      startMs + 3600_000 + 50 * 60_000
    ),
    { completed: true, nowMs: startMs + 3600_000 + 50 * 60_000 }
  );
  const s3 = finalizeFocusSession(
    settleFocusSession(
      createFocusSessionRecord({
        date: '2026-12-03',
        category: '四级',
        mainTask: '背高频阅读词汇',
        firstStep: '打开词表第 3 组',
        doneCriteria: '默写 30 个词',
        plannedMinutes: 15,
        nowMs: startMs + 7200_000,
      }),
      startMs + 7200_000 + 15 * 60_000
    ),
    { completed: false, nowMs: startMs + 7200_000 + 15 * 60_000 }
  );
  // 旧记录：无 category 字段
  const legacySession = {
    id: 'legacy_focus_1',
    date: '2026-12-04',
    mainTask: '旧版未分类专注',
    firstStep: '打开文档',
    doneCriteria: '写完提纲',
    plannedMinutes: 25,
    actualMinutes: 20,
    status: 'finished',
    completed: true,
    startedAtMs: startMs - 86400_000,
  };
  // 运行中会话不计入已完成统计
  const runningSession = {
    id: 'running_1',
    date: '2026-12-04',
    category: '副业',
    mainTask: '写小红书草稿',
    firstStep: '列标题',
    doneCriteria: '写满三段',
    plannedMinutes: 25,
    status: 'running',
  };

  const candidates = getContinuationCandidates([s1, s2, s3, legacySession], 4);
  assert.equal(candidates[0].mainTask, '背高频阅读词汇');
  assert.equal(candidates[0].category, '四级');

  const periodStat = summarizeFocusInPeriod(
    [s1, s2, s3, legacySession, runningSession],
    '2026-12-01',
    '2026-12-07'
  );
  assert.equal(periodStat.totalMinutes, 110);
  assert.deepEqual(periodStat.byCategory, {
    四级: 40,
    项目: 50,
    求职: 0,
    副业: 0,
    其他: 0,
    未分类: 20,
  });
  assert.equal(periodStat.categoryBreakdownText, '四级 40 分钟 · 项目 50 分钟 · 未分类 20 分钟');

  // 验证复盘材料与本周回顾均包含按分类时长汇总
  const fullSummary = buildFullReviewSummary({
    periodStart: '2026-12-01',
    periodEnd: '2026-12-07',
    focusSessions: [s1, s2, s3, legacySession, runningSession],
  });
  const material = buildReviewMaterialText(fullSummary);
  assert.match(material, /按分类时长汇总：四级 40 分钟 · 项目 50 分钟 · 未分类 20 分钟/);

  const wk = weeklyReview(
    { focusSessions: [s1, s2, s3, legacySession, runningSession] },
    null,
    Date.parse('2026-12-05T12:00:00+08:00')
  );
  assert.match(wk.text, /专注：结束 4 次，共 110 分钟（四级 40 分钟、项目 50 分钟、未分类 20 分钟）。/);

  // 独立测试 summarizeFocusCategories 空输入
  const emptyCat = summarizeFocusCategories([]);
  assert.equal(emptyCat.breakdownText, '');
  assert.equal(emptyCat.byCategory['未分类'], 0);
});

import { changeReview, mergeReviews } from '../reviews.js';
import { createMemoryDB } from '../../../core/db.js';
import { exportBackup, importBackup } from '../../../core/backup.js';

test('同一期归档、追加、独立决定、修改、删除与多条旧意见迁移', async()=>{
  const db=createMemoryDB(), period={periodStart:'2026-12-01',periodEnd:'2026-12-07'};
  const change=c=>changeReview(db,period,c);
  for (const id of ['a','b']) await db.put('reviews',{...period,id,aiReply:id});
  assert.equal(mergeReviews(await db.getAll('reviews'))[0].aiReplies[0].source,'未标注来源');
  let r=await change({type:'reply',source:'Claude',text:'新意见'});
  assert.equal(await db.count('reviews'),1);
  assert.deepEqual(r.aiReplies.map(x=>x.text),['a','b','新意见']);
  await change({type:'decision',text:'先做一项'});
  const added=r.aiReplies.at(-1);
  r=await change({type:'reply',id:added.id,source:'Gemini',text:'修订'});
  assert.equal(r.aiReplies.at(-1).savedAt,added.savedAt);
  r=await change({type:'delete',id:'legacy-a'});
  assert.deepEqual(r.aiReplies.map(x=>x.text),['b','修订']);
  assert.equal(r.myDecision,'先做一项');
  assert.equal(r.aiReply,undefined);
  const fresh=await changeReview(db,{...period,periodEnd:'2026-12-08'},{type:'decision',text:'新决定'});
  assert.equal(fresh.aiReplies.length,0);
  assert.equal(await db.count('reviews'),2);
});

function makeSamplePackRecord(overrides = {}, importedAt = '2032-03-01T08:00:00Z') {
  const pack = {
    type: 'growth-desk-plan-pack',
    version: '2032-03-01',
    period: { start: '2032-03-01', end: '2032-03-14' },
    targets: {
      proteinG: [110, 135],
      kcal: 2050,
      stepsMin: 7000,
      weightWeeklyChangeKg: [-0.4, 0.1],
    },
    sleepRamp: [
      { from: '2032-03-01', to: '2032-03-04', bed: '23:30', wake: '07:30' },
      { from: '2032-03-05', to: '2032-03-14', bed: '23:00', wake: '07:00' },
    ],
    // 故意放入计划包里的旧式训练日程，验证复盘与本周回顾绝不写出计划包训练日程
    training: {
      plan: '春招期力量安排',
      defaultWeek: { mon: '计划包胸背A', wed: '计划包腿B', fri: '计划包肩臂C' },
      overrides: [{ date: '2032-03-04', day: '计划包加练D9', note: '计划包覆盖备注' }],
      rules: ['主项保留两组余力'],
    },
    diet: { rules: ['三餐分配蛋白'] },
    milestones: [{ date: '2032-03-10', title: '春招模拟一面' }],
    focus: ['整理项目亮点', '保证规律入睡'],
    ...overrides,
  };
  return {
    id: 'pack-' + pack.version,
    packVersion: pack.version,
    periodStart: pack.period.start,
    periodEnd: pack.period.end,
    importedAt,
    source: 'file',
    pack,
  };
}

test('复盘计划与达成（有计划）：输出作息/步数下限/体重区间/关键日期/重点与各项达成，忽略计划包训练日程，训练次数按 openGym 计算', () => {
  const packRec = makeSamplePackRecord();
  const gymState = normalizeGymState({
    routines: [
      { id: 'r1', name: '上肢推拉', ex: [{ id: 'e1', sets: 3, reps: 10 }] },
      { id: 'r2', name: '下肢深蹲', ex: [{ id: 'e2', sets: 4, reps: 8 }] },
    ],
    // 周一(1)、周三(3)、周五(5)、周六(6) = 4 天，周五按日期改休 => 本周计划 3 次
    week: { '1': ['r1'], '3': ['r2'], '5': ['r1'], '6': ['r2'] },
    dayPlan: { '2032-03-05': 'rest' },
    workouts: [
      { d: '2032-03-01', end: Date.parse('2032-03-01T11:00:00+08:00') },
      { d: '2032-03-03', end: Date.parse('2032-03-03T11:00:00+08:00') },
      { d: '2032-03-06', start: Date.parse('2032-03-06T10:00:00+08:00') }, // 未结束，不计入完成
    ],
  });
  const sleepLogs = [
    { date: '2032-03-02', sleepTime: '23:40' }, // 前夜 03-01 目标 23:30，晚 10 分钟 <= 15 => 达成
    { date: '2032-03-04', sleepTime: '23:20' }, // 前夜 03-03 目标 23:30 => 达成
    { date: '2032-03-05', sleepTime: '00:10' }, // 前夜 03-04 目标 23:30，晚 40 分钟 => 未达成
    { date: '2032-03-06', sleepTime: '23:10' }, // 前夜 03-05 目标 23:00，晚 10 分钟 => 达成
  ];
  const bodyMetrics = [
    { date: '2032-03-02', steps: 8000 }, // 达成
    { date: '2032-03-04', steps: 7000 }, // 达成
    { date: '2032-03-05', steps: 0 },    // 0 步算有效记录，未达成
    { date: '2032-03-06', steps: 9000 }, // 达成
  ];

  const summary = buildFullReviewSummary({
    periodStart: '2032-03-01',
    periodEnd: '2032-03-07',
    today: '2032-03-07',
    planPacks: [packRec],
    sleepLogs,
    bodyMetrics,
    gymState,
  });

  const material = buildReviewMaterialText(summary);
  assert.match(material, /^## 七、计划与达成$/m);
  assert.equal(extractPlanSectionFromMaterial(material), summary.planSection);
  // 老快照不回写，也能在详情取出旧的无编号小节。
  assert.equal(extractPlanSectionFromMaterial('## 计划与达成\r\n旧记录\r\n\r\n---\r\n后记'), '旧记录');
  assert.match(material, /作息 03-01–03-04 23:30 上床 \/ 07:30 起床、03-05–03-07 23:00 上床 \/ 07:00 起床/);
  assert.match(material, /步数下限 ≥ 7000 步/);
  assert.match(material, /每周体重变化 -0.4 至 0.1 kg/);
  assert.match(material, /关键日期：2032-03-10 春招模拟一面/);
  assert.match(material, /重点：整理项目亮点、保证规律入睡/);
  assert.match(material, /睡眠达成：达成率 75%（达成 3\/4 天，可判定 4 天）/);
  assert.match(material, /步数达成：平均 6000 步，达成 3\/4 天（可判定 4 天）/);
  assert.match(material, /训练达成：计划 3 次（按 openGym），实际 2 次/);

  // 绝不能出现计划包里的训练日程与覆盖内容
  for (const forbidden of ['计划包胸背A', '计划包腿B', '计划包肩臂C', '计划包加练D9', '计划包覆盖备注']) {
    assert.ok(!material.includes(forbidden), `不应输出计划包训练日程: ${forbidden}`);
  }

  // 本周回顾同步包含计划与达成，同样忽略计划包训练日程
  const wk = weeklyReview(
    { planPacks: [packRec], sleepLogs, bodyMetrics },
    gymState,
    Date.parse('2032-03-07T20:00:00+08:00')
  );
  assert.match(wk.text, /计划与达成/);
  assert.match(wk.text, /计划目标：作息 .*步数下限 ≥ 7000 步.*每周体重变化 -0.4 至 0.1 kg.*关键日期：2032-03-10 春招模拟一面.*重点：整理项目亮点、保证规律入睡。/);
  assert.match(wk.text, /睡眠达成：达成率 75%（达成 3\/4 天，可判定 4 天）。/);
  assert.match(wk.text, /步数达成：平均 6000 步，达成 3\/4 天（可判定 4 天）。/);
  assert.match(wk.text, /训练达成：计划 3 次（按 openGym），实际 2 次；计划日完成率 67%（2\/3）。/);
  for (const forbidden of ['计划包胸背A', '计划包加练D9']) {
    assert.ok(!wk.text.includes(forbidden));
  }
});

test('复盘计划与达成（没计划 & 缺数据）：明确区分缺计划包、缺覆盖周期计划包、缺睡眠/步数记录与缺 openGym', () => {
  // 1) 完全无计划包、无记录、无 openGym
  const emptyPlan = summarizePlanAdherence({
    planPacks: [],
    sleepLogs: [],
    bodyMetrics: [],
    gymState: null,
    startKey: '2032-03-01',
    endKey: '2032-03-07',
    today: '2032-03-07',
  });
  assert.equal(emptyPlan.hasPlan, false);
  assert.match(emptyPlan.targetsText, /缺少计划包/);
  assert.equal(emptyPlan.sleepText, '缺少生效计划包与睡眠记录');
  assert.equal(emptyPlan.stepsText, '缺少生效计划包与步数记录');
  assert.equal(emptyPlan.trainingText, '缺少 openGym 训练计划与记录');

  // 2) 库里有其他月份的计划包但未覆盖本期，且已有睡眠/步数与 openGym 训练
  const otherMonthPack = makeSamplePackRecord({
    version: '2032-04-01',
    period: { start: '2032-04-01', end: '2032-04-14' },
    sleepRamp: [{ from: '2032-04-01', to: '2032-04-14', bed: '23:00', wake: '07:00' }],
  });
  const gymWithPlan = normalizeGymState({
    routines: [{ id: 'A', name: '全身', ex: [{ id: 'e1' }] }],
    week: { '2': ['A'], '4': ['A'] },
    workouts: [{ d: '2032-03-02', end: Date.parse('2032-03-02T10:00:00+08:00') }],
  });
  const noActiveWithData = summarizePlanAdherence({
    planPacks: [otherMonthPack],
    sleepLogs: [{ date: '2032-03-02', sleepTime: '23:20' }],
    bodyMetrics: [{ date: '2032-03-02', steps: 6500 }],
    gymState: gymWithPlan,
    startKey: '2032-03-01',
    endKey: '2032-03-07',
    today: '2032-03-07',
  });
  assert.equal(noActiveWithData.targetsText, '缺少覆盖本周期的生效计划包');
  assert.match(noActiveWithData.sleepText, /缺少生效计划包，无法判定睡眠达成（期内有 1 天睡眠记录）/);
  assert.match(noActiveWithData.stepsText, /缺少生效计划包，无法判定步数达成（期内有 1 天步数记录）/);
  // 训练按 openGym 独立计算，不因无计划包而缺失
  assert.equal(noActiveWithData.trainingText, '计划 2 次（按 openGym），实际 1 次');

  // 3) 有生效计划包，但缺少睡眠、缺少步数（仅记了体脂）、openGym 为空状态
  const hasPackMissingData = summarizePlanAdherence({
    planPacks: [makeSamplePackRecord()],
    sleepLogs: [],
    bodyMetrics: [{ date: '2032-03-03', bodyFat: 18.2 }],
    gymState: parseGymState('').state,
    startKey: '2032-03-01',
    endKey: '2032-03-07',
    today: '2032-03-07',
  });
  assert.equal(hasPackMissingData.hasPlan, true);
  assert.equal(hasPackMissingData.sleepText, '暂无可判定的睡眠记录');
  assert.equal(hasPackMissingData.stepsText, '暂无可判定的步数记录');
  assert.equal(hasPackMissingData.trainingText, '缺少 openGym 训练计划与记录');
});

test('复盘计划与达成（跨周）：多版本计划包切换、换包首夜沿用前夜目标、部分天数未覆盖提示与多周训练汇总', () => {
  const packV1 = makeSamplePackRecord(); // 2032-03-01..2032-03-14，steps>=7000，03-05起 23:00 上床
  const packV2 = makeSamplePackRecord(
    {
      version: '2032-03-10',
      period: { start: '2032-03-10', end: '2032-03-18' },
      targets: {
        proteinG: [120, 145],
        kcal: 1950,
        stepsMin: 8500,
        weightWeeklyChangeKg: [-0.5, 0],
      },
      sleepRamp: [{ from: '2032-03-10', to: '2032-03-18', bed: '22:30', wake: '06:40' }],
      milestones: [{ date: '2032-03-18', title: '作品集封版' }],
      focus: ['冲刺简历投递'],
    },
    '2032-03-10T09:00:00Z'
  );

  // 21 天跨 3 周（2032-03-01 至 2032-03-21）：03-01..03-09 用 V1，03-10..03-18 用 V2，03-19..03-21 无计划包（18/21 天覆盖）
  const gym3Weeks = normalizeGymState({
    routines: [{ id: 'r1', name: '常规训练', ex: [{ id: 'e1' }] }],
    week: { '1': ['r1'], '3': ['r1'], '5': ['r1'] }, // 每周 3 次 × 3 周 = 9 次
    dayPlan: { '2032-03-12': 'rest', '2032-03-13': 'r1' }, // 周五改休 + 周六补练 => 仍为 9 次
    workouts: [
      { d: '2032-03-01', end: 1 },
      { d: '2032-03-05', end: 2 },
      { d: '2032-03-08', end: 3 },
      { d: '2032-03-10', end: 4 },
      { d: '2032-03-13', end: 5 },
      { d: '2032-03-17', end: 6 },
      { d: '2032-03-19', end: 7 },
    ],
  });

  const sleepLogs = [
    // 换包首日 03-10 早晨起床，按前夜 03-09 生效的 V1（23:00 上床）判定：23:10 晚 10 分钟 => 达成！
    { date: '2032-03-10', sleepTime: '23:10' },
    // 次日 03-11 早晨起床，按前夜 03-10 生效的 V2（22:30 上床）判定：23:10 晚 40 分钟 => 未达成！
    { date: '2032-03-11', sleepTime: '23:10' },
    // 03-20 早晨起床，前夜 03-19 无生效计划包 => nodata 不进分母
    { date: '2032-03-20', sleepTime: '01:30' },
  ];
  const bodyMetrics = [
    { date: '2032-03-09', steps: 7500 }, // V1 (>=7000) => 达成
    { date: '2032-03-10', steps: 8000 }, // V2 (>=8500) => 未达成
    { date: '2032-03-15', steps: 9500 }, // V2 (>=8500) => 达成
    { date: '2032-03-20', steps: 9999 }, // 无生效计划包 => nodata 不进分母
  ];

  const cross = summarizePlanAdherence({
    planPacks: [packV1, packV2],
    sleepLogs,
    bodyMetrics,
    gymState: gym3Weeks,
    startKey: '2032-03-01',
    endKey: '2032-03-21',
    today: '2032-03-21',
  });

  assert.equal(cross.coveredDays, 18);
  assert.equal(cross.totalDays, 21);
  assert.equal(cross.sleepDays, 2);
  assert.equal(cross.sleepAchievedDays, 1);
  assert.equal(cross.sleepRate, 0.5);
  assert.equal(cross.stepsDays, 3);
  assert.equal(cross.stepsAchievedDays, 2);
  assert.equal(Math.round(cross.stepsAvg), Math.round((7500 + 8000 + 9500) / 3));
  assert.equal(cross.plannedTrainingCount, 9);
  assert.equal(cross.actualTrainingCount, 7);
  assert.match(cross.targetsText, /≥ 7000 步 \/ ≥ 8500 步/);
  assert.match(cross.targetsText, /-0.4 至 0.1 kg \/ -0.5 至 0 kg/);
  assert.match(cross.targetsText, /2032-03-10 春招模拟一面、2032-03-18 作品集封版/);
  assert.match(cross.targetsText, /整理项目亮点、保证规律入睡、冲刺简历投递/);
  assert.match(cross.targetsText, /计划包覆盖 18\/21 天，其余 3 天缺少生效计划包/);
  // 覆盖说明单独成句，不挂在「重点」后面像是重点的一部分
  assert.match(cross.targetsText, /重点：整理项目亮点、保证规律入睡、冲刺简历投递；计划包覆盖 18\/21 天，其余 3 天缺少生效计划包$/);
});

test('复盘计划与达成（今天的步数还没走完）：今天没到下限不算未达成、不进平均和达成天数，文案单独说明而不是写成缺数据', () => {
  const packRec = makeSamplePackRecord(); // 步数下限 7000
  const base = {
    planPacks: [packRec],
    sleepLogs: [],
    gymState: null,
    startKey: '2032-03-01',
    endKey: '2032-03-07',
    today: '2032-03-07',
  };

  // 1) 前几天有数据 + 今天 3200 步还在累计
  const withHistory = summarizePlanAdherence({
    ...base,
    bodyMetrics: [
      { date: '2032-03-02', steps: 8000 }, // 达成
      { date: '2032-03-05', steps: 5000 }, // 过去的日子没到 => 未达成
      { date: '2032-03-07', steps: 3200 }, // 今天还没走完 => 不计入
    ],
  });
  assert.equal(withHistory.stepsDays, 2);
  assert.equal(withHistory.stepsAchievedDays, 1);
  assert.equal(withHistory.stepsAvg, 6500);
  assert.equal(withHistory.stepsText, '平均 6500 步，达成 1/2 天（可判定 2 天）；今天 3200 步还没走完，不计入');

  // 2) 只有今天的部分步数：不能写成「缺少计划覆盖日的步数记录」
  const onlyToday = summarizePlanAdherence({ ...base, bodyMetrics: [{ date: '2032-03-07', steps: 3200 }] });
  assert.equal(onlyToday.stepsDays, 0);
  assert.equal(onlyToday.stepsAvg, null);
  assert.equal(onlyToday.stepsText, '今天 3200 步还没走完，不计入；其余天没有步数记录（0 天可判定）');
  assert.match(onlyToday.sectionText, /- 步数达成：今天 3200 步还没走完，不计入；其余天没有步数记录（0 天可判定）/);

  // 3) 今天已经达标：照常计入，不加「还没走完」
  const todayDone = summarizePlanAdherence({ ...base, bodyMetrics: [{ date: '2032-03-07', steps: 7100 }] });
  assert.equal(todayDone.stepsDays, 1);
  assert.equal(todayDone.stepsText, '平均 7100 步，达成 1/1 天（可判定 1 天）');

  // 4) 复盘的是已经过去的周期：那天不再是「今天」，没到下限照常算未达成
  const pastWindow = summarizePlanAdherence({
    ...base,
    today: '2032-03-09',
    bodyMetrics: [{ date: '2032-03-07', steps: 3200 }],
  });
  assert.equal(pastWindow.stepsText, '平均 3200 步，达成 0/1 天（可判定 1 天）');

  // 5) 复盘材料与本周回顾（周中）都按同一口径写
  const summary = buildFullReviewSummary({
    periodStart: '2032-03-01',
    periodEnd: '2032-03-07',
    today: '2032-03-07',
    planPacks: [packRec],
    bodyMetrics: [{ date: '2032-03-02', steps: 8000 }, { date: '2032-03-07', steps: 3200 }],
  });
  assert.match(buildReviewMaterialText(summary), /- 步数达成：平均 8000 步，达成 1\/1 天（可判定 1 天）；今天 3200 步还没走完，不计入/);
  const wk = weeklyReview(
    { planPacks: [packRec], bodyMetrics: [{ date: '2032-03-02', steps: 8000 }, { date: '2032-03-04', steps: 2100 }] },
    null,
    Date.parse('2032-03-04T20:00:00+08:00')
  );
  assert.match(wk.text, /步数达成：平均 8000 步，达成 1\/1 天（可判定 1 天）；今天 2100 步还没走完，不计入。/);
});

test('复盘计划与达成（今天按计划要练还没练）：次数照算，训练那句后面说明；练过、休息日、过去的周期都不加', () => {
  // 周一、周三、周六有训练；今天是周六 2032-03-06
  const gym = (extra = {}) =>
    normalizeGymState({
      routines: [{ id: 'r1', name: '全身', ex: [{ id: 'e1' }] }, { id: 'empty', name: '还没加动作', ex: [] }],
      week: { '1': ['r1'], '3': ['r1'], '6': ['r1'] },
      ...extra,
      workouts: [{ d: '2032-03-01', end: 1 }, { d: '2032-03-03', end: 2 }, ...(extra.workouts || [])],
    });
  const base = { startKey: '2032-03-01', endKey: '2032-03-07', today: '2032-03-06' };
  const plain = '计划 3 次（按 openGym），实际 2 次';

  const pending = summarizePlanAdherence({ ...base, gymState: gym() });
  assert.equal(pending.plannedTrainingCount, 3);
  assert.equal(pending.actualTrainingCount, 2);
  assert.equal(pending.trainingText, plain + '；其中今天 1 次还没练');
  assert.match(pending.sectionText, /- 训练达成：计划 3 次（按 openGym），实际 2 次；其中今天 1 次还没练$/);

  // 开了头没结束的训练不算练过
  assert.equal(
    summarizePlanAdherence({ ...base, gymState: gym({ workouts: [{ d: '2032-03-06', start: 3 }] }) }).trainingText,
    plain + '；其中今天 1 次还没练'
  );
  // 今天练完了
  assert.equal(
    summarizePlanAdherence({ ...base, gymState: gym({ workouts: [{ d: '2032-03-06', end: 3 }] }) }).trainingText,
    '计划 3 次（按 openGym），实际 3 次'
  );
  // 今天本来就是休息日
  assert.equal(summarizePlanAdherence({ ...base, today: '2032-03-05', gymState: gym() }).trainingText, plain);
  // 今天按日期改休、或排的计划里没有动作：不算计划日
  for (const dayPlan of [{ '2032-03-06': 'rest' }, { '2032-03-06': 'empty' }]) {
    assert.equal(
      summarizePlanAdherence({ ...base, gymState: gym({ dayPlan }) }).trainingText,
      '计划 2 次（按 openGym），实际 2 次'
    );
  }
  // 复盘的是过去的周期，或周期在今天之前结束
  assert.equal(summarizePlanAdherence({ ...base, today: '2032-03-13', gymState: gym() }).trainingText, plain);
  assert.equal(
    summarizePlanAdherence({ ...base, endKey: '2032-03-05', gymState: gym() }).trainingText,
    '计划 2 次（按 openGym），实际 2 次'
  );
  // 复盘材料同步
  const summary = buildFullReviewSummary({
    periodStart: '2032-03-01',
    periodEnd: '2032-03-07',
    today: '2032-03-06',
    gymState: gym(),
  });
  assert.match(buildReviewMaterialText(summary), /- 训练达成：计划 3 次（按 openGym），实际 2 次；其中今天 1 次还没练\n/);
});

import { deleteReviewReply, deleteReviewRecord } from '../reviews.js';

test('复盘详情删除意见 / 删除记录（任务75 审查 E）：成功提示「已删除」；写库失败给中文提示、不当成功处理；取消什么都不做', async () => {
  const toasts = [];
  let answer = true;
  const make = (db) => ({ db, toast: (m) => toasts.push(m), ui: { confirmDialog: async () => answer } });
  const period = { periodStart: '2032-03-01', periodEnd: '2032-03-07' };

  const db = createMemoryDB();
  let rev = await changeReview(db, period, { type: 'reply', source: 'Claude', text: '意见一' });
  rev = await changeReview(db, period, { type: 'reply', source: 'Gemini', text: '意见二' });
  const [first] = rev.aiReplies;

  // 取消：不写库、不提示
  answer = false;
  assert.equal(await deleteReviewReply(make(db), rev, first), false);
  assert.equal(toasts.length, 0);
  assert.equal((await db.getAll('reviews'))[0].aiReplies.length, 2);

  // 写库失败：返回 false 并给中文原因，意见还在
  answer = true;
  const broken = { ...db, getByIndex: db.getByIndex, put: async () => { throw new Error('存储空间不足'); } };
  assert.equal(await deleteReviewReply(make(broken), rev, first), false);
  assert.equal(toasts.at(-1), '删除失败，再试一次（存储空间不足）');
  assert.equal((await db.getAll('reviews'))[0].aiReplies.length, 2);

  // 成功：只删这一份，提示「已删除」
  assert.equal(await deleteReviewReply(make(db), rev, first), true);
  assert.equal(toasts.at(-1), '已删除');
  assert.deepEqual((await db.getAll('reviews'))[0].aiReplies.map((r) => r.text), ['意见二']);

  // 删除整条复盘：失败同样给中文提示，成功提示「已删除」
  const [row] = mergeReviews(await db.getAll('reviews'));
  const brokenDelete = { ...db, delete: async () => { throw new Error('数据库已关闭'); } };
  assert.equal(await deleteReviewRecord(make(brokenDelete), row, '3月1日–3月7日'), false);
  assert.equal(toasts.at(-1), '删除失败，再试一次（数据库已关闭）');
  assert.equal(await db.count('reviews'), 1);
  assert.equal(await deleteReviewRecord(make(db), row, '3月1日–3月7日'), true);
  assert.equal(toasts.at(-1), '已删除');
  assert.equal(await db.count('reviews'), 0);
});

import { pendingHours, sideSummary } from '../side-posts.js';

test('副业笔记（小红书）：24 / 72 小时待填按发布时刻算，整组五项都是非负整数才算填齐', () => {
  const full = { views: 840, likes: 56, saves: 49, comments: 10, followers: 7 };
  const at = (date, time, hours) => new Date(date + 'T' + time).getTime() + hours * 3600000; // 与 pendingHours 同样按本机时区解析
  const post = { publishDate: '2032-03-05', publishTime: '09:30', h24: null, h72: null };
  assert.deepEqual(pendingHours(post, at('2032-03-05', '09:30', 23.9)), [], '不满 24 小时不提示');
  assert.deepEqual(pendingHours(post, at('2032-03-05', '09:30', 24)), [24]);
  assert.deepEqual(pendingHours(post, at('2032-03-05', '09:30', 72)), [24, 72], '两组都没填');
  assert.deepEqual(pendingHours({ ...post, h24: full }, at('2032-03-05', '09:30', 72)), [72]);
  assert.deepEqual(pendingHours({ ...post, h24: full, h72: full }, at('2032-03-05', '09:30', 200)), []);
  // 缺一项、负数、小数都不算填齐
  for (const bad of [{ ...full, followers: undefined }, { ...full, likes: -1 }, { ...full, views: 1.5 }]) {
    assert.deepEqual(pendingHours({ ...post, h24: bad }, at('2032-03-05', '09:30', 30)), [24]);
  }
  // 没填发布时间：从发布日零点算
  assert.deepEqual(pendingHours({ publishDate: '2032-03-05' }, at('2032-03-05', '00:00', 24)), [24]);
});

test('副业笔记（小红书）每周汇总：按发布日取本期，只用填齐的 72 小时数据算合计与篇均，浏览最高同分取更早发布的', () => {
  const g = (views, likes = 10, saves = 8, comments = 2, followers = 1) => ({ views, likes, saves, comments, followers });
  assert.equal(sideSummary([], '2032-03-01', '2032-03-07'), '本期 0 篇，缺少笔记和 72 小时数据');
  const posts = [
    { id: 'a', title: '期前一篇', publishDate: '2032-02-29', h72: g(9999) },
    { id: 'b', title: '周一', publishDate: '2032-03-01', h72: g(1000, 60, 50, 10, 6) },
    { id: 'c', title: '周三', publishDate: '2032-03-03', h72: g(1000, 40, 30, 6, 4) },
    { id: 'd', title: '周五没填齐', publishDate: '2032-03-05', h72: { ...g(5000), saves: null } },
    { id: 'e', title: '周日', publishDate: '2032-03-07', h72: null },
  ];
  assert.equal(sideSummary(posts.filter((p) => !p.h72 || p.id === 'd'), '2032-03-01', '2032-03-07'),
    '本期 2 篇，已填 72 小时数据 0 篇；缺少 72 小时数据，无法比较');
  assert.equal(sideSummary(posts, '2032-03-01', '2032-03-07'),
    '本期 4 篇，已填 72 小时数据 2 篇；72 小时合计 / 篇均：浏览 2000 / 1000、点赞 100 / 50、收藏 80 / 40、评论 16 / 8、涨粉 10 / 5；浏览最高：《周一》');

  // 进复盘材料的「本期小红书」一节
  const material = buildReviewMaterialText(buildFullReviewSummary({ periodStart: '2032-03-01', periodEnd: '2032-03-07', sidePosts: posts }));
  assert.match(material, /## 六、本期小红书\n本期 4 篇，已填 72 小时数据 2 篇；72 小时合计/);
});
