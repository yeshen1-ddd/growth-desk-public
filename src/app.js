import { sundayEvening, WEEKLY_PATH } from './modules/growth/weekly.js';
import { shanghaiDateKey } from './core/gym.js';
/**
 * 成长台应用外壳启动入口（路由分发、顶部栏、底部 5 标签栏、深浅色主题、离线与更新提示）
 */
import { createRouter, resolveActiveTabId, resolveBackTarget } from './router.js';
import { installAutoBackup } from './core/cloud-backup.js';
import { openDB, createSettingsHelper, requestPersistentStorage } from './core/db.js';
import { createAIBridge } from './core/ai-bridge.js';
import * as dateUtils from './core/date.js';
import * as idUtils from './core/ids.js';
import { ui, toast } from './ui/components.js';
import {
  config as motionConfig,
  setTimeScale,
  installSpringVars,
  installPageTransitions,
  bindPress,
  transition as pageTransition,
  moveLens,
  pop,
  reduced as motionReduced,
} from './ui/motion.js';
import * as charts from './ui/charts.js';
import { MODULES, getTabModules, collectRoutes } from './modules/registry.js';
import { scheduleGymWarm, cancelGymWarm } from './core/gym-warm.js';
import { syncPlanProtein } from './core/plan-storage.js';

const THEME_STORAGE_KEY = 'gd-theme';
// 与方向 D 页面底色一致（浅色暖纸灰 #f2efe9、深色纯黑 #000000）
const THEME_COLORS = { light: '#f2efe9', dark: '#000000' };
const DARK_QUERY = '(prefers-color-scheme: dark)';

const BACK_CHEVRON_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>`;

function getInitialTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
  } catch {
    // 忽略隐私限制
  }
  return 'system';
}

function systemPrefersDark() {
  try {
    return window.matchMedia(DARK_QUERY).matches;
  } catch {
    return false;
  }
}

/** 把实际生效的深浅色写到 data-scheme（样式只认它），并同步浏览器顶栏颜色 */
function syncScheme(mode) {
  const scheme = mode === 'dark' || (mode === 'system' && systemPrefersDark()) ? 'dark' : 'light';
  document.documentElement.setAttribute('data-scheme', scheme);
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    const forDark = (meta.getAttribute('media') || '').includes('dark');
    const target = mode === 'system' ? (forDark ? 'dark' : 'light') : scheme;
    meta.setAttribute('content', THEME_COLORS[target]);
  }
  return scheme;
}

function applyTheme(mode) {
  const normalized = mode === 'light' || mode === 'dark' ? mode : 'system';
  document.documentElement.setAttribute('data-theme', normalized);
  syncScheme(normalized);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, normalized);
  } catch {
    // 忽略本地存储写入异常
  }
  return normalized;
}

function prefersReducedMotion() {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export const SW_FOREGROUND_CHECK_INTERVAL_MS = 5 * 60 * 1000;

/**
 * 注册并管理 Service Worker 离线缓存与新版本平滑更新提示
 */
export function setupServiceWorker(shellEl, env = globalThis) {
  const nav = env.navigator;
  const win = env.window ?? env;
  const doc = env.document;
  const createEl = env.el ?? ui.el;
  let swReg = null;
  let waitingWorker = null;
  let bannerEl = null;
  let refreshing = false;
  let hadController = Boolean(nav?.serviceWorker?.controller);
  let lastAutoCheckAt = Date.now();

  function showUpdateBanner(worker) {
    waitingWorker = worker;
    if (bannerEl && doc?.body?.contains?.(bannerEl)) return;
    bannerEl = createEl(
      'button',
      {
        type: 'button',
        className: 'sw-update-banner',
        'data-press': '0.97',
        onClick: () => {
          if (waitingWorker) {
            hadController = true;
            waitingWorker.postMessage({ type: 'SKIP_WAITING' });
          } else {
            win.location?.reload?.();
          }
        },
      },
      createEl('span', null, '有新版本，点此刷新'),
      createEl('span', { className: 'font-semibold' }, '立即更新 ›')
    );
    shellEl.appendChild(bannerEl);
  }

  function watchInstalling(installing) {
    if (!installing) return;
    installing.addEventListener('statechange', () => {
      if (installing.state === 'installed' && nav.serviceWorker.controller) {
        showUpdateBanner(installing);
      }
    });
  }

  if (nav && 'serviceWorker' in nav && nav.serviceWorker) {
    nav.serviceWorker.addEventListener('controllerchange', () => {
      // 首次安装（原本无 controller）由 clients.claim() 接管时不强制刷新，避免首屏填写被打断
      if (!hadController) {
        hadController = Boolean(nav.serviceWorker.controller);
        return;
      }
      if (refreshing) return;
      refreshing = true;
      win.location?.reload?.();
    });

    win.addEventListener?.('load', async () => {
      try {
        swReg = await nav.serviceWorker.register('./sw.js', {
          scope: './',
          updateViaCache: 'none',
        });
        lastAutoCheckAt = Date.now();
        if (swReg.waiting && nav.serviceWorker.controller) {
          showUpdateBanner(swReg.waiting);
        }
        if (swReg.installing) {
          watchInstalling(swReg.installing);
        }
        swReg.addEventListener('updatefound', () => {
          watchInstalling(swReg.installing);
        });
      } catch {
        // 本地非安全上下文或特殊环境忽略 SW 注册错误
      }
    });

    // iOS 主屏网页应用常驻后台且无地址栏刷新键：切回前台且间隔满 5 分钟时静默检查更新
    doc?.addEventListener?.('visibilitychange', () => {
      if (doc.hidden || nav.onLine === false || !swReg) return;
      const now = Date.now();
      if (now - lastAutoCheckAt < SW_FOREGROUND_CHECK_INTERVAL_MS) return;
      lastAutoCheckAt = now;
      swReg.update?.().catch?.(() => {});
    });
  }

  return {
    showUpdateBanner,
    async checkForUpdate() {
      if (!nav || !('serviceWorker' in nav) || !nav.serviceWorker) {
        return { updated: false, message: '当前浏览器不支持 Service Worker' };
      }
      try {
        swReg = swReg || (await nav.serviceWorker.getRegistration('./'));
        if (!swReg) {
          return { updated: false, message: '离线服务尚未就绪，请稍后再试' };
        }
        lastAutoCheckAt = Date.now();
        await swReg.update();
        if (swReg.waiting) {
          showUpdateBanner(swReg.waiting);
          return { updated: true, message: '发现新版本，请点击底部提示条刷新' };
        }
        const installing = swReg.installing;
        if (installing) {
          await new Promise((resolve) => {
            const onState = () => {
              if (
                installing.state === 'installed' ||
                installing.state === 'activated' ||
                installing.state === 'redundant'
              ) {
                installing.removeEventListener?.('statechange', onState);
                resolve();
              }
            };
            installing.addEventListener('statechange', onState);
            onState();
          });
          if (swReg.waiting) {
            showUpdateBanner(swReg.waiting);
            return { updated: true, message: '发现新版本，请点击底部提示条刷新' };
          }
        }
        return { updated: false, message: '当前已是最新版本' };
      } catch {
        return { updated: false, message: '当前处于离线状态，无法联网检查更新' };
      }
    },
  };
}

async function bootstrap() {
  try {
    const sp = new URLSearchParams(window.location.search);
    const slow = Number(sp.get('slow'));
    if (slow > 0) setTimeScale(slow);
    if (sp.get('reduce') === '1') motionConfig.reduce = true;
    if (motionConfig.reduce) document.documentElement.setAttribute('data-reduce', '');
  } catch {
    // 忽略地址参数解析异常
  }
  installSpringVars();
  installPageTransitions();
  bindPress(document);

  let currentTheme = applyTheme(getInitialTheme());
  try {
    const darkMql = window.matchMedia(DARK_QUERY);
    const onSystemChange = () => {
      if (currentTheme === 'system') syncScheme('system');
    };
    if (typeof darkMql.addEventListener === 'function') darkMql.addEventListener('change', onSystemChange);
    else darkMql.addListener?.(onSystemChange);
  } catch {
    // 不支持 matchMedia 时保持当前外观
  }

  const shellEl = document.getElementById('app-shell');
  const headerEl = shellEl.querySelector('.app-header');
  const headerLeftEl = document.getElementById('header-left');
  const headerTitleEl = document.getElementById('header-title');
  const headerRightEl = document.getElementById('header-right');
  const mainEl = document.getElementById('app-main');
  const tabbarInnerEl = document.getElementById('app-tabbar-inner');

  const swManager = setupServiceWorker(shellEl);

  // 启动时请求持久化存储并打开 IndexedDB
  requestPersistentStorage().catch(() => {});
  const db = await openDB();
  await syncPlanProtein(db);

  const settings = createSettingsHelper(db, {
    onChange: (key, val) => {
      if (key === 'app.theme' && val) {
        currentTheme = applyTheme(val);
      }
    },
  });

  const savedTheme = await settings.get('app.theme', null);
  if (savedTheme) {
    currentTheme = applyTheme(savedTheme);
  }

  const tabModules = getTabModules(MODULES);
  const allRoutes = collectRoutes(MODULES);
  const tabDefs = tabModules.map((m) => ({
    id: m.id,
    title: m.title,
    icon: m.icon,
    entryPath: m.routes?.[0]?.path || `/${m.id}`,
  }));

  // 训练标签：整页进入同源 openGym（哑铃图标；身体标签用心率图标，两者不再混用）
  tabDefs.splice(3, 0, { id: 'gym', title: '训练', entryPath: '/gym/',
    icon: '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 6.5v11M17.5 6.5v11M3.5 9.5v5M20.5 9.5v5M6.5 12h11"/></svg>' });
  let router = null;

  // 导航意图：模块内跳转（push）进入新页面并回到顶部；标签切换（tab）、左上角返回（up）
  // 以及浏览器前进 / 后退 / 侧滑返回（没有标记）都恢复该页面上次离开时的滚动位置
  let navIntent = null;
  const navigateWithIntent = (intent, path, opts) => {
    navIntent = intent;
    router?.navigate(path, opts);
  };

  const ctxBase = {
    db,
    ui,
    charts,
    ai: createAIBridge({ ui, toast, settings }),
    date: dateUtils,
    ids: idUtils,
    settings,
    modules: MODULES,
    toast,
    sw: swManager,
    theme: {
      get: () => currentTheme,
      set: (next) => {
        currentTheme = applyTheme(next);
      },
    },
    navigate: (path, opts) => navigateWithIntent('push', path, opts),
  };

  // 渲染底部标签，同源训练入口进行整页导航
  const tabEls = new Map();
  tabbarInnerEl.replaceChildren();
  for (const tab of tabDefs) {
    const btn = ui.el('button', {
      type: 'button',
      className: 'tabbar-item',
      'data-press': '0.9',
      dataset: { tabId: tab.id },
      onClick: () => {
        if (tab.id === 'gym') { cancelGymWarm(); window.location.assign(tab.entryPath); return; }
        // 已在该标签首屏时再点一次：回到顶部（与 iOS 一致），不重绘
        if (router.current().path === tab.entryPath) {
          window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
          return;
        }
        navigateWithIntent('tab', tab.entryPath);
      },
    });
    const iconHolder = document.createElement('span');
    iconHolder.className = 'tabbar-icon';
    iconHolder.setAttribute('aria-hidden', 'true');
    iconHolder.innerHTML = tab.icon || '';
    const labelSpan = ui.el('span', { className: 'tabbar-label' }, tab.title);
    btn.append(iconHolder, labelSpan);
    tabEls.set(tab.id, btn);
    tabbarInnerEl.appendChild(btn);
  }

  // 底栏选中块是一枚能滑动的「透镜」（MOTION.md 3.9）：终点由 --tab-i 决定，滑的过程由 moveLens 放
  const lensEl = ui.el('span', { className: 'tabbar-lens', 'aria-hidden': 'true', hidden: true });
  tabbarInnerEl.prepend(lensEl);
  const tabIndex = new Map(tabDefs.map((t, i) => [t.id, i]));
  let lensAt = null;
  const placeLens = (tabId, { slide = false } = {}) => {
    const i = tabIndex.get(tabId);
    if (i === undefined) {
      lensEl.hidden = true;
      lensAt = null;
      return;
    }
    const from = lensAt;
    lensAt = i;
    lensEl.hidden = false;
    lensEl.style.setProperty('--tab-i', String(i));
    if (slide && from !== null && from !== i) {
      const w = lensEl.offsetWidth;
      moveLens(lensEl, from * w, i * w, { stretch: 0.14 });
    }
  };

  let renderToken = 0;
  let routeLifetime;

  // 顶栏：内容滚到顶栏下方后才显示分隔线；大标题页（route.largeTitle）滚过抬头后才显示标题
  const LARGE_TITLE_SCROLL = 52;
  let headerTicking = false;
  const syncHeaderScrolled = () => {
    headerTicking = false;
    headerEl?.classList.toggle('is-scrolled', window.scrollY > 4);
    headerEl?.classList.toggle('is-past-title', window.scrollY > LARGE_TITLE_SCROLL);
  };
  window.addEventListener(
    'scroll',
    () => {
      if (headerTicking) return;
      headerTicking = true;
      requestAnimationFrame(syncHeaderScrolled);
    },
    { passive: true }
  );

  // 滚动位置：同页刷新保持原位；返回 / 切标签恢复离开时的位置；模块内进入新页面回到顶部
  const scrollMemory = new Map();
  let renderedPath = null;
  let renderedTabId = null;
  let renderedHasBack = false;

  router = createRouter({
    routes: allRoutes,
    defaultPath: '/today',
    onRoute: async ({ route, params, path, query }) => {
      routeLifetime?.abort();
      routeLifetime = new AbortController();
      const token = ++renderToken;
      const fromPath = renderedPath;
      if (fromPath !== null && fromPath !== path) {
        scrollMemory.set(fromPath, window.scrollY);
      }
      const intent = navIntent;
      navIntent = null;
      const navKind = fromPath === path ? 'refresh' : intent === 'push' ? 'forward' : 'restore';
      // 渲染超过 250ms 才显示顶栏进度条，快速切换不闪烁
      const loadingTimer = setTimeout(() => {
        if (token === renderToken) shellEl.classList.add('is-loading');
      }, 250);

      const activeTabId = resolveActiveTabId(path, tabDefs);
      const fromTabId = renderedTabId;

      // 构建本次路由上下文
      const routeCtx = {
        ...ctxBase,
        signal: routeLifetime.signal,
        params,
        query,
        path,
      };

      // 顶部标题栏与左右按钮：先建好，和页面内容在同一刻换上（换页过渡里标题交叉淡变）
      const pageTitle = route?.title || route?.moduleTitle || '成长台';

      // 二级路由或显式声明 backTo 时展示左上角返回按钮
      const parentTab = tabDefs.find((t) => t.id === activeTabId);
      const inferredBack = resolveBackTarget(route, path, parentTab?.entryPath);

      let backBtn = null;
      if (inferredBack) {
        backBtn = ui.el('button', {
          type: 'button',
          className: 'icon-btn',
          'data-press': '0.94',
          'aria-label': '返回',
          onClick: () => navigateWithIntent('up', inferredBack),
        });
        backBtn.classList.add('is-back');
        backBtn.innerHTML = `${BACK_CHEVRON_ICON}<span>返回</span>`;
      }

      let rightNode = null;
      if (typeof route?.headerRight === 'function') {
        const node = route.headerRight(routeCtx);
        if (node instanceof Node) rightNode = node;
      }

      const applyChrome = ({ slideLens }) => {
        headerLeftEl.replaceChildren(...(backBtn ? [backBtn] : []));
        headerRightEl.replaceChildren(...(rightNode ? [rightNode] : []));
        headerTitleEl.textContent = pageTitle;
        headerEl?.classList.toggle('is-large-title', Boolean(route?.largeTitle));
        // 底部激活态
        for (const [id, btn] of tabEls.entries()) {
          const isActive = id === activeTabId;
          btn.classList.toggle('is-active', isActive);
          if (isActive) {
            btn.setAttribute('aria-current', 'page');
          } else {
            btn.removeAttribute('aria-current');
          }
        }
        placeLens(activeTabId, { slide: slideLens });
      };

      // 离屏容器渲染完成后一次性替换，切换不闪白
      const stage = document.createElement('div');
      stage.className = 'stack-md';

      if (!route) {
        stage.appendChild(
          ui.card({
            children: [
              ui.emptyState({
                title: '页面不存在',
                description: `没有找到「${path}」，可能是旧链接。`,
                actionText: '返回今日',
                actionVariant: 'primary',
                onAction: () => router.navigate('/today'),
              }),
            ],
          })
        );
      } else {
        try {
          await route.render(stage, routeCtx);
        } catch (err) {
          stage.replaceChildren(
            ui.card({
              children: [
                ui.errorState({
                  title: '页面加载出错',
                  message: err?.message || '未知错误',
                  actionText: '返回今日',
                  onAction: () => router.navigate('/today'),
                }),
              ],
            })
          );
        }
      }

      clearTimeout(loadingTimer);
      if (token !== renderToken) return;
      shellEl.classList.remove('is-loading');

      // 换页过渡（MOTION.md 3.9）：进下一级 push、返回 / 再点当前标签回首页 pop、切标签 tab；
      // 第一次打开和同页刷新（保存后重绘）不播。模块内跳转：去有返回按钮的页算 push，从有返回按钮的页回到没有的算 pop，
      // 同一标签里两个都没有返回按钮的页（分段子导航）是平级切换，只淡入。浏览器前进后退（没有标记）：回到来过的页算 pop，否则算 push
      const hasBack = Boolean(inferredBack);
      const fromHadBack = renderedHasBack;
      const type =
        fromPath === null || navKind === 'refresh'
          ? null
          : intent === 'push'
            ? hasBack
              ? 'push'
              : fromHadBack
                ? 'pop'
                : activeTabId === fromTabId
                  ? 'tab'
                  : 'push'
            : intent === 'tab'
              ? activeTabId === fromTabId
                ? 'pop'
                : 'tab'
              : intent === 'up' || scrollMemory.has(path)
                ? 'pop'
                : 'push';
      // 有 View Transitions 时透镜随底栏截图由过渡插值（tab-lens 组）；切标签和没有 VT 时由 moveLens 滑
      const viaVT = (type === 'push' || type === 'pop') && typeof document.startViewTransition === 'function' && !motionReduced();
      renderedPath = path;
      renderedTabId = activeTabId;
      renderedHasBack = hasBack;

      const update = () => {
        if (token !== renderToken) return null; // 又换了一次页：交给更新的那次
        const keepY =
          navKind === 'refresh' ? window.scrollY : navKind === 'restore' ? scrollMemory.get(path) ?? 0 : 0;
        applyChrome({ slideLens: !viaVT });
        mainEl.replaceChildren(...stage.childNodes);
        window.scrollTo(0, keepY);
        syncHeaderScrolled();
        if (type === 'tab' && activeTabId !== fromTabId) pop(tabEls.get(activeTabId)?.querySelector('.tabbar-icon'), { from: 0.82 });
        return mainEl;
      };
      if (type) pageTransition(update, { type, from: mainEl }).catch(() => {});
      else update();
    },
  });

  // 本地午夜或设备恢复时更新依赖“今天”的列表，不重置历史表单。
  let lastDay = dateUtils.todayKey(), midnightTimer;
  let lastShanghai = shanghaiDateKey(), lastSundayEvening = sundayEvening();
  function checkDay() {
    clearTimeout(midnightTimer);
    const now = new Date();
    const day = dateUtils.todayKey(now);
    const shanghai = shanghaiDateKey(+now), evening = sundayEvening(+now);
    if (day !== lastDay || lastShanghai !== shanghai || lastSundayEvening !== evening) {
      lastShanghai = shanghai; lastSundayEvening = evening;
      lastDay = day;
      if (['/today', '/body', '/body/supplements', '/body/training', '/diet', WEEKLY_PATH].includes(router.current().path)) router.refresh();
    }
    const midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    // 上海 18:00/零点与设备本地零点可能不同。
    const localMs = (+now + 8*3600000) % 86400000;
    const nextBoundary = (localMs < 18*3600000 ? 18*3600000 : 86400000) - localMs;
    midnightTimer = setTimeout(checkDay, Math.min(midnight - now,nextBoundary));
  }
  window.addEventListener('pageshow', (event) => {
    checkDay();
    if (event.persisted && ['/today', '/body', '/body/supplements', '/growth/reviews'].includes(router.current().path)) router.refresh();
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkDay(); });
  checkDay();
  router.start();
  installAutoBackup(db,settings);
  // 空闲时让 openGym 的 SW 提前安装，第一次点「训练」就命中缓存
  scheduleGymWarm();
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  bootstrap();
}
