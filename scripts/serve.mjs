/**
 * 成长台零依赖本地静态预览服务器
 * 用法：node scripts/serve.mjs [--port 4173]
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

function parsePort() {
  const idx = process.argv.indexOf('--port');
  if (idx !== -1 && process.argv[idx + 1]) {
    const p = Number(process.argv[idx + 1]);
    if (Number.isInteger(p) && p > 0 && p < 65536) return p;
  }
  if (process.env.PORT) {
    const p = Number(process.env.PORT);
    if (Number.isInteger(p) && p > 0 && p < 65536) return p;
  }
  return 4173;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

const port = parsePort();

const server = http.createServer((req, res) => {
  try {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    let reqPath = decodeURIComponent(urlObj.pathname);
    // 模拟同源站点的训练 SPA 路由；有扩展名的资源仍按真实文件提供。
    if (reqPath === '/gym') { res.writeHead(308, { Location: '/gym/' }); res.end(); return; }
    if (/^\/gym(?:\/[^.]*)?$/.test(reqPath)) reqPath = '/gym/index.html';
    if (reqPath.endsWith('/')) {
      reqPath += 'index.html';
    }

    const safeRelPath = reqPath.replace(/^\/+/, '');
    const filePath = path.resolve(ROOT_DIR, safeRelPath);

    // 防止目录穿越
    const rel = path.relative(ROOT_DIR, filePath);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('403 禁止访问仓库目录以外的路径');
      return;
    }

    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`404 未找到文件: ${reqPath}`);
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(filePath).pipe(res);
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(`500 服务器内部错误: ${err.message}`);
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`成长台本地预览已启动：http://127.0.0.1:${port}/`);
  console.log(`根目录：${ROOT_DIR}`);
  console.log('按 Ctrl+C 停止服务。');
});
