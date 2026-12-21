# 饮食模块：阶段一与体验打磨接口

两个 ES Module 可直接导入，不读取时钟、DOM 或数据库，不生成随机编号，不修改传入记录。由调用者把表单数字转成 number（空值不要转成 0）。业务校验失败抛中文错误；AI 校验则返回错误列表。

## 表记录与单位

- 公共参数 `meta = {id, createdAt, updatedAt?}`：非空字符串编号、带时区的 ISO 时间字符串；新建时 updatedAt 默认等于 createdAt。编辑保留原编号和创建时间。
- `context = {...meta, date, mealType}`：date 为设备本地的 YYYY-MM-DD，不截取 UTC 时间代替；mealType 为早餐、午餐、晚餐、加餐之一。
- 营养字段 `protein, kcal, carbs, fat`：热量单位千卡，其余单位克；都是非负有限数字。手记碳水、脂肪可缺省，保存为 null（未知，不是零）。界面展示热量时用 `fmtKcal` 取整，底层存储保留原精度以免反复换算产生累积误差。
- foods：按 id 保存、按 name 索引。营养字段对应 basis（“100g”或“份”）；servingGrams 为每份克数或 null。
- meals：按 id 保存、按 date 索引。一条 = 一种食物的实际摄入快照，不引用食物库的当前营养值。source 为“手动”“食物库”或“AI 估算”；foodId、amount、unit、grams、confidence 可空。
- mealTemplates：按 id 保存、按 name 索引。items 是食物快照数组，不含旧记录编号、日期、餐次。后续修改原食物或删除原记录不影响组合。
- `presets.js` 的 `presetFoods(createdAt)` 返回 30 条带固定编号的近似参考值；`ensureFoods(ctx)` 首次补齐未存在的项目，初始化完成后不重新插入用户删除的食物。用户的蛋白与热量目标均无内置值。

## logic.js

函数 | 参数及用途 | 返回值
--- | --- | ---
calculatePortion(food, amount, unit) | food 含营养字段、basis、servingGrams；正数份量，单位“克”或“份” | {amount, unit, grams, protein, kcal, carbs, fat}。同基准不要求每份克重；跨单位缺克重会报错
makeFood(fields, meta) | 名称、营养字段、基准、可选每份克重、品牌 brand、辣度 spice、保存方式 storage、备注 note | 可写入 foods 的新对象
makeMeal(row, context) | 快照草稿，最少 name、protein、kcal；快记时展开 calculatePortion 输出并填写 foodId、source | 可写入 meals 的一条完整记录
foodFromMeal(row, meta) | 将一条饮食记录转为按份的食物；原来记多份时除以原份数，否则本条视为一份 | foods 记录
makeTemplate(name, rows, meta) | 组合名、非空记录数组、组合元数据 | mealTemplates 记录
expandTemplate(template, context, ids) | 组合、本次日期餐次和时间、逐项的新编号数组（替代 context.id） | 独立的 meals 记录数组
inferMealType(time, starts?) | 本地 HH:mm，四个严格递增的餐次起始时间，默认 06:00、11:00、17:00、21:00 | 餐次字符串；起点算新餐次，早餐前归加餐
searchFoods(foods, query?) | 名称或品牌子串，不分大小写；空查询返回全部 | 筛选后的食物数组
quickFoodMatches(foods, query?) | 快速记录面板搜索；空查询返回空列表（不铺食物墙），有输入最多返回 `QUICK_MAX_SEARCH`（8）条 | `{query, items, total}`
recentFoods(rows, endDate) | 含结束日向前七个日历日，按日期、创建时间降序，按库编号（无编号按名称）去重 | 每种食物的最近一条原记录，含上次份量（界面最多取 `QUICK_MAX_RECENT` = 8 条）
groupDay(rows, date) | 指定本地日 | 以四个餐次为键的记录数组对象
summarizeDay(rows, date) | 合计当日实际量；任一项碳水或脂肪未知，对应总量为 null | {count, protein, kcal, carbs, fat}；空日 count=0
proteinStatus(value, target) | 非负蛋白克数和 {min,max} 闭区间；未设置传 null | {state, color, remaining}；不足/达标/超出对应黄色/绿色/蓝色，未设置时后两项为 null
proteinGapText(value, target) | 饮食页摘要状态徽标文案与语义色 | `{text, tone, state}`（如 `还差 20.1 g` / `已在目标内` / `超出 8 g`）
todayMessage(totals, target) | summarizeDay 输出与目标 | 今日卡片文案；空日只给轻提示
dietTrend(rows, endDate, days, target?) | 含结束日的 7 或 30 天；超过上限不算达标，只以有记录日计算日均蛋白和平均热量 | `{points, recordedDays, achievedDays, averageProtein, averageKcal}`；全空时均值为 null
trendSummaryText(data, days, target?) | 趋势页一句话结论 | 如 `近 7 天日均蛋白 105 g，目标 110–140 g`
photoIssues(items) | 拍照估算原始或编辑后数组；校验常量 `PHOTO_HARD_MAX`、`PHOTO_REVIEW_MAX`、`KCAL_PER_GRAM`、`KCAL_MISMATCH`、`PHYSICAL_TOLERANCE` | `{issues, data}`；含任一 `error` 时 `data = null`；`note` 缺省或 `null` 归一化为空串
photoConfirmState(issues, acknowledged?) | `photoIssues` 的 `issues` 与已确认提示签名 | `{errors, warnings, signature, needsAck, canConfirm}`；警告内容变化后原确认自动失效
macroSummary(rows, date) | 指定日期记录；碳水、脂肪各自独立统计已填项 | `{carbs, fat}`，每项含 `{filled, filledCount, missing, kcal, share}`（`share` 仅按已填记录热量折算）
macroText(label, m) / macroLine(rows, date) | 营养素中文名与 `macroSummary` 结果 | 单行碳水脂肪展示文案（不画无目标进度条）及部分未填说明
stepAmount(value, unit, direction) | 当前份量、单位（`份` 步长 0.5 / `克` 步长 10，见 `AMOUNT_STEP`）、`1` 或 `-1` | 对齐步长网格后的新份量，不低于最小一档
scalePortion(old, amount, unit) | 原记录与新份量/单位 | 同单位时按比例换算克重与四项营养（回到原份量恢复原值），否则 `null`
scaleVisionItem(anchor, nextGrams) | 拍照识别预览基准项与新克数 | 正数克重时按比例联动缩放 `kcal/protein/carbs/fat`（回到原克重恢复原值），否则 `null`
formatGramsRange(item) / composeVisionMealNote(item) / createBlankVisionItem() | 识别项的做法、克数区间与备注 | 区间短文本（`估计 130–190 g`）、合并做法与区间的入库备注、预览「补一项」初始草稿
amountText(row) / loggedText(records, title?) / toastSavedText(records, title?) / fmtKcal(n) | 单条或一批入账记录与热量整数格式化 | 份量短文本、顶部撤销提示文案、保存后 Toast 文案、四舍五入热量整数

## ai-prompts.js

函数 | 参数及用途 | 返回值
--- | --- | ---
photoPrompt(extraNote?) | 可选用户补充说明，供桥接模式复制 | 中国常见做法、参照物与用油估算提示词
buildVisionPrompt(extraNote?, imageCount?) / VISION_JSON_SCHEMA | 多图角度数与补充说明 | Gemini 直连多模态提示词与结构化输出 JSON Schema
parsePhotoReply(text) | 粘贴的纯 JSON 或 Markdown JSON 代码块；解析后调用下方校验 | {ok, data, errors, warnings}
validatePhotoReply(items) | 已解析的数组，或用户在预览中编辑后的数组 | 同上；有错误则整批 data=null，成功则 data 是仅含指定字段的清洗后数组
parseVisionReply(rawText) / validateVisionReply(rawPayload) | 直连返回的 `{items:[...]}` 或数组 | 沿用任务22 全部数值保护阈值，保留 `cookingMethod`、`gramsMin`、`gramsMax`

## 任务 80 · 容量、文字估算与常吃的

- `capacityTargets(kcal, protein)` 返回四项目标。无热量时全为 null。脂肪占热量的 25%，碳水按剩余热量除以 4，最低为 0。蛋白区间缺失时蛋白和碳水都不猜目标。首页用 `macroSummary` 独立汇总已知值，缺项按记录去重。
- `textMealPrompt` 和 `adjustPrompt` 只接收文字与当前食物的白名单字段。拍照与文字共用 `validateVisionReply`、`mountVisionPreview` 和保存前复核。调整时临时组号从 1 开始，0 为新增项。混选中没有明确归属的项只入账，不覆盖组合。
- `foodChoices` 依据 meals.foodId 统计单品使用情况，组合继续读 mealTemplates。两者只在页面组合展示，不升级数据库。用户明确合并单品才将旧引用指向保留项，历史营养不变。
- `portions.js` 的 `resize` 从原快照缩放，保留未知营养。`changePart` 按大号鸡蛋个数重算，出处和可食克重见 `variants.js`。按克记录的鸡蛋没有明确个数时按对应部位重量折算近似个数，选择变体前保留原始营养。
- `saveSelection` 在 changeRecords 事务内对照 id 和 updatedAt。默认只更新次数、时间和独立的 lastPortions（同名同位置的上次份量），不改原 items。打开更新开关才用当前快照替换 items。写入失败不清空选择。
