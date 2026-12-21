import { say } from './say.js';
import { reduced, ringTo } from '../../ui/motion.js';
import { eaten } from './eaten.js';
import { actionPage } from '../../core/quick-actions.js';
import { addDays, formatDateCN, formatRelativeDays } from '../../core/date.js';
import { groupDay, summarizeDay, dietTrend, trendSummaryText, macroSummary, capacityTargets, todayProteinGlance } from './logic.js';
import { controls, currentMeal, fmt, fmtKcal, prefs, settings } from './controls.js';
import { editTemplate } from './library.js';
import { quick, photo, photoActions, editMeal, undoBar } from './entry.js';

const icon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 3v7a4 4 0 0 0 4 4v7M8 3v5M12 3v7a4 4 0 0 1-4 4M19 3v18M19 3c-2.8 0-4 2.5-4 6v2h4"/></svg>';

function renderDateBar(ctx, date, today) {
  const { el } = ctx.ui;
  const prevDate = addDays(date, -1);
  const nextDate = addDays(date, 1);
  const isToday = date === today;
  const canGoNext = date < today;
  const withYear = date.slice(0, 4) !== today.slice(0, 4);

  const prevBtn = el('button', {
    type: 'button',
    className: 'gd-btn gd-btn-ghost diet-date-btn is-prev',
    'data-press': '0.95',
    onClick: () => ctx.navigate('/diet/day/' + prevDate),
  }, '‹ 前一天');

  const center = el(
    'div',
    { className: 'diet-date-center' },
    el('span', null, formatDateCN(date, { withYear })),
    !isToday ? el('span', { className: 'diet-date-rel' }, formatRelativeDays(date, today)) : null
  );

  const nextSlot = canGoNext
    ? el('button', {
        type: 'button',
        className: 'gd-btn gd-btn-ghost diet-date-btn is-next',
        'data-press': '0.95',
        onClick: () => ctx.navigate(nextDate === today ? '/diet' : '/diet/day/' + nextDate),
      }, '后一天 ›')
    : el('span', { 'aria-hidden': 'true' });

  return el('div', { className: 'diet-date-bar' }, prevBtn, center, nextSlot);
}

function renderMoreSection(ctx) {
  const { card, list } = controls(ctx);
  const section = ctx.ui.section ?? (({ title, children }) => ctx.ui.el('div', { className: 'gd-section' }, title ? ctx.ui.el('h2', { className: 'gd-section-title' }, title) : null, children));
  return section({
    title: '更多',
    children: [
      card({
        className: 'gd-list-card',
        children: list(
          ctx.ui.listItem({
            title: '最近记录与食物搜索',
            subtitle: '复用旧记录，或按食物库换算份量',
            chevron: true,
            onClick: () => quick(ctx,ctx.params.date ?? ctx.date.todayKey()),
          }),
          ctx.ui.listItem({
            title: '饮食趋势',
            subtitle: '近 7 天与 30 天蛋白质摄入',
            chevron: true,
            onClick: () => ctx.navigate('/diet/trends'),
          })
        ),
      }),
    ],
  });
}

let lastCapacity = null;

async function day(el, ctx) {
  const today = ctx.date.todayKey();
  const date = ctx.params.date ?? today;
  if (!ctx.date.isValidDateKey(date)) {
    el.append(ctx.ui.emptyState({ title: '日期无效', description: '返回饮食首页查看今天记录。', actionText: '回到今日饮食', onAction: () => ctx.navigate('/diet') }));
    return;
  }
  const isToday = date === today;
  const [rows, p] = await Promise.all([ctx.db.getByIndex('meals', 'date', date), prefs(ctx)]);
  const total = summarizeDay(rows, date);
  const { list, card, note, el: h } = controls(ctx);
  const targets = capacityTargets(p.kcal, p.target);
  const macros = macroSummary(rows, date);
  const values = { ...total, carbs: macros.carbs.filled, fat: macros.fat.filled };
  const previous = lastCapacity?.date === date ? lastCapacity.values : null;
  const changed = previous && Object.keys(targets).some(key => previous[key] !== values[key]);
  const rings = [], fills = [];
  for (const [key, label] of [['kcal','热量'], ['protein','蛋白'], ['carbs','碳水'], ['fat','脂肪']]) {
    const value = values[key], target = targets[key], unit = key === 'kcal' ? '千卡' : 'g';
    const achieved = key === 'protein' && target !== null && value >= p.target.min && value <= target;
    const excess = key !== 'protein' && target !== null && value > target;
    const goal = target === null ? '未设目标' : key === 'protein' ? p.target.min+'–'+target+' g' : fmt(target)+' '+unit;
    const ratio = v => target === null ? 0 : target === 0 ? Number(v > 0) : Math.min(1, v / target);
    const host = h('div');
    const amount = key === 'kcal' ? fmtKcal(value) : fmt(value);
    ctx.charts.ring(host, ratio(value), 1, {size:68, strokeWidth:6, label:amount, sublabel:'',
      color: achieved ? 'var(--color-success-fill)' : excess ? 'var(--color-warning)' : 'var(--color-primary-fill)',
      ariaLabel: label+'已吃 '+amount+' '+unit+'，'+goal });
    const arc = host.querySelector?.('circle[stroke-dasharray]');
    if (arc && !reduced()) {
      const from = changed ? ratio(previous[key]) : 0;
      ringTo(arc, from, {duration:0});
      fills.push(() => ringTo(arc, ratio(value), {from}));
    }
    rings.push(h('div',{className:'diet-capacity'},h('strong',null,label),host,
      h('small',null,target === null ? unit+' · 未设目标' : '/ '+goal),
      ...(achieved || excess ? [h('small',null,achieved?'已达标':'已超出')] : [])));
  }
  // 内容会先在离屏容器中组装；等换页和保存面板收起后才开始填充。
  if (fills.length) {
    const start = () => {
      if (ctx.signal?.aborted) return;
      if (!rings[0].isConnected || document.documentElement.dataset.vt || document.querySelector('.gd-sheet-layer')) {
        requestAnimationFrame(start);
        return;
      }
      fills.forEach(fill=>fill());
    };
    requestAnimationFrame(start);
  }
  lastCapacity = {date, values};
  const missing = rows.filter(r => r.carbs == null || r.fat == null).length;
  const group = () => currentMeal(p.starts);
  const undo = undoBar(ctx, date);
  el.append(renderDateBar(ctx,date,today),card({children:[
    h('div',{className:'diet-capacities'},rings),
    ...(missing ? [note(missing+' 项缺碳水/脂肪数据，已按已知数值合计。')] : []),
    ...(targets.protein === null ? [controls(ctx).btn('设置饮食目标',()=>ctx.navigate('/settings?section=diet-targets'),'ghost')] : [])
  ]}),photoActions(ctx,date,group,()=>editMeal(ctx,date,group()),undefined,p.photoHint),...(undo ? [undo] : []));

  if (!total.count) {
    el.append(
      card({
        children: [
          ctx.ui.emptyState({
            title: isToday ? '今天还没有饮食记录' : '这天没有饮食记录',
            description: '可复用最近常吃的食物，或拍照估算。',
            compact: true,
          }),
        ],
      }),
      renderMoreSection(ctx)
    );
    return;
  }

  const grouped = groupDay(rows, date);
  const emptyTypes = [];
  for (const [type, items] of Object.entries(grouped)) {
    if (!items.length) {
      emptyTypes.push(type);
      continue;
    }
    const mealProt = items.reduce((s, r) => s + r.protein, 0);
    const mealKcal = items.reduce((s, r) => s + r.kcal, 0);
    const lines = items.map(r => {
      const edit = () => { if (!document.querySelector('.gd-overlay')) editMeal(ctx, date, type, r); };
      const subParts = [
        r.amount ? `${fmt(r.amount)} ${r.unit}` : '',
        `${fmtKcal(r.kcal)} 千卡`,
        r.calibrated ? '已校准' : r.source === 'AI 估算' ? 'AI 估算' : '',
      ].filter(Boolean);
      const line = ctx.ui.listItem({
        title: r.name,
        subtitle: subParts.join(' · '),
        right: `${fmt(r.protein)} g`,
        chevron: true,
        onClick: edit,
      });
      let timer, origin;
      const cancel = () => { clearTimeout(timer); origin = null; };
      line.addEventListener('pointerdown', e => {
        origin = [e.clientX, e.clientY];
        timer = setTimeout(() => { cancel(); edit(); }, 550);
      });
      line.addEventListener('pointermove', e => {
        if (origin && Math.hypot(e.clientX - origin[0], e.clientY - origin[1]) > 8) cancel();
      });
      for (const event of ['pointerup', 'pointercancel', 'pointerleave']) line.addEventListener(event, cancel);
      line.addEventListener('contextmenu', e => e.preventDefault());
      return line;
    });

    el.append(
      h(
        'div',
        { className: 'gd-section' },
        h(
          'div',
          { className: 'gd-section-bar' },
          h('h2', { className: 'gd-section-title' }, `${type} · ${fmt(mealProt)} g · ${fmtKcal(mealKcal)} 千卡`),
          h('button', {
            type: 'button',
            className: 'gd-card-link',
            'data-press': '0.94',
            onClick: () => editTemplate(ctx, items),
          }, '存为组合')
        ),
        card({
          className: 'gd-list-card',
          children: list(...lines),
        })
      )
    );
  }

  if (emptyTypes.length) {
    el.append(h('p', { className: 'text-sm text-muted text-center' }, '未记录：' + emptyTypes.join('、')));
  }

  el.append(renderMoreSection(ctx));
}

async function trends(el, ctx) {
  const today = ctx.date.todayKey();
  const [rows, p] = await Promise.all([
    ctx.db.query('meals', { index: 'date', lower: ctx.date.addDays(today, -29), upper: today }),
    prefs(ctx),
  ]);
  const { card, stack, list, el: h } = controls(ctx);
  const section = ctx.ui.section ?? (({ title, children }) => h('div', { className: 'gd-section' }, title ? h('h2', { className: 'gd-section-title' }, title) : null, children));
  const host = stack();
  el.append(host);

  const render = days => {
    const data = dietTrend(rows, today, days, p.target);
    const chart = stack();
    ctx.charts.barChart(
      chart,
      data.points.map(pt => ({ value: pt.protein, label: pt.date.slice(8).replace(/^0/, '') + '日', date: pt.date })),
      {
        targetBand: p.target,
        unit: 'g',
        targetLabel: '蛋白目标',
        onBarClick: b => ctx.navigate('/diet/day/' + b.date),
      }
    );
    const seg = ctx.ui.segmented({
      value: String(days),
      options: [7, 30].map(v => ({ value: String(v), label: '近 ' + v + ' 天' })),
      onChange: v => render(Number(v)),
    });

    const mainVal = !data.recordedDays
      ? '还没有饮食记录'
      : p.target
        ? `${data.achievedDays} / ${days} 天达标`
        : `已记录 ${data.recordedDays} 天`;
    const detailLine = [
      trendSummaryText(data, days, p.target),
      data.averageKcal == null ? '' : `日均 ${fmtKcal(data.averageKcal)} 千卡`,
    ].filter(Boolean).join(' · ');

    const conclusion = h(
      'div',
      { className: 'gd-conclusion' },
      h('span', { className: 'gd-conclusion-scope' }, `近 ${days} 天`),
      h('p', { className: 'gd-conclusion-value' }, mainVal),
      // 没有任何记录时结论已经说了「还没有饮食记录」，不再重复一遍
      data.recordedDays ? h('p', { className: 'gd-conclusion-detail' }, detailLine) : null
    );

    const dayRows = [...data.points].reverse().map(pt => {
      const tone = pt.state === '达标' ? 'success' : pt.state === '不足' ? 'warning' : 'default';
      return ctx.ui.listItem({
        title: formatDateCN(pt.date, { withYear: pt.date.slice(0, 4) !== today.slice(0, 4) }),
        subtitle: pt.count ? `${pt.count} 项 · ${fmtKcal(pt.kcal)} 千卡` : '未记录',
        right: pt.count ? `${fmt(pt.protein)} g` : null,
        badgeText: pt.count && p.target ? pt.state : null,
        badgeTone: tone,
        chevron: true,
        onClick: () => ctx.navigate('/diet/day/' + pt.date),
      });
    });

    host.replaceChildren(
      conclusion,
      seg,
      section({
        title: p.target ? `每日蛋白质（目标 ${p.target.min}–${p.target.max} g）` : '每日蛋白质（g）',
        children: [card({ children: chart })],
      }),
      section({
        title: '单日明细',
        children: [card({ className: 'gd-list-card', children: list(...dayRows) })],
      })
    );
  };
  render(7);
}

export default {
  id: 'diet',
  title: '饮食',
  icon,
  tab: true,
  stores: ['meals', 'foods', 'mealTemplates'],
  routes: [
    { path: '/diet', title: '今日饮食', render: day },
    { path:'/diet/new', title:'记一餐', backTo:'/diet', render:actionPage('记一餐', async ctx => {
      const date = ctx.date.todayKey(), home = {...ctx,path:'/diet'};
      return ctx.query.mode === 'photo' ? photo(home,date,currentMeal((await prefs(ctx)).starts)) : quick(home,date);
    }) },
    { path: '/diet/say', title:'说一句', backTo:'/diet', render:say },
    { path: '/diet/favorites', title:'常吃的', backTo:'/diet', render:eaten },
    ...['/diet/eaten','/diet/foods'].map(path=>({path,title:'常吃的',backTo:'/diet',
      render:(_el,ctx)=>ctx.navigate('/diet/favorites'+(ctx.query.date?'?date='+encodeURIComponent(ctx.query.date):''),{replace:true})})),
    { path: '/diet/trends', title: '饮食趋势', backTo: '/diet', render: trends },
    { path: '/diet/day/:date', title: '单日饮食', backTo: '/diet/trends', render: day },
  ],
  settingsSections: [
    { id: 'diet-targets', title: '饮食目标与显示', description: '按自己的目标填写，留空表示暂不设定。', render: settings },
  ],
  // 今日清单「蛋白」一行（v3）：位置固定在训练之后，不随有没有记录跳动；刚记完的撤销条放在行下方
  todayCards: async ctx => {
    const date = ctx.date.todayKey();
    const [rows, p] = await Promise.all([ctx.db.getByIndex('meals', 'date', date), prefs(ctx)]);
    const total = summarizeDay(rows, date);
    const undo = undoBar(ctx, date);
    return [{
      id: 'diet-today-protein',
      group: 'today',
      priority: 20,
      title: '今日蛋白质',
      glance: {
        label: '蛋白',
        ...todayProteinGlance(total, p.target),
        path: '/diet',
        action: { text: '常吃的', onClick: () => ctx.navigate('/diet/favorites'), variant: 'tinted', ariaLabel: '从常吃的里选' },
        panel: undo ? host => host.appendChild(undo) : null,
      },
    }];
  },
};
