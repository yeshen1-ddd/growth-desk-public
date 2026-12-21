/**
 * 空闲时预热 /gym/（任务 60）
 *
 * 做法：成长台空闲时注册 openGym 自己的 Service Worker（/gym/sw.js，作用域 /gym/）。
 * 它的安装阶段会把 openGym 的壳、首屏代码、简中资源和离线所需分块放进 /gym/ 自己的缓存，
 * 之后第一次点「训练」就是缓存命中，不必再等整页下载（压缩后约 1.5 MB，其中首屏必需的约 0.8 MB）。
 *
 * - 内容与「第一次进入 /gym/ 后它自己安装的」完全相同，只是提前到成长台空闲时；动作图片不在其中，
 *   那部分由 openGym 自己按训练计划预取。
 * - 只注册 SW，不读写 openGym 的 localStorage；同一个脚本地址和作用域的重复注册不做任何事，
 *   所以每次启动调用一次的代价为零。
 * - 等成长台自己的离线壳就绪（navigator.serviceWorker.ready）再等页面空闲，避免与它的安装抢带宽；
 *   不是 https、省流量模式、断网、浏览器没有 SW 时直接跳过（openGym 自己也只在 https 注册）。
 * - 失败一律吞掉：预热只是加速，不是功能。
 * - 用户在首次安装还没完成时就点了「训练」：放弃这次预热（cancelGymWarm）。弱网下安装与页面自己的请求
 *   下载同一批文件、抢同一条链路，实测比不预热慢将近一倍；放弃后真正的导航独占带宽，页面起来后
 *   openGym 会自己注册并照常安装。放弃靠给安装中的 worker 发一条消息，由 gym/sw.js 的补丁
 *   gym-warm-abort 取消它的全部下载（实测仅 unregister 不会停下载：浏览器会让这次安装跑完再丢弃）。
 */

export const GYM_SW_URL = './gym/sw.js';
export const GYM_SCOPE = './gym/';
// 首屏和刚开始的操作先过去，再开始后台下载。
export const SETTLE_MS = 2000;
// 页面一直忙时 requestIdleCallback 最迟在这个时间后执行。
export const IDLE_TIMEOUT_MS = 8000;
// 与 scripts/patch-gym.mjs 里 gym-warm-abort 补丁监听的消息一致（有测试对照）。
export const ABORT_MESSAGE = 'gd:abort-install';

// 本页触发的、可能仍在首次安装的注册。只在内存里，页面离开即丢弃。
let pending = null;

/**
 * 立即尝试预热。返回 'registered' 或跳过原因：unsupported / insecure / save-data / offline / failed
 * @param {{ navigator?: Navigator, location?: Location }} env 便于测试注入，默认取全局
 */
export async function warmGym(env = globalThis) {
  const nav = env.navigator;
  if (!nav?.serviceWorker) return 'unsupported';
  if (env.location?.protocol !== 'https:') return 'insecure';
  if (nav.connection?.saveData) return 'save-data';
  if (nav.onLine === false) return 'offline';
  try {
    pending = await nav.serviceWorker.register(GYM_SW_URL, { scope: GYM_SCOPE });
    return 'registered';
  } catch {
    return 'failed';
  }
}

/**
 * 在成长台离线壳就绪、页面空闲后预热一次。没有 SW 支持或注册失败（ready 永不兑现）时什么也不做。
 * @param {{ navigator?: Navigator, location?: Location, setTimeout?: Function, requestIdleCallback?: Function }} env
 */
export function scheduleGymWarm(env = globalThis) {
  const nav = env.navigator;
  if (!nav?.serviceWorker) return;
  const run = () => { void warmGym(env); };
  const whenIdle = () => {
    if (typeof env.requestIdleCallback === 'function') env.requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS });
    else run();
  };
  nav.serviceWorker.ready
    .then(() => env.setTimeout(whenIdle, SETTLE_MS))
    .catch(() => {});
}

/**
 * 用户点了「训练」：若这次预热的首次安装还没完成，就叫它停止下载（给安装中的 worker 发中止消息）。
 * 已经有可用版本（active）时的更新安装不动：那由旧版继续服务，没有抢带宽的问题。
 * 同步发出，不等结果，调用后可以立刻导航。
 * @returns {boolean} 是否发出了中止
 */
export function cancelGymWarm() {
  const reg = pending;
  pending = null;
  const worker = reg && !reg.active ? reg.installing : null;
  if (!worker) return false;
  try {
    worker.postMessage(ABORT_MESSAGE);
  } catch {
    return false;
  }
  return true;
}
