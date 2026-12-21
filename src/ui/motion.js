/**
 * motion.js：成长台交互动效小库（零依赖、原生 ES Module、不需要构建）
 *
 * 出处：任务 58「方向 D + 交互动效原型」。规范见同目录 MOTION.md；prototype.html 里内联的就是这份文件
 * （tests/motion.test.mjs 会检查两边逐字一致）。建议落地位置：apps/growth-desk/src/ui/motion.js。
 *
 * 三条硬规则
 * 1. 只动 transform / opacity（包括独立属性 scale、translate、rotate）。颜色只在小面积上过渡（打勾圈、按钮底色）；
 *    不动 width / height / top / left / margin、filter、backdrop-filter、box-shadow。
 * 2. 减少动态效果时（系统设置，或 config.reduce = true）：不位移、不缩放、不弹、不放光点，状态直接到终态，
 *    最多留一次透明度淡入。每个函数自己判断，调用方不用写分支。
 * 3. 只庆祝「用户上次看到之后真的变了」的事：拿上次在今日页看到的快照和现在比（decideCelebrations）。
 *    页面加载、刷新、切标签本身不触发；在别处完成的事（从 openGym 练完回来、在求职页跟进完）
 *    回到今日页时补放一次；同一件事一天只庆祝一次（createCelebrationGate）。
 *
 * 目录：0 配置 · 1 令牌 · 2 弹簧与缓动 · 3 补间（数字、进度环）· 4 按压 · 5 打勾与状态圈 · 6 数字滚动
 *       · 7 翻面、抖动、换字、透镜 · 8 保存按钮 · 9 弹层 · 10 Toast · 11 换页 · 12 庆祝（光、光点、闸门、判定）
 */

// ========== 0. 配置 ==========

export const config = {
  /** 慢放倍数：1 是正常速度。演示面板的「慢放」和录屏用，正式应用保持 1 */
  timeScale: 1,
  /** true / false 强制开关「减少动态效果」；null 跟随系统设置 */
  reduce: null,
  /** 同一时间屏幕上最多几颗光点 */
  maxMotes: 24,
  /** 光点随机数种子（同样的操作每次散得一样，方便录屏和比对） */
  seed: 7,
  /**
   * 弹簧怎么交给浏览器：'frames' 把弹簧曲线烘成十几个关键帧、段间线性（默认）；'linear' 用一条 CSS linear() 缓动。
   * WebKit 把加速动画交给 Core Animation，缓动它认不出的（如 steps()）就退回主线程跑；linear() 很可能同样不加速
   * （没有在真机上测过）。烘成关键帧只用到 linear 段，两种引擎都能加速，所以默认用它。见 MOTION.md「性能」。
   */
  springMode: 'frames',
};

const HAS_DOM = typeof window !== 'undefined' && typeof document !== 'undefined';

/** 现在要不要减少动态效果 */
export function reduced() {
  if (typeof config.reduce === 'boolean') return config.reduce;
  try {
    return Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  } catch {
    return false;
  }
}

/** 毫秒 × 慢放倍数 */
export const ms = (value) => Math.max(0, Math.round(value * config.timeScale));

/** 等一会儿（也受慢放倍数影响），编排动画顺序用 */
export const wait = (value) => new Promise((resolve) => setTimeout(resolve, ms(value)));

const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** 等一个动画结束；动画被取消也算结束（返回 false），不抛错 */
const settle = (anim) => (anim ? anim.finished.then(() => true, () => false) : Promise.resolve(true));

// ========== 1. 令牌 ==========

/** 时长（毫秒）。CSS 里同名令牌见 MOTION.md「时长与缓动」 */
export const DUR = Object.freeze({
  press: 90, // 按下去
  fast: 160, // 颜色、透明度、小东西淡出
  base: 240, // 遮罩淡入、小状态切换
  slow: 420, // 较大的位移（不用弹簧时）
  count: 720, // 数字滚动、进度环增长
  toast: 2400, // Toast 停留
});

/** 非弹簧的缓动 */
export const EASE = Object.freeze({
  standard: 'cubic-bezier(0.2, 0, 0, 1)', // 颜色、透明度
  out: 'cubic-bezier(0.16, 1, 0.3, 1)', // 进入、增长：先快后慢
  in: 'cubic-bezier(0.4, 0, 1, 1)', // 离开：慢起快走
  inOut: 'cubic-bezier(0.65, 0, 0.35, 1)', // 描线（像落笔：起笔慢、中段快、收笔慢）
  exit: 'cubic-bezier(0.32, 0.72, 0, 1)', // 弹层收起
});

// ========== 2. 弹簧与缓动 ==========

/**
 * 弹簧位移：从 0 走到 1、初速为 0 时，t 秒的位置。
 * duration：感知时长（秒）；bounce：0 不回弹，越大回弹越明显（与 SwiftUI 的 Spring(duration:bounce:) 同义）。
 * 换算：角频率 ω = 2π / duration，阻尼比 ζ = 1 − bounce；等价于质量 1、刚度 ω²、阻尼 2ζω。
 */
export function springValue(t, { duration = 0.5, bounce = 0 } = {}) {
  const w0 = (2 * Math.PI) / duration;
  const zeta = 1 - Math.min(Math.max(bounce, 0), 0.95);
  if (zeta >= 1) return 1 - Math.exp(-w0 * t) * (1 + w0 * t);
  const wd = w0 * Math.sqrt(1 - zeta * zeta);
  return 1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + ((zeta * w0) / wd) * Math.sin(wd * t));
}

/**
 * 弹簧 → CSS linear() 缓动 + 实际时长。
 * 返回 { easing: 'linear(0, …, 1)', ms: 停稳所需毫秒, overshoot: 最大冲过终点的比例 }。
 * 用法：el.animate(frames, { duration: ms(s.ms), easing: s.easing })，或写进 CSS 的 animation-timing-function。
 */
export function springEasing(params = {}, { points = 50, epsilon = 0.001 } = {}) {
  let settleAt = 0;
  for (let t = 0; t <= 5; t += 0.001) {
    if (Math.abs(springValue(t, params) - 1) >= epsilon) settleAt = t;
  }
  settleAt += 0.001;
  const values = [];
  let peak = 0;
  for (let i = 0; i < points; i += 1) {
    const v = i === points - 1 ? 1 : springValue((settleAt * i) / (points - 1), params);
    peak = Math.max(peak, v);
    values.push(Number(v.toFixed(4)));
  }
  values[0] = 0;
  return { easing: `linear(${values.join(', ')})`, ms: Math.round(settleAt * 1000), overshoot: Number(Math.max(0, peak - 1).toFixed(4)) };
}

const LINEAR_OK =
  HAS_DOM && typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('animation-timing-function', 'linear(0, 1)');

function preset(params, fallback) {
  const s = springEasing(params);
  return Object.freeze({ ...params, ms: s.ms, overshoot: s.overshoot, easing: LINEAR_OK || !HAS_DOM ? s.easing : fallback, fallback });
}

/**
 * 弹簧预设。不认识 linear() 的浏览器（iOS 17.2 以前）退回 fallback 里的近似 cubic-bezier。
 * press 按压松手 · pop 圆点、对勾、状态圈弹出 · snappy 换页、标签透镜、数字滚动
 * sheet 弹层滑入 · flip 翻面后半程 · smooth 不回弹的柔和到位（换字）
 */
export const SPRING = Object.freeze({
  press: preset({ duration: 0.32, bounce: 0.4 }, 'cubic-bezier(0.3, 1.35, 0.6, 1)'),
  pop: preset({ duration: 0.42, bounce: 0.42 }, 'cubic-bezier(0.34, 1.56, 0.64, 1)'),
  snappy: preset({ duration: 0.38, bounce: 0.12 }, 'cubic-bezier(0.2, 1.08, 0.3, 1)'),
  sheet: preset({ duration: 0.44, bounce: 0.06 }, 'cubic-bezier(0.22, 1, 0.36, 1)'),
  flip: preset({ duration: 0.5, bounce: 0.24 }, 'cubic-bezier(0.3, 1.3, 0.5, 1)'),
  smooth: preset({ duration: 0.5, bounce: 0 }, 'cubic-bezier(0.16, 1, 0.3, 1)'),
});

/** 把弹簧写成 CSS 变量（--spring-snappy、--spring-snappy-ms …），给 CSS 过渡用 */
export function installSpringVars(root = HAS_DOM ? document.documentElement : null) {
  if (!root) return;
  for (const [name, s] of Object.entries(SPRING)) {
    root.style.setProperty(`--spring-${name}`, s.easing);
    root.style.setProperty(`--spring-${name}-ms`, `${s.ms}ms`);
  }
}

/**
 * 弹簧烘成关键帧：沿弹簧曲线等时取 steps + 1 个点，make(v) 把进度 v（0 → 1，可以冲过 1）换成关键帧对象，
 * 段间用 linear。只含普通关键帧和 linear 段，iOS 的 Core Animation 能接手；25ms 一段，肉眼看不出折线。
 * 例：springFrames(SPRING.pop, (v) => ({ scale: 0.5 + 0.5 * v }))
 */
export function springFrames(spring, make, { steps } = {}) {
  const n = steps ?? Math.max(10, Math.round(spring.ms / 25));
  const T = spring.ms / 1000;
  const frames = [];
  for (let i = 0; i <= n; i += 1) {
    const v = i === n ? 1 : springValue((T * i) / n, spring);
    frames.push({ ...make(Number(v.toFixed(4))), offset: i / n });
  }
  return frames;
}

/** 用弹簧放一段 WAAPI 动画（按 config.springMode 选关键帧或 linear()）。make 同 springFrames */
export function springAnimate(el, spring, make, { delay = 0, fill } = {}) {
  const timing = { duration: ms(spring.ms), delay: ms(delay), ...(fill ? { fill } : {}) };
  if (config.springMode === 'linear' && LINEAR_OK) return el.animate([make(0), make(1)], { ...timing, easing: spring.easing });
  return el.animate(springFrames(spring, make), { ...timing, easing: 'linear' });
}

/**
 * 弹簧写成 CSS @keyframes（给 View Transitions 的伪元素这类只能写 CSS 的地方）。
 * make(v) 返回一段声明，例如 (v) => `transform: translateX(${(1 - v) * 100}%)`；用的时候 animation-timing-function 写 linear。
 */
export function cssSpringKeyframes(name, spring, make, { steps } = {}) {
  const body = springFrames(spring, (v) => ({ css: make(v) }), { steps })
    .map((f) => `${Number((f.offset * 100).toFixed(3))}% { ${f.css} }`)
    .join(' ');
  return `@keyframes ${name} { ${body} }`;
}

/** 线性插值：v = 0 得 a，v = 1 得 b（弹簧冲过 1 时会越过 b，这正是回弹） */
export const lerp = (a, b, v) => a + (b - a) * v;
/** 夹到 0–1（透明度不能跟着弹簧冲过 1） */
export const unit = (v) => Math.min(1, Math.max(0, v));

/** cubic-bezier 的 JS 版（补间要和 CSS 同一条曲线时用） */
export function cubicBezier(x1, y1, x2, y2) {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sampleX = (t) => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t) => ((ay * t + by) * t + cy) * t;
  const slopeX = (t) => (3 * ax * t + 2 * bx) * t + cx;
  const solve = (x) => {
    let t = x;
    for (let i = 0; i < 8; i += 1) {
      const err = sampleX(t) - x;
      if (Math.abs(err) < 1e-6) return t;
      const d = slopeX(t);
      if (Math.abs(d) < 1e-6) break;
      t -= err / d;
    }
    let lo = 0;
    let hi = 1;
    t = x;
    for (let i = 0; i < 40; i += 1) {
      const v = sampleX(t);
      if (Math.abs(v - x) < 1e-6) break;
      if (x > v) lo = t;
      else hi = t;
      t = (lo + hi) / 2;
    }
    return t;
  };
  return (x) => (x <= 0 ? 0 : x >= 1 ? 1 : sampleY(solve(x)));
}

/** 与 EASE.out 同一条曲线 */
export const easeOut = cubicBezier(0.16, 1, 0.3, 1);

// ========== 3. 补间：数字、进度环 ==========

const running = new WeakMap();

/**
 * 逐帧补间：数字、进度环这类要和文字同步的值用它。同一个 key（一般传元素）上的新补间会取消旧的。
 * 减少动态效果时直接回调终值。返回 Promise<boolean>：走完 true，被取消 false。
 */
export function tween({ from = 0, to = 1, duration = DUR.count, ease = easeOut, onUpdate, key } = {}) {
  if (key && running.has(key)) running.get(key).cancel();
  if (reduced() || duration <= 0 || !HAS_DOM) {
    onUpdate?.(to, 1);
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const total = ms(duration);
    const start = clock();
    let live = true;
    const handle = {
      cancel() {
        live = false;
        resolve(false);
      },
    };
    if (key) running.set(key, handle);
    const step = () => {
      if (!live) return;
      const p = total > 0 ? Math.min(1, (clock() - start) / total) : 1;
      onUpdate?.(from + (to - from) * ease(p), p);
      if (p < 1) {
        requestAnimationFrame(step);
        return;
      }
      live = false;
      if (key && running.get(key) === handle) running.delete(key);
      resolve(true);
    };
    requestAnimationFrame(step);
  });
}

/** 数字滚到目标值。可见数字应 aria-hidden，读屏读另一处不动的终值（见 MOTION.md「读屏」） */
export function countTo(el, to, { from, duration = DUR.count, format = (v) => String(Math.round(v)) } = {}) {
  const parsed = parseFloat(el.dataset.value ?? el.textContent);
  const start = Number.isFinite(from) ? from : Number.isFinite(parsed) ? parsed : 0;
  el.dataset.value = String(to);
  return tween({ from: start, to, duration, key: el, onUpdate: (v) => { el.textContent = format(v); } });
}

/**
 * 进度环：circle 的 stroke-dasharray 是周长，stroke-dashoffset = 周长 × (1 − 进度)。duration 给 0 就是直接设值。
 * 进度为 0 时把弧藏起来：圆头线帽遇到零长度的虚线段会在 12 点方向画出一个点。
 */
export function ringTo(circle, progress, { from, duration = DUR.count } = {}) {
  const r = parseFloat(circle.getAttribute('r') || '0');
  const C = parseFloat(circle.getAttribute('stroke-dasharray')) || 2 * Math.PI * r;
  const current = 1 - (parseFloat(circle.getAttribute('stroke-dashoffset')) || 0) / C;
  const target = Math.min(1, Math.max(0, progress));
  return tween({
    from: Number.isFinite(from) ? from : current,
    to: target,
    duration,
    key: circle,
    onUpdate: (p) => {
      circle.setAttribute('stroke-dashoffset', (C * (1 - p)).toFixed(2));
      circle.style.visibility = p > 0.001 ? '' : 'hidden';
    },
  });
}

// ========== 4. 按压 ==========

const PRESS_SLOP = 12;

/**
 * 按压反馈（事件委托，整个应用绑一次）：按下 90ms 缩到 data-press 给的比例（默认 0.97），
 * 松手用 SPRING.press 弹回；手指滑出元素 12px 以外、页面开始滚动（pointercancel）都算松手。
 * 同时切换 .is-pressed：CSS 用它淡入一层按压暗面（「下沉」）。减少动态效果时只剩这层暗面。
 * 用的是独立属性 scale，不会冲掉元素自己的 transform。返回解绑函数。
 */
export function bindPress(root = HAS_DOM ? document : null, { selector = '[data-press]' } = {}) {
  if (!root) return () => {};
  let active = null;
  const scaleOf = (el) => {
    const v = parseFloat(el.dataset.press);
    return v > 0 && v <= 1 ? v : 0.97;
  };
  const release = () => {
    if (!active) return;
    const { el, anim } = active;
    active = null;
    el.classList.remove('is-pressed');
    if (!anim) return;
    const now = parseFloat(getComputedStyle(el).scale);
    const from = Number.isFinite(now) ? now : scaleOf(el);
    const back = springAnimate(el, SPRING.press, (v) => ({ scale: lerp(from, 1, v) }));
    anim.cancel();
    return back;
  };
  const press = (el) => {
    if (active?.el === el) return;
    release();
    if (el.matches(':disabled, [aria-disabled="true"]')) return;
    el.classList.add('is-pressed');
    const anim = reduced()
      ? null
      : el.animate([{ scale: 1 }, { scale: scaleOf(el) }], { duration: ms(DUR.press), easing: EASE.standard, fill: 'forwards' });
    active = { el, anim };
  };
  const onDown = (e) => {
    if (e.button > 0) return;
    const el = e.target.closest?.(selector);
    if (el && root.contains(el)) press(el);
  };
  const onMove = (e) => {
    if (!active) return;
    const r = active.el.getBoundingClientRect();
    if (e.clientX < r.left - PRESS_SLOP || e.clientX > r.right + PRESS_SLOP || e.clientY < r.top - PRESS_SLOP || e.clientY > r.bottom + PRESS_SLOP) release();
  };
  const onKeyDown = (e) => {
    if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
      const el = e.target.closest?.(selector);
      if (el) press(el);
    }
  };
  const onKeyUp = (e) => {
    if (e.key === ' ' || e.key === 'Enter') release();
  };
  root.addEventListener('pointerdown', onDown, { passive: true });
  root.addEventListener('keydown', onKeyDown);
  root.addEventListener('keyup', onKeyUp);
  window.addEventListener('pointermove', onMove, { passive: true });
  window.addEventListener('pointerup', release, { passive: true });
  window.addEventListener('pointercancel', release, { passive: true });
  window.addEventListener('blur', release);
  return () => {
    root.removeEventListener('pointerdown', onDown);
    root.removeEventListener('keydown', onKeyDown);
    root.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', release);
    window.removeEventListener('pointercancel', release);
    window.removeEventListener('blur', release);
  };
}

// ========== 5. 打勾与状态圈 ==========

/** 通用弹出：从 from 倍弹到 1（SPRING.pop） */
export function pop(el, { from = 0.55 } = {}) {
  if (reduced() || !el) return Promise.resolve(true);
  return settle(springAnimate(el, SPRING.pop, (v) => ({ scale: lerp(from, 1, v) })));
}

/** 对勾藏起来时的 stroke-dashoffset：比 1 多一点点 */
export const TICK_HIDDEN = 1.001;

/**
 * 描线：path 上写 pathLength="1"；CSS 给 stroke-dasharray: 1 2，终态 stroke-dashoffset: 1.001（藏）/ 0（显）。
 * dasharray 用「1 2」、藏起来用 1.001 而不是 1：圆头线帽遇到零长度的虚线段会画出一个点，这样线头干净。
 */
export function drawTick(tick, { delay = 0, duration = 280, undo = false } = {}) {
  if (reduced() || !tick) return Promise.resolve(true);
  const frames = undo
    ? [{ strokeDashoffset: 0 }, { strokeDashoffset: TICK_HIDDEN }]
    : [{ strokeDashoffset: TICK_HIDDEN }, { strokeDashoffset: 0 }];
  return settle(tick.animate(frames, { duration: ms(duration), delay: ms(delay), easing: undo ? EASE.in : EASE.inOut, fill: 'backwards' }));
}

/** 墨水外扩：从 box 边缘扩出去的一圈细环（打勾时的「落墨」） */
export function inkRing(box) {
  if (reduced() || !HAS_DOM || !box) return Promise.resolve(true);
  const ring = document.createElement('span');
  ring.className = 'fx-ink';
  ring.setAttribute('aria-hidden', 'true');
  box.append(ring);
  const a = ring.animate([{ scale: 1, opacity: 0.55 }, { scale: 2.3, opacity: 0 }], { duration: ms(520), easing: EASE.out });
  return settle(a).then((ok) => {
    ring.remove();
    return ok;
  });
}

/**
 * 打勾：圆底弹出 + 对勾描线 + 一圈墨水外扩；取消时对勾倒着收回、圆底缩没（不外扩）。
 * box 里要有 [data-fx-fill]（圆底）和 [data-fx-tick]（对勾 path，pathLength="1"）。
 * 先把 aria-pressed / 类名改成新状态（终态由 CSS 决定），再调用它，动画只负责过程。
 * ink: false 不放墨水外扩（表单字段旁的小对勾用，免得一边打字一边冒圈）。
 */
export function checkDraw(box, on, { ink = true } = {}) {
  if (reduced() || !box) return Promise.resolve(true);
  const fill = box.querySelector('[data-fx-fill]');
  const tick = box.querySelector('[data-fx-tick]');
  // 连点：先停掉上一次没放完的。弹簧比收回长，不停的话收回一结束，旧的弹出会把圆底「复活」到新状态上
  [fill, tick].forEach((node) => node?.getAnimations().forEach((a) => a.cancel()));
  if (on) {
    return Promise.all([
      fill ? settle(springAnimate(fill, SPRING.pop, (v) => ({ scale: lerp(0.3, 1, v), opacity: unit(lerp(0.5, 1, v * 2)) }))) : true,
      drawTick(tick, { delay: 70, duration: 260 }),
      ink ? inkRing(box) : true,
    ]).then(() => true);
  }
  return Promise.all([
    drawTick(tick, { duration: 120, undo: true }),
    fill ? settle(fill.animate([{ scale: 1, opacity: 1 }, { scale: 0.4, opacity: 0 }], { duration: ms(180), easing: EASE.in })) : true,
  ]).then(() => true);
}

/** 状态圈变成完成：整圈从 0.5 弹到 1，里面的对勾描线 */
export function markPop(mark) {
  if (reduced() || !mark) return Promise.resolve(true);
  return Promise.all([pop(mark, { from: 0.5 }), drawTick(mark.querySelector('[data-fx-tick]'), { delay: 90 })]).then(() => true);
}

// ========== 6. 数字滚动 ==========

/** 两串字逐位对齐（右对齐，数字位数变化时个位对个位），返回 [{ a: 旧字, b: 新字 }]；空位是 '' */
export function diffChars(from, to) {
  const a = [...String(from)];
  const b = [...String(to)];
  const len = Math.max(a.length, b.length);
  const A = Array(len - a.length).fill('').concat(a);
  const B = Array(len - b.length).fill('').concat(b);
  return A.map((ch, i) => ({ a: ch, b: B[i] }));
}

/**
 * 逐位滚动：只滚变了的那几位（「1 / 3」→「2 / 3」只动 1→2）。
 * dir：'down' 数变小，新字从上面落下；'up' 数变大，新字从下面升上来；不给就按数值大小判断。
 * 可见层 aria-hidden，读屏读另一处终值。
 */
export function rollText(el, to, { dir } = {}) {
  const next = String(to);
  const prev = el.dataset.text ?? el.textContent;
  el.dataset.text = next;
  if (prev === next) return Promise.resolve(true);
  if (reduced() || !HAS_DOM) {
    el.textContent = next;
    return Promise.resolve(true);
  }
  const goingDown = dir ? dir === 'down' : parseFloat(next) < parseFloat(prev);
  const enter = goingDown ? -0.55 : 0.55;
  const frag = document.createDocumentFragment();
  const anims = [];
  for (const { a, b } of diffChars(prev, next)) {
    if (a === b) {
      frag.append(b);
      continue;
    }
    const cell = document.createElement('span');
    cell.className = 'fx-roll';
    const incoming = document.createElement('span');
    incoming.className = 'fx-roll-in';
    incoming.textContent = b;
    const outgoing = document.createElement('span');
    outgoing.className = 'fx-roll-out';
    outgoing.textContent = a;
    cell.append(incoming, outgoing);
    frag.append(cell);
    anims.push(
      springAnimate(incoming, SPRING.snappy, (v) => ({ translate: `0 ${lerp(enter, 0, v).toFixed(3)}em`, opacity: unit(v * 1.4) })),
      outgoing.animate([{ translate: '0 0', opacity: 1 }, { translate: `0 ${-enter}em`, opacity: 0 }], {
        duration: ms(200),
        easing: EASE.in,
        fill: 'forwards',
      }),
    );
  }
  el.replaceChildren(frag);
  return Promise.all(anims.map(settle)).then(() => {
    if (el.dataset.text === next) el.textContent = next;
    return true;
  });
}

// ========== 7. 翻面、抖动、换字 ==========

/**
 * 翻面：先转到侧面（看不见），swap() 换内容和状态类名，再从另一侧弹回来。
 * 只用一个元素、不用 preserve-3d 和 backface-visibility，iOS 上更稳。减少动态效果时：直接换，淡入一次。
 */
export async function flip(el, swap, { axis = 'y', depth = 900 } = {}) {
  if (reduced() || !HAS_DOM) {
    swap();
    if (HAS_DOM) await settle(el.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: ms(DUR.fast), easing: EASE.standard }));
    return;
  }
  const fn = axis === 'x' ? 'rotateX' : 'rotateY';
  const at = (deg) => ({ transform: `perspective(${depth}px) ${fn}(${deg}deg)` });
  const first = el.animate([at(0), at(90)], { duration: ms(170), easing: EASE.in, fill: 'forwards' });
  await settle(first);
  swap();
  const second = springAnimate(el, SPRING.flip, (v) => at(lerp(-90, 0, v).toFixed(2)));
  first.cancel();
  await settle(second);
}

/** 左右抖一下：填错了 */
export function shake(el) {
  if (reduced() || !el) return Promise.resolve(true);
  return settle(
    el.animate(
      [{ translate: '0 0' }, { translate: '-7px 0' }, { translate: '6px 0' }, { translate: '-4px 0' }, { translate: '2px 0' }, { translate: '0 0' }],
      { duration: ms(380), easing: EASE.out },
    ),
  );
}

/**
 * 换一句字：旧字上移淡出，新字从下面淡入。
 * next 是字符串就换 textContent；是函数就由它重建内容（例如抬头要在句子里放一个能滚动的数字），
 * 这时用 key 判断是不是已经是这句（不给 key 就总是换；直接改内容的地方要同步改 data-swap）。
 */
export async function swapText(el, next, { key } = {}) {
  if (!el) return;
  const isFn = typeof next === 'function';
  if (!isFn && el.textContent === next) return;
  if (isFn && key !== undefined && el.dataset.swap === key) return;
  if (isFn && key !== undefined) el.dataset.swap = key;
  else delete el.dataset.swap;
  const build = isFn ? next : () => { el.textContent = next; };
  if (reduced() || !HAS_DOM) {
    build(el);
    return;
  }
  const out = el.animate([{ opacity: 1, translate: '0 0' }, { opacity: 0, translate: '0 -4px' }], { duration: ms(120), easing: EASE.in, fill: 'forwards' });
  await settle(out);
  build(el);
  const inn = springAnimate(el, SPRING.smooth, (v) => ({ opacity: unit(v), translate: `0 ${lerp(5, 0, v).toFixed(2)}px` }));
  out.cancel();
  await settle(inn);
}

/**
 * 透镜滑动：底栏、分段控件的选中块从 from 滑到 to（translate 的 x，px），半路横向拉长一点、纵向收一点，
 * 像一滴水被拖过去，到了再弹稳（SPRING.snappy）。先把选中态改好（终点由 CSS 决定），再调用它。
 * 减少动态效果时不滑，直接在终点。
 */
export function moveLens(lens, from, to, { stretch = 0.14 } = {}) {
  if (!lens) return Promise.resolve(true);
  const running = lens.getAnimations();
  if (running.length) {
    // 上一次还没滑完又点了：从眼下的位置接着滑（动画里的 translate 都是 px）
    const now = parseFloat(getComputedStyle(lens).translate);
    if (Number.isFinite(now)) from = now;
    running.forEach((a) => a.cancel());
  }
  if (reduced() || from === to) return Promise.resolve(true);
  return settle(
    springAnimate(lens, SPRING.snappy, (v) => {
      const s = Math.sin(Math.PI * unit(v));
      return { translate: `${lerp(from, to, v).toFixed(2)}px 0`, scale: `${(1 + stretch * s).toFixed(4)} ${(1 - stretch * 0.4 * s).toFixed(4)}` };
    }),
  );
}

// ========== 8. 保存按钮 ==========

/**
 * 保存按钮的形变：保存 →（转圈）→ 对勾「已保存」。
 * 按钮里放三层：[data-fx-label]、[data-fx-spinner]、[data-fx-done]（里面的对勾 path 带 data-fx-tick），
 * 三层的显隐终态由 CSS 按 data-state（idle / loading / done）决定，这里只做交接动画。
 * task：真正写库的异步函数；失败时按钮回到 idle 并把错误抛给调用方（由调用方抖字段、给 Toast）。
 * minLoading：转圈至少停多久（写库通常几毫秒，不停一下看不出「在保存」）；holdDone：「已保存」停多久。
 */
export async function saveMorph(btn, task, { minLoading = 320, holdDone = 460 } = {}) {
  const label = btn.querySelector('[data-fx-label]');
  const spinner = btn.querySelector('[data-fx-spinner]');
  const done = btn.querySelector('[data-fx-done]');
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  btn.dataset.state = 'loading';
  let spinIn = null;
  if (!reduced()) {
    label?.animate([{ opacity: 1, translate: '0 0' }, { opacity: 0, translate: '0 -8px' }], { duration: ms(140), easing: EASE.in });
    if (spinner) spinIn = springAnimate(spinner, SPRING.pop, (v) => ({ opacity: unit(v * 1.5), scale: lerp(0.5, 1, v) }));
  }
  const started = clock();
  try {
    await task?.();
  } catch (err) {
    resetMorph(btn);
    throw err;
  }
  const left = ms(minLoading) - (clock() - started);
  if (left > 0) await new Promise((resolve) => setTimeout(resolve, left));
  btn.dataset.state = 'done';
  btn.removeAttribute('aria-busy');
  if (!reduced()) {
    // 转圈先缩没，「已保存」晚 70ms 再弹出来，两层不在同一帧里叠着。
    // 转圈的弹出弹簧（约 0.8 秒）比转圈阶段长，先停掉它，否则淡出一结束它又把转圈显示回来
    spinIn?.cancel();
    spinner?.animate([{ opacity: 1, scale: 1 }, { opacity: 0, scale: 0.6 }], { duration: ms(120), easing: EASE.in });
    if (done) springAnimate(done, SPRING.pop, (v) => ({ opacity: unit(v * 1.5), scale: lerp(0.85, 1, v) }), { delay: 70, fill: 'backwards' });
    drawTick(done?.querySelector('[data-fx-tick]'), { delay: 130 });
  }
  await wait(holdDone);
}

/** 按钮回到可点的原样（停掉三层上没放完的动画） */
export function resetMorph(btn) {
  btn.querySelectorAll('[data-fx-label], [data-fx-spinner], [data-fx-done], [data-fx-tick]').forEach((node) => node.getAnimations().forEach((a) => a.cancel()));
  btn.dataset.state = 'idle';
  btn.disabled = false;
  btn.removeAttribute('aria-busy');
}

// ========== 9. 弹层 ==========

/**
 * 底部弹层：弹簧滑入、遮罩淡入；按住把手区往下拖，松手按距离（> 28% 高）或速度（> 0.5 px/ms）决定收起还是弹回。
 * 结构：layer（铺满屏幕的容器，hidden 控制显隐）> scrim（遮罩）+ panel（面板，里面的 [data-fx-grip] 是拖动区）。
 * 返回 { close }：close() 在收起动画结束后 resolve；按钮、遮罩、拖动、Esc 都走它，onClose 只调一次。
 * restoreFocus：收起后把焦点还给打开它的元素（键盘打开时传 true；手指点开时不还，免得按钮上出现焦点框）。
 */
export function openSheet({ layer, scrim, panel, onClose, restoreFocus = false } = {}) {
  const opener = HAS_DOM ? document.activeElement : null;
  const grip = panel.querySelector('[data-fx-grip]') ?? panel;
  let closed = false;
  let drag = null;
  layer.hidden = false;
  document.documentElement.classList.add('fx-lock');
  if (reduced()) {
    scrim.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms(DUR.fast) });
    panel.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms(DUR.fast) });
  } else {
    scrim.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms(DUR.base), easing: EASE.standard });
    springAnimate(panel, SPRING.sheet, (v) => ({ translate: `0 ${lerp(100, 0, v).toFixed(2)}%` }));
  }
  panel.focus?.({ preventScroll: true });

  const height = () => panel.getBoundingClientRect().height;
  /** 面板离停靠位置往下偏了多少（开着的动画也算进去） */
  const offset = () => panel.getBoundingClientRect().top - (layer.getBoundingClientRect().bottom - height());

  const onDown = (e) => {
    if (closed || e.button > 0 || e.target.closest('button, a, input, textarea, select')) return;
    const from = offset();
    panel.getAnimations().forEach((a) => a.cancel());
    drag = { id: e.pointerId, y0: e.clientY - from, dy: from, h: height(), samples: [[clock(), e.clientY]] };
    panel.style.translate = `0 ${from}px`;
    try {
      grip.setPointerCapture?.(e.pointerId);
    } catch {
      // 合成的指针事件（演示、测试）没有可捕获的指针，拖动照样能跟手
    }
  };
  const onMove = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const raw = e.clientY - drag.y0;
    drag.dy = raw >= 0 ? raw : -Math.min(14, Math.sqrt(-raw) * 2);
    panel.style.translate = `0 ${drag.dy}px`;
    scrim.style.opacity = String(1 - Math.max(0, drag.dy) / drag.h);
    drag.samples.push([clock(), e.clientY]);
    if (drag.samples.length > 5) drag.samples.shift();
  };
  const onUp = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { dy, h, samples } = drag;
    drag = null;
    const [t0, y0] = samples[0];
    const [t1, y1] = samples[samples.length - 1];
    const velocity = t1 > t0 ? (y1 - y0) / (t1 - t0) : 0;
    if (dy > h * 0.28 || (velocity > 0.5 && dy > 8)) {
      close({ velocity });
      return;
    }
    panel.style.translate = '';
    scrim.style.opacity = '';
    if (!reduced()) {
      springAnimate(panel, SPRING.sheet, (v) => ({ translate: `0 ${lerp(dy, 0, v).toFixed(2)}px` }));
      scrim.animate([{ opacity: 1 - Math.max(0, dy) / h }, { opacity: 1 }], { duration: ms(DUR.base), easing: EASE.standard });
    }
  };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };
  const onScrim = () => close();
  grip.addEventListener('pointerdown', onDown);
  grip.addEventListener('pointermove', onMove);
  grip.addEventListener('pointerup', onUp);
  grip.addEventListener('pointercancel', onUp);
  scrim.addEventListener('click', onScrim);
  document.addEventListener('keydown', onKey);

  async function close({ velocity = 0 } = {}) {
    if (closed) return;
    closed = true;
    grip.removeEventListener('pointerdown', onDown);
    grip.removeEventListener('pointermove', onMove);
    grip.removeEventListener('pointerup', onUp);
    grip.removeEventListener('pointercancel', onUp);
    scrim.removeEventListener('click', onScrim);
    document.removeEventListener('keydown', onKey);
    if (panel.contains(document.activeElement)) document.activeElement.blur();
    const h = height();
    const from = offset();
    const fade = parseFloat(scrim.style.opacity || getComputedStyle(scrim).opacity);
    panel.getAnimations().forEach((a) => a.cancel());
    panel.style.translate = '';
    scrim.style.opacity = '';
    if (reduced()) {
      await settle(layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms(DUR.fast), fill: 'forwards' }));
    } else {
      const fast = velocity > 0.3;
      const duration = fast ? Math.min(320, Math.max(160, (h - from) / velocity)) : 300;
      const slide = panel.animate([{ translate: `0 ${from}px` }, { translate: `0 ${h}px` }], {
        duration: ms(duration),
        easing: fast ? 'cubic-bezier(0.2, 0.6, 0.35, 1)' : EASE.exit,
        fill: 'forwards',
      });
      scrim.animate([{ opacity: Number.isFinite(fade) ? fade : 1 }, { opacity: 0 }], { duration: ms(duration), easing: EASE.standard, fill: 'forwards' });
      await settle(slide);
    }
    layer.hidden = true;
    [layer, panel, scrim].forEach((node) => node.getAnimations().forEach((a) => a.cancel()));
    document.documentElement.classList.remove('fx-lock');
    if (restoreFocus) opener?.focus?.({ preventScroll: true });
    onClose?.();
  }
  return { close };
}

// ========== 10. Toast ==========

const TOAST_TICK = '<svg class="fx-toast-tick" viewBox="0 0 24 24" aria-hidden="true"><path data-fx-tick pathLength="1" d="M5.5 12.5l4.2 4.2L18.5 8"/></svg>';
let toastLive = null;

function dismissToast(entry, quick = false) {
  clearTimeout(entry.timer);
  if (toastLive === entry) toastLive = null;
  const { item } = entry;
  const a = item.animate([{ opacity: 1, translate: '0 0' }, { opacity: 0, translate: reduced() ? '0 0' : '0 8px' }], {
    duration: ms(quick ? 120 : 220),
    easing: EASE.in,
    fill: 'forwards',
  });
  settle(a).then(() => item.remove());
}

/**
 * Toast：从底栏上方升起（带一个描出来的对勾），停 2.4 秒后下沉淡出。同一时间只留一条，新的顶掉旧的。
 * host：放 Toast 的容器（role="status" aria-live="polite"）；不给就找 .fx-toast-host，没有就建一个。
 */
export function toast(message, { duration = DUR.toast, host, tick = true } = {}) {
  if (!HAS_DOM) return null;
  let box = host ?? document.querySelector('.fx-toast-host');
  if (!box) {
    box = document.createElement('div');
    box.className = 'fx-toast-host';
    box.setAttribute('role', 'status');
    box.setAttribute('aria-live', 'polite');
    document.body.append(box);
  }
  if (toastLive) dismissToast(toastLive, true);
  const item = document.createElement('div');
  item.className = 'fx-toast';
  if (tick) item.insertAdjacentHTML('afterbegin', TOAST_TICK);
  const text = document.createElement('span');
  text.textContent = message;
  item.append(text);
  box.append(item);
  if (reduced()) {
    item.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms(DUR.fast) });
  } else {
    springAnimate(item, SPRING.pop, (v) => ({ translate: `0 ${lerp(18, 0, v).toFixed(2)}px`, scale: lerp(0.92, 1, v), opacity: unit(v * 1.6) }));
    drawTick(item.querySelector('[data-fx-tick]'), { delay: 140, duration: 300 });
  }
  const entry = { item, timer: 0 };
  entry.timer = setTimeout(() => dismissToast(entry), ms(duration));
  toastLive = entry;
  return entry;
}

// ========== 11. 换页 ==========

/**
 * 换页的位移（x 方向，占页面宽度的百分比）：短推，不是整屏滑。
 * in：新页面从哪儿进来；out：旧页面往哪儿退（同时淡出）。
 */
export const PAGE_SHIFT = Object.freeze({
  push: Object.freeze({ in: 24, out: -6 }),
  pop: Object.freeze({ in: -10, out: 12 }),
});

/**
 * 慢放倍数（演示和录屏用）。同时写到 CSS 变量 --fx-scale，CSS 里的 View Transitions 时长跟着变。
 */
export function setTimeScale(value = 1) {
  config.timeScale = value > 0 ? value : 1;
  if (HAS_DOM) document.documentElement.style.setProperty('--fx-scale', String(config.timeScale));
}

/**
 * 把换页用的 View Transitions 样式装进 <head>（关键帧由 SPRING.snappy 烘出来，时长乘 --fx-scale）。
 * 页面 CSS 还要做两件事（见 MOTION.md「换页」）：浮在上面的顶栏、底栏各起一个 view-transition-name，
 * 并给 ::view-transition-group(顶栏 / 底栏) 一个比页面高的 z-index，换页时页面从它们下面过去。
 */
export function installPageTransitions() {
  if (!HAS_DOM || document.getElementById('fx-vt-style')) return;
  const css = ['::view-transition-group(vt-in) { z-index: 1; }'];
  for (const [type, shift] of Object.entries(PAGE_SHIFT)) {
    css.push(
      cssSpringKeyframes(`fx-vt-${type}-in`, SPRING.snappy, (v) => `transform: translateX(${lerp(shift.in, 0, v).toFixed(2)}%); opacity: ${unit(v * 1.6).toFixed(3)}`),
      `@keyframes fx-vt-${type}-out { to { transform: translateX(${shift.out}%); opacity: 0; } }`,
      `html[data-vt="${type}"]::view-transition-old(vt-out) { animation: fx-vt-${type}-out calc(var(--fx-scale, 1) * ${DUR.fast}ms) ${EASE.in} both; }`,
      `html[data-vt="${type}"]::view-transition-new(vt-in) { animation: fx-vt-${type}-in calc(var(--fx-scale, 1) * ${SPRING.snappy.ms}ms) linear calc(var(--fx-scale, 1) * 40ms) both; }`,
    );
  }
  const style = document.createElement('style');
  style.id = 'fx-vt-style';
  style.textContent = css.join('\n');
  document.head.append(style);
}

/**
 * 换页过渡。update：换 DOM 的函数（可以 async），返回新页面根元素；from：旧页面根元素（可以和新页面是同一个容器）。
 * - 'push' 进下一级、'pop' 返回：有 View Transitions API（iOS 18+、Chrome 111+）就用它。
 *   截图前把旧页面命名为 vt-out，update 里把新页面命名为 vt-in：两张图各走各的组、不做几何插值，
 *   所以两页滚动位置不同也不会跳。动画由 installPageTransitions() 装的样式按 <html data-vt> 给。
 *   没有 VT：旧页面先淡出 160ms，再换 DOM，新页面用同一条弹簧滑入（先后进行）。
 * - 'tab' 切标签：不走 VT（切得最频繁；玻璃底栏在 VT 里是截图，要另外补模糊和圆角，见 MOTION.md），换完让新页面淡入 160ms，不位移。
 * - 减少动态效果：都只剩新页面淡入。
 */
export async function transition(update, { type = 'push', from } = {}) {
  if (!HAS_DOM) {
    await update();
    return;
  }
  const root = document.documentElement;
  const shift = PAGE_SHIFT[type];
  if (reduced() || !shift) {
    const node = await update();
    if (node?.animate) await settle(node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms(DUR.fast), easing: EASE.standard }));
    return;
  }
  if (typeof document.startViewTransition === 'function') {
    root.dataset.vt = type;
    if (from?.style) from.style.viewTransitionName = 'vt-out';
    let incoming = null;
    try {
      const vt = document.startViewTransition(async () => {
        if (from?.style) from.style.viewTransitionName = '';
        incoming = await update();
        if (incoming?.style) incoming.style.viewTransitionName = 'vt-in';
      });
      vt.ready.catch(() => {}); // 过渡被跳过（视口变了、又换了一次页）时 ready 会 reject，不接住就成了未处理的错误
      await vt.finished;
    } catch {
      // 过渡被下一次换页打断：内容已经换好，不用处理
    } finally {
      if (from?.style) from.style.viewTransitionName = '';
      if (incoming?.style) incoming.style.viewTransitionName = '';
      if (root.dataset.vt === type) delete root.dataset.vt;
    }
    return;
  }
  const out = from?.animate
    ? from.animate([{ opacity: 1, translate: '0 0' }, { opacity: 0, translate: `${shift.out}% 0` }], { duration: ms(DUR.fast), easing: EASE.in, fill: 'forwards' })
    : null;
  await settle(out);
  const node = await update();
  out?.cancel();
  if (!node?.animate) return;
  await settle(springAnimate(node, SPRING.snappy, (v) => ({ translate: `${lerp(shift.in, 0, v).toFixed(2)}% 0`, opacity: unit(v * 1.6) })));
}

// ========== 12. 庆祝 ==========

/** 可复现的随机数（mulberry32）：同样的操作，光点每次散得一样 */
function random() {
  config.seed = (config.seed + 0x6d2b79f5) | 0;
  let t = config.seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const between = (lo, hi) => lo + (hi - lo) * random();

function fxLayer() {
  let layer = document.querySelector('.fx-layer');
  if (!layer) {
    layer = document.createElement('div');
    layer.className = 'fx-layer';
    layer.setAttribute('aria-hidden', 'true');
    document.body.append(layer);
  }
  return layer;
}

const centerOf = (el) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

/**
 * 一格里的光：在 tile 里从 origin（一般是状态圈）亮起一团暖光，再慢慢退掉。
 * tile 要 isolation: isolate（或本身是堆叠上下文），光层 z-index: -1，压在内容下面、底色上面。
 */
export function glow(tile, { origin, strength = 1 } = {}) {
  if (reduced() || !HAS_DOM || !tile) return Promise.resolve(true);
  const host = document.createElement('span');
  host.className = 'fx-glow';
  host.setAttribute('aria-hidden', 'true');
  const light = document.createElement('span');
  light.className = 'fx-glow-light';
  host.append(light);
  tile.append(host);
  const box = tile.getBoundingClientRect();
  const c = origin ? centerOf(origin) : { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  const size = Math.max(box.width, box.height) * 1.7 * strength;
  light.style.width = `${size}px`;
  light.style.height = `${size}px`;
  light.style.left = `${c.x - box.left - size / 2}px`;
  light.style.top = `${c.y - box.top - size / 2}px`;
  const a = light.animate(
    [
      { opacity: 0, scale: 0.3 },
      { opacity: 1, scale: 1, offset: 0.32 },
      { opacity: 0, scale: 1.1 },
    ],
    { duration: ms(1050), easing: 'cubic-bezier(0.2, 0, 0.2, 1)' },
  );
  return settle(a).then((ok) => {
    host.remove();
    return ok;
  });
}

/**
 * 光点：从 anchor 附近升起、散开、淡出。不是彩纸：数量少、个头小、慢、往上飘。
 * count 颗数（受 config.maxMotes 限制）；spread 横向散开半径；rise 上升距离；life 寿命范围（毫秒）。
 * 颜色由 CSS 的 .fx-mote[data-tone="1..4"] 决定。
 */
export function motes(anchor, { count = 6, spread = 40, rise = 64, life = [900, 1400], sizes = [4, 7], delay = 0 } = {}) {
  if (reduced() || !HAS_DOM || !anchor) return Promise.resolve(true);
  const layer = fxLayer();
  const { x, y } = centerOf(anchor);
  const n = Math.max(0, Math.min(count, config.maxMotes - layer.querySelectorAll('.fx-mote').length));
  const all = [];
  for (let i = 0; i < n; i += 1) {
    const dot = document.createElement('i');
    dot.className = 'fx-mote';
    dot.dataset.tone = String((i % 4) + 1);
    const s = between(sizes[0], sizes[1]);
    dot.style.width = `${s}px`;
    dot.style.height = `${s}px`;
    dot.style.left = `${x - s / 2}px`;
    dot.style.top = `${y - s / 2}px`;
    layer.append(dot);
    const angle = Math.PI * (1.08 + (0.84 * (i + 0.5)) / n) + between(-0.18, 0.18);
    const dist = spread * between(0.55, 1);
    const dx = Math.cos(angle) * dist;
    const dy = Math.sin(angle) * dist * 0.45;
    const up = rise * between(0.55, 1.05);
    const a = dot.animate(
      [
        { translate: '0 0', scale: 0.3, opacity: 0 },
        { translate: `${dx * 0.55}px ${dy - up * 0.3}px`, scale: 1, opacity: 1, offset: 0.28 },
        { translate: `${dx}px ${dy - up}px`, scale: 0.45, opacity: 0 },
      ],
      { duration: ms(between(life[0], life[1])), delay: ms(delay + between(0, 140)), easing: 'cubic-bezier(0.22, 0.6, 0.35, 1)', fill: 'backwards' },
    );
    all.push(settle(a).then(() => dot.remove()));
  }
  return Promise.all(all).then(() => true);
}

/** 光环：从 anchor 扩出去的一圈柔光，能越出格子（中级庆祝用） */
export function ripple(anchor, { size = 56, reach = 5 } = {}) {
  if (reduced() || !HAS_DOM || !anchor) return Promise.resolve(true);
  const { x, y } = centerOf(anchor);
  const ring = document.createElement('i');
  ring.className = 'fx-ripple';
  ring.style.width = `${size}px`;
  ring.style.height = `${size}px`;
  ring.style.left = `${x - size / 2}px`;
  ring.style.top = `${y - size / 2}px`;
  fxLayer().append(ring);
  const a = ring.animate([{ scale: 0.4, opacity: 0.7 }, { scale: reach, opacity: 0 }], { duration: ms(1100), easing: EASE.out });
  return settle(a).then(() => ring.remove());
}

/**
 * 铺光：大庆祝时让 el（抬头后面一团静止的暖光）亮起并铺开，最后停在 CSS 给的静止亮度（不循环、不呼吸）。
 * 静止状态由调用方加的类名决定（例如 .hero[data-clear] .fx-bloom { opacity: .55 }），这里只放亮起的过程。
 */
export function bloom(el, { rest = 0.55 } = {}) {
  if (!HAS_DOM || !el) return Promise.resolve(true);
  if (reduced()) return settle(el.animate([{ opacity: 0 }, { opacity: rest }], { duration: ms(DUR.base), easing: EASE.standard }));
  return settle(
    el.animate(
      [
        { opacity: 0, scale: 0.35 },
        { opacity: 1, scale: 1, offset: 0.45 },
        { opacity: rest, scale: 1 },
      ],
      { duration: ms(1700), easing: 'cubic-bezier(0.25, 0.1, 0.25, 1)' },
    ),
  );
}

/** 点名：页面上的状态圈依次轻弹一下（大庆祝用，按阅读顺序） */
export function wave(marks, { stagger = 60 } = {}) {
  if (reduced() || !marks?.length) return Promise.resolve(true);
  return Promise.all(
    [...marks].map((m, i) =>
      settle(m.animate([{ scale: 1 }, { scale: 1.22, offset: 0.4 }, { scale: 1 }], { duration: ms(440), delay: ms(i * stagger), easing: 'cubic-bezier(0.3, 0, 0.3, 1)' })),
    ),
  ).then(() => true);
}

/**
 * 按级别放庆祝（调用方先把状态改好、状态圈弹好）。
 * 'S' 小 · 一格完成：格内暖光 + 6 颗光点。
 * 'M' 中 · 周期目标达成：格内更亮的光 + 越出格子的光环 + 12 颗光点。
 * 'L' 大 · 今天都完成了：抬头后面的暖光铺开 + 18 颗光点从大数字升起 + 全页状态圈依次轻弹。
 * quiet：只留就地确认，不放光（今天已经庆祝过，或被大庆祝盖过）。减少动态效果时什么都不放（L 的暖光直接停在静止亮度）。
 */
export async function celebrate(level, { tile, mark, hero, bloomEl, marks = [], quiet = false } = {}) {
  if (quiet) return;
  if (reduced()) {
    if (level === 'L') await bloom(bloomEl);
    return;
  }
  if (level === 'S') {
    await Promise.all([glow(tile, { origin: mark }), motes(mark, { count: 6 })]);
  } else if (level === 'M') {
    await Promise.all([glow(tile, { origin: mark, strength: 1.4 }), ripple(mark), motes(mark, { count: 12, spread: 58, rise: 96 })]);
  } else if (level === 'L') {
    await Promise.all([
      bloom(bloomEl),
      motes(hero, { count: 18, spread: 120, rise: 132, life: [1300, 1900], sizes: [4, 8] }),
      wait(320).then(() => wave(marks)),
    ]);
  }
}

/**
 * 庆祝闸门：记下今天哪些庆祝已经轮到过（放了，或被盖过、被压下）。
 * storage 只要有 getItem / setItem / removeItem（localStorage 即可）。只存当天一条记录，换了一天自动作废，不会越攒越多。
 */
export function createCelebrationGate(storage, key = 'gd.motion.celebrated') {
  const load = (day) => {
    let saved = null;
    try {
      saved = JSON.parse(storage?.getItem(key) ?? 'null');
    } catch {
      saved = null;
    }
    return saved && saved.day === day && saved.ids && typeof saved.ids === 'object' ? saved : { day, ids: {} };
  };
  return {
    /** 这一天这个庆祝轮到过没有 */
    played: (day, id) => Boolean(load(day).ids[id]),
    /** 记下：轮到过了（重复记没有副作用） */
    record(day, id) {
      const saved = load(day);
      if (saved.ids[id]) return;
      saved.ids[id] = 1;
      try {
        storage?.setItem(key, JSON.stringify(saved));
      } catch {
        // 无痕模式等存不进去：最多当天多放一次，不影响使用
      }
    },
    /** 这一天某个级别记下了几件 */
    count(day, level) {
      return Object.keys(load(day).ids).filter((id) => id === level || id.startsWith(`${level}:`)).length;
    },
    reset() {
      try {
        storage?.removeItem(key);
      } catch {
        // 同上
      }
    },
  };
}

/** 这一项算不算「还差」的一件：与今日页 glanceCounts 同一口径（未完成、到期算；counts 显式给了以它为准） */
export function itemCounts(item) {
  if (typeof item?.counts === 'boolean') return item.counts;
  return item?.state === 'todo' || item?.state === 'alert';
}

/** 快照里还差几件 */
export function remainingOf(snapshot) {
  return Object.values(snapshot?.items ?? {}).filter(itemCounts).length;
}

/**
 * 判定这次要放哪些庆祝（纯函数）。
 * prev：用户上次在今日页看到的快照；next：现在的快照。快照：{ day, items: { [id]: { state, counts?, milestone? } } }。
 * - 没有 prev（第一次渲染）、跨了一天：什么都不放。
 * - 某项从没完成变成完成：S；带 milestone（如本周练满）的是 M，闸门按 milestone 记。
 * - 还差从 >0 变成 0：L（一天一次）；同一批里的 S / M 都变 quiet，只留就地确认。
 * - 闸门里放过的：quiet。一次最多 maxLoud 个不 quiet 的小庆祝，多的也变 quiet。
 * 返回 [{ level, id, gateId, quiet }]，按出现顺序。调用方放完（quiet 的只做就地确认）把每一条都
 * gate.record(day, gateId)，quiet 的也记：被大庆祝盖过、一次太多被压下的，都算今天庆祝过，
 * 取消再勾回来不会再放（反复点不该换来奖励）。
 */
export function decideCelebrations(prev, next, gate, { maxLoud = 3 } = {}) {
  if (!prev || !next || prev.day !== next.day) return [];
  const events = [];
  for (const [id, item] of Object.entries(next.items ?? {})) {
    const before = prev.items?.[id];
    if (!before || before.state === 'done' || item?.state !== 'done') continue;
    const level = item.milestone ? 'M' : 'S';
    const gateId = `${level}:${item.milestone || id}`;
    events.push({ level, id, gateId, quiet: Boolean(gate?.played(next.day, gateId)) });
  }
  const anyDone = Object.values(next.items ?? {}).some((item) => item?.state === 'done');
  if (remainingOf(prev) > 0 && remainingOf(next) === 0 && anyDone && !gate?.played(next.day, 'L')) {
    for (const e of events) e.quiet = true;
    events.push({ level: 'L', id: 'today', gateId: 'L', quiet: false });
  }
  let loud = 0;
  for (const e of events) {
    if (e.level === 'L' || e.quiet) continue;
    loud += 1;
    if (loud > maxLoud) e.quiet = true;
  }
  return events;
}
