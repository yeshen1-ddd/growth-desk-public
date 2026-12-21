/**
 * 设置页「苹果健康导入」卡 → 身体模块的说明页。跨两个模块的接线测试放在应用级 tests/
 * （任务 77 从 modules/body/tests/health-ui.test.mjs 挪来：模块目录里不能 import 别的模块）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderHealthShortcutCard } from '../src/modules/settings/index.js';
import bodyModule from '../src/modules/body/index.js';

/** 这张卡只用到 card / el / button，伪节点记下文字和点击即可 */
function makeCtx() {
  const navs = [];
  const el = (tag, attrs, ...children) => {
    const kids = children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false);
    return {
      tag,
      attrs: attrs || {},
      children: kids,
      get textContent() {
        return kids.map((c) => (typeof c === 'string' ? c : c.textContent)).join('');
      },
    };
  };
  const ui = {
    el,
    card: ({ id, title, subtitle, children = [] }) => el('section', { id }, title, subtitle, children),
    button: ({ text, onClick }) => el('button', { onClick }, text),
  };
  return { ctx: { ui, navigate: (path, opts) => navs.push({ path, opts }) }, navs };
}

const findButton = (node, text) =>
  typeof node === 'string'
    ? null
    : node.tag === 'button' && node.textContent.includes(text)
      ? node
      : node.children.map((child) => findButton(child, text)).find(Boolean) || null;

test('设置页入口：「苹果健康导入」卡片说明用途，按钮打开说明页（设置版路由，返回设置页）', async () => {
  const { ctx, navs } = makeCtx();
  const card = renderHealthShortcutCard(ctx);
  assert.equal(card.attrs.id, 'set-health');
  assert.match(card.textContent, /苹果健康导入/);
  assert.match(card.textContent, /快捷指令/);
  assert.match(card.textContent, /健康导入/);
  assert.match(card.textContent, /体重以 openGym 为准/, '入口处就说明体重不从健康导入');
  assert.doesNotMatch(card.textContent, /把体重、/, '不再把体重列为导入内容');
  const open = findButton(card, '查看快捷指令说明');
  assert.ok(open, '有「查看快捷指令说明」按钮');
  await open.attrs.onClick();
  assert.deepEqual(navs, [{ path: '/settings/health-guide', opts: undefined }]);
  // 该路径必须真实存在于身体模块注册的路由里，且返回设置页
  const route = bodyModule.routes.find((r) => r.path === '/settings/health-guide');
  assert.equal(route.backTo, '/settings');
});
