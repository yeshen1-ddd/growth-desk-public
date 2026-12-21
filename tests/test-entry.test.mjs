// Node 24 把 `node --test <目录>` 的目录当入口，只跑该目录 index.js 引入的文件：
// 测试文件忘了挂进 index.js 就会被整份跳过而不报错（任务63 的 server*.test.mjs 曾因此一直没跑）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const APP = fileURLToPath(new URL('..', import.meta.url));
const dirs = ['tests', ...readdirSync(join(APP, 'src/modules')).map((m) => join('src/modules', m, 'tests'))]
  .filter((d) => existsSync(join(APP, d, 'index.js')));

test('每个测试目录的 *.test.mjs 都挂进了 index.js（或 index.js 按目录自动加载）', () => {
  assert.ok(dirs.length >= 7);
  const missing = [];
  for (const d of dirs) {
    const entry = readFileSync(join(APP, d, 'index.js'), 'utf8');
    if (/readdirSync\(/.test(entry) && /\.test\.mjs/.test(entry)) continue;
    for (const f of readdirSync(join(APP, d)).filter((n) => n.endsWith('.test.mjs'))) {
      if (!entry.includes(`'./${f}'`)) missing.push(join(d, f));
    }
  }
  assert.deepEqual(missing, []);
});
