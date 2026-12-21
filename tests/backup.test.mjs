import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryDB } from '../src/core/db.js';
import {
  largePhotoBackup, backupFilename,
  exportBackup,
  importBackup,
  validateBackupPayload,
  getBackupReminderStatus,
  deliverBackup,
} from '../src/core/backup.js';

test('备份文件名按上海跨日，普通和含训练的交付使用同一命名', async () => {
  assert.equal(backupFilename('2026-12-31T16:00:00Z'),'growth-desk-backup-2027-01-01.json');
  for (const storage of [null,{length:0,getItem:()=>null}]) {
    await deliverBackup(createMemoryDB(), async (json,name) => {
      const payload = JSON.parse(json);
      assert.equal(Boolean(payload.gym),Boolean(storage));
      assert.equal(name,backupFilename(payload.exportedAt));
      return {ok:true,method:'download'};
    },{storage});
  }
});
test('围度含照片：全量文件经合并和替换均无损往返', async () => {
  const db = createMemoryDB();
  const row = await db.put('measurements',{date:'2026-05-04',waist:74.1,waistSite:'最细处',photo:'data:image/jpeg;base64,/9j/2Q=='});
  const {json} = await exportBackup(db);
  for (const mode of ['merge','replace']) {
    const target = createMemoryDB();
    assert.equal((await importBackup(target,json,{mode})).ok,true);
    assert.deepEqual(await target.get('measurements',row.id),row);
  }
  assert.equal(largePhotoBackup([row]),false);
  assert.equal(largePhotoBackup([{photo:'A'.repeat(2**20)},{photo:'B'.repeat(2**20+1)}]),true);
});
test('取消分享、无法交付均保持原备份时间与提醒，不制造首次备份', async () => {
  const db = createMemoryDB();
  const now = new Date('2026-11-30T00:00:00Z');
  for (const previous of [null, '2026-11-20T00:00:00Z']) {
    if (previous) await db.put('settings', { key: 'app.lastBackupAt', value: previous });
    const before = await db.exportAllStores();
    for (const method of ['cancelled', 'unsupported']) {
      const result = await deliverBackup(db, async () => ({ ok: false, method }));
      assert.equal(result.method, method);
      assert.deepEqual(await db.exportAllStores(), before);
      assert.equal(getBackupReminderStatus(previous, now).needsBackup, true);
    }
  }
});

test('成功分享和下载发起后才写备份时间，文件恢复后与成功时的库一致', async () => {
  for (const method of ['share', 'download']) {
    const db = createMemoryDB();
    const key = 'app.lastBackupAt';
    const old = await db.put('settings', { key, value: '2026-11-01T00:00:00Z' });
    let file;
    await deliverBackup(db, async json => {
      assert.deepEqual(await db.get('settings', key), old, '分享尚未完成，不能提前写库');
      file = json;
      return { ok: true, method };
    });
    const saved = await db.get('settings', key);
    assert.equal(saved.value, JSON.parse(file).exportedAt);
    assert.equal(saved.createdAt, old.createdAt);
    const restored = createMemoryDB();
    assert.equal((await importBackup(restored, file, { mode: 'replace' })).ok, true);
    assert.deepEqual(await restored.exportAllStores(), await db.exportAllStores());
  }
});

test('系统分享拒绝 AbortError 不回退下载，成功 resolve 才完成首次备份', async t => {
  const db = createMemoryDB();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let cancel = true;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    canShare: ({ files }) => files.length === 1,
    share: async () => { if (cancel) throw new DOMException('取消', 'AbortError'); },
  } });
  t.after(() => previous ? Object.defineProperty(globalThis, 'navigator', previous) : delete globalThis.navigator);
  assert.equal((await deliverBackup(db)).method, 'cancelled');
  assert.equal(await db.count('settings'), 0);
  cancel = false;
  assert.equal((await deliverBackup(db)).method, 'share');
  assert.equal(getBackupReminderStatus((await db.get('settings', 'app.lastBackupAt')).value).needsBackup, false);
});

test('新库首周不提示且仍是未备份，满七天恢复提醒；旧库无起点不延后', () => {
  const first = '2026-11-20T00:00:00Z';
  const pending = getBackupReminderStatus(null, new Date('2026-11-26T23:59:59Z'), first);
  assert.equal(pending.needsBackup, false);
  assert.equal(pending.neverBackedUp, true);
  assert.equal(getBackupReminderStatus(null, new Date('2026-11-27T00:00:00Z'), first).needsBackup, true);
  assert.equal(getBackupReminderStatus(null, new Date(first)).needsBackup, true);
});

test('备份导出 → 清空 → 完全替换导入：全部数据与时间戳往返完全一致', async () => {
  const db = createMemoryDB();
  await db.put('settings', { key: 'diet.proteinMin', value: 120 }, { now: '2026-11-20T08:00:00.000Z' });
  await db.put('meals', {
    id: 'meal_1',
    date: '2026-11-25',
    name: '鸡蛋 + 牛奶',
    protein: 26,
    kcal: 290,
  }, { now: '2026-11-25T01:00:00.000Z' });
  await db.put('applications', {
    id: 'app_1',
    company: '某广州AI公司',
    role: 'Java后端实习生',
    status: '已投',
    nextFollowUp: '2026-12-02',
  }, { now: '2026-11-25T02:00:00.000Z' });

  const { json } = await exportBackup(db, {
    exportedAt: '2026-11-25T04:00:00.000Z',
  });
  const snapshotAfterExport = await db.exportAllStores();

  // 清空数据库
  await db.clearAll();
  assert.equal(await db.count('meals'), 0);
  assert.equal(await db.count('applications'), 0);
  assert.equal(await db.count('settings'), 0);

  // 完全替换恢复
  const res = await importBackup(db, json, { mode: 'replace' });
  assert.equal(res.ok, true);

  const snapshotAfterRestore = await db.exportAllStores();
  assert.deepEqual(snapshotAfterRestore, snapshotAfterExport);
});

test('备份合并模式：按 id 对比 updatedAt，覆盖较旧记录并保留本地较新记录', async () => {
  const db = createMemoryDB();
  // 本地有一条较新的记录 m_keep 和一条较旧的记录 m_update
  await db.put(
    'notes',
    {
      id: 'n_keep',
      content: '本地后来修改的新内容',
      createdAt: '2026-11-20T00:00:00.000Z',
      updatedAt: '2026-11-25T10:00:00.000Z',
    },
    { preserveTimestamps: true }
  );
  await db.put(
    'notes',
    {
      id: 'n_update',
      content: '本地旧内容',
      createdAt: '2026-11-20T00:00:00.000Z',
      updatedAt: '2026-11-21T10:00:00.000Z',
    },
    { preserveTimestamps: true }
  );

  const incomingBackup = {
    app: 'growth-desk',
    schemaVersion: 1,
    exportedAt: '2026-11-25T12:00:00.000Z',
    stores: {
      notes: [
        {
          id: 'n_keep',
          content: '备份里的旧版本',
          createdAt: '2026-11-20T00:00:00.000Z',
          updatedAt: '2026-11-22T10:00:00.000Z',
        },
        {
          id: 'n_update',
          content: '备份里的新版本',
          createdAt: '2026-11-20T00:00:00.000Z',
          updatedAt: '2026-11-24T10:00:00.000Z',
        },
        {
          id: 'n_added',
          content: '备份新增条目',
          createdAt: '2026-11-23T00:00:00.000Z',
          updatedAt: '2026-11-23T00:00:00.000Z',
        },
      ],
    },
  };

  const res = await importBackup(db, incomingBackup, { mode: 'merge' });
  assert.equal(res.ok, true);
  assert.equal(res.stats.added, 1);
  assert.equal(res.stats.updated, 1);
  assert.equal(res.stats.kept, 1);

  assert.equal((await db.get('notes', 'n_keep')).content, '本地后来修改的新内容');
  assert.equal((await db.get('notes', 'n_update')).content, '备份里的新版本');
  assert.equal((await db.get('notes', 'n_added')).content, '备份新增条目');
});

test('导入校验：拒绝各类损坏或不合法的备份数据并返回清晰的中文原因', async () => {
  // 1. 非法 JSON
  const badJson = validateBackupPayload('{invalid json');
  assert.equal(badJson.ok, false);
  assert.match(badJson.errors[0], /不是合法的 JSON 格式/);

  // 2. 非本应用备份
  const wrongApp = validateBackupPayload({
    app: 'other-app',
    schemaVersion: 1,
    exportedAt: '2026-11-25T00:00:00.000Z',
    stores: {},
  });
  assert.equal(wrongApp.ok, false);
  assert.match(wrongApp.errors[0], /非成长台备份文件/);

  // 3. 高于当前支持的 schemaVersion
  const futureVer = validateBackupPayload({
    app: 'growth-desk',
    schemaVersion: 99,
    exportedAt: '2026-11-25T00:00:00.000Z',
    stores: {},
  });
  assert.equal(futureVer.ok, false);
  assert.match(futureVer.errors[0], /高于当前应用支持版本/);

  // 4. 未知数据表与缺失主键
  const badRecord = validateBackupPayload({
    app: 'growth-desk',
    schemaVersion: 1,
    exportedAt: '2026-11-25T00:00:00.000Z',
    stores: {
      hackedTable: [],
      meals: [{ name: '没有id的记录' }],
    },
  });
  assert.equal(badRecord.ok, false);
  assert.ok(badRecord.errors.some((e) => e.includes('未知的数据表「hackedTable」')));
  assert.ok(badRecord.errors.some((e) => e.includes('缺少有效的主键「id」')));

  // 导入时原数据库不受坏文件污染
  const db = createMemoryDB();
  await db.put('notes', { id: 'safe_1', content: '原有安全数据' });
  const importRes = await importBackup(db, badRecord);
  assert.equal(importRes.ok, false);
  assert.equal(await db.count('notes'), 1);
});

test('超过 7 天未备份提醒状态判定正确', () => {
  const now = new Date('2026-11-25T12:00:00.000Z');
  assert.equal(getBackupReminderStatus(null, now).needsBackup, true);
  assert.equal(getBackupReminderStatus('2026-11-17T00:00:00.000Z', now).needsBackup, true); // 8天前
  assert.equal(getBackupReminderStatus('2026-11-22T00:00:00.000Z', now).needsBackup, false); // 3天前
});

test('联合备份：筛选键、两边独立、版本校验及恢复前快照', async () => {
  const map = new Map([['gym_state_v1','{"workouts":[],"apiKey":"不应导出"}'],['gd:gym-plan:version','2'],['other','不应导出']]);
  const storage = {get length(){return map.size},key:i=>[...map.keys()][i],getItem:k=>map.get(k)??null,
    setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
  const db = createMemoryDB();
  await db.put('notes',{id:'one'});
  const {payload,json} = await exportBackup(db,{storage});
  assert.equal(payload.backupVersion,2);
  assert.ok(!json.includes('不应导出'));
  assert.equal(validateBackupPayload({...payload,backupVersion:3}).ok,false);
  await db.clear('notes');
  const original = '{"bodyweight":[]}';
  map.set('gym_state_v1',original);
  map.set('gd:gym-plan:old','old');
  await importBackup(db,payload,{gym:false,mode:'replace',storage});
  assert.equal(map.get('gym_state_v1'),original);
  assert.equal(await db.count('notes'),1);
  await db.clear('notes');
  const result=await importBackup(db,payload,{growth:false,gym:true,storage});
  assert.ok(result.ok); assert.equal(await db.count('notes'),0);
  assert.equal(map.has('gd:gym-plan:old'),false);
  assert.equal([...map.entries()].find(([k])=>k.startsWith('gd:gym-restore:'))[1],original);
  assert.deepEqual(JSON.parse(map.get('gym_state_v1')),{workouts:[]});
  assert.equal(map.get('other'),'不应导出');
  map.set('gym_state_v1',original);
  map.set('gd:gym-plan:old','old');
  const brokenDB = {...db,replaceStores:async()=>{throw Error('事务失败')}};
  assert.equal((await importBackup(brokenDB,payload,{gym:true,storage})).ok,false);
  assert.equal(map.get('gym_state_v1'),original);
  assert.equal(map.get('gd:gym-plan:old'),'old');
  const truncated = structuredClone(payload);
  delete truncated.stores.meals;
  assert.equal(validateBackupPayload(truncated).ok,false);
  storage.setItem=()=>{throw Error('空间不足')};
  assert.equal((await importBackup(db,payload,{growth:true,gym:true,storage})).ok,false);
  assert.equal(await db.count('notes'),0);
});

test('可调提醒：到期当天、关闭、成功导出后不再提醒', async () => {
  const now = new Date('2026-12-05T12:00:00Z'), last='2026-12-02T12:00:00Z';
  assert.equal(getBackupReminderStatus(last,now,null,3).needsBackup,true);
  assert.equal(getBackupReminderStatus(last,now,null,4).needsBackup,false);
  assert.equal(getBackupReminderStatus(null,now,null,0).needsBackup,false);
  assert.equal(getBackupReminderStatus(now.toISOString(),now,null,1).needsBackup,false);
});
test('持久保存：不支持时跳过，支持时请求并返回授权结果',async t=>{
  const {requestPersistentStorage}=await import('../src/core/db.js');
  let storage; t.mock.getter(globalThis,'navigator',()=>({storage}));
  assert.equal((await requestPersistentStorage()).supported,false);
  let calls=0;
  storage={persisted:async()=>false,persist:async()=>{calls++;return true}};
  assert.equal((await requestPersistentStorage()).persisted,true);
  assert.equal(calls,1);
});
