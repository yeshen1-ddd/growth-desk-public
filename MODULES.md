# 成长台模块开发约定（MODULES.md）

本文档面向负责 **饮食（`diet`）**、**身体与训练（`body`）**、**求职（`career`）**、**自我成长（`growth`）** 四个模块的代理。无需阅读框架源码，照本约定即可独立完成模块开发。

---

## 1. 核心铁律与边界

1. **只改自己的模块目录**：所有业务页面、样式片段、纯计算逻辑、预设参考数据一律放在 `src/modules/<模块id>/` 下（例如 `src/modules/diet/`）。
2. **模块之间严禁互相 `import`**：绝对不能写 `import ... from '../diet/...'`。如需跨模块汇总数据（如成长模块的复盘页汇总饮食/体重/训练/投递数据），只能通过 `ctx.db` **只读**查询对应数据表，且必须处理表为空的情况（显示「暂无记录」）。两个模块都要用的**代码**放公共层：纯计算进 `src/core/`，界面件进 `src/ui/`；原模块可以转发导出，但不能各留一份实现。`tests/module-boundaries.test.mjs` 扫描 `src/modules/<A>/` 下的全部 import（含模块里的测试文件），指向别的模块目录就失败；确实要跨模块接线的测试放在 `tests/`。目前从模块挪到公共层的有（任务 77）：

   | 公共文件 | 内容 | 原来在 | 还有谁在用 |
   |---|---|---|---|
   | `src/core/body-stats.js` | 补剂当天清单、近几天睡眠统计 | `body/logic.js`（照旧转发） | 成长的每周回顾 |
   | `src/core/career-due.js` | 投递状态、到期待跟进 | `career/logic.js`（照旧转发） | 今日页分组 |
   | `src/core/weekly-entry.js` | 本周回顾地址、周日晚判断 | `growth/weekly.js`（照旧转发） | 今日页提醒 |
   | `src/ui/onboarding.js` | 首次引导面板 | `today/index.js` | 设置页 |
3. **零依赖、纯相对路径、显式 `.js` 后缀**：原生 ES Modules，禁止引入任何 npm 包或外部 CDN；模块内部拆分文件时使用相对路径并带 `.js` 扩展名（如 `import { calcSummary } from './logic.js'`）。
4. **全程中文、手机优先（375–430px）**：界面文字、报错提示、代码注释全部使用中文；所有按钮与可点区域高度 `≥ 44px`；输入框字号不小于 `16px`（防止 iOS Safari 点击时自动放大页面）；不写死任何个人隐私数据（体重、目标、简历等一律通过设置或表单录入）。
5. **需要修改公共框架时**：原则上不改 `src/core/`、`src/ui/`、`index.html`、`sw.js`；若确有必要，必须在最终汇报与 `VERIFY.md` 中清晰说明原因与改动文件。

---

## 2. 模块入口与默认导出结构

框架已在 `src/modules/registry.js` 注册好了全部模块，你只需直接替换 `src/modules/<id>/index.js` 的实现即可自动生效（Service Worker 也会在同源首次加载时自动缓存你在模块目录下新增的 `.js` 子文件）。

```js
// src/modules/diet/index.js
export default {
  id: 'diet',                   // 模块唯一标识（不要修改：diet / body / career / growth）
  title: '饮食',                 // 底部标签栏文字
  icon: '<svg viewBox="0 0 24 24" ...>...</svg>', // 内联 SVG（宽高由框架控制为 22×22，用 currentColor）
  tab: true,                    // 出现在底部标签栏
  stores: ['meals', 'foods', 'mealTemplates'], // 本模块负责写入的表（用于说明归属）

  // 1) 模块路由（第一个路由作为点击底部标签进入的首屏）
  routes: [
    {
      path: '/diet',
      title: '今日饮食',
      headerRight: (ctx) => ctx.ui.el('button', {
        className: 'icon-btn',
        onClick: () => ctx.navigate('/diet/trends'),
      }, '趋势'),
      render: async (el, ctx) => { /* 渲染首屏到 el */ },
    },
    {
      path: '/diet/foods',
      title: '食物库',
      backTo: '/diet',          // 二级页面左上角自动出现「‹ 返回」按钮（默认也会回退到本模块首屏）
      render: async (el, ctx) => { /* 渲染子页面 */ },
    },
    {
      path: '/diet/day/:date',  // 支持 :param 动态参数，通过 ctx.params.date 读取
      title: '单日明细',
      backTo: '/diet/trends',
      render: async (el, ctx) => {
        const targetDate = ctx.params.date; // 如 '2026-11-25'
      },
    },
  ],

  // 2) 贡献给「今日」首页的摘要卡片（可选）
  todayCards: async (ctx) => [
    {
      title: '今日蛋白质',
      subtitle: '可选副标题',
      priority: 20,             // 数字越小越靠前（框架日期卡为 1，备份提醒卡为 5；建议模块用 10–60）
      render: async (el, ctx) => {
        // 往卡片内容容器 el 中追加节点
      },
    },
  ],

  // 3) 贡献给「设置」页的专属设置分组（可选，见第 6 节详解）
  settingsSections: [
    {
      id: 'diet-targets',
      title: '饮食目标与显示',
      description: '设置每日蛋白质目标区间与营养素显示项',
      fields: [
        { key: 'diet.proteinMin', label: '蛋白目标下限', type: 'number', unit: 'g', placeholder: '如 110' },
        { key: 'diet.proteinMax', label: '蛋白目标上限', type: 'number', unit: 'g', placeholder: '如 145' },
        { key: 'diet.kcalTarget', label: '热量参考值', type: 'number', unit: 'kcal', placeholder: '如 2000' },
        { key: 'diet.showMacros', label: '显示碳水与脂肪进度条', type: 'switch', defaultValue: true },
      ],
    },
  ],
};
```

---

## 3. `ctx` 上下文对象完整说明

每次执行 `route.render(el, ctx)`、`todayCards(ctx)`、`settingsSections[].render(el, ctx)` 时，框架传入的 `ctx` 包含以下属性：

| 属性 | 说明 |
|---|---|
| `ctx.db` | IndexedDB Promise 封装（详见第 4 节） |
| `ctx.settings` | 键值设置读写助手：`get(key, defaultVal)`、`set(key, val)`、`getAll()`、`remove(key)` |
| `ctx.ui` | 通用移动端组件库（详见第 7 节） |
| `ctx.charts` | 纯 SVG 图表：`lineChart`、`barChart`、`ring`（详见第 8 节） |
| `ctx.ai` | AI 桥接工具：`copyPrompt`、`parseReply`、`openSheet`（详见第 9 节） |
| `ctx.date` | 本地时区日期工具（详见第 5 节） |
| `ctx.ids` | ID 生成工具：`ctx.ids.uid('meal')`、`ctx.ids.shortId()` |
| `ctx.navigate(path, opts)` | 路由跳转，如 `ctx.navigate('/diet/foods')`；传 `{ replace: true }` 可原地重绘当前页 |
| `ctx.toast(msg, opts)` | 底部轻提示，如 `ctx.toast('已记录')` |
| `ctx.params` | 当前动态路由参数对象，如 `/career/app/:id` 下 `ctx.params.id` |
| `ctx.query` | 当前 URL 查询参数对象，如 `#/career?tab=active` 下 `ctx.query.tab` |
| `ctx.path` | 当前规范化路由路径，如 `'/diet/foods'` |

---

## 4. 数据层（`ctx.db`）与全局 19 张数据表（v2 新增 planPacks、measurements、sidePosts）

所有表和索引已在 `src/core/schema.js` 一次性建好，**每条记录写入时框架会自动维护 `id`（若未传）、`createdAt`、`updatedAt`（ISO 字符串）**。

### 4.1 全局数据表与索引清单

| 表名 | 主键 | 已声明索引 | 归属模块与用途 |
|---|---|---|---|
| `settings` | `key` | – | 框架与各模块设置（优先用 `ctx.settings` 读写） |
| `foods` | `id` | `name` | 饮食：食物库 |
| `meals` | `id` | `date` | 饮食：每条饮食记录（`date` 统一存 `'YYYY-MM-DD'`） |
| `mealTemplates` | `id` | `name` | 饮食：常用饮食组合 |
| `bodyMetrics` | `id` | `date` | 身体：体重、体脂率、骨骼肌、内脏脂肪、腰围等 |
| `supplements` | `id` | – | 身体：补剂清单与服用规则 |
| `supplementLogs` | `id` | `date` | 身体：补剂打勾记录 |
| `trainingDays` | `id` | `date` | 身体：训练日标记 |
| `sleepLogs` | `id` | `date` | 身体：睡眠记录 |
| `applications` | `id` | `status`, `nextFollowUp` | 求职：投递记录 |
| `companies` | `id` | `name` | 求职：公司库 |
| `jdReports` | `id` | `applicationId` | 求职：JD 分析结果 |
| `focusSessions` | `id` | `date` | 成长：启动/专注记录 |
| `decisions` | `id` | `createdAt` | 成长：决策日志 |
| `reviews` | `id` | `periodEnd` | 成长：周复盘 / 21 天复盘 |
| `notes` | `id` | `createdAt` | 成长：随手记 |

### 4.2 `ctx.db` 常用方法示例

```js
// 1. 新增或更新单条记录（不传 id 自动生成；传已有 id 则更新并保留原 createdAt）
const saved = await ctx.db.put('meals', {
  date: ctx.date.todayKey(),
  mealType: 'lunch',
  name: '香煎鸡胸肉',
  grams: 150,
  protein: 46,
  kcal: 248,
});

// 2. 批量写入（单事务，适合预置常见食物或批量导入公司库）
await ctx.db.putMany('foods', presetFoods);

// 3. 按主键读取 / 删除 / 统计数量
const item = await ctx.db.get('applications', appId);
await ctx.db.delete('meals', mealId);
const count = await ctx.db.count('foods');

// 4. 按索引精确查询（例如查今天的所有饮食记录）
const todayMeals = await ctx.db.getByIndex('meals', 'date', ctx.date.todayKey());

// 5. 高级查询 query（支持索引等值 value、闭区间 lower/upper、filter、sort、desc、limit）
const recentMeals = await ctx.db.query('meals', {
  index: 'date',
  lower: ctx.date.addDays(ctx.date.todayKey(), -6),
  upper: ctx.date.todayKey(),
  sort: 'createdAt',
  desc: true,
});

// 6. 读取整表
const allSupplements = await ctx.db.getAll('supplements');
```

---

## 5. 本地日期工具（`ctx.date`）

所有按天归档的字段（`date`、`nextFollowUp`、`periodEnd` 等）统一使用设备本地时区的 `'YYYY-MM-DD'` 字符串。**切勿自行使用 `new Date().toISOString().slice(0, 10)`**（UTC 时区会导致北京时间早 8 点前算作昨天）。

```js
const today = ctx.date.todayKey();                  // '2026-11-25'（本地时区）
const nextWeek = ctx.date.addDays(today, 7);        // '2026-12-02'（加减天数，安全跨月跨年）
const diff = ctx.date.diffDays('2026-11-25', '2026-11-20'); // 5（A - B 自然日差）
const last7 = ctx.date.recentDateKeys(7, today);    // ['2026-11-19', ..., '2026-11-25']（从旧到新）
const wkIdx = ctx.date.weekdayIndex(today);         // 1..7（周一=1，周日=7）
const wkName = ctx.date.weekdayLabel(today);        // '周三'
const monday = ctx.date.startOfWeekKey(today);      // 本周周一的 'YYYY-MM-DD'
const cnStr = ctx.date.formatDateCN(today);         // '11月25日 周三'
const relStr = ctx.date.formatRelativeDays(nextWeek, today); // '7 天后'
const valid = ctx.date.isValidDateKey('2026-02-29');// false
const iso = ctx.date.nowISO();                      // 当前时间 ISO 字符串
```

也可在你的纯逻辑模块中直接 `import * as dateUtils from '../../core/date.js'` 以便在 `node --test` 中测试。

---

## 6. 注册设置分组（`settingsSections`）与读写设置（`ctx.settings`）

所有模块设置统一保存在 `settings` 表，键名必须加模块前缀（如 `'diet.proteinMin'`、`'body.openGymUrl'`、`'career.resumeText'`、`'growth.reviewDays'`）。

- **读取设置**：`const minP = await ctx.settings.get('diet.proteinMin', null);`
- **写入设置**：`await ctx.settings.set('diet.proteinMin', 120);`

### 方式 A：声明式字段（简单设置推荐）
在模块导出对象的 `settingsSections` 数组中配置 `fields`，设置页会自动生成表单并在修改时保存：
- 支持 `type`: `'text'` | `'number'` | `'date'` | `'time'` | `'select'`（配 `options: [{ value, label }]`）| `'textarea'`（配 `rows`）| `'switch'`。

### 方式 B：自定义渲染（适合复杂交互，如身体模块的一周 7 天分化计划）
```js
settingsSections: [
  {
    id: 'body-split',
    title: '训练与补剂设置',
    description: '配置每周分化计划与 OpenGym 跳转链接',
    render: async (containerEl, ctx) => {
      // 使用 ctx.ui 在 containerEl 内自由构建控件并调用 ctx.settings.set(...)
    },
  },
]
```

---

## 7. 通用组件库（`ctx.ui`）

所有组件已自动适配浅色/深色模式与 `≥ 44px` 触控尺寸：

```js
const { el, button, badge, card, listItem, field, stepper, segmented,
        progressBar, progressRing, emptyState, openSheet, confirmDialog, toast } = ctx.ui;

// 1. 安全创建 DOM（文本自动转义防 XSS）
const box = el('div', { className: 'stack-md' }, el('p', { className: 'text-sm text-muted' }, '提示文字'));

// 2. 按钮（variant: 'primary' | 'secondary' | 'ghost' | 'danger'）
const addBtn = button({ text: '＋ 记一笔', variant: 'primary', block: true, onClick: () => {} });

// 3. 卡片
const myCard = card({
  title: '今日概览',
  subtitle: '副标题',
  extra: badge('进行中', 'primary'), // tone: 'default'|'primary'|'success'|'warning'|'danger'|'info'
  children: [box, addBtn],
});

// 4. 列表项
const row = listItem({
  title: '某科技公司 · Java 后端实习',
  subtitle: '下次跟进：2026-11-28',
  badgeText: '一面',
  badgeTone: 'info',
  chevron: true,
  onClick: () => ctx.navigate('/career/app/123'),
});

// 5. 表单字段（返回 { el, input, getValue, setValue, setError }）
const weightInput = field({ label: '今日体重', type: 'number', step: '0.1', unit: 'kg', placeholder: '如 70.5' });
// 读取值：weightInput.getValue()；显示校验错误：weightInput.setError('请输入合理体重')

// 6. 数字步进器（返回 { el, getValue, setValue }）
const portionStepper = stepper({ label: '份量', value: 100, min: 10, max: 2000, step: 10, unit: 'g' });

// 7. 分段控件
const seg = segmented({
  value: '7',
  options: [{ value: '7', label: '近 7 天' }, { value: '30', label: '近 30 天' }],
  onChange: (val) => { /* 切换逻辑 */ },
});

// 8. 进度条（status: 'normal' | 'low'(黄) | 'ok'(绿) | 'high'(蓝)）
const bar = progressBar({ label: '热量', value: 1450, max: 2000, rightText: '1450 / 2000 kcal', status: 'ok' });

// 9. 底部弹出面板 Sheet（返回 { close, bodyEl, panelEl }）
const sheet = openSheet({ title: '快速记录', content: myFormNode });

// 10. 二次确认框（返回 Promise<boolean>）
const ok = await confirmDialog({ title: '删除这条记录？', message: '删除后不可恢复。', danger: true });

// 11. 空状态
const empty = emptyState({ title: '今天还没记录', description: '随手记一笔即可', actionText: '记一笔', onAction: () => {} });
```

### 常用布局 CSS 工具类（见 `src/ui/styles.css`）
- 纵向间距栈：`.stack-xs` (6px)、`.stack-sm` (8px)、`.stack-md` (12px)、`.stack-lg` (16px)
- 横向两端对齐：`.row-between`；自动换行横排：`.row-wrap`
- 文本样式：`.text-sm`、`.text-xs`、`.text-lg`、`.text-muted`、`.text-secondary`、`.font-semibold`
- 颜色变量：`var(--bg-surface)`、`var(--bg-subtle)`、`var(--text-main)`、`var(--border-subtle)`、`var(--color-primary)`、`var(--color-success)`、`var(--color-warning)`、`var(--color-danger)`、`var(--color-info)`

---

## 8. 纯 SVG 图表（`ctx.charts`）

```js
// 1. 进度环（传 targetRange: [下限, 上限] 时自动三色切换：低于下限黄、区间内绿、超出上限蓝）
ctx.charts.ring(ringHostEl, 95, 140, {
  targetRange: [110, 140],
  unit: 'g',
  label: '95g',
  sublabel: '目标 110–140g',
});

// 2. 折线图（支持叠加 7 日均线 secondaryPoints 与目标线 targetValue / 目标区间 targetRange）
ctx.charts.lineChart(
  chartHostEl,
  [
    { label: '11-19', value: 71.4 },
    { label: '11-20', value: 71.1 },
    { label: '11-21', value: 70.9 },
  ],
  {
    secondaryPoints: [{ value: 71.4 }, { value: 71.25 }, { value: 71.13 }], // 叠加移动平均线
    targetValue: 68.0,
    targetLabel: '目标 68kg',
  }
);

// 3. 柱状图（支持目标区间色带 targetRange 与点击某天柱子回调 onBarClick）
ctx.charts.barChart(
  barHostEl,
  [
    { label: '19日', value: 92, date: '2026-11-19' },
    { label: '20日', value: 128, date: '2026-11-20' },
  ],
  {
    targetRange: [110, 140],
    onBarClick: (bar) => ctx.navigate(`/diet/day/${bar.date}`),
  }
);
```

---

## 9. AI 桥接工具（`ctx.ai`）

手机端不接 API Key，统一采用「生成提示词 → 复制到 ChatGPT / Gemini → 粘贴回复 → 校验预览 → 入库」流程。

### 9.1 一键打开通用 AI 桥接面板 `ctx.ai.openSheet(opts)`

```js
ctx.ai.openSheet({
  title: '拍照估算营养',
  description: '复制提示词后在 ChatGPT 附餐食照片发送，再把回复粘贴回来。',
  prompt: '请根据照片估算每样食物，只返回 JSON 数组：[{"name":"","grams":0,"kcal":0,"protein":0,"carbs":0,"fat":0,"confidence":0.8,"note":""}] ...',

  // 支持声明式 Schema 或自定义函数 (data) => ({ ok, errors, warnings, data })
  validator: {
    type: 'array',
    minItems: 1,
    items: {
      type: 'object',
      required: ['name', 'grams', 'kcal', 'protein'],
      properties: {
        name: { type: 'string', label: '食物名称', nonEmpty: true },
        grams: { type: 'number', label: '克数', min: 1, max: 5000 },
        kcal: { type: 'number', label: '热量', min: 0, max: 5000 },
        protein: { type: 'number', label: '蛋白质', min: 0, max: 500, warnMax: 200 }, // >200g 自动产生黄色核对警告
        confidence: { type: 'number', label: '置信度', min: 0, max: 1 },
      },
    },
  },

  // 可选：自定义可编辑预览（不传则使用内置键值卡片预览）
  renderPreview: (data, previewEl, updateData) => {
    // 渲染可修改列表，用户改动某项后调用 updateData(modifiedArray)
  },

  confirmText: '确认记入今日饮食',
  onConfirm: async (validatedData, rawText) => {
    // 写入 ctx.db 即可，面板会自动关闭
  },
});
```

### 9.2 只复制模式与纯文本保存模式
- **仅复制提示词（无需粘贴回复，如成长模块「让反方挑刺」）**：传 `copyOnly: true`（或直接调用 `await ctx.ai.copyPrompt(promptText)`，剪贴板失败时会自动弹出长按全选框）。
- **粘贴纯文本回复（无需 JSON，如成长模块保存复盘对话结果）**：传 `rawText: true`，`onConfirm(text)` 直接收到非空纯文本字符串。
- **纯函数单元测试**：可在模块测试中直接 `import { parseReply } from '../../core/ai-bridge.js'` 测试你的 `validator` 校验逻辑。

---

## 10. 单元测试与自检要求

1. 将模块内的纯逻辑（换算、均值、频率判定、流转规则、自定义 AI 校验器等）独立放在 `src/modules/<id>/logic.js`（不要耦合 `document` / `window`）。
2. 在模块内或 `tests/` 下编写 `*.test.mjs`，使用 Node 内置测试运行器执行：
   ```powershell
   node --test src/modules/<id>/
   ```
3. 改完代码要运行 `node scripts/gen-precache.mjs`。
4. 按你对应任务文档中的「验收清单」逐项验证，并在任务指定路径写入 `VERIFY.md`。
