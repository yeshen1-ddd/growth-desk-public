// Node 24 把显式目录参数作为入口；在这里加载所有测试文件。
import {readdirSync} from 'node:fs';
for (const name of readdirSync(new URL('.', import.meta.url)).sort()) {
  if (name.endsWith('.test.mjs')) await import(new URL(name, import.meta.url));
}
