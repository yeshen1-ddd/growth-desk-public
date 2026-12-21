// motion.js 纯逻辑单元测试：接入 apps/growth-desk/tests/index.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  SPRING,
  springValue,
  springEasing,
  springFrames,
  cssSpringKeyframes,
  cubicBezier,
  diffChars,
  createCelebrationGate,
  decideCelebrations,
  remainingOf,
  itemCounts,
} from '../src/ui/motion.js';

const memory = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
};

const DAY = '2026-12-03';
const snap = (items, day = DAY) => ({ day, items });

test('弹簧：从 0 出发、最后停在 1', () => {
  for (const s of Object.values(SPRING)) {
    const p = { duration: s.duration, bounce: s.bounce };
    assert.ok(Math.abs(springValue(0, p)) < 1e-9);
    assert.ok(Math.abs(springValue(3, p) - 1) < 1e-3);
  }
});

test('弹簧 → linear()：首尾是 0 和 1，时长合理，回弹量跟 bounce 走', () => {
  const calm = springEasing({ duration: 0.5, bounce: 0 });
  assert.match(calm.easing, /^linear\(0, .*, 1\)$/);
  assert.ok(calm.overshoot < 0.002, `不回弹的弹簧冲过头 ${calm.overshoot}`);
  assert.ok(calm.ms > 300 && calm.ms < 1200, `时长 ${calm.ms}`);
  const values = calm.easing.slice(7, -1).split(', ').map(Number);
  for (let i = 1; i < values.length; i += 1) assert.ok(values[i] >= values[i - 1], '不回弹的弹簧应单调');

  const bouncy = springEasing({ duration: 0.42, bounce: 0.42 });
  assert.ok(bouncy.overshoot > 0.08 && bouncy.overshoot < 0.3, `回弹 ${bouncy.overshoot}`);
  assert.ok(bouncy.ms > calm.ms * 0.5);
});

test('弹簧预设：都有缓动串和毫秒数，且都在 1.5 秒内停稳', () => {
  for (const [name, s] of Object.entries(SPRING)) {
    assert.ok(s.easing.startsWith('linear('), name);
    assert.ok(Number.isInteger(s.ms) && s.ms > 0 && s.ms < 1500, `${name} ${s.ms}`);
    assert.match(s.fallback, /^cubic-bezier\(/, name);
  }
  assert.ok(SPRING.pop.overshoot > SPRING.snappy.overshoot, '弹出要比换页更弹');
  assert.equal(SPRING.smooth.overshoot, 0);
});

test('弹簧烘成关键帧：首帧 make(0)、末帧 make(1)，offset 递增，弹的预设中途冲过 1', () => {
  const frames = springFrames(SPRING.pop, (v) => ({ scale: v }));
  assert.equal(frames[0].offset, 0);
  assert.equal(frames[0].scale, 0);
  assert.equal(frames.at(-1).offset, 1);
  assert.equal(frames.at(-1).scale, 1);
  assert.ok(frames.length >= 11, `至少 10 段，实际 ${frames.length - 1} 段`);
  for (let i = 1; i < frames.length; i += 1) assert.ok(frames[i].offset > frames[i - 1].offset, 'offset 要严格递增');
  const peak = Math.max(...frames.map((f) => f.scale));
  assert.ok(peak > 1.05, `pop 应回弹，峰值 ${peak}`);
  // 每段不超过 ~25ms：段数随时长走
  assert.ok((SPRING.pop.ms / (frames.length - 1)) <= 26, '段太长会看出折线');
  // 不回弹的预设一路不超过 1
  const calm = springFrames(SPRING.smooth, (v) => ({ y: v }));
  assert.ok(calm.every((f) => f.y <= 1), 'smooth 不该冲过终点');
  // steps 可指定
  assert.equal(springFrames(SPRING.press, (v) => ({ v }), { steps: 4 }).length, 5);
});

test('弹簧写成 CSS @keyframes：百分比从 0% 到 100%、声明原样放进去', () => {
  const css = cssSpringKeyframes('vt-push', SPRING.snappy, (v) => `transform: translateX(${((1 - v) * 30).toFixed(2)}%)`, { steps: 4 });
  assert.match(css, /^@keyframes vt-push \{ 0% \{ transform: translateX\(30\.00%\) \} /);
  assert.match(css, / 100% \{ transform: translateX\(0\.00%\) \} \}$/);
  assert.equal((css.match(/% \{/g) || []).length, 5);
});

test('cubicBezier：端点、单调、与 CSS 的 expo-out 一致', () => {
  const ease = cubicBezier(0.16, 1, 0.3, 1);
  assert.equal(ease(0), 0);
  assert.equal(ease(1), 1);
  let last = 0;
  for (let i = 1; i <= 100; i += 1) {
    const v = ease(i / 100);
    assert.ok(v >= last - 1e-9);
    last = v;
  }
  assert.ok(ease(0.5) > 0.9, '先快后慢：一半时间已走九成');
  const linear = cubicBezier(0, 0, 1, 1);
  assert.ok(Math.abs(linear(0.37) - 0.37) < 1e-4);
});

test('diffChars：右对齐逐位比较，只有变了的位不同', () => {
  assert.deepEqual(diffChars('5', '4'), [{ a: '5', b: '4' }]);
  const frac = diffChars('1 / 3', '2 / 3');
  assert.equal(frac.length, 5);
  assert.deepEqual(frac[0], { a: '1', b: '2' });
  assert.ok(frac.slice(1).every(({ a, b }) => a === b));
  assert.deepEqual(diffChars('9', '10'), [{ a: '', b: '1' }, { a: '9', b: '0' }]);
  assert.deepEqual(diffChars('10', '9'), [{ a: '1', b: '' }, { a: '0', b: '9' }]);
});

test('闸门：按天记账，换一天自动作废，存储坏了不抛错', () => {
  const store = memory();
  const gate = createCelebrationGate(store);
  assert.equal(gate.played(DAY, 'L'), false);
  gate.record(DAY, 'L');
  gate.record(DAY, 'S:supps');
  gate.record(DAY, 'S:protein');
  gate.record(DAY, 'S:supps');
  assert.equal(gate.played(DAY, 'L'), true);
  assert.equal(gate.count(DAY, 'S'), 2, '重复记同一件不重复算');
  assert.equal(gate.count(DAY, 'L'), 1);
  assert.equal(gate.played('2026-12-04', 'L'), false, '第二天重新算');
  gate.record('2026-12-04', 'S:supps');
  assert.equal(gate.played(DAY, 'S:supps'), false, '只留当天一条记录');
  gate.reset();
  assert.equal(gate.played('2026-12-04', 'S:supps'), false);

  store.setItem('gd.motion.celebrated', '{坏的 json');
  assert.equal(gate.played(DAY, 'L'), false);
  const broken = createCelebrationGate({ getItem() { throw new Error('禁止访问'); }, setItem() { throw new Error('满了'); } });
  assert.doesNotThrow(() => broken.record(DAY, 'L'));
  assert.equal(broken.played(DAY, 'L'), false);
});

test('还差几件：未完成和到期算，完成、选做、今天不用不算，counts 显式给了以它为准', () => {
  assert.equal(itemCounts({ state: 'todo' }), true);
  assert.equal(itemCounts({ state: 'alert' }), true);
  assert.equal(itemCounts({ state: 'done' }), false);
  assert.equal(itemCounts({ state: 'idle' }), false);
  assert.equal(itemCounts({ state: 'rest' }), false);
  assert.equal(itemCounts({ state: 'alert', counts: false }), false);
  assert.equal(remainingOf(snap({ a: { state: 'todo' }, b: { state: 'done' }, c: { state: 'alert' }, d: { state: 'idle' } })), 2);
  assert.equal(remainingOf(null), 0);
});

test('判定：第一次渲染、跨天都不庆祝', () => {
  const next = snap({ supps: { state: 'done' } });
  assert.deepEqual(decideCelebrations(null, next, null), []);
  assert.deepEqual(decideCelebrations(snap({ supps: { state: 'todo' } }, '2026-12-02'), next, null), []);
});

test('判定：一项刚完成 → 小庆祝；今天放过 → 只做就地确认', () => {
  const gate = createCelebrationGate(memory());
  const prev = snap({ supps: { state: 'todo' }, training: { state: 'todo' } });
  const next = snap({ supps: { state: 'done' }, training: { state: 'todo' } });
  assert.deepEqual(decideCelebrations(prev, next, gate), [{ level: 'S', id: 'supps', gateId: 'S:supps', quiet: false }]);
  gate.record(DAY, 'S:supps');
  assert.equal(decideCelebrations(prev, next, gate)[0].quiet, true);
});

test('判定：完成 → 未完成、未完成 → 到期、完成 → 完成都不庆祝；到期 → 完成算', () => {
  assert.deepEqual(decideCelebrations(snap({ a: { state: 'done' } }), snap({ a: { state: 'todo' } }), null), []);
  assert.deepEqual(decideCelebrations(snap({ a: { state: 'todo' }, b: { state: 'todo' } }), snap({ a: { state: 'alert' }, b: { state: 'todo' } }), null), []);
  assert.deepEqual(decideCelebrations(snap({ a: { state: 'done' }, b: { state: 'todo' } }), snap({ a: { state: 'done' }, b: { state: 'todo' } }), null), []);
  const events = decideCelebrations(snap({ career: { state: 'alert' }, b: { state: 'todo' } }), snap({ career: { state: 'done' }, b: { state: 'todo' } }), null);
  assert.deepEqual(events.map((e) => [e.level, e.id]), [['S', 'career']]);
});

test('判定：带 milestone 的是中级，闸门按 milestone 记', () => {
  const prev = snap({ training: { state: 'todo' }, protein: { state: 'todo' } });
  const next = snap({ training: { state: 'done', milestone: 'week-2026-49' }, protein: { state: 'todo' } });
  assert.deepEqual(decideCelebrations(prev, next, null), [{ level: 'M', id: 'training', gateId: 'M:week-2026-49', quiet: false }]);
});

test('判定：最后一件完成 → 大庆祝，同批的小庆祝静音；大庆祝一天一次', () => {
  const gate = createCelebrationGate(memory());
  const prev = snap({ supps: { state: 'todo' }, training: { state: 'done' }, focus: { state: 'idle' } });
  const next = snap({ supps: { state: 'done' }, training: { state: 'done' }, focus: { state: 'idle' } });
  const events = decideCelebrations(prev, next, gate);
  assert.deepEqual(events, [
    { level: 'S', id: 'supps', gateId: 'S:supps', quiet: true },
    { level: 'L', id: 'today', gateId: 'L', quiet: false },
  ]);
  for (const e of events) gate.record(DAY, e.gateId);
  const again = decideCelebrations(prev, next, gate);
  assert.deepEqual(again, [{ level: 'S', id: 'supps', gateId: 'S:supps', quiet: true }], '取消再勾回来：被大庆祝盖过的也算庆祝过，只做就地确认');
  const other = decideCelebrations(snap({ protein: { state: 'todo' }, supps: { state: 'done' } }), snap({ protein: { state: 'done' }, supps: { state: 'done' } }), gate);
  assert.deepEqual(other, [{ level: 'S', id: 'protein', gateId: 'S:protein', quiet: false }], '大庆祝一天一次；之后别的项完成照常小庆祝');
});

test('判定：一个都没完成过的空页面不算「都完成了」', () => {
  const prev = snap({ supps: { state: 'todo' } });
  const next = snap({ supps: { state: 'rest' } });
  assert.deepEqual(decideCelebrations(prev, next, null), []);
});

test('判定：一次回来好几项都完成了，最多 3 个出声，其余静音', () => {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  const prev = snap(Object.fromEntries([...ids.map((id) => [id, { state: 'todo' }]), ['z', { state: 'todo' }]]));
  const next = snap(Object.fromEntries([...ids.map((id) => [id, { state: 'done' }]), ['z', { state: 'todo' }]]));
  const events = decideCelebrations(prev, next, null);
  assert.equal(events.length, 5);
  assert.deepEqual(events.map((e) => e.quiet), [false, false, false, true, true]);
});

test('应用引入的 motion.js 与原型独立文件逐字一致', () => {
  const here = (p) => fileURLToPath(new URL(p, import.meta.url));
  const appLib = readFileSync(here('../src/ui/motion.js'), 'utf8').replace(/\r\n/g, '\n');
  const protoLibPath = here('../../../outputs/design-explore/motion/motion.js');
  if (existsSync(protoLibPath)) {
    const protoLib = readFileSync(protoLibPath, 'utf8').replace(/\r\n/g, '\n');
    assert.equal(appLib, protoLib, 'src/ui/motion.js 必须原样引入自 outputs/design-explore/motion/motion.js');
  }
});
