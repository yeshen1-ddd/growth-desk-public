import { showBackupReceipt } from '../../ui/backup-receipt.js';
import { WEEKLY_PATH, sundayEvening } from '../../core/weekly-entry.js';
import { openOnboardingSheet } from '../../ui/onboarding.js';
import { todayPlanCard } from './plan-card.js';
import { GYM_URL, readGymState, shanghaiDateKey, summarizeGym } from '../../core/gym.js';
/**
 * 今日页模块（框架内置，方向 D「便当格」，动效见 MOTION.md；格子与编排在 bento.js）
 * 1. 抬头（不是卡片）：一行日期与问候，下面一句话回答「今天还差几件」，打勾后数字滚动更新
 * 2. 首次打开时展示可跳过的轻量引导卡片
 * 3. 还没有任何记录时：抬头写「从记一笔开始」，下面一张直达清单（每件事一行），不堆空卡片
 * 4. 有记录后：收集所有模块的 todayCards(ctx)
 *    - 带 glance 的条目画成便当格：训练是玻璃主格，其余按「现在」→「今天」、priority 升序，选做 / 今天不用压成一条；
 *      先画上次在今日页看到的样子，再动到现在（打勾、记一笔、从 openGym 练完回来都走这条路），庆祝一天一次
 *    - 没有 glance 的条目照旧画成卡片，放在清单之后（例如随手记的输入框）
 *    - 「提醒」组（later）单独一张带小标题的小清单，放在最后（例如备份提醒），不计入「还差几件」
 *    - 单个条目出错只影响它自己
 * 右上角齿轮进入设置页
 *
 * glance（模块 todayCards 条目的可选字段，写法见 DESIGN.md「设计方向 v3 · 今日清单的写法」）：
 *   label    栏目，两个字（训练 / 补剂 / 蛋白 / 求职 / 专注 / 决策 / 备份）
 *   value    一眼能读的结论；detail 字符串或两行以内的数组
 *   state    'todo' 未完成 | 'done' 完成 | 'alert' 到期 | 'rest' 今天不用 | 'idle' 选做；progress 0–1（仅 todo）
 *   counts   是否计入「还差几件」，默认 todo / alert 计入
 *   action   行尾胶囊 { text, path | href | onClick, variant }；path / href 整行点开去哪里（有 action 时一般不再给）
 *   panel    (host, row) => void 行下方的明细；row.update({ value, detail, state, progress }) 就地改这一行
 */
import { readReminderStatus, deliverBackup, largePhotoBackup } from '../../core/backup.js';
import { STORE_NAMES } from '../../core/schema.js';
import { dueApplications } from '../../core/career-due.js';
import { createBento, createHero, heroCountText, trainingMilestone, weekFullDetail, weekPlanCount } from './bento.js';

const TODAY_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3.6" y="4.8" width="16.8" height="15.6" rx="3"/><path d="M8 3v3.4M16 3v3.4M3.6 9.6h16.8"/><path d="M9 14.9l2.1 2.1 4-4.2"/></svg>`;

const SETTINGS_GEAR_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>`;

/** 今日页分组顺序：时间敏感 → 今天的日常 → 可稍后处理的提醒 */
const GROUP_ORDER = Object.freeze({ now: 0, today: 1, later: 2 });
const GROUP_IDS = new Set(Object.keys(GROUP_ORDER));

// 兼容尚未提供 group 的旧卡片；模块显式分组优先，不依赖卡片标题文案。
export function cardGroup(item, moduleId, hasDueFollowUp = false) {
  if (GROUP_IDS.has(item.group)) return item.group;
  if (moduleId === 'growth' && ['growth-active-focus', 'growth-due-decisions'].includes(item.id)) return 'now';
  if (moduleId === 'career' && hasDueFollowUp) return 'now';
  return 'today';
}

/** 这一行算不算「还差」的一件：模块显式给 counts 时以它为准，否则未完成与到期算 */
export function glanceCounts(glance, state = glance?.state) {
  if (typeof glance?.counts === 'boolean') return glance.counts;
  return state === 'todo' || state === 'alert';
}

// 抬头那句话（heroCountText）与便当格的编排在 bento.js；这里保留导出，旧引用不受影响
export { heroCountText };

/** 还没有任何记录时的直达清单（文案写动作；训练在 openGym 里记） */
const QUICK_STARTS = Object.freeze([
  { id: 'diet', label: '饮食', text: '记一餐', path: '/diet' },
  { id: 'body', label: '身体', text: '记补剂', path: '/body' },
  { id: 'gym', label: '训练', text: '开始训练', href: GYM_URL },
  { id: 'career', label: '求职', text: '加一条投递', path: '/career/new' },
  { id: 'growth', label: '成长', text: '写三问启动', path: '/growth' },
]);

/**
 * 是否已经有用户数据：任一业务表有记录，或填过任一模块设置（app.* 外观类设置不算）
 */
async function hasAnyRecord(ctx) {
  for (const name of STORE_NAMES) {
    if (name === 'settings') continue;
    if ((await ctx.db.count(name)) > 0) return true;
  }
  const all = await ctx.settings.getAll();
  return Object.keys(all).some((key) => !key.startsWith('app.'));
}

/** 首次使用引导卡片 */
function renderWelcomeCard(ctx) {
  const welcomeCard = ctx.ui.card({
    title: '首次使用引导',
    subtitle: '花 15 秒设置称呼与深浅色外观，也可以直接跳过。',
    children: [
      ctx.ui.el(
        'div',
        { className: 'gd-btn-row' },
        ctx.ui.button({
          text: '跳过引导',
          variant: 'secondary',
          onClick: async () => {
            await ctx.settings.set('app.onboardingDone', true);
            welcomeCard.remove();
            ctx.toast('已跳过，随时可在右上角「设置」中修改');
          },
        }),
        ctx.ui.button({
          text: '开始简单设置',
          variant: 'primary',
          onClick: () => {
            openOnboardingSheet(ctx, () => ctx.navigate('/today', { replace: true }));
          },
        })
      ),
    ],
  });
  return welcomeCard;
}

/** 直达清单：没有记录时的第一步，或模块都没给今日条目时的兜底 */
function renderQuickStart(ctx, gym, title) {
  const tabIds = new Set(ctx.modules.filter((m) => m.tab).map((m) => m.id));
  const rows = QUICK_STARTS.filter((qs) => qs.id === 'gym' || tabIds.has(qs.id)).map((qs) => {
    const detail =
      qs.id === 'gym'
        ? gym.available
          ? `训练和体重记在 openGym · 本周已练 ${gym.weekCount} 次`
          : '暂时无法读取 openGym 训练记录'
        : '';
    return ctx.ui.statusRow({
      label: qs.label,
      value: qs.text,
      detail,
      state: 'idle',
      href: qs.href,
      onOpen: qs.path ? () => ctx.navigate(qs.path) : undefined,
    }).el;
  });
  return ctx.ui.ledger(rows, { title });
}

/** 把行尾动作的 path 换成站内跳转 */
function resolveAction(ctx, action) {
  if (!action?.text) return null;
  const onClick = action.onClick || (action.path ? () => ctx.navigate(action.path) : undefined);
  return {
    text: action.text,
    doneText: action.doneText,
    href: action.href,
    onClick,
    variant: action.variant || 'tinted',
    ariaLabel: action.ariaLabel,
  };
}

/**
 * 把一条 glance 画成清单行，返回 { el, handle, ready }。
 * handle.update(patch) 交给模块的 panel 就地改这一行；state 变化时回调 onStateChange 重算抬头。
 */
function mountGlanceRow(ctx, item, onStateChange) {
  const g = item.glance;
  const row = ctx.ui.statusRow({
    id: `today-${item.id}`,
    label: g.label || item.title || '',
    value: g.value ?? '',
    detail: g.detail ?? '',
    state: g.state,
    progress: g.progress,
    stateText: g.stateText,
    action: resolveAction(ctx, g.action),
    href: g.href,
    onOpen: !g.href && g.path ? () => ctx.navigate(g.path) : undefined,
  });
  let state = g.state;
  let explicitCounts = typeof g.counts === 'boolean' ? g.counts : undefined;
  const handle = {
    get state() {
      return state;
    },
    get counts() {
      return glanceCounts({ counts: explicitCounts }, state);
    },
    update(patch = {}) {
      const next = { ...patch };
      if ('action' in next) next.action = resolveAction(ctx, next.action);
      delete next.counts;
      row.update(next);
      if ('counts' in patch) explicitCounts = typeof patch.counts === 'boolean' ? patch.counts : undefined;
      if ('state' in patch) state = patch.state;
      if ('state' in patch || 'counts' in patch) onStateChange();
    },
  };

  let ready = Promise.resolve();
  if (typeof g.panel === 'function') {
    const host = ctx.ui.el('div', { className: 'gd-status-panel' });
    row.el.appendChild(host);
    ready = (async () => {
      try {
        await g.panel(host, handle);
      } catch (err) {
        host.replaceChildren(ctx.ui.notice({ tone: 'danger', text: `这一项暂时无法显示：${err?.message || '未知错误'}` }));
      }
    })();
  }
  return { el: row.el, handle, ready };
}

/** 收集所有模块的今日条目，补齐分组与排序信息 */
async function collectCards(ctx) {
  const collected = [];
  for (const mod of ctx.modules) {
    if (typeof mod.todayCards !== 'function') continue;
    const base = {
      moduleId: mod.id,
      moduleTitle: mod.title,
      entryPath: mod.routes?.[0]?.path || '',
    };
    try {
      const items = await mod.todayCards(ctx);
      if (!Array.isArray(items)) continue;
      const hasDueFollowUp = mod.id === 'career' && items.some(item => item && !GROUP_IDS.has(item.group))
        && dueApplications(await ctx.db.getAll('applications'), ctx.date.todayKey()).length > 0;
      for (const item of items) {
        if (!item || (typeof item.render !== 'function' && !item.glance)) continue;
        collected.push({
          ...base,
          ...item,
          priority: typeof item.priority === 'number' ? item.priority : 50,
          group: cardGroup(item, mod.id, hasDueFollowUp),
        });
      }
    } catch (err) {
      collected.push({
        ...base,
        id: `${mod.id}-today-error`,
        title: `${mod.title}今日摘要加载异常`,
        priority: 99,
        group: 'later',
        glance: { label: mod.title.slice(0, 2), value: '暂时无法显示', detail: err?.message || '未知错误', state: 'alert', counts: false },
      });
    }
  }
  return collected.sort((a, b) => GROUP_ORDER[a.group] - GROUP_ORDER[b.group] || a.priority - b.priority);
}

/** 没有 glance 的旧写法条目：照旧画成一张卡片 */
async function renderCard(ctx, item) {
  const bodyHost = ctx.ui.el('div', { className: 'stack-xs' });
  try {
    await item.render(bodyHost, ctx);
  } catch (err) {
    bodyHost.replaceChildren(
      ctx.ui.notice({ tone: 'danger', text: `这张卡片暂时无法显示：${err?.message || '未知错误'}` })
    );
  }
  return ctx.ui.card({ title: item.title, subtitle: item.subtitle, children: [bodyHost] });
}

export default {
  id: 'today',
  title: '今日',
  icon: TODAY_ICON,
  tab: true,
  stores: [],

  // 框架自己的今日条目：周日晚回顾入口与到期备份提醒（均放在「提醒」组，不计入「还差 N 件」）
  todayCards: async (ctx) => {
    const backupStatus = await readReminderStatus(ctx.settings);
    const weekly = sundayEvening()
      ? [
          {
            id: 'sunday-review',
            title: '本周回顾',
            group: 'later',
            priority: 85,
            glance: {
              label: '回顾',
              value: '周日晚上，看看这一周',
              detail: '按自然周汇总训练、饮食与成长记录',
              state: 'idle',
              action: { text: '本周回顾', path: WEEKLY_PATH, variant: 'tinted' },
            },
          },
        ]
      : [];
    if (!backupStatus.needsBackup) return weekly;
    return [
      ...weekly,
      {
        id: 'today-backup-reminder',
        title: backupStatus.title,
        priority: 90,
        group: 'later',
        glance: {
          label: '备份',
          value: backupStatus.daysSince ? `${backupStatus.daysSince} 天没备份了` : '还没备份过',
          detail: largePhotoBackup((await Promise.all(['measurements','mealTemplates'].map(name=>ctx.db.getAll(name)))).flat()) ? '照片会让备份变大' : '数据只存在这台设备上，导出一份放进「文件」',
          state: 'alert',
          action: {
            text: '直接导出',
            doneText: '已导出',
            variant: 'tinted',
            onClick: async (event) => {
              const btn = event?.currentTarget;
              if (btn?.disabled) return;
              try {
                let result;
                const runDeliver = async () => {
                  result = await deliverBackup(ctx.db);
                  if (!result.ok) throw result;
                };
                if (ctx.ui.saveMorph && btn) {
                  await ctx.ui.saveMorph(btn, runDeliver);
                } else {
                  if (btn) btn.disabled = true;
                  await runDeliver();
                }
                showBackupReceipt(ctx.ui, result.method);
                if (typeof location !== 'undefined' && location.hash === '#/today') {
                  ctx.navigate('/today', { replace: true });
                }
              } catch (err) {
                ctx.toast(err?.method === 'cancelled' ? '已取消分享' : '导出失败，再试一次');
              } finally {
                if (btn && !ctx.ui.saveMorph) btn.disabled = false;
              }
            },
          },
        },
      },
    ];
  },

  routes: [
    {
      path: '/today',
      title: '今日',
      // 抬头就是本页的大标题：滚过抬头后顶栏才显示「今日」
      largeTitle: true,
      headerRight: (ctx) => {
        const btn = ctx.ui.el('button', {
          type: 'button',
          className: 'icon-btn',
          'data-press': '0.88',
          'aria-label': '打开设置',
          title: '设置',
          onClick: () => ctx.navigate('/settings'),
        });
        btn.innerHTML = SETTINGS_GEAR_ICON;
        return btn;
      },
      render: async (container, ctx) => {
        const [onboardingDone, nickname, hasLocalData] = await Promise.all([
          ctx.settings.get('app.onboardingDone', false),
          ctx.settings.get('app.nickname', ''),
          hasAnyRecord(ctx),
        ]);
        // openGym（同源 /gym/）的状态只读一次，传给各模块共用
        const gymRead = readGymState();
        const gym = summarizeGym(gymRead, shanghaiDateKey());

        const hero = createHero(ctx, nickname);
        container.appendChild(hero.el);
        if (!onboardingDone) container.appendChild(renderWelcomeCard(ctx));
        const planCard = await todayPlanCard(ctx);
        if (planCard) container.appendChild(planCard);

        // 还没有任何记录：一句话 + 直达清单；若有「提醒」条目也装入标准清单表面
        const hasData = hasLocalData || gym.hasData;
        if (!hasData) {
          hero.set({ text: '从记一笔开始' });
          container.appendChild(renderQuickStart(ctx, gym, '挑一件最顺手的事'));
          const ownItems = await ctx.modules.find((m) => m.id === 'today').todayCards(ctx);
          const emptyLaterRows = ownItems
            .filter((item) => item?.glance)
            .map((item) => mountGlanceRow(ctx, item, () => {}).el);
          if (emptyLaterRows.length) {
            container.appendChild(
              ctx.ui.el('div', { className: 'stack-md today-after-ledger' }, ctx.ui.ledger(emptyLaterRows, { title: '提醒' }))
            );
          }
          return;
        }

        const items = await collectCards({ ...ctx, gym });
        const main = items.filter((c) => c.group !== 'later');
        const later = items.filter((c) => c.group === 'later');

        // 1) 今天的便当格（方向 D）：训练主格 → 到期的、蛋白、补剂 → 选做压成一条；从上次看到的样子动到现在
        const glanced = main.filter((c) => c.glance);
        const extras = {};
        const training = glanced.find((c) => c.id === 'body-training');
        if (training && gym.doneToday) {
          const planned = weekPlanCount(gymRead.state, gym.today);
          extras[training.id] = {
            milestone: trainingMilestone(gymRead.state, gym.today, gym.weekCount),
            detail: weekFullDetail(training.glance.detail, planned > 0 && gym.weekCount >= planned),
          };
        }
        const bento = createBento(ctx, glanced, {
          hero,
          day: ctx.date.todayKey(),
          resolveAction: (action) => resolveAction(ctx, action),
          extras,
        });
        await bento.ready;
        if (glanced.length) {
          container.appendChild(bento.el);
          bento.play();
        } else {
          hero.set(heroCountText(0, 0));
        }

        // 2) 清单之后：没有 glance 的卡片（随手记等），再是「提醒」
        const after = ctx.ui.el('div', { className: 'stack-md today-after-ledger' });
        for (const item of main.filter((c) => !c.glance)) after.appendChild(await renderCard(ctx, item));
        const laterRows = [];
        for (const item of later) {
          if (item.glance) laterRows.push(mountGlanceRow(ctx, item, () => {}).el);
          else after.appendChild(await renderCard(ctx, item));
        }
        if (laterRows.length) after.appendChild(ctx.ui.ledger(laterRows, { title: '提醒' }));
        if (after.childNodes.length) container.appendChild(after);

        // 模块都没有给今日条目时，给一张直达清单兜底
        if (!items.some((c) => c.moduleId !== 'today')) {
          container.appendChild(renderQuickStart(ctx, gym, '去记一笔'));
        }
      },
    },
  ],
};
