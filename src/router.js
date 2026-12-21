/**
 * Hash 路由工具（支持 #/today、#/diet、#/diet/foods、#/career/detail/:id 及查询参数）
 * 纯函数可直接在 Node 环境运行单元测试。
 */

/**
 * 解析 hash 字符串为规范路径与查询参数
 * @param {string} rawHash
 * @param {string} [defaultPath='/today']
 * @returns {{ path: string, query: Record<string, string>, raw: string }}
 */
export function parseHashLocation(rawHash = '', defaultPath = '/today') {
  let clean = String(rawHash || '').trim();
  if (clean.startsWith('#')) {
    clean = clean.slice(1);
  }
  if (!clean || clean === '/') {
    return { path: defaultPath, query: {}, raw: `#${defaultPath}` };
  }

  const qIdx = clean.indexOf('?');
  let pathPart = qIdx === -1 ? clean : clean.slice(0, qIdx);
  const queryPart = qIdx === -1 ? '' : clean.slice(qIdx + 1);

  if (!pathPart.startsWith('/')) {
    pathPart = `/${pathPart}`;
  }
  if (pathPart.length > 1 && pathPart.endsWith('/')) {
    pathPart = pathPart.replace(/\/+$/, '');
  }

  const query = {};
  if (queryPart) {
    const sp = new URLSearchParams(queryPart);
    for (const [k, v] of sp.entries()) {
      query[k] = v;
    }
  }

  return {
    path: pathPart || defaultPath,
    query,
    raw: `#${pathPart}${queryPart ? `?${queryPart}` : ''}`,
  };
}

/**
 * 匹配路由表（支持静态路由与 :param 动态段，静态路由优先于动态路由）
 * @param {Array<{ path: string, [key: string]: any }>} routes
 * @param {string} targetPath
 * @returns {{ route: any, params: Record<string, string> } | null}
 */
export function matchRoute(routes, targetPath) {
  const normalized = parseHashLocation(targetPath).path;

  // 1. 精确静态匹配优先
  for (const route of routes) {
    if (route.path === normalized) {
      return { route, params: {} };
    }
  }

  // 2. 动态参数匹配（例如 /diet/day/:date 或 /career/app/:id）
  const targetSegs = normalized.split('/').filter(Boolean);
  for (const route of routes) {
    if (!route.path.includes(':')) continue;
    const routeSegs = route.path.split('/').filter(Boolean);
    if (routeSegs.length !== targetSegs.length) continue;

    const params = {};
    let matched = true;
    for (let i = 0; i < routeSegs.length; i++) {
      const rSeg = routeSegs[i];
      const tSeg = targetSegs[i];
      if (rSeg.startsWith(':')) {
        params[rSeg.slice(1)] = decodeURIComponent(tSeg);
      } else if (rSeg !== tSeg) {
        matched = false;
        break;
      }
    }
    if (matched) {
      return { route, params };
    }
  }

  return null;
}

/**
 * 根据当前路径判断底部哪个标签页处于激活状态（如 /diet/foods 激活 /diet 所在的 diet 标签）
 * @param {string} currentPath
 * @param {Array<{ id: string, entryPath: string }>} tabs
 * @returns {string | null}
 */
export function resolveActiveTabId(currentPath, tabs) {
  const clean = parseHashLocation(currentPath).path;
  for (const tab of tabs) {
    const base = tab.entryPath || `/${tab.id}`;
    if (clean === base || clean.startsWith(`${base}/`)) {
      return tab.id;
    }
  }
  return null;
}

/**
 * 创建浏览器 Hash 路由器
 * @param {{
 *   routes: any[],
 *   defaultPath?: string,
 *   onRoute: (match: { route: any | null, params: Record<string, string>, path: string, query: Record<string, string> }) => void,
 * }} opts
 */
export function createRouter(opts) {
  const { routes = [], defaultPath = '/today', onRoute } = opts;

  function emitCurrent() {
    const loc = parseHashLocation(globalThis.location?.hash || '', defaultPath);
    const matched = matchRoute(routes, loc.path);
    onRoute({
      route: matched ? matched.route : null,
      params: matched ? matched.params : {},
      path: loc.path,
      query: loc.query,
    });
  }

  function navigate(nextPath, navOpts = {}) {
    const loc = parseHashLocation(nextPath, defaultPath);
    const targetHash = loc.raw;
    if (globalThis.location) {
      if (navOpts.replace) {
        globalThis.history?.replaceState(null, '', targetHash);
        emitCurrent();
      } else if (globalThis.location.hash === targetHash) {
        emitCurrent();
      } else {
        globalThis.location.hash = targetHash;
      }
    }
  }

  function start() {
    if (!globalThis.window) return;
    globalThis.window.addEventListener('hashchange', emitCurrent);
    if (!globalThis.location.hash || globalThis.location.hash === '#') {
      globalThis.history?.replaceState(null, '', `#${defaultPath}`);
    }
    emitCurrent();
  }

  function stop() {
    globalThis.window?.removeEventListener('hashchange', emitCurrent);
  }

  return {
    start,
    stop,
    navigate,
    refresh: emitCurrent,
    current: () => parseHashLocation(globalThis.location?.hash || '', defaultPath),
  };
}
/** 同级子导航可隐藏外壳返回；普通详情页沿用显式目标或标签首页。 */
export function resolveBackTarget(route, path, entryPath) {
  return route?.hideBack ? null : route?.backTo || (entryPath && path !== entryPath ? entryPath : null);
}
