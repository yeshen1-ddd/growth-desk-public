# 成长台设计系统

今日页回答「今天还差什么」，模块首页承载具体记录，设置页承载低频配置。不要通过增加打卡、连胜或空卡片来填满首页。界面只用本机字体与图标，离线也应完整可用。

当前方向是 **v3「日课表」**（任务 53a 定稿）。先讲方向，再给「铺开清单」（其余页面逐页怎么改），最后是令牌、组件与外壳约定速查。样板与对照：

- 样板页：今日页 `src/modules/today/index.js`；顶栏与底栏 `src/app.js` + `src/ui/styles.css` 第 4 节；训练行与补剂打勾 `src/modules/body/index.js`（`buildTrainingGlance`、`createSupplementChip`）。
- 公共件：`src/ui/components.js` 的 `statusMark / statusRow / ledger`，`button` 的 `tinted / compact / href`；`styles.css` 6.19–6.21 与 7.1b。
- 前后对照：`verify/final-design/before-*.png` 与 `after-*.png`（今日：待训练 / 已练完 / 休息日；底栏；/gym/ 首屏；各浅深色），截图脚本 `verify/final-design/capture.py`。

## 设计方向 v3「日课表」

### 1. 气质

**每天翻开的一页课表：平、静、可数。** 每页先给结论（还差几件、到了多少），再给一个马上能做的动作；其余信息退到灰色小字。

- 像：iOS 自带的「提醒事项」「健康」摘要，纸质课表。一行一件事，左边一个圈，科目一列竖着对齐。
- 不像：数据仪表盘（满屏卡片和彩色指标）、游戏化（连胜、徽章、彩带）、营销页（渐变、插画、口号）。
- 自检三问：① 截一张首屏，3 秒内能说出这一页的结论吗？② 每个区域只有一个实心主按钮吗？③ 截图转成灰度后，状态还能从文字读出来吗？

| 要 | 不要 |
| --- | --- |
| 底色分层（灰页面 + 白 / #1c1c1e 表面），卡片是平的 | 卡片阴影、卡片套卡片、彩色描边框 |
| 一行一个结论，数字等宽并带单位 | 同一块里并排五六个指标和进度条 |
| 颜色只表示「可点 / 完成 / 到期 / 出错」 | 装饰色块、渐变、按模块分配主题色 |
| 动作就近：行尾一个胶囊按钮 | 页面底部堆一排灰色大按钮 |
| 就地反馈：圈变绿勾、数字跟着变 | 成功弹窗、满屏动画、emoji |

### 2. 配色

#### 2.1 两套色板

值以 `styles.css` 第 1、2 节为准，模块只引用变量名，不自己判断深浅色。

| 角色 | 令牌 | 浅色 | 深色 | 用在哪 |
| --- | --- | --- | --- | --- |
| 页面 | `--bg-page` | #f2f2f7 | #000000 | 页面底色 |
| 表面 | `--bg-surface` | #ffffff | #1c1c1e | 卡片、清单、列表分组 |
| 表面内小块 | `--bg-subtle` | #ebebf0 | #2c2c2e | 输入框、次按钮、分段轨道 |
| 弹层 | `--bg-elevated` | #ffffff | #1c1c1e | Sheet、确认框 |
| 主文字 | `--text-main` | #1c1c1e | #f5f5f7 | 标题、数值、正文 |
| 次文字 | `--text-secondary` | #45474f | #c7c7cc | 栏目名、说明正文 |
| 弱文字 | `--text-muted` | #62646c | #9d9da5 | 13px 说明、分组标题（仍 ≥ 4.5:1） |
| 装饰图标 | `--icon-muted` | #a1a3aa | #6c6c72 | 行尾箭头等，不用于文字 |
| 墨水蓝（文字） | `--color-primary` | #2b4bcf | #8fa5ff | 可点文字、选中、链接、tinted 按钮字 |
| 墨水蓝（实心） | `--color-primary-fill` | #2b4bcf | #3d5ae0 | 实心主按钮（配 `--text-on-primary` 白字）、进度弧 |
| 完成绿 | `--color-success` / `-fill` | #1f7a35 / #248a3d | #30d158 | 只表示「做完了」 |
| 留意橙 | `--color-warning` / `-fill` | #9a4c00 / #c26500 | #ff9f0a | 到期、过期、需要处理 |
| 红 | `--color-danger` | #c4261d | #ff6961 | 只给删除与错误 |
| 信息青 | `--color-info` | #0b6aa0 | #64c8f0 | 中性提示，少用 |

另有 `-soft`（半透明浅底）、`--badge-*-bg`（不透明徽标底）、`--mark-*`（状态圈）、`--text-on-success`（完成实心上的字：浅色白、深色**黑**）、`--text-inverse`（与正文反相）。

#### 2.2 用色规则

1. 颜色只说四件事：墨水蓝 = 可点 / 选中 / 进行中；绿 = 完成；橙 = 到期 / 需处理；红 = 删除 / 出错。其余一律灰阶。
2. 一个状态 = 一个词 + 一个颜色，词不能省（「已完成」「过期 3 天」），颜色不是唯一线索。
3. 文字用不带 `-fill` 的令牌；`-fill` 只给实心面积和图形，实心上的字用对应的 `--text-on-*`。
4. 不新增颜色：模块样式里不写十六进制、`rgb()`、渐变、`!important`；图表走 `ctx.charts` 的默认配色。（`diet/vision.js` 里 canvas 的白底是图片处理，不是界面配色，不要动。）
5. 不按模块分配主题色：饮食、身体、求职、成长共用一套墨水蓝。
6. 成长台没有绿色按钮：「开始训练」也是墨水蓝实心，点进 /gym/ 后由 openGym 的绿接手。

#### 2.3 与 openGym 的关系

openGym 在同源 `/gym/` 整页运行，不归成长台改。它的深色：页面 #000、次级底 #0e0e10、卡片 #1c1c1e、二级卡片 #2c2c2e、文字白，强调色绿 #30d158（浅色 #34c759）；浏览器顶栏色与启动色 #0c0e12。

- **底色同层**：成长台深色的页面 / 表面 / 小块三层与它同值（#000 / #1c1c1e / #2c2c2e），浅色页面也与它的浅色同为 #f2f2f7。从底栏「训练」进出，背景不跳色。
- **绿色分工**：openGym 拿绿做强调；成长台把绿收窄成「完成」专用。今日页「Leg Day 已练完」的绿勾和 openGym 里练完的绿是同一族，动作色则用墨水蓝，两边不抢。
- **#0c0e12**：只留在 openGym 自己的 `theme-color` 和 manifest。成长台 theme-color 用 #f2f2f7 / #000000，与自己的顶栏一致（三处同步：`index.html` 两个 meta、`manifest.webmanifest`、`app.js` 的 `THEME_COLORS`）。#000 与 #0c0e12 在状态栏上肉眼难辨，不追这个值。
- **返回胶囊**：/gym/ 左上角「成长台」胶囊由 `scripts/patch-gym.mjs` 注入（第 2 版，`data-v="2"`）：底色用 openGym 的 `--surface`，箭头和文字用 `--label`，和它的齿轮按钮同一种做法，随它的深浅色变。openGym 其他文件一律不动。

### 3. 字体层级

系统字体（`--font-sans`，苹方优先），不引入网络字体。中文正文行高 1.55，标题与数值 1.3–1.4。数字一律等宽（`.tabular` 或 `font-variant-numeric: tabular-nums`）。

| 层级 | 字号令牌 | 字重 | 用在哪 | 每页 |
| --- | --- | --- | --- | --- |
| 结论句 | 28 `--fs-large` | 700 | 今日「还差 3 件」 | 只在今日页 |
| 主数值 | 24 `--fs-display` | 700 | 模块首页结论块的主数字（`28 / 110 g`、`78.4 kg`） | 最多 1 处 |
| 统计数字 | 20 `--fs-title` | 600 | 统计页、趋势页的关键数 | 少量 |
| 顶栏 / 弹层标题 | 17 `--fs-headline` | 600 | 外壳与 Sheet 自带 | — |
| 正文 / 状态值 | 16 `--fs-body` | 400；清单状态值、卡片标题 600 | 正文、输入框（≥ 16 防 iOS 放大） | — |
| 列表标题 / 按钮 | 15 `--fs-callout` | 列表 500，按钮 600 | `listItem` 标题、按钮 | — |
| 标签 / 次正文 | 14 `--fs-subhead` | 500 | 表单标签、分段控件、打勾胶囊 | — |
| 说明 | 13 `--fs-footnote` | 400；分组标题、栏目名 600 | 副标题、清单说明、分组小标题 | — |
| 最小字 | 12 `--fs-caption` | 600（徽标） | 徽标、图例 | — |
| 底栏文字 | 11px | 500，选中 600 | 只给标签栏 | — |

- 不用字号以外的手段强调（全大写、加字距、斜体、下划线）。
- 数字和单位之间空一格：`78.4 kg`、`25 分钟`；分数写 `28 / 110 g`；范围用短横 `110–140 g`；说明里的分段用 ` · `（前后各一个空格，清单行会按它整段换行）。

### 4. 间距与圆角

- 4px 网格：`--space-2xs…3xl` = 4 / 6 / 8 / 12 / 16 / 20 / 24 / 32。
- 页边 16px 由外壳给，模块不再加左右边距；页面块与块之间 12–16px（`.stack-md` / `.stack-lg`）；分组小标题与它的表面之间 6px。
- 表面内边距 16px，卡片内元素间距 12px；清单行、列表行最小高 56px（`--row-min`），左缩进 16px，行间 1px `--border-subtle` 分隔线（最后一行下不画）。
- 触控 ≥ 44×44px（`--touch-min`），包括行尾胶囊、图标按钮、打勾胶囊、目录 chip。
- 圆角由外向内递减：卡片 / 清单 16（`--radius-lg`）→ 按钮、提示框、分段控件 12（`-md`）→ 输入框、可点行、表面内小块 10（`-sm`）→ 小块 6（`-xs`）；行尾动作、徽标、打勾胶囊用胶囊形（`-pill`）；Sheet 顶角 22（`-xl`）。
- 阴影：卡片和清单**没有**阴影（`--shadow-card: none`），靠底色分层加 1px `--border-card` 细边；阴影只给浮层（分段选中块、Sheet、确认框、Toast）。

### 5. 组件规则

#### 5.1 清单（`ui.ledger` + `ui.statusRow`）：v3 的核心

用于「这一项做没做、到了多少」：今日页主清单，以及模块首页的待办摘要（今天要吃、今天要处理、到期决策）。

```
┌───────────────────────────────────────────────┐
│ ◯  训练  Leg Day                   [开始训练] │  标记 24 · 栏目 2 字 · 状态值 16/600 · 行尾胶囊
│          本周已练 2 次 · 体重 78.4 kg          │  说明 13 muted，≤ 2 行，按「 · 」整段换行
├───────────────────────────────────────────────┤
│ ✔  蛋白  112 / 110 g                         › │  没有动作、整行可点：自动出现右箭头
└───────────────────────────────────────────────┘
```

- `state`：`todo` 未完成（墨水蓝进度弧，`progress` 0–1）、`done` 完成（绿底勾）、`alert` 到期 / 过期 / 需处理（橙圈叹号，状态值变橙）、`rest` 今天不用（灰虚线圈加横线）、`idle` 选做（灰虚线圈）。
- `label` 固定两个字（训练、蛋白、补剂、求职、专注、决策、备份），是竖着扫的那一列；长名字放进状态值。
- `value` 是结论不是标题：`Leg Day`、`28 / 110 g`、`2 家待跟进`、`今天休息`。
- `detail` 是字符串或最多两项的数组（一项一行），用 ` · ` 分段。
- 每行最多一个动作。实心 `primary` 只给「现在就该做」的那一件（如训练未完成的「开始训练」），其余用 `tinted`；没有动作但整行可进的，传 `onOpen` 或 `href`，右箭头自动出现。不要让行尾动作和整行去同一个地方。
- `panel` 放行下明细（如补剂逐项打勾），与栏目列左对齐；明细变化后调用返回的 `update(patch)` 回写本行。
- 读屏：状态圈是装饰，状态词由 `stateText` 读出（默认：未完成 / 已完成 / 需要处理 / 今天不用）。
- 带小标题的清单：`ui.ledger(rows, { title: '提醒' })`。
- 今日页的 `glance` 里 `path`、`action.path` 由今日页换成 `ctx.navigate`；模块页直接用 `statusRow` 时自己传 `onOpen: () => ctx.navigate(path)`。

#### 5.2 卡片（`ui.card`）

放「一个主题」的表单或记录：睡眠记录、体成分、编辑投递信息。

- 卡片标题 16/600 写在卡片里；同一组有多张卡时，组名用 `ui.section({ title })`（卡片外 13/600 muted）。不要让卡片标题和分组标题说同一件事。
- 卡片里不放卡片；需要分隔用 `.gd-divider-top` 或 `.stack-*`。
- 卡片右上角最多一个直达链接（`.gd-card-link`，如「管理 ›」）。
- 卡片底部（`footer`）最多一个实心主按钮，次动作用 `ghost` 或 `tinted`。

#### 5.3 列表行（`ui.listItem`）

记录列表与二级入口：餐次条目、投递、公司、随手记、设置项。

- 标题 15/500，副标题 13 muted；右侧放数值（等宽）或一个徽标；整行可点时 `chevron: true`，行内不再放按钮。
- 一串记录放在同一张表面里，不要每条一张卡。
- 「去别的页」（食物库与组合、饮食趋势、公司库、统计、旧版记录）放页面底部「更多」分组，用 listItem，**不用**并排的灰色大按钮。

#### 5.4 按钮（`ui.button`）

| variant | 外观 | 用在 |
| --- | --- | --- |
| `primary` | 墨水蓝实心白字 | 区域里唯一最重要的动作（记一笔、保存、开始专注） |
| `tinted` | 浅墨水蓝底、蓝字 | 次一级的正向动作、清单行尾动作（记一笔、去备份） |
| `secondary` | 灰底黑字 | 中性动作（取消、复制、导出） |
| `ghost` | 透明蓝字 | 低频、文字型动作（编辑、清空筛选） |
| `danger` | 浅红底红字 | 删除、清空，配 `ui.confirmDialog({ danger: true })` |

- `size: 'compact'`：胶囊形，宽度随文字，高度仍 44px，用于行尾和卡片右侧；`block: true` 通栏，只给页面主动作或 Sheet 底部。
- `href`：要离开单页应用的跳转（如 `GYM_URL`，即 `/gym/`），渲染成链接，不要在 `onClick` 里改 `location`。
- 文案动词开头，2–5 个字（记一笔、开始训练、查看训练、去备份、新增补剂），不写「点击」「请」。
- 纯图标按钮必须有 `ariaLabel`；不用 emoji 或字符当图标。已有的「＋ 记一笔」「＋ 新增投递」文字可以保留，新按钮不再加「＋」。

#### 5.5 徽标（`ui.badge(text, tone)`）

徽标说「状态」，不说「数量」。12/600、胶囊形、不透明底。

| tone | 只用于 |
| --- | --- |
| `warning` | 到期、过期、今天要跟进、待回填 |
| `success` | 已完成、已吃、拿到 offer、已回填 |
| `primary` | 进行中的阶段（已投递、笔试、面试中）、当前选中 |
| `danger` | 失败、出错（「被拒」不算出错） |
| `default`（灰） | 已结束（被拒、放弃、归档）、未配置、参考值 |
| `info` | 中性提示，尽量不用 |

- 同一含义全站同色：「过期」和「今天」都是要跟进，都用 `warning`。
- 「1 项」「3 条」这类数量不做徽标，放进副标题或干脆删掉（列表本身看得出数量）。
- 一行最多一个徽标。

#### 5.6 状态圈与打勾胶囊

- `ui.statusMark({ state, progress })` 返回 `{ el, set }`：24px 圈，用在清单行，也可以单独放在「做没做」列表行的左侧（如身体页的今天要吃）。不要再用文字「✓」配 `color: transparent` 画勾。
- 打勾胶囊（`.gd-check-chips` 里放 `.gd-check-chip`）：清单明细里一项一项打勾（如补剂）。44px 高；未勾 = 描边空圈，已勾 = 浅绿底 + 绿圈勾（深色下是黑勾）；状态写在 `aria-pressed`，`aria-label` 写全（名字 + 时段 + 剂量）。结构照抄 `body/index.js` 的 `createSupplementChip`：

```js
const box = ui.el('span', { className: 'gd-check-chip-box', 'aria-hidden': 'true' });
box.insertAdjacentHTML('beforeend', CHECK_SVG); // 24 视框、线宽 3.2 的勾
const chip = ui.el('button', {
  type: 'button', className: 'gd-check-chip', 'aria-pressed': 'false', 'aria-label': '一水肌酸 早，5g',
}, box, ui.el('span', { className: 'gd-check-chip-text' }, '一水肌酸 ', ui.el('span', { className: 'gd-check-chip-sub' }, '早')));
```

#### 5.7 空状态（`ui.emptyState`）

- 一句说现状的标题（「今天还没有饮食记录」）+ 最多一句说明 + 一个马上能做的动作（`actionText` / `onAction`）。
- 放在卡片或列表里用 `compact: true`，替换列表本体，不另起一张卡。
- 不用插画、emoji、「暂无数据」「空空如也」。
- 整页还没数据时学今日页：抬头说「从记一笔开始」，下面是能直接开始的入口清单（`idle` 行 + `tinted` 动作），而不是一张大空卡。

#### 5.8 成功与失败反馈

1. **就地变化优先**：打勾后圈变绿勾（`markPop` 弹回 + 对勾描线），本行数值和今日「还差 N 件」同时滚动更新，不另弹 Toast。一件事做完的小 / 中 / 大庆祝（光晕、光点、暖光）只在今日页，同一件事一天一次，规则见 `outputs/design-explore/motion/MOTION.md` 第 4 节。
2. **Sheet 里保存**：关掉 Sheet 后 `ctx.toast('已记下')`，2–6 个字，不带感叹号；可撤销的写入给撤销（饮食的撤销条 `undoBar` 是样板）。
3. **删除 / 覆盖**：先 `confirmDialog({ danger: true })`，完成后 Toast「已删除」。
4. **失败**：字段旁 `field.setError('请输入体重')`（红边 + 原因 + 左右抖一下）；整块失败用 `ui.errorState` 给恢复动作；Toast 只说「保存失败，再试一次」这类短句。
5. 不要：成功对话框、满屏动画、循环动画、彩带、绿色通栏横幅、连胜提示。

#### 5.9 弹层与表单

- `ui.openSheet({ title, content, footer })`：标题 17/600、不超过 8 个字；右上 30px 灰圆关闭（热区 44）；底部一个 `primary` 通栏按钮，次动作放在它上方，用 ghost。
- 字段都有可见标签（14/500）；单位放 `unit`，提示放 `hint`（13 muted），不写进 placeholder。
- 一个 Sheet 里最多一个实心按钮；危险动作不和保存并排。
- 字段有规则（`validate`、必填、数字的 `min / max`）时，用户改到「填对了」，标签旁弹出 16px 小对勾；又不对了就收回。只在翻转时放。
- 写库按钮用 `ui.saveButton({ text })`，写库那一步包进 `await ui.saveMorph(btn, () => ctx.db.put(...))`：保存 → 转圈（至少 320ms）→ 绿底「已保存」→ 关弹层 → Toast。校验不过时不调它，失败时按钮自动回到可点。

### 6. 图标

- 线性图标：24×24 视框、`stroke="currentColor"`、线宽 1.9（底栏与标题）或 1.8–2（行内）、圆头圆角、不填充（完成圈的实心底除外）；颜色继承文字色。
- 尺寸：底栏 24、按钮里 18–20、行尾箭头 16（`--icon-muted`）。
- 底栏图标专用，不挪作他用：今日 = 日历加勾、饮食 = 刀叉、身体 = 心形加心率线、训练 = 哑铃、求职 = 公文包、成长 = 发芽。
- 不用 emoji、不用字符当图标（✓ ✗ ⚠ ★）；新图标直接写 SVG 字符串放在模块常量里，带 `aria-hidden="true"`。

### 7. 动效

动效实现在 `src/ui/motion.js`。

| 用途 | 时长 / 弹簧 | 缓动 | 例子 |
| --- | --- | --- | --- |
| 按压 | 按下 `--dur-instant` 90ms，松手 `SPRING.press` 回弹 | `--ease-standard` | 按面积分档：格子 0.98、行 0.985、按钮 0.96、保存 0.97、胶囊 0.97、分段 0.95、底栏 0.9、图标 0.88；暗面用 `.is-pressed::after` |
| 颜色 / 透明度 | `--dur-fast` 160ms | `--ease-standard` | 选中、打勾胶囊变色、顶栏分隔线出现、切标签新页淡入 |
| 层级 / 进度 | `--dur-base` 240ms、`--dur-slow` 420ms、`--dur-count` 720ms | `--ease-out` | 遮罩淡入、数字滚动、进度环增长 |
| 弹簧 | `SPRING.{press,pop,snappy,sheet,flip,smooth}` | 关键帧烘焙 | 完成圈 `markPop`（0.5 弹回 + 对勾描线）、Sheet 升起与拖动收起、底栏透镜、换页、训练格翻面 |

- 动效只做四件事：回应按压、表达状态变了、说明层级（进 / 出）、做完一件事时给一点分量（今日页三级庆祝，都不全屏、不循环、一天一次）。
- 换页：点格子 / 列表行 / 齿轮进下一级是 push（View Transitions，旧页左退淡出、新页从右滑入）；返回按钮、再点当前标签回首页是 pop（反向短推）；切标签时底栏透镜滑过去、新图标从 0.82 弹一下、新页只淡入 160ms；同一标签里分段子导航平级切换只淡入；刷新当前页（保存后重绘）不播。不支持 View Transitions 时旧页先退、新页再滑入。
- 只动 `transform` / `opacity`（含 `translate`、`scale`、`rotate`）；不做循环、呼吸、视差、骨架闪烁。
- 模块样式只引用时长令牌（第 8 节在「减少动态效果」下把它们归零，`?reduce=1` 同效）；JS 里的动画走 `motion.js`，它自己看 `reduced()`：位移、缩放、描线都直接落到终态，只留淡入淡出。

### 8. 顶栏与标签栏（已完成，供对照）

- 顶栏 44px + 顶部安全区，`--bg-header` 半透明加模糊，滚动后才出现底部分隔线（`.is-scrolled`）。标题 17/600 居中；左返回和右侧图标按钮都是 44px 热区、墨水蓝。
- 大标题页：路由声明 `largeTitle: true` 时，页面自己在顶部放大标题（今日页的日期和结论句），顶栏标题先隐藏，滚过 52px 再出现（`.is-past-title`）。**目前只有今日页使用**，铺开阶段不要给其他路由开。
- 标签栏 50px + 底部安全区，6 个标签：今日 / 饮食 / 身体 / 训练 / 求职 / 成长。图标 24，线宽 1.8（选中 2.2），文字 11px；未选 `--text-muted`，选中墨水蓝加粗，不加底色块。「训练」整页跳到 /gym/。设置从今日页右上角齿轮进入，不是标签。

### 9. 样板：今日页怎么读

- **抬头**（`.today-hero`）：一行小字写日期星期与问候，下面 28px 结论「还差 3 件」/「今天的事都做完了」/「今天没有待办」，打勾后实时变（`aria-live`）。
- **主清单**：各模块 `todayCards` 返回的 `glance` 按 `now → today` 和优先级排成一张清单；`todo`、`alert` 计入「还差」。
- **训练行**按 openGym 状态给入口：未完成 →「Leg Day」+ 实心「开始训练」；已练完 → 绿勾「Leg Day 已练完」+ tinted「查看训练」；休息日 → 灰圈「今天休息」，说明「下次 周四 D3 上肢胸背」，整行可点进 /gym/；读不到训练记录 →「暂时读不到训练记录」+「打开训练」。
- **补剂行**：「1 / 3」+ 行下打勾胶囊，全勾完变绿勾「今天的都吃了」。
- 清单之后是非清单卡片（随手记），最后是「提醒」小清单（备份），不计数。
- 完全没有数据时：抬头「从记一笔开始」+ 一张「挑一件最顺手的事」入口清单。

## 铺开清单（第二步照此执行）

### 0. 范围、顺序与边界

- 顺序：饮食 → 身体 → 求职 → 成长 → 设置 → 弹层 / Toast / 空态通查 → 全站复走。每做完一页：390×780 浅深色截图自查、跑全量测试，再做下一页；每页一个提交。
- **可以改**：各模块的渲染函数和模块样式注入函数（`diet/controls.js` 的 `ensureStyles`、`body/index.js` 的 `ensureBodyStyles`、`body/health-ui.js` 的 `ensureHealthStyles`、`career/views.js` 的 `ensureCareerStyles`、`growth/index.js` 的 `ensureGrowthStyles`），`settings/index.js` 的渲染；`logic.js` 里可以**新增**纯展示用的格式化函数（同时补测试）。
- **不要改**：数据结构、写库逻辑、路由路径、设置项键名、`?section=` 锚点 id（`backup`、`diet-targets`、`health` 等，今日页和别处会直达）；`src/core/*`；`gym/`、`gym-src/`、`scripts/patch-gym.mjs`；今日页 `today/index.js`（样板已定）；`styles.css` 第 1–2 节的令牌值；`components.js` 已有函数的参数与返回值。确实需要新的公共样式时，只在 `styles.css` 第 6 节末尾追加 `gd-` 前缀的新类，并在交付说明里列出。
- **测试**：业务断言（写库、跨午夜保护、只读 openGym、不写训练日）一律不改；只有纯展示断言（文案、结构）可以跟着改，并在提交说明里逐条写明。测试里的假 `ui` 缺哪个组件就补哪个桩，不改断言。

### 1. 每页通用规则

1. **结论块**：每个模块首页第一屏最上方放结论块（不是带标题的卡片）：13px 小字说范围（今天 / 本周），24/700 主数值或一句话，下一行 13 muted 说明。口径与今日页对应那一行**一致**，直接调用模块里已有的 glance 函数（见各页）。
2. **主动作唯一**：首屏只有一个实心 `primary`，紧跟结论块；同一区域的其他动作用 `tinted` / `ghost`。
3. **待办用清单**：有「做没做」的摘要（今天要吃、今天要处理、到期决策）用 `ui.ledger` + `ui.statusRow`，与今日页同一语法。
4. **记录用列表**：一条条记录用 `ui.listItem`，放在同一张表面里，不要每条一张卡。
5. **二级入口收到底部**：「去别的页」放页面底部「更多」分组的 listItem（chevron），不用灰色大按钮。
6. **分组标题**：页面内分组用 `ui.section({ title })`（卡片外 13/600 muted）；卡片标题只在卡片本身是一个表单或主题时用。
7. **徽标统一**：按 5.5 的 tone 表；数量不做徽标；一行最多一个。
8. **数字**：等宽，单位前空格，分数 ` / `，范围 `–`。
9. **空态**：按 5.7，一句话 + 一个动作。
10. **只用令牌**：模块样式里不出现十六进制、渐变、阴影（浮层除外）、像素字号（用 `--fs-*`）、固定时长（用 `--dur-*`）、`!important`、内联 `style`。
11. **可达性**：触控 ≥ 44px；文字对比 ≥ 4.5:1（24px 以上，或 19px 以上粗体，≥ 3:1）；390px 宽不横向滚动；浅深色都要看；减少动态效果下没有位移动画；安全区由外壳处理，模块不要再加底部留白。
12. **文案**：说结论不说过程（「还差 82 g」而不是「蛋白质摄入不足」）；按钮动词开头、2–5 个字。

### 2. 饮食

| 页面 | 现状（见改版前走查） | 改成 |
| --- | --- | --- |
| `/diet` 今日饮食、`/diet/day/:date` 单日（同一个 `day()`） | 「每日摄入」卡里塞着圆环、目标、还差、热量条、三大营养素；下面「＋ 记一笔」和两个并排灰按钮；每餐一张卡并带「1项」徽标 | 见下方步骤 |
| `/diet/trends` 饮食趋势 | 图表卡 + 单日明细 | 顶部结论块（近 7 天有几天达标）；图表标题改用 `section`；单日明细用 listItem（日期、蛋白 g、达标徽标 success / warning） |
| `/diet/foods` 食物库与组合 | 分段 + 搜索 + 列表 | 结构不变；条目用 listItem（名称、每份营养 13 muted）；「没有匹配的食物」空态带「新建食物」动作 |
| 记一笔 Sheet（`entry.js`）、拍照识别（`vision.js`） | — | 按 5.9：底部一个通栏 primary；常吃食物用 listItem；识别结果逐项 listItem，可信度说明 13 muted；识别与写库流程不动 |
| 设置卡「饮食目标与显示」 | — | 只套 5.9 的表单规则 |

`/diet` 步骤：

1. 去掉「每日摄入」卡片标题，换成结论块：主数值和说明直接取 `todayProteinGlance(total, p.target)`（`diet/logic.js`）的 `value` / `detail`，与今日页蛋白行一字不差；没设目标时，说明后面跟 `gd-link-btn`「去设置目标 ›」。
2. 圆环保留（这一页的身份），放在结论块右侧，`size` 缩到 88–96，中间只写数字；热量和三大营养素降为结论块下面的 13px 次要文字，只有设了热量参考值才显示细进度条；`p.macros` 的分项说明照旧。
3. 「＋ 记一笔」是本页唯一的通栏 primary，紧跟结论块；日期条（前一天 / 今天）功能不变，换成更轻的样式（ghost 按钮夹着 15/600 的日期）。
4. 「食物库与组合」「饮食趋势」移到页面底部「更多」分组，两条 listItem + chevron。
5. 餐次：每餐一个 `section`（餐名），下面一张表面装该餐的 listItem（食物名、份量 13 muted、右侧蛋白 g）；餐小计放在分组标题那一行右侧；删掉「1项」徽标。
6. 撤销条留在顶部（这是成功反馈的样板）。

注意：`/diet/day/:date` 共用这段渲染、返回到趋势页，改一处两页都要截图看。

### 3. 身体

| 页面 | 现状 | 改成 |
| --- | --- | --- |
| `/body` 身体与训练 | 体重卡带灰色「去 openGym 记体重」；「今天要吃」卡（管理 ›、已完成 1/3 项、绿描边加删除线的行、时段徽标）；「今天的训练」卡（旧版记录 ›、计划 + 未完成徽标 + 灰按钮）；后面是睡眠、体成分、旧体重、设置 | 见下方步骤 |
| `/body/supplements` 补剂清单 | 新增补剂、今天要吃、全部补剂（开关） | 「新增补剂」唯一 primary 放顶部；「今天要吃」与 `/body` 同一个行组件；「全部补剂（N）」用 listItem（名称、剂量与规则 13 muted、右侧开关），整行 ≥ 44px；空态「还没有补剂清单」+「新增补剂」 |
| 健康导入 Sheet、`/settings/health-guide` 快捷指令说明（`health-ui.js`） | 长说明 | 正文 16/1.55，步骤用有序列表，路径与字段名用 `--font-mono` 13px 放在 `--bg-subtle` 小块（圆角 6）里；导入流程不动 |
| `/body/training` 旧版训练标记 | 只读历史 | 只套令牌，低优先级 |

`/body` 步骤：

1. 结论块：最新体重（只读，来自 openGym）24/700 `78.4 kg`，说明 `目标 77 kg · 本周已练 2 次`；迷你折线保持 `compact: true`。「去 openGym 记体重」改成 `tinted` + `compact` + `href: GYM_URL`，放在结论块右侧，不要灰色通栏按钮。体重**不能**在成长台录入，这条业务约束不变。
2. 「今天的训练」整张卡换成一行清单：`ui.ledger([ui.statusRow({ label: '训练', ...buildTrainingGlance(gym) }).el])`。直接用已导出的 `buildTrainingGlance`，三种状态的入口（开始训练 / 查看训练 / 休息日显示下次训练）与今日页完全一致。「旧版记录 ›」移到页面底部「更多」。
3. 「今天要吃」：保留逐行（这里要看得到剂量），改成 v3 行：左侧 24px `ui.statusMark`（未吃 `todo`、已吃 `done`），名称 15/500，下一行 13 muted「5g · 早」（时段并进说明，去掉时段徽标）；已吃时名称变 `--text-secondary`，**不**划线、**不**加绿描边和绿底；「已完成 1/3 项」改成卡片标题右侧的 `1 / 3`（等宽）。删掉旧的 `.body-supp-check`（文字 ✓ + `color: transparent`）。打勾逻辑（`toggleSupplementTaken`、`checkTodayAction` 跨午夜保护、`busy` 防连点、`aria-pressed`）原样保留。
4. 睡眠记录、体成分与围度：保留表单卡，每张一个 primary「保存」；「旧体重记录」（只读）移入「更多」，以 listItem 进入或默认收起。

注意：两页的「今天要吃」都由 `createSupplementCheckRow` 生成，改一次两页都要看；今日页的打勾胶囊 `createSupplementChip` 不要动。

### 4. 求职

| 页面 | 现状 | 改成 |
| --- | --- | --- |
| `/career` 求职首页（`/career/up` 只是二级页「返回」的跳转，没有界面） | 「今天要处理」卡和下面的「投递列表」重复列出到期项；三个按钮（＋ 新增投递 / 公司库 / 统计）；徽标颜色不统一（过期橙、今天蓝） | 见下方步骤 |
| `/career/new` 新增投递、编辑投递 | 表单 | 按 5.9；「保存」唯一 primary，粘贴 JD、AI 分析用 tinted |
| `/career/app/:id` 投递详情 | 信息、状态、JD 匹配、面试准备 | 顶部结论块（公司 24/700，下面岗位与当前阶段徽标、下次跟进日期）；状态切换用 `segmented`；信息用键值行（键 13 muted、值 15）；「面试准备」「JD 报告」是 listItem 入口 |
| `/career/app/:id/questions`、`/career/report/:id` | 长文本 | 正文 16/1.55，题目 15/600，要点用列表；AI 面板沿用 `.ai-status-box` |
| `/career/companies` 公司库、`/career/stats` 投递统计 | 列表 / 图表 | 公司用 listItem（名称、投递数）；统计页结论块（本周已投 N / 目标）+ 20px 统计数 + `ctx.charts` |

`/career` 步骤：

1. 结论块与今日页「求职」行同一口径：有到期 → `2 家待跟进`（`--color-warning` 字）；没有 → `今天不用跟进`。说明写本周进度（`本周已投 3 / 10 份`）；公司名只在今日页那一行里列，首页下方已经有「今天要处理」清单。`career/views.js` 里 `career-follow-ups` 的 glance 已经算好，抽成函数两处共用。
2. 「今天要处理」改成清单：每家一行 `statusRow`（`state: 'alert'`，`label` 用「过期」或「今天」两个字，`value` 是公司名，`detail` 是「岗位 · 过期 N 天」，`onOpen` 进详情）；行尾只放模块**已有**的动作，不新造按钮。
3. 「投递列表」保持完整（数据逻辑不变）：徽标一律写阶段；到期的条目在副标题最前面用橙字（`.career-due-text`）写「过期 N 天」或「今天」，不再重复整段跟进说明。
4. 「＋ 新增投递」是唯一 primary；「公司库」「统计」移到页面底部「更多」listItem。
5. 徽标按 5.5：已投递 / 笔试 / 面试中 = primary；offer = success；被拒 / 放弃 / 结束 = default。过期 / 今天跟进 = warning 色，在列表里是副标题橙字（第 3 步），不占徽标位。

注意：`views.js` 顶部的 `cardSection`、`go` 等小函数被很多页共用，改一处影响多页，逐页截图核对。

### 5. 成长

| 页面 | 现状 | 改成 |
| --- | --- | --- |
| `/growth` 启动器 | 子导航（启动器 / 决策● / 随手记 / 复盘）；三问启动器卡、接着做按钮、三个输入、专注时长 15 / 25 / 50、开始专注 | 见下方步骤 |
| 专注进行中（同页 `gw-timer-stage`） | 圆环计时、预计结束、分心记录 | 圆环用 `--mark-todo` 色；「预计 HH:MM 结束」13 muted；结束并记录类动作用 primary，「记一下分心」tinted，放弃用 ghost（确认逻辑照旧） |
| `/growth/notes` 随手记（`renderNotesPage`） | 行内表单 + 记录列表 | 表单在上，视觉与今日页随手记卡（`renderInlineQuickNote`，`gw-inline-form`）一致；记录用 listItem（内容 15，时间 13 muted） |
| `/growth/decisions` 决策 | 到期回填 + 列表 | 到期的放顶部清单（`alert` 行，与今日页「决策」行一致）；其余 listItem + 徽标（待回填 warning、已回填 success） |
| `/growth/reviews` 复盘 | 表单 + 历史 | 按 5.2 / 5.9 |

`/growth` 步骤：

1. 子导航 `gw-subnav` 保留四项，视觉对齐 `ui.segmented`（44px，选中块浅色白、深色灰）；到期小圆点用 `--color-warning-fill`、8px，并给读屏补文字（如「决策，有 2 条到期」）。
2. 结论块：今天专注了多少分钟，或「还没开始专注」，与今日页「专注」行同一口径。
3. 「接着做」从一堆按钮改成 listItem（「接着做：xxx」+ chevron）。
4. 三问的三个字段都有可见标签；「专注时长」用 `segmented`；「开始专注」是唯一的通栏 primary。

注意：`gw-task-quote`、`gw-kv-*`、`gw-material-preview`（限高）是模块类，改样式不改结构。

### 6. 设置 `/settings`

- 顶部目录 `.gd-jump-nav` 的 chip 44px 高；当前分组用 `--color-primary-soft` 底 + 墨水蓝字。
- 每组 `ui.section` 标题 + 每个主题一张卡；开关行整行 ≥ 44px（6.7）。
- 「未配置」用 `default` 灰徽标，「已配置」用 `success`；AI 识别的连接状态用 `ui.notice`。
- 「危险操作」放最后，按钮用 `danger`，不和普通保存并排，全部走 `confirmDialog({ danger: true })`。
- `?section=` 直达、目录跳转和各分组 id 不变（今日页「去备份」依赖 `backup`）。
- 页面很长（约 4700px）：不删设置项，只收紧，说明文字 13 muted 控制在一行，卡片间距 12px。

### 7. 弹层、Toast、空态通查

- 全站搜 `openSheet(`：标题短（≤ 8 字），底部一个 primary，危险动作单独确认。
- 全站搜 `toast(`：2–6 个字，统一用「已保存 / 已记下 / 已删除 / 已复制」，失败说「保存失败，再试一次」。
- 全站搜 `emptyState(`：按 5.7 改成一句话 + 一个动作。

### 8. openGym

不改 `gym/` 里的任何文件，不重新构建。返回胶囊已在 `patch-gym.mjs` 第 2 版完成；以后若要微调，改 `BACK_LINK_HTML`，把 `data-v` 加一、让 `find` 认上一版，重放补丁并跑 `tests/patch-gym.test.mjs`（含幂等测试）。

### 9. 验收

```bash
node scripts/gen-precache.mjs
node --test tests/ src/modules/*/tests/
python -B verify/final-design/capture.py --phase after --walk <临时目录>
```

- `capture.py` 用本机 Edge 无头浏览器截 390×780 浅深色：今日（三种训练状态）、底栏、/gym/ 首屏写到 `verify/final-design/after-*.png`，指标写 `verify/final-design/metrics-after.json`；`--walk` 另把其余页面（首屏 + 整页）截到临时目录，那些页面的指标写到临时目录里的 `metrics-after.json`。指标包括低于 AA 的文字、小于 44px 的可点目标、横向溢出。走查的页面列表在 `main()` 里，可以追加路由。
- **不要**再跑 `--phase before`：它会覆盖本轮的改版前截图。
- 每页交付：首屏和整页截图浅深各一；该页在指标里没有新增低对比、小目标和溢出（openGym 自己的控件除外）。
- 交付说明列出：改了哪些页、新增了哪些公共类、改了哪些测试断言以及为什么。

## 令牌速查

以 `src/ui/styles.css` 的 `:root` 和 `:root[data-scheme="dark"]` 为准。模块只引用语义变量；用户可以在设置里覆盖系统深浅色。

| 用途 | 令牌 | 值与用法 |
| --- | --- | --- |
| 背景 | `--bg-page / --bg-surface / --bg-subtle / --bg-elevated / --bg-control-active` | 页面 #f2f2f7 / #000，表面 #fff / #1c1c1e，小块 #ebebf0 / #2c2c2e；分段选中块 #fff / #5a5a5f |
| 文字 | `--text-main / --text-secondary / --text-muted`，装饰 `--icon-muted` | 主文字 #1c1c1e / #f5f5f7；三档文字在页面、表面、小块上都 ≥ 4.5:1 |
| 动作与状态 | `--color-primary`（`-fill / -soft / -pressed`）、`--color-{success,warning,danger,info}`（`-fill / -soft`）、`--text-on-primary`、`--text-on-success` | 墨水蓝 #2b4bcf / #8fa5ff（实心 #3d5ae0）；含义见 2.2 |
| 徽标与状态圈 | `--badge-*-bg`、`--mark-{track,todo,done,alert,rest}` | 徽标底不透明；状态圈见 5.1 |
| 字号 | `--fs-caption … --fs-large` | 12 / 13 / 14 / 15 / 16 / 17 / 20 / 24 / 28，层级见第 3 节 |
| 字重 / 行高 | `--fw-{regular,medium,semibold,bold}`、`--lh-{tight,snug,normal,relaxed}` | 400 / 500 / 600 / 700；1.3 / 1.4 / 1.55 / 1.7 |
| 间距 | `--space-{2xs,xs,sm,md,lg,xl,2xl,3xl}` | 4 / 6 / 8 / 12 / 16 / 20 / 24 / 32 |
| 圆角 / 阴影 | `--radius-{xs,sm,md,lg,xl,pill}`；`--shadow-card`（none）、`--shadow-{raised,sheet,dialog,toast}` | 6 / 10 / 12 / 16 / 22 / 胶囊；阴影只给浮层 |
| 动效 | `--dur-{instant,fast,base,slow,count}`、`--ease-{standard,out,in,in-out,exit}`、`--spring-*`、`--press-scale` | 90 / 160 / 240 / 420 / 720ms；按压按 `data-press` 分档；减少动态效果时归零 |
| 尺寸与边缘 | `--touch-min`、`--row-min`、`--header-height`、`--tabbar-height`、`--page-gutter`、`--safe-{top,bottom,left,right}` | 44 / 56 / 44 / 50 / 16；安全区由外壳处理 |

## 用公共组件拼页面

```js
const { ui } = ctx;
const weight = ui.field({ label: '体重', type: 'number', step: 0.1, unit: 'kg' });
container.append(ui.section({
  title: '身体记录',
  children: [ui.card({
    title: '记体重',
    children: [weight.el],
    footer: ui.button({ text: '保存', onClick: () => save(weight.getValue()) }),
  })],
}));
```

示例中的 `save` 由模块实现：先校验（空数字为 `null`，不能当作零），失败用 `weight.setError('请输入体重')`，写库成功后再 Toast。

| 场景 | 推荐写法 |
| --- | --- |
| 待办摘要 | `ui.ledger([ui.statusRow({ label, value, detail, state, progress, action, onOpen, href, panel }).el], { title })`；`statusRow` 返回 `{ el, update, panelEl }`，规则见 5.1 |
| 内容与列表 | `ui.section` 标分组，`ui.card` 放一个主题；`ui.listItem({ title, subtitle, onClick, chevron: true })` 整行可点，避免嵌套点击目标 |
| 动作 | `ui.button` 的 `variant` 取 `primary / tinted / secondary / ghost / danger`，`size: 'compact'` 行尾胶囊，`href` 整页跳转；一个局部只突出一个主动作；纯图标需 `ariaLabel` |
| 状态圈与打勾 | `ui.statusMark({ state, progress })` 返回 `{ el, set }`；就地打勾用 `.gd-check-chip`（5.6） |
| 小范围切换 | `ui.segmented({ options, value, onChange })`；选项值和显示文字分开。不要在模块里再给按钮指定高度 |
| 输入 | `ui.field` 配可见标签；整数给 `step: 1`，小数给对应步长，搜索、链接分别用 `search / url`。说明用 `hint`，不把单位或必填要求只写进 placeholder |
| Sheet 与反馈 | `ui.openSheet({ title, content, footer })`；短反馈用 `ctx.toast('已保存')`。完全替换、删除用 `await ui.confirmDialog({ danger: true, ... })`，返回 false 就不写库 |
| 空、慢、错 | `ui.emptyState({ title, description, actionText, onAction, compact })` 给可完成的下一步；`ui.loadingState({ text })` 表示等待；`ui.errorState({ title, message, actionText, onAction })` 给出恢复路径 |
| 状态与图表 | `ui.badge('已保存', 'success')` 同时写词与色（tone 见 5.5）；`ctx.charts.ring(host, value, max, opts)`、`lineChart`、`barChart` 传真实数据与单位。无数据用空态，不补零伪造轨迹。可点柱图按日期横滑，页面本身不横滚 |

排版优先用 `.stack-xs/sm/md/lg`（如 `className: 'stack-md'`）、`.row-wrap`、`.row-between`、`.gd-btn-row`（两个等宽按钮）、`.gd-sheet-actions`（弹层底部纵向动作栈）、`.gd-conclusion` / `.gd-conclusion-surface`（模块首页顶部结论块）、`.gd-list-card`（纯列表卡片收紧内边距）、`.gd-section-bar` / `.gd-section-meta`（带右侧元信息的分组标题栏）、`.gd-code-inline`（说明页行内等宽小块）、`.gd-jump-chip.is-active`（设置页目录里当前分组的 chip：`--color-primary-soft` 底加墨水蓝字）、`.gd-section > .gd-card + .gd-card`（同一分组里相邻两张卡片自动留 2px 间距，不用再手写 margin）、`.gd-divider-top`、`.gd-plan-tiles` / `.gd-plan-tile`（并排的小结论格）、`.gd-table`（左对齐、行间细线的紧凑表格）、`.gd-history-summary` / `.gd-history-meta`（两行的折叠摘要）、`.gd-summary-tall`（用行高撑到 44px 的单行折叠摘要）、`.gd-prewrap`（保留用户输入的换行）、`.hidden`（切换显示；`.gd-field` 等自带 `display` 的元素不能靠 `hidden` 属性）、`.text-secondary`、`.text-muted`、`.text-center`、`.tabular`、`.sr-only`。公共组件自己处理按压、禁用与焦点。业务固定布局写模块作用域类（`diet-`、`body-`、`career-`、`gw-` 前缀），不要用 `style`、硬编码颜色，也不要按 DOM 层级覆盖公共组件。用户输入通过文本节点呈现，不拼 HTML。

## 与外壳约定

- 模块使用 `ctx.navigate`，不私自刷新整页。进入子页从顶部开始；返回和切回标签恢复上次位置；再点当前标签回顶。换页过渡由外壳按第 7 节统一放，模块不要自己做页面进出动画。设置不是底部第六个标签。
- `todayCards` 返回 `{ id, group, priority, title, glance }`，今日页把所有 `glance` 排成一张清单：

  ```js
  glance: {
    label: '蛋白',                  // 两个字的栏目
    value: '28 / 110 g',            // 一眼能读的结论
    detail: '还差 82 g',            // 字符串或最多两项的数组；用「 · 」分段
    state: 'todo',                  // todo | done | alert | rest | idle
    progress: 0.25,                 // 只有 todo 画进度弧
    stateText: '',                  // 读屏状态词，可省
    counts: undefined,              // 是否计入「还差 N 件」，默认 todo / alert 计入
    action: { text: '记一笔', onClick, variant: 'tinted', ariaLabel: '记一笔饮食' }, // 或 path / href
    path: '/diet',                  // 整行进入模块（没有 action 时出现右箭头）；外部页用 href
    panel: (host, row) => {},       // 行下明细，可调用 row.update(patch) 回写本行与抬头计数
  }
  ```

  不适合一行说清的（如随手记输入框）仍可返回 `render(host)`，排在清单之后。`group`：正在计时或已经到期用 `now`，普通事项用 `today`，低频维护用 `later`（进「提醒」小清单，不计数）；组内 `priority` 小的在前。不要靠改标题触发排序。
- 路由可声明 `largeTitle: true`（见 8），目前只有今日页使用。
- 浅深色的浏览器顶栏色在三处同步：`index.html` 的两个 `theme-color` meta、`manifest.webmanifest`、`app.js` 的 `THEME_COLORS`。
- 模块设置卡由设置外壳分组与定位；保留输入内容，讲清是自动保存还是点按钮保存，不把清空动作放在普通保存按钮旁。

v2 时期留给模块作者的内联样式跟进项已清理完毕，身体页的对比度问题并入上面的铺开清单。需求 v1 又带进来的 9 处内联样式已在任务 77 改成类（见上一节的 `styles.css` 6.24）；模块代码里只剩分段控件设置 CSS 变量（`--seg-n` / `--seg-i`）还用到 `style`。

## 铺开后的自检（任务 53b）

- **漏导入防护**：`tests/imports-guard.test.mjs` 静态检查模块文件里调用的兄弟文件 / core 导出函数都已 import（身体页曾因漏导入 `formatDayAxisLabel` 在真实浏览器整页崩溃，单测没走到那条分支）。
- **append(null) 会渲染成文字「null」**：`append / prepend / replaceChildren / before / after` 收到 `null`、`undefined`、`false` 时，浏览器会把它转成字符串插进页面。可能为空的块先 `filter(Boolean)` 或不传（`ui.el(...)` 的子节点列表本身会跳过空值，不受影响）。
- **截图与走查**：`verify/final-design/capture.py --phase after --deliver` 一次生成七页浅 / 深色首屏（含拍照识别预览、健康导入预览）与 `metrics-53b.json`，页面里出现 `null`、`undefined`、`NaN`、`[object` 会记进 `glitch`。
- **逐页点遍**：`verify/final-design/crawl.py` 在 390×780 下把页面里每个可点元素点一遍（含弹层，弹层还开着时检查），报告文字异常、传给 `append` 等方法的 `null` / `undefined` / `false`、弹层内低于 AA 的文字与小于 44px 的目标；`CRAWL_EMPTY=1` 用空库查空状态，用法见脚本文件头。
