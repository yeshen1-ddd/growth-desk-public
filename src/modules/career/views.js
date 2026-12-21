import * as L from './logic.js';
import * as A from './actions.js';
import { createDraftSaver, bindDraftLifecycle } from './draft.js';
import { buildJdPrompt, validateJdReport } from './ai-prompts.js';
import { SPRING, lerp, reduced, springAnimate, unit } from '../../ui/motion.js';

const { appPath } = A;
const reportPath = id => '/career/report/' + encodeURIComponent(id);
const meta = (c, type) => ({ id: c.ids.uid(type), today: c.date.todayKey(), now: c.date.nowISO() });
const stack = (c, ...items) => c.ui.el('div', { className: 'stack-sm career-break' }, items);
const row = (c, ...items) => c.ui.el('div', { className: 'row-wrap' }, items);
const note = (c, text) => c.ui.el('p', { className: 'text-sm text-secondary career-note' }, text);
const muted = (c, text) => c.ui.el('p', { className: 'text-sm text-muted' }, text);
const label = (c, text) => c.ui.el('span', { className: 'gd-field-label' }, text);
const cardSection = (c, title, ...items) => c.ui.card({ title, children: [stack(c, ...items)] });
const field = (c, labelText, type = 'text', other = {}) => c.ui.field({ label: labelText, type, ...other });
const opt = items => items.map(s => ({ label: s, value: s }));
const refresh = c => c.navigate(c.path, { replace: true });
const goal = c => c.settings.get('career.weeklyGoal', null);

/**
 * 注入求职模块作用域样式：全部引用 DESIGN.md 语义令牌，消除页面内联 style 与重复热区设置。
 */
function ensureCareerStyles() {
  if (typeof document === 'undefined' || document.getElementById('gd-career-module-styles')) return;
  const css = document.createElement('style');
  css.id = 'gd-career-module-styles';
  css.textContent = `
    .career-break {
      overflow-wrap: anywhere;
    }
    .career-note {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      margin: 0;
    }
    .career-prose {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      margin: 0;
      font-size: var(--fs-body);
      line-height: var(--lh-normal);
      color: var(--text-main);
    }
    .career-item-title {
      margin: 0;
      font-size: var(--fs-callout);
      font-weight: var(--fw-semibold);
      line-height: var(--lh-snug);
      color: var(--text-main);
    }
    .career-points {
      margin: 0;
      padding-left: 1.25em;
      display: flex;
      flex-direction: column;
      gap: var(--space-sm);
    }
    .career-points li {
      font-size: var(--fs-body);
      line-height: var(--lh-normal);
      color: var(--text-main);
      overflow-wrap: anywhere;
    }
    .career-form-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
    }
    .career-seg-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(68px, 1fr));
      gap: 2px;
      padding: 3px;
      background-color: var(--bg-subtle);
      border-radius: var(--radius-md);
    }
    .career-chip {
      min-width: var(--touch-min);
      padding: 10px 14px;
    }
    .career-card-btn {
      flex-shrink: 0;
      white-space: nowrap;
    }
    .career-undo-bar {
      padding: var(--space-2xs) var(--space-xs) var(--space-2xs) var(--space-md);
      border-radius: var(--radius-md);
      background-color: var(--color-success-soft);
      box-shadow: inset 0 0 0 1px var(--border-card);
    }
    .career-detail-meta {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-xs);
      margin-top: var(--space-2xs);
    }
    .career-detail-role {
      font-size: var(--fs-callout);
      font-weight: var(--fw-medium);
      color: var(--text-secondary);
    }
    .career-kv-list {
      display: flex;
      flex-direction: column;
    }
    .career-kv-row {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: var(--space-md);
      padding: var(--space-sm) 0;
      border-bottom: 1px solid var(--border-subtle);
      min-width: 0;
    }
    .career-kv-row:last-child {
      border-bottom: none;
    }
    .career-kv-key {
      flex-shrink: 0;
      font-size: var(--fs-footnote);
      color: var(--text-muted);
    }
    .career-kv-val {
      min-width: 0;
      font-size: var(--fs-callout);
      color: var(--text-main);
      text-align: right;
      overflow-wrap: anywhere;
    }
    .career-stat-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
    }
    .career-stat-box {
      background-color: var(--bg-surface);
      box-shadow: inset 0 0 0 1px var(--border-card);
      border-radius: var(--radius-lg);
      padding: var(--space-md) var(--space-lg);
      display: flex;
      flex-direction: column;
      gap: var(--space-2xs);
      min-width: 0;
    }
    .career-stat-num {
      font-family: var(--font-serif-head);
      font-size: var(--fs-title);
      font-weight: var(--fw-semibold);
      line-height: var(--lh-tight);
      color: var(--text-main);
      font-variant-numeric: lining-nums tabular-nums;
    }
    .career-ext-link {
      display: inline-flex;
      align-items: center;
      gap: var(--space-2xs);
      min-height: var(--touch-min);
      border-radius: var(--radius-sm);
      color: var(--color-primary);
      font-size: var(--fs-subhead);
      font-weight: var(--fw-medium);
      overflow-wrap: anywhere;
    }
    .career-details {
      border-top: 1px solid var(--border-subtle);
    }
    .career-summary {
      min-height: var(--touch-min);
      padding: 11px 0;
      border-radius: var(--radius-sm);
      font-size: var(--fs-subhead);
      font-weight: var(--fw-medium);
      line-height: var(--lh-snug);
      color: var(--text-secondary);
      cursor: pointer;
    }
    .career-details-plain > .career-summary {
      margin: -6px 0;
    }
    .career-details[open] > .career-summary,
    .career-details-plain[open] > .career-summary {
      margin-bottom: var(--space-xs);
    }
    .career-due-text {
      color: var(--color-warning);
      font-weight: var(--fw-semibold);
    }
  `;
  document.head.appendChild(css);
}

// save：写库按钮，用 saveButton（fn 里把写库那步包进 c.ui.saveMorph(b, task)）
function action(c, text, fn, variant = 'secondary', extraClass = '', save = false) {
  const make = (opts) => (save && c.ui.saveButton ? c.ui.saveButton(opts) : c.ui.button(opts));
  const b = make({
    text,
    variant,
    block: false,
    className: extraClass,
    onClick: async () => {
      if (b.disabled) return;
      b.disabled = true;
      let stayDisabled = false;
      try {
        stayDisabled = (await fn()) === 'disable';
      } catch (e) {
        c.toast(e.message || '保存失败，再试一次');
      } finally {
        if (!stayDisabled) b.disabled = false;
      }
    },
  });
  return b;
}

const block = b => { b.classList.add('gd-btn-block'); return b; };
const chip = (c, text, fn, variant = 'secondary') => action(c, text, fn, variant, 'career-chip');
const go = (c, text, path, variant = 'secondary') => action(c, text, () => c.navigate(path), variant);

const missing = (c, what) => c.ui.card({
  children: [
    c.ui.emptyState({
      title: '未找到' + what,
      description: '这条记录可能已被删除。',
      actionText: '返回投递列表',
      onAction: () => c.navigate('/career'),
    }),
  ],
});

const ownerCard = (c, a) => c.ui.card({
  className: 'gd-list-card',
  children: [
    c.ui.el('div', { className: 'gd-list' },
      c.ui.listItem({
        title: a.company + ' · ' + a.role,
        subtitle: '所属投递 · 查看详情',
        badgeText: a.status,
        badgeTone: L.statusTone(a.status),
        chevron: true,
        onClick: () => c.navigate(appPath(a.id)),
      })
    ),
  ],
});

function link(c, linkLabel, url) {
  try {
    if (!['https:', 'http:'].includes(new URL(url).protocol)) return muted(c, '链接无效');
  } catch {
    return muted(c, '链接无效');
  }
  return c.ui.el('a', {
    href: url,
    target: '_blank',
    rel: 'noopener noreferrer',
    className: 'career-ext-link',
    'data-press': '0.97',
  }, linkLabel);
}

// 列表徽标一律写阶段（竖着扫是同一种含义）；到期的条目把「过期 N 天 / 今天」用橙字放在副标题最前面。
function applicationRow(c, a, today, days) {
  const dueInfo = L.dueBadge(days);
  const sub = L.applicationSubtitle(a, today, { hideStatus: true, hideFollowUp: Boolean(dueInfo) }) || a.city || '';
  return c.ui.listItem({
    title: a.company + ' · ' + a.role,
    subtitle: dueInfo
      ? c.ui.el('span', null, c.ui.el('span', { className: 'career-due-text' }, dueInfo.text), sub ? ' · ' + sub : '')
      : sub,
    badgeText: a.status,
    badgeTone: L.statusTone(a.status),
    chevron: true,
    onClick: () => c.navigate(appPath(a.id)),
  });
}

function weekProgress(c, { weekCount, weeklyGoal }) {
  if (!weeklyGoal) {
    return muted(c, '本周已投 ' + weekCount + ' 份 · ' + (weeklyGoal === 0 ? '目标 0 份' : '可在设置中填写每周目标'));
  }
  return c.ui.progressBar({
    label: '本周投递',
    value: weekCount,
    max: weeklyGoal,
    rightText: weekCount + ' / ' + weeklyGoal + ' 份',
    status: weekCount >= weeklyGoal ? 'ok' : 'normal',
  });
}

function bindClearErrorOnInput(fields) {
  for (const f of Object.values(fields)) {
    f.input?.addEventListener?.('input', () => f.setError(''));
    f.input?.addEventListener?.('change', () => f.setError(''));
  }
}

function applyFieldErrors(fields, errors, { moreDetails, moreKeys = [] } = {}) {
  for (const f of Object.values(fields)) f.setError('');
  let firstKey = null;
  for (const [k, msg] of Object.entries(errors)) {
    if (!fields[k]) continue;
    fields[k].setError(msg);
    if (!firstKey) firstKey = k;
  }
  if (!firstKey) return;
  if (moreDetails && moreKeys.includes(firstKey)) moreDetails.open = true;
  fields[firstKey].input?.focus?.();
}

// 二级页左上角「返回」统一指向 /career/up：这里记住刚才所在的页面，再由 up 找到真正的上一级。
let lastPage = null;
export function rememberPage(page) {
  lastPage = page ? { path: page.path, query: { ...(page.query || {}) } } : null;
}
export async function up(el, c) {
  const from = lastPage;
  lastPage = null;
  c.navigate(await A.resolveBack(c, from), { replace: true });
}

// 状态按钮误点后的「撤销」与短暂防连点锁（防止原位连按两下连跳两级）。
const STATUS_LOCK_MS = 1200;
let pendingUndo = null;
let statusLock = null;

function renderCareerMore(c) {
  const section = c.ui.section ?? (({ title, children }) => c.ui.el('div', { className: 'gd-section' }, title ? c.ui.el('h2', { className: 'gd-section-title' }, title) : null, children));
  return section({
    title: '更多',
    children: [
      c.ui.card({
        className: 'gd-list-card',
        children: [
          c.ui.el(
            'div',
            { className: 'gd-list' },
            c.ui.listItem({
              title: '公司库',
              subtitle: '目标公司清单与一键新建投递',
              chevron: true,
              onClick: () => c.navigate('/career/companies'),
            }),
            c.ui.listItem({
              title: '投递统计',
              subtitle: '本周进度、进面转化率与各阶段数量',
              chevron: true,
              onClick: () => c.navigate('/career/stats'),
            }),
            c.ui.listItem({
              title: '求职设置',
              subtitle: '简历原文、每周目标与默认城市',
              chevron: true,
              onClick: () => c.navigate('/settings?section=career-settings'),
            })
          ),
        ],
      }),
    ],
  });
}

export async function home(el, c) {
  ensureCareerStyles();
  const today = c.date.todayKey();
  const [apps, weeklyGoal] = await Promise.all([c.db.getAll('applications'), goal(c)]);
  const section = c.ui.section ?? (({ title, children }) => c.ui.el('div', { className: 'gd-section' }, title ? c.ui.el('h2', { className: 'gd-section-title' }, title) : null, children));

  if (!apps.length) {
    el.append(
      c.ui.el(
        'div',
        { className: 'gd-conclusion' },
        c.ui.el('span', { className: 'gd-conclusion-scope' }, '求职跟进'),
        c.ui.el('p', { className: 'gd-conclusion-value' }, '还没有投递记录'),
        c.ui.el('p', { className: 'gd-conclusion-detail' }, '投出一份简历后随手记下，到期自动提醒跟进')
      ),
      block(go(c, '＋ 新增投递', '/career/new', 'primary')),
      renderCareerMore(c)
    );
    return;
  }

  const { summary: s, weekText, glance } = L.buildCareerGlance(apps, today, weeklyGoal);
  const due = L.dueApplications(apps, today);
  const dueMap = new Map(due.map(x => [x.application.id, x.overdueDays]));

  // 小字固定「今天」，说明固定写本周进度：公司名只在今日页那一行里列，这一页下方已经有「今天要处理」清单
  const conclusion = c.ui.el(
    'div',
    { className: 'gd-conclusion' },
    c.ui.el('span', { className: 'gd-conclusion-scope' }, '今天'),
    c.ui.el(
      'p',
      { className: s.dueCount > 0 ? 'gd-conclusion-value is-warning' : 'gd-conclusion-value' },
      glance.value
    ),
    c.ui.el('p', { className: 'gd-conclusion-detail' }, weekText)
  );

  let dueLedger = null;
  if (due.length > 0 && c.ui.ledger && c.ui.statusRow) {
    const dueRows = due.map(x => {
      const a = x.application;
      const isOverdue = x.overdueDays > 0;
      return c.ui.statusRow({
        label: isOverdue ? '过期' : '今天',
        value: a.company,
        detail: `${a.role} · ${isOverdue ? `过期 ${x.overdueDays} 天` : '今天跟进'}`,
        state: 'alert',
        onOpen: () => c.navigate(appPath(a.id)),
      }).el;
    });
    dueLedger = c.ui.ledger(dueRows, { title: '今天要处理' });
  }

  const search = field(c, '搜索公司', 'search', { placeholder: '输入公司名称筛选' });
  const listHost = c.ui.el('div');
  let segment = '进行中';

  const draw = () => {
    const filtered = L.filterApplications(apps, segment, search.getValue());
    const rows = L.sortApplications(filtered, segment);
    if (!rows.length) {
      const emptyTitle = search.getValue().trim() ? '没有匹配的公司记录' : '这一组还没有投递记录';
      listHost.replaceChildren(
        c.ui.card({
          children: [
            c.ui.emptyState({
              title: emptyTitle,
              actionText: search.getValue().trim() ? '清空筛选' : '',
              actionVariant: 'ghost',
              onAction: search.getValue().trim() ? () => { search.setValue(''); draw(); } : undefined,
              compact: true,
            }),
          ],
        })
      );
      return;
    }
    listHost.replaceChildren(
      c.ui.card({
        className: 'gd-list-card',
        children: [c.ui.el('div', { className: 'gd-list' }, rows.map(a => applicationRow(c, a, today, dueMap.get(a.id))))],
      })
    );
  };

  search.input.addEventListener('input', draw);
  const seg = c.ui.segmented({
    value: segment,
    options: opt(['进行中', '已结束', '全部']),
    onChange: nextSeg => { segment = nextSeg; draw(); },
  });
  draw();

  // dueLedger 没有到期项时为 null；append(null) 会把它渲染成文字「null」，所以只在有值时放进去
  el.append(
    ...[
      conclusion,
      block(go(c, '＋ 新增投递', '/career/new', 'primary')),
      dueLedger,
      section({
        title: '投递列表',
        children: [seg, search.el, listHost],
      }),
      renderCareerMore(c),
    ].filter(Boolean)
  );
}

export async function newApplication(el, c) {
  ensureCareerStyles();
  rememberPage(c);
  const co = c.query.company ? await c.db.get('companies', c.query.company) : null;
  if (c.query.company && !co) { el.append(missing(c, '公司')); return; }

  const city = await c.settings.get('career.defaultCity', '广州');
  let initialStatus = '已投';
  const statusSeg = c.ui.segmented({
    value: initialStatus,
    options: [
      { value: '已投', label: '已投' },
      { value: '待投', label: '待投' },
    ],
    onChange: s => { initialStatus = s; },
  });
  const statusField = c.ui.el('div', { className: 'gd-field' }, label(c, '当前状态'), statusSeg);

  const fields = {
    company: field(c, '公司', 'text', { value: co?.name || '', placeholder: '如 某科技公司', required: true }),
    role: field(c, '岗位', 'text', { placeholder: '如 Java 后端实习', required: true }),
    channel: field(c, '投递渠道', 'select', {
      options: [{ label: '未选择', value: '' }, ...opt(L.CHANNELS)],
      value: co?.channels.find(x => L.CHANNELS.includes(x)) || (co?.channels.length ? '其他' : ''),
    }),
    city: field(c, '城市', 'text', { value: city || '广州' }),
    link: field(c, '岗位链接', 'url', { placeholder: 'https://' }),
    nextFollowUp: field(c, '下次跟进', 'date', { hint: '留空且选「已投」时，自动设为 7 天后' }),
    notes: field(c, '备注', 'textarea', { rows: 3, placeholder: '选填：内推人、岗位要点等' }),
  };
  fields.company.input.readOnly = Boolean(co);
  bindClearErrorOnInput(fields);

  const moreDetails = c.ui.el('details', { className: 'career-details' },
    c.ui.el('summary', { className: 'career-summary', 'data-press': '0.985' }, '更多信息（链接、跟进日期、备注）'),
    stack(c, fields.link.el, fields.nextFollowUp.el, fields.notes.el)
  );

  const save = block(action(c, '保存投递', async () => {
    const values = Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, f.getValue()]));
    const check = L.validateApplicationInput(values, { checkFollowUp: true });
    if (!check.ok) {
      applyFieldErrors(fields, check.errors, { moreDetails, moreKeys: ['link', 'nextFollowUp', 'notes'] });
      return;
    }
    const ctx = { ...meta(c, 'app'), defaultCity: city || '广州' };
    const payload = { ...values, status: initialStatus };
    const record = co ? L.applicationFromCompany(co, payload, ctx) : L.createApplication(payload, ctx);
    await c.ui.saveMorph(save, () => c.db.put('applications', record));
    c.toast('已记下');
    c.navigate(appPath(record.id), { replace: true });
  }, 'primary', '', true));

  el.append(
    c.ui.card({
      title: co ? '从公司库新建' : '新增投递',
      children: [
        stack(c,
          statusField,
          fields.company.el,
          fields.role.el,
          c.ui.el('div', { className: 'career-form-grid' }, fields.channel.el, fields.city.el),
          moreDetails
        ),
      ],
      footer: save,
    })
  );
}

// 编辑基础信息：改动写入「状态与修改记录」；状态与跟进日期仍在详情页里改。
function editSheet(c, a, done) {
  const channels = [{ label: '未选择', value: '' }, ...opt(L.CHANNELS)];
  if (a.channel && !L.CHANNELS.includes(a.channel)) channels.push({ label: a.channel, value: a.channel });
  const fields = {
    company: field(c, '公司', 'text', { value: a.company, required: true }),
    role: field(c, '岗位', 'text', { value: a.role, required: true }),
    city: field(c, '城市', 'text', { value: a.city, required: true }),
    channel: field(c, '投递渠道', 'select', { options: channels, value: a.channel || '' }),
    link: field(c, '岗位链接', 'url', { value: a.link || '', placeholder: 'https://' }),
    notes: field(c, '备注', 'textarea', { value: a.notes || '', rows: 4 }),
  };
  bindClearErrorOnInput(fields);

  let sheet = null;
  const save = block(action(c, '保存修改', async () => {
    const values = Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, f.getValue()]));
    const check = L.validateApplicationInput(values, { keepChannel: a.channel || '' });
    if (!check.ok) {
      applyFieldErrors(fields, check.errors);
      return;
    }
    let saved = false;
    await c.ui.saveMorph(save, async () => { saved = await A.saveInfo(c, a.id, values); });
    sheet.close();
    if (saved) await done();
  }, 'primary', '', true));

  sheet = c.ui.openSheet({
    title: '编辑投递',
    content: stack(c,
      muted(c, '改动会记入修改记录，阶段和跟进日期在详情页直接改。'),
      fields.company.el,
      fields.role.el,
      c.ui.el('div', { className: 'career-form-grid' }, fields.channel.el, fields.city.el),
      fields.link.el,
      fields.notes.el
    ),
    footer: save,
  });
}

// 简历文字就地填写：和设置页的「求职设置 → 简历文字」是同一项，不用离开当前投递。
function resumeSheet(c, { resume, confirmText, then }) {
  const text = field(c, '简历文字', 'textarea', {
    value: resume,
    rows: 8,
    hint: '仅保存在本机；导出备份时会一并包含简历。',
  });
  text.input.addEventListener('input', () => text.setError(''));
  let sheet = null;
  const save = block(action(c, confirmText, async () => {
    if (!text.getValue().trim()) {
      text.setError('请先粘贴简历文字');
      text.input.focus();
      return;
    }
    let saved = null;
    if (c.ui.saveMorph) await c.ui.saveMorph(save, async () => { saved = await A.saveResume(c, text.getValue()); });
    else saved = await A.saveResume(c, text.getValue());
    sheet.close();
    c.toast('已保存');
    then?.(saved);
  }, 'primary', '', true));
  sheet = c.ui.openSheet({
    title: resume.trim() ? '修改简历' : '填写简历',
    content: stack(c,
      resume.trim() ? null : muted(c, '分析 JD 需要对照你的简历。粘贴纯文本即可，之后在设置里也能改。'),
      text.el
    ),
    footer: save,
  });
}

export async function detail(el, c) {
  ensureCareerStyles();
  const a = await c.db.get('applications', c.params.id);
  if (!a) { el.append(missing(c, '投递')); return; }
  const today = c.date.todayKey();
  const reports = (await c.db.getByIndex('jdReports', 'applicationId', a.id)).sort((x, y) => y.createdAt.localeCompare(x.createdAt));
  const undo = pendingUndo?.appId === a.id ? pendingUndo.token : null;
  pendingUndo = null;

  // JD 草稿：输入停顿后、失焦、切页、切后台或关闭时写进这条投递，回来时自动恢复。
  const draft = L.jdDraftOf(a);
  const jd = field(c, '岗位描述原文', 'textarea', { placeholder: '粘贴该岗位的 JD 文本', rows: 4, value: draft });
  const draftNote = muted(c, draft
    ? '已恢复' + (L.formatStamp(a.jdDraftAt) ? ' ' + L.formatStamp(a.jdDraftAt) + ' ' : '') + '自动保存的草稿，保存报告后自动清除。'
    : '粘贴后自动存为草稿，切页或切到后台也不会丢。');
  const saver = createDraftSaver({
    initial: draft,
    save: async text => {
      const saved = await A.saveDraft(c, a.id, text);
      draftNote.textContent = text.trim() ? '草稿已自动保存（' + L.formatStamp(saved.jdDraftAt) + '）' : '草稿已清空。';
    },
    onError: e => c.toast('JD 草稿没能保存：' + (e.message || '请重试')),
  });
  const keep = () => { saver.schedule(jd.getValue()); return saver.flush(); };
  jd.input.addEventListener('input', () => {
    jd.setError('');
    saver.schedule(jd.getValue());
  });
  jd.input.addEventListener('blur', keep);
  const stopLifecycle = bindDraftLifecycle({ node: jd.input, path: c.path, flush: keep });
  const disposeDraft = () => { stopLifecycle(); saver.cancel(); };
  // 整页重绘前先写完草稿并解绑旧监听，重绘后才不会读到旧内容或重复监听。
  const reload = async () => { await keep(); disposeDraft(); refresh(c); };

  const section = c.ui.section ?? (({ title, children }) => c.ui.el('div', { className: 'gd-section' }, title ? c.ui.el('h2', { className: 'gd-section-title' }, title) : null, children));
  const editBtn = c.ui.button({
    text: '编辑',
    variant: 'tinted',
    size: 'compact',
    onClick: () => editSheet(c, a, reload),
  });

  const followText = L.isEndedStatus(a.status)
    ? '本条投递已结束'
    : '下次跟进：' + L.followUpLabel(a.nextFollowUp, today);
  const scoreExtra = a.matchScore != null ? ` · 匹配 ${a.matchScore} / 10` : '';

  const head = c.ui.el(
    'div',
    { className: 'gd-conclusion' },
    c.ui.el(
      'div',
      { className: 'gd-conclusion-row' },
      c.ui.el(
        'div',
        { className: 'gd-conclusion-main' },
        c.ui.el('span', { className: 'gd-conclusion-scope' }, [a.city, a.channel].filter(Boolean).join(' · ') || '投递详情'),
        c.ui.el('p', { className: 'gd-conclusion-value' }, a.company),
        c.ui.el(
          'div',
          { className: 'career-detail-meta' },
          c.ui.el('span', { className: 'career-detail-role' }, a.role),
          c.ui.badge(a.status, L.statusTone(a.status))
        ),
        c.ui.el('p', { className: 'gd-conclusion-detail' }, followText + scoreExtra)
      ),
      editBtn
    )
  );

  const next = L.nextStatuses(a);
  const undoBar = undo
    ? c.ui.el('div', { className: 'row-between career-undo-bar', role: 'status' },
        c.ui.el('span', { className: 'text-sm' }, '已改为「' + a.status + '」'),
        c.ui.button({
          text: '撤销',
          variant: 'tinted',
          size: 'compact',
          onClick: async () => {
            statusLock = null;
            await A.undoStatus(c, a.id, undo);
            await reload();
          },
        })
      )
    : null;
  if (undoBar && !reduced() && typeof undoBar.animate === 'function') {
    springAnimate(undoBar, SPRING.pop, (v) => ({
      translate: `0 ${lerp(10, 0, v).toFixed(2)}px`,
      scale: lerp(0.96, 1, v),
      opacity: unit(v * 1.6),
    }));
  }

  const visibleStatuses = [a.status, ...next];
  const statusButtons = visibleStatuses.map(s => {
    const isCurrent = s === a.status;
    const btn = c.ui.el(
      'button',
      {
        type: 'button',
        role: 'tab',
        className: isCurrent ? 'gd-segmented-btn is-active' : 'gd-segmented-btn',
        'data-press': '0.95',
        'aria-selected': isCurrent ? 'true' : 'false',
        onClick: async () => {
          if (isCurrent || btn.disabled) return;
          btn.disabled = true;
          try {
            const res = await A.changeStatus(c, a.id, s);
            pendingUndo = res.undo ? { appId: a.id, token: res.undo } : null;
            statusLock = { appId: a.id, until: Date.now() + STATUS_LOCK_MS };
            await reload();
          } catch (e) {
            c.toast(e.message || '保存失败，再试一次');
            btn.disabled = false;
          }
        },
      },
      s
    );
    return btn;
  });

  const lockRemain = statusLock?.appId === a.id ? statusLock.until - Date.now() : 0;
  if (lockRemain > 0) {
    for (const btn of statusButtons) {
      if (!btn.classList?.contains?.('is-active')) btn.disabled = true;
    }
    setTimeout(() => {
      for (const btn of statusButtons) {
        if (btn.isConnected) btn.disabled = false;
      }
    }, lockRemain);
  }

  const statuses = next.length
    ? stack(
        c,
        label(c, '当前阶段（点选推进）'),
        c.ui.el('div', { className: 'career-seg-grid', role: 'tablist', 'aria-label': '投递阶段' }, statusButtons)
      )
    : muted(c, '本条投递已结束。');

  const snoozeLabels = { 3: '3 天后', 7: '1 周后', 14: '2 周后' };
  const dateField = field(c, '自选跟进日期', 'date', {
    value: a.nextFollowUp,
    hint: '选择日期后自动保存',
  });
  dateField.input.addEventListener('change', async () => {
    const val = dateField.getValue();
    if (val !== '' && !c.date.isValidDateKey(val)) {
      dateField.setError('请选择有效的跟进日期');
      return;
    }
    dateField.setError('');
    if (val === (a.nextFollowUp || '')) return;
    await A.setFollowUpDate(c, a.id, val);
    await reload();
  });

  const clearFollowBtn = a.nextFollowUp
    ? chip(c, '不设', async () => {
        await A.setFollowUpDate(c, a.id, '');
        await reload();
      }, 'ghost')
    : null;

  const followUp = next.length
    ? c.ui.el('div', { className: 'stack-sm gd-divider-top' },
        label(c, '调整下次跟进'),
        row(c,
          ...L.FOLLOW_UP_DAYS.map(d => chip(c, snoozeLabels[d] || d + ' 天后', async () => {
            await A.snooze(c, a.id, d);
            await reload();
          })),
          clearFollowBtn
        ),
        dateField.el
      )
    : null;

  const kvRows = [
    ['所在城市', a.city || '未填写'],
    ['投递渠道', a.channel || '未选择'],
    ...(a.link ? [['岗位链接', link(c, '打开招聘页', a.link)]] : []),
    ...(a.notes ? [['备注', a.notes]] : []),
  ].map(([k, v]) =>
    c.ui.el(
      'div',
      { className: 'career-kv-row' },
      c.ui.el('span', { className: 'career-kv-key' }, k),
      typeof v === 'string' ? c.ui.el('span', { className: 'career-kv-val' }, v) : v
    )
  );

  const history = c.ui.el('details', { className: 'career-details' },
    c.ui.el('summary', { className: 'career-summary', 'data-press': '0.985' }, '状态与修改记录（' + a.history.length + '）'),
    stack(c, ...a.history.slice().reverse().map(h => note(c, L.historyLine(h, { today }))))
  );

  const bridge = (raw, resume) => c.ai.openSheet({
    title: 'JD 匹配分析',
    description: '提示词含简历原文，仅在你主动复制并发送后才会交给外部 AI。',
    prompt: buildJdPrompt(raw, resume),
    validator: v => validateJdReport(v, resume),
    renderPreview: (v, host) => host.replaceChildren(...reportCards(c, v)),
    confirmText: '保存 JD 报告',
    onConfirm: async v => {
      const report = await A.saveReport(c, a.id, v, { jd: raw, resume });
      disposeDraft();
      c.navigate(reportPath(report.id));
    },
  });

  const analyze = action(c, '让 AI 分析', async () => {
    await keep();
    const raw = jd.getValue();
    if (!raw.trim()) {
      jd.setError('请先粘贴岗位描述原文');
      jd.input.focus();
      return;
    }
    jd.setError('');
    const resume = await c.settings.get('career.resumeText', '');
    if (!resume.trim()) {
      resumeSheet(c, { resume, confirmText: '保存并继续分析', then: text => bridge(raw, text) });
      return;
    }
    bridge(raw, resume);
  }, 'tinted');

  const resumeBtn = action(c, '修改简历', async () =>
    resumeSheet(c, { resume: await c.settings.get('career.resumeText', ''), confirmText: '保存简历' }),
    'ghost'
  );
  const reuseBtn = reports[0]?.jd
    ? action(c, '填入上次 JD', async () => {
        jd.setValue(reports[0].jd);
        jd.setError('');
        await keep();
        c.toast('已填入');
      }, 'ghost')
    : null;

  const questionsList = Array.isArray(a.questions) ? a.questions : [];
  const preparedCount = questionsList.filter(q => q?.prepared).length;
  const prepSub = questionsList.length
    ? '已准备 ' + preparedCount + ' / ' + questionsList.length + ' 题'
    : '还没有加入面试题';

  const entryItems = [
    c.ui.listItem({
      title: '面试准备',
      subtitle: prepSub,
      badgeText: questionsList.length && preparedCount === questionsList.length ? '已准备' : '',
      badgeTone: 'success',
      chevron: true,
      onClick: () => c.navigate(appPath(a.id) + '/questions'),
    }),
    ...reports.map(r => c.ui.listItem({
      title: `JD 报告 · ${r.verdict}`,
      subtitle: `${L.displayDate(c.date.toDateKey(new Date(r.createdAt)), today)} · 匹配 ${r.matchScore} / 10`,
      chevron: true,
      onClick: () => c.navigate(reportPath(r.id)),
    })),
  ];

  // 删除放在自己的表面上：浅红底直接落在灰色页面上时红字对比度只有 4.4:1，落在白表面上才达到 AA
  const remove = c.ui.card({
    children: [block(action(c, '删除这条投递', async () => {
      await keep();
      if (await A.removeApplication(c, a.id)) disposeDraft();
    }, 'danger'))],
  });

  el.append(
    head,
    c.ui.card({ children: [stack(c, undoBar, statuses, followUp)] }),
    section({
      title: '投递信息',
      children: [c.ui.card({ children: [c.ui.el('div', { className: 'career-kv-list' }, kvRows), history] })],
    }),
    section({
      title: '准备与报告',
      children: [c.ui.card({ className: 'gd-list-card', children: [c.ui.el('div', { className: 'gd-list' }, entryItems)] })],
    }),
    cardSection(c, 'JD 匹配分析', jd.el, draftNote, row(c, analyze, resumeBtn, reuseBtn)),
    remove
  );
}

function reportCards(c, r, questionAction) {
  const section = c.ui.section ?? (({ title, children }) => c.ui.el('div', { className: 'gd-section' }, title ? c.ui.el('h2', { className: 'gd-section-title' }, title) : null, children));
  const parts = [
    ['硬性要求', r.hardRequirements, 'item', 'status'],
    ['匹配点与简历证据', r.matches, 'point', 'evidence'],
    ['差距与补足办法', r.gaps, 'gap', 'howToFix'],
    ['简历修改建议', r.resumeEdits, 'original', 'suggestion'],
  ];
  const verdictTone = r.verdict === '投' ? 'success' : r.verdict === '谨慎投' ? 'warning' : 'default';
  return [
    c.ui.el(
      'div',
      { className: 'gd-conclusion' },
      c.ui.el('span', { className: 'gd-conclusion-scope' }, '匹配结论'),
      c.ui.el(
        'div',
        { className: 'career-detail-meta' },
        c.ui.el('p', { className: 'gd-conclusion-value' }, `${r.matchScore} / 10`),
        c.ui.badge(r.verdict, verdictTone)
      )
    ),
    ...parts.map(([title, items, k, v]) =>
      section({
        title,
        children: [
          c.ui.card({
            children: [
              items.length
                ? c.ui.el(
                    'ul',
                    { className: 'career-points' },
                    items.map(i =>
                      c.ui.el(
                        'li',
                        null,
                        c.ui.el('p', { className: 'career-item-title' }, i[k]),
                        c.ui.el('p', { className: 'career-prose text-secondary' }, i[v])
                      )
                    )
                  )
                : muted(c, '未列出'),
            ],
          }),
        ],
      })
    ),
    section({
      title: '面试题',
      children: [
        c.ui.card({
          children: [
            r.interviewQuestions.length
              ? c.ui.el(
                  'ol',
                  { className: 'career-points' },
                  r.interviewQuestions.map(q =>
                    c.ui.el('li', null, stack(c, c.ui.el('p', { className: 'career-prose' }, q), questionAction?.(q)))
                  )
                )
              : muted(c, '未列出'),
          ],
        }),
      ],
    }),
  ];
}

export async function reportView(el, c) {
  ensureCareerStyles();
  rememberPage(c);
  const r = await c.db.get('jdReports', c.params.id);
  if (!r) { el.append(missing(c, '报告')); return; }
  const a = await c.db.get('applications', r.applicationId);
  const jdBox = r.jd
    ? c.ui.card({
        children: [
          c.ui.el('details', { className: 'career-details-plain' },
            c.ui.el('summary', { className: 'career-summary font-semibold', 'data-press': '0.985' }, '查看分析时的岗位描述原文'),
            c.ui.el('p', { className: 'career-prose text-secondary' }, r.jd)
          ),
        ],
      })
    : null;

  // jdBox（报告没有岗位原文时）和「查看面试准备」（所属投递已删除时）可能为 null，append(null) 会渲染出文字「null」
  el.append(...[
    a ? ownerCard(c, a) : muted(c, '所属投递已删除'),
    ...reportCards(c, r, a ? q => {
      const btn = action(c, '加入面试准备', async () => {
        await A.mutate(c, a.id, cur => L.addQuestion(cur, q, meta(c, 'q')));
        btn.textContent = '已加入面试准备';
        c.toast('已加入');
        return 'disable';
      }, 'tinted');
      if (a.questions.some(x => x.question === q.trim())) {
        btn.textContent = '已加入面试准备';
        btn.disabled = true;
      }
      return btn;
    } : null),
    jdBox,
    a ? block(go(c, '查看面试准备', appPath(a.id) + '/questions', 'primary')) : null,
  ].filter(Boolean));
}

export async function questions(el, c) {
  ensureCareerStyles();
  rememberPage(c);
  const a = await c.db.get('applications', c.params.id);
  if (!a) { el.append(missing(c, '投递')); return; }
  el.append(ownerCard(c, a));

  if (!a.questions.length) {
    el.append(
      c.ui.card({
        children: [
          c.ui.emptyState({
            title: '还没有面试题',
            description: '在投递详情做 JD 匹配分析后，可以把生成的题目加进来。',
            actionText: '去投递详情',
            actionVariant: 'primary',
            onAction: () => c.navigate(appPath(a.id)),
          }),
        ],
      })
    );
    return;
  }

  for (const q of a.questions) {
    let isPrepared = Boolean(q.prepared);
    const answer = field(c, '回答要点', 'textarea', {
      value: q.answer,
      rows: 4,
      placeholder: '写几个关键词或项目例子即可',
    });
    const statusSeg = c.ui.segmented({
      value: isPrepared ? '已准备' : '待准备',
      options: opt(['待准备', '已准备']),
      onChange: async nextVal => {
        isPrepared = nextVal === '已准备';
        await A.mutate(c, a.id, cur => L.updateQuestion(cur, q.id, answer.getValue(), isPrepared, c.date.nowISO()));
        c.toast('已保存');
      },
    });
    const saveAnsBtn = action(c, '保存回答', async () => {
      const write = () => A.mutate(c, a.id, cur => L.updateQuestion(cur, q.id, answer.getValue(), isPrepared, c.date.nowISO()));
      if (c.ui.saveMorph) await c.ui.saveMorph(saveAnsBtn, write);
      else await write();
      c.toast('已保存');
      c.ui.resetMorph?.(saveAnsBtn);
    }, 'tinted', '', true);
    el.append(
      c.ui.card({
        children: [
          stack(
            c,
            c.ui.el('h3', { className: 'career-item-title' }, q.question),
            c.ui.el('div', { className: 'gd-field' }, label(c, '准备状态'), statusSeg),
            answer.el,
            saveAnsBtn
          ),
        ],
      })
    );
  }
}

function openCompanySheet(c, co, appCount, today) {
  let sheet = null;
  const body = stack(
    c,
    c.ui.el(
      'div',
      { className: 'career-kv-list' },
      [
        ['行业方向', co.sector],
        ['所在区域', co.district],
        ['匹配评估', co.match],
        ['投递渠道', co.channels.join('、') || '未知'],
        ['技术栈', co.techStack],
        ['已建投递', `${appCount} 条`],
      ].map(([k, v]) =>
        c.ui.el(
          'div',
          { className: 'career-kv-row' },
          c.ui.el('span', { className: 'career-kv-key' }, k),
          c.ui.el('span', { className: 'career-kv-val' }, v)
        )
      )
    ),
    c.ui.el('p', { className: 'career-prose text-secondary' }, co.matchReason),
    ...(co.sources.length
      ? [stack(c, label(c, '信息来源'), ...co.sources.map(s => link(c, s.title + ' · ' + L.displayDate(s.date, today), s.url)))]
      : [])
  );

  const createBtn = c.ui.button({
    text: '新建投递',
    variant: 'primary',
    block: true,
    onClick: () => {
      sheet?.close();
      c.navigate('/career/new?company=' + encodeURIComponent(co.id));
    },
  });

  sheet = c.ui.openSheet({
    title: '公司详情',
    content: body,
    footer: createBtn,
  });
}

export async function companies(el, c) {
  ensureCareerStyles();
  const today = c.date.todayKey();
  const [rawCompanies, apps] = await Promise.all([c.db.getAll('companies'), c.db.getAll('applications')]);
  const list = rawCompanies.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  const section = c.ui.section ?? (({ title, children }) => c.ui.el('div', { className: 'gd-section' }, title ? c.ui.el('h2', { className: 'gd-section-title' }, title) : null, children));

  const json = field(c, '粘贴公司数据', 'textarea', {
    placeholder: '粘贴整理好的公司列表，或在上方从文件导入',
    rows: 4,
    hint: '同名公司会自动跳过，不会覆盖已有记录。',
  });
  json.input.addEventListener('input', () => json.setError(''));

  const picker = field(c, '从文件导入', 'file');
  picker.input.accept = '.json,application/json,text/plain';
  picker.input.addEventListener('change', async () => {
    try {
      if (picker.input.files[0]) {
        json.setValue(await picker.input.files[0].text());
        json.setError('');
      }
    } catch {
      c.toast('读取文件失败');
    }
  });

  const submit = action(c, '导入公司', async () => {
    const r = L.parseCompanyImport(json.getValue(), await c.db.getAll('companies'));
    if (!r.ok) {
      json.setError(r.errors.join('；'));
      json.input.focus();
      return;
    }
    json.setError('');
    await c.db.putMany('companies', r.data.map(x => L.companyRecord(x, meta(c, 'co'))));
    c.toast('已导入 ' + r.data.length + ' 家');
    refresh(c);
  }, list.length ? 'tinted' : 'primary');

  const importCard = c.ui.card({
    children: [
      c.ui.el('details', { className: 'career-details-plain', open: list.length === 0 },
        c.ui.el('summary', { className: 'career-summary font-semibold', 'data-press': '0.985' }, '导入公司数据'),
        stack(c, picker.el, json.el, block(submit))
      ),
    ],
  });

  if (!list.length) {
    el.append(
      c.ui.card({
        children: [
          c.ui.emptyState({
            title: '还没有公司记录',
            description: '在下方选择文件或粘贴公司列表即可批量导入。',
            compact: true,
          }),
        ],
      }),
      importCard
    );
    return;
  }

  const countFor = co =>
    apps.filter(a => a.companyId === co.id || String(a.company || '').trim().toLowerCase() === co.name.trim().toLowerCase()).length;

  const companyRows = list.map(co => {
    const appCount = countFor(co);
    const subParts = [co.district !== '未知' ? co.district : '', co.sector].filter(Boolean);
    return c.ui.listItem({
      title: co.name,
      subtitle: subParts.join(' · '),
      right: appCount > 0 ? `已投 ${appCount}` : '未投',
      badgeText: co.match === '高' ? '匹配高' : '',
      badgeTone: 'success',
      chevron: true,
      onClick: () => openCompanySheet(c, co, appCount, today),
    });
  });

  el.append(
    section({
      title: `公司库（${list.length}）`,
      children: [
        c.ui.card({
          className: 'gd-list-card',
          children: [c.ui.el('div', { className: 'gd-list' }, companyRows)],
        }),
      ],
    }),
    importCard
  );
}

export async function stats(el, c) {
  ensureCareerStyles();
  const apps = await c.db.getAll('applications');
  const section = c.ui.section ?? (({ title, children }) => c.ui.el('div', { className: 'gd-section' }, title ? c.ui.el('h2', { className: 'gd-section-title' }, title) : null, children));
  if (!apps.length) {
    el.append(
      c.ui.card({
        children: [
          c.ui.emptyState({
            title: '还没有统计数据',
            description: '新增投递后会自动汇总本周进度与进面转化率。',
            actionText: '＋ 新增投递',
            actionVariant: 'primary',
            onAction: () => c.navigate('/career/new'),
          }),
        ],
      })
    );
    return;
  }
  const s = L.careerStats(apps, c.date.todayKey(), await goal(c));
  const mainVal = s.weeklyGoal ? `${s.weekCount} / ${s.weeklyGoal} 份` : `${s.weekCount} 份`;
  const hitGoal = Boolean(s.weeklyGoal && s.weekCount >= s.weeklyGoal);

  const conclusion = c.ui.el(
    'div',
    { className: 'gd-conclusion' },
    c.ui.el('span', { className: 'gd-conclusion-scope' }, '本周已投'),
    c.ui.el('p', { className: hitGoal ? 'gd-conclusion-value is-success' : 'gd-conclusion-value' }, mainVal),
    c.ui.el(
      'p',
      { className: 'gd-conclusion-detail' },
      s.weeklyGoal
        ? hitGoal
          ? '已达本周投递目标'
          : `还差 ${s.weeklyGoal - s.weekCount} 份达标`
        : '可在求职设置填写每周目标'
    )
  );

  const statBoxes = c.ui.el(
    'div',
    { className: 'career-stat-grid' },
    c.ui.el(
      'div',
      { className: 'career-stat-box' },
      c.ui.el('span', { className: 'gd-section-meta' }, '累计已投'),
      c.ui.el('span', { className: 'career-stat-num' }, `${s.applied} 份`),
      c.ui.el('span', { className: 'gd-section-meta' }, `共 ${apps.length} 条记录`)
    ),
    c.ui.el(
      'div',
      { className: 'career-stat-box' },
      c.ui.el('span', { className: 'gd-section-meta' }, '进面转化率'),
      c.ui.el('span', { className: 'career-stat-num' }, `${Math.round(s.interviewRate * 100)}%`),
      c.ui.el('span', { className: 'gd-section-meta' }, `${s.interviewed} / ${s.applied} 份进面`)
    )
  );

  const chartHost = c.ui.el('div');
  if (c.charts?.barChart) {
    c.charts.barChart(
      chartHost,
      L.STATUSES.map(k => ({
        label: k,
        value: s.counts[k],
        status: k === 'Offer' ? 'ok' : undefined,
      })),
      { height: 170, ariaLabel: '各阶段投递数量柱状图' }
    );
  } else {
    chartHost.append(
      ...L.STATUSES.map(k =>
        c.ui.progressBar({
          label: k,
          value: s.counts[k],
          max: Math.max(1, ...Object.values(s.counts)),
          rightText: s.counts[k] + ' 份',
        })
      )
    );
  }

  const stageRows = L.STATUSES.filter(k => s.counts[k] > 0).map(k =>
    c.ui.listItem({
      title: k,
      right: `${s.counts[k]} 份`,
    })
  );

  el.append(
    conclusion,
    statBoxes,
    section({
      title: '各阶段分布',
      children: [
        c.ui.card({ children: [chartHost] }),
        ...(stageRows.length ? [c.ui.card({ className: 'gd-list-card', children: [c.ui.el('div', { className: 'gd-list' }, stageRows)] })] : []),
      ],
    })
  );
}

/**
 * 今日清单「求职」一行（v3）：与求职首页结论块共用 buildCareerGlance。
 */
export async function todayCards(c) {
  ensureCareerStyles();
  const today = c.date.todayKey();
  const { summary: s, glance } = L.buildCareerGlance(await c.db.getAll('applications'), today, await goal(c));
  return [{ id: 'career-follow-ups', title: '求职跟进', group: s.group, priority: 30, glance }];
}

export async function settings(el, c) {
  ensureCareerStyles();
  const resume = field(c, '简历文字', 'textarea', {
    value: await c.settings.get('career.resumeText', ''),
    rows: 5,
    hint: '修改后自动保存；仅保存在本机，导出备份时会包含简历。',
    onChange: async val => {
      await c.settings.set('career.resumeText', val);
      c.toast('已保存');
    },
  });

  const target = field(c, '每周投递目标', 'number', {
    value: await goal(c),
    min: 0,
    step: 1,
    unit: '份',
    placeholder: '未设置',
    hint: '修改后自动保存，留空表示不设目标',
  });
  target.input.addEventListener('input', () => target.setError(''));
  target.input.addEventListener('change', async () => {
    const n = target.getValue();
    if (target.input.validity?.badInput || (n !== null && (!Number.isSafeInteger(n) || n < 0))) {
      target.setError('请输入非负整数，或留空');
      return;
    }
    target.setError('');
    await c.settings.set('career.weeklyGoal', n);
    c.toast('已保存');
  });

  const city = field(c, '默认城市', 'text', {
    value: await c.settings.get('career.defaultCity', '广州'),
    hint: '修改后自动保存，新增投递时默认填入',
    onChange: async val => {
      const next = String(val || '').trim() || '广州';
      city.setValue(next);
      await c.settings.set('career.defaultCity', next);
      c.toast('已保存');
    },
  });

  el.append(resume.el, target.el, city.el);
}
