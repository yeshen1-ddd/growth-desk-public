# 可选：自己的服务器

[返回 README](../README.md) · [服务端实现](../api/_lib/server.mjs)

仅记录饮食、训练、求职和专注时，不用配置本页。共享网站也可以只用本地记录。**服务端只有一个用户空间**：同一部署的云备份、推送订阅和识别额度不能按访客隔离。切勿把访问口令发给其他人。

## 1. 基础配置

在 Vercel 导入仓库根目录，保留 `api/` 和默认依赖安装。给这个项目单独准备一个私有 Upstash Redis 数据库。仅在部署平台的 Production 环境变量中填写：

| 变量 | 内容 |
| --- | --- |
| `UPSTASH_REDIS_REST_URL`、`UPSTASH_REDIS_REST_TOKEN` | Redis REST 地址和可写令牌；也支持集成提供的 `KV_REST_API_URL`、`KV_REST_API_TOKEN` |
| `ACCESS_HASH` | 手机访问口令的 SHA-256 十六进制摘要 |

在**自己的终端**生成随机口令和摘要。第一行是手机用的口令，请存进密码管理器。第二行才填入 `ACCESS_HASH`。不要把终端输出、环境文件、备份或截图放进公开仓库。

```bash
node -e "const c=require('node:crypto'),s=c.randomBytes(32).toString('base64url');console.log(s);console.log(c.createHash('sha256').update(s).digest('hex'))"
```

保存环境变量后重新部署。在成长台「设置 → 我的服务器」中填入访问口令。只用云备份可直接看第 4 节。

## 2. AI 中转

设置 `AI_PROVIDER`（`gemini` 或 `compatible`）、`AI_MODEL` 和 `AI_API_KEY`。兼容接口还要设置 `AI_BASE_URL`，填写服务商的 HTTPS API 根地址，不带 `/chat/completions`。不要把密钥写进前端代码。

重新部署后再在手机启用中转。开启前保管好现有密钥：切换到中转会清除本机保存的直连密钥。请求会经过部署的服务端，再发给选定的模型服务。请先查看服务商的数据处理规则和计费方式。

## 3. 定时提醒

1. 配置 `QSTASH_TOKEN` 和服务商提供的 `QSTASH_URL`；`APP_ORIGIN` 填正式站点的 HTTPS 源地址，不带路径。
2. 单独生成一个新的随机值作为 `TICK_SECRET`，不要复用手机访问口令。让调度服务可以访问 `/api/tick`。
3. 在仓库根目录执行以下命令，分别把输出的公钥、私钥保存为 `VAPID_PUBLIC_KEY`、`VAPID_PRIVATE_KEY`。`VAPID_SUBJECT` 用自己的 `mailto:` 地址或正式 HTTPS 地址。

```bash
npm ci --ignore-scripts
npx --no-install web-push generate-vapid-keys --json
```

4. 重新部署，使用 iPhone 主屏幕上的成长台，在「我的服务器」里选择提醒和时间，保存提醒计划并允许通知。按上海时区安排，系统和网络可能延迟投递。只保留最近一次保存的设备订阅。

## 4. 云备份与恢复

另设一条至少 12 个字符的备份口令。备份在设备端加密，**服务器访问口令不能代替备份口令**。云端只留最近一份，不是多端同步或版本归档。应用回到前台或联网时才有机会自动备份，因此仍建议定期导出本地文件。

换机时先保存服务器访问口令，输入原备份口令，选择从云端恢复，核对预览后再开启新设备的自动备份。恢复前先导出新设备上已有的记录。

## 排查

- 401：确认手机里输入的是原访问口令，服务器中填的是摘要。
- 409：云端已有新版本，先确认哪一份需要保留，不要重复覆盖。
- 413：文件过大，改用本地导出和恢复。
- 429 / 503：检查限流、环境变量、供应商额度和服务状态。排查日志时不要记录请求正文或口令。

可用 `node --test "tests/server*.test.mjs"` 运行模拟测试。它不能替代实际站点的推送、备份和模型连通性验证。
