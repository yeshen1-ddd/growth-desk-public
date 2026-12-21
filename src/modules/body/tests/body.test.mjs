import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  parseOptionalNumber,
  validateBodyMetricInput,
  mergeQuickWeightRecord,
  aggregateDailyMetrics,
  calcMovingAverage7,
  buildWeightTrendSeries,
  calcSevenDayComparison,
  buildMetricMiniSeries,
  isSupplementDueOnDate,
  getTodaySupplements,
  validateSupplementInput,
  resolveDayTrainingStatus,
  countWeeklyTrainingDays,
  countPlannedSplitDays,
  normalizeOpenGymUrl,
  isWeighDay,
  calcSleepDurationMinutes,
  calcAverageBedtime,
  calcRecentSleepStats,
  formatDurationCN,
  validateSleepInput,
  formatDayAxisLabel,
  formatDisplayDate,
  formatSupplementFreq,
  formatSupplementRule,
  buildWeightConclusion,
  hasBodyCompositionFields,
  filterBodyCompositionRecords,
  summarizeLatestBodyComposition,
  getSuggestedSleepTimes,
  findSleepLogByDate,
} from '../logic.js';

test('体重 7 日移动平均线：连续记录、间断记录与空窗口计算正确', () => {
  const records = [
    { date: '2026-11-18', weight: 72.0 },
    { date: '2026-11-20', weight: 71.4 },
    { date: '2026-11-24', weight: 70.8 },
    { date: '2026-11-25', weight: 70.6 },
  ];

  const ma = calcMovingAverage7(records, [
    '2026-11-17', // 窗口 [11-11..11-17] 无记录 -> null
    '2026-11-18', // 窗口 [11-12..11-18] 仅 72.0 -> 72.0
    '2026-11-20', // 窗口 [11-14..11-20] 72.0, 71.4 -> 71.7
    '2026-11-24', // 窗口 [11-18..11-24] 72.0, 71.4, 70.8 -> 71.4
    '2026-11-25', // 窗口 [11-19..11-25] 11-18 滑出窗口，剩 71.4, 70.8, 70.6 -> 70.93
  ]);

  assert.deepEqual(ma, [
    { date: '2026-11-17', value: null },
    { date: '2026-11-18', value: 72 },
    { date: '2026-11-20', value: 71.7 },
    { date: '2026-11-24', value: 71.4 },
    { date: '2026-11-25', value: 70.93 },
  ]);

  const series30 = buildWeightTrendSeries(records, 30, '2026-11-25');
  assert.equal(series30.points.length, 30);
  assert.equal(series30.maPoints.length, 30);
  assert.equal(series30.latestWeight, 70.6);
  assert.equal(series30.latestDate, '2026-11-25');

  const series90 = buildWeightTrendSeries(records, 90, '2026-11-25');
  assert.equal(series90.points.length, 90);
  assert.equal(series90.maPoints.length, 90);

  assert.equal(parseOptionalNumber('70,5'), 70.5);
  assert.equal(parseOptionalNumber('70。5'), 70.5);
});

test('近 7 天均值 vs 前 7 天均值对比：减脂下降、上升与缺失区间处理正确', () => {
  const records = [
    // 前 7 天 [2026-11-12 .. 2026-11-18]：均值 71.8
    { date: '2026-11-12', weight: 72.0 },
    { date: '2026-11-15', weight: 71.8 },
    { date: '2026-11-18', weight: 71.6 },
    // 近 7 天 [2026-11-19 .. 2026-11-25]：均值 71.1
    { date: '2026-11-20', weight: 71.3 },
    { date: '2026-11-23', weight: 71.1 },
    { date: '2026-11-25', weight: 70.9 },
  ];

  const cmp = calcSevenDayComparison(records, '2026-11-25');
  assert.equal(cmp.prevAvg, 71.8);
  assert.equal(cmp.recentAvg, 71.1);
  assert.equal(cmp.delta, -0.7);
  assert.equal(cmp.recentCount, 3);
  assert.equal(cmp.prevCount, 3);

  // 仅有近 7 天数据时不编造差值
  const onlyRecent = calcSevenDayComparison([{ date: '2026-11-25', weight: 70.5 }], '2026-11-25');
  assert.equal(onlyRecent.recentAvg, 70.5);
  assert.equal(onlyRecent.prevAvg, null);
  assert.equal(onlyRecent.delta, null);
});

test('体成分部分字段录入、单日合并与小趋势图数据提取正确', () => {
  // 只填体脂率与骨骼肌量（体重、腰围为空）也合法
  const res = validateBodyMetricInput({
    date: '2026-11-25',
    weight: '',
    bodyFat: '17.8',
    skeletalMuscle: '33.2',
    visceralFat: '',
    waist: '',
    note: '健身房 InBody',
  });
  assert.equal(res.ok, true);
  assert.equal(res.cleaned.weight, null);
  assert.equal(res.cleaned.bodyFat, 17.8);
  assert.equal(res.cleaned.skeletalMuscle, 33.2);
  assert.equal(res.cleaned.waist, null);

  // 全空时给出中文校验提示
  const emptyRes = validateBodyMetricInput({ date: '2026-11-25' });
  assert.equal(emptyRes.ok, false);
  assert.match(emptyRes.errors[0], /至少填写一项/);

  // 同一天先测体脂后快速称重，保留原有体脂与备注
  const merged = mergeQuickWeightRecord(res.cleaned, 70.4, '2026-11-25');
  assert.equal(merged.weight, 70.4);
  assert.equal(merged.bodyFat, 17.8);
  assert.equal(merged.note, '健身房 InBody');

  const dailyMap = aggregateDailyMetrics([
    { date: '2026-10-15', bodyFat: 19.2, createdAt: '2026-10-15T09:00:00Z' },
    { date: '2026-11-25', bodyFat: 17.8, createdAt: '2026-11-25T10:00:00Z' },
    { date: '2026-11-25', weight: 70.4, createdAt: '2026-11-25T20:00:00Z' },
  ]);
  assert.equal(dailyMap.get('2026-11-25').weight, 70.4);
  assert.equal(dailyMap.get('2026-11-25').bodyFat, 17.8);

  const bfMini = buildMetricMiniSeries(Array.from(dailyMap.values()), 'bodyFat');
  assert.equal(bfMini.points.length, 2);
  assert.equal(bfMini.latestValue, 17.8);
  assert.equal(bfMini.delta, -1.4);
});

test('补剂频率规则：每天、隔天（含大小月跨月、平闰年 2 月跨月、跨年）、仅训练日、每周几', () => {
  const dailySupp = { id: 's1', name: '肌酸', dose: '5g', timing: 'morning', freqType: 'daily', enabled: true };
  assert.equal(isSupplementDueOnDate(dailySupp, '2026-11-25'), true);
  assert.equal(isSupplementDueOnDate({ ...dailySupp, enabled: false }, '2026-11-25'), false);

  // 隔天规则：1 月 30 日起始 -> 1-30(吃), 1-31(停), 2-01(吃, 跨 31 天大月)
  const eodJan = {
    id: 's2',
    name: '维生素D3',
    dose: '2000IU',
    timing: 'noon',
    freqType: 'everyOtherDay',
    startDate: '2026-01-30',
    enabled: true,
  };
  assert.equal(isSupplementDueOnDate(eodJan, '2026-01-29'), false); // 起始日前不吃
  assert.equal(isSupplementDueOnDate(eodJan, '2026-01-30'), true);
  assert.equal(isSupplementDueOnDate(eodJan, '2026-01-31'), false);
  assert.equal(isSupplementDueOnDate(eodJan, '2026-02-01'), true);
  assert.equal(isSupplementDueOnDate(eodJan, '2026-02-02'), false);

  // 平年 2 月（28 天）跨 3 月：2026-02-28(吃) -> 2026-03-01(停) -> 2026-03-02(吃)
  const eodNonLeap = { ...eodJan, startDate: '2026-02-28' };
  assert.equal(isSupplementDueOnDate(eodNonLeap, '2026-02-28'), true);
  assert.equal(isSupplementDueOnDate(eodNonLeap, '2026-03-01'), false);
  assert.equal(isSupplementDueOnDate(eodNonLeap, '2026-03-02'), true);

  // 闰年 2 月（29 天）跨 3 月：2028-02-28(吃) -> 2028-02-29(停) -> 2028-03-01(吃)
  const eodLeap = { ...eodJan, startDate: '2028-02-28' };
  assert.equal(isSupplementDueOnDate(eodLeap, '2028-02-28'), true);
  assert.equal(isSupplementDueOnDate(eodLeap, '2028-02-29'), false);
  assert.equal(isSupplementDueOnDate(eodLeap, '2028-03-01'), true);

  // 跨年：2026-12-31(吃) -> 2027-01-01(停) -> 2027-01-02(吃)
  const eodNewYear = { ...eodJan, startDate: '2026-12-31' };
  assert.equal(isSupplementDueOnDate(eodNewYear, '2026-12-31'), true);
  assert.equal(isSupplementDueOnDate(eodNewYear, '2027-01-01'), false);
  assert.equal(isSupplementDueOnDate(eodNewYear, '2027-01-02'), true);

  // 仅训练日规则
  const intraSupp = { id: 's3', name: '电解质碳水', dose: '30g', timing: 'intra', freqType: 'trainingDay', enabled: true };
  assert.equal(isSupplementDueOnDate(intraSupp, '2026-11-25', { isTrainingDay: true }), true);
  assert.equal(isSupplementDueOnDate(intraSupp, '2026-11-25', { isTrainingDay: false }), false);

  // 每周几规则：2026-11-25 是周三 (3)，2026-11-29 是周日 (7)
  const wkSupp = {
    id: 's4',
    name: '鱼油',
    dose: '2粒',
    timing: 'evening',
    freqType: 'weekdays',
    weekdays: [1, 3, 5, 7],
    enabled: true,
  };
  assert.equal(isSupplementDueOnDate(wkSupp, '2026-11-25'), true);  // 周三
  assert.equal(isSupplementDueOnDate(wkSupp, '2026-11-26'), false); // 周四
  assert.equal(isSupplementDueOnDate(wkSupp, '2026-11-29'), true);  // 周日

  // 今日要吃列表按时段排序（早 -> 练中 -> 晚）并关联打勾记录
  const list = getTodaySupplements(
    [wkSupp, intraSupp, dailySupp],
    [{ id: 'sl_2026-11-25_s1', date: '2026-11-25', supplementId: 's1', taken: true }],
    '2026-11-25',
    { isTrainingDay: true }
  );
  assert.deepEqual(list.map((i) => i.id), ['s1', 's3', 's4']);
  assert.equal(list[0].taken, true);
  assert.equal(list[1].taken, false);

  // 校验器检查每周几为空
  const badSupp = validateSupplementInput({ name: '镁', dose: '200mg', timing: 'bedtime', freqType: 'weekdays', weekdays: [] });
  assert.equal(badSupp.ok, false);
});

test('训练日状态判定、暂停状态、本周训练次数统计与 OpenGym 链接校验正确', () => {
  const splitPlan = {
    1: '胸',
    2: '背',
    3: '休息',
    4: '肩臂',
    5: '腿',
    6: '休息',
    7: '休息',
  };
  assert.equal(countPlannedSplitDays(splitPlan), 4);

  // 2026-11-23 为周一（胸），未标记时默认视为计划训练日
  const monDefault = resolveDayTrainingStatus('2026-11-23', { splitPlan, trainingPaused: false });
  assert.equal(monDefault.mark, 'unmarked');
  assert.equal(monDefault.isTrainingDay, true);

  // 开启暂停训练后，未手动标记时不再视为训练日
  const monPaused = resolveDayTrainingStatus('2026-11-23', { splitPlan, trainingPaused: true });
  assert.equal(monPaused.isTrainingDay, false);
  assert.equal(monPaused.splitInfo.displayPlan, '已暂停训练');

  // 周一手动标记「今天没练」后覆盖为非训练日
  const monSkipped = resolveDayTrainingStatus('2026-11-23', {
    splitPlan,
    restOverrideDates: ['2026-11-23'],
  });
  assert.equal(monSkipped.mark, 'rest');
  assert.equal(monSkipped.isTrainingDay, false);

  // 2026-11-25 为周三（原计划休息），手动标记「今天练了」后覆盖为训练日
  const wedTrained = resolveDayTrainingStatus('2026-11-25', {
    splitPlan,
    trainingRecords: [{ date: '2026-11-25', trained: true }],
  });
  assert.equal(wedTrained.mark, 'trained');
  assert.equal(wedTrained.isTrainingDay, true);

  // 本周训练次数统计（2026-11-23 周一 .. 2026-11-29 周日，排除上周日与重复项）
  const weekStats = countWeeklyTrainingDays(
    [
      { date: '2026-11-22', trained: true }, // 上周日，不计入本周
      { date: '2026-11-23', trained: true },
      { date: '2026-11-23', trained: true }, // 同日重复保护
      { date: '2026-11-24', trained: true },
      { date: '2026-11-27', trained: true },
      { date: '2026-11-30', trained: true }, // 下周一，不计入本周
    ],
    '2026-11-25'
  );
  assert.equal(weekStats.weekStart, '2026-11-23');
  assert.equal(weekStats.weekEnd, '2026-11-29');
  assert.equal(weekStats.count, 3);

  // 称重日规则判定（2026-11-25 周三）
  assert.equal(isWeighDay('2026-11-25', { mode: 'daily' }), true);
  assert.equal(isWeighDay('2026-11-25', { mode: 'weekdays', weekdays: [1, 5] }), false);
  assert.equal(isWeighDay('2026-11-25', { mode: 'weekdays', weekdays: [3, 6] }), true);

  // OpenGym URL 校验与协议安全拦截
  assert.equal(normalizeOpenGymUrl('https://opengym.example.com/log').ok, true);
  assert.equal(normalizeOpenGymUrl('opengym.example.com').url, 'https://opengym.example.com');
  assert.equal(normalizeOpenGymUrl('javascript:alert(1)').ok, false);
});

test('睡眠时长（跨午夜与同日）及近 7 天平均时长、跨午夜平均入睡时间计算正确', () => {
  // 跨午夜：23:30 入睡，次日 07:15 起床 -> 7 小时 45 分 (465 分钟)
  assert.equal(calcSleepDurationMinutes('23:30', '07:15'), 465);
  // 凌晨入睡：01:20 入睡，08:50 起床 -> 7 小时 30 分 (450 分钟)
  assert.equal(calcSleepDurationMinutes('01:20', '08:50'), 450);
  // 整零点边界：00:00 入睡，07:30 起床 -> 450 分钟；22:45 入睡，00:15 起床 -> 90 分钟
  assert.equal(calcSleepDurationMinutes('00:00', '07:30'), 450);
  assert.equal(calcSleepDurationMinutes('22:45', '00:15'), 90);
  assert.equal(calcSleepDurationMinutes('07:00', '07:00'), null);

  // 跨午夜平均入睡时间：23:30 与 00:30 平均应为 00:00，而非 12:00
  assert.equal(calcAverageBedtime(['23:30', '00:30']), '00:00');
  assert.equal(calcAverageBedtime(['23:40', '00:10', '01:10']), '00:20');

  const sleepLogs = [
    { date: '2026-11-10', sleepTime: '22:00', wakeTime: '06:00' }, // 超出近 7 天窗口
    { date: '2026-11-23', sleepTime: '23:30', wakeTime: '07:30' }, // 480m
    { date: '2026-11-24', sleepTime: '00:30', wakeTime: '08:00' }, // 450m
    { date: '2026-11-25', sleepTime: '00:00', wakeTime: '07:30' }, // 450m
  ];
  const stats = calcRecentSleepStats(sleepLogs, '2026-11-25', 7);
  assert.equal(stats.count, 3);
  assert.equal(stats.avgDurationMinutes, 460);
  assert.equal(stats.avgDurationText, '7 小时 40 分');
  // 时长写法：数字与单位之间空一格（DESIGN 第 3 节）
  assert.equal(formatDurationCN(45), '45 分');
  assert.equal(formatDurationCN(420), '7 小时');
  assert.equal(formatDurationCN(null), '未知');
  assert.equal(stats.avgBedtime, '00:00');

  // 超长错误睡眠拦截
  const badSleep = validateSleepInput({ date: '2026-11-25', sleepTime: '08:00', wakeTime: '07:00' });
  assert.equal(badSleep.ok, false);
});

test('模块入口导出结构与内存数据库读写集成符合 MODULES.md 规范', async () => {
  const { default: bodyModule } = await import('../index.js');
  const { createMemoryDB, createSettingsHelper } = await import('../../../core/db.js');
  const dateUtils = await import('../../../core/date.js');

  assert.equal(bodyModule.id, 'body');
  assert.equal(bodyModule.tab, true);
  assert.deepEqual(
    bodyModule.routes.map((r) => r.path),
    ['/body', '/body/supplements', '/body/training', '/body/health-guide', '/settings/health-guide','/body/measurements','/body/sleep/new','/body/health-import','/gym']
  );
  assert.equal(typeof bodyModule.todayCards, 'function');
  assert.equal(bodyModule.settingsSections.length, 1);

  const db = createMemoryDB();
  const settings = createSettingsHelper(db);
  await settings.set('body.weighSchedule', { mode: 'daily', weekdays: [1, 2, 3, 4, 5, 6, 7] });
  await settings.set('body.trainingPaused', true);

  const cards = await bodyModule.todayCards({
    db,
    settings,
    date: dateUtils,
    ui: { el: () => ({}) },
    navigate: () => {},
    toast: () => {},
  });
  // v3 今日清单：没有补剂时只有「训练」一行
  assert.equal(cards.filter((c) => c.group === 'today').length, 1);
  assert.equal(cards[0].id, 'body-training');
  assert.equal(cards[0].glance.label, '训练');
});

test('今日卡片渲染集成：openGym 只读摘要、不再有称重入口（旧称重/暂停设置不生效）与补剂直接打勾切换', async () => {
  const { default: bodyModule } = await import('../index.js');
  const { createMemoryDB, createSettingsHelper } = await import('../../../core/db.js');
  const dateUtils = await import('../../../core/date.js');
  const { parseGymState, summarizeGym } = await import('../../../core/gym.js');
  const demoText = fs.readFileSync(new URL('../../../../tests/fixtures/opengym-demo-state.json', import.meta.url), 'utf8');

  // 轻量伪节点模型（测试今日卡片 DOM 组装与点击交互，不依赖真实浏览器）
  function makeFakeEl(tag, attrs = null, ...children) {
    const listeners = {};
    const node = {
      tag,
      attrs: attrs || {},
      className: attrs?.className || '',
      children: [],
      textContent: '',
      classList: {
        toggle(cls, force) {
          const set = new Set((node.className || '').split(/\s+/).filter(Boolean));
          const add = force !== undefined ? force : !set.has(cls);
          if (add) set.add(cls);
          else set.delete(cls);
          node.className = Array.from(set).join(' ');
        },
      },
      setAttribute(k, v) {
        node.attrs[k] = v;
      },
      addEventListener(evt, fn) {
        listeners[evt] = fn;
      },
      append(...items) {
        for (const it of items) node.appendChild(it);
      },
      appendChild(it) {
        if (it === null || it === undefined || it === false) return;
        node.children.push(it);
      },
      replaceChild(newChild, oldChild) {
        const idx = node.children.indexOf(oldChild);
        if (idx >= 0) node.children[idx] = newChild;
      },
      get lastChild() {
        return node.children[node.children.length - 1];
      },
      async trigger(evt) {
        if (listeners[evt]) await listeners[evt]();
        if (evt === 'click' && typeof node.attrs.onClick === 'function') {
          await node.attrs.onClick();
        }
      },
    };
    for (const c of children.flat()) {
      if (typeof c === 'string' || typeof c === 'number') {
        node.textContent += String(c);
        node.children.push(String(c));
      } else if (c) {
        node.children.push(c);
      }
    }
    return node;
  }

  function collectText(node) {
    if (!node) return '';
    if (typeof node === 'string') return node;
    const childStr = (node.children || []).map(collectText).join(' ');
    return `${node.textContent || ''} ${childStr}`.trim();
  }

  function findFirstButton(node, predicate) {
    if (!node || typeof node === 'string') return null;
    if (node.tag === 'button' && predicate(node)) return node;
    for (const ch of node.children || []) {
      const found = findFirstButton(ch, predicate);
      if (found) return found;
    }
    return null;
  }

  const fakeUi = {
    el: makeFakeEl,
    badge: (t, tone) => makeFakeEl('span', { className: `badge-${tone}` }, t),
    listItem: ({ title, subtitle, badgeText, onClick }) =>
      makeFakeEl('div', { onClick }, title, subtitle || '', badgeText || ''),
  };

  const db = createMemoryDB();
  const settings = createSettingsHelper(db);
  const today = dateUtils.todayKey();

  await db.put('supplements', {
    id: 'supp_creatine',
    name: '一水肌酸',
    dose: '5g',
    timing: 'morning',
    freqType: 'daily',
    enabled: true,
  });

  // 1) 旧版「每天称重」设置还在库里也不再出现称重入口；openGym 示例状态（2026-12-03 周四）只读展示
  await settings.set('body.weighSchedule', { mode: 'daily', weekdays: [1, 2, 3, 4, 5, 6, 7] });
  await settings.set('body.splitPlan', { 1: '胸', 2: '背', 3: '腿', 4: '肩', 5: '臂', 6: '胸', 7: '背' });
  await settings.set('body.trainingPaused', false);

  const gym = summarizeGym(parseGymState(demoText), '2026-12-03');
  const ctx = { db, settings, date: dateUtils, ui: fakeUi, navigate: () => {}, toast: () => {}, gym };
  const [training, supps] = await bodyModule.todayCards(ctx);
  // 训练一行：今天的计划、未完成、本周次数与最新体重只读；主按钮「开始训练」去 /gym/，整行不再重复链接
  assert.equal(training.id, 'body-training');
  assert.deepEqual(
    { ...training.glance },
    {
      label: '训练',
      value: 'Leg Day',
      stateText: '未完成',
      state: 'todo',
      detail: '本周已练 2 次 · 体重 78.4 kg',
      action: { text: '开始训练', href: '/gym/', variant: 'primary' },
    }
  );
  assert.doesNotMatch(JSON.stringify([training.glance, supps.glance]), /今天称个体重|记一笔|点击可修改/);
  assert.equal(await db.count('bodyMetrics'), 0);

  // 补剂一行：0 / 1，行下方的胶囊就地打勾
  assert.equal(supps.id, 'body-supplements');
  assert.equal(supps.glance.label, '补剂');
  assert.equal(supps.glance.value, '0 / 1');
  assert.equal(supps.glance.state, 'todo');
  const host1 = makeFakeEl('div');
  const rowUpdates = [];
  await supps.glance.panel(host1, { update: (patch) => rowUpdates.push(patch) });
  assert.match(collectText(host1), /一水肌酸/);

  // 点击补剂打勾 -> 写入 supplementLogs，这一行变成完成；再次点击 -> 取消打勾删除记录
  const suppBtn = findFirstButton(host1, (b) => b.className.includes('gd-check-chip'));
  assert.ok(suppBtn);
  assert.equal(suppBtn.attrs['aria-label'], '一水肌酸 早，5g');
  await suppBtn.trigger('click');
  assert.equal((await db.getByIndex('supplementLogs', 'date', today)).length, 1);
  assert.equal(suppBtn.attrs['aria-pressed'], 'true');
  assert.deepEqual(rowUpdates.at(-1), { value: '1 / 1', detail: '今天的都吃了', state: 'done', progress: 1 });

  await suppBtn.trigger('click');
  assert.equal((await db.getByIndex('supplementLogs', 'date', today)).length, 0);
  assert.equal(suppBtn.attrs['aria-pressed'], 'false');
  assert.equal(rowUpdates.at(-1).state, 'todo');

  // 同一个旧按钮留到午夜后不能再写昨天的打勾记录。
  ctx.date = { ...dateUtils, todayKey: () => dateUtils.addDays(today, 1) };
  await suppBtn.trigger('click');
  assert.equal(await db.count('supplementLogs'), 0);
  ctx.date = dateUtils;

  // 2) 旧版暂停训练设置不影响；读不到 openGym 时明确说明，入口是「打开训练」，不显示体重
  const otherWeekday = (dateUtils.weekdayIndex(today) % 7) + 1;
  await settings.set('body.weighSchedule', { mode: 'weekdays', weekdays: [otherWeekday] });
  await settings.set('body.trainingPaused', true);

  const [broken] = await bodyModule.todayCards({ ...ctx, gym: summarizeGym(parseGymState('{"workouts": ['), today) });
  assert.equal(broken.glance.value, '暂时读不到训练记录');
  assert.equal(broken.glance.action.text, '打开训练');
  assert.doesNotMatch(JSON.stringify(broken.glance), /体重|今天称个体重/);
});

test('界面打磨纯逻辑：日期格式、补剂频率去重、体重一句话结论、体成分筛选与睡眠默认值', () => {
  // 1) 图表横轴与中文相对/跨年日期格式（X-2）
  assert.equal(formatDayAxisLabel('2026-11-05'), '5日');
  assert.equal(formatDayAxisLabel('2026-11-28'), '28日');
  assert.equal(formatDisplayDate('2026-11-30', '2026-11-30', { relative: true }), '今天');
  assert.equal(formatDisplayDate('2026-11-29', '2026-11-30', { relative: true }), '昨天');
  assert.equal(formatDisplayDate('2026-11-25', '2026-11-30', { relative: true }), '11月25日');
  assert.equal(formatDisplayDate('2025-12-30', '2026-11-30'), '2025年12月30日');

  // 2) 补剂打勾行只显示频率，管理行保留时段（B-5）
  const eod = { timing: 'noon', freqType: 'everyOtherDay', startDate: '2026-11-25' };
  assert.equal(formatSupplementFreq(eod, '2026-11-30'), '隔天（自 11月25日 起）');
  assert.equal(formatSupplementRule(eod, '2026-11-30'), '中 · 隔天（自 11月25日 起）');
  assert.equal(formatSupplementFreq({ timing: 'morning', freqType: 'daily' }), '每天');

  // 3) 体重对比一句话客观结论（B-8：一位小数）
  assert.equal(
    buildWeightConclusion({ recentAvg: 70.98, prevAvg: 71.51, delta: -0.53 }, 70.9, 68.5),
    '比前一周轻 0.5 kg，离目标还差 2.4 kg'
  );
  assert.equal(
    buildWeightConclusion({ recentAvg: 68.5, prevAvg: 68.52, delta: -0.02 }, 68.5, 68.5),
    '近 7 天均值与前一周基本持平，已达目标 68.5 kg'
  );

  // 4) 体成分记录过滤纯称重记录与最新摘要（B-2）
  const metrics = [
    { id: 'w1', date: '2026-11-28', weight: 71.0, bodyFat: null, waist: null, note: '' },
    { id: 'ib1', date: '2026-11-26', weight: 71.2, bodyFat: 18.2, skeletalMuscle: 33.0, waist: 78.5, note: '周测' },
    { id: 'w2', date: '2026-11-29', weight: 70.8 },
  ];
  assert.equal(hasBodyCompositionFields(metrics[0]), false);
  assert.equal(hasBodyCompositionFields(metrics[1]), true);
  assert.deepEqual(filterBodyCompositionRecords(metrics).map((r) => r.id), ['ib1']);
  const summary = summarizeLatestBodyComposition(metrics, '2026-11-30');
  assert.equal(summary.dateText, '11月26日');
  assert.match(summary.summaryText, /体脂率 18\.2\s*%/);
  assert.match(summary.summaryText, /腰围 78\.5 cm/);

  // 5) 睡眠默认时间与同日查找（B-3：空库不编造默认值，有记录取最近一晚）
  assert.deepEqual(getSuggestedSleepTimes([]), { sleepTime: '', wakeTime: '', fromDate: null });
  const sleeps = [
    { id: 's1', date: '2026-11-27', sleepTime: '23:30', wakeTime: '07:20' },
    { id: 's2', date: '2026-11-29', sleepTime: '00:10', wakeTime: '07:45' },
  ];
  assert.deepEqual(getSuggestedSleepTimes(sleeps), {
    sleepTime: '00:10',
    wakeTime: '07:45',
    fromDate: '2026-11-29',
  });
  assert.equal(findSleepLogByDate(sleeps, '2026-11-29')?.id, 's2');
  assert.equal(findSleepLogByDate(sleeps, '2026-11-30'), null);

  // 6) 表单校验返回字段级错误映射（X-5）
  const badSupp = validateSupplementInput({ name: '', dose: '', timing: 'morning', freqType: 'weekdays', weekdays: [] });
  assert.ok(badSupp.fieldErrors.name);
  assert.ok(badSupp.fieldErrors.dose);
  assert.ok(badSupp.fieldErrors.weekdays);

  const badSleep = validateSleepInput({ date: '2026-11-30', sleepTime: '', wakeTime: '07:00' });
  assert.ok(badSleep.fieldErrors.sleepTime);
  assert.equal(badSleep.fieldErrors.wakeTime, undefined);
});

test('今日卡训练入口只读、无记录不触发训练日补剂与睡眠同日自动切编辑', async () => {
  const { default: bodyModule, openSleepFormSheet } = await import('../index.js');
  const { createMemoryDB, createSettingsHelper } = await import('../../../core/db.js');
  const dateUtils = await import('../../../core/date.js');
  const { parseGymState, summarizeGym } = await import('../../../core/gym.js');

  function makeNode(tag, attrs = null, ...children) {
    const listeners = {};
    const node = {
      tag,
      attrs: attrs || {},
      className: attrs?.className || '',
      children: [],
      textContent: '',
      classList: {
        add(cls) {
          this.toggle(cls, true);
        },
        remove(cls) {
          this.toggle(cls, false);
        },
        toggle(cls, force) {
          const set = new Set((node.className || '').split(/\s+/).filter(Boolean));
          const add = force !== undefined ? force : !set.has(cls);
          if (add) set.add(cls);
          else set.delete(cls);
          node.className = Array.from(set).join(' ');
        },
      },
      setAttribute(k, v) {
        node.attrs[k] = v;
      },
      addEventListener(evt, fn) {
        listeners[evt] = fn;
      },
      append(...items) {
        for (const it of items) node.appendChild(it);
      },
      appendChild(it) {
        if (it === null || it === undefined || it === false) return;
        node.children.push(it);
      },
      replaceChild(newChild, oldChild) {
        const idx = node.children.indexOf(oldChild);
        if (idx >= 0) node.children[idx] = newChild;
      },
      get lastChild() {
        return node.children[node.children.length - 1];
      },
      async trigger(evt) {
        if (listeners[evt]) await listeners[evt]();
        if (evt === 'click' && typeof node.attrs.onClick === 'function') {
          await node.attrs.onClick();
        }
      },
    };
    for (const c of children.flat()) {
      if (typeof c === 'string' || typeof c === 'number') {
        node.textContent += String(c);
        node.children.push(String(c));
      } else if (c) {
        node.children.push(c);
      }
    }
    return node;
  }

  function collectText(node) {
    if (!node) return '';
    if (typeof node === 'string') return node;
    return `${node.textContent || ''} ${(node.children || []).map(collectText).join(' ')}`.trim();
  }


  const db = createMemoryDB();
  const settings = createSettingsHelper(db);
  const today = dateUtils.todayKey();
  const toasts = [];
  let navigated = 0;

  await db.put('supplements', {
    id: 'supp_intra',
    name: '电解质粉',
    dose: '1勺',
    timing: 'intra',
    freqType: 'trainingDay',
    enabled: true,
  });

  const ctx = {
    db,
    settings,
    date: dateUtils,
    ui: {
      el: makeNode,
      badge: (t, tone) => makeNode('span', { className: `badge-${tone}` }, t),
      listItem: ({ title, subtitle, badgeText, onClick }) =>
        makeNode('div', { onClick }, title, subtitle || '', badgeText || ''),
    },
    navigate: () => {
      navigated++;
    },
    toast: (m) => toasts.push(m),
    // openGym 还没有任何数据（空的 gym_state_v1）
    gym: summarizeGym(parseGymState(null), today),
  };

  // 仅训练日补剂在无训练记录时不出现（只有「训练」一行）。
  const cards = await bodyModule.todayCards(ctx);
  assert.equal(cards.filter((c) => c.group === 'today').length, 1);
  const [card] = cards;
  assert.equal(card.priority, 10);
  assert.equal(card.group, 'today');
  // 空的 openGym：今天休息，不放「开始训练」按钮，显示下次训练（还没排）与本周次数、体重，整行进 openGym
  assert.equal(card.glance.state, 'rest');
  assert.equal(card.glance.value, '今天休息');
  assert.deepEqual(card.glance.detail, ['还没排下次训练', '本周已练 0 次 · 还没记过体重']);
  assert.equal(card.glance.action, undefined);
  assert.equal(card.glance.href, '/gym/');
  assert.doesNotMatch(JSON.stringify(card.glance), /去设置分化计划|今天练了|电解质粉|已完成|开始训练/);
  assert.equal((await db.getByIndex('trainingDays', 'date', today)).length, 0);

  // openGym 今天有一场已结束的训练：训练一行已完成（「查看训练」，不再是「开始训练」）、本周 1 次，「仅训练日」补剂出现；成长台不写任何训练表
  const doneGym = summarizeGym(parseGymState(JSON.stringify({ workouts: [{ d: today, start: 1, end: 2, name: '自由训练' }] })), today);
  const [afterTraining, suppAfter] = await bodyModule.todayCards({ ...ctx, gym: doneGym });
  assert.equal(afterTraining.glance.state, 'done');
  assert.equal(afterTraining.glance.value, '自由训练 已练完');
  assert.equal(afterTraining.glance.action.text, '查看训练');
  assert.match(afterTraining.glance.detail, /本周已练 1 次/);
  const trained = makeNode('div');
  await suppAfter.glance.panel(trained, null);
  assert.match(collectText(trained), /电解质粉/);
  assert.equal((await db.getByIndex('trainingDays', 'date', today)).length, 0);

  // B-3  assert.equal((await db.getByIndex('trainingDays', 'date', today)).length, 0);

  // B-3：睡眠面板传入历史记录时默认带出上一晚时间；若当天已有记录则直接切换为编辑模式
  const sleepFields = {};
  const sleepButtons = {};
  const sheetCtx = {
    ...ctx,
    ui: {
      ...ctx.ui,
      field(o) {
        sleepFields[o.label] = o.value ?? '';
        return {
          el: makeNode('div'),
          input: { addEventListener() {}, focus() {} },
          getValue: () => sleepFields[o.label],
          setValue: (v) => {
            sleepFields[o.label] = v;
          },
          setError() {},
        };
      },
      button(o) {
        sleepButtons[o.text] = o.onClick;
        return makeNode('button', { onClick: o.onClick }, o.text);
      },
      saveButton(o) {
        return this.button(o);
      },
      saveMorph: async (b, task) => {
        await task?.();
      },
      openSheet: () => ({ close() {} }),
    },
  };

  const prevDay = dateUtils.addDays(today, -1);
  const prevLog = await db.put('sleepLogs', {
    id: 'slp_prev',
    date: prevDay,
    sleepTime: '23:45',
    wakeTime: '07:25',
    durationMinutes: 460,
  });

  // 今天还没记睡眠 -> 默认带出昨晚 23:45 / 07:25
  openSleepFormSheet(sheetCtx, null, null, { allSleepLogs: [prevLog] });
  assert.equal(sleepFields['入睡时间'], '23:45');
  assert.equal(sleepFields['起床时间'], '07:25');
  await sleepButtons['保存睡眠记录']();
  assert.equal(await db.count('sleepLogs'), 2);

  // 今天已经记过睡眠 -> 再次打开「记睡眠」直接切到编辑今天那一条，按钮变为「保存修改」
  const allLogsNow = await db.getAll('sleepLogs');
  delete sleepButtons['保存修改'];
  openSleepFormSheet(sheetCtx, null, null, { allSleepLogs: allLogsNow });
  assert.equal(typeof sleepButtons['保存修改'], 'function');
  assert.ok(toasts.some((m) => m.includes('这天已记过')));
});



test('openGym 摘要文案：今天练什么、休息日下次训练、体重与目标、读不到', async () => {
  const { formatGymPlan, formatGymWeight } = await import('../index.js');
  const { parseGymState, summarizeGym } = await import('../../../core/gym.js');
  const demo = JSON.parse(fs.readFileSync(new URL('../../../../tests/fixtures/opengym-demo-state.json', import.meta.url), 'utf8'));
  const sum = (state, today) => summarizeGym(parseGymState(JSON.stringify(state)), today);

  assert.equal(formatGymPlan(sum(demo, '2026-12-03')), '今天练 Leg Day');
  const noOverride = { ...demo, dayPlan: {} };
  assert.equal(formatGymPlan(sum(noOverride, '2026-12-07')), '今天练 D1 胸侧肩三头');
  assert.equal(formatGymPlan(sum(noOverride, '2026-12-09')), '休息日 · 下次 周四 D3 上肢胸背');
  assert.equal(formatGymPlan(sum({ unit: 'kg' }, '2026-12-09')), '休息日');
  assert.equal(formatGymPlan(summarizeGym(parseGymState('坏'), '2026-12-09')), '暂时无法读取 openGym 训练记录');
  assert.equal(formatGymPlan(undefined), '暂时无法读取 openGym 训练记录');

  assert.equal(formatGymWeight(sum(demo, '2026-12-03')), '78.4 kg · 目标 77 kg');
  assert.equal(formatGymWeight(sum({ bodyweight: [{ d: '2026-12-01', w: 82.6, t: 1 }] }, '2026-12-03')), '82.6 kg');
  assert.equal(formatGymWeight(sum({ targetW: 77 }, '2026-12-03')), '目标 77 kg');
  assert.equal(formatGymWeight(sum({}, '2026-12-03')), '');
});
