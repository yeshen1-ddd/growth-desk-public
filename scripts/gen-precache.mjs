/**
 * 自动扫描 apps/growth-desk 运行时文件，生成排序后的 PRECACHE_ASSETS 与内容短哈希 CACHE_VERSION，并写回 sw.js。
 * 用法：node scripts/gen-precache.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT_DIR = path.resolve(__dirname, '..');
export const DEFAULT_SW_PATH = path.join(DEFAULT_ROOT_DIR, 'sw.js');

// gym/ 是同源托管的 openGym，由它自己的 sw.js（作用域 /gym/）缓存；gym-src/ 只放来源说明
const EXCLUDED_DIRS = new Set(['tests', 'verify', 'gym', 'gym-src', 'scripts', 'node_modules', 'api']);

const TEXT_EXTENSIONS = new Set([
  '.html',
  '.webmanifest',
  '.js',
  '.mjs',
  '.css',
  '.json',
  '.svg',
  '.txt',
]);

const SCREENSHOT_IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.bmp',
]);

/**
 * 判断相对路径（POSIX 格式，不带前导 ./）是否属于运行时需要预缓存的文件
 * @param {string} relPosix 例如 'src/modules/career/views.js' 或 'icons/icon-192.png'
 */
export function isRuntimeAssetPath(relPosix) {
  if (!relPosix || relPosix === 'sw.js' || ['vercel.json','package.json','package-lock.json'].includes(relPosix)) return false;

  const segments = relPosix.split('/');
  for (let i = 0; i < segments.length - 1; i++) {
    const dir = segments[i];
    if (!dir || dir.startsWith('.') || EXCLUDED_DIRS.has(dir)) {
      return false;
    }
  }

  const fileName = segments[segments.length - 1];
  if (!fileName || fileName.startsWith('.')) return false;

  const lower = fileName.toLowerCase();
  if (lower.endsWith('.md')) return false;
  if (/\.(test|spec)\.[cm]?[jt]s$/i.test(lower)) return false;
  if (/\.(map|bak|tmp|log)$/i.test(lower)) return false;

  const ext = path.posix.extname(lower);
  if (SCREENSHOT_IMAGE_EXTENSIONS.has(ext)) {
    // 仅保留 icons/ 目录下的应用图标，排除其他位置的截图或图片产物
    return segments[0] === 'icons';
  }

  return true;
}

/**
 * 递归遍历目录，收集排序后的预缓存清单（格式为 './xxx'）
 * @param {string} rootDir
 * @returns {string[]}
 */
export function collectPrecacheAssets(rootDir = DEFAULT_ROOT_DIR) {
  const results = [];

  function walk(currentDir, relPrefix) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const relPosix = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const fullPath = path.join(currentDir, entry.name);

      if (entry.isDirectory()) {
        if (EXCLUDED_DIRS.has(entry.name)) continue;
        walk(fullPath, relPosix);
      } else if (entry.isFile()) {
        if (isRuntimeAssetPath(relPosix)) {
          results.push(`./${relPosix}`);
        }
      }
    }
  }

  walk(rootDir, '');
  results.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return results;
}

/**
 * 根据排序后的文件条目计算跨平台一致的短哈希版本号（文本文档归一化 CRLF -> LF）
 * @param {Array<{ asset: string, content: Buffer | string }>} entries
 * @returns {string}
 */
export function computeCacheVersionFromEntries(entries) {
  const sorted = [...entries].sort((a, b) => (a.asset < b.asset ? -1 : a.asset > b.asset ? 1 : 0));
  const hash = crypto.createHash('sha256');

  for (const { asset, content } of sorted) {
    const ext = path.posix.extname(asset).toLowerCase();
    let payload;
    if (typeof content === 'string') {
      payload = Buffer.from(content.replace(/\r\n/g, '\n'), 'utf8');
    } else if (TEXT_EXTENSIONS.has(ext)) {
      payload = Buffer.from(content.toString('utf8').replace(/\r\n/g, '\n'), 'utf8');
    } else {
      payload = content;
    }

    hash.update(`${asset}\0${payload.length}\0`, 'utf8');
    hash.update(payload);
    hash.update('\0', 'utf8');
  }

  return `growth-desk-${hash.digest('hex').slice(0, 10)}`;
}

/**
 * 读取磁盘上的运行时文件并生成 CACHE_VERSION
 * @param {string} rootDir
 * @param {string[]} assets
 * @returns {string}
 */
export function computeCacheVersion(rootDir = DEFAULT_ROOT_DIR, assets = collectPrecacheAssets(rootDir)) {
  const entries = assets.map((asset) => {
    const rel = asset.replace(/^\.\//, '');
    const fullPath = path.join(rootDir, ...rel.split('/'));
    return {
      asset,
      content: fs.readFileSync(fullPath),
    };
  });
  return computeCacheVersionFromEntries(entries);
}

/**
 * 从 sw.js 源码中解析当前的 CACHE_VERSION 与 PRECACHE_ASSETS
 * @param {string} swSource
 */
export function parseServiceWorkerPrecache(swSource) {
  const versionBlockMatch = swSource.match(
    /\/\/ @precache-version-start\r?\nconst CACHE_VERSION = '([^']+)';\r?\n\/\/ @precache-version-end/
  );
  const assetsBlockMatch = swSource.match(
    /\/\/ @precache-assets-start\r?\nconst PRECACHE_ASSETS = \[([\s\S]*?)\];\r?\n\/\/ @precache-assets-end/
  );

  if (!versionBlockMatch || !assetsBlockMatch) {
    throw new Error('sw.js 缺少 @precache-version 或 @precache-assets 起止标记注释');
  }

  const cacheVersion = versionBlockMatch[1];
  const assetsBody = assetsBlockMatch[1];
  const assets = [];
  const itemRegex = /'([^']+)'/g;
  let m;
  while ((m = itemRegex.exec(assetsBody)) !== null) {
    assets.push(m[1]);
  }

  return { cacheVersion, assets };
}

/**
 * 将新的 CACHE_VERSION 与 PRECACHE_ASSETS 写回 sw.js 文本（保留原换行符风格）
 * @param {string} swSource
 * @param {{ cacheVersion: string, assets: string[] }} next
 * @returns {string}
 */
export function updateServiceWorkerContent(swSource, { cacheVersion, assets }) {
  const eol = swSource.includes('\r\n') ? '\r\n' : '\n';

  const versionRegex =
    /\/\/ @precache-version-start\r?\n[\s\S]*?\/\/ @precache-version-end/;
  const assetsRegex =
    /\/\/ @precache-assets-start\r?\n[\s\S]*?\/\/ @precache-assets-end/;

  if (!versionRegex.test(swSource) || !assetsRegex.test(swSource)) {
    throw new Error('sw.js 缺少 @precache-version 或 @precache-assets 起止标记注释');
  }

  const versionReplacement = [
    '// @precache-version-start',
    `const CACHE_VERSION = '${cacheVersion}';`,
    '// @precache-version-end',
  ].join(eol);

  const assetLines = assets.map((item) => `  '${item}',`);
  const assetsReplacement = [
    '// @precache-assets-start',
    'const PRECACHE_ASSETS = [',
    ...assetLines,
    '];',
    '// @precache-assets-end',
  ].join(eol);

  return swSource
    .replace(versionRegex, versionReplacement)
    .replace(assetsRegex, assetsReplacement);
}

/**
 * 执行生成并写回 sw.js
 */
export function generatePrecache(rootDir = DEFAULT_ROOT_DIR, swPath = DEFAULT_SW_PATH) {
  const assets = collectPrecacheAssets(rootDir);
  const cacheVersion = computeCacheVersion(rootDir, assets);
  const currentSw = fs.readFileSync(swPath, 'utf8');
  const updatedSw = updateServiceWorkerContent(currentSw, { cacheVersion, assets });

  const changed = updatedSw !== currentSw;
  if (changed) {
    fs.writeFileSync(swPath, updatedSw, 'utf8');
  }

  return { cacheVersion, assets, changed };
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const { cacheVersion, assets, changed } = generatePrecache();
  console.log(
    `[gen-precache] ${changed ? '已更新' : '已是最新'} sw.js：共 ${assets.length} 个运行时文件，CACHE_VERSION = ${cacheVersion}`
  );
}
