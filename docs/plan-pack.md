# 成长台计划包（JSON）

从设置 → 计划包，选 UTF-8 JSON 文件或粘贴带说明的 JSON。先核对预览再保存；不会把文件传到服务器。此格式不是全量备份，也不会修改 openGym 的训练动作。

**训练日程只以「训练」（openGym）为准。** 计划包不写每天练什么：`training` 里只放训练计划名称和训练规则文字。计划包里如果出现 `training.defaultWeek` 或 `training.overrides`，校验照样通过，但内容不校验、不使用，导入预览和导入结果都会提示「训练日程请在训练里改」；保存时原文照存，逐日目标、变更预览、历史详情和今日「今天的目标」卡都不会出现它。临时改某天练什么见 [训练计划来源](../gym-src/PLAN-SOURCE.md)「临时改某天练什么」。

| 字段 | 类型、约束 |
| --- | --- |
| type、version | 固定字符串 growth-desk-plan-pack；版本是合法日历日期 YYYY-MM-DD，同一天出多版时在日期后加一个小写字母（如 2032-03-01b），按字符串比较先后（2032-03-01 < 2032-03-01b < 2032-03-02）；不是整数或导入时间 |
| period.start / end | YYYY-MM-DD，含两个端点，开始不能晚于结束 |
| targets | proteinG 是两元素非负数数组（克），kcal 为正数（千卡），stepsMin 为非负整数，weightWeeklyChangeKg 为两个有符号数（公斤/周）；区间均从小到大；可选 weighDaily 布尔值 |
| sleepRamp | 非空数组，每项含 from、to 日期闭区间和 bed、wake（24 小时制 HH:MM），可附 note 文字；日期段不能互相重叠，可跨出计划周期。空档表示未知 |
| training | 可选对象：plan 是可选名称（文字），rules 是训练规则（文字数组）。defaultWeek / overrides 会被忽略并提示，见上 |
| diet.rules、focus | 文字数组；focus 限 1–3 条非空文字 |
| milestones | 数组，每项含 date 和非空 title；展示从当天到第 7 天（含） |
| source | 可选来源说明文字；不同于本地导入记录的 file / paste |

同一天被多个周期覆盖时，先取版本日期最新的，再取导入时刻较晚的一条。每次导入都保留独立记录。今日上床看今天的段，明早起床查明天（没有则沿用今天）。睡眠按起床日展示，以前一天生效的计划判定，正午分隔两晚，最多晚 15 分钟仍达成。步数按当天生效的计划；零步有数据，缺失或无对应目标不进分母；今天的步数还在累计，没到目标记作「还没走完」，不算未达成、不进分母（今天以 `today` 为准，默认上海今天）。复盘接口的达成率是 0–1 的比例，没有分母返回 null。

## 给复盘模块的接口

从 `src/core/plan-pack.js` 导入 `planReviewStats({ records, sleepLogs, bodyMetrics, startKey, endKey, gymState, today })`。前三项分别传计划历史、按起床日归属的睡眠记录和身体指标记录；日期窗口含两个端点。`gymState` 传 `readGymState().state`（`src/core/gym.js`，读不到时为 null），`today` 可省略（默认上海今天）。函数不读写任何存储。
- `targetsText` 汇总窗口内实际生效过的目标。
- `plannedTrainingCount` 按 openGym 算，与计划包无关：窗口内每天的计划同 openGym（`week` 周表 + `dayPlan` 按日期覆盖，可为休息；轮换按 openGym 规则插入，复用 `planRoutines`），数有动作的计划日。是计划天数，不是完成次数（完成次数见 `completedWorkouts`）。没有 openGym 数据（没传 `gymState`、读不到、还没有任何训练计划）时为 null。周表只存当前一份：窗口里周表改过之前的日子也按现在的周表推算（按日期覆盖照实）。
- `sleepDays` 是可判定的晚数，`sleepRate` 是其中的达成比例。换包首日看前夜生效的包。
- `stepsDays` 是有目标且有有效步数的日数（不含今天还没走完的），`stepsAchievedDays` 是其中达标的日数，`stepsAvg` 是这些天的平均步数。无样本时平均值与达成率为 null，而不是零。

## 完全虚构的示例


```json
{
  "type": "growth-desk-plan-pack",
  "version": "2032-03-01",
  "source": "格式演示",
  "period": {
    "start": "2032-03-01",
    "end": "2032-03-14"
  },
  "targets": {
    "proteinG": [
      65,
      87
    ],
    "kcal": 1888,
    "stepsMin": 4321,
    "weightWeeklyChangeKg": [
      -0.3,
      0.2
    ],
    "weighDaily": false
  },
  "sleepRamp": [
    {
      "from": "2032-03-01",
      "to": "2032-03-04",
      "bed": "23:30",
      "wake": "07:45"
    },
    {
      "from": "2032-03-05",
      "to": "2032-03-14",
      "bed": "23:05",
      "wake": "07:10"
    }
  ],
  "training": {
    "plan": "示例安排",
    "rules": [
      "按需休息"
    ]
  },
  "diet": {
    "rules": [
      "午餐搭配时蔬"
    ]
  },
  "milestones": [
    {
      "date": "2032-03-10",
      "title": "检查示例计划"
    }
  ],
  "focus": [
    "安排一顿午餐",
    "记录散步"
  ]
}
```
