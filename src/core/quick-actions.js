export const QUICK_ACTIONS = [
  ['拍照记一餐','/diet/new?mode=photo'], ['记一笔饮食','/diet/new'],
  ['记睡眠','/body/sleep/new'], ['健康导入','/body/health-import'],
  ['导入睡眠和步数','/body/health-import?quick=sleep-steps'],
  ['新增投递','/career/new'], ['随手记','/growth/note/new'], ['打开训练','/gym'],
];

export function actionURL(path, base) {
  const url = new URL(base);
  url.search = '';
  url.hash = path;
  return url.href;
}

// 关闭弹层后保留可再次打开的按钮；离开路由时同步释放弹层与滚动锁。
export function actionPage(title, open) {
  return async (host, ctx) => {
    const ui = {...ctx.ui, openSheet(options) {
      if (ctx.signal?.aborted) return {close(){}};
      const sheet = ctx.ui.openSheet({...options, onClose() {
        ctx.signal?.removeEventListener('abort',sheet.close);
        options.onClose?.();
      }});
      ctx.signal?.addEventListener('abort',sheet.close,{once:true});
      return sheet;
    }};
    const ai = {...ctx.ai, openSheet(options) {
      if (ctx.signal?.aborted) return {close(){}};
      const sheet = ctx.ai.openSheet(options);
      ctx.signal?.addEventListener('abort',sheet.close,{once:true});
      return sheet;
    }};
    const run = () => open({...ctx, ui, ai});
    if (ui.card && ui.emptyState) {
      host.append(
        ui.card({
          children: [
            ui.emptyState({
              title: `「${title}」快捷入口`,
              description: '关闭面板后可点下方重新打开，或点左上角返回。',
              actionText: title,
              actionVariant: 'primary',
              onAction: run,
              compact: true,
            }),
          ],
        })
      );
    } else {
      host.append(ui.button({text:title, block:true, onClick:run}));
    }
    await run();
  };
}
