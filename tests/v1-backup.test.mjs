// 需求 v1 验收「备份往返」：v1 新增的数据经全量备份导出，再用替换或合并导入，原样回来。
// 复盘走真实的 changeReview 写入路径（同一期多份意见 + 我的决定 + 计划与达成）。全部是虚构数据。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryDB } from '../src/core/db.js';
import { exportBackup, importBackup } from '../src/core/backup.js';
import { savePlanPack } from '../src/core/plan-storage.js';
import { changeReview, mergeReviews } from '../src/modules/growth/reviews.js';
import { cleanMeasurement } from '../src/modules/body/measurement-data.js';
import sample from './fixtures/sample-plan.json' with { type: 'json' };

const PLAN = '- 训练达成：计划 4 次（按 openGym），实际 3 次';

async function seed() {
  const db = createMemoryDB();
  await savePlanPack(db, sample, 'file', sample.period.start);
  const period = {
    periodStart: '2032-03-01',
    periodEnd: '2032-03-07',
    materialText: '# 示例复盘材料\n\n## 计划与达成\n' + PLAN,
    planSection: PLAN,
  };
  await changeReview(db, period, { type: 'reply', source: 'Claude', text: '示例意见一' });
  await changeReview(db, period, { type: 'reply', source: 'ChatGPT', text: '示例意见二' });
  await changeReview(db, period, { type: 'reply', source: '某个本地模型', text: '示例意见三' });
  await changeReview(db, period, { type: 'decision', text: '示例决定：下周先保证入睡时间' });
  await db.put('focusSessions', {
    id: 'focus_v1', date: '2032-03-03', category: '项目', mainTask: '示例任务',
    plannedMinutes: 25, actualMinutes: 25, status: 'finished', completed: true,
  });
  // 围度按记围度面板的方式整理（输入框给的是文字），再附一张压缩后的照片
  const measured = cleanMeasurement({
    date: '2032-03-04', waist: '80.5', waistSite: '肚脐高度', chest: '92', arm: '30.5', armSite: '放松最粗处',
  });
  await db.put('measurements', { ...measured, photo: 'data:image/jpeg;base64,/9j/2Q==' });
  await db.put('sidePosts', {
    id: 'post_v1', title: '示例笔记', publishDate: '2032-03-02', publishTime: '20:30', link: '',
    h24: { views: 500, likes: 30, saves: 20, comments: 5, followers: 3 },
    h72: { views: 900, likes: 50, saves: 40, comments: 8, followers: 6 },
  });
  return db;
}

test('需求 v1 的新数据都进全量备份：复盘多份意见、我的决定与计划与达成，专注分类、围度、小红书、计划包，替换与合并导入都原样往返', async () => {
  const db = await seed();
  const before = await db.exportAllStores();
  for (const store of ['planPacks', 'reviews', 'focusSessions', 'measurements', 'sidePosts']) {
    assert.ok(before[store].length > 0, store + ' 应有数据');
  }
  const { json } = await exportBackup(db, { exportedAt: '2032-03-07T12:00:00.000Z' });

  // 同一台：清空后替换导入
  await db.clearAll();
  assert.equal((await importBackup(db, json, { mode: 'replace' })).ok, true);
  assert.deepEqual(await db.exportAllStores(), before);

  // 换一台空库：替换、合并都得到同样的数据
  for (const mode of ['replace', 'merge']) {
    const other = createMemoryDB();
    assert.equal((await importBackup(other, json, { mode })).ok, true, mode);
    assert.deepEqual(await other.exportAllStores(), before, mode);
  }

  // 读回来的复盘：同一期一条记录，三份意见按保存顺序、来源不变，决定与计划与达成都在
  const rows = await db.getAll('reviews');
  assert.equal(rows.length, 1);
  const [rev] = mergeReviews(rows);
  assert.deepEqual(rev.aiReplies.map((r) => [r.source, r.text]), [
    ['Claude', '示例意见一'],
    ['ChatGPT', '示例意见二'],
    ['某个本地模型', '示例意见三'],
  ]);
  assert.equal(rev.myDecision, '示例决定：下周先保证入睡时间');
  assert.equal(rev.planSection, PLAN);
  assert.match(rev.materialText, /## 计划与达成\n- 训练达成/);
});
