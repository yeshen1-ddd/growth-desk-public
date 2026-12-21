import { sideSummary } from './side-posts.js';
import { addDaysKey, isDateKey, mondayOf, plannedTrainingCount, readGymState, shanghaiDateKey } from '../../core/gym.js';
import { calcRecentSleepStats, getTodaySupplements } from '../../core/body-stats.js';
import { WEEKLY_PATH, sundayEvening } from '../../core/weekly-entry.js';
import { copyPrompt } from '../../core/ai-bridge.js';
import { DUR, EASE, SPRING, lerp, ms, reduced, springAnimate, swapText, unit } from '../../ui/motion.js';
import { summarizeFocusCategories, summarizePlanAdherence } from './logic.js';

// 本周回顾的地址与「周日晚上」判断在 core（今日页也要用）；这里照旧转发
export { WEEKLY_PATH, sundayEvening };
const MISSING = '缺少本周记录';
const MISSING_PREFIX_RE = /^(本期 0 篇|缺少|至少需要两天|本周没有|本周还没有)/;
const GROUP_DEFS = Object.freeze([
  { title: '计划与达成', labels: ['计划目标', '睡眠达成', '步数达成', '训练达成'] },
  { title: '身体与训练', labels: ['体重', '睡眠', '补剂'] },
  { title: '饮食营养', labels: ['蛋白质', '热量'] },
  { title: '求职与成长', labels: ['求职', '专注', '随手记','小红书'] },
]);

const mean = values => Number((values.reduce((a,b)=>a+b,0)/values.length).toFixed(1));
const proportion = (n,d) => Math.round(n*100/d) + '%（' + n + '/' + d + '）';
const dateOf = (date, stamp) => isDateKey(date) ? date : shanghaiDateKey(stamp ?? NaN);
const numeric = n => Number.isFinite(n) && n >= 0;

// 日均以有完整数值的记录日为分母；缺餐、缺天不按零摄入推算。
function dailyTotals(meals, days, key) {
  return days.flatMap(d => {
    const rows = meals.filter(m=>m.date===d);
    return rows.length && rows.every(m=>numeric(m[key])) ? [rows.reduce((n,m)=>n+m[key],0)] : [];
  });
}

export function weeklyReview(data = {}, gym, now = Date.now(), previous = false) {
  const today = shanghaiDateKey(now instanceof Date ? +now : now);
  const start = addDaysKey(mondayOf(today), previous ? -7 : 0);
  const end = addDaysKey(start,6);
  const days = Array.from({length:7},(_,i)=>addDaysKey(start,i));
  const elapsed = days.filter(d=>d<=today);
  const inside = date=>elapsed.includes(date);
  const lines = [];
  const line = (label,value) => lines.push(label + '：' + value + '。');

  const workouts = gym?.workouts.filter(w=>inside(w.date)) || [];
  const trained = new Set(workouts.map(w=>w.date));
  const weights = (gym?.bodyweight || []).filter(w=>inside(w.date)).sort((a,b)=>a.date.localeCompare(b.date)||a.t-b.t);
  const byDate = [...new Map(weights.map(w=>[w.date,w.kg])).values()];
  const diff = Number((byDate.at(-1)-byDate[0]).toFixed(2));
  line('体重',byDate.length<2 ? '至少需要两天的训练端称重记录' : '首末记录相差 ' + (diff>0?'+':'') + diff + ' kg');

  const protein = dailyTotals(data.meals || [],elapsed,'protein');
  const kcal = dailyTotals(data.meals || [],elapsed,'kcal');
  const min=data.settings?.['diet.proteinMin'], max=data.settings?.['diet.proteinMax'];
  const hasTarget=numeric(min)&&numeric(max)&&min<=max;
  line('蛋白质',protein.length ? '记录日均 ' + mean(protein) + ' g；' +
    (hasTarget ? protein.filter(n=>n>=min&&n<=max).length + '/' + protein.length + ' 天在目标区间' : '缺少蛋白目标，无法判断达标天数') : MISSING);
  line('热量',kcal.length ? kcal.length + ' 个记录日平均 ' + mean(kcal) + ' kcal' : MISSING);
  const sleep = calcRecentSleepStats((data.sleepLogs || []).filter(r=>inside(r.date)),end,7);
  line('睡眠',sleep.count ? sleep.count+' 晚平均睡 '+sleep.avgDurationText+'，平均 '+sleep.avgBedtime+' 入睡' : MISSING);

  const due = elapsed.flatMap(d=>getTodaySupplements((data.supplements || []).filter(s=>{
    const created = dateOf(null,s.createdAt);
    return (!created || created<=d) && (!s.startDate || s.startDate<=d);
  }), data.supplementLogs || [], d,{isTrainingDay:trained.has(d)}));
  line('补剂', due.length ? '截至记录日，应服项目完成率 '+proportion(due.filter(x=>x.taken).length,due.length) : '缺少应服项目');

  let applied=0,advanced=0;
  for(const app of data.applications || []) {
    const history = Array.isArray(app.history) ? app.history : [];
    const appliedAt = history.find(e=>e.status==='已投');
    if(inside(dateOf(app.appliedDate || appliedAt?.date,appliedAt?.at))) applied++;
    if(history.some(e=>['笔试','一面','二面','HR面','Offer'].includes(e.status) && inside(dateOf(e.date,e.at)))) advanced++;
  }
  line('求职',applied || advanced ? '投递 '+applied+' 份，进入笔试、面试或 Offer 的岗位 '+advanced+' 个' : '本周没有投递或推进记录');
  const focus=(data.focusSessions || []).filter(s=>inside(dateOf(s.date,s.startedAt)) &&
    (s.status==='finished'||s.status==='pending_feedback'||typeof s.completed==='boolean' && s.status!=='running'));
  if (!focus.length) {
    line('专注', MISSING);
  } else if (!focus.every(s => numeric(s.actualMinutes))) {
    line('专注', '结束 ' + focus.length + ' 次，部分实际时长缺失');
  } else {
    const totalFocusMin = focus.reduce((n, s) => n + s.actualMinutes, 0);
    const catBreak = summarizeFocusCategories(focus).categoryItems.map(it => `${it.category} ${it.minutes} 分钟`).join('、');
    line('专注', `结束 ${focus.length} 次，共 ${totalFocusMin} 分钟${catBreak ? `（${catBreak}）` : ''}`);
  }
  const notes=(data.notes || []).filter(n=>inside(dateOf(n.date,n.createdAt))).length;
  line('随手记', notes ? '记下 '+notes+' 条' : '本周还没有随手记');
  const actualEndKey = end < today ? end : today;
  if (data.sidePosts) line('小红书',sideSummary(data.sidePosts,start,actualEndKey));
  const plan = summarizePlanAdherence({
    planPacks: data.planPacks,
    sleepLogs: data.sleepLogs,
    bodyMetrics: data.bodyMetrics,
    gymState: gym,
    startKey: start,
    endKey: end,
    actualEndKey,
    today,
  });
  let training = plan.trainingText;
  if (plan.plannedTrainingCount > 0) {
    // 分子只数练完的计划日；一天练两场或临时加练，不会把完成率推高。
    const completedDays = [...trained].filter(d => plannedTrainingCount(gym, d, d, today)).length;
    training += '；计划日完成率 ' + proportion(completedDays, plan.plannedTrainingCount);
  } else if (plan.plannedTrainingCount === 0) {
    training += '；本周无计划日，无法计算完成率';
  }
  const planLines = [
    `计划目标：${plan.targetsText}。`,
    `睡眠达成：${plan.sleepText}。`,
    `步数达成：${plan.stepsText}。`,
    `训练达成：${training}。`,
  ];
  const allLines = [...planLines, ...lines];
  const range=start+' 至 '+end;
  return {start,end,range,plan,lines:allLines,text:['每周回顾｜'+range,'计划与达成',...planLines,...lines].join('\n')};
}

/** 把 weeklyReview().lines 解析为按主题分组的课表行（纯展示辅助，不改聚合口径） */
export function parseWeeklyGroups(lines = []) {
  const items = lines.map((raw) => {
    const str = String(raw ?? '');
    const sep = str.indexOf('：');
    const label = sep >= 0 ? str.slice(0, sep).trim() : '';
    const value = (sep >= 0 ? str.slice(sep + 1) : str).replace(/。$/, '').trim();
    const muted = MISSING_PREFIX_RE.test(value);
    return { label, value, muted };
  });

  const byLabel = new Map(items.map((it) => [it.label, it]));
  const used = new Set();
  const groups = [];
  for (const def of GROUP_DEFS) {
    const rows = def.labels.filter((l) => byLabel.has(l)).map((l) => {
      used.add(l);
      return byLabel.get(l);
    });
    if (rows.length > 0) groups.push({ title: def.title, rows });
  }
  const rest = items.filter((it) => !used.has(it.label));
  if (rest.length > 0) groups.push({ title: '其他', rows: rest });

  const recordedCount = items.filter((it) => !it.muted).length;
  const detailText =
    recordedCount > 0
      ? `已有记录 ${recordedCount} / ${items.length} 项 · 缺餐缺天不按零推算`
      : '这一周还没有记录 · 缺数据不补零';
  return { groups, recordedCount, totalCount: items.length, detailText };
}

// 只在页面排版时组合数值和单位；复制文本仍使用原文。
export function weeklyValueNodes(value, el) {
  const quantities = /([-+]?\d+(?:\.\d+)?(?:\/\d+)? (?:次|天|步|晚|小时|分钟|分|份|个|条|篇|kcal|kg|g))/g;
  return value.split(quantities).map((part, i) =>
    i % 2 ? el('span', { className: 'gw-weekly-quantity' }, part) : part
  );
}

function ensureWeeklyStyles() {
  if (typeof document === 'undefined' || document.getElementById('gd-weekly-styles')) return;
  const style = document.createElement('style');
  style.id = 'gd-weekly-styles';
  style.textContent = `
    .gw-weekly-row {
      min-height: var(--row-min);
      padding: 12px 0;
      display: grid;
      grid-template-columns: 4.2em minmax(0, 1fr);
      column-gap: var(--space-md);
      align-items: baseline;
      align-content: center;
      border-bottom: 1px solid var(--border-subtle);
    }
    .gw-weekly-row:last-child {
      border-bottom: none;
    }
    .gw-weekly-label {
      font-size: var(--fs-footnote);
      font-weight: var(--fw-semibold);
      line-height: var(--lh-snug);
      color: var(--text-secondary);
      white-space: nowrap;
    }
    .gw-weekly-val {
      font-size: var(--fs-callout);
      font-weight: var(--fw-medium);
      line-height: var(--lh-normal);
      color: var(--text-main);
      font-variant-numeric: lining-nums tabular-nums;
      overflow-wrap: anywhere;
    }
    .gw-weekly-val.is-muted {
      font-weight: var(--fw-regular);
      color: var(--text-muted);
    }
    .gw-weekly-quantity { white-space: nowrap; }
  `;
  document.head.appendChild(style);
}

export async function renderWeekly(host, ctx) {
  ensureWeeklyStyles();
  const keys = ['planPacks', 'meals', 'bodyMetrics', 'sleepLogs', 'supplements', 'supplementLogs', 'applications', 'focusSessions', 'notes','sidePosts'];
  let isPrevious = ctx.query?.week === 'previous';
  const data = Object.fromEntries(await Promise.all(keys.map(async (k) => [k, await ctx.db.getAll(k)])));
  data.settings = Object.fromEntries(
    await Promise.all(['diet.proteinMin', 'diet.proteinMax'].map(async (key) => [key, await ctx.settings.get(key)]))
  );
  const gym = readGymState();
  const gymState = gym.status === 'ok' ? gym.state : null;

  const { el, card, segmented } = ctx.ui;
  const makeSection =
    ctx.ui.section ??
    (({ title, children }) =>
      el('div', { className: 'gd-section' }, title ? el('h2', { className: 'gd-section-title' }, title) : null, children));

  let activeReview = weeklyReview(data, gymState, Date.now(), isPrevious);
  let parsed = parseWeeklyGroups(activeReview.lines);

  const scopeEl = el('span', { className: 'gd-conclusion-scope' }, `${activeReview.range} · 上海时间`);
  const headlineEl = el('h2', { className: 'gd-conclusion-value' }, isPrevious ? '上一周回顾' : '本周回顾');
  const detailEl = el('p', { className: 'gd-conclusion-detail' }, parsed.detailText);
  const conclusionEl = el('section', { className: 'gd-conclusion' }, scopeEl, headlineEl, detailEl);

  const groupsHost = el('div', { className: 'stack-md' });
  const buildGroupNodes = (groups) =>
    groups.map((grp) =>
      makeSection({
        title: grp.title,
        children: [
          card({
            className: 'gd-list-card',
            children: [
              el(
                'div',
                { className: 'gd-list' },
                grp.rows.map((row) =>
                  el(
                    'div',
                    { className: 'gw-weekly-row' },
                    el('span', { className: 'gw-weekly-label' }, row.label),
                    el('span', { className: row.muted ? 'gw-weekly-val is-muted' : 'gw-weekly-val' }, weeklyValueNodes(row.value, el))
                  )
                )
              ),
            ],
          }),
        ],
      })
    );

  groupsHost.replaceChildren(...buildGroupNodes(parsed.groups));

  let switchSeq = 0;
  const switchWeek = async (nextVal) => {
    const nextPrev = nextVal === 'previous';
    if (nextPrev === isPrevious) return;
    isPrevious = nextPrev;
    const seq = ++switchSeq;
    const targetHash = '#' + WEEKLY_PATH + (nextPrev ? '?week=previous' : '');
    if (typeof history !== 'undefined' && typeof history.replaceState === 'function') {
      try {
        history.replaceState(null, '', targetHash);
      } catch {
        // 忽略受限环境下的 replaceState 异常
      }
    }

    activeReview = weeklyReview(data, gymState, Date.now(), nextPrev);
    parsed = parseWeeklyGroups(activeReview.lines);
    scopeEl.textContent = `${activeReview.range} · 上海时间`;
    detailEl.textContent = parsed.detailText;
    swapText(headlineEl, nextPrev ? '上一周回顾' : '本周回顾');

    groupsHost.getAnimations?.().forEach((a) => a.cancel());
    if (reduced() || typeof groupsHost.animate !== 'function') {
      groupsHost.replaceChildren(...buildGroupNodes(parsed.groups));
      groupsHost.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: ms(DUR.fast), easing: EASE.standard });
      return;
    }

    const outX = nextPrev ? 14 : -14;
    const out = groupsHost.animate(
      [{ opacity: 1, translate: '0 0' }, { opacity: 0, translate: `${outX}px 0` }],
      { duration: ms(130), easing: EASE.in, fill: 'forwards' }
    );
    await out.finished.catch(() => {});
    if (seq !== switchSeq) return;
    groupsHost.replaceChildren(...buildGroupNodes(parsed.groups));
    out.cancel();
    springAnimate(groupsHost, SPRING.snappy, (v) => ({
      translate: `${lerp(-outX, 0, v).toFixed(2)}px 0`,
      opacity: unit(v * 1.5),
    }));
  };

  const seg = segmented({
    value: isPrevious ? 'previous' : 'current',
    options: [
      { label: '本周', value: 'current' },
      { label: '上一周', value: 'previous' },
    ],
    onChange: switchWeek,
  });

  const makeBtn = ctx.ui.saveButton
    ? (opts) => ctx.ui.saveButton(opts)
    : (opts) => ctx.ui.button(opts);
  const copyBtn = makeBtn({
    text: '复制回顾文本',
    doneText: '已复制',
    variant: 'primary',
    block: true,
    onClick: async () => {
      if (copyBtn.disabled) return;
      try {
        if (ctx.ui.saveMorph) {
          await ctx.ui.saveMorph(
            copyBtn,
            async () => {
              const res = await copyPrompt(activeReview.text, { ui: ctx.ui });
              if (!res.ok) throw new Error('manual');
            },
            { minLoading: 0, holdDone: 900 }
          );
          ctx.toast('已复制');
          ctx.ui.resetMorph?.(copyBtn);
        } else {
          const res = await copyPrompt(activeReview.text, { ui: ctx.ui });
          if (res.ok) ctx.toast('已复制');
        }
      } catch {
        // 剪贴板受限时 copyPrompt 已打开手动复制弹层，按钮自动复位
      }
    },
  });

  host.append(conclusionEl, seg, groupsHost, copyBtn);
}
