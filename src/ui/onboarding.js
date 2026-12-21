/**
 * 首次基础设置底部面板：今日页的引导卡和设置页共用
 * （任务 77 从 modules/today/index.js 挪来，模块之间严禁互相 import）。
 */
export async function openOnboardingSheet(ctx, onDone) {
  const currentNickname = await ctx.settings.get('app.nickname', '');
  const currentTheme = ctx.theme.get();

  const nicknameField = ctx.ui.field({
    label: '怎么称呼你（选填）',
    type: 'text',
    value: currentNickname,
    placeholder: '留空则只显示时段问候',
  });

  let chosenTheme = currentTheme;
  const themeSeg = ctx.ui.segmented({
    value: currentTheme,
    options: [
      { value: 'system', label: '跟随系统' },
      { value: 'light', label: '浅色' },
      { value: 'dark', label: '深色' },
    ],
    onChange: (val) => {
      chosenTheme = val;
      ctx.theme.set(val);
    },
  });

  const body = ctx.ui.el(
    'div',
    { className: 'stack-md' },
    ctx.ui.el(
      'p',
      { className: 'text-secondary text-sm' },
      '所有数据只保存在这部设备的本地数据库，不联网、无需账号。可以先填两个基础偏好，也可以直接跳过。'
    ),
    nicknameField.el,
    ctx.ui.el('div', { className: 'gd-field' }, ctx.ui.el('span', { className: 'gd-field-label' }, '外观主题'), themeSeg),
    ctx.ui.el(
      'div',
      { className: 'gd-btn-row' },
      ctx.ui.button({
        text: '跳过',
        variant: 'secondary',
        onClick: async () => {
          await ctx.settings.set('app.onboardingDone', true);
          sheet.close();
          onDone?.();
        },
      }),
      (ctx.ui.saveButton ? ctx.ui.saveButton : ctx.ui.button)({
        text: '保存并开始',
        variant: 'primary',
        block: false,
        onClick: async (e) => {
          const btn = e?.currentTarget;
          const writePrefs = async () => {
            await ctx.settings.set('app.nickname', nicknameField.getValue().trim());
            await ctx.settings.set('app.theme', chosenTheme);
            await ctx.settings.set('app.onboardingDone', true);
          };
          if (ctx.ui.saveMorph && btn) await ctx.ui.saveMorph(btn, writePrefs);
          else await writePrefs();
          ctx.theme.set(chosenTheme);
          sheet.close();
          ctx.toast('已保存');
          onDone?.();
        },
      })
    )
  );

  const sheet = ctx.ui.openSheet({
    title: '欢迎使用成长台',
    content: body,
  });
  return sheet;
}
