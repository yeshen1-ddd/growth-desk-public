import { cloudRequest } from '../../core/cloud-request.js';
import { derive, unseal } from '../../core/cloud-crypto.js';
import { uploadBackup } from '../../core/cloud-backup.js';
import { importBackup, validateBackupPayload } from '../../core/backup.js';
import { AI_API_KEY_SETTING } from '../../core/ai-client.js';
import { KEY_SETTING } from '../../core/compatible-provider.js';

export function decodeVapidPublicKey(rawKey) {
  const cleaned = typeof rawKey === 'string' ? rawKey.trim() : '';
  if (!cleaned) throw Error('服务端未返回有效的推送公钥');
  const b64 = cleaned.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  try {
    return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
  } catch {
    throw Error('推送公钥格式无效，请核对服务端 VAPID_PUBLIC_KEY');
  }
}

function formatCloudTime(ts) {
  if (!ts) return '暂无';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '未知';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export async function serverCard(ctx) {
  const { el, button, card } = ctx.ui;
  const s = ctx.settings;
  const refresh = () => ctx.navigate('/settings?section=server', { replace: true });
  const input = (type, attrs = {}) =>
    el('input', {
      type,
      className: type === 'checkbox' ? '' : attrs.className || 'gd-input',
      ...attrs,
    });

  const field = (labelText, controlNode, hintText = '') =>
    el(
      'div',
      { className: 'gd-field' },
      el('label', { className: 'gd-field-label', for: controlNode.id }, labelText),
      controlNode,
      hintText ? el('p', { className: 'gd-field-hint' }, hintText) : null
    );

  const switchRow = (titleText, hintText, checkboxNode) =>
    el(
      'div',
      { className: 'gd-switch-row' },
      el(
        'div',
        null,
        el('label', { className: 'gd-field-label', for: checkboxNode.id }, titleText),
        hintText ? el('div', { className: 'gd-field-hint' }, hintText) : null
      ),
      el(
        'label',
        { className: 'gd-switch', for: checkboxNode.id },
        checkboxNode,
        el('span', { className: 'gd-switch-track', 'aria-hidden': 'true' })
      )
    );

  const runWithMorph = (btnNode, task) =>
    btnNode && typeof ctx.ui.saveMorph === 'function' ? ctx.ui.saveMorph(btnNode, task) : task();

  const act = (text, fn, { variant = 'tinted', morph = false, doneText, resetAfter = false } = {}) => {
    const useMorph = morph && typeof ctx.ui.saveButton === 'function' && typeof ctx.ui.saveMorph === 'function';
    const make = useMorph ? ctx.ui.saveButton : button;
    const b = make({
      text,
      ...(useMorph && doneText ? { doneText } : {}),
      variant,
      block: true,
      onClick: async () => {
        if (b.disabled) return;
        if (useMorph) {
          try {
            await fn(b);
            if (resetAfter) ctx.ui.resetMorph?.(b);
          } catch (e) {
            ctx.toast(e.message || '操作失败，请重试');
          }
          return;
        }
        b.disabled = true;
        try {
          await fn(null);
        } catch (e) {
          ctx.toast(e.message || '操作失败，请重试');
        } finally {
          b.disabled = false;
        }
      },
    });
    return b;
  };

  // 保持 input 创建顺序稳定（首两项固定为 access、relay，供单测按序读取）
  const hasAccess = Boolean(await s.get('cloud.access'));
  const access = input('password', {
    id: 'gd-srv-access',
    autocomplete: 'off',
    placeholder: hasAccess ? '已保存（留空不变）' : '输入控制台配对的口令',
  });
  const relay = input('checkbox', {
    id: 'gd-srv-relay',
    checked: Boolean(await s.get('cloud.relay')),
  });
  const password = input('password', {
    id: 'gd-srv-backup-pass',
    autocomplete: 'off',
    placeholder: '至少 12 个字符',
  });
  const auto = input('checkbox', {
    id: 'gd-srv-auto',
    checked: Boolean(await s.get('cloud.auto')),
  });

  const times = await s.get('cloud.times', {});
  const items = {};
  const reminderRows = Object.entries({
    supplement: '补剂',
    training: '训练',
    follow: '求职跟进',
    weekly: '周日回顾',
  }).map(([k, title]) => {
    const checkId = `gd-srv-rem-${k}`;
    const on = input('checkbox', { id: checkId, checked: Boolean(times[k]) });
    const time = input('time', {
      className: 'gd-input gd-server-time',
      value: times[k] || '09:00',
      'aria-label': `${title}时刻`,
    });
    items[k] = { on, time };
    const rowEl = el(
      'div',
      { className: on.checked ? 'gd-server-reminder-row' : 'gd-server-reminder-row is-off' },
      el('label', { className: 'gd-server-reminder-title', for: checkId }, title),
      time,
      el(
        'label',
        { className: 'gd-switch', for: checkId, 'aria-label': `${title}提醒开关` },
        on,
        el('span', { className: 'gd-switch-track', 'aria-hidden': 'true' })
      )
    );
    on.addEventListener?.('change', () => {
      rowEl.classList?.toggle?.('is-off', !on.checked);
    });
    return rowEl;
  });

  const last = await s.get('cloud.last');
  const error = await s.get('cloud.error');

  const cloudStatusNode = error
    ? ctx.ui.notice
      ? ctx.ui.notice({
          tone: 'warning',
          text: `上次云备份：${formatCloudTime(last)} · 上次未成功：${error}`,
        })
      : el('p', { className: 'text-sm text-muted tabular' }, `上次云备份：${formatCloudTime(last)}；上次未成功：${error}`)
    : el('p', { className: 'text-sm text-muted tabular' }, `上次云备份：${formatCloudTime(last)}`);

  return card({
    id: 'set-server',
    title: '访问、提醒与云备份',
    subtitle: '默认关闭；不配置也能照常离线使用',
    extra: ctx.ui.badge
      ? hasAccess
        ? ctx.ui.badge('已配置', 'success')
        : ctx.ui.badge('未配置', 'default')
      : undefined,
    children: [
      el(
        'div',
        { className: 'stack-sm' },
        field('服务器访问口令', access, '与备份口令不同；仅存本机且不进导出文件'),
        switchRow('AI 走服务器中转', '开启后清除本机保存的模型密钥', relay),
        act(
          '保存访问与 AI 设置',
          async (b) => {
            await runWithMorph(b, async () => {
              if (access.value.trim()) await s.set('cloud.access', access.value.trim());
              if (relay.checked) {
                if (!(await s.get('cloud.access'))) throw Error('请先输入服务器访问口令');
                await s.remove(AI_API_KEY_SETTING);
                await s.remove(KEY_SETTING);
              }
              await s.set('cloud.relay', relay.checked);
              access.value = '';
            });
            ctx.toast('访问设置已保存');
            refresh();
          },
          { variant: 'primary', morph: true }
        )
      ),
      el(
        'div',
        { className: 'stack-sm gd-divider-top' },
        el('span', { className: 'gd-field-label' }, '定时提醒推送'),
        el(
          'p',
          { className: 'gd-field-hint' },
          '上海时间；主屏幕应用中保存，首次启用会申请通知权限，全部关闭并保存即可停发'
        ),
        el('div', { className: 'gd-server-reminders' }, reminderRows),
        act(
          '保存提醒计划',
          async (b) => {
            await runWithMorph(b, async () => {
              const next = Object.fromEntries(
                Object.entries(items)
                  .filter(([, v]) => v.on.checked)
                  .map(([k, v]) => [k, v.time.value])
              );
              let sub;
              if (Object.keys(next).length) {
                if (!globalThis.Notification || !globalThis.navigator?.serviceWorker || !globalThis.PushManager) {
                  throw Error('请从 iOS 16.4+ 主屏幕打开并启用通知');
                }
                const perm =
                  Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
                if (perm !== 'granted') {
                  throw Error('未获通知权限，请检查系统通知设置');
                }
                const { key } = await cloudRequest(s, 'vapid');
                const reg = await globalThis.navigator.serviceWorker.ready;
                if (!reg?.pushManager) {
                  throw Error('请从 iOS 16.4+ 主屏幕打开并启用通知');
                }
                const bytes = decodeVapidPublicKey(key);
                sub =
                  (await reg.pushManager.getSubscription()) ||
                  (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes }));
              }
              await cloudRequest(s, 'reminders', 'POST', { times: next, sub: sub?.toJSON() });
              await s.set('cloud.times', next);
              if (!Object.keys(next).length) {
                const reg = await globalThis.navigator?.serviceWorker?.getRegistration();
                await (await reg?.pushManager?.getSubscription())?.unsubscribe();
              }
            });
            ctx.toast('提醒计划已保存');
          },
          { variant: 'tinted', morph: true, resetAfter: true }
        )
      ),
      el(
        'div',
        { className: 'stack-sm gd-divider-top' },
        field(
          '备份口令（不保存原文）',
          password,
          '换机恢复须输入原口令，忘记后无法解密；前台联网时最多每天自动备份一次'
        ),
        cloudStatusNode,
        switchRow('启用自动云备份', '打开应用或恢复联网时自动加密上传', auto),
        act(
          '保存云备份设置',
          async (b) => {
            await runWithMorph(b, async () => {
              if (auto.checked && !(await s.get('cloud.access'))) throw Error('请先保存访问口令');
              if (password.value) {
                // 已有远端副本时不能用新口令/空设备直接覆盖；先走恢复。
                let saved;
                try {
                  saved = await cloudRequest(s, 'backup');
                } catch (e) {
                  if (e.status !== 404) throw e;
                }
                if (saved && saved.revision !== (await s.get('cloud.revision'))) {
                  throw Error('云端已有副本，请先恢复，再启用备份');
                }
                if (saved) await unseal(password.value, saved.envelope);
                const key = await derive(password.value, saved?.envelope.salt);
                await s.set('cloud.device', key);
                password.value = '';
                // 用户在控制台删掉旧副本后，明确重新配对才按「新副本」创建。
                if (!saved) {
                  await s.remove('cloud.revision');
                  await s.remove('cloud.last');
                }
              }
              if (auto.checked && !(await s.get('cloud.device'))) throw Error('请先输入备份口令');
              await s.set('cloud.auto', auto.checked);
              if (auto.checked) await uploadBackup(ctx.db, s, true);
            });
            ctx.toast('云备份设置已保存');
            refresh();
          },
          { variant: 'tinted', morph: true }
        ),
        el(
          'div',
          { className: 'gd-btn-row' },
          act(
            '立即备份',
            async (b) => {
              await runWithMorph(b, () => uploadBackup(ctx.db, s));
              ctx.toast('密文已保存到云端');
              refresh();
            },
            { variant: 'secondary', morph: true, doneText: '已备份' }
          ),
          act(
            '从云端恢复',
            async () => {
              const saved = await cloudRequest(s, 'backup');
              const pass = password.value;
              password.value = '';
              const check = validateBackupPayload(await unseal(pass, saved.envelope));
              if (!check.ok) throw Error('备份校验失败：' + check.errors.join('；'));
              if (
                !(await ctx.ui.confirmDialog({
                  title: '恢复云备份？',
                  message:
                    '导出时间：' +
                    check.summary.exportedAt +
                    '。将合并成长台 ' +
                    check.summary.totalRecords +
                    ' 条记录；' +
                    (check.data.gym ? '训练区将完全替换，请先关闭训练页。' : '训练区不变。') +
                    '可取消并先导出本机文件。',
                  confirmText: '确认恢复',
                  danger: true,
                }))
              ) {
                return;
              }
              const result = await importBackup(ctx.db, check.data, { mode: 'merge', gym: !!check.data.gym });
              if (!result.ok) throw Error(result.errors.join('；'));
              await s.set('cloud.device', await derive(pass, saved.envelope.salt));
              await s.set('cloud.revision', saved.revision);
              ctx.toast('已恢复云备份');
              refresh();
            },
            { variant: 'secondary' }
          )
        )
      ),
      el(
        'div',
        { className: 'stack-sm gd-divider-top' },
        act(
          '忘记本机密钥',
          async () => {
            await s.set('cloud.auto', false);
            await s.remove('cloud.device');
            password.value = '';
            ctx.toast('自动备份已关闭，云端副本未删除');
            refresh();
          },
          { variant: 'danger' }
        ),
        act(
          '清除服务器口令',
          async () => {
            if (Object.keys(await s.get('cloud.times', {})).length) throw Error('请先取消所有提醒并保存');
            await s.set('cloud.relay', false);
            await s.set('cloud.auto', false);
            await s.remove('cloud.access');
            ctx.toast('已清除服务器口令');
            refresh();
          },
          { variant: 'danger' }
        )
      ),
    ],
  });
}
