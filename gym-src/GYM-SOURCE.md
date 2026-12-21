# 训练模块：源码与构建

[返回 README](../README.md) · [示例计划](PLAN-SOURCE.md) · [上游版本](https://github.com/DuarteSantos8/openGym/tree/e348fc17c42c7e9a211c5972e573ad3698190ee2)

`gym/` 是可直接部署的训练页面。公开版以 openGym 1.4.1 的上游 Git 提交 `e348fc17c42c7e9a211c5972e573ad3698190ee2` 为起点，不使用个人部署目录中的程序包。`opengym/` 保留网页构建所用的前端、锁文件、构建脚本和教练核心模块，不包含移动端工程、独立服务端或动作媒体。

## 重新构建

只运行成长台时不需要以下步骤。修改训练源码时，在仓库根目录运行，使用 Node.js 24：

```bash
npm ci --prefix gym-src/opengym/frontend --ignore-scripts
npm run build:gym
node scripts/patch-gym.mjs --check
npm test
```

构建脚本以本地访客模式生成网页，在中间目录完成补丁检查，随后**替换 `gym/` 中的构建产物**。修改请落在源码和脚本，不要在输出目录保存私人文件。仅修改示例计划时，参见[计划说明](PLAN-SOURCE.md)。

## 此版本的改动

- `frontend/src/store/useStore.js` 和 `frontend/index.html`：新设备默认简体中文，启动不写入演示体重或训练历史。
- `frontend/src/App.jsx`、[计划同步](plan-sync.mjs)：仅为空的训练模板库加载示例；在写入前再次确认设备上没有新建的排课。
- `frontend/src/lib/exercises.js`：保留文字动作库，不请求未随本版提供的第三方动作插图和动画。
- `frontend/src/views/Settings.jsx`：说明本地存储，并提供本版源码入口。
- [构建入口](../scripts/build-public-gym.mjs)与[补丁脚本](../scripts/patch-gym.mjs)：加入返回成长台的链接、独立缓存、中文资源预加载和首屏主题处理。成长台与训练分别注册 Service Worker，不能互相清空缓存。

以上修改对应本公开仓库的首个提交，修改日期见 [Git 提交记录](https://github.com/yeshen1-ddd/growth-desk-public/commits/main/)。openGym 原作者为 Duarte Santos，衍生训练程序中的相关改动沿用 [GNU AGPL v3](opengym/LICENSE)。第三方代码和素材的说明见 [NOTICE](opengym/NOTICE.md)。如部署自己的修改版，请保留声明，并将训练设置页的源码入口指向所运行版本的完整对应源码。
