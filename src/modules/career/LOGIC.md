# 求职模块：纯逻辑接口说明

这些 ES Module 不读取系统时钟、不生成随机编号、不操作 DOM、数据库或网络。日期键 `today` 由调用方按设备本地日历生成（YYYY-MM-DD），不要从 UTC 字符串截取。时间戳 `now` 传含时区的 ISO 字符串；`id` 由框架生成。下文 `ctx` 是这些显式参数的集合，不是页面框架的上下文。

## 投递、编辑、删除与统计（logic.js）

| 导出 | 输入、用途 | 返回 |
|---|---|---|
| STATUSES / INITIAL_STATUSES / CHANNELS / EDIT_FIELDS / FOLLOW_UP_DAYS | 只读常量，无参数 | 状态列表 / 新建可选初始状态 `['待投','已投']` / 渠道列表 / 可编辑字段定义 / 快捷跟进天数 `[3, 7, 14]` |
| isEndedStatus(status) | 状态字符串 | 是否属于已结束状态（`Offer` / `已拒` / `放弃`） |
| validateApplicationInput(input, opts?) | 表单输入校验（公司、岗位、城市、渠道、HTTP(S) 链接、跟进日期） | `{ok, errors}`，供表单直接在对应字段下方显示中文错误并聚焦 |
| createApplication(input, ctx) | input 必填 company、role；可填 status（`'待投'` 或 `'已投'`，默认 `'待投'`）、city、channel、link、notes、nextFollowUp。ctx 为 `{id,now,today,defaultCity?}` | `applications` 新记录；选 `'已投'` 时写入 `待投 → 已投` 两条历史且未填跟进日时自动设为 7 天后 |
| updateApplication(app, input, {now,today}) | 编辑公司、岗位、城市、渠道、链接、备注；仅记录实际改动的字段 | 无改动返回原对象；有改动返回新对象并追加 `{type:'edit',date,at,changes}` 到 history（不影响状态流转统计） |
| displayDate(dateKey, today?) / applicationSubtitle(app, today?) / dueBadge(overdueDays) | 列表与详情展示格式化：同年显示 `11月25日`、跨年加年份；隐藏「匹配 未知」「跟进 未设」噪音；到期返回橙色 `warning` 提示 `过期 N 天`（当天为 `今天`），列表里放在副标题最前面 | 中文日期文本 / 列表副标题 / `{text, tone}` 或 `null` |
| historyLine(h, {today?}) | 单条状态或编辑记录；传 `today` 时把日期格式化为中文月日 | 一行中文时间线摘要，兼容旧版仅含 `status` 的记录 |
| deletionSummary(app, reports?) | 待删除投递与关联 JD 报告列表 | `{reportCount,questionCount,answeredCount,title,message}`，写清关联报告/面试题数量并提示先到设置导出备份 |
| nextStatuses(app) | 当前投递对象 | 允许单向推进到的下一步状态列表 |
| transitionApplication(app, status, {now,today}) | 推进状态；待投可已投或放弃，已投后可跳过未参加环节，三种结束状态不能重开 | 新投递对象，追加 history 条目 `{status,date,at}`；进入进行中状态（已投/笔试/一面/二面/HR面）且原跟进为空或已到期/逾期时自动设为 7 天后，未来跟进日保留；进入结束状态时清空跟进日 |
| undoToken(before, after) / undoTransition(app, token, now) | 记录并撤销刚刚一次误点的状态推进（若之后已有新历史则拒绝） | 恢复原状态与原跟进日期后的投递对象 |
| setFollowUp(app,date,now) / snoozeFollowUp(app,days,{today,now}) / followUpLabel(date,today) | 更改或按天顺延跟进日期（空串表示清除），生成含星期与相对天数的展示文字 | 更新后的投递（不改变历史） / 展示字符串 |
| filterApplications(apps,segment?,query?) / sortApplications(apps,segment?) | 分段筛选与公司名搜索；`进行中` 按下次跟进日期升序（有跟进日的在前，最早到期优先），其余按更新时间倒序 | 投递数组 |
| dueApplications(apps,today) | 筛出未结束且跟进日不晚于今天的投递 | `{application,overdueDays}` 数组，最早到期在前，0 表示今天 |
| careerStats(apps,today,weeklyGoal?) | 统计当前分布和历史转化；周目标为非负整数，不设传 null | `{counts,applied,interviewed,interviewRate,weekCount,weeklyGoal}` |
| todaySummary(apps,today,goal?) | 生成今日卡片数据 | `{followUps,dueCount,group,weekCount,weeklyGoal}`，有到期项时 `group` 为 `'now'`，否则为 `'today'` |
| jdDraftOf(app) / setJdDraft(app,text,now) / formatStamp(iso) | 读取、写入或清空投递上的 JD 草稿（`jdDraft` / `jdDraftAt`），兼容无此字段的旧记录 | 草稿文本 / 更新后的投递对象 / 本地月日时分文本 |
| addQuestion(app,text,{id,now}) | 加入一题；按去首尾空白后相同的题目去重 | 新投递对象（重复则原样）；questions 内嵌，无需新表 |
| updateQuestion(app,id,answer,prepared,now) | 用题目编号更新纯文本回答和布尔准备标记 | 新投递对象 |
| backTarget(path, query?, report?) | 计算二级/三级页左上角「返回」的目标路径 | 报告回所属投递详情、面试准备回详情、从公司新建回公司库、其余回 `/career` |

counts 统计每个**当前**状态。applied 统计历史上已投的投递数，interviewed 统计其中曾进入一面、二面或 HR 面的投递数；笔试不算进面，直接收到 Offer 不反推参加过面试。interviewRate 是 0～1 的比例（分母为 0 时为 0）。weekCount 仅按首次已投的本地日期计数，从本周一到今天，结束后仍计入。

## JD 桥接与报告

| 导出 | 输入、用途 | 返回 |
|---|---|---|
| buildJdPrompt(jd,resume)（ai-prompts.js） | 两段非空原文。仅在用户选择分析时构造含简历的提示词 | 要复制的中文提示词（含 JSON 字段契约） |
| validateJdReport(value,resume?)（ai-prompts.js） | value 是已解析的 JSON；传入原简历时逐项核对 evidence 是否为原文片段 | `{ok,data,errors}`；失败时 `errors` 全部为用户可读的中文原因，不含英文字段名 |
| saveJdReport(app,value,{jd,resume,id,now})（logic.js） | 保存前再次校验报告并核对证据 | `{report,application}`；前者入 `jdReports`（含 applicationId、JD 原文），后者回写 `applications` 更新匹配分 |

## 公司库（logic.js）

| 导出 | 输入、用途 | 返回 |
|---|---|---|
| parseCompanyImport(text,existing?) | 原始公司列表文本，existing 是库内公司记录数组；验证每行与来源，按去首尾空白、全半角归一、忽略大小写的名称去重 | `{ok,data,errors,duplicates}`，错误提示使用通俗中文；任一行不合法时整批 data 为 null |
| companyRecord(row,{id,now}) | 为校验通过的单行草稿注入独立编号和时间 | `companies` 记录 |
| applicationFromCompany(company,input,ctx) | 库中公司、填写的岗位与初始状态等字段，以及与 `createApplication` 相同的 ctx | 带 `companyId` 的 `applications` 记录 |
