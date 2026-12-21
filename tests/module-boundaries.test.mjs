/**
 * 模块边界防护（任务 77）：MODULES.md 第 2 条「模块之间严禁互相 import」。
 * 扫描 src/modules/<A>/ 下的所有 import（含 export … from 与动态 import()），解析出的目标落在
 * src/modules/<B>/（B≠A）就失败。两个模块都要用的代码放进 src/core/（纯逻辑）或 src/ui/（界面件）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MODULES = fileURLToPath(new URL('../src/modules/', import.meta.url));

// 静态 import / export … from 只认行首的语句（注释行以 * 或 // 开头，不会误判）；动态 import() 另扫
const STATIC_RE = /^[ \t]*(?:(?:import|export)\b[^'";]*?\bfrom\s*|import\s*)['"]([^'"\n]+)['"]/gm;
const DYNAMIC_RE = /\bimport\s*\(\s*['"`]([^'"`\n]+)['"`]/g;

function specifiersOf(source) {
  const specs = [...source.matchAll(STATIC_RE)].map((m) => m[1]);
  for (const m of source.matchAll(DYNAMIC_RE)) {
    const lineStart = source.lastIndexOf('\n', m.index) + 1;
    if (!/^[ \t]*(?:\*|\/\/|\/\*)/.test(source.slice(lineStart, m.index))) specs.push(m[1]);
  }
  return specs.filter((s) => s.startsWith('.'));
}

/** relFile 是相对 src/modules/ 的路径（<模块>/…）；返回它伸进别的模块目录的 import */
function crossImports(relFile, source) {
  const own = relFile.split('/')[0];
  return specifiersOf(source).filter((spec) => {
    const target = path.relative(MODULES, path.resolve(MODULES, path.dirname(relFile), spec)).split(path.sep);
    // 目标在 src/modules/ 里面、且在某个模块目录下（registry.js 这类直接放在 modules/ 的文件不算）
    return target[0] !== '..' && target.length > 1 && target[0] !== own;
  });
}

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.[cm]?js$/.test(entry.name) ? [full] : [];
  });
}

test('检查器认得出各种跨模块写法，也不误伤本模块、core、ui 与注释', () => {
  const bad = [
    "import { a } from '../body/logic.js';",
    "import {\n  a,\n  b,\n} from '../body/logic.js';",
    "import '../body/index.js';",
    "export { a } from '../body/logic.js';",
    "export * from '../../modules/body/logic.js';",
    "const m = await import('../body/logic.js');",
  ];
  for (const source of bad) assert.equal(crossImports('growth/weekly.js', source).length, 1, source);

  const fine = [
    "import { a } from './logic.js';",
    "import { a } from '../../core/gym.js';",
    "import { a } from '../../ui/motion.js';",
    "import { a } from '../registry.js';",
    "export const LINK = '../body/index.html';",
    " * 不能写 import ... from '../body/logic.js'",
    "// const m = await import('../body/logic.js');",
    " * @param {import('../body/logic.js').A} a",
  ];
  for (const source of fine) assert.deepEqual(crossImports('growth/weekly.js', source), [], source);
  assert.deepEqual(crossImports('today/tests/index.js', "import { cardGroup } from '../index.js';"), []);
});

test('src/modules/ 下各模块之间没有互相 import', () => {
  const files = sourceFiles(MODULES)
    .map((full) => path.relative(MODULES, full).split(path.sep).join('/'))
    .filter((rel) => rel.includes('/'));
  assert.ok(files.length >= 40, `应扫到全部模块文件，实际 ${files.length}`);
  const problems = files.flatMap((rel) =>
    crossImports(rel, fs.readFileSync(path.join(MODULES, rel), 'utf8')).map((spec) => `${rel} → ${spec}`)
  );
  assert.deepEqual(problems, [], '模块之间严禁互相 import：把共用的部分挪进 src/core/ 或 src/ui/');
});
