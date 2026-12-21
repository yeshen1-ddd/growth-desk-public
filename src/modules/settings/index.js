import { showBackupReceipt } from '../../ui/backup-receipt.js';
import { QUICK_ACTIONS } from '../../core/quick-actions.js';
/**
 * 设置页模块（框架内置）
 * 分组（顶部横向目录支持高亮当前分组并一键跳转；支持 #/settings?section=backup 等直达）：
 * 1. 通用：外观（跟随系统 / 浅色 / 深色）、问候称呼、重新打开首次引导
 * 2. AI 识别：Gemini 直连密钥管理（仅显末四位、不进备份）、模型名称与连接测试
 * 3. 模块设置：各模块注册的专属设置分组（settingsSections）
 * 4. 数据：导出备份与导入恢复（合并 / 完全替换）、苹果健康快捷指令导入说明入口
 * 5. 工具：AI 桥接演示与自检
 * 6. 关于：本地存储用量、持久化存储状态、版本号与检查更新
 * 7. 危险操作：清空全部本地数据（置于末尾、红色按钮、二次确认）
 */
import { serverCard } from './server.js';
import { planImportCard } from './plan-import.js';
import { readGymBackup, gymCounts } from '../../core/gym-backup.js';
import { STORES, APP_VERSION, SCHEMA_VERSION, STORE_NAMES } from '../../core/schema.js';
import {
  LAST_BACKUP_SETTING_KEY,
  deliverBackup, largePhotoBackup,
  importBackup, validateBackupPayload,
  readReminderStatus, REMINDER_INTERVAL_KEY, reminderInterval,
} from '../../core/backup.js';
import {
  AI_API_KEY_SETTING,
  AI_MODEL_SETTING,
  DEFAULT_AI_MODEL,
  maskApiKey,
  normalizeModelName,
  resolveAIConfig,
  testAIConnection,
} from '../../core/ai-client.js';
import { COMPAT, PROVIDER_SETTING, BASE_SETTING, MODEL_SETTING, KEY_SETTING, serviceName, normalizeBaseURL } from '../../core/compatible-provider.js';
import { getStorageEstimate, requestPersistentStorage } from '../../core/db.js';
import { openOnboardingSheet } from '../../ui/onboarding.js';
import { checkDraw } from '../../ui/motion.js';

const RESTORE_CHECK_HTML =
  '<span class="gd-check-chip-fill" data-fx-fill></span><svg viewBox="0 0 24 24" aria-hidden="true"><path data-fx-tick pathLength="1" d="M5.5 12.5l4.2 4.2L18.5 8"/></svg>';
const RESTORE_CHEV_HTML =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';

function makeSaveBtn(ui, opts) {
  return ui.saveButton ? ui.saveButton(opts) : ui.button(opts);
}

function runMorph(ui, btn, task, opts) {
  return ui.saveMorph ? ui.saveMorph(btn, task, opts) : Promise.resolve().then(() => task?.());
}

function runResetMorph(ui, btn) {
  ui.resetMorph?.(btn);
}

function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '未知';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatISOToLocal(isoStr) {
  if (!isoStr) return '从未备份';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '未知';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function prefersReducedMotion() {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** 滚动到设置页内某个分组（目录与 ?section= 直达共用） */
function scrollToAnchor(id, smooth = true) {
  if (typeof document === 'undefined') return;
  const target = document.getElementById(id);
  if (!target) return;
  target.scrollIntoView({ block: 'start', behavior: smooth && !prefersReducedMotion() ? 'smooth' : 'auto' });
}

function noteTagTone(tag) {
  if (tag === '学到的') return 'primary';
  if (tag === '灵感') return 'success';
  if (tag === '卡点') return 'warning';
  return 'default';
}

/** 外观与基础偏好 */
async function renderGeneralCard(ctx) {
  const nickname = await ctx.settings.get('app.nickname', '');
  const currentTheme = ctx.theme.get();

  const themeSegmented = ctx.ui.segmented({
    value: currentTheme,
    options: [
      { value: 'system', label: '跟随系统' },
      { value: 'light', label: '浅色' },
      { value: 'dark', label: '深色' },
    ],
    onChange: async (nextTheme) => {
      ctx.theme.set(nextTheme);
      await ctx.settings.set('app.theme', nextTheme);
      ctx.toast('已保存');
    },
  });

  const nickField = ctx.ui.field({
    label: '今日问候称呼（选填）',
    type: 'text',
    value: nickname,
    placeholder: '留空则只显示时段问候',
    hint: '修改后自动保存',
    onChange: async (val) => {
      await ctx.settings.set('app.nickname', String(val || '').trim());
      ctx.toast('已保存');
    },
  });

  return ctx.ui.card({
    title: '外观与基础偏好',
    children: [
      ctx.ui.el(
        'div',
        { className: 'gd-field' },
        ctx.ui.el('span', { className: 'gd-field-label' }, '深浅色模式'),
        themeSegmented
      ),
      nickField.el,
      ctx.ui.button({
        text: '重新打开首次使用引导',
        variant: 'ghost',
        onClick: () => {
          openOnboardingSheet(ctx, () => ctx.navigate('/settings', { replace: true }));
        },
      }),
    ],
  });
}

/** 各模块注册的设置分组；返回 [{ node, moduleId, moduleTitle }] */
async function renderModuleSections(ctx) {
  const out = [];
  for (const mod of ctx.modules) {
    if (!Array.isArray(mod.settingsSections) || mod.settingsSections.length === 0) continue;
    for (const sec of mod.settingsSections) {
      const secBody = ctx.ui.el('div', { className: 'stack-md' });
      if (Array.isArray(sec.fields)) {
        for (const fSpec of sec.fields) {
          const curVal = await ctx.settings.get(fSpec.key, fSpec.defaultValue ?? '');
          const ctrl = ctx.ui.field({
            ...fSpec,
            value: curVal,
            onChange: async (nextVal) => {
              await ctx.settings.set(fSpec.key, nextVal);
              ctx.toast('已保存');
            },
          });
          secBody.appendChild(ctrl.el);
        }
      }
      if (typeof sec.render === 'function') {
        await sec.render(secBody, ctx);
      }
      out.push({
        moduleId: mod.id,
        moduleTitle: mod.title,
        node: ctx.ui.card({
          id: `set-${sec.id || mod.id}`,
          title: sec.title || `${mod.title}设置`,
          subtitle: sec.description || '',
          children: [secBody],
        }),
      });
    }
  }
  return out;
}

/** 数据：导出备份与导入恢复 */
async function renderBackupCard(ctx) {
  const lastBackupAt = await ctx.settings.get(LAST_BACKUP_SETTING_KEY, null);
  const backupStatus = await readReminderStatus(ctx.settings);
  const interval = ctx.ui.field({
    type: 'number',
    min: 0,
    max: 365,
    step: 1,
    unit: '天',
    label: '提醒间隔（天）',
    hint: '默认 7 天，填 0 关闭；最多 365 天',
    value: String(reminderInterval(await ctx.settings.get(REMINDER_INTERVAL_KEY))),
  });
  interval.input?.addEventListener?.('input', () => interval.setError(''));
  const saveInterval = makeSaveBtn(ctx.ui, {
    text: '保存提醒间隔',
    variant: 'tinted',
    block: true,
    onClick: async () => {
      if (saveInterval.disabled) return;
      const n = interval.getValue();
      if (!Number.isInteger(n) || n < 0 || n > 365) {
        interval.setError('请输入 0 到 365 的整数');
        interval.input?.focus?.();
        return;
      }
      await runMorph(ctx.ui, saveInterval, () => ctx.settings.set(REMINDER_INTERVAL_KEY, n));
      ctx.toast(n ? '已更新备份提醒' : '已关闭备份提醒');
      ctx.navigate('/settings?section=backup', { replace: true });
    },
  });
  let totalRecords = 0;
  for (const sName of STORE_NAMES) {
    totalRecords += await ctx.db.count(sName);
  }

  const warnPhotos = largePhotoBackup((await Promise.all(['measurements','mealTemplates'].map(name=>ctx.db.getAll(name)))).flat());
  const backupMetaEl = ctx.ui.el(
    'p',
    { className: 'text-sm text-muted tabular' },
    `上次备份：${formatISOToLocal(lastBackupAt)} · 本地 ${totalRecords} 条记录`
  );

  const exportBtn = makeSaveBtn(ctx.ui, {
    text: '导出全部数据',
    doneText: '已导出',
    variant: 'primary',
    block: true,
    onClick: async () => {
      if (exportBtn.disabled) return;
      try {
        let result;
        await runMorph(ctx.ui, exportBtn, async () => {
          result = await deliverBackup(ctx.db);
          if (!result.ok) throw result;
        });
        showBackupReceipt(ctx.ui, result.method);
        ctx.navigate('/settings?section=backup', { replace: true });
      } catch (err) {
        ctx.toast(err?.method === 'cancelled' ? '已取消分享' : '导出失败，再试一次');
      } finally {
        if (!ctx.ui.saveMorph) exportBtn.disabled = false;
      }
    },
  });

  // 导入：合并为普通操作；完全替换为危险操作（红色说明 + 红色按钮 + 二次确认）
  const IMPORT_MODES = {
    merge: {
      tone: 'default',
      text: '成长台合并：同记录保留较新版。训练仅在勾选后完全替换。',
      button: '选择备份文件（合并）',
      variant: 'tinted',
    },
    replace: {
      tone: 'danger',
      text: '完全替换：先清空成长台记录再写入备份，不可撤销。',
      button: '选择备份并完全替换',
      variant: 'danger',
    },
  };
  let importMode = 'merge';
  const modeHint = ctx.ui.el('div');
  const importBtn = ctx.ui.button({
    text: IMPORT_MODES.merge.button,
    variant: IMPORT_MODES.merge.variant,
    block: true,
    onClick: () => fileInput.click(),
  });
  const syncImportMode = () => {
    const m = IMPORT_MODES[importMode];
    modeHint.replaceChildren(
      m.tone === 'danger'
        ? ctx.ui.notice({ tone: 'danger', text: m.text })
        : ctx.ui.el('p', { className: 'gd-field-hint' }, m.text)
    );
    importBtn.textContent = m.button;
    importBtn.classList.remove('gd-btn-tinted', 'gd-btn-secondary', 'gd-btn-danger');
    importBtn.classList.add(`gd-btn-${m.variant}`);
  };

  const modeSegmented = ctx.ui.segmented({
    value: 'merge',
    options: [
      { value: 'merge', label: '合并（保留较新）' },
      { value: 'replace', label: '完全替换' },
    ],
    onChange: (val) => {
      importMode = val;
      syncImportMode();
    },
  });
  syncImportMode();

  const importErrorBox = ctx.ui.el('div', { className: 'ai-status-box is-error hidden', role: 'alert' });
  const fileInput = ctx.ui.el('input', {
    type: 'file',
    accept: '.json,application/json,text/plain',
    className: 'hidden',
  });

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    const selectedMode = importMode;

    importErrorBox.classList.add('hidden');
    importErrorBox.replaceChildren();

    try {
      const check = validateBackupPayload(await file.text());
      if (!check.ok) throw Error(check.errors.join('；'));
      const { el } = ctx.ui;

      const makeCheckOption = ({ title, subtitle, badgeNode, checked = false, disabled = false, onChange }) => {
        const input = el('input', { type: 'checkbox', className: 'sr-only', checked, disabled });
        const box = el('span', { className: 'gd-check-chip-box', 'aria-hidden': 'true' });
        if (typeof box.insertAdjacentHTML === 'function') box.insertAdjacentHTML('beforeend', RESTORE_CHECK_HTML);
        const labelNode = el(
          'label',
          {
            className: [
              'gd-restore-opt',
              checked ? 'is-checked' : '',
              disabled ? 'is-disabled' : '',
            ]
              .filter(Boolean)
              .join(' '),
            'data-press': disabled ? undefined : '0.985',
          },
          input,
          box,
          el(
            'span',
            { className: 'gd-restore-opt-main' },
            el(
              'span',
              { className: 'gd-restore-opt-head' },
              el('span', { className: 'gd-restore-opt-title' }, title),
              badgeNode
            ),
            el('span', { className: 'gd-restore-opt-sub' }, subtitle)
          )
        );
        input.addEventListener('change', () => {
          labelNode.classList.toggle('is-checked', input.checked);
          if (typeof box?.querySelector === 'function') checkDraw(box, input.checked);
          onChange?.(input.checked);
        });
        return { input, el: labelNode };
      };

      let gymSub = '旧版文件不含训练数据，本机训练不会改变';
      if (check.data.gym) {
        let counts;
        try {
          counts = gymCounts(readGymBackup(localStorage));
        } catch {
          counts = ['未知', '未知'];
        }
        const incoming = gymCounts(check.data.gym);
        gymSub = `训练次数：${counts[0]} → ${incoming[0]} · 体重条数：${counts[1]} → ${incoming[1]}`;
      }

      let apply = null;
      const syncApplyTone = () => {
        if (!apply?.classList) return;
        const destructive = gymOpt.input.checked || (growthOpt.input.checked && selectedMode === 'replace');
        apply.classList.toggle('gd-btn-danger', destructive);
        apply.classList.toggle('gd-btn-primary', !destructive);
      };

      const growthOpt = makeCheckOption({
        title: '成长台',
        subtitle: `共 ${totalRecords} → ${check.summary.totalRecords} 条记录`,
        badgeNode: ctx.ui.badge(
          selectedMode === 'merge' ? '合并' : '完全替换',
          selectedMode === 'merge' ? 'primary' : 'danger'
        ),
        checked: true,
        onChange: syncApplyTone,
      });

      const gymOpt = makeCheckOption({
        title: '训练（openGym）',
        subtitle: gymSub,
        badgeNode: ctx.ui.badge(
          check.data.gym ? '完全替换' : '不含数据',
          check.data.gym ? 'warning' : 'default'
        ),
        checked: false,
        disabled: !check.data.gym,
        onChange: syncApplyTone,
      });

      const growth = growthOpt.input;
      const gym = gymOpt.input;

      const chev = el('span', { className: 'gd-restore-chev', 'aria-hidden': 'true' });
      if (typeof chev.insertAdjacentHTML === 'function') chev.insertAdjacentHTML('beforeend', RESTORE_CHEV_HTML);

      const tableRowsBox = el('div', { className: 'gd-restore-tables' });
      for (const key of STORE_NAMES) {
        const localCount = await ctx.db.count(key);
        const fileCount = check.summary.storeCounts[key];
        tableRowsBox.append(
          el(
            'p',
            { className: localCount || fileCount ? 'gd-restore-table-row has-data' : 'gd-restore-table-row' },
            `${STORES[key].description}：${localCount} → ${fileCount}`
          )
        );
      }

      const tables = el(
        'details',
        { className: 'gd-restore-details' },
        el(
          'summary',
          { className: 'gd-restore-summary', 'data-press': '0.985' },
          el('span', null, `查看成长台各表条数（${STORE_NAMES.length} 张表）`),
          chev
        ),
        tableRowsBox
      );

      const preview = el(
        'div',
        { className: 'stack-md' },
        el(
          'p',
          { className: 'text-sm text-muted tabular' },
          `备份时间：${formatISOToLocal(check.summary.exportedAt)} · 请选择要恢复的一边或两边（本机 → 文件）`
        ),
        el('div', { className: 'stack-sm' }, growthOpt.el, gymOpt.el),
        check.data.gym
          ? ctx.ui.notice({
              tone: 'default',
              text: '恢复训练前请先关闭已打开的训练页。恢复时自动保留本机训练快照，下次打开「训练」会刷新。',
            })
          : null,
        tables
      );

      apply = makeSaveBtn(ctx.ui, {
        text: '恢复所选数据',
        doneText: '已恢复',
        variant: selectedMode === 'replace' ? 'danger' : 'primary',
        block: true,
        onClick: async () => {
          if (apply.disabled) return;
          if (!gym.checked && !growth.checked) return ctx.toast('请至少选择一边');
          if (
            (gym.checked || selectedMode === 'replace') &&
            !(await ctx.ui.confirmDialog({
              title: '确认替换所选数据？',
              message: '未勾选的一边保持不变。',
              confirmText: '确认恢复',
              danger: true,
            }))
          ) {
            return;
          }
          try {
            await runMorph(ctx.ui, apply, async () => {
              const res = await importBackup(ctx.db, check.data, {
                mode: selectedMode,
                growth: growth.checked,
                gym: gym.checked,
              });
              if (!res.ok) throw Error(res.errors.join('；'));
            });
            sheet.close();
            const theme = await ctx.settings.get('app.theme');
            if (theme) ctx.theme.set(theme);
            ctx.toast(gym.checked ? '已恢复，下次打开「训练」会刷新' : '已恢复成长台数据');
            ctx.navigate('/settings?section=backup', { replace: true });
          } catch (error) {
            ctx.toast('恢复失败：' + error.message);
          } finally {
            if (!ctx.ui.saveMorph) apply.disabled = false;
          }
        },
      });
      syncApplyTone();
      const sheet = ctx.ui.openSheet({ title: '恢复预览', content: preview, footer: apply });
    } catch (error) {
      importErrorBox.classList.remove('hidden');
      importErrorBox.textContent = error.message;
    }
  });

  return ctx.ui.card({
    id: 'set-backup',
    title: '备份与恢复',
    subtitle: '导出优先唤起系统分享，可存到「文件」或发往电脑',
    extra: backupStatus.needsBackup
      ? ctx.ui.badge('建议备份', 'warning')
      : backupStatus.neverBackedUp
        ? ctx.ui.badge('未备份', 'default')
        : ctx.ui.badge('已备份', 'success'),
    children: [
      backupMetaEl,
      warnPhotos ? ctx.ui.el('p',{className:'text-sm text-muted'},'照片会让备份变大') : null,
      exportBtn,
      ctx.ui.el('div', { className: 'stack-sm gd-divider-top' }, interval.el, saveInterval),
      ctx.ui.el(
        'div',
        { className: 'stack-sm gd-divider-top' },
        ctx.ui.el('span', { className: 'gd-field-label' }, '从备份文件恢复'),
        modeSegmented,
        modeHint,
        fileInput,
        importBtn,
        importErrorBox
      ),
    ],
  });
}

/**
 * 数据：苹果健康快捷指令导入的说明入口。
 * 导入本身在「身体」页右上角的「健康导入」；说明页由身体模块注册（只按路径跳转，不互相引用代码）。
 */
export function renderHealthShortcutCard(ctx) {
  return ctx.ui.card({
    id: 'set-health',
    title: '苹果健康导入',
    subtitle: '用快捷指令导入体脂率、睡眠与步数',
    children: [
      ctx.ui.el(
        'p',
        { className: 'text-sm text-muted' },
        '快捷指令拷贝数据后，到「身体」页右上角点「健康导入」入库；体重以 openGym 为准，不从健康导入。'
      ),
      ctx.ui.button({
        text: '查看快捷指令说明',
        variant: 'tinted',
        block: true,
        onClick: () => ctx.navigate('/settings/health-guide'),
      }),
    ],
  });
}

/** AI 识别：本机 API 密钥管理（仅显示末四位、不进备份）、模型名称与连接自检 */
export async function renderAIRecognitionCard(ctx) {
  if ((await ctx.settings.get('cloud.relay', false)) === true) {
    const relayText = '中转已启用。本机不保存模型密钥；可在「我的服务器」关闭中转。';
    return ctx.ui.card({
      id: 'set-ai',
      title: '服务类型',
      extra: ctx.ui.badge ? ctx.ui.badge('中转中', 'success') : undefined,
      children: [
        ctx.ui.notice
          ? ctx.ui.notice({ tone: 'info', text: relayText })
          : ctx.ui.el('p', { className: 'text-sm text-secondary' }, relayText),
      ],
    });
  }
  let provider = (await ctx.settings.get(PROVIDER_SETTING, 'gemini')) === COMPAT ? COMPAT : 'gemini';
  const panel = ctx.ui.el('div', { className: 'stack-sm' });
  const render = async (next) => {
    const form = await renderProviderForm(ctx, next);
    if (provider === next) panel.replaceChildren(form);
  };
  const selector = ctx.ui.segmented({
    value: provider,
    options: ['gemini', COMPAT].map(value => ({ value, label: serviceName(value) })),
    onChange: async next => {
      provider = next;
      panel.replaceChildren();
      await ctx.settings.set(PROVIDER_SETTING, next);
      await render(next);
    },
  });
  await render(provider);
  return ctx.ui.card({ id: 'set-ai', title: '服务类型', children: [selector, panel] });
}

async function renderProviderForm(ctx, provider) {
  const compatible = provider === COMPAT;
  const keySetting = compatible ? KEY_SETTING : AI_API_KEY_SETTING;
  const read = () => resolveAIConfig(ctx.settings, { provider });
  let cfg = await read();
  const address = compatible ? ctx.ui.field({
    label: 'Base URL', type: 'url', value: cfg.baseURL, placeholder: 'https://example.com/v1',
    hint: '填写接口根地址，不含 /chat/completions；更换地址后需重新填写密钥。', autocomplete: 'off',
  }) : null;

  const statusBadgeHolder = ctx.ui.el('span');
  const keySummaryEl = ctx.ui.el('p', { className: 'text-sm text-muted tabular' });
  const testResultHost = ctx.ui.el('div', { className: 'hidden' });
  const clearZone = ctx.ui.el('div', { className: 'stack-sm gd-divider-top' });

  const keyField = ctx.ui.field({
    label: compatible ? 'API Key（密钥）' : 'Gemini API 密钥',
    type: 'password',
    value: '',
    placeholder: cfg.hasKey
      ? '留空则保留当前密钥；粘贴新密钥可替换'
      : compatible ? '粘贴该服务的 API Key' : '粘贴在 Google AI Studio 创建的密钥',
    hint: '仅存本机且不进备份，保存后只显示末四位',
    autocomplete: 'off',
  });

  const modelField = ctx.ui.field({
    label: compatible ? '模型 ID' : '模型名称',
    type: 'text',
    value: cfg.model,
    placeholder: compatible ? '填写服务商提供的模型 ID' : DEFAULT_AI_MODEL,
    hint: compatible ? '模型必须支持看图，大小写保持不变。' : `默认 ${DEFAULT_AI_MODEL}，可按账号额度调整`,
    autocomplete: 'off',
  });

  keyField.input?.addEventListener?.('input', () => keyField.setError(''));
  modelField.input?.addEventListener?.('input', () => modelField.setError(''));

  const syncKeyStateUI = () => {
    statusBadgeHolder.replaceChildren(
      cfg.hasKey ? ctx.ui.badge('已配置', 'success') : ctx.ui.badge('未配置', 'default')
    );
    keySummaryEl.textContent = cfg.hasKey
      ? `当前密钥：${maskApiKey(cfg.apiKey)}（仅存本机，不进备份）`
      : '未保存密钥，离线或未配置时拍照识别自动走复制粘贴桥接';
    if (keyField.input) {
      keyField.input.placeholder = cfg.hasKey
        ? '留空则保留当前密钥；粘贴新密钥可替换'
        : compatible ? '粘贴该服务的 API Key' : '粘贴在 Google AI Studio 创建的密钥';
    }
    clearZone.classList.toggle('hidden', !cfg.hasKey);
  };

  function readFields() {
    const model = compatible ? modelField.getValue().trim() : normalizeModelName(modelField.getValue());
    if (!model) { modelField.setError('请填写支持看图的模型 ID'); return null; }
    let baseURL;
    if (compatible) {
      address.setError('');
      try { baseURL = normalizeBaseURL(address.getValue()); }
      catch (err) { address.setError(err.message); return null; }
      if (cfg.hasKey && baseURL !== cfg.baseURL && !keyField.getValue().trim()) {
        keyField.setError('服务地址已改变，请重新填写该地址的密钥。'); return null;
      }
    }
    return { provider, model, baseURL };
  }

  const saveBtn = makeSaveBtn(ctx.ui, {
    text: '保存 AI 设置',
    variant: 'primary',
    block: true,
    onClick: async () => {
      if (saveBtn.disabled) return;
      keyField.setError('');
      modelField.setError('');
      const typedKey = String(keyField.getValue() || '').trim();
      const target = readFields();
      if (!target) return;
      modelField.setValue(target.model);
      await runMorph(ctx.ui, saveBtn, async () => {
        if (compatible) {
          address.setValue(target.baseURL);
          await ctx.settings.set(BASE_SETTING, target.baseURL);
        }
        await ctx.settings.set(compatible ? MODEL_SETTING : AI_MODEL_SETTING, target.model);
        if (typedKey) {
          await ctx.settings.set(keySetting, compatible ? { baseURL: target.baseURL, key: typedKey } : typedKey);
          keyField.setValue('');
        }
        cfg = await read();
      });
      syncKeyStateUI();
      runResetMorph(ctx.ui, saveBtn);
      ctx.toast('已保存');
    },
  });

  const testBtn = ctx.ui.button({
    text: '测试连接',
    variant: 'tinted',
    block: true,
    onClick: async () => {
      keyField.setError('');
      const typedKey = String(keyField.getValue() || '').trim();
      const candidateKey = typedKey || cfg.apiKey;
      if (!candidateKey) {
        keyField.setError('请先填写该服务的 API 密钥后再测试连接');
        keyField.input?.focus?.();
        return;
      }

      const target = readFields();
      if (!target) return;
      modelField.setValue(target.model);

      testBtn.disabled = true;
      testResultHost.classList.remove('hidden');
      testResultHost.replaceChildren(
        ctx.ui.loadingState({ text: `正在连接 ${serviceName(provider)}（${target.model}）…` })
      );

      try {
        const res = ctx.ai?.testConnection
          ? await ctx.ai.testConnection({ ...target, apiKey: candidateKey })
          : await testAIConnection({ ...target, apiKey: candidateKey });

        if (res.ok) {
          const unsavedTip = typedKey ? '（新密钥尚未保存，请点上方「保存 AI 设置」）' : '';
          testResultHost.replaceChildren(
            ctx.ui.notice({
              tone: 'success',
              title: '连接正常',
              text: `${res.message}${unsavedTip}`,
            })
          );
        } else {
          testResultHost.replaceChildren(
            ctx.ui.notice({
              tone: 'danger',
              title: '连接未通过',
              text: res.message,
            })
          );
        }
      } finally {
        testBtn.disabled = false;
      }
    },
  });

  const clearBtn = ctx.ui.button({
    text: '清除本机 API 密钥',
    variant: 'danger',
    block: true,
    onClick: async () => {
      const ok = await ctx.ui.confirmDialog({
        title: '清除 API 密钥？',
        message: '清除后本机不再保留该密钥，饮食拍照将自动退回复制粘贴桥接模式。',
        confirmText: '清除密钥',
        cancelText: '取消',
        danger: true,
      });
      if (!ok) return;
      await ctx.settings.remove(keySetting);
      keyField.setValue('');
      testResultHost.classList.add('hidden');
      testResultHost.replaceChildren();
      cfg = await read();
      syncKeyStateUI();
      ctx.toast('已清除密钥');
    },
  });

  clearZone.append(clearBtn);
  syncKeyStateUI();

  const disclosureNotice = ctx.ui.notice({
    tone: 'info',
    text: compatible ? '照片和补充说明会发给你填写的服务。请使用可信地址和支持看图的模型；服务须允许浏览器直接调用（CORS），否则会连不上。' : '免费额度提交的图文可能被用于改进产品，请勿上传证件或人脸；手机需能访问 Google，不可达时自动退回桥接。',
  });

  return ctx.ui.el('div', { className: 'stack-sm' },
      disclosureNotice, statusBadgeHolder, address?.el,
      keySummaryEl,
      keyField.el,
      modelField.el,
      saveBtn,
      testBtn,
      testResultHost,
      clearZone,
  );
}

/** 工具：AI 桥接演示（验证：复制 → 粘贴 → 解析预览 → 确认入库到 notes 表） */
async function renderAIDemoCard(ctx) {
  const notesList = await ctx.db.query('notes', { sort: 'createdAt', desc: true, limit: 3 });

  const demoSchema = {
    type: 'object',
    required: ['content', 'tag'],
    properties: {
      content: { type: 'string', label: '随手记内容', nonEmpty: true, maxLength: 300 },
      tag: { type: 'string', label: '分类标签', enum: ['学到的', '灵感', '卡点'] },
    },
  };

  const demoPrompt = [
    '请帮我把下面这段口语想法整理成一条精炼的随手记，只返回 JSON 对象，不要附加多余解释：',
    '格式要求：{"content": "一句话核心记录（不超过100字）", "tag": "学到的 | 灵感 | 卡点 三选一"}',
    '',
    '我的原始想法：（在这里输入或语音粘贴你的想法）',
  ].join('\n');

  const demoSampleReply = [
    '好的，已为你整理如下：',
    '```json',
    '{',
    '  "content": "iOS Safari 输入框字号小于 16px 会触发自动缩放，移动端表单统一保持 16px 最稳妥。",',
    '  "tag": "学到的"',
    '}',
    '```',
  ].join('\n');

  return ctx.ui.card({
    id: 'set-tools',
    title: 'AI 桥接演示',
    subtitle: '无需密钥：复制提示词发给外部 AI，粘贴回复即可入库',
    children: [
      notesList.length > 0
        ? ctx.ui.el(
            'div',
            { className: 'gd-list' },
            notesList.map((n) =>
              ctx.ui.listItem({
                title: n.content,
                subtitle: formatISOToLocal(n.createdAt),
                badgeText: n.tag || undefined,
                badgeTone: noteTagTone(n.tag),
              })
            )
          )
        : ctx.ui.el('p', { className: 'text-sm text-muted' }, '当前还没有随手记，可点下方按钮体验桥接入库'),
      ctx.ui.button({
        text: '打开桥接面板',
        variant: 'tinted',
        block: true,
        onClick: () => {
          ctx.ai.openSheet({
            title: '整理随手记',
            description: '可点「填入示例回复」体验解析预览，或粘贴真实回复。',
            prompt: demoPrompt,
            validator: demoSchema,
            sampleReply: demoSampleReply,
            confirmText: '存入随手记',
            onConfirm: async (data) => {
              await ctx.db.put('notes', {
                content: data.content,
                tag: data.tag,
                source: 'ai-bridge',
              });
              ctx.toast('已保存');
              ctx.navigate('/settings', { replace: true });
            },
          });
        },
      }),
    ],
  });
}

/** 关于：存储用量、持久化存储与版本更新 */
async function renderAboutCard(ctx) {
  const storageInfo = await getStorageEstimate();
  const hasQuota = storageInfo.usage !== null && storageInfo.quota !== null;
  const persistSubtitle = storageInfo.persisted
    ? '已授权，空间紧张时系统不自动清理'
    : storageInfo.supported
      ? '未授权，添加到主屏幕后更稳定'
      : '当前环境不支持持久化接口，请定期导出备份';
  const persistBadge = storageInfo.persisted ? '已开启' : storageInfo.supported ? '未开启' : '不支持';

  let persistBtn = null;
  if (!storageInfo.persisted && storageInfo.supported) {
    persistBtn = makeSaveBtn(ctx.ui, {
      text: '申请持久化存储',
      doneText: '已开启',
      variant: 'tinted',
      block: true,
      onClick: async () => {
        if (persistBtn.disabled) return;
        try {
          let next;
          await runMorph(ctx.ui, persistBtn, async () => {
            next = await requestPersistentStorage();
            if (!next.persisted) throw next;
          });
          ctx.toast('已开启持久化');
          ctx.navigate('/settings', { replace: true });
        } catch {
          ctx.toast('暂未获得授权');
        }
      },
    });
  }

  const updateBtn = ctx.ui.button({
    text: '检查应用更新',
    variant: 'secondary',
    block: true,
    onClick: async () => {
      if (updateBtn.disabled) return;
      updateBtn.disabled = true;
      const prevText = updateBtn.textContent;
      updateBtn.textContent = '正在检查…';
      try {
        const res = await ctx.sw.checkForUpdate();
        ctx.toast(res.message);
      } finally {
        updateBtn.disabled = false;
        updateBtn.textContent = prevText || '检查应用更新';
      }
    },
  });

  return ctx.ui.card({
    id: 'set-about',
    title: '存储与关于',
    children: [
      ctx.ui.el(
        'div',
        { className: 'gd-list' },
        ctx.ui.listItem({
          title: '数据持久保存',
          subtitle: persistSubtitle,
          badgeText: persistBadge,
          badgeTone: storageInfo.persisted ? 'success' : 'default',
        }),
        ctx.ui.listItem({
          title: '本地存储占用',
          subtitle: hasQuota ? `配额 ${formatBytes(storageInfo.quota)}` : '浏览器未提供详细配额',
          right: hasQuota ? formatBytes(storageInfo.usage) : undefined,
        }),
        ctx.ui.listItem({
          title: '应用版本',
          subtitle: `Schema v${SCHEMA_VERSION} · 本地离线可用`,
          right: `v${APP_VERSION}`,
        })
      ),
      persistBtn,
      updateBtn,
    ],
  });
}

/**
 * 常用页面直达：点一下进入对应页面。
 * 不再提供「复制链接给快捷指令」：iPhone 上快捷指令的「打开 URL」会在 Safari 里打开，
 * 和主屏幕上的成长台各存各的数据，照着用反而会记到看不见的地方。
 */
function renderShortcutsSection(ctx) {
  const rows = QUICK_ACTIONS.map(([title, path]) =>
    ctx.ui.el(
      'div',
      { className: 'gd-shortcut-row' },
      ctx.ui.el(
        'a',
        { href: '#' + path, className: 'gd-shortcut-link', 'data-press': '0.985' },
        ctx.ui.el('span', { className: 'gd-list-title' }, title),
        ctx.ui.el('code', { className: 'gd-shortcut-path' }, '#' + path)
      )
    )
  );

  return ctx.ui.section({
    title: '常用页面直达',
    children: [
      ctx.ui.card({
        id: 'set-shortcuts',
        title: '常用页面',
        subtitle: '点一下直接进入对应页面',
        children: [
          ctx.ui.el('div', { className: 'gd-list' }, rows),
          ctx.ui.el(
            'p',
            { className: 'text-sm text-muted' },
            'iPhone 上不要把这些地址放进快捷指令的「打开 URL」：那样会在 Safari 里打开，和主屏幕上的成长台数据不通。' +
              '睡眠和步数请运行快捷指令「睡眠和步数到成长台」，再回主屏幕的成长台，点上面的「导入睡眠和步数」粘贴；今日页出现提醒时，也可以直接点那一行。'
          ),
        ],
      }),
    ],
  });
}

/** 危险操作：清空全部本地数据（置于页面末尾、红色按钮、二次确认） */
function renderDangerCard(ctx) {
  return ctx.ui.card({
    id: 'set-danger',
    className: 'is-danger',
    title: '清空全部本地数据',
    subtitle: `删除本机全部 ${STORE_NAMES.length} 张表的记录与设置，不可撤销`,
    children: [
      ctx.ui.button({
        text: '清空数据',
        variant: 'danger',
        block: true,
        onClick: async () => {
          const ok = await ctx.ui.confirmDialog({
            title: '清空所有本地数据？',
            message: `建议先导出一份备份。确认后本机全部 ${STORE_NAMES.length} 张表的数据将被清空。`,
            confirmText: '确认清空',
            cancelText: '取消',
            danger: true,
          });
          if (!ok) return;
          await ctx.db.clearAll();
          ctx.toast('已清空');
          ctx.navigate('/settings', { replace: true });
        },
      }),
    ],
  });
}

/** 顶部横向目录：高亮当前分组并支持点击跳转与滚动联动 */
function renderJumpNav(ctx, entries, initialActiveId) {
  let activeId = entries.some((e) => e.id === initialActiveId) ? initialActiveId : entries[0]?.id;
  const chipMap = new Map();

  function setActive(nextId) {
    if (!nextId || !chipMap.has(nextId)) return;
    activeId = nextId;
    for (const [id, btn] of chipMap.entries()) {
      const active = id === activeId;
      btn.classList?.toggle?.('is-active', active);
      if (typeof btn.setAttribute === 'function') {
        if (active) btn.setAttribute('aria-current', 'true');
        else btn.removeAttribute('aria-current');
      }
    }
  }

  const chipNodes = entries.map((entry) => {
    const isCurrent = entry.id === activeId;
    const btn = ctx.ui.el(
      'button',
      {
        type: 'button',
        className: isCurrent ? 'gd-jump-chip is-active' : 'gd-jump-chip',
        'data-press': '0.95',
        'aria-current': isCurrent ? 'true' : undefined,
        onClick: () => {
          setActive(entry.id);
          scrollToAnchor(entry.id);
        },
      },
      ctx.ui.el('span', null, entry.label)
    );
    chipMap.set(entry.id, btn);
    return btn;
  });

  const nav = ctx.ui.el('nav', { className: 'gd-jump-nav', 'aria-label': '设置分组目录' }, chipNodes);

  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const onScroll = () => {
      if (nav.isConnected === false) {
        window.removeEventListener('scroll', onScroll);
        return;
      }
      let current = entries[0]?.id;
      for (const entry of entries) {
        const target = document.getElementById(entry.id);
        if (!target) continue;
        const rect = target.getBoundingClientRect();
        if (rect.top <= 130) {
          current = entry.id;
        }
      }
      if (current && current !== activeId) {
        setActive(current);
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  return { nav, setActive };
}

function resolveInitialJumpId(target, entries) {
  if (!target) return entries[0]?.id;
  const candidate = `set-${target}`;
  if (entries.some((e) => e.id === candidate)) return candidate;
  if (target === 'health') return 'set-backup';
  return entries[0]?.id;
}

export default {
  id: 'settings',
  title: '设置',
  tab: false,
  stores: ['settings'],
  routes: [
    {
      path: '/settings',
      title: '设置',
      backTo: '/today',
      render: async (container, ctx) => {
        const [generalCard, aiRecognitionCard, moduleSections, backupCard, aiCard, aboutCard] =
          await Promise.all([
            renderGeneralCard(ctx),
            renderAIRecognitionCard(ctx),
            renderModuleSections(ctx),
            renderBackupCard(ctx),
            renderAIDemoCard(ctx),
            renderAboutCard(ctx),
          ]);

        // 目录：通用 → AI 识别 → 各模块（每个模块的第一个分组）→ 备份 → 关于 → 危险操作
        const jumpEntries = [
          { id: 'set-general', label: '通用' },
          { id: 'set-plan', label: '计划包' },
          { id: 'set-ai', label: 'AI 识别' },
          { id: 'set-server', label: '我的服务器' },
        ];
        const seenModules = new Set();
        for (const item of moduleSections) {
          if (seenModules.has(item.moduleId)) continue;
          seenModules.add(item.moduleId);
          jumpEntries.push({ id: item.node.id, label: item.moduleTitle });
        }
        jumpEntries.push(
          { id: 'set-backup', label: '备份' },
          { id: 'set-shortcuts', label: '常用页面' },
          { id: 'set-about', label: '关于' },
          { id: 'set-danger', label: '危险操作' }
        );

        const target = ctx.query?.section;
        const initialJumpId = resolveInitialJumpId(target, jumpEntries);
        const { nav, setActive } = renderJumpNav(ctx, jumpEntries, initialJumpId);

        const blocks = [
          nav,
          ctx.ui.section({ id: 'set-general', title: '通用', children: [generalCard] }),
          await planImportCard(ctx),
          ctx.ui.section({ title: 'AI 识别', children: [aiRecognitionCard] }),
          ctx.ui.section({ title: '我的服务器', children: [await serverCard(ctx)] }),
          moduleSections.length > 0
            ? ctx.ui.section({ title: '模块设置', children: moduleSections.map((s) => s.node) })
            : null,
          ctx.ui.section({ title: '数据', children: [backupCard, renderHealthShortcutCard(ctx)] }),
          renderShortcutsSection(ctx),
          ctx.ui.section({ title: '工具', children: [aiCard] }),
          ctx.ui.section({ title: '关于', children: [aboutCard] }),
          ctx.ui.section({ title: '危险操作', children: [renderDangerCard(ctx)] }),
        ];
        container.append(...blocks.filter(Boolean));

        if (target) {
          setTimeout(() => {
            scrollToAnchor(`set-${target}`, false);
            setActive(initialJumpId);
          }, 0);
        }
      },
    },
  ],
};
