# 小后端选型

官方文档核实日期：2026-12-06。目标是个人非商用、云功能默认关闭；本地功能不依赖服务器。

| 组件 | 核实结果与取舍 |
| --- | --- |
| 函数 | 在 Vercel 将 Root Directory 指向 `.`，无框架静态项目也能将根下 `api/` 的 Node 入口映射到同源 HTTP 接口。保留现有文件系统优先的健身页路由。Hobby 的 Fluid Compute 月含 100 万次调用、4 小时活动 CPU、360 GB·小时内存。常规函数请求及响应各限 4.5 MB；设计不能依赖把任意大小的备份塞进一次请求。[Node 运行时](https://vercel.com/docs/functions/runtimes/node-js) · [函数限制](https://vercel.com/docs/functions/limitations) · [用量](https://vercel.com/docs/functions/usage-and-pricing) |
| 旧 Cron | Hobby 每个任务最多每天一次，触发可能落在指定小时内任意一分钟；建多个任务也不能保证分钟精度。[官方限制](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing) |
| Schedules / Queues | Schedules Beta 支持时区、运行时创建任务；动态任务目标是队列。Hobby 最短间隔 15 分钟，存在抖动。Queues 免费含 100 万次队列操作；延迟消息最长 7 天，本身不是重复日历。若接受时间偏移，可用全 Vercel 方案。[Schedules](https://vercel.com/docs/schedules) · [Queues](https://vercel.com/docs/queues/pricing) |
| 推荐调度 | QStash 每类提醒一条带 Asia/Shanghai 时区的 cron，用稳定 ID 更新，不每分钟轮询。免费 10 条活动计划、每天 1000 条消息；三个每日提醒加一个周提醒约 97 次/月，留有重试空间。定时是发送目标，不保证 iPhone 准点收取。[调度](https://upstash.com/docs/qstash/features/schedules) · [价格](https://upstash.com/pricing/qstash) |
| 推荐存储 | Marketplace Upstash Redis Free：250 MB、每月 50 万命令、10 GB 带宽。单人小后端可共用一个私有库放限流计数、提醒运行状态、加密备份。备选 Private Vercel Blob 存密文，非公开读取；Hobby 含 1 GB、1 万次简单操作、2000 次高级操作、10 GB 传输，但仍需原子存储做限流和投递去重。[Redis](https://upstash.com/pricing/redis) · [Blob](https://vercel.com/docs/vercel-blob) · [Blob 配额](https://vercel.com/docs/vercel-blob/usage-and-pricing) |
| iPhone | iOS/iPadOS 16.4 及以上，HTTPS、安装到主屏幕后从图标打开；在点击启用按钮的用户手势中申请通知权限。使用 Service Worker、Push API 和 VAPID；公钥给浏览器建立订阅，私钥只在服务端签名，无须 Apple Developer 会员。[WebKit 要求](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/) · [VAPID 标准](https://www.rfc-editor.org/rfc/rfc8292) |

按单人每天一次小备份、少量识别和上述提醒估算，免费档基础设施预计 **0 元/月**；模型调用另按供应商账户额度或价格计费，不承诺免费。不开付费套餐，超额度时保留本地使用与手工文件备份。

### 从手机到云端的数据边界

- `/api/cloud`：手机只向同源端点提交访问口令；函数对 SHA-256 哈希做定长比较。Redis 原子限流：AI 每分钟 6 次，其余已授权请求共 45 次，失败鉴权独立计数；存储不可用时拒绝请求。上游模型和地址由环境变量指定，不采用手机传入的凭据或目的地。
- `/api/tick`：使用独立回调凭据。QStash 仅处理时刻、类型、版本和投递所需的请求头，没有备份或照片；[定时任务日志脱敏](https://upstash.com/docs/qstash/howto/redact-fields)隐藏请求体和鉴权头。Redis 中订阅信息以服务端密钥加密；通知不含个人记录。每类每天去重，调度变化时旧版本失效。
- 备份与订阅使用不同密钥。手机从备份口令用 PBKDF2-SHA256（60 万轮）派生不可导出的 AES-256-GCM 密钥；每个副本使用新的随机 IV。仅上传密文封包，服务端没有备份口令。版本比较后才写入，避免旧设备静默覆盖最新备份；这不是多设备同步或多版本归档，重要记录仍应另存文件。
- 免费额度不是扣费上限。通过 [Vercel Marketplace 集成](https://upstash.com/docs/redis/howto/vercelintegration)开通后，确认 Redis 和 QStash 都显示 Free；[绑定支付方式可能升级套餐](https://upstash.com/docs/redis/howto/upgrade-database)。备选 Blob 须明确选择[私有存储](https://vercel.com/docs/vercel-blob/private-storage)，不要用公开 URL 冒充鉴权。
