# 身体与训练模块说明（`src/modules/body`）

本模块负责补剂服用规则、体成分与围度、可选睡眠记录，并只读展示同源 `/gym/` 的 openGym（localStorage `gym_state_v1`，适配层 `src/core/gym.js`）：今天练什么、是否已完成、本周已练次数、最新体重与目标。训练动作、组数、RIR 和体重都只在 openGym 记录；成长台以前记的体重在身体页「旧体重记录」只读保留，不再新增或修改。「仅训练日」补剂按 openGym 今天有没有已结束的训练判断。

## 核心说明
- **Apple 健康说明**：网页应用（PWA）受限于 iOS 浏览器沙盒，不能直接读取「Apple 健康」系统数据。导入走「快捷指令 → 剪贴板 → 身体页右上角『健康导入』」：iPhone「快捷指令」读出体脂率、瘦体重、静息心率、步数和睡眠分析，按约定的纯文本格式拷贝到剪贴板，成长台读取、预览、确认后写入 `bodyMetrics` 与 `sleepLogs`，来源标记为「苹果健康」。**体重不导入**：体重以 openGym 为准（只保留一个来源），体重行照常解析，但预览里写明「体重以 openGym 为准，已跳过 N 条」，也不写库。格式、去重规则与快捷指令搭建步骤见 `docs/apple-health-shortcut.md`（设置页「苹果健康导入」卡片可在应用内打开）。手动录入仍照常可用，两者互不覆盖。
- **反焦虑设计**：不做连续打卡统计，不做未完成催促；旧版出勤标记可在「身体 → 旧版记录」查看，不参与新统计。

## 目录结构
- `index.js`：模块路由（`/body`、`/body/supplements`、`/body/training`，另含说明页 `/body/health-guide` 与 `/settings/health-guide`）、今日摘要卡片 `todayCards` 与专属设置分组 `settingsSections`。
- `logic.js`：零 DOM 依赖纯函数（7 日移动均线、近 7 天均值对比、补剂四种频率规则与跨月隔天计算、训练日状态与本周次数统计、跨午夜睡眠时长与平均入睡时间）。
- 苹果健康导入（任务 52，全部新增文件）：
  - `health-logic.js`：零 DOM 依赖。解析（中文/ISO/12 小时制日期、kg/斤/磅、%/小数、坏行跳过并计数）、按日汇总与睡眠按起床日合并同夜多段、按「日期 + 来源」去重生成新增/更新/跳过计划、同一事务内复核写入。
  - `health-ui.js`：「健康导入」面板（点击读取剪贴板、读不到用粘贴框兜底、按日期分组预览、确认写入）、说明页、顶栏按钮与路由。
  - `health-markdown.js`：说明页用的极小 Markdown 解析与渲染（零依赖，只认说明文档用到的写法）。
  - `health-guide.txt`：`docs/apple-health-shortcut.md` 的内置副本（应用内说明页读取它；`.md` 不会被预缓存和部署）。**修改文档后请同步**：`cp docs/apple-health-shortcut.md src/modules/body/health-guide.txt`，测试会检查两份一致。
- `tests/`：`node:test` 单元测试套件（`health-*.test.mjs` 为健康导入的测试）。给 `node --test` 传目录时只执行 `tests/index.js`，新增测试文件需要在那里引入。
- `verify/health/`：任务 52 的 390×780 浅色/深色截图、截图复现脚本 `seed-health.js` 与验收记录 `VERIFY.md`。
- `VERIFY.md`：任务 12 验收清单逐项自检与实测证据。
