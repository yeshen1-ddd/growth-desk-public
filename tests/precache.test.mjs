import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_ROOT_DIR,
  DEFAULT_SW_PATH,
  isRuntimeAssetPath,
  collectPrecacheAssets,
  computeCacheVersion,
  computeCacheVersionFromEntries,
  parseServiceWorkerPrecache,
  updateServiceWorkerContent,
} from '../scripts/gen-precache.mjs';

/**
 * 移除 JS 源码中的单行与多行注释（保留字符串字面量），便于做轻量静态 import 扫描
 */
function stripJsComments(code) {
  return code.replace(
    /(['"`])(?:\\.|(?!\1)[\s\S])*\1|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
    (match, quote) => (quote ? match : ' ')
  );
}

/**
 * 提取 JS 文件中的全部静态 import/export from 与动态 import() 路径
 */
function extractModuleSpecifiers(code) {
  const cleaned = stripJsComments(code);
  const specs = new Set();

  const staticRe = /\b(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  const dynamicRe = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

  let m;
  while ((m = staticRe.exec(cleaned)) !== null) {
    specs.add(m[1]);
  }
  while ((m = dynamicRe.exec(cleaned)) !== null) {
    specs.add(m[1]);
  }
  return [...specs];
}

test('sw.js 中的 PRECACHE_ASSETS 与 CACHE_VERSION 与生成逻辑完全一致（漏跑脚本必败）', () => {
  const swRaw = fs.readFileSync(DEFAULT_SW_PATH, 'utf8');
  const parsed = parseServiceWorkerPrecache(swRaw);

  const expectedAssets = collectPrecacheAssets(DEFAULT_ROOT_DIR);
  const expectedVersion = computeCacheVersion(DEFAULT_ROOT_DIR, expectedAssets);

  assert.deepEqual(
    parsed.assets,
    expectedAssets,
    'sw.js 的 PRECACHE_ASSETS 与当前目录扫描结果不一致，请运行 node apps/growth-desk/scripts/gen-precache.mjs'
  );
  assert.equal(
    parsed.cacheVersion,
    expectedVersion,
    'sw.js 的 CACHE_VERSION 与当前运行时文件内容哈希不一致，请运行 node apps/growth-desk/scripts/gen-precache.mjs'
  );

  const regenerated = updateServiceWorkerContent(swRaw, {
    cacheVersion: expectedVersion,
    assets: expectedAssets,
  });
  assert.equal(regenerated, swRaw, 'sw.js 预缓存区块格式应与生成器输出完全一致');
});

test('预缓存清单中每个文件均真实存在，且已排除非运行时文件', () => {
  const swRaw = fs.readFileSync(DEFAULT_SW_PATH, 'utf8');
  const { assets } = parseServiceWorkerPrecache(swRaw);

  assert.ok(assets.length >= 25, `预缓存文件数量异常偏少：${assets.length}`);

  // 确认按字典序升序排列
  const sorted = [...assets].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  assert.deepEqual(assets, sorted, 'PRECACHE_ASSETS 必须按路径升序排列');

  for (const rel of assets) {
    assert.ok(rel.startsWith('./'), `预缓存路径必须为 ./ 相对路径：${rel}`);
    const subPath = rel.slice(2);
    const fullPath = path.join(DEFAULT_ROOT_DIR, ...subPath.split('/'));
    assert.ok(fs.existsSync(fullPath), `预缓存清单中的文件不存在：${rel}`);
    assert.ok(fs.statSync(fullPath).isFile(), `预缓存清单条目必须是普通文件：${rel}`);

    assert.ok(!/(^|\/)(tests|verify|scripts)(\/|$)/.test(subPath), `不应包含测试/验证/脚本目录：${rel}`);
    assert.ok(!subPath.toLowerCase().endsWith('.md'), `不应包含 Markdown 文档：${rel}`);
    assert.ok(!/\.(test|spec)\.[cm]?[jt]s$/i.test(subPath), `不应包含测试文件：${rel}`);
    assert.notEqual(subPath, 'sw.js', '不应将 sw.js 自身加入预缓存清单');
  }

  // 过滤规则单测断言
  assert.equal(isRuntimeAssetPath('src/modules/career/views.js'), true);
  assert.equal(isRuntimeAssetPath('icons/icon-180.png'), true);
  assert.equal(isRuntimeAssetPath('sw.js'), false);
  assert.equal(isRuntimeAssetPath('gym/sw.js'), false);
  assert.equal(isRuntimeAssetPath('gym/assets/index.js'), false);
  assert.equal(isRuntimeAssetPath('gym/index.html'), false);
  assert.equal(isRuntimeAssetPath('gym/exercise-media/still/0001.webp'), false);
  assert.equal(isRuntimeAssetPath('gym-src/GYM-SOURCE.md'), false);
  assert.equal(isRuntimeAssetPath('gym-src/notes.json'), false);
  assert.equal(isRuntimeAssetPath('vercel.json'), false);
  assert.equal(isRuntimeAssetPath('README.md'), false);
  assert.equal(isRuntimeAssetPath('src/modules/diet/LOGIC.md'), false);
  assert.equal(isRuntimeAssetPath('src/modules/body/tests/index.js'), false);
  assert.equal(isRuntimeAssetPath('src/modules/diet/tests/logic.test.mjs'), false);
  assert.equal(isRuntimeAssetPath('src/modules/growth/verify/02-focus-timer-running-light.png'), false);
  assert.equal(isRuntimeAssetPath('screenshot.png'), false);
});

test('所有被 index.html、manifest 及 ES Modules 静态 import 的模块文件均在预缓存清单中', () => {
  const swRaw = fs.readFileSync(DEFAULT_SW_PATH, 'utf8');
  const assetSet = new Set(parseServiceWorkerPrecache(swRaw).assets);

  // 1. 检查 index.html 引用的样式、脚本、manifest 与图标
  const indexHtml = fs.readFileSync(path.join(DEFAULT_ROOT_DIR, 'index.html'), 'utf8');
  const htmlRefs = [...indexHtml.matchAll(/\b(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(htmlRefs.length >= 4, 'index.html 应包含基础静态资源引用');
  for (const ref of htmlRefs) {
    assert.ok(ref.startsWith('./'), `index.html 引用应使用相对路径：${ref}`);
    assert.ok(assetSet.has(ref), `index.html 引用的资源未列入 PRECACHE_ASSETS：${ref}`);
  }

  // 2. 检查 manifest.webmanifest 中的图标
  const manifest = JSON.parse(
    fs.readFileSync(path.join(DEFAULT_ROOT_DIR, 'manifest.webmanifest'), 'utf8')
  );
  for (const icon of manifest.icons || []) {
    assert.ok(assetSet.has(icon.src), `manifest 图标未列入 PRECACHE_ASSETS：${icon.src}`);
  }

  // 3. 扫描 src/ 下所有运行时 JS 模块的 import 依赖图
  const srcRoot = path.join(DEFAULT_ROOT_DIR, 'src');
  const jsFiles = [];
  function collectSrcJs(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'tests' || entry.name === 'verify') continue;
        collectSrcJs(full);
      } else if (entry.isFile() && /\.[cm]?js$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name)) {
        jsFiles.push(full);
      }
    }
  }
  collectSrcJs(srcRoot);
  assert.ok(jsFiles.length >= 20, '应扫描到全部核心与业务模块 JS 文件');

  for (const filePath of jsFiles) {
    const relSelf = './' + path.relative(DEFAULT_ROOT_DIR, filePath).split(path.sep).join('/');
    assert.ok(assetSet.has(relSelf), `运行时模块文件本身缺失于 PRECACHE_ASSETS：${relSelf}`);

    const code = fs.readFileSync(filePath, 'utf8');
    const specifiers = extractModuleSpecifiers(code);
    for (const spec of specifiers) {
      assert.ok(
        spec.startsWith('./') || spec.startsWith('../'),
        `禁止外部依赖或裸模块路径（${relSelf} -> ${spec}）`
      );
      const resolvedFull = path.resolve(path.dirname(filePath), spec);
      assert.ok(
        fs.existsSync(resolvedFull) && fs.statSync(resolvedFull).isFile(),
        `模块 ${relSelf} import 的目标文件不存在：${spec}`
      );
      const resolvedRel =
        './' + path.relative(DEFAULT_ROOT_DIR, resolvedFull).split(path.sep).join('/');
      assert.ok(
        assetSet.has(resolvedRel),
        `模块 ${relSelf} import 的文件 ${resolvedRel} 未列入 sw.js PRECACHE_ASSETS`
      );
    }
  }
});

test('任意运行时文件内容变更或增删均会改变 CACHE_VERSION，且跨 CRLF/LF 保持一致', () => {
  const baseEntries = [
    { asset: './index.html', content: '<!doctype html>\n<html></html>\n' },
    { asset: './src/app.js', content: "console.log('v1');\n" },
  ];
  const crlfEntries = [
    { asset: './index.html', content: '<!doctype html>\r\n<html></html>\r\n' },
    { asset: './src/app.js', content: "console.log('v1');\r\n" },
  ];
  const modifiedContentEntries = [
    { asset: './index.html', content: '<!doctype html>\n<html></html>\n' },
    { asset: './src/app.js', content: "console.log('v2');\n" },
  ];
  const addedFileEntries = [
    ...baseEntries,
    { asset: './src/modules/career/views.js', content: 'export const ok = true;\n' },
  ];

  const vBase = computeCacheVersionFromEntries(baseEntries);
  const vCrlf = computeCacheVersionFromEntries(crlfEntries);
  const vModified = computeCacheVersionFromEntries(modifiedContentEntries);
  const vAdded = computeCacheVersionFromEntries(addedFileEntries);

  assert.equal(vBase, vCrlf, 'Windows CRLF 与 Linux LF 应生成相同的 CACHE_VERSION');
  assert.notEqual(vBase, vModified, '修改任意文件内容后 CACHE_VERSION 必须改变');
  assert.notEqual(vBase, vAdded, '新增模块文件后 CACHE_VERSION 必须改变');
});
