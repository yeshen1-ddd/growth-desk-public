/**
 * 成长台通用移动端组件库（全部触控目标 ≥ 44px，支持深色模式，防 XSS 安全节点创建）
 * 包含：卡片、分组、列表项、表单字段、数字步进器、底部弹出面板（sheet）、确认框、Toast、
 *       分段控件、进度条、进度环、空状态、提示框、加载中、错误状态、按钮、徽标
 * 样式与写法约定见 apps/growth-desk/DESIGN.md
 */
import { shortId } from '../core/ids.js';
import { ring } from './charts.js';
import {
  DUR,
  EASE,
  SPRING,
  lerp,
  ms,
  unit,
  reduced,
  springAnimate,
  ringTo,
  markPop,
  checkDraw,
  shake,
  moveLens,
  saveMorph as motionSaveMorph,
  resetMorph,
  openSheet as motionOpenSheet,
  toast as motionToast,
} from './motion.js';

export { resetMorph };

const CHEVRON_RIGHT_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
const CLOSE_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const ALERT_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5"/><path d="M12 16.5h.01"/></svg>';

export function prefersReducedMotion() {
  return reduced();
}

/**
 * 轻量安全 DOM 创建助手（文本子节点统一通过 textContent 注入）
 * @param {string} tag
 * @param {Record<string, any> | null} [attrs]
 * @param  {...any} children
 * @returns {HTMLElement}
 */
export function el(tag, attrs = null, ...children) {
  const node = document.createElement(tag);
  if (attrs && typeof attrs === 'object') {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'className' || k === 'class') {
        node.className = String(v);
      } else if (k === 'dataset' && typeof v === 'object') {
        Object.assign(node.dataset, v);
      } else if (k === 'style' && typeof v === 'object') {
        Object.assign(node.style, v);
      } else if (k.startsWith('on') && typeof v === 'function') {
        node.addEventListener(k.slice(2).toLowerCase(), v);
      } else if (v === true) {
        node.setAttribute(k, '');
      } else {
        node.setAttribute(k, String(v));
      }
    }
  }
  appendChildren(node, children);
  return node;
}

function appendChildren(parent, children) {
  for (const child of children) {
    if (child === undefined || child === null || child === false) continue;
    if (Array.isArray(child)) {
      appendChildren(parent, child);
    } else if (child instanceof Node) {
      parent.appendChild(child);
    } else {
      parent.appendChild(document.createTextNode(String(child)));
    }
  }
}

/** 由框架内置 SVG 字符串创建图标容器（仅用于本文件与外壳的固定图标） */
function iconSpan(className, svgHtml) {
  const span = document.createElement('span');
  span.className = className;
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = svgHtml;
  return span;
}

/**
 * 按钮组件（最小高度 44px）
 * variant: 'primary' 主按钮 | 'tinted' 浅主色次动作 | 'secondary' 次按钮 | 'ghost' 文字按钮 | 'danger' 危险操作
 * size: 'compact' 行尾胶囊（仍为 44px 高）；href：整页跳转的链接按钮（如去 /gym/），渲染成 <a>
 */
export function button({
  text = '',
  variant = 'primary',
  block = false,
  size = '',
  href,
  type = 'button',
  disabled = false,
  iconHtml = '',
  ariaLabel,
  onClick,
  press = '0.96',
  className = '',
} = {}) {
  const cls = [
    'gd-btn',
    `gd-btn-${variant}`,
    block ? 'gd-btn-block' : '',
    size === 'compact' ? 'gd-btn-compact' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const btn = href
    ? el('a', { href, className: cls, 'data-press': press, onClick, 'aria-label': ariaLabel })
    : el('button', { type, className: cls, 'data-press': press, disabled, onClick, 'aria-label': ariaLabel });
  if (iconHtml) {
    btn.appendChild(iconSpan('gd-btn-icon', iconHtml));
  }
  if (text) {
    btn.appendChild(document.createTextNode(text));
  }
  return btn;
}

const TICK_PATH_HTML = '<path data-fx-tick pathLength="1" d="M5.5 12.5l4.2 4.2L18.5 8"/>';

/**
 * 写库按钮：「保存」→ 转圈 →「已保存」三层叠在同一格（MOTION.md 3.8），显隐由 CSS 按 data-state 决定。
 * 写库那一步用 saveMorph(btn, task) 包住；校验不过时不要调它（抖字段即可）。
 * 读屏只读 text（转圈、「已保存」两层 aria-hidden，结果由之后的 Toast 播报）。
 */
export function saveButton({ text = '保存', doneText = '已保存', variant = 'primary', block = true, className = '', ...rest } = {}) {
  const btn = button({ ...rest, variant, block, press: '0.97', className: ['gd-btn-save', className].filter(Boolean).join(' ') });
  btn.dataset.state = 'idle';
  const done = el('span', { className: 'gd-save-done', 'data-fx-done': '', 'aria-hidden': 'true' });
  done.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${TICK_PATH_HTML}</svg>`;
  done.append(doneText);
  btn.append(
    el('span', { className: 'gd-save-label', 'data-fx-label': '' }, text),
    el('span', { className: 'gd-save-spinner', 'data-fx-spinner': '', 'aria-hidden': 'true' }),
    done
  );
  return btn;
}

/**
 * 保存按钮形变（motion.saveMorph）：btn 不是 saveButton 时直接执行 task。
 * 失败时按钮回到可点的「保存」并把错误抛回调用方。
 */
export function saveMorph(btn, task, opts) {
  if (!btn?.matches?.('.gd-btn-save')) return Promise.resolve().then(() => task?.());
  return motionSaveMorph(btn, task, opts);
}

/**
 * 状态徽标（tone: 'default' | 'primary' | 'success' | 'warning' | 'danger' | 'info'）
 */
export function badge(text, tone = 'default') {
  const cls = tone && tone !== 'default' ? `gd-badge gd-badge-${tone}` : 'gd-badge';
  return el('span', { className: cls }, text);
}

/**
 * 卡片组件
 */
export function card({
  title,
  subtitle,
  extra,
  children = [],
  footer,
  onClick,
  id,
  className = '',
} = {}) {
  const cls = ['gd-card', onClick ? 'is-clickable' : '', className].filter(Boolean).join(' ');
  const root = el('section', { className: cls, 'data-press': onClick ? '0.98' : undefined, onClick, id });

  if (title || subtitle || extra) {
    const left = el(
      'div',
      null,
      title ? el('h3', { className: 'gd-card-title' }, title) : null,
      subtitle ? el('p', { className: 'gd-card-subtitle' }, subtitle) : null
    );
    root.appendChild(el('div', { className: 'gd-card-header' }, left, extra || null));
  }

  const bodyItems = Array.isArray(children) ? children : [children];
  appendChildren(root, bodyItems);

  if (footer) {
    root.appendChild(el('div', { className: 'gd-card-footer' }, footer));
  }
  return root;
}

/**
 * 分组：小标题 + 若干卡片（今日页、设置页的分组都用它）
 */
export function section({ title = '', id, children = [], className = '' } = {}) {
  const root = el('div', { className: ['gd-section', className].filter(Boolean).join(' '), id });
  if (title) {
    root.appendChild(el('h2', { className: 'gd-section-title' }, title));
  }
  appendChildren(root, Array.isArray(children) ? children : [children]);
  return root;
}

/**
 * 列表项组件（最小高度 ≥ 52px）
 */
export function listItem({
  title,
  subtitle,
  right,
  badgeText,
  badgeTone = 'default',
  chevron = false,
  onClick,
} = {}) {
  const root = el('div', {
    className: onClick ? 'gd-list-item is-clickable' : 'gd-list-item',
    'data-press': onClick ? '0.985' : undefined,
    onClick,
    onKeyDown: onClick ? (e) => {
      if (e.target !== root || !['Enter', ' '].includes(e.key)) return;
      e.preventDefault();
      root.click();
    } : undefined,
    role: onClick ? 'button' : undefined,
    tabindex: onClick ? '0' : undefined,
  });

  const main = el(
    'div',
    { className: 'gd-list-main' },
    el('div', { className: 'gd-list-title' }, title),
    subtitle ? el('div', { className: 'gd-list-sub' }, subtitle) : null
  );

  const rightBox = el(
    'div',
    { className: 'gd-list-right' },
    badgeText ? badge(badgeText, badgeTone) : null,
    right || null,
    chevron ? iconSpan('gd-list-chevron', CHEVRON_RIGHT_SVG) : null
  );

  root.append(main, rightBox);
  return root;
}

/* —— 状态标记与清单行（今日页「日课表」，其他页面的摘要行也可复用） —— */

const MARK_STATES = new Set(['todo', 'done', 'alert', 'rest', 'idle']);
const MARK_R = 10.5;
const MARK_C = 2 * Math.PI * MARK_R;
const MARK_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle class="gd-mark-track" cx="12" cy="12" r="${MARK_R}"/><circle class="gd-mark-arc" data-arc cx="12" cy="12" r="${MARK_R}" transform="rotate(-90 12 12)" stroke-dasharray="${MARK_C.toFixed(2)}" stroke-dashoffset="${MARK_C.toFixed(2)}"/><path class="gd-mark-glyph" d="M12 7.2v5.6M12 16.6v.1"/><path class="gd-mark-rest" d="M8.6 12h6.8"/><circle class="gd-mark-dot" cx="12" cy="12" r="12"/><path class="gd-mark-check" data-fx-tick pathLength="1" d="M7.4 12.4l3.1 3.1 6.1-6.4"/></svg>`;

const STATE_TEXT = Object.freeze({ todo: '未完成', done: '已完成', alert: '需要处理', rest: '今天不用', idle: '' });

function normalizeMarkState(state) {
  return MARK_STATES.has(state) ? state : 'todo';
}

/**
 * 状态标记：24px 圆环（state: 'todo' 未完成（progress 0–1 画进度弧）| 'done' 完成 | 'alert' 到期 / 过期
 * | 'rest' 休息 / 今天不用 | 'idle' 选做）。纯装饰，状态必须同时写在文字里。
 * 返回 { el, set({ state, progress, animate }) }；从未完成变完成时触发 markPop（减少动态效果时静默）。
 */
export function statusMark({ state = 'todo', progress = 0 } = {}) {
  const node = el('span', { className: 'gd-mark', 'aria-hidden': 'true' });
  node.innerHTML = MARK_SVG;
  const arc = node.querySelector('[data-arc]');
  let current = null;
  let lastProgress = 0;

  function applyArc(p) {
    lastProgress = p;
    if (!arc) return;
    arc.setAttribute('stroke-dashoffset', (MARK_C * (1 - p)).toFixed(2));
    arc.style.visibility = p > 0.001 ? '' : 'hidden';
  }

  function set(next = {}) {
    const prev = current;
    const s = normalizeMarkState(next.state ?? current ?? state);
    const animate = next.animate !== false && node.isConnected && !reduced();
    current = s;
    node.className = `gd-mark is-${s}`;

    if (s === 'todo') {
      const p = Math.max(0, Math.min(1, Number('progress' in next ? next.progress : lastProgress) || 0));
      if (animate && prev === 'todo' && arc && Math.abs(p - lastProgress) > 0.001) {
        lastProgress = p;
        ringTo(arc, p, { duration: 520 });
      } else {
        applyArc(p);
      }
    } else if (s === 'done') {
      applyArc(1);
      if (prev && prev !== 'done' && next.animate !== false) {
        markPop(node);
      }
    } else {
      applyArc(0);
    }
  }
  set({ state, progress, animate: false });
  return { el: node, set };
}

/**
 * 清单行：左侧状态标记，「栏目」固定一列（两个字，如 训练 / 蛋白 / 补剂），右侧是状态值、说明与行尾动作。
 * - value：一眼能读的结论（「Leg Day」「28 / 110 g」）；detail：字符串或字符串数组（每项一行，最多两行）
 * - onOpen 或 href：整行主体可点（进入模块页或外部页），没有行尾动作时自动加右箭头
 * - action：{ text, onClick | href, variant: 'primary' | 'tinted' | 'secondary', ariaLabel } 行尾 44px 胶囊
 * - panel：行下方的明细（节点或 (host) => void），与栏目列左对齐，例如补剂逐项打勾
 * - stateText：给读屏的状态词，默认按 state（未完成 / 已完成 / 需要处理 / 今天不用），需要更贴切时再传
 * 返回 { el, update({ value, detail, state, progress, stateText, action }), panelEl }
 */
export function statusRow({
  label = '',
  value = '',
  detail = '',
  state = 'todo',
  progress = 0,
  stateText = '',
  action = null,
  onOpen,
  href,
  chevron,
  panel = null,
  id,
} = {}) {
  const mark = statusMark({ state, progress });
  const valueEl = el('span', { className: 'gd-status-value' });
  const srEl = el('span', { className: 'sr-only' });
  const textBox = el('span', { className: 'gd-status-text' }, valueEl, srEl);
  let detailEls = [];
  function setDetail(detail) {
    for (const node of detailEls) node.remove();
    const lines = (Array.isArray(detail) ? detail : [detail]).filter((line) => line !== null && line !== undefined && line !== '');
    // 「 · 」分开的几段各自成块：放不下时整段换到下一行，不把「体重」和「78.4 kg」拆开
    detailEls = lines.map((line) => {
      const parts = String(line).split(' · ');
      const segs = parts.flatMap((part, i) => {
        const seg = el('span', { className: 'gd-status-seg' }, i < parts.length - 1 ? `${part} ·` : part);
        return i < parts.length - 1 ? [seg, ' '] : [seg];
      });
      return el('span', { className: 'gd-status-detail' }, segs);
    });
    for (const node of detailEls) textBox.insertBefore(node, srEl);
  }
  const showChevron = chevron ?? Boolean((onOpen || href) && !action);
  const mainChildren = [
    mark.el,
    el('span', { className: 'gd-status-label' }, label),
    textBox,
    showChevron ? iconSpan('gd-status-chevron', CHEVRON_RIGHT_SVG) : null,
  ];
  const main = href
    ? el('a', { className: 'gd-status-main', href, 'data-press': '0.985' }, ...mainChildren)
    : onOpen
      ? el('button', { type: 'button', className: 'gd-status-main', 'data-press': '0.985', onClick: onOpen }, ...mainChildren)
      : el('div', { className: 'gd-status-main' }, ...mainChildren);

  const row = el('div', { className: 'gd-status-row' }, main);
  let actionEl = null;
  const item = el('div', { className: 'gd-status-item', id }, row);
  let panelEl = null;
  if (panel) {
    panelEl = el('div', { className: 'gd-status-panel' });
    if (panel instanceof Node) panelEl.appendChild(panel);
    else if (typeof panel === 'function') panel(panelEl);
    item.appendChild(panelEl);
  }

  function setAction(next) {
    actionEl?.remove();
    actionEl = null;
    if (!next || !next.text) return;
    const opts = {
      text: next.text,
      variant: next.variant || 'tinted',
      size: 'compact',
      block: false,
      href: next.href,
      ariaLabel: next.ariaLabel,
      onClick: next.onClick,
      className: 'gd-status-action',
    };
    actionEl = next.doneText ? saveButton({ ...opts, doneText: next.doneText }) : button(opts);
    row.appendChild(actionEl);
  }

  let currentState = normalizeMarkState(state);
  let customStateText = null;
  function update(next = {}) {
    if ('value' in next) valueEl.textContent = next.value ?? '';
    if ('detail' in next) setDetail(next.detail);
    if ('state' in next || 'progress' in next) {
      currentState = normalizeMarkState(next.state ?? currentState);
      row.className = `gd-status-row is-${currentState}`;
      mark.set({ state: currentState, progress: next.progress ?? 0 });
      if ('state' in next && !('stateText' in next)) customStateText = null;
    }
    if ('stateText' in next) customStateText = next.stateText || null;
    // 标记是装饰，读屏靠这一小段文字知道状态（默认按 state 给词，模块可用 stateText 换成更贴切的）
    const sr = customStateText ?? STATE_TEXT[currentState] ?? '';
    srEl.textContent = sr ? `（${sr}）` : '';
    if ('action' in next) setAction(next.action);
  }
  update({ value, detail, state, progress, stateText, action });

  return { el: item, update, panelEl };
}

/**
 * 清单底：一张平的分组表面，行之间用细线分隔（子元素一般是 statusRow().el）。
 * 传 title 时外面包一层带小标题的分组（如今日页的「提醒」）。
 */
export function ledger(children = [], { title = '', className = '' } = {}) {
  const box = el('div', { className: ['gd-ledger', className].filter(Boolean).join(' ') });
  appendChildren(box, Array.isArray(children) ? children : [children]);
  if (!title) return box;
  return el('section', { className: 'gd-ledger-group' }, el('h2', { className: 'gd-ledger-title' }, title), box);
}

/** 根据字段类型推断 iOS 键盘类型：整数步长弹纯数字键盘，其余数字弹带小数点键盘 */
function resolveInputMode(type, step, explicit) {
  if (explicit) return explicit;
  if (type === 'number') {
    const n = Number(step);
    return step !== undefined && step !== 'any' && Number.isInteger(n) && n > 0 ? 'numeric' : 'decimal';
  }
  if (type === 'search') return 'search';
  if (type === 'email') return 'email';
  if (type === 'tel') return 'tel';
  if (type === 'url') return 'url';
  return undefined;
}

const SINGLE_LINE_TYPES = new Set(['text', 'search', 'url', 'email', 'tel', 'number']);

/**
 * 表单字段（支持 text / number / date / time / select / textarea / switch / search / url / file 等）
 * 返回 { el, input, getValue, setValue, setError }
 */
export function field({
  label,
  type = 'text',
  value = '',
  placeholder = '',
  options = [],
  min,
  max,
  step,
  rows = 3,
  unit = '',
  hint = '',
  required = false,
  inputmode,
  enterkeyhint,
  autocomplete,
  onChange,
  validate,
} = {}) {
  const id = `f_${shortId(6)}`;
  const hintId = hint ? `${id}_hint` : undefined;

  if (type === 'switch') {
    const checkbox = el('input', {
      id,
      type: 'checkbox',
      role: 'switch',
      'aria-describedby': hintId,
    });
    checkbox.checked = Boolean(value);
    if (typeof onChange === 'function') {
      checkbox.addEventListener('change', () => onChange(checkbox.checked));
    }

    const row = el(
      'div',
      { className: 'gd-switch-row' },
      el(
        'div',
        null,
        el('label', { className: 'gd-field-label', for: id }, label),
        hint ? el('div', { className: 'gd-field-hint', id: hintId }, hint) : null
      ),
      el('label', { className: 'gd-switch', for: id }, checkbox, el('span', { className: 'gd-switch-track' }))
    );

    return {
      el: row,
      input: checkbox,
      getValue: () => checkbox.checked,
      setValue: (v) => {
        checkbox.checked = Boolean(v);
      },
      setError: () => {},
    };
  }

  const errorId = `${id}_err`;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ');

  let control;
  if (type === 'select') {
    control = el('select', { id, className: 'gd-input', required, 'aria-describedby': describedBy });
    for (const opt of options) {
      const normalized = typeof opt === 'object' ? opt : { value: opt, label: opt };
      const optionEl = el('option', { value: normalized.value }, normalized.label);
      if (String(normalized.value) === String(value)) {
        optionEl.selected = true;
      }
      control.appendChild(optionEl);
    }
  } else if (type === 'textarea') {
    control = el('textarea', {
      id,
      className: 'gd-input gd-textarea',
      rows,
      placeholder,
      required,
      'aria-describedby': describedBy,
    });
    control.value = value ?? '';
  } else {
    const singleLine = SINGLE_LINE_TYPES.has(type);
    control = el('input', {
      id,
      type,
      className: 'gd-input',
      placeholder,
      min,
      max,
      step,
      required,
      inputmode: resolveInputMode(type, step, inputmode),
      enterkeyhint: enterkeyhint || (singleLine ? (type === 'search' ? 'search' : 'done') : undefined),
      autocomplete: autocomplete || (singleLine && type !== 'email' ? 'off' : undefined),
      'aria-describedby': describedBy,
    });
    if (type !== 'file') control.value = value ?? '';
    // iOS 键盘上的「完成 / 搜索」：收起键盘并触发 change（输入法组字中按回车不处理）
    if (singleLine) {
      control.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
        control.blur();
      });
    }
  }

  const getValue = () => {
    if (type === 'number') {
      const raw = control.value.trim();
      return raw === '' ? null : Number(raw);
    }
    return control.value;
  };

  if (typeof onChange === 'function') {
    control.addEventListener('change', () => onChange(getValue()));
  }

  // 填对了的小对勾（MOTION.md 3.8）：有校验规则的字段才有——显式 validate、必填、数字（按 min / max）
  const rule = fieldRule({ type, required, min, max, validate, control, getValue });
  const okEl = rule && label ? el('span', { className: 'gd-field-ok', 'aria-hidden': 'true' }) : null;
  if (okEl) okEl.innerHTML = `<span class="gd-field-ok-fill" data-fx-fill></span><svg viewBox="0 0 24 24">${TICK_PATH_HTML}</svg>`;

  const errorEl = el('div', { className: 'gd-field-error hidden', id: errorId, role: 'alert' });
  const wrap = el(
    'div',
    { className: 'gd-field' },
    label ? el('label', { className: okEl ? 'gd-field-label has-ok' : 'gd-field-label', for: id }, label, okEl) : null,
    el(
      'div',
      { className: 'gd-input-wrap' },
      control,
      unit ? el('span', { className: 'gd-field-unit' }, unit) : null
    ),
    hint ? el('div', { className: 'gd-field-hint', id: hintId }, hint) : null,
    errorEl
  );

  // 只在「没填对 ↔ 填对了」翻转时放（每敲一个字不重放）；刚打开时不亮，用户动过才判断
  let shownOk = false;
  const showOk = (ok) => {
    if (!okEl || ok === shownOk) return;
    shownOk = ok;
    wrap.toggleAttribute('data-valid', ok);
    checkDraw(okEl, ok, { ink: false });
  };

  const setError = (msg) => {
    if (msg) {
      errorEl.textContent = msg;
      errorEl.classList.remove('hidden');
      wrap.classList.add('has-error');
      control.setAttribute('aria-invalid', 'true');
      showOk(false);
      shake(wrap);
    } else {
      errorEl.textContent = '';
      errorEl.classList.add('hidden');
      wrap.classList.remove('has-error');
      control.removeAttribute('aria-invalid');
    }
  };

  if (rule) {
    const recheck = () => {
      const ok = !rule();
      // 改对以后错误和红边立刻消失、对勾出现
      if (ok && wrap.classList.contains('has-error')) setError('');
      showOk(ok);
    };
    control.addEventListener('input', recheck);
    control.addEventListener('change', recheck);
  }

  return {
    el: wrap,
    input: control,
    getValue,
    setValue: (nextVal) => {
      control.value = nextVal ?? '';
    },
    setError,
  };
}

/**
 * 字段的校验规则：返回一个函数，调用时给出错误文字（'' 表示填对了）；没有规则返回 null。
 * 空着的选填字段不算「填对了」（不亮对勾），也不算错。
 */
function fieldRule({ type, required, min, max, validate, control, getValue }) {
  if (typeof validate === 'function') return () => validate(getValue()) || '';
  if (type === 'number') {
    return () => {
      if (control.validity?.badInput) return '请填写数字';
      const v = getValue();
      if (v === null) return required ? '必填' : 'empty';
      if (!Number.isFinite(v)) return '请填写数字';
      if (min !== undefined && min !== null && min !== '' && v < Number(min)) return '太小了';
      if (max !== undefined && max !== null && max !== '' && v > Number(max)) return '太大了';
      return '';
    };
  }
  if (required && (type === 'text' || type === 'email' || type === 'url' || type === 'tel')) {
    return () => (String(getValue() ?? '').trim() ? '' : '必填');
  }
  return null;
}

/**
 * 数字步进器（加减按钮均 ≥ 44×44px）
 */
export function stepper({
  value = 0,
  min = 0,
  max = 9999,
  step = 1,
  unit = '',
  label = '',
  onChange,
} = {}) {
  let current = Number.isFinite(Number(value)) ? Number(value) : min;

  const minusBtn = el('button', {
    type: 'button',
    className: 'gd-stepper-btn',
    'data-press': '0.92',
    'aria-label': '减少',
  }, '−');

  const input = el('input', {
    type: 'number',
    className: 'gd-stepper-input',
    value: current,
    min,
    max,
    step,
    inputmode: resolveInputMode('number', step),
    'aria-label': label || '数值',
  });

  const plusBtn = el('button', {
    type: 'button',
    className: 'gd-stepper-btn',
    'data-press': '0.92',
    'aria-label': '增加',
  }, '＋');

  function sync(next, notify = true) {
    const precision = String(step).includes('.') ? String(step).split('.')[1].length : 0;
    const clamped = Math.min(max, Math.max(min, Number(next.toFixed(precision))));
    current = clamped;
    input.value = String(current);
    minusBtn.disabled = current <= min;
    plusBtn.disabled = current >= max;
    if (notify && typeof onChange === 'function') {
      onChange(current);
    }
  }

  minusBtn.addEventListener('click', () => sync(current - step));
  plusBtn.addEventListener('click', () => sync(current + step));
  input.addEventListener('change', () => {
    const parsed = Number(input.value);
    sync(Number.isFinite(parsed) ? parsed : current);
  });

  sync(current, false);

  const stepperControl = el('div', { className: 'gd-stepper' }, minusBtn, input, plusBtn);
  const root = label
    ? el(
        'div',
        { className: 'row-between' },
        el('span', { className: 'gd-field-label' }, unit ? `${label} (${unit})` : label),
        stepperControl
      )
    : stepperControl;

  return {
    el: root,
    getValue: () => current,
    setValue: (v) => sync(Number(v) || 0, false),
  };
}

/**
 * 分段控件（高度 ≥ 44px）
 */
export function segmented({ options = [], value, onChange } = {}) {
  const items = options.map((opt) => (typeof opt === 'object' ? opt : { value: opt, label: String(opt) }));
  let activeVal = value ?? items[0]?.value;
  let activeIdx = items.findIndex((it) => String(it.value) === String(activeVal));
  const wrap = el('div', { className: 'gd-segmented has-lens', role: 'tablist' });
  wrap.style?.setProperty?.('--seg-n', String(Math.max(1, items.length)));
  const lens = el('span', { className: 'gd-segmented-lens', 'aria-hidden': 'true', hidden: activeIdx < 0 });
  if (activeIdx >= 0) lens.style?.setProperty?.('--seg-i', String(activeIdx));
  wrap.appendChild(lens);
  const buttons = [];

  items.forEach((item, idx) => {
    const isInitial = idx === activeIdx;
    const btn = el(
      'button',
      {
        type: 'button',
        role: 'tab',
        className: isInitial ? 'gd-segmented-btn is-active' : 'gd-segmented-btn',
        'data-press': '0.95',
        'aria-selected': isInitial ? 'true' : 'false',
        onClick: () => {
          if (String(activeVal) === String(item.value)) return;
          const prevIdx = activeIdx;
          activeVal = item.value;
          activeIdx = idx;
          lens.hidden = false;
          lens.style?.setProperty?.('--seg-i', String(idx));
          const w = lens.offsetWidth || 0;
          if (prevIdx >= 0 && w > 0) {
            moveLens(lens, prevIdx * w, idx * w, { stretch: 0.1 });
          }
          for (const b of buttons) {
            const selected = b.dataset.val === String(activeVal);
            b.classList.toggle('is-active', selected);
            b.setAttribute('aria-selected', selected ? 'true' : 'false');
          }
          onChange?.(activeVal);
        },
        dataset: { val: String(item.value) },
      },
      item.label
    );
    buttons.push(btn);
    wrap.appendChild(btn);
  });

  return wrap;
}

/**
 * 进度条组件（status: 'normal' | 'low' 黄 | 'ok' 绿 | 'high' 蓝）
 */
export function progressBar({
  value = 0,
  max = 100,
  label = '',
  rightText = '',
  status = 'normal',
} = {}) {
  const safeVal = Math.max(0, Number(value) || 0);
  const safeMax = Math.max(1, Number(max) || 100);
  const pct = Math.min(100, Math.round((safeVal / safeMax) * 100));

  const fillCls =
    status && status !== 'normal' ? `gd-progress-fill status-${status}` : 'gd-progress-fill';

  const fill = el('div', { className: fillCls, style: { transform: `scaleX(${(pct / 100).toFixed(4)})` } });
  const valueText = rightText || `${safeVal} / ${safeMax}`;
  return el(
    'div',
    { className: 'gd-progress' },
    label || rightText
      ? el(
          'div',
          { className: 'gd-progress-head' },
          el('span', null, label),
          el('span', null, valueText)
        )
      : null,
    el(
      'div',
      {
        className: 'gd-progress-track',
        role: 'progressbar',
        'aria-label': label || undefined,
        'aria-valuemin': '0',
        'aria-valuemax': String(safeMax),
        'aria-valuenow': String(Math.min(safeVal, safeMax)),
        'aria-valuetext': valueText,
      },
      fill
    )
  );
}

/**
 * 进度环组件（封装 charts.ring 便于通过 ctx.ui 直接调用）
 */
export function progressRing(opts = {}) {
  const host = el('div');
  ring(host, opts.value ?? 0, opts.max ?? 100, opts);
  return host;
}

/**
 * 空状态组件（一句话说明 + 可选直达按钮；compact 用于卡片内部）
 */
export function emptyState({
  title = '暂无记录',
  description = '',
  iconHtml = '',
  actionText = '',
  actionVariant = 'secondary',
  onAction,
  compact = false,
} = {}) {
  const iconWrap = el('div', { className: 'gd-empty-icon', 'aria-hidden': 'true' });
  iconWrap.innerHTML =
    iconHtml ||
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 12h6M12 9v6"/></svg>';

  return el(
    'div',
    { className: compact ? 'gd-empty is-compact' : 'gd-empty' },
    compact ? null : iconWrap,
    el('h4', { className: 'gd-empty-title' }, title),
    description ? el('p', { className: 'gd-empty-desc' }, description) : null,
    actionText && onAction
      ? button({ text: actionText, variant: actionVariant, onClick: onAction })
      : null
  );
}

/**
 * 提示框（tone: 'default' | 'info' | 'success' | 'warning' | 'danger'），用于说明、警告与错误
 */
export function notice({ tone = 'default', title = '', text = '', children = [] } = {}) {
  const cls = tone && tone !== 'default' ? `gd-notice gd-notice-${tone}` : 'gd-notice';
  return el(
    'div',
    { className: cls, role: tone === 'danger' ? 'alert' : undefined },
    title ? el('div', { className: 'gd-notice-title' }, title) : null,
    text ? el('div', null, text) : null,
    ...(Array.isArray(children) ? children : [children])
  );
}

/**
 * 加载中占位（转圈 + 一句话）
 */
export function loadingState({ text = '正在加载…' } = {}) {
  return el(
    'div',
    { className: 'gd-loading', role: 'status' },
    el('span', { className: 'gd-spinner', 'aria-hidden': 'true' }),
    el('span', null, text)
  );
}

/**
 * 错误状态（页面或卡片加载失败时使用；message 为可读的中文原因）
 */
export function errorState({
  title = '加载出错了',
  message = '',
  actionText = '',
  onAction,
  compact = false,
} = {}) {
  const node = emptyState({
    title,
    description: message || '请稍后重试；若反复出现，可先导出备份再刷新页面。',
    iconHtml: ALERT_SVG,
    actionText,
    onAction,
    compact,
  });
  node.classList.add('is-error');
  node.setAttribute('role', 'alert');
  return node;
}

/* —— 弹层公共逻辑：motion.openSheet / motion.toast 弹簧进出与滚动锁定 —— */

function syncOverlayLock() {
  if (typeof document === 'undefined') return;
  const hasAny = Boolean(document.querySelector('.gd-overlay'));
  document.documentElement.classList.toggle('fx-lock', hasAny);
  document.documentElement.classList.toggle('gd-has-overlay', hasAny);
}

/**
 * 底部弹出面板 Sheet（弹簧滑入、遮罩淡入、把手拖动收起；返回 { close, bodyEl, panelEl }）
 */
export function openSheet({
  title = '',
  content = null,
  footer = null,
  closeOnBackdrop = true,
  onClose,
} = {}) {
  const titleId = `sheet_${shortId(6)}`;
  const restoreFocus = Boolean(document.activeElement?.matches?.(':focus-visible'));

  const overlay = el('div', {
    className: 'gd-overlay gd-sheet-layer',
  });
  const scrim = el('div', { className: 'gd-sheet-scrim' });
  if (!closeOnBackdrop) {
    scrim.addEventListener('click', (e) => e.stopImmediatePropagation(), true);
  }

  const panel = el('div', {
    className: 'gd-sheet',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-labelledby': title ? titleId : undefined,
    tabindex: '-1',
  });

  let closingPromise = null;
  let sheetCtrl = null;

  const closeBtn = el('button', {
    type: 'button',
    className: 'icon-btn gd-sheet-close',
    'data-press': '0.88',
    'aria-label': '关闭面板',
    onClick: () => close(),
  });
  closeBtn.appendChild(iconSpan('gd-sheet-close-icon', CLOSE_SVG));

  const header = el(
    'div',
    { className: 'gd-sheet-header' },
    el('h3', { className: 'gd-sheet-title', id: titleId }, title),
    closeBtn
  );
  const grip = el(
    'div',
    { className: 'gd-sheet-grip', 'data-fx-grip': '' },
    el('div', { className: 'gd-sheet-handle', 'aria-hidden': 'true' }),
    header
  );

  const body = el('div', { className: 'gd-sheet-body' });
  if (content instanceof Node) {
    body.appendChild(content);
  } else if (typeof content === 'function') {
    content(body, { close: () => close() });
  } else if (content) {
    body.textContent = String(content);
  }

  panel.append(grip, body);
  if (footer) {
    panel.appendChild(el('div', { className: 'gd-sheet-footer' }, footer));
  }
  overlay.append(scrim, panel);
  document.body.appendChild(overlay);
  syncOverlayLock();

  sheetCtrl = motionOpenSheet({
    layer: overlay,
    scrim,
    panel,
    restoreFocus,
    onClose: () => {
      overlay.classList.remove('gd-overlay');
      overlay.remove();
      syncOverlayLock();
      onClose?.();
    },
  });

  function close(opts) {
    if (!closingPromise) {
      overlay.classList.remove('gd-overlay');
      overlay.style.pointerEvents = 'none';
      closingPromise = Promise.resolve(sheetCtrl?.close(opts));
    }
    return closingPromise;
  }

  return { close, bodyEl: body, panelEl: panel };
}

/**
 * Promise 确认框（用于完全替换恢复、删除记录等二次确认）
 * danger 为 true 时确认按钮为危险样式，并默认聚焦「取消」
 * @returns {Promise<boolean>}
 */
export function confirmDialog({
  title = '请确认',
  message = '',
  confirmText = '确定',
  cancelText = '取消',
  danger = false,
} = {}) {
  return new Promise((resolve) => {
    const titleId = `dlg_${shortId(6)}`;
    const msgId = `${titleId}_msg`;
    const overlay = el('div', {
      className: 'gd-overlay gd-dialog-overlay',
      role: 'alertdialog',
      'aria-modal': 'true',
      'aria-labelledby': titleId,
      'aria-describedby': message ? msgId : undefined,
    });

    let settled = false;
    async function finish(result) {
      if (settled) return;
      settled = true;
      document.removeEventListener('keydown', onKeyDown);
      if (overlay.contains(document.activeElement)) {
        document.activeElement.blur();
      }
      overlay.classList.remove('gd-overlay');
      overlay.style.pointerEvents = 'none';
      if (!reduced() && overlay.animate) {
        const a = overlay.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: ms(DUR.fast),
          easing: EASE.in,
          fill: 'forwards',
        });
        await a.finished.catch(() => {});
      }
      overlay.remove();
      syncOverlayLock();
      resolve(result);
    }

    function onKeyDown(e) {
      if (e.key === 'Escape') finish(false);
    }

    const cancelBtn = button({
      text: cancelText,
      variant: 'secondary',
      onClick: () => finish(false),
    });
    const okBtn = button({
      text: confirmText,
      variant: danger ? 'danger' : 'primary',
      onClick: () => finish(true),
    });

    const dialog = el(
      'div',
      { className: 'gd-dialog' },
      el('h3', { className: 'gd-dialog-title', id: titleId }, title),
      message ? el('p', { className: 'gd-dialog-msg', id: msgId }, message) : null,
      el('div', { className: 'gd-dialog-actions' }, cancelBtn, okBtn)
    );

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) finish(false);
    });
    overlay.appendChild(dialog);
    document.addEventListener('keydown', onKeyDown);
    document.body.appendChild(overlay);
    syncOverlayLock();

    if (overlay.animate) {
      overlay.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms(DUR.fast), easing: EASE.standard });
    }
    if (!reduced() && dialog.animate) {
      springAnimate(dialog, SPRING.pop, (v) => ({ scale: lerp(0.92, 1, v), opacity: unit(v * 1.5) }));
    }

    if (danger) {
      try {
        cancelBtn.focus({ preventScroll: true });
      } catch {
        // 忽略不支持聚焦选项的环境
      }
    }
  });
}

const NO_TICK_RE = /失败|错误|未通过|无法|不能|无效|异常|离线|不支持|尚未|暂未|取消|请先|至少|最多|未找到|已跳过|已放弃/;

/**
 * 底部无打扰轻提示 Toast（悬浮在毛玻璃底栏上方，弹簧升起 + 对勾描线，同一时间只留一条）
 * @param {string} message
 * @param {{ duration?: number, tick?: boolean }} [opts]
 */
export function toast(message, opts = {}) {
  if (typeof document === 'undefined') return;
  const tick = opts.tick ?? !NO_TICK_RE.test(String(message ?? ''));
  motionToast(String(message ?? ''), { duration: opts.duration ?? DUR.toast, tick });
}

export const ui = {
  el,
  button,
  saveButton,
  saveMorph,
  resetMorph,
  badge,
  card,
  section,
  listItem,
  statusMark,
  statusRow,
  ledger,
  field,
  stepper,
  segmented,
  progressBar,
  progressRing,
  emptyState,
  notice,
  loadingState,
  errorState,
  openSheet,
  confirmDialog,
  confirm: confirmDialog,
  toast,
};
