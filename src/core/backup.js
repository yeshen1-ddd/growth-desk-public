/**
 * 成长台本地数据备份导出、校验、合并与完全替换恢复
 */
import { APP_ID, APP_VERSION, SCHEMA_VERSION, STORES, STORE_NAMES, normalizeRecord } from './schema.js';
import { nowISO, daysSinceISO } from './date.js';
import { shanghaiDateKey } from './gym.js';
import { validatePlanPack } from './plan-pack.js';

export const backupFilename = (instant = Date.now()) => `growth-desk-backup-${shanghaiDateKey(instant)}.json`;
import { AI_API_KEY_SETTING } from './ai-client.js';

import { readGymBackup, normalizeGymBackup, restoreGymBackup, sensitiveField } from './gym-backup.js';
import { KEY_SETTING } from './compatible-provider.js';

// 照片在 JSON 中是 ASCII 的 JPEG data URL：字符串长度就是它占的字节数。
export function largePhotoBackup(rows) {
  return rows.reduce((bytes,row)=>bytes + (typeof row.photo === 'string' ? row.photo.length : 0),0) > 2 * 1024 * 1024;
}

export const LAST_BACKUP_SETTING_KEY = 'app.lastBackupAt';
export const BACKUP_REMIND_DAYS = 7;
export const REMINDER_INTERVAL_KEY = 'app.backupReminderDays';
export const reminderInterval = value => Number.isInteger(value) && value >= 0 && value <= 365 ? value : BACKUP_REMIND_DAYS;
export async function readReminderStatus(settings, now = new Date()) {
  const [last, first, interval] = await Promise.all([LAST_BACKUP_SETTING_KEY,'app.firstUseAt',REMINDER_INTERVAL_KEY].map(k=>settings.get(k)));
  return getBackupReminderStatus(last, now, first, interval);
}
const isSecret = key => String(key).startsWith('cloud.') || key === AI_API_KEY_SETTING || key === KEY_SETTING || sensitiveField(key);

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function isValidISOString(str) {
  if (typeof str !== 'string' || !str.trim()) return false;
  return !Number.isNaN(Date.parse(str));
}

/**
 * 组装标准备份 JSON 对象（纯函数）
 * @param {Record<string, any[]>} storesData
 * @param {{ exportedAt?: string }} [meta]
 */
export function createBackupPayload(storesData, meta = {}) {
  const exportedAt = meta.exportedAt || nowISO();
  const stores = {};
  for (const name of STORE_NAMES) {
    const rawRows = Array.isArray(storesData?.[name]) ? storesData[name] : [];
    const filtered =
      name === 'settings'
        ? rawRows.filter((row) => !isSecret(row?.key))
        : rawRows;
    stores[name] = JSON.parse(JSON.stringify(filtered,(key,value)=>sensitiveField(key) ? undefined : value));
  }
  return {
    app: APP_ID,
    appVersion: APP_VERSION,
    schemaVersion: SCHEMA_VERSION,
    exportedAt,
    stores,
    ...(meta.gym ? { backupVersion: 2, gym: normalizeGymBackup(meta.gym) } : {}),
  };
}

/**
 * 校验备份文件（JSON 字符串或解析后的对象），返回中文错误详情
 * @param {unknown} rawInput
 */
export function validateBackupPayload(rawInput) {
  let parsed = rawInput;
  if (typeof rawInput === 'string') {
    if (!rawInput.trim()) {
      return { ok: false, errors: ['备份文件内容为空，请选择有效的 JSON 备份文件。'] };
    }
    try {
      parsed = JSON.parse(rawInput);
    } catch {
      return { ok: false, errors: ['备份文件不是合法的 JSON 格式，文件可能已损坏或未复制完整。'] };
    }
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, errors: ['备份文件根节点必须是 JSON 对象。'] };
  }

  const errors = [];

  let gym;
  if ('backupVersion' in parsed || 'gym' in parsed) {
    if (parsed.backupVersion !== 2) errors.push('不支持此联合备份版本。');
    else try { gym = normalizeGymBackup(parsed.gym); } catch (error) { errors.push(error.message); }
  }

  if (parsed.app !== APP_ID) {
    errors.push(
      `非成长台备份文件：期望 app 为「${APP_ID}」，实际为「${String(parsed.app ?? '缺失')}」。`
    );
  }

  if (!Number.isInteger(parsed.schemaVersion) || parsed.schemaVersion < 1) {
    errors.push('备份文件缺少有效的版本号（schemaVersion 必须为正整数）。');
  } else if (parsed.schemaVersion > SCHEMA_VERSION) {
    errors.push(
      `备份文件版本（v${parsed.schemaVersion}）高于当前应用支持版本（v${SCHEMA_VERSION}），请先升级应用后再导入。`
    );
  }

  if (!isValidISOString(parsed.exportedAt)) {
    errors.push('备份文件缺少有效的导出时间（exportedAt）。');
  }

  if (!isPlainObject(parsed.stores)) {
    errors.push('备份文件缺少有效的数据表集合（stores 字段必须是对象）。');
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const normalizedStores = {};
  const storeCounts = {};
  let totalRecords = 0;

  for (const key of Object.keys(parsed.stores)) {
    if (!Object.hasOwn(STORES,key)) {
      errors.push(`备份文件包含未知的数据表「${key}」，无法安全导入。`);
    }
  }

  for (const storeName of STORE_NAMES) {
    const spec = STORES[storeName];
    const rows = parsed.stores[storeName];
    if (rows === undefined) {
      if (parsed.backupVersion === 2) errors.push('联合备份缺少表：' + storeName);
      // 允许旧版备份缺省空表，补为空数组
      normalizedStores[storeName] = [];
      storeCounts[storeName] = 0;
      continue;
    }
    if (!Array.isArray(rows)) {
      errors.push(`数据表「${storeName}」的内容必须是数组。`);
      continue;
    }

    const seenKeys = new Set();
    rows.forEach((row, idx) => {
      if (!isPlainObject(row)) {
        errors.push(`数据表「${storeName}」第 ${idx + 1} 条记录不是有效对象。`);
        return;
      }
      const pk = row[spec.keyPath];
      if (typeof pk !== 'string' || !pk.trim()) {
        errors.push(`数据表「${storeName}」第 ${idx + 1} 条记录缺少有效的主键「${spec.keyPath}」。`);
        return;
      }
      if (seenKeys.has(pk)) {
        errors.push(`数据表「${storeName}」存在重复主键「${pk}」。`);
        return;
      }
      seenKeys.add(pk);
      if (storeName === 'supplements' && (row.freqType === 'weekdays' || row.weekdays != null) &&
          (!Array.isArray(row.weekdays) || (row.freqType === 'weekdays' && !row.weekdays.length) ||
           !row.weekdays.every(day => Number.isInteger(day) && day >= 1 && day <= 7))) {
        errors.push(`数据表「supplements」记录「${pk}」的 weekdays 必须是有效的星期序号数组。`);
      }
      if (storeName === 'planPacks') {
        const plan = validatePlanPack(row.pack);
        if (!plan.ok) errors.push(`数据表「planPacks」记录「${pk}」的计划包内容无效：${plan.errors[0]}`);
        else if (row.periodStart !== row.pack.period.start || row.periodEnd !== row.pack.period.end || row.packVersion !== row.pack.version) {
          errors.push(`数据表「planPacks」记录「${pk}」的周期或版本与计划包内容不一致。`);
        }
      }

      if (row.createdAt !== undefined && !isValidISOString(row.createdAt)) {
        errors.push(`数据表「${storeName}」记录「${pk}」的 createdAt 时间格式无效。`);
      }
      if (row.updatedAt !== undefined && !isValidISOString(row.updatedAt)) {
        errors.push(`数据表「${storeName}」记录「${pk}」的 updatedAt 时间格式无效。`);
      }
    });

    normalizedStores[storeName] = rows;
    storeCounts[storeName] = rows.length;
    totalRecords += rows.length;
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    errors: [],
    data: {
      app: APP_ID,
      appVersion: typeof parsed.appVersion === 'string' ? parsed.appVersion : APP_VERSION,
      schemaVersion: parsed.schemaVersion,
      exportedAt: parsed.exportedAt,
      stores: normalizedStores,
      ...(gym ? { gym, backupVersion: 2 } : {}),
    },
    summary: {
      schemaVersion: parsed.schemaVersion,
      exportedAt: parsed.exportedAt,
      totalRecords,
      storeCounts,
    },
  };
}

function parseTimestamp(isoStr) {
  if (typeof isoStr !== 'string') return 0;
  const t = Date.parse(isoStr);
  return Number.isNaN(t) ? 0 : t;
}

/**
 * 按主键合并新旧记录，同主键保留 updatedAt 较新的记录（纯函数）
 * @param {Record<string, any>[]} existingRecords
 * @param {Record<string, any>[]} incomingRecords
 * @param {string} keyPath
 */
export function mergeStoreRecords(existingRecords, incomingRecords, keyPath) {
  const map = new Map();
  for (const item of existingRecords) {
    map.set(item[keyPath], structuredClone(item));
  }

  let added = 0;
  let updated = 0;
  let kept = 0;

  for (const inc of incomingRecords) {
    const pk = inc[keyPath];
    if (!map.has(pk)) {
      map.set(pk, structuredClone(inc));
      added++;
    } else {
      const cur = map.get(pk);
      const incTs = parseTimestamp(inc.updatedAt ?? inc.createdAt);
      const curTs = parseTimestamp(cur.updatedAt ?? cur.createdAt);
      if (incTs >= curTs) {
        map.set(pk, structuredClone(inc));
        updated++;
      } else {
        kept++;
      }
    }
  }

  return {
    merged: Array.from(map.values()),
    added,
    updated,
    kept,
  };
}

/**
 * 从数据库导出备份
 * @param {any} db
 * 只生成快照，不代表用户已分享或发起下载。
 * @param {{ exportedAt?: string }} [opts]
 */
export async function captureBackup(db, opts = {}) {
  const { exportedAt = nowISO() } = opts;
  const storesData = await db.exportAllStores();
  const storage = opts.storage ?? (typeof window === 'undefined' ? null : window.localStorage);
  return createBackupPayload(storesData, { exportedAt, gym: storage && readGymBackup(storage) });
}

export async function exportBackup(db, opts = {}) {
  const payload = await captureBackup(db, opts);
  const json = JSON.stringify(payload, null, 2);
  return { payload, json };
}

/** 在文件副本中预置此次备份时间，只有交付成功后才写回本机。 */
export async function deliverBackup(db, deliver = shareOrDownloadBackup, opts = {}) {
  const exportedAt = nowISO();
  const payload = await captureBackup(db, { ...opts, exportedAt });
  const settings = payload.stores.settings;
  const i = settings.findIndex(row => row.key === LAST_BACKUP_SETTING_KEY);
  const stamp = {
    key: LAST_BACKUP_SETTING_KEY, value: exportedAt,
    createdAt: settings[i]?.createdAt || exportedAt, updatedAt: exportedAt,
  };
  if (i < 0) settings.push(stamp);
  else settings[i] = stamp;
  const result = await deliver(JSON.stringify(payload, null, 2), backupFilename(exportedAt));
  if (result.ok && (result.method === 'share' || result.method === 'download')) {
    await db.put('settings', stamp, { preserveTimestamps: true });
  }
  return result;
}

/**
 * 将备份导入数据库（支持 'merge' 合并 与 'replace' 完全替换）
 * @param {any} db
 * @param {unknown} rawInput
 * @param {{ mode?: 'merge' | 'replace' }} [opts]
 */
export async function importBackup(db, rawInput, opts = {}) {
  const mode = opts.mode === 'replace' ? 'replace' : 'merge';
  const check = validateBackupPayload(rawInput);
  if (!check.ok) {
    return { ok: false, errors: check.errors };
  }

  const { stores, exportedAt } = check.data;
  if (opts.gym && !check.data.gym) return {ok:false, errors:['旧备份不含训练数据。']};
  if (!opts.gym && opts.growth === false) return {ok:false, errors:['请选择要恢复的数据。']};
  let added = 0, updated = 0, kept = 0, totalImported = 0, undoGym;
  const storeCounts = {}, writes = {};
  try {
    if (opts.growth !== false) {
      const before = await db.exportAllStores();
      for (const name of STORE_NAMES) {
        const incoming = stores[name].filter(row => name !== 'settings' || !isSecret(row.key));
        totalImported += incoming.length;
        if (mode === 'replace') {
          writes[name] = name === 'settings' ? [...incoming,...before.settings.filter(row=>isSecret(row.key))] : incoming;
          added += incoming.length;
        } else if (incoming.length) {
          const res = mergeStoreRecords(before[name], incoming, STORES[name].keyPath);
          writes[name] = res.merged;
          added += res.added; updated += res.updated; kept += res.kept;
        }
        if (writes[name]) writes[name] = writes[name].map(row => normalizeRecord(name,row,{preserveTimestamps:true,now:exportedAt}));
        storeCounts[name] = (writes[name] || before[name]).length;
      }
    }
    if (opts.gym) undoGym = restoreGymBackup(opts.storage ?? globalThis.localStorage, check.data.gym);
    if (opts.growth !== false) await db.replaceStores(writes);
  } catch (error) {
    try { undoGym?.(); } catch { return {ok:false, errors:['恢复失败，训练回滚未完成，请保留恢复前快照：' + error.message]}; }
    return {ok:false, errors:['恢复失败：' + error.message]};
  }
  return {
    ok: true,
    errors: [],
    mode,
    stats: {
      totalImported,
      added,
      updated,
      kept,
      storeCounts,
    },
  };
}

/**
 * 计算今日页/设置页的备份提醒状态（超过 7 天未备份或从未备份时提醒）
 * @param {string | null | undefined} lastBackupAtISO
 * @param {Date} [now=new Date()]
 */
export function getBackupReminderStatus(lastBackupAtISO, now = new Date(), firstUse = null, input = BACKUP_REMIND_DAYS) {
  const interval = reminderInterval(input);
  if (!interval) return {needsBackup:false, neverBackedUp:!lastBackupAtISO, lastBackupAt:lastBackupAtISO, title:"提醒已关闭"};
  if (!lastBackupAtISO) {
    const age = daysSinceISO(firstUse, now);
    return {
      needsBackup: age === null || age >= interval,
      neverBackedUp: true,
      daysSince: null,
      lastBackupAt: null,
      title: '尚未备份本地数据',
      message: '所有数据仅保存在本机浏览器，建议定期导出 JSON 存入 iPhone「文件」。',
    };
  }
  const days = daysSinceISO(lastBackupAtISO, now);
  if (days === null) {
    return {
      needsBackup: true,
      neverBackedUp: true,
      daysSince: null,
      lastBackupAt: null,
      title: '尚未备份本地数据',
      message: '建议导出一份备份保存到「文件」，防止清理缓存导致丢失。',
    };
  }
  if (days >= interval) {
    return {
      needsBackup: true,
      neverBackedUp: false,
      daysSince: days,
      lastBackupAt: lastBackupAtISO,
      title: `已 ${days} 天未备份`,
      message: `距离上次备份已过去 ${days} 天，花 10 秒导出一份新备份更安心。`,
    };
  }
  return {
    needsBackup: false,
    neverBackedUp: false,
    daysSince: days,
    lastBackupAt: lastBackupAtISO,
    title: '近期已备份',
    message: days === 0 ? '今天已备份' : `${days} 天前已备份`,
  };
}

export const BACKUP_URL_REVOKE_MS = 60000;

/**
 * 在浏览器中优先通过 Web Share API 分享备份文件（iPhone 可直接存到“文件”），不支持时回退下载
 * @param {string} jsonString
 * @param {string} [filename]
 */
export async function shareOrDownloadBackup(jsonString, filename) {
  const safeName = filename || backupFilename();

  if (typeof File !== 'undefined' && globalThis.navigator?.share && globalThis.navigator?.canShare) {
    try {
      const file = new File([jsonString], safeName, { type: 'application/json' });
      if (globalThis.navigator.canShare({ files: [file] })) {
        await globalThis.navigator.share({
          title: '成长台数据备份',
          files: [file],
        });
        return { ok: true, method: 'share', filename: safeName };
      }
    } catch (err) {
      if (err && err.name === 'AbortError') {
        return { ok: false, method: 'cancelled', filename: safeName };
      }
      // 其他异常继续回退到文件下载
    }
  }

  if (typeof document !== 'undefined' && typeof Blob !== 'undefined') {
    const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = safeName;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    const timer = setTimeout(() => {
      a.remove();
      URL.revokeObjectURL(url);
    }, BACKUP_URL_REVOKE_MS);
    timer?.unref?.();
    return { ok: true, method: 'download', filename: safeName };
  }

  return { ok: false, method: 'unsupported', filename: safeName };
}
