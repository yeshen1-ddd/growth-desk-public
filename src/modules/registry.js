/**
 * 模块注册表
 * 底部 5 个标签顺序固定为：今日 / 饮食 / 身体 / 求职 / 成长；设置页通过今日页右上角进入。
 */
import todayModule from './today/index.js';
import dietModule from './diet/index.js';
import bodyModule from './body/index.js';
import careerModule from './career/index.js';
import growthModule from './growth/index.js';
import settingsModule from './settings/index.js';

export const MODULES = Object.freeze([
  todayModule,
  dietModule,
  bodyModule,
  careerModule,
  growthModule,
  settingsModule,
]);

/**
 * 获取需要在底部标签栏展示的模块列表
 */
export function getTabModules(modules = MODULES) {
  return modules.filter((m) => Boolean(m.tab));
}

/**
 * 汇总所有模块声明的路由，附带所属模块元信息
 */
export function collectRoutes(modules = MODULES) {
  const routes = [];
  for (const mod of modules) {
    if (!Array.isArray(mod.routes)) continue;
    for (const r of mod.routes) {
      routes.push({
        ...r,
        moduleId: mod.id,
        moduleTitle: mod.title,
      });
    }
  }
  return routes;
}
