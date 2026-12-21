// 同期旧版本可能存了多行；只在用户写入时合并，先写入再清理。
export function mergeReviews(rows) {
  const groups = new Map();
  for (const row of [...rows].sort((a,b)=>String(a.id).localeCompare(String(b.id)))) {
    const key = row.periodStart + '/' + row.periodEnd;
    const group = groups.get(key) || { ...row, aiReplies: [], myDecision: '', rowIds: [] };
    group.rowIds.push(row.id);
    const replies = row.aiReplies ?? (row.aiReply ? [{
      id: 'legacy-' + row.id, source: '未标注来源', text: row.aiReply, savedAt: row.createdAt
    }] : []);
    for (const reply of replies) {
      if (!group.aiReplies.some(r => r.id === reply.id)) group.aiReplies.push(reply);
    }
    if (row.myDecision) group.myDecision = row.myDecision;
    groups.set(key,group);
  }
  return [...groups.values()];
}

export function reviewStatus(review) {
  return (review.aiReplies?.length || 0) + ' 份意见 · ' + (review.myDecision ? '已写决定' : '未写决定');
}

export async function changeReview(db, period, change) {
  const perform = async () => {
    const matches = (await db.getByIndex('reviews','periodEnd', period.periodEnd))
      .filter(row => row.periodStart === period.periodStart);
    const group = mergeReviews(matches)[0] || { id: 'period-' + period.periodStart + '-' + period.periodEnd, aiReplies: [], rowIds: [] };
    const {aiReply, rowIds, ...record} = group;
    const next = {...period, ...record};
    if (period.materialText) next.materialText = period.materialText;
    if (period.planSection) next.planSection = period.planSection;
    delete next.rowIds;
    delete next.aiReply;
    if (change.type === 'decision') next.myDecision = change.text.trim();
    else if (change.type === 'delete') next.aiReplies = next.aiReplies.filter(r=>r.id !== change.id);
    else {
      const text = change.text.trim();
      if (!text) throw new Error('请填写意见内容');
      if (change.id) {
        if (!next.aiReplies.some(r=>r.id===change.id)) throw new Error('这份意见已被删除');
        next.aiReplies = next.aiReplies.map(r=>r.id===change.id ? {...r, text, source: change.source} : r);
      } else next.aiReplies = [...next.aiReplies, {id: crypto.randomUUID(), source: change.source, text, savedAt: new Date().toISOString()}];
    }
    const saved = await db.put('reviews',next);
    for (const id of rowIds) if (id !== saved.id) await db.delete('reviews',id);
    return saved;
  };
  return globalThis.navigator?.locks ? navigator.locks.request('growth-review-write',perform) : perform();
}

// 复盘详情里的两个删除：先确认，成功提示「已删除」；写库失败给中文原因，返回 false 让面板保持原样
const deleteFailed = (ctx, e) => ctx.toast('删除失败，再试一次（' + (e?.message || '未知错误') + '）');
export async function deleteReviewReply(ctx, rev, reply) {
  if (!await ctx.ui.confirmDialog({title:'删除这份意见？',message:'其他意见和我的决定不会被删除。',danger:true})) return false;
  try {
    await changeReview(ctx.db,rev,{type:'delete',id:reply.id});
  } catch (e) { deleteFailed(ctx,e); return false; }
  ctx.toast('已删除');
  return true;
}
export async function deleteReviewRecord(ctx, rev, rangeLabel) {
  const ok = await ctx.ui.confirmDialog({
    title: `删除「${rangeLabel}」复盘？`,
    message: '删除后无法恢复，原始专注、决策与随手记数据不受影响。',
    confirmText: '删除',
    cancelText: '取消',
    danger: true,
  });
  if (!ok) return false;
  try {
    for (const id of rev.rowIds) await ctx.db.delete('reviews', id);
  } catch (e) { deleteFailed(ctx,e); return false; }
  ctx.toast('已删除');
  return true;
}

export function reviewEditor(ctx, period, kind, reply) {
  const { el, field, button, openSheet } = ctx.ui;
  const decision = kind === 'decision';
  const sources = ['Claude','ChatGPT','Gemini','其他'];
  if (reply?.source === '未标注来源') sources.push(reply.source);
  const source = field({label:'意见来源', type:'select', options:sources, value:reply ? (sources.includes(reply.source) ? reply.source : '其他') : 'Claude'});
  const other = field({label:'其他来源名称（可选）', value:reply && !sources.includes(reply.source) ? reply.source : ''});
  const sync = () => { other.el.classList.toggle('hidden', source.getValue()!=='其他'); };
  source.input.addEventListener('change',sync); sync();
  const content = field({label:decision ? '我的决定' : '意见内容',type:'textarea',rows:5,
    placeholder:decision ? '综合这些意见，我决定……' : '粘贴这份 AI 回复', value:decision ? period.myDecision || '' : reply?.text || ''});
  const save = button({text:decision ? '保存决定' : '保存意见',variant:'primary',block:true,onClick:async()=>{
    if (!decision && !content.getValue().trim()) return content.setError('请先粘贴回复');
    save.disabled = true;
    try {
      await changeReview(ctx.db,period,{type:kind,id:reply?.id,text:content.getValue(),source:source.getValue()==='其他' ? other.getValue().trim() || '其他' : source.getValue()});
      sheet.close(); ctx.toast('已保存'); ctx.navigate('/growth/reviews',{replace:true});
    } catch (e) { ctx.toast(e.message || '未保存，请重试'); save.disabled=false; }
  }});
  const sheet = openSheet({title:decision ? '我的决定' : reply ? '编辑意见' : '保存 AI 的回复',
    content:el('div',{className:'stack-md'},decision ? null : source.el, decision ? null : other.el,content.el), footer:save});
}
