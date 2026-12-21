/**
 * 今日页便当格（方向 D：d-hybrid.html 版式 + MOTION.md 第 3、4、10.2 节动效）
 * - 训练是最大的玻璃格（主按钮在格内）；蛋白是数值格；补剂格里就地打勾；选做 / 今天不用压成一条；其余是普通格
 * - 每次渲染先按「用户上次在今日页看到的样子」（localStorage gd.today.lastSeen）画，立刻写回现在的快照，
 *   再动到现在：变了的格子依次错开 260ms，各格落定后再动抬头「还差 N 件」
 * - 庆祝 S / M / L 由 motion.decideCelebrations + 当天闸门判定（同一件事一天一次，一批最多 3 个出声）
 * - 读屏：格子里会动的数字和字都在 aria-hidden 的可见层，另有一句 sr-only 的终值；抬头另有 aria-live 节点只写终值
 * 只读 glance 的显示字段，不改各模块的数据和逻辑；纯函数在前，单测见 tests/bento.test.mjs。
 */
import {
  wait,
  countTo,
  ringTo,
  rollText,
  swapText,
  flip,
  pop,
  celebrate,
  decideCelebrations,
  createCelebrationGate,
  remainingOf,
  itemCounts,
} from '../../ui/motion.js';
import { addDaysKey, mondayOf, planRoutines } from '../../core/gym.js';
import { openTrainingSheet } from './training-sheet.js';

export const LAST_SEEN_KEY = 'gd.today.lastSeen';
/** 几格同时变时依次错开（MOTION.md 4.2「像一张张翻过去」） */
const STAGGER = 260;
const STATE_WORD = Object.freeze({ todo: '未完成', done: '已完成', alert: '需要处理', rest: '今天不用', idle: '' });
/** 训练格大标题的视觉宽度（全角字算 1，半角字算 0.55；「已练完」后缀不算），用来决定字号 */
export function heroTextWidth(value) {
  const name = String(value ?? '').replace(/\s*已练完$/, '');
  let width = 0;
  for (const ch of name) width += /[\x00-\xff]/.test(ch) ? 0.55 : 1;
  return Math.round(width * 100) / 100;
}

const CHEVRON_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';

// ========== 纯函数 ==========

/** 抬头那句话：remaining 还差几件，tracked 今天要做的一共几件（含已完成） */
export function heroCountText(remaining, tracked) {
  if (remaining > 0) return { text: `还差 ${remaining} 件`, clear: false };
  if (tracked > 0) return { text: '今天的事都做完了', clear: true };
  return { text: '今天没有待办', clear: false };
}

/** 一格要显示的字段（可序列化，存进 lastSeen）：state / value / detail / progress，可选 counts、stateText、action、milestone */
export function displayOf(glance = {}, { milestone } = {}) {
  const d = {
    state: glance.state || 'todo',
    value: glance.value ?? '',
    detail: glance.detail ?? '',
    progress: Number.isFinite(glance.progress) ? glance.progress : 0,
  };
  if (typeof glance.counts === 'boolean') d.counts = glance.counts;
  if (glance.stateText) d.stateText = glance.stateText;
  if (glance.action?.text) d.action = { text: glance.action.text, variant: glance.action.variant || 'tinted' };
  if (milestone) d.milestone = milestone;
  return d;
}

/** 面板 row.update(patch) 合到显示字段上（口径同 ui.statusRow().update：只给 state 时进度归零、状态词复位） */
export function mergeDisplay(cur, patch = {}) {
  const d = { ...cur };
  if ('value' in patch) d.value = patch.value ?? '';
  if ('detail' in patch) d.detail = patch.detail ?? '';
  if ('state' in patch || 'progress' in patch) {
    d.state = patch.state ?? d.state;
    d.progress = Number.isFinite(patch.progress) ? patch.progress : 0;
    if ('state' in patch && !('stateText' in patch)) delete d.stateText;
  }
  if ('stateText' in patch) {
    if (patch.stateText) d.stateText = patch.stateText;
    else delete d.stateText;
  }
  if ('counts' in patch) {
    if (typeof patch.counts === 'boolean') d.counts = patch.counts;
    else delete d.counts;
  }
  if ('action' in patch) {
    if (patch.action?.text) d.action = { text: patch.action.text, variant: patch.action.variant || 'tinted' };
    else delete d.action;
  }
  return d;
}

/** 快照：{ day, items: { [id]: 显示字段 } }（decideCelebrations 只看 state / counts / milestone） */
export function snapshotOf(day, entries) {
  return { day, items: Object.fromEntries(entries) };
}

/** 读上次看到的快照：不是今天的、坏的都当没有 */
export function readLastSeen(storage, day) {
  try {
    const saved = JSON.parse(storage?.getItem(LAST_SEEN_KEY) ?? 'null');
    if (saved && saved.day === day && saved.items && typeof saved.items === 'object') return saved;
  } catch {
    // 坏数据：当作第一次看
  }
  return null;
}

export function writeLastSeen(storage, snapshot) {
  try {
    storage?.setItem(LAST_SEEN_KEY, JSON.stringify(snapshot));
  } catch {
    // 无痕模式等存不进去：下次回来不补放动画，不影响使用
  }
}

/** 这一格有没有可见的变化 */
export function displayChanged(a, b) {
  if (!a || !b) return false;
  return (
    a.state !== b.state ||
    String(a.value) !== String(b.value) ||
    JSON.stringify(a.detail) !== JSON.stringify(b.detail) ||
    Math.abs((a.progress || 0) - (b.progress || 0)) > 0.0005 ||
    a.action?.text !== b.action?.text
  );
}

/** 「28 / 110 g」→ { num: 28, text: '28', of: '/ 110 g' }；「60 g」→ of 'g'；不是数值返回 null */
export function splitMetric(value) {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(\/\s*\d+(?:\.\d+)?\s*\S*|[^\d\s/][^\d/]*?)\s*$/.exec(String(value ?? ''));
  return m ? { num: Number(m[1]), text: m[1], of: m[2].trim() } : null;
}

/** 「还差 82 g」→ { before: '还差 ', num: 82, text: '82', after: ' g' }；别的说明返回 null */
export function splitRemaining(detail) {
  if (typeof detail !== 'string') return null;
  const m = /^(还差\s*)(\d+(?:\.\d+)?)(\s*\S*)$/.exec(detail.trim());
  return m ? { before: m[1], num: Number(m[2]), text: m[2], after: m[3] } : null;
}

/** 说明拆成行：数组每项一行，每行再按「 · 」断开（窄格里一段一行，不把「体重」和「78.4 kg」拆开） */
export function detailLines(detail, { split = true } = {}) {
  const lines = (Array.isArray(detail) ? detail : [detail]).filter((line) => line !== null && line !== undefined && line !== '');
  return split ? lines.flatMap((line) => String(line).split(' · ')) : lines.map(String);
}

/** 本周（周一到周日）按 openGym 计划要练几天；读不到计划时 0 */
export function weekPlanCount(S, today) {
  if (!S || !today) return 0;
  const monday = mondayOf(today);
  let n = 0;
  for (let i = 0; i < 7; i += 1) {
    if (planRoutines(S, addDaysKey(monday, i), today).some((r) => r.ex.length > 0)) n += 1;
  }
  return n;
}

/**
 * 训练格的周期目标（中庆祝 M）：今天练完、并且正是今天这几次让本周次数够了计划数，才给 milestone
 * （同一周以后再练只是小庆祝，「同一周只放一次」不依赖只存当天的闸门）。
 */
export function trainingMilestone(S, today, weekCount) {
  const planned = weekPlanCount(S, today);
  if (!planned || !(weekCount >= planned)) return null;
  const todayCount = (S?.workouts || []).filter((w) => w.date === today).length;
  if (todayCount === 0 || weekCount - todayCount >= planned) return null;
  return `week-${mondayOf(today)}`;
}

/** 本周练满（今天练完且本周次数 ≥ 计划数）时，把训练格说明里的「本周已练 N 次」写成「本周练满 N 次」 */
export function weekFullDetail(detail, full) {
  if (!full) return detail;
  const swap = (line) => (typeof line === 'string' ? line.replace(/本周已练 (\d+) 次/, '本周练满 $1 次') : line);
  return Array.isArray(detail) ? detail.map(swap) : swap(detail);
}

// ========== DOM ==========

const HAS_DOM = typeof document !== 'undefined';
const nextFrame = () =>
  new Promise((resolve) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => resolve()) : setTimeout(resolve, 16)));

/** 等节点真正挂进页面（路由先在离屏容器里渲染，再整体换进 main）再多等一帧 */
async function afterMount(node, tries = 90) {
  for (let i = 0; i < tries && !node.isConnected; i += 1) await nextFrame();
  if (!node.isConnected) return false;
  await nextFrame();
  return true;
}

function safeStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** 数字按目标值的小数位滚（28 → 60.5 时中途也是一位小数），走完正好是目标原文 */
const formatLike = (text) => {
  const digits = (String(text).split('.')[1] || '').length;
  return (v) => (digits ? v.toFixed(digits) : String(Math.round(v)));
};

/**
 * 抬头：日期与问候一行，下面一句「还差几件」。
 * 可见那句 aria-hidden，sr-only 写终值；变化时另在 aria-live 节点写一次终值（MOTION.md 第 8 节）。
 * 「今天的事都做完了」之后，后面停着一团暖光（.today-hero[data-clear]），亮起的过程由 celebrate('L') 放。
 */
export function createHero(ctx, nickname) {
  const { el } = ctx.ui;
  const today = ctx.date.todayKey();
  const greet = ctx.date.greetingByHour();
  const bloomEl = el('span', { className: 'today-hero-bloom', 'aria-hidden': 'true' });
  const srEl = el('span', { className: 'sr-only' });
  const line = el('span', { className: 'today-hero-line', 'aria-hidden': 'true' });
  const live = el('p', { className: 'sr-only', 'aria-live': 'polite' });
  const node = el(
    'div',
    { className: 'today-hero' },
    bloomEl,
    el(
      'div',
      { className: 'today-hero-meta' },
      el('span', { className: 'today-hero-date' }, ctx.date.formatDateCN(today, { withWeekday: true })),
      el('span', null, nickname ? `${greet}，${nickname}` : greet)
    ),
    el('p', { className: 'today-hero-count' }, srEl, line),
    live
  );

  const build = (target, remaining, tracked) => {
    if (remaining > 0) {
      const num = el('span', { className: 'today-hero-num' }, String(remaining));
      num.dataset.text = String(remaining);
      target.replaceChildren('还差 ', num, ' 件');
    } else {
      target.textContent = heroCountText(remaining, tracked).text;
    }
  };
  const keyOf = (remaining, tracked) => (remaining > 0 ? 'count' : tracked > 0 ? 'clear' : 'none');

  let shown = { remaining: null, tracked: 0 };
  /** 直接画到某个数（不放动画） */
  function show(remaining, tracked) {
    shown = { remaining, tracked };
    build(line, remaining, tracked);
    line.dataset.swap = keyOf(remaining, tracked);
    srEl.textContent = heroCountText(remaining, tracked).text;
    node.toggleAttribute('data-clear', remaining === 0 && tracked > 0);
  }
  function announce(text) {
    srEl.textContent = text;
    live.textContent = text;
  }

  /** 从眼下画着的数动到 remaining：数字滚动；到 0 先滚到 0，再换整句并放大庆祝（big 是 L 事件） */
  async function animateTo(remaining, tracked, { big, marks = [] } = {}) {
    const n0 = shown.remaining;
    if (n0 === null) return show(remaining, tracked);
    const sameKey = keyOf(n0, shown.tracked) === keyOf(remaining, tracked);
    if (n0 === remaining && sameKey) {
      shown = { remaining, tracked };
      return;
    }
    shown = { remaining, tracked };
    announce(heroCountText(remaining, tracked).text);
    await wait(180);
    if (remaining === 0) {
      const num = line.querySelector('.today-hero-num');
      if (num) await rollText(num, '0', { dir: 'down' });
      const loud = big && !big.quiet;
      await wait(loud ? 260 : 120);
      node.toggleAttribute('data-clear', tracked > 0);
      const swapping = swapText(line, (target) => build(target, 0, tracked), { key: keyOf(0, tracked) });
      if (loud) {
        await wait(140); // 等旧句子退场、新句子就位，光点从「今天的事都做完了」中间升起
        await celebrate('L', { hero: line, bloomEl, marks });
      }
      await swapping;
      return;
    }
    if (n0 === 0 || !line.querySelector('.today-hero-num')) {
      node.removeAttribute('data-clear');
      await swapText(line, (target) => build(target, remaining, tracked), { key: keyOf(remaining, tracked) });
      return;
    }
    await rollText(line.querySelector('.today-hero-num'), String(remaining));
  }

  return {
    el: node,
    show,
    animateTo,
    /** 没有清单时的一句话（「从记一笔开始」） */
    set({ text, clear = false }) {
      shown = { remaining: null, tracked: 0 };
      line.textContent = text;
      delete line.dataset.swap;
      srEl.textContent = text;
      node.toggleAttribute('data-clear', clear);
    },
  };
}

/** 格子的种类：训练是主格，蛋白是数值格，补剂是打勾格；其余按状态分普通格和一条（选做 / 今天不用） */
const KIND_BY_ID = Object.freeze({ 'body-training': 'hero', 'diet-today-protein': 'metric', 'body-supplements': 'checks' });
export function tileKind(id, state) {
  if (KIND_BY_ID[id]) return KIND_BY_ID[id];
  return state === 'idle' || state === 'rest' ? 'strip' : 'plain';
}

/**
 * 一格：结构按种类不同，显示字段统一。返回 { id, kind, el, slot, mark, paint(d), run(a, b, event), setAction(d) }。
 * paint 直接画到某个显示状态（不放动画）；run 从 a 动到 b（MOTION.md 3.2–3.6），返回的 Promise 在「这一格落定」时 resolve。
 */
function createTile(ctx, item, kind, { resolveAction, cheer }) {
  const { el } = ctx.ui;
  const g = item.glance;
  const current = resolveAction(g.action);
  const link = !current && (g.href || g.path) && kind !== 'checks' && kind !== 'hero';
  const attrs = { className: `today-tile today-tile-${kind}`, dataset: { tileId: item.id } };
  let root;
  if (link && g.href) root = el('a', { ...attrs, href: g.href, 'data-press': '0.98' });
  else if (link) root = el('button', { ...attrs, type: 'button', 'data-press': '0.98', onClick: () => ctx.navigate(g.path) });
  else root = el('article', attrs);
  // 按钮里只能放短语内容：可点的格子一律用 span
  const block = link ? 'span' : 'p';
  const labelTag = link ? 'span' : 'h2';

  const mark = ctx.ui.statusMark({ state: g.state, progress: g.progress });
  const arc = mark.el.querySelector('[data-arc]');
  const labelEl = el(labelTag, { className: 'today-tile-label' }, g.label || item.title || '');
  const srEl = el('span', { className: 'sr-only' });
  let chevEl = null;
  if (link) {
    chevEl = el('span', { className: 'today-tile-chev', 'aria-hidden': 'true' });
    chevEl.innerHTML = CHEVRON_SVG;
  }
  let countEl = null;
  if (kind === 'checks') countEl = el('span', { className: 'today-tile-count', 'aria-hidden': 'true' });
  const head = el('span', { className: 'today-tile-head' }, mark.el, labelEl, countEl, chevEl, srEl);

  let valueEl = null;
  let detailEl = null;
  let numEl = null;
  let ofEl = null;
  let actionEl = null;
  let actionVariant = '';
  const slot = el('div', { className: 'today-tile-slot' });

  if (kind === 'strip') {
    // 一条：状态圈 | 栏目 + 结论一行、说明一行 | 行尾胶囊（或箭头）
    valueEl = el(block, { className: 'today-strip-value', 'aria-hidden': 'true' });
    detailEl = el(block, { className: 'today-tile-detail', 'aria-hidden': 'true' });
    const line = el('span', { className: 'today-strip-line' }, labelEl, valueEl);
    root.append(...[mark.el, el('span', { className: 'today-strip-text' }, line, detailEl, srEl), chevEl].filter(Boolean));
  } else if (kind === 'metric') {
    numEl = el('span', { className: 'today-metric-num' });
    ofEl = el('span', { className: 'today-metric-of' });
    valueEl = el(block, { className: 'today-metric', 'aria-hidden': 'true' });
    detailEl = el(block, { className: 'today-tile-detail', 'aria-hidden': 'true' });
    root.append(head, valueEl, detailEl, el('span', { className: 'today-tile-gap' }));
  } else if (kind === 'hero') {
    // 整张卡点开「安排训练」：按钮的透明延展层铺满卡面，训练主按钮叠在它上面单独可点（不在按钮里嵌套链接）
    root.dataset.press = '0.98';
    const arrange = el(
      'button',
      { type: 'button', className: 'today-arrange', 'aria-label': '安排训练', 'aria-haspopup': 'dialog', onClick: () => openTrainingSheet(ctx) },
      '安排'
    );
    arrange.insertAdjacentHTML('beforeend', CHEVRON_SVG);
    head.appendChild(arrange);
    valueEl = el(block, { className: 'today-hero-value', 'aria-hidden': 'true' });
    detailEl = el(block, { className: 'today-hero-detail', 'aria-hidden': 'true' });
    root.append(head, valueEl, detailEl);
  } else if (kind === 'checks') {
    root.append(head);
  } else {
    valueEl = el(block, { className: 'today-tile-value', 'aria-hidden': 'true' });
    detailEl = el(block, { className: 'today-tile-detail', 'aria-hidden': 'true' });
    root.append(head, valueEl, detailEl);
  }

  /** 行尾动作：文字和样式按显示字段（翻面时一起换），点下去做的是现在 glance 给的动作 */
  function setAction(d) {
    const want = d.action?.text ? d.action : null;
    if (!want || !current) {
      actionEl?.remove();
      actionEl = null;
      return;
    }
    const variant = want.variant || 'tinted';
    if (!actionEl) {
      actionEl = ctx.ui.button({
        text: want.text,
        variant,
        href: current.href,
        onClick: current.onClick,
        ariaLabel: current.ariaLabel,
        size: kind === 'strip' ? 'compact' : '',
        className: kind === 'strip' ? 'today-strip-btn' : 'today-tile-btn',
      });
      actionVariant = variant;
      root.appendChild(actionEl);
      return;
    }
    actionEl.textContent = want.text;
    if (variant !== actionVariant) {
      actionEl.classList.remove(`gd-btn-${actionVariant}`);
      actionEl.classList.add(`gd-btn-${variant}`);
      actionVariant = variant;
    }
  }

  const srText = (d) => {
    const word = d.stateText || STATE_WORD[d.state] || '';
    const detail = kind === 'checks' ? (d.detail ? String(d.detail) : '') : detailLines(d.detail, { split: false }).join('，');
    return [word, d.value, detail].filter(Boolean).join('，');
  };

  function paintValue(d) {
    if (!valueEl) return;
    if (kind === 'metric') {
      const m = splitMetric(d.value);
      valueEl.classList.toggle('is-text', !m);
      if (m) {
        numEl.textContent = m.text;
        numEl.dataset.value = String(m.num);
        ofEl.textContent = m.of;
        valueEl.replaceChildren(numEl, ofEl);
      } else {
        valueEl.textContent = d.value;
      }
      return;
    }
    if (kind === 'hero') {
      // 长训练日名缩小字号（半角字符按半个字宽算），短名保持原来的大字
      const width = heroTextWidth(d.value);
      valueEl.classList.toggle('is-long', width > 4 && width <= 7);
      valueEl.classList.toggle('is-longer', width > 7);
      // 窄格里断在「Leg Day / 已练完」之间，不把计划名拆开
      const m = /^(.*\S)\s+(已练完)$/.exec(String(d.value));
      if (m) {
        // 名字照常折行（长名在格子里最多三行），只让「已练完」不拆开
        valueEl.replaceChildren(m[1], ' ', el('span', { className: 'nowrap' }, m[2]));
      } else {
        valueEl.textContent = d.value;
      }
      return;
    }
    valueEl.textContent = d.value;
  }

  function paintDetail(target, d) {
    if (kind === 'metric') {
      const r = splitRemaining(d.detail);
      if (r) {
        const remEl = el('span', { className: 'today-metric-rem' }, r.text);
        remEl.dataset.value = String(r.num);
        target.replaceChildren(r.before, remEl, r.after);
        return;
      }
    }
    const lines = detailLines(d.detail, { split: kind !== 'strip' });
    target.replaceChildren(...lines.flatMap((line, i) => (i ? [el('br'), line] : [line])));
  }
  const detailKey = (d) => JSON.stringify(d.detail ?? '');

  /** 直接画到 d（不放动画）；markAnimate 为真时状态圈按 statusMark 的规则自己动（变完成时 markPop、进度弧补间） */
  function paint(d, { markAnimate = false } = {}) {
    root.dataset.state = d.state;
    mark.set({ state: d.state, progress: d.progress, animate: markAnimate });
    paintValue(d);
    valueEl?.classList.toggle('is-alert', d.state === 'alert');
    if (detailEl) {
      paintDetail(detailEl, d);
      detailEl.dataset.swap = detailKey(d);
    }
    if (countEl) {
      countEl.textContent = String(d.value);
      countEl.dataset.text = String(d.value);
    }
    setAction(d);
  }

  const swapDetail = (d) => (detailEl ? swapText(detailEl, (target) => paintDetail(target, d), { key: detailKey(d) }) : null);

  /** 通用：变完成 = 状态圈弹 + 换字 + 小庆祝；其余只换字、走进度弧 */
  async function runGeneric(a, b, ev) {
    root.dataset.state = b.state;
    const becameDone = b.state === 'done' && a.state !== 'done';
    mark.set({ state: b.state, progress: b.progress });
    valueEl?.classList.toggle('is-alert', b.state === 'alert');
    setAction(b);
    if (becameDone) {
      if (valueEl) swapText(valueEl, () => paintValue(b));
      swapDetail(b);
      wait(120).then(() => cheer(ev, api));
      await wait(260);
      return;
    }
    await Promise.all([valueEl && String(a.value) !== String(b.value) ? swapText(valueEl, () => paintValue(b)) : null, swapDetail(b)]);
  }

  const RUN = {
    /** 训练：翻面（前半程转到侧面时换内容，后半程弹回），练完 +220ms 小 / 中庆祝 */
    async hero(a, b, ev) {
      if (a.state === b.state) {
        await runGeneric(a, b, ev);
        return;
      }
      const done = b.state === 'done';
      let swapped;
      const atEdge = new Promise((resolve) => (swapped = resolve));
      flip(root, () => {
        paint(b, { markAnimate: true });
        swapped();
      });
      await atEdge;
      if (done) wait(220).then(() => cheer(ev, api));
      await wait(320);
    },
    /** 蛋白：数字、进度弧、「还差」同一条曲线一起走；达标时环合上 → 绿勾弹 → 换字 → +60ms 小庆祝 */
    async metric(a, b, ev) {
      const ma = splitMetric(a.value);
      const mb = splitMetric(b.value);
      if (!ma || !mb || a.state === 'idle' || b.state === 'idle') {
        await runGeneric(a, b, ev);
        return;
      }
      const remEl = detailEl.querySelector('.today-metric-rem');
      const rb = splitRemaining(b.detail);
      const wasDone = a.state === 'done';
      const done = b.state === 'done';
      const counting = countTo(numEl, mb.num, { format: formatLike(mb.text) });
      if (wasDone) {
        await counting;
        numEl.textContent = mb.text;
        if (!done || a.value !== b.value) paint(b);
        return;
      }
      if (!done) {
        await Promise.all([
          counting,
          arc ? ringTo(arc, b.progress) : null,
          remEl && rb ? countTo(remEl, rb.num, { format: formatLike(rb.text) }) : swapDetail(b),
          ofEl.textContent !== mb.of ? swapText(ofEl, mb.of) : null,
        ]);
        paint(b);
        return;
      }
      await Promise.all([counting, arc ? ringTo(arc, 1) : null, remEl ? countTo(remEl, 0) : null]);
      numEl.textContent = mb.text;
      root.dataset.state = b.state;
      mark.set({ state: 'done', progress: 1 });
      swapText(ofEl, mb.of);
      swapDetail(b);
      setAction(b);
      wait(60).then(() => cheer(ev, api));
      await wait(220);
    },
    /** 补剂：+110ms 计数只滚变了的位、进度弧走 520ms；勾满时环合上 → 绿勾弹 → 小庆祝；从满退回时先退回满圈的蓝弧轻弹 */
    async checks(a, b, ev) {
      const n0 = parseFloat(a.value);
      const n1 = parseFloat(b.value);
      await wait(110);
      rollText(countEl, String(b.value), { dir: n1 >= n0 ? 'up' : 'down' });
      root.dataset.state = b.state;
      if (b.state === 'done' && a.state !== 'done') {
        if (arc) await ringTo(arc, 1, { duration: 520 });
        mark.set({ state: 'done', progress: 1 });
        wait(60).then(() => cheer(ev, api));
        await wait(220);
        return;
      }
      if (a.state === 'done' && b.state !== 'done') {
        mark.set({ state: b.state, progress: 1, animate: false });
        pop(mark.el, { from: 0.8 });
      }
      if (arc && b.state === 'todo') await ringTo(arc, b.progress, { duration: 520 });
      else mark.set({ state: b.state, progress: b.progress });
    },
    plain: runGeneric,
    strip: runGeneric,
  };

  const api = {
    id: item.id,
    kind,
    el: root,
    slot,
    mark,
    paint(d, opts) {
      paint(d, opts);
      srEl.textContent = srText(d);
    },
    /** 读屏的终值动画开始前就写好，可见层再慢慢动过去 */
    async run(a, b, ev) {
      srEl.textContent = srText(b);
      await RUN[kind](a, b, ev);
    },
  };
  return api;
}

/**
 * 便当格本体。items：主清单里带 glance 的条目（已排好序）；extras[id] 给单格补充字段（训练的 milestone 等）。
 * 返回 { el, hero 动画入口 play(), ready }：ready 等各格的 panel（补剂胶囊等）画完；play() 等挂进页面后从上次看到的动到现在。
 */
export function createBento(ctx, items, { hero, day, resolveAction, extras = {} }) {
  const { el } = ctx.ui;
  const storage = safeStorage();
  const gate = createCelebrationGate(storage);
  const grid = el('div', { className: 'today-bento' });

  const cheer = (ev, tile) => {
    if (!ev || ev.quiet) return;
    celebrate(ev.level, { tile: tile.el, mark: tile.mark.el });
  };

  const prevSnap = readLastSeen(storage, day);
  const entries = items.map((item) => {
    const cur = displayOf(item.glance, extras[item.id] || {});
    if (extras[item.id]?.detail !== undefined) cur.detail = extras[item.id].detail;
    const kind = tileKind(item.id, cur.state);
    const tile = createTile(ctx, item, kind, { resolveAction, cheer });
    const seen = prevSnap?.items?.[item.id];
    // 上次看到的样子画得出来才从它动；种类变了（如蛋白从数值变成「今天还没记」）就直接画现在
    const from = seen && tileKind(item.id, seen.state) === kind ? seen : null;
    tile.paint(from || cur);
    return { item, tile, cur, from };
  });

  // 版式：训练主格竖跨两行（旁边至少有两个普通格时），选做 / 今天不用压成一条放最后；普通格单出一个时最后一个铺满一行
  const heroEntry = entries.find((e) => e.tile.kind === 'hero');
  const strips = entries.filter((e) => e.tile.kind === 'strip');
  const blocks = entries.filter((e) => e.tile.kind !== 'hero' && e.tile.kind !== 'strip');
  if (heroEntry) {
    if (blocks.length >= 2) heroEntry.tile.el.classList.add('is-tall');
    else if (blocks.length === 0) heroEntry.tile.el.classList.add('is-wide');
  }
  if (blocks.length >= 3 && blocks.length % 2 === 1) blocks.at(-1).tile.el.classList.add('is-wide');
  for (const e of [heroEntry, ...blocks, ...strips].filter(Boolean)) grid.append(e.tile.el, e.tile.slot);

  const nowEntries = () => entries.map((e) => [e.item.id, e.cur]);
  const nowSnap = snapshotOf(day, nowEntries());
  // 立刻写回：动画放到一半刷新、切走再回来，都不会重放
  writeLastSeen(storage, nowSnap);
  const events = prevSnap ? decideCelebrations(prevSnap, nowSnap, gate) : [];
  for (const e of events) gate.record(day, e.gateId); // quiet 的也记：被盖过、被压下的都算今天庆祝过

  const tracked = (snap) => Object.values(snap.items).filter((d) => itemCounts(d) || d.state === 'done').length;
  hero.show(prevSnap ? remainingOf(prevSnap) : remainingOf(nowSnap), tracked(prevSnap || nowSnap));
  const marks = () => entries.map((e) => e.tile.mark.el);

  /** 格子依次动（错开 260ms），全部落定后再动抬头 */
  async function sync(list, prev, next, evs) {
    const byId = {};
    let big = null;
    for (const e of evs) {
      if (e.level === 'L') big = e;
      else byId[e.id] = e;
    }
    await Promise.all(list.map((e, i) => wait(i * STAGGER).then(() => e.tile.run(e.from, e.cur, byId[e.item.id]))));
    for (const e of list) e.from = null;
    await hero.animateTo(remainingOf(next), tracked(next), { big, marks: marks() });
  }

  // 面板（补剂胶囊、蛋白的撤销条）：row.update(patch) 走同一条路——改显示字段 → 写快照 → 判定 → 只动这一格 → 抬头
  const panels = entries
    .filter((e) => typeof e.item.glance.panel === 'function')
    .map(async (e) => {
      const host = e.tile.kind === 'checks' ? el('div', { className: 'today-checks' }) : e.tile.slot;
      if (host !== e.tile.slot) e.tile.el.appendChild(host);
      const handle = {
        get state() {
          return e.cur.state;
        },
        get counts() {
          return itemCounts(e.cur);
        },
        update(patch = {}) {
          const before = snapshotOf(day, nowEntries());
          const from = { ...e.cur };
          e.cur = mergeDisplay(e.cur, patch);
          const after = snapshotOf(day, nowEntries());
          writeLastSeen(storage, after);
          const evs = decideCelebrations(before, after, gate);
          for (const ev of evs) gate.record(day, ev.gateId);
          e.from = from;
          sync(displayChanged(from, e.cur) ? [e] : [], before, after, evs);
        },
      };
      try {
        await e.item.glance.panel(host, handle);
      } catch (err) {
        host.replaceChildren(ctx.ui.notice({ tone: 'danger', text: `这一项暂时无法显示：${err?.message || '未知错误'}` }));
      }
    });

  return {
    el: grid,
    ready: Promise.all(panels),
    /** 挂进页面后：从上次看到的样子动到现在（第一次来、跨了一天都直接是现在的样子） */
    async play() {
      if (!HAS_DOM || !(await afterMount(grid))) return;
      const changed = entries.filter((e) => e.from && displayChanged(e.from, e.cur));
      for (const e of entries) if (!changed.includes(e)) e.from = null;
      if (!changed.length && (!prevSnap || remainingOf(prevSnap) === remainingOf(nowSnap))) {
        hero.show(remainingOf(nowSnap), tracked(nowSnap));
        return;
      }
      await sync(changed, prevSnap, nowSnap, events);
    },
  };
}
