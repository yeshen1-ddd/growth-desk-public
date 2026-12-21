/** 独立于路由的非模态回执：页面刷新摘要后仍可读，可随时关闭。 */
export function showBackupReceipt(ui, method) {
  document.querySelector('.gd-backup-receipt')?.remove();
  const dismiss = ui.button({text:'关闭',variant:'secondary',onClick:()=>receipt.remove()});
  const receipt = ui.el('aside',{className:'gd-toast-host gd-backup-receipt'},
    ui.el('div',{className:'gd-toast'},ui.el('span',{role:'status'},
      (method === 'share' ? '已分享备份。':'已下载备份。')+'请把备份保存在自己的安全位置，不要上传到公开仓库。'),dismiss));
  document.body.append(receipt);
  setTimeout(()=>receipt.remove(),20000);
}
