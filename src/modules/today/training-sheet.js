/**
 * 「安排训练」面板（今日训练卡点开）：今天改练什么、顺延 / 补练、本周一到周日一览。
 * 每次改动都重读 openGym 状态后只改 dayPlan（core/gym-schedule.js），面板和身后的今日页立即按新结果重画。
 * 选训练日用原生选择器盖在整行上：iPhone 弹系统菜单，键盘和读屏也能用，ID 保持原类型。
 */
import { GYM_URL, readGymState, shanghaiDateKey } from '../../core/gym.js';
import { makeupChoices, planWithoutOverride, postponeTarget, saveTrainingChange, trainingWeek } from '../../core/gym-schedule.js';

const CHEVRON_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';

const nameOf = (r) => r.name.trim() || '未命名训练';
const planName = (routines) => routines.map(nameOf).join(' + ') || '休息';
const doneNote = (day) => day.doneName && day.doneName !== planName(day.routines)
  ? `已练完 · 原计划：${planName(day.routines)}` : '已练完';

export function openTrainingSheet(ctx) {
  const { el, button, statusMark, openSheet } = ctx.ui;
  const today = shanghaiDateKey();
  const weekday = (date) => ctx.date.weekdayLabel(date);
  const top = el('div', { className: 'ts-part' });
  const notice = el('p', { className: 'ts-notice', role: 'status' }); // 常驻节点，读屏才会播报改动结果
  const bottom = el('div', { className: 'ts-part' });
  const host = el('div', { className: 'training-schedule' }, top, notice, bottom);

  const chevron = (className, text) => {
    const node = el('span', { className, 'aria-hidden': 'true' }, text);
    node.insertAdjacentHTML('beforeend', CHEVRON_SVG);
    return node;
  };
  const openLink = () => button({ text: '打开训练', href: GYM_URL, variant: 'ghost', block: true });

  /** 一次改动做完后说清楚结果 */
  function describe(change, movedTo) {
    if (change.type === 'postpone') return `今天休息，已顺延到${weekday(movedTo)}。`;
    const week = trainingWeek(readGymState().state, today);
    const when = change.date === today ? '今天' : weekday(change.date);
    const now = planName(week.days.find((d) => d.date === change.date).routines);
    if (change.type === 'restore') return `${when}已恢复按计划：${now}。`;
    if (change.type === 'makeup') {
      const later = week.days.find((d) => d.date > today && !d.done && d.routines.some((r) => r.id === change.id));
      return `今天改练 ${now}。${later ? `${weekday(later.date)}也还排着它。` : ''}`;
    }
    return `${when}改为${now === '休息' ? '休息' : ` ${now}`}。`;
  }

  function apply(change) {
    const focused = document.activeElement;
    const keep = host.contains(focused) && focused.matches(':focus-visible') ? focused.dataset.focus : null;
    try {
      if (shanghaiDateKey() !== today) throw new Error('过了零点，请关掉面板重新打开');
      const { movedTo, changed } = saveTrainingChange(change, today);
      notice.textContent = describe(change, movedTo);
      notice.dataset.tone = 'ok';
      if (changed.length) ctx.navigate('/today', { replace: true });
    } catch (err) {
      notice.textContent = err?.message || '没保存成功，安排未变';
      notice.dataset.tone = 'error';
    }
    draw();
    if (keep) host.querySelector(`[data-focus="${keep}"]`)?.focus({ preventScroll: true });
  }

  /** options：[{ text, change }]；按序号取回 change，数字 ID 不会被选择器变成字符串 */
  function picker(focusKey, label, options) {
    return el(
      'select',
      {
        className: 'ts-picker',
        'aria-label': label,
        'data-focus': focusKey,
        onChange: (e) => {
          const chosen = options[e.target.selectedIndex - 1];
          if (chosen) apply(chosen.change);
        },
      },
      el('option', { value: '', selected: true, disabled: true }, label),
      options.map((o, i) => el('option', { value: String(i) }, o.text))
    );
  }

  function draw() {
    const { state, status } = readGymState();
    if (status !== 'ok' || !state.routines.length) {
      const text = status === 'invalid' || status === 'unavailable' ? '暂时读不到训练计划。' : '训练里还没有训练日。';
      top.replaceChildren(el('p', { className: 'text-secondary' }, text));
      bottom.replaceChildren(openLink());
      return;
    }
    const week = trainingWeek(state, today);
    const current = week.days.find((d) => d.date === today);
    /** 和周表不一样的那天标「单日调整」 */
    const adjusted = (day) =>
      day.override !== undefined && planName(planWithoutOverride(state, day.date, today)) !== planName(day.routines);
    const choices = (day) => [
      ...state.routines.map((r) => ({ text: nameOf(r), change: { type: 'set', date: day.date, id: r.id } })),
      { text: '休息', change: { type: 'set', date: day.date, id: 'rest' } },
      ...(day.override === undefined
        ? []
        : [{ text: `恢复按计划（${planName(planWithoutOverride(state, day.date, today))}）`, change: { type: 'restore', date: day.date } }]),
    ];

    // 今天
    const todayBlock = el(
      'div',
      { className: 'ts-today', 'data-press': current.done ? null : '0.98' },
      el(
        'div',
        { className: 'ts-today-text' },
        el('small', null, `今天 · ${ctx.date.formatDateCN(today)}`),
        el('h4', null, current.done ? current.doneName || planName(current.routines) : planName(current.routines)),
        el('small', null, current.done ? doneNote(current) : adjusted(current) ? '单日调整' : '按计划')
      ),
      current.done ? statusMark({ state: 'done' }).el : chevron('ts-affordance', '调整'),
      current.done ? null : picker('today', '调整今天安排', choices(current))
    );
    const parts = [todayBlock];

    // 快捷操作：今天还没练完才给
    if (!current.done) {
      const target = postponeTarget(week, today);
      const makeup = makeupChoices(week, today);
      const postpone = button({
        text: '今天不练，顺延',
        variant: 'secondary',
        disabled: !target.date,
        onClick: () => apply({ type: 'postpone', date: today }),
      });
      postpone.dataset.focus = 'postpone';
      parts.push(
        el(
          'div',
          { className: 'ts-quick' },
          postpone,
          makeup.length
            ? el(
                'div',
                { className: 'gd-btn gd-btn-tinted ts-choice', 'data-press': '0.96' },
                '今天补练…',
                picker('makeup', '今天补练', makeup.map((r) => ({ text: nameOf(r), change: { type: 'makeup', date: today, id: r.id } })))
              )
            : button({ text: '没有可补练的', variant: 'secondary', disabled: true })
        ),
        el('p', { className: 'ts-hint' }, target.date ? `顺延会挪到${weekday(target.date)}。` : `${target.reason}。`)
      );
    }
    top.replaceChildren(...parts);

    // 本周一览：练完的打勾锁定，过去的只看，今天及以后点整行改
    const rows = week.days.map((day) => {
      const past = day.date < today;
      const editable = !day.done && !past;
      const note = day.done
        ? doneNote(day)
        : [day.date === today ? '今天' : '', past && day.routines.length ? '没练' : '', !past && adjusted(day) ? '单日调整' : '']
            .filter(Boolean)
            .join(' · ');
      return el(
        'li',
        {
          className: 'ts-day',
          'data-today': day.date === today,
          'data-past': past && !day.done,
          'data-press': editable ? '0.985' : null,
        },
        el('div', { className: 'ts-date' }, el('strong', null, weekday(day.date)), el('small', null, day.date.slice(5).replace('-', '/'))),
        el(
          'div',
          { className: 'ts-name' },
          el('strong', null, day.done ? day.doneName || planName(day.routines) : planName(day.routines)),
          note ? el('small', null, note) : null
        ),
        el('span', { className: 'ts-end' }, day.done ? statusMark({ state: 'done' }).el : editable ? chevron('ts-chev') : null),
        editable ? picker(`day-${day.date}`, `调整${weekday(day.date)}安排`, choices(day)) : null
      );
    });
    bottom.replaceChildren(
      el(
        'section',
        { className: 'ts-week' },
        el('div', { className: 'ts-week-head' }, el('h4', null, '本周'), el('span', null, `已练 ${week.completed} / 计划 ${week.planned} 次`)),
        el('ol', { className: 'ts-list' }, rows)
      ),
      openLink()
    );
  }

  draw();
  return openSheet({ title: '安排训练', content: host });
}
