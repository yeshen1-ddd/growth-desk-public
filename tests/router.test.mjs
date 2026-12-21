import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHashLocation, matchRoute, resolveActiveTabId, resolveBackTarget } from '../src/router.js';
import { MODULES, getTabModules, collectRoutes } from '../src/modules/registry.js';

test('同级成长子页隐藏返回，普通子页仍按显式目标或标签首页返回', () => {
  const routes = collectRoutes(MODULES);
  for (const path of ['/growth/notes', '/growth/decisions', '/growth/reviews']) {
    assert.equal(resolveBackTarget(matchRoute(routes, path).route, path, '/growth'), null);
  }
  assert.equal(resolveBackTarget({}, '/diet/foods', '/diet'), '/diet');
  assert.equal(resolveBackTarget({ backTo: '/today' }, '/settings', null), '/today');
  assert.equal(resolveBackTarget({}, '/body', '/body'), null);
});

test('Hash 路由解析与动态参数匹配正确', () => {
  assert.deepEqual(parseHashLocation(''), { path: '/today', query: {}, raw: '#/today' });
  assert.deepEqual(parseHashLocation('#/diet/foods?q=%E9%B8%A1%E8%9B%8B'), {
    path: '/diet/foods',
    query: { q: '鸡蛋' },
    raw: '#/diet/foods?q=%E9%B8%A1%E8%9B%8B',
  });

  const routes = [
    { path: '/diet' },
    { path: '/diet/foods' },
    { path: '/diet/day/:date' },
    { path: '/career/app/:id' },
  ];

  const m1 = matchRoute(routes, '/diet/foods');
  assert.equal(m1.route.path, '/diet/foods');
  assert.deepEqual(m1.params, {});

  const m2 = matchRoute(routes, '/diet/day/2026-11-25');
  assert.equal(m2.route.path, '/diet/day/:date');
  assert.deepEqual(m2.params, { date: '2026-11-25' });

  assert.equal(matchRoute(routes, '/unknown/page'), null);
});

test('模块注册表完整性：5 个底部标签页顺序与路由归属正确', () => {
  const tabs = getTabModules(MODULES);
  assert.deepEqual(
    tabs.map((t) => t.id),
    ['today', 'diet', 'body', 'career', 'growth']
  );

  for (const mod of tabs) {
    assert.ok(typeof mod.title === 'string' && mod.title.length > 0);
    assert.ok(typeof mod.icon === 'string' && mod.icon.includes('<svg'));
    assert.ok(Array.isArray(mod.routes) && mod.routes.length >= 1);
  }

  const tabDefs = tabs.map((m) => ({ id: m.id, entryPath: m.routes[0].path }));
  assert.equal(resolveActiveTabId('/diet/foods', tabDefs), 'diet');
  assert.equal(resolveActiveTabId('/today', tabDefs), 'today');
  assert.equal(resolveActiveTabId('/settings', tabDefs), null);

  const allRoutes = collectRoutes(MODULES);
  assert.ok(allRoutes.some((r) => r.path === '/settings'));
});

test('所有快捷入口能在子路径生成完整 URL 并匹配模块动作',async()=>{
 const {QUICK_ACTIONS,actionURL}=await import('../src/core/quick-actions.js');
 const {collectRoutes}=await import('../src/modules/registry.js');
 for(const [,path] of QUICK_ACTIONS){
   const url=new URL(actionURL(path,'https://example.test/desk/?old=1#/today'));
   assert.equal(url.pathname,'/desk/'); assert.equal(url.search,'');
   const loc=parseHashLocation(url.hash);
   assert.equal(matchRoute(collectRoutes(),loc.path)?.route.path,loc.path);
   if(path.includes('?')) assert.deepEqual(loc.query,Object.fromEntries(new URLSearchParams(path.split('?')[1])));
 }
});
