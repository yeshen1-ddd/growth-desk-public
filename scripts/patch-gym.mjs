/**
 * 给托管在 gym/ 下的 openGym 构建重放成长台补丁（说明见 ../gym-src/GYM-SOURCE.md）。
 *
 * 用法（仓库根执行）：
 *   node scripts/patch-gym.mjs                 对 gym 重放全部补丁；已打过的跳过
 *   node scripts/patch-gym.mjs --from <目录>   先清空 gym/，从 openGym 部署目录复制一份全新构建，再打补丁
 *   node scripts/patch-gym.mjs --check         只检查不写入：全部已打过才退出 0
 *   node scripts/patch-gym.mjs --dir <目录>    指定 gym 目录（测试用）
 *
 * 规则：每个补丁点必须「原文恰好 1 处、补丁后 0 处」（待打）或「原文 0 处、补丁后恰好 1 处」（已打）；
 * 其余情况（找不到、匹配多处、两种形态并存）一律报错退出，不写入任何文件。
 * 写入后把改过的 JS 复制成临时 .mjs，用 node --check 验语法。
 * 只读 --from 目录，绝不写入它。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_GYM_DIR = path.resolve(__dirname, '..', 'gym');

/** 只有该模块写入部署目录。生成器先完成整份校验，然后原子替换产物。 */
export function writeGymPlan(dir, doc) {
  const file = path.join(dir, 'plan-sync.json');
  const data = JSON.stringify(doc, null, 2) + '\n';
  if (fs.existsSync(file) && fs.readFileSync(file,'utf8') === data) return;
  const tmp = file + '.' + process.pid + '.tmp';
  try { fs.writeFileSync(tmp,data,{flag:'wx'}); fs.renameSync(tmp,file); }
  finally { fs.rmSync(tmp,{force:true}); }
}

// 替换 ready 后的旧计划自动播种，否则删除旧模板后它会在下次启动再加回来。
export const OLD_SEED = 't&&(r?.()||n?.())';
const previousBoot = 't&&import("../../gym-src/plan-sync.mjs").then(m=>m.startGymPlan(id=>Object.hasOwn(L,id))).catch(()=>{})';
// 随已有主包一起加载，避免静态托管漏发 .mjs / MIME 错误，也不增加离线启动依赖。
const runtime = fs.readFileSync(new URL('../gym-src/plan-sync.mjs',import.meta.url),'utf8')
  .replace(/\r\n/g,'\n').replace(/^export /gm,'').trim();
export const PLAN_BOOT = 't&&(()=>{/*gd:plan-sync*/\n' + runtime + '\nstartGymPlan(id=>Object.hasOwn(L,id))})()';
// 之前内联的旧版运行时（源码改过）整段换成当前版本；排除当前形态，免得与「已打」同时命中。
const INLINED_BOOT = '(?!' + escapeRegExp(PLAN_BOOT) + ')' + escapeRegExp('t&&(()=>{/*gd:plan-sync*/\n') +
  '[\\s\\S]*?' + escapeRegExp('\nstartGymPlan(id=>Object.hasOwn(L,id))})()');
const API_SKIP = "  if (url.pathname.startsWith('/api/') || url.pathname.startsWith(API)) return";
export const PLAN_SKIP = "  if (url.pathname === '/gym/plan-sync.json' || url.pathname.startsWith('/api/') || url.pathname.startsWith(API)) return";

// 版本化壳和代码无需逐请求重新验证。媒体、API、计划及其他请求保留上游处理。
export const GYM_FETCH_ANCHOR = '  const fromCache = () => caches.match(e.request, { ignoreSearch: true }).then(hit =>';
export const GYM_FAST = `  // 新 SW 在独立缓存完成预装后才替换当前版本。
  const scope = new URL(self.registration.scope)
  const shell = e.request.mode === 'navigate' && url.pathname.startsWith(scope.pathname) && !url.pathname.slice(scope.pathname.length).includes('.')
  const code = url.href.startsWith(new URL('assets/', scope).href) && /\\.(?:js|css)$/.test(url.pathname) && !url.search
  if (shell || code) {
    e.respondWith((async () => {
      const c = await caches.open(CACHE)
      const key = shell ? new URL('index.html', scope).href : e.request
      const hit = await c.match(key)
      if (hit) return hit
      const res = await fetch(e.request)
      if (!shell && res.ok && !res.redirected) {
        const copy = res.clone()
        e.waitUntil(c.put(key, copy).catch(() => {}))
      }
      return res
    })())
    return
  }
  const fromCache = () => caches.match(e.request, {ignoreSearch: true}).then(hit =>`;
// 成长台空闲时会提前注册这个 SW，让它把壳和代码装好（见 src/core/gym-warm.js）。用户在安装完成前就点了
// 「训练」时，页面自己要下载同一批文件，两边抢同一条链路，弱网下比不预热还慢将近一倍。
// 成长台此时给安装中的 worker 发一条消息，安装里的全部下载随之取消（这次安装失败，页面起来后
// openGym 会自己注册并照常安装）。只改 precache() 内的 fetch，不动其余逻辑。
export const GYM_ABORT_ANCHOR = 'async function precache() {\n  const c = await caches.open(CACHE)';
export const GYM_ABORT = `// 预热中止：成长台在用户点「训练」时发来这条消息，取消安装中的全部下载。
const gdAbort = new AbortController()
self.addEventListener('message', e => { if (e.data === 'gd:abort-install') gdAbort.abort() })
async function precache() {
  const fetch = (input, init) => self.fetch(input, { ...init, signal: gdAbort.signal })
  const c = await caches.open(CACHE)`;
export const GYM_THEME_ANCHOR = '    document.documentElement.lang = l;';
// 首帧前按 openGym 自己的规则解析主题，让第一次绘制的底色就是它最终的底色（不先亮后暗、不先暗后亮）：
// 上游默认主题是 dark（默认状态 theme:'dark'，设置页 value: theme||'dark'）；light / dark 照用，
// 其余（system）跟随系统。与主包的 ZL(theme) 同一规则；构建里的默认值由测试守住。
export const GYM_THEME = `    // 首帧前按上游规则解析主题：未设置 = dark，system 跟随系统。
    var gdTheme = s.theme || 'dark';
    document.documentElement.dataset.theme = (gdTheme === 'light' || gdTheme === 'dark') ? gdTheme :
      (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    document.documentElement.lang = l; /*gd-theme-init*/`;
// 底色与上游样式同一语义（无 data-theme 或 dark = #000，light = #f2f2f7），只是不必等外链样式表。
export const GYM_HEAD = '<style>html{background:#000}html[data-theme="light"]{background:#f2f2f7}@media(prefers-reduced-motion:no-preference){@view-transition{navigation:auto}::view-transition-group(root){animation-duration:120ms}}</style><title>openGym</title>';

// 精确逐行锚定（兼容源包的 LF/CRLF），不能只凭标识注释判断补丁成功。
const exactLines = text => new RegExp('^' + text.split('\n').map(escapeRegExp).join('\\r?\\n') + '(?=\\r?$)', 'm');
/** 部署目录根下不复制的部署专用项（Vercel 关联、旧 Strong、部署配置与说明） */
export const COPY_EXCLUDES = Object.freeze(['.vercel', 'strong', 'vercel.json', 'README.md', '.gitignore']);

/** 首页 Strong 卡片（跳 #/personal-training）。原样整段替换为 null，React 跳过该子节点，其余兄弟节点位置不变。 */
export const STRONG_CARD =
  '(0,Y.jsx)(`a`,{className:`card tappable`,href:`#/personal-training`,style:{display:`block`,color:`inherit`,textDecoration:`none`},children:(0,Y.jsxs)(`div`,{className:`row between`,children:[(0,Y.jsxs)(`div`,{children:[(0,Y.jsx)(`div`,{className:`lbl2`,children:`Strong`}),(0,Y.jsx)(`div`,{className:`ttl`,children:`个人训练记录`}),(0,Y.jsx)(`div`,{className:`muted small`,children:`离线记录、动作库与训练历史`})]}),(0,Y.jsx)(X,{name:`chevronRight`,className:`chev`})]})})';
export const STRONG_CARD_REMOVED = 'null/*gd:strong-card-removed*/';

/**
 * 返回成长台的链接：只用内联 HTML/CSS，不改 openGym 的 JS。
 * 不用 position:fixed：openGym 各页的顶栏两角、底栏与中间「开始」、训练中的组行（无底栏时贴底）都会占到，
 * 浮层总会压住某处控件。改为放在 #root 前面、随页面滚动的普通元素：
 * - 上外边距 = 顶部安全区，避开刘海/状态栏；下外边距抵消同样的安全区，因为 openGym 的 #app 自己还会再留一次；
 * - 高 44px（触控下限），openGym 整页内容因此下移约 44px，链接与任何控件都不重叠；
 * - position:relative + z-index:1：#app 被上面的负外边距拉上来与链接重叠的只是它空白的顶部内边距，
 *   但 #app 在 DOM 里更靠后（切页动画时还会成为层叠上下文），不抬高的话点链接空白处会点到 #app；
 *   z-index 1 仍低于 openGym 的底栏、弹层、提示（45–200），弹层照常盖住它；
 * - 第 2 版（任务 53a）：样子跟 openGym 自己的圆形图标按钮（.iconbtn）同一套——36px 高的胶囊，
 *   底色 --surface、箭头和文字都用 --label（同齿轮按钮）；不再是一整行亮绿字，不和页面大标题抢注意力。
 *   胶囊左缘与 openGym 内容左缘（16px）对齐，整行 44px 都可点；深浅色都跟随 openGym 的变量。
 *   390×844 截图与重叠检查见 verify/gym/，设计前后对照见 verify/final-design/。
 */
export const BACK_LINK_HTML =
  '<a id="gd-back" data-v="2" href="/#/today" aria-label="返回成长台今日" style="position:relative;z-index:1;display:flex;align-items:center;' +
  'width:max-content;min-height:44px;margin:env(safe-area-inset-top, 0px) 0 calc(-1 * env(safe-area-inset-top, 0px));' +
  'padding:0 16px 0 calc(16px + env(safe-area-inset-left, 0px));color:var(--label, #fff);' +
  "font:600 15px/1 -apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif;text-decoration:none;" +
  '-webkit-tap-highlight-color:transparent">' +
  '<span style="display:inline-flex;align-items:center;gap:2px;height:36px;padding:0 14px 0 8px;border-radius:18px;background:var(--surface, #1c1c1e)">' +
  '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 6l-6 6 6 6"/></svg>' +
  '成长台</span></a>';

/** 第 1 版链接（一整行绿字「← 成长台」）的原文：重放补丁时原地换成第 2 版 */
const BACK_LINK_V1_SOURCE = String.raw`<a id="gd-back" href="\/#\/today"[^\r\n]*>← 成长台<\/a>\r?\n`;

/**
 * 补丁定义。file：相对 gym 目录的路径；'assets/*.js' 表示在全部主包分块里找（合计必须恰好 1 处）。
 * find / applied：正则（不带 g 标志），replace：替换文本或函数。
 */
export const PATCHES = Object.freeze([
  {id:'gym-fast-shell', title:'版本化代码与壳命中缓存直接响应',file:'sw.js',
    find:exactLines(GYM_FETCH_ANCHOR),applied:exactLines(GYM_FAST),replace:()=>GYM_FAST},
  {id:'gym-warm-abort', title:'成长台预热的首次安装可在点「训练」时中止',file:'sw.js',
    find:exactLines(GYM_ABORT_ANCHOR),applied:exactLines(GYM_ABORT),replace:()=>GYM_ABORT},
  {id:'gym-first-theme', title:'首帧跟随 openGym 的主题',file:'index.html',
    find:exactLines(GYM_THEME_ANCHOR),applied:exactLines(GYM_THEME),replace:()=>GYM_THEME},
  {id:'gym-transition', title:'首帧底色与可减弱的跨页过渡',file:'index.html',
    find:exactLines('<title>openGym</title>'),applied:exactLines(GYM_HEAD),replace:()=>GYM_HEAD},
  {id:'plan-sync', title:'启动完成后异步检查新版计划，不再恢复旧四周模板；旧版内联运行时原地升级', file:'assets/*.js',
    find:new RegExp([OLD_SEED,previousBoot].map(escapeRegExp).concat(INLINED_BOOT).join('|')),
    applied:new RegExp(escapeRegExp(PLAN_BOOT)), replace:()=>PLAN_BOOT},
  {id:'plan-sync-network', title:'计划文件只走网络，不写也不读 SW 缓存', file:'sw.js',
    find:new RegExp(escapeRegExp(API_SKIP)), applied:new RegExp(escapeRegExp(PLAN_SKIP)), replace:()=>PLAN_SKIP},
  {
    id: 'strong-card',
    title: '去掉 openGym 首页的 Strong「个人训练记录」卡片',
    file: 'assets/*.js',
    find: new RegExp(escapeRegExp(STRONG_CARD)),
    applied: new RegExp(escapeRegExp(STRONG_CARD_REMOVED)),
    replace: () => STRONG_CARD_REMOVED,
  },
  {
    id: 'sw-cache-name',
    title: 'gym/sw.js 的 CACHE 名更新为 -gd4，替换旧壳缓存',
    file: 'sw.js',
    find: /^const CACHE = '(opengym-rt-[0-9A-Za-z]+)(?:-gd[1-3])?'(?=\r?$)/m,
    applied: /^const CACHE = 'opengym-rt-[0-9A-Za-z]+-gd4'(?=\r?$)/m,
    replace: (_m, name) => `const CACHE = '${name}-gd4'`,
  },
  {
    id: 'sw-keep-growth-desk-cache',
    title: 'gym/sw.js 激活清理旧缓存时不删同源成长台的 growth-desk-* 缓存',
    file: 'sw.js',
    find: /const old = \(await caches\.keys\(\)\)\.filter\(k => k !== CACHE && k !== MEDIA && k !== DEVICE_CACHE\)/,
    applied: /const old = \(await caches\.keys\(\)\)\.filter\(k => k !== CACHE && k !== MEDIA && k !== DEVICE_CACHE && !k\.startsWith\('growth-desk-'\)\)/,
    replace: () =>
      "const old = (await caches.keys()).filter(k => k !== CACHE && k !== MEDIA && k !== DEVICE_CACHE && !k.startsWith('growth-desk-'))",
  },
  {
    id: 'sw-precache-zh',
    title: '把简中界面、动作说明、动作名称及其依赖纳入安装必需缓存',
    file: 'sw.js',
    prepare: prepareZhPrecache,
  },
  {
    id: 'back-link',
    title: 'gym/index.html 加「← 成长台」返回链接（链到 /#/today；第 1 版绿字链接升级为第 2 版胶囊）',
    file: 'index.html',
    // 原文：全新构建（<body> 后紧跟 #root），或者打过第 1 版链接的构建
    find: new RegExp(String.raw`<body>(\r?\n)(?:${BACK_LINK_V1_SOURCE})?<div id="root"><\/div>`),
    applied: /<a id="gd-back" data-v="2" href="\/#\/today"/,
    replace: (_m, eol) => `<body>${eol}${BACK_LINK_HTML}${eol}<div id="root"></div>`,
  },
]);

/** 读取当前构建的三个加载器，而不是按文件名猜：缺项、重影或清单过期时一律停止。 */
function prepareZhPrecache(gymDir, read) {
  const assets = listTargetFiles(gymDir, 'assets/*.js');
  const kinds = ['locales', 'instr', 'exercise-names'];
  const entries = new Map(kinds.map(kind => [kind, []]));
  const loader = /["']\.\.\/(locales|instr|exercise-names)\/zh\.js["']:\(\)=>[\w$]+\(\(\)=>import\((["'`])(\.\/[\w.-]+\.js)\2\)/g;
  for (const file of assets) {
    for (const [,kind,,target] of read(file).matchAll(loader)) entries.get(kind).push(target);
  }
  const required = new Set();
  function visit(rel) {
    if (required.has(rel)) return;
    const target = path.resolve(gymDir, rel);
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) throw new Error(`中文启动资源缺失：${rel}`);
    required.add(rel);
    // 当前分块为扁平 ESM 构建；跟随其引用的本地 JS/CSS 字面量，包括转导出和动态 import。
    for (const [, , dep] of read(rel).matchAll(/(["'`])((?:\.\.?\/)[\w./-]+\.(?:js|css))\1/g)) {
      const next = path.posix.join(path.posix.dirname(rel), dep);
      if (!next.startsWith('assets/')) throw new Error(`中文分块依赖越出 assets/：${rel} → ${dep}`);
      visit(next);
    }
  }
  for (const [kind, targets] of entries) {
    if (targets.length !== 1) throw new Error(`中文分块入口 ${kind}/zh.js 应唯一，实际 ${targets.length} 处`);
    visit(path.posix.join('assets', targets[0]));
  }
  const original = '  const code = refs.filter(u => /\\.(?:js|css)(?:\\?|$)/.test(u))';
  const urls = [...required].sort().map(rel => './'+rel);
  const updated = original + '.concat(' + JSON.stringify(urls) + ')';
  const line = s => new RegExp('^'+escapeRegExp(s)+'(?=\\r?$)','m');
  return { find: line(original), applied: line(updated), replace: () => updated };
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function countMatches(text, re) {
  const flags = re.flags.includes('g') ? re.flags : `${re.flags}g`;
  return (text.match(new RegExp(re.source, flags)) || []).length;
}

function listTargetFiles(gymDir, pattern) {
  if (pattern === 'assets/*.js') {
    const dir = path.join(gymDir, 'assets');
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((name) => name.endsWith('.js'))
      .sort()
      .map((name) => `assets/${name}`);
  }
  return fs.existsSync(path.join(gymDir, pattern)) ? [pattern] : [];
}

/**
 * 计算全部补丁（只在内存里改）。任一补丁点不满足规则即抛错，不返回半成品。
 * @param {string} gymDir
 * @returns {{ files: Map<string, string>, report: Array<{ id: string, title: string, file: string, status: 'applied' | 'already' }> }}
 */
export function planGymPatches(gymDir = DEFAULT_GYM_DIR) {
  if (!fs.existsSync(path.join(gymDir, 'index.html'))) {
    throw new Error(`gym 目录里没有 index.html：${gymDir}`);
  }
  const files = new Map();
  const read = (rel) => {
    if (!files.has(rel)) files.set(rel, fs.readFileSync(path.join(gymDir, rel), 'utf8'));
    return files.get(rel);
  };
  const changed = new Set();
  const report = [];

  const publicBuild = read('index.html').includes('<meta name="growth-desk-build" content="public">');
  for (const definition of PATCHES) {
    // 公开版从上游源码直接接入计划，不匹配任何私人版的压缩变量名或卡片。
    if (publicBuild && ['strong-card', 'plan-sync'].includes(definition.id)) {
      const chunks = listTargetFiles(gymDir, 'assets/*.js');
      const hit = chunks.filter(file => read(file).includes('gd:gym-plan:version'));
      if (hit.length !== 1 || !read(hit[0]).includes('/gym/plan-sync.json') || !read(hit[0]).includes('sampleOnly') ||
          chunks.some(file => /#\/personal-training|obsidian-plan-heading|planSourceFiles/.test(read(file)))) {
        throw new Error('公开版训练模块未通过计划同步或内容隔离检查');
      }
      report.push({id:definition.id,title:'已在公开版源码中处理',file:hit[0],status:'already'});
      continue;
    }
    const patch = definition.prepare ? { ...definition, ...definition.prepare(gymDir, read) } : definition;
    const targets = listTargetFiles(gymDir, patch.file);
    let findTotal = 0;
    let appliedTotal = 0;
    let hit = null;
    for (const rel of targets) {
      const text = read(rel);
      const f = countMatches(text, patch.find);
      const a = countMatches(text, patch.applied);
      findTotal += f;
      appliedTotal += a;
      if (f > 0 || a > 0) hit = rel;
    }
    const where = patch.file === 'assets/*.js' ? `assets/*.js（共 ${targets.length} 个文件）` : patch.file;
    if (findTotal === 1 && appliedTotal === 0) {
      files.set(hit, read(hit).replace(patch.find, patch.replace));
      changed.add(hit);
      report.push({ id: patch.id, title: patch.title, file: hit, status: 'applied' });
    } else if (findTotal === 0 && appliedTotal === 1) {
      report.push({ id: patch.id, title: patch.title, file: hit, status: 'already' });
    } else if (findTotal === 0 && appliedTotal === 0) {
      throw new Error(`补丁点找不到：${patch.id}（${patch.title}）不在 ${where} 里。openGym 构建可能已更新，请重新核对补丁点。`);
    } else {
      throw new Error(
        `补丁点不唯一：${patch.id}（${patch.title}）在 ${where} 里原文 ${findTotal} 处、补丁后形态 ${appliedTotal} 处，拒绝猜测。`
      );
    }
  }

  for (const rel of [...files.keys()]) if (!changed.has(rel)) files.delete(rel);
  return { files, report };
}

/** 把 JS 复制成临时 .mjs 后用 node --check 验语法；返回失败信息数组（空数组表示全部通过） */
export function checkJsSyntax(absPaths) {
  const failures = [];
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gd-gym-check-'));
  try {
    absPaths.forEach((abs, i) => {
      const tmp = path.join(tmpDir, `${i}-${path.basename(abs).replace(/\.js$/, '')}.mjs`);
      fs.copyFileSync(abs, tmp);
      const res = spawnSync(process.execPath, ['--check', tmp], { encoding: 'utf8' });
      if (res.status !== 0) failures.push(`${abs}：${(res.stderr || res.error?.message || '').trim()}`);
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  return failures;
}

/**
 * 应用全部补丁。write=false 时只做检查。
 * @returns {{ report: ReturnType<typeof planGymPatches>['report'], written: string[] }}
 */
export function applyGymPatches(gymDir = DEFAULT_GYM_DIR, { write = true } = {}) {
  const { files, report } = planGymPatches(gymDir);
  const written = [];
  if (write) {
    for (const [rel, text] of files) {
      fs.writeFileSync(path.join(gymDir, rel), text, 'utf8');
      written.push(rel);
    }
    const jsFiles = report
      .filter((r) => r.file.endsWith('.js'))
      .map((r) => path.join(gymDir, r.file))
      .filter((abs, i, all) => all.indexOf(abs) === i);
    const failures = checkJsSyntax(jsFiles);
    if (failures.length) throw new Error(`补丁后语法检查失败：\n${failures.join('\n')}`);
  }
  return { report, written };
}

/** 清空 gymDir，从 openGym 部署目录复制全新构建（跳过 COPY_EXCLUDES）。只读 fromDir。 */
export function copyFreshGym(fromDir, gymDir = DEFAULT_GYM_DIR) {
  const src = path.resolve(fromDir);
  const dst = path.resolve(gymDir);
  for (const required of ['index.html', 'sw.js', 'manifest.json', 'assets']) {
    if (!fs.existsSync(path.join(src, required))) throw new Error(`不像 openGym 部署目录（缺 ${required}）：${src}`);
  }
  const within = (parent, child) => {
    const rel = path.relative(parent, child);
    return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
  };
  const canonical = (p) => {
    if (fs.existsSync(p)) return fs.realpathSync(p);
    const parent = path.dirname(p);
    if (parent === p) throw new Error(`找不到目标磁盘：${p}`);
    return path.join(canonical(parent), path.basename(p));
  };
  const a = canonical(src), b = canonical(dst);
  if (within(a, b) || within(b, a)) throw new Error('gym 与来源目录不得重合或互相包含');
  // 更新版不能重放旧补丁时，保留原先可用的构建。
  planGymPatches(src);
  // 只清空目录内容、保留目录本身：Windows 上目录被其他进程占用（如终端停在里面）时删不掉目录。
  fs.mkdirSync(dst, { recursive: true });
  for (const name of fs.readdirSync(dst)) fs.rmSync(path.join(dst, name), { recursive: true, force: true });
  const copied = [];
  for (const name of fs.readdirSync(src).sort()) {
    if (COPY_EXCLUDES.includes(name)) continue;
    fs.cpSync(path.join(src, name), path.join(dst, name), { recursive: true });
    copied.push(name);
  }
  return copied;
}

function parseArgs(argv) {
  const args = { dir: DEFAULT_GYM_DIR, from: null, check: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--check') args.check = true;
    else if (a === '--dir' || a === '--from') {
      const value = argv[++i];
      if (!value?.trim() || value.startsWith('--')) throw new Error(`${a} 缺少目录`);
      args[a.slice(2)] = path.resolve(value);
    }
    else throw new Error(`不认识的参数：${a}`);
  }
  return args;
}

async function main() {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args.from) {
      if (args.check) throw new Error('--from 与 --check 不能同时使用');
      if (path.relative(DEFAULT_GYM_DIR, args.dir) && fs.existsSync(args.dir) && fs.readdirSync(args.dir).length)
        throw new Error('自定义复制目标必须是空目录');
      const copied = copyFreshGym(args.from, args.dir);
      console.log(`已从 ${args.from} 复制：${copied.join('、')}`);
    }
    const { report } = applyGymPatches(args.dir, { write: !args.check });
    if (args.from && args.dir === DEFAULT_GYM_DIR) await (await import('./build-gym-plan.mjs')).build(args.dir);
    for (const r of report) {
      const state = r.status === 'applied' ? (args.check ? '待打' : '已打上') : '已打过，跳过';
      console.log(`${state}：${r.id} → ${r.file}（${r.title}）`);
    }
    if (args.check && report.some((r) => r.status !== 'already')) {
      console.error('检查未通过：还有补丁没打。');
      process.exit(1);
    }
    console.log(args.check ? '检查通过：全部补丁都在。' : '完成。');
  } catch (err) {
    console.error(`patch-gym 失败：${err.message}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
