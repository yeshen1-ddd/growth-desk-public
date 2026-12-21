import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  COPY_EXCLUDES,
  DEFAULT_GYM_DIR,
  PATCHES, GYM_FAST, GYM_FETCH_ANCHOR, GYM_ABORT, GYM_ABORT_ANCHOR, GYM_THEME, GYM_THEME_ANCHOR, GYM_HEAD, BACK_LINK_HTML,
  OLD_SEED, PLAN_BOOT, PLAN_SKIP,
  STRONG_CARD,
  STRONG_CARD_REMOVED,
  applyGymPatches,
  checkJsSyntax,
  copyFreshGym,
  planGymPatches,
} from '../scripts/patch-gym.mjs';

const SCRIPT = fileURLToPath(new URL('../scripts/patch-gym.mjs', import.meta.url));
const CODE_LINE = '  const code = refs.filter(u => /\\.(?:js|css)(?:\\?|$)/.test(u))';

/** 按真实构建的形态做一份最小「全新复制」：index.html 与 sw.js 混有 CRLF，主包是 ES 模块 */
function makeFreshGym({ card = 1 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gd-patch-'));
  fs.mkdirSync(path.join(dir, 'assets'));
  fs.writeFileSync(
    path.join(dir, 'index.html'),
    '<!DOCTYPE html>\r\n<html lang="en">\r\n<head>\r\n<script>\r\n    document.documentElement.lang = l;\r\n</script>\r\n<title>openGym</title>\n</head>\r\n<body>\r\n<div id="root"></div>\r\r\n</body>\r\n</html>\r\n'
  );
  fs.writeFileSync(
    path.join(dir, 'sw.js'),
    [
      '/* openGym service worker */',
      "function skip(url, API){  if (url.pathname.startsWith('/api/') || url.pathname.startsWith(API)) return}",
      "const CACHE = 'opengym-rt-fb1988aec4'",
      "const MEDIA = 'opengym-media-v1'",
      "const DEVICE_CACHE = 'opengym-device'",
      'async function precache() {',
      '  const c = await caches.open(CACHE)',
      '  const refs = []',
      CODE_LINE,
      '}',
      'function onFetch(e,url){',
      GYM_FETCH_ANCHOR,
      '    hit)',
      '}',
      "self.addEventListener('activate', e => {",
      '  e.waitUntil((async () => {',
      '      const old = (await caches.keys()).filter(k => k !== CACHE && k !== MEDIA && k !== DEVICE_CACHE)',
      '      await Promise.all(old.map(k => caches.delete(k)))',
      '  })())',
      '})',
      '',
    ].join('\r\n')
  );
  const cards = Array.from({ length: card }, () => STRONG_CARD).join(',');
  fs.writeFileSync(
    path.join(dir, 'assets', 'index-abc.js'),
    `function boot(t,r,n){${OLD_SEED}};const Y={jsx(){},jsxs(){}},X=0,t={checkIn:!0};export const kids=[${cards}${card ? ',' : ''}t.checkIn!==!1&&1];\n`
  );
  const asset = (file, text) => fs.writeFileSync(path.join(dir, 'assets', file), text);
  asset('units-any.js', 'const loaders={"../locales/zh.js":()=>n(()=>import(`./zh-xyz.js`),[],import.meta.url),"../instr/zh.js":()=>n(()=>import("./zh-instr.js"),[],import.meta.url),"../exercise-names/zh.js":()=>n(()=>import("./zh-names.js"),[],import.meta.url)};');
  asset('zh-xyz.js', 'export {text} from "./helper.js";');
  asset('zh-instr.js', 'export default {};');
  asset('zh-names.js', 'export default {};');
  asset('helper.js', "import './data.js';export const text={};");
  asset('data.js', 'export default {};');
  return dir;
}

const snapshot = (dir) => {
  const out = {};
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(r);
      else out[r] = fs.readFileSync(path.join(dir, r), 'utf8');
    }
  };
  walk('');
  return out;
};

test('全新复制：全部补丁一次打上，换行与其余内容不变，补丁后 JS 语法检查通过', () => {
  const dir = makeFreshGym();
  const before = snapshot(dir);
  const { report, written } = applyGymPatches(dir);
  assert.deepEqual(report.map((r) => [r.id, r.status]), PATCHES.map((p) => [p.id, 'applied']));
  assert.deepEqual(written.sort(), ['assets/index-abc.js', 'index.html', 'sw.js']);
  const after = snapshot(dir);
  assert.equal(after['assets/zh-xyz.js'], before['assets/zh-xyz.js']);
  assert.ok(!after['assets/index-abc.js'].includes(STRONG_CARD));
  assert.ok(after['assets/index-abc.js'].includes(`[${STRONG_CARD_REMOVED},t.checkIn!==!1&&1]`));
  assert.match(after['sw.js'], /^const CACHE = 'opengym-rt-fb1988aec4-gd4'\r$/m);
  assert.match(after['sw.js'], /k !== DEVICE_CACHE && !k\.startsWith\('growth-desk-'\)\)\r$/m);
  assert.match(after['index.html'], /<body>\r\n<a id="gd-back" data-v="2" href="\/#\/today"[^>]*><span [^>]*><svg [^>]*aria-hidden="true">.*?<\/svg>成长台<\/span><\/a>\r\n<div id="root"><\/div>\r\r\n/);
  // 只多了补丁内容：去掉补丁后与原文一致
  assert.equal(after['sw.js'].replace(GYM_FAST,GYM_FETCH_ANCHOR).replace(GYM_ABORT,GYM_ABORT_ANCHOR.replace('\n','\r\n')).replace("url.pathname === '/gym/plan-sync.json' || ", '').replace('-gd4', '').replace(" && !k.startsWith('growth-desk-')", '').replace(/^  const code = [^\r\n]+/m,CODE_LINE), before['sw.js']);
  assert.equal(after['assets/index-abc.js'].replace(PLAN_BOOT,OLD_SEED).replace(STRONG_CARD_REMOVED, STRONG_CARD), before['assets/index-abc.js']);
  assert.equal(after['index.html'].replace(BACK_LINK_HTML + '\r\n', '').replace(GYM_HEAD, '<title>openGym</title>').replace(GYM_THEME, GYM_THEME_ANCHOR), before['index.html']);
  assert.deepEqual(checkJsSyntax([path.join(dir, 'assets', 'index-abc.js'), path.join(dir, 'sw.js')]), []);
});

test('从 gd1 升级：三种简中分块及其传递依赖都属于安装必需代码', () => {
  const dir=makeFreshGym(), sw=path.join(dir,'sw.js');
  fs.writeFileSync(sw,fs.readFileSync(sw,'utf8').replace("fb1988aec4'","fb1988aec4-gd1'"));
  applyGymPatches(dir);
  const line=fs.readFileSync(sw,'utf8').split(/\r?\n/).find(s=>s.startsWith('  const code = '));
  const evaluate=new Function('refs',line+';return code');
  assert.deepEqual(evaluate(['./main.js','./icon.png']).sort(),['./main.js',...['data','helper','zh-instr','zh-names','zh-xyz'].map(n=>'./assets/'+n+'.js')].sort());
  assert.match(fs.readFileSync(sw,'utf8'),/fb1988aec4-gd4/);
});

test('从上一版计划同步升级：主包里旧的内联运行时整段换成当前版本，CACHE 从 -gd3 递增到 -gd4，之后幂等', () => {
  const dir = makeFreshGym(), main = path.join(dir, 'assets', 'index-abc.js'), sw = path.join(dir, 'sw.js');
  const oldBoot = 't&&(()=>{/*gd:plan-sync*/\nfunction startGymPlan(known){/* 旧版运行时 */}\nstartGymPlan(id=>Object.hasOwn(L,id))})()';
  fs.writeFileSync(main, fs.readFileSync(main, 'utf8').replace(OLD_SEED, oldBoot));
  fs.writeFileSync(sw, fs.readFileSync(sw, 'utf8').replace("fb1988aec4'", "fb1988aec4-gd3'"));
  const { report } = applyGymPatches(dir);
  assert.equal(report.find((r) => r.id === 'plan-sync').status, 'applied');
  assert.equal(report.find((r) => r.id === 'sw-cache-name').status, 'applied');
  const text = fs.readFileSync(main, 'utf8');
  assert.equal(text.split(PLAN_BOOT).length - 1, 1);
  assert.equal(text.split('/*gd:plan-sync*/').length - 1, 1);
  assert.doesNotMatch(text, /旧版运行时/);
  assert.equal(text.replace(PLAN_BOOT, OLD_SEED).replace(STRONG_CARD_REMOVED, STRONG_CARD), snapshot(makeFreshGym())['assets/index-abc.js']);
  assert.match(fs.readFileSync(sw, 'utf8'), /^const CACHE = 'opengym-rt-fb1988aec4-gd4'\r$/m);
  assert.deepEqual(checkJsSyntax([main]), []);
  const once = snapshot(dir);
  assert.ok(applyGymPatches(dir).report.every((r) => r.status === 'already'));
  assert.deepEqual(snapshot(dir), once);
});

test('中文补丁遇缺失或重复锚点、缺少入口或依赖都拒绝写入；--check 也能发现清单漂移', () => {
  for (const [file, transform] of [
    ['assets/index-abc.js',s=>s.replace(OLD_SEED,'false')],
    ['assets/index-abc.js',s=>s.replace(OLD_SEED,OLD_SEED+';'+OLD_SEED)],
    ['sw.js',s=>s.replace('url.pathname.startsWith(API)','false')],
    ['sw.js',s=>s+'\n'+PLAN_SKIP],
    ...[['sw.js',GYM_FETCH_ANCHOR],['index.html',GYM_THEME_ANCHOR],['index.html','<title>openGym</title>']].flatMap(([file,line]) => [[file,s=>s.replace(line,'')],[file,s=>s.replace(line,line+'\n'+line)]]),
    ['sw.js',s=>s.replace(CODE_LINE,'')],
    ['sw.js',s=>s.replace(CODE_LINE,CODE_LINE+'\n'+CODE_LINE)],
    ['assets/units-any.js',s=>s.replace('../instr/zh.js','../instr/en.js')],
    ['assets/units-any.js',s=>s+s],
    ['assets/helper.js',s=>s.replace('./data.js','./missing.js')],
  ]) {
    const dir=makeFreshGym(), f=path.join(dir,file);
    fs.writeFileSync(f,transform(fs.readFileSync(f,'utf8')));
    const before=snapshot(dir);
    assert.throws(()=>applyGymPatches(dir),/补丁点|中文/);
    assert.deepEqual(snapshot(dir),before);
  }
  const dir=makeFreshGym();
  applyGymPatches(dir);
  const sw=path.join(dir,'sw.js');
  fs.writeFileSync(sw,fs.readFileSync(sw,'utf8').replace('./assets/zh-xyz.js','./assets/stale.js'));
  assert.throws(()=>applyGymPatches(dir,{write:false}),/补丁点/);
});

test('返回链接从第 1 版（整行绿字）升级到第 2 版（胶囊）：原地替换一次，之后幂等', () => {
  const dir = makeFreshGym();
  const html = path.join(dir, 'index.html');
  const v1 = '<a id="gd-back" href="/#/today" aria-label="返回成长台今日" style="color:var(--acc, #30d158)">← 成长台</a>';
  fs.writeFileSync(html, fs.readFileSync(html, 'utf8').replace('<body>\r\n', `<body>\r\n${v1}\r\n`));
  const { report } = applyGymPatches(dir);
  assert.equal(report.find((r) => r.id === 'back-link').status, 'applied');
  const out = fs.readFileSync(html, 'utf8');
  assert.equal((out.match(/id="gd-back"/g) || []).length, 1);
  assert.doesNotMatch(out, /← 成长台/);
  assert.match(out, /<body>\r\n<a id="gd-back" data-v="2" href="\/#\/today"[^\r\n]*<\/a>\r\n<div id="root"><\/div>/);
  assert.ok(applyGymPatches(dir).report.every((r) => r.status === 'already'));
  assert.equal(fs.readFileSync(html, 'utf8'), out);
});

test('幂等：已打过的再跑一遍全部跳过，文件一字不改', () => {
  const dir = makeFreshGym();
  applyGymPatches(dir);
  const once = snapshot(dir);
  const { report, written } = applyGymPatches(dir);
  assert.ok(report.every((r) => r.status === 'already'));
  assert.deepEqual(written, []);
  assert.deepEqual(snapshot(dir), once);
});

test('补丁点找不到或匹配多处：报错退出，且一个文件都不写', () => {
  const missing = makeFreshGym({ card: 0 });
  const before = snapshot(missing);
  assert.throws(() => applyGymPatches(missing), /补丁点找不到：strong-card/);
  assert.deepEqual(snapshot(missing), before);

  const twice = makeFreshGym({ card: 2 });
  assert.throws(() => planGymPatches(twice), /补丁点不唯一：strong-card.*原文 2 处/);

  const noSweep = makeFreshGym();
  const sw = path.join(noSweep, 'sw.js');
  fs.writeFileSync(sw, fs.readFileSync(sw, 'utf8').replace('k !== DEVICE_CACHE)', 'k !== DEVICE)'));
  const swBefore = snapshot(noSweep);
  assert.throws(() => applyGymPatches(noSweep), /补丁点找不到：sw-keep-growth-desk-cache/);
  assert.deepEqual(snapshot(noSweep), swBefore);

  assert.throws(() => planGymPatches(path.join(os.tmpdir(), 'gd-no-such-gym')), /没有 index\.html/);
});

test('命令行：首次 0、再跑 0（已打过）；--check 只检查；找不到补丁点退出 1', () => {
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  const dir = makeFreshGym();
  const check0 = run('--dir', dir, '--check');
  assert.equal(check0.status, 1);
  assert.match(check0.stdout, /待打：strong-card/);
  assert.equal(snapshot(dir)['assets/index-abc.js'].includes(STRONG_CARD), true, '--check 不写入');
  const first = run('--dir', dir);
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /已打上：back-link/);
  const second = run('--dir', dir);
  assert.equal(second.status, 0);
  assert.equal((second.stdout.match(/已打过，跳过/g) || []).length, PATCHES.length);
  assert.equal(run('--dir', dir, '--check').status, 0);
  const broken = run('--dir', makeFreshGym({ card: 0 }));
  assert.equal(broken.status, 1);
  assert.match(broken.stderr, /patch-gym 失败：补丁点找不到/);
  assert.equal(run('--oops').status, 1);
  assert.match(run('--dir').stderr, /缺少目录/);
});

test('从部署目录复制全新构建：跳过 .vercel、strong、vercel.json、README.md、.gitignore，只读来源', () => {
  const src = makeFreshGym();
  for (const name of ['.vercel', 'strong']) {
    fs.mkdirSync(path.join(src, name));
    fs.writeFileSync(path.join(src, name, 'x.json'), '{}');
  }
  for (const name of ['vercel.json', 'README.md', '.gitignore', 'manifest.json']) fs.writeFileSync(path.join(src, name), '{}');
  fs.mkdirSync(path.join(src, 'exercise-media', 'still'), { recursive: true });
  fs.writeFileSync(path.join(src, 'exercise-media', 'still', '0001.webp'), 'webp');
  const srcBefore = snapshot(src);
  const dst = fs.mkdtempSync(path.join(os.tmpdir(), 'gd-gym-dst-'));
  fs.writeFileSync(path.join(dst, 'old-strong.js'), '旧文件');
  const copied = copyFreshGym(src, dst);
  assert.throws(() => copyFreshGym(src, path.dirname(src)), /不得重合或互相包含/);
  assert.deepEqual(copied, ['assets', 'exercise-media', 'index.html', 'manifest.json', 'sw.js']);
  assert.ok(COPY_EXCLUDES.every((name) => !fs.existsSync(path.join(dst, name))));
  assert.equal(fs.existsSync(path.join(dst, 'old-strong.js')), false);
  assert.deepEqual(snapshot(src), srcBefore);
  assert.equal(applyGymPatches(dst).report.every((r) => r.status === 'applied'), true);
  assert.throws(() => copyFreshGym(path.join(os.tmpdir(), 'gd-no-such-deploy'), dst), /不像 openGym 部署目录/);
});

test('仓库里的 gym/ 就是打完全部补丁的 openGym 构建', () => {
  const { report } = applyGymPatches(DEFAULT_GYM_DIR, { write: false });
  assert.deepEqual(report.map((r) => [r.id, r.status]), PATCHES.map((p) => [p.id, 'already']));
  const html = fs.readFileSync(path.join(DEFAULT_GYM_DIR, 'index.html'), 'utf8');
  assert.equal((html.match(/id="gd-back"/g) || []).length, 1);
  assert.match(html, /href="\/#\/today"/);
  // 返回链接不能被 openGym 的 SW 当成要预缓存的资源（它只收 .js/.css/.png/.svg/.webmanifest/.json）
  assert.doesNotMatch(html, /href="\/[^"]*\.(?:js|css|png|svg|webmanifest|json)"/);
  assert.equal(fs.existsSync(path.join(DEFAULT_GYM_DIR, 'strong')), false);
  assert.equal(fs.existsSync(path.join(DEFAULT_GYM_DIR, 'vercel.json')), false);
});

// 在 vm 里跑 gym/index.html 的真实内联脚本：只替换浏览器的存储、语言与系统配色。
function bootTheme(html, stored, systemDark) {
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const documentElement = { dataset: {}, lang: '', dir: '' };
  const localStorage = { getItem: () => stored };
  vm.runInNewContext(script, {
    document: { documentElement }, localStorage,
    navigator: { language: 'zh-CN' },
    matchMedia: () => ({ matches: systemDark }),
  });
  return documentElement;
}

test('首帧主题与 openGym 主包的规则一致：未设置 = dark，light/dark 照用，system 跟随系统，坏状态不设置', () => {
  const html = fs.readFileSync(path.join(DEFAULT_GYM_DIR, 'index.html'), 'utf8');
  const state = (theme) => JSON.stringify(theme === undefined ? { lang: 'zh' } : { lang: 'zh', theme });
  for (const [theme, systemDark, expected] of [
    [undefined, false, 'dark'], [undefined, true, 'dark'],
    ['dark', false, 'dark'], ['dark', true, 'dark'],
    ['light', false, 'light'], ['light', true, 'light'],
    ['system', false, 'light'], ['system', true, 'dark'],
    ['其他值', false, 'light'], ['其他值', true, 'dark'],
  ]) {
    assert.equal(bootTheme(html, state(theme), systemDark).dataset.theme, expected, `${theme} / 系统深色 ${systemDark}`);
  }
  assert.equal(bootTheme(html, null, false).dataset.theme, 'dark', '从未写过状态 = 上游默认状态');
  assert.equal(bootTheme(html, '{坏 JSON', false).dataset.theme, undefined, '读不出状态时不乱设，交给上游样式的默认值');
  assert.equal(bootTheme(html, state('light'), true).lang, 'zh', '语言与方向的原有逻辑不受影响');
});

test('首帧主题与底色所依赖的上游约定仍成立：默认 dark、解析函数、样式底色（上游构建变了会在这里失败）', () => {
  const assets = path.join(DEFAULT_GYM_DIR, 'assets');
  const main = fs.readFileSync(path.join(assets, fs.readdirSync(assets).find((n) => /^index-.*\.js$/.test(n))), 'utf8');
  const css = fs.readFileSync(path.join(assets, fs.readdirSync(assets).find((n) => /^index-.*\.css$/.test(n))), 'utf8');
  assert.match(main, /lang:`zh`,theme:`dark`,accent:`lime`/, '默认状态的 theme 必须仍是 dark');
  assert.match(main, /=>e===`light`\|\|e===`dark`\?e:window\.matchMedia\?\.\(`\(prefers-color-scheme: dark\)`\)\.matches\?`dark`:`light`/, '主包的主题解析规则变了');
  assert.match(css, /:root\{--bg:#000;/);
  assert.match(css, /:root\[data-theme=light\]\{--bg:#f2f2f7;/);
  assert.match(css, /html\{background:var\(--bg\)/);
  // 内联底色与上述样式同值：无 data-theme / dark = #000，light = #f2f2f7
  assert.match(GYM_HEAD, /html\{background:#000\}html\[data-theme="light"\]\{background:#f2f2f7\}/);
});

test('首帧主题补丁被改动过（既不是原文也不是当前形态）时拒绝写入', () => {
  const dir = makeFreshGym();
  applyGymPatches(dir);
  const html = path.join(dir, 'index.html');
  fs.writeFileSync(html, fs.readFileSync(html, 'utf8').replace("s.theme || 'dark'", "s.theme"));
  const before = snapshot(dir);
  assert.throws(() => applyGymPatches(dir), /补丁点找不到：gym-first-theme/);
  assert.deepEqual(snapshot(dir), before);
});

test('预热中止补丁：只包住 precache() 里的 fetch 并监听约定消息，幂等；锚点缺失、重复或被改动都拒绝写入', () => {
  const abortReport = (result) => result.report.find((r) => r.id === 'gym-warm-abort').status;
  const dir = makeFreshGym();
  const sw = path.join(dir, 'sw.js');
  assert.equal(abortReport(applyGymPatches(dir)), 'applied');
  const text = fs.readFileSync(sw, 'utf8');
  // 补丁后：中止信号只有一处、监听的消息与成长台发的一致、precache() 内的 fetch 被它包住
  assert.equal(text.split('gdAbort.abort()').length - 1, 1);
  assert.equal(text.split('signal: gdAbort.signal').length - 1, 1);
  assert.match(text, /e\.data === 'gd:abort-install'/);
  assert.ok(text.indexOf('const fetch = (input, init) => self.fetch(') > text.indexOf('async function precache() {'));
  // 补丁文本本身：先放中止信号与监听，最后一行仍是原来 precache() 的第二行，其余逻辑一行不动
  assert.ok(GYM_ABORT.startsWith('// 预热中止'));
  assert.ok(GYM_ABORT.endsWith(GYM_ABORT_ANCHOR.split('\n')[1]));

  // 再跑一遍：已打过，文件一字不改
  const before = snapshot(dir);
  const again = applyGymPatches(dir);
  assert.equal(abortReport(again), 'already');
  assert.deepEqual(again.written, []);
  assert.deepEqual(snapshot(dir), before);

  // 补丁后形态被改动（既不是原文也不是当前形态）：报错且不写
  fs.writeFileSync(sw, text.replace('signal: gdAbort.signal', 'signal: undefined'));
  const edited = snapshot(dir);
  assert.throws(() => applyGymPatches(dir), /补丁点找不到：gym-warm-abort/);
  assert.deepEqual(snapshot(dir), edited);

  // 全新构建里锚点缺失（precache 开头变了）：报错且不写
  const missing = makeFreshGym();
  const missingSw = path.join(missing, 'sw.js');
  fs.writeFileSync(missingSw, fs.readFileSync(missingSw, 'utf8').replace('const c = await caches.open(CACHE)', 'const c = await caches.open(CACHE + "")'));
  const missingBefore = snapshot(missing);
  assert.throws(() => applyGymPatches(missing), /补丁点找不到：gym-warm-abort/);
  assert.deepEqual(snapshot(missing), missingBefore);

  // 锚点出现两处：拒绝猜测，报错且不写
  const twice = makeFreshGym();
  const twiceSw = path.join(twice, 'sw.js');
  fs.appendFileSync(twiceSw, GYM_ABORT_ANCHOR + '\n');
  const twiceBefore = snapshot(twice);
  assert.throws(() => applyGymPatches(twice), /补丁点不唯一：gym-warm-abort/);
  assert.deepEqual(snapshot(twice), twiceBefore);
});
