import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
test('公开版：示例周没有个人日期、历史或负重，能从源计划重建', () => {
  const plan = JSON.parse(read('gym/plan-sync.json'));
  assert.match(plan.name, /示例/);
  assert.deepEqual(plan.exceptions, {});
  assert.equal(plan.legacyExceptions, undefined);
  assert.equal(plan.version, 1);
  assert.ok(plan.routines.length);
  for (const r of plan.routines) for (const x of r.ex) {
    assert.equal(x.weight, 0);
    assert.doesNotMatch(x.note, /[0-9] *(kg|公斤)/i);
  }
});
test('公开版：训练入口从源码构建，不嵌入个人库或自动生成训练历史', () => {
  const src = read('gym-src/opengym/frontend/src/store/useStore.js');
  assert.doesNotMatch(src, /await get\(\)\.resetDemo\(\)/);
  const assets = new URL('../gym/assets/', import.meta.url);
  const js = readdirSync(assets).filter(n => n.endsWith('.js')).map(n => read('gym/assets/' + n)).join('\n');
  assert.match(js, /gd:gym-plan:version/);
  assert.doesNotMatch(js, /#\/personal-training|planSourceFiles|KnowledgeBase\/|current-plan\x60,|obsidian-plan-heading/);
  assert.ok(!existsSync(new URL('../gym/exercise-media', import.meta.url)));
  assert.ok(read('gym-src/opengym/LICENSE').includes('GNU AFFERO GENERAL PUBLIC LICENSE'));
});
