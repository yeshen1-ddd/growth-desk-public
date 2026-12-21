/**
 * 漏导入防护（任务 53b）：模块文件里调用了同模块 / core 里导出的函数，却没有 import，
 * 单测不走那条分支就发现不了，到真实浏览器才报「xxx is not defined」整页崩溃（身体页 formatDayAxisLabel 就出过）。
 * 这里做静态检查：去掉注释与字符串后，凡是 `名字(` 形式调用了兄弟文件或 core 的导出，就必须出现在该文件的 import 里
 * （或在文件内自己声明了同名函数）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));

function jsFilesIn(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.js'))
    .map((e) => path.join(dir, e.name));
}

/** 去掉注释、字符串内容与模板字面量里的纯文本，只保留 `${...}` 里的表达式 */
function codeOnly(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1')
    .replace(/`(?:\\.|[^`\\])*`/g, (tpl) => {
      const exprs = [...tpl.matchAll(/\$\{([^}]*)\}/g)].map((m) => m[1]);
      return ` ${exprs.join(' ; ')} `;
    })
    .replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/g, "''");
}

function importedNames(source) {
  const names = new Set();
  for (const m of source.matchAll(/import\s+([^'";]+?)\s+from\s+['"][^'"]+['"]/g)) {
    const clause = m[1];
    const braces = clause.match(/\{([^}]*)\}/);
    if (braces) {
      for (const part of braces[1].split(',')) {
        const seg = part.trim().split(/\s+as\s+/);
        const local = (seg[1] || seg[0]).trim();
        if (local) names.add(local);
      }
    }
    const rest = clause.replace(/\{[^}]*\}/, '').replace(/\*\s+as\s+/, '');
    for (const word of rest.split(',')) {
      const w = word.trim();
      if (w) names.add(w);
    }
  }
  return names;
}

test('模块源码里调用的兄弟文件 / core 导出函数都已 import（防止真实浏览器才暴露的漏导入）', async () => {
  const moduleDirs = fs
    .readdirSync(path.join(SRC, 'modules'), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => path.join(SRC, 'modules', e.name));
  const coreFiles = jsFilesIn(path.join(SRC, 'core'));
  const problems = [];

  for (const dir of moduleDirs) {
    const siblings = jsFilesIn(dir);
    for (const file of siblings) {
      const raw = fs.readFileSync(file, 'utf8');
      const code = codeOnly(raw);
      const imported = importedNames(raw);
      const candidates = [...siblings.filter((f) => f !== file), ...coreFiles];
      for (const other of candidates) {
        let exportsOfOther;
        try {
          exportsOfOther = Object.keys(await import(pathToFileURL(other).href));
        } catch {
          continue; // 依赖浏览器环境才能加载的文件不在这里检查
        }
        for (const name of exportsOfOther) {
          if (name === 'default' || imported.has(name)) continue;
          if (new RegExp(`(?:function|const|let|var|class)\\s+${name}\\b`).test(code)) continue;
          // 解构声明：const { name } = X;
          if (new RegExp(`(?:const|let|var)\\s*[{\\[][^=;]*\\b${name}\\b[^=;]*[}\\]]\\s*=`).test(code)) continue;
          if (new RegExp(`(?<![\\w$.])${name}\\s*\\(`).test(code)) {
            problems.push(`${path.relative(SRC, file)} 调用了 ${name}()（来自 ${path.relative(SRC, other)}）但没有 import`);
          }
        }
      }
    }
  }
  assert.deepEqual(problems, []);
});
