import { isValidDateKey } from '../../core/date.js';

export const SIDE_PATH = '/growth/side';
const metrics = { views:'浏览', likes:'点赞', saves:'收藏', comments:'评论', followers:'涨粉' };
const keys = Object.keys(metrics);
const complete = group => keys.every(k => Number.isSafeInteger(group?.[k]) && group[k]>=0);
export function pendingHours(post, now = Date.now()) {
  const at = new Date(post.publishDate+'T'+(post.publishTime || '00:00')).getTime();
  return [24,72].filter(h=>now >= at+h*3600000 && !complete(post['h'+h]));
}
export function sideSummary(posts = [],start,end) {
  const rows = posts.filter(p=>p.publishDate>=start && p.publishDate<=end);
  if (!rows.length) return '本期 0 篇，缺少笔记和 72 小时数据';
  const measured = rows.filter(p=>complete(p.h72));
  const intro = '本期 '+rows.length+' 篇，已填 72 小时数据 '+measured.length+' 篇';
  if (!measured.length) return intro+'；缺少 72 小时数据，无法比较';
  const stats = keys.map(k=>{
    const sum=measured.reduce((n,p)=>n+p.h72[k],0);
    return metrics[k]+' '+sum+' / '+Number((sum/measured.length).toFixed(1));
  });
  const best=[...measured].sort((a,b)=>b.h72.views-a.h72.views || a.publishDate.localeCompare(b.publishDate) || String(a.id).localeCompare(String(b.id)))[0];
  return intro+'；72 小时合计 / 篇均：'+stats.join('、')+'；浏览最高：《'+best.title+'》';
}

function editor(ctx,post={}) {
  const {el,field,button,openSheet}=ctx.ui;
  const date=field({label:'发布日期',type:'date',value:post.publishDate || ctx.date.todayKey()});
  const time=field({label:'发布时间（可选）',type:'time',value:post.publishTime || '',hint:'不填时间时，从发布日零点计算提醒。'});
  const title=field({label:'笔记标题',value:post.title || ''});
  const link=field({label:'链接（可选）',type:'url',value:post.link || ''});
  const body=el('div',{className:'stack-md'},title.el,date.el,time.el,link.el);
  const groups=[24,72].map(h=>{
    const fields=keys.map(k=>field({label:metrics[k],type:'number',inputmode:'numeric',min:0,step:1,value:post['h'+h]?.[k] ?? ''}));
    const details=el('details',{},el('summary',{className:'gd-summary-tall'},h+' 小时数据'),el('div',{className:'stack-sm'},...fields.map(f=>f.el)));
    body.appendChild(details);
    return {h,fields,details};
  });
  const fail=(f,msg)=>{f.setError(msg); f.input.focus();};
  const save=button({text:'保存笔记',variant:'primary',block:true,onClick:async()=>{
    const row={...post,title:title.getValue().trim(),publishDate:date.getValue(),publishTime:time.getValue(),link:link.getValue().trim()};
    if (!row.title) return fail(title,'请填写笔记标题');
    if (!isValidDateKey(row.publishDate)) return fail(date,'请选择发布日期');
    if (row.link) {
      try {if (!['http:','https:'].includes(new URL(row.link).protocol)) throw Error();} catch {return fail(link,'请填写完整的网页链接');}
    }
    for (const {h,fields,details} of groups) {
      const values=fields.map(f=>f.input.value);
      if (values.every((v,i)=>v==='' && !fields[i].input.validity.badInput)) {row['h'+h]=null;continue;}
      const group={};
      for (const [i,k] of keys.entries()) {
        if (!/^\d+$/.test(values[i]) || !Number.isSafeInteger(Number(values[i]))) {
          details.open=true; return fail(fields[i],'请填非负整数；未记录可整组留空');
        }
        group[k]=Number(values[i]);
      }
      row['h'+h]=group;
    }
    save.disabled=true;
    try {await ctx.db.put('sidePosts',row); sheet.close(); ctx.toast('已保存');ctx.navigate(SIDE_PATH,{replace:true});}
    catch {ctx.toast('未能保存，请重试');save.disabled=false;}
  }});
  const sheet=openSheet({title:post.id?'编辑副业笔记':'记录副业笔记',content:body,footer:save});
}

export async function renderSide(host,ctx) {
  const {el,card,button,listItem,emptyState}=ctx.ui;
  const rows=await ctx.db.query('sidePosts',{sort:'publishDate',desc:true});
  host.append(el('section',{className:'gd-conclusion'},el('span',{className:'gd-conclusion-scope'},'副业 · 小红书'),
    el('h2',{className:'gd-conclusion-value'},'笔记记录'),el('p',{className:'gd-conclusion-detail'},'按发布日期归档，回来补记 24 和 72 小时的数据。')),
    button({text:'记录笔记',variant:'primary',block:true,onClick:()=>editor(ctx)}));
  if (!rows.length) {host.append(emptyState({title:'还没有副业笔记',description:'发布后记下标题即可开始。'}));return;}
  host.append(card({className:'gd-list-card',children:[el('div',{className:'gd-list'},...rows.map(p=>{
    const pending=pendingHours(p);
    const status=pending.length ? pending.map(h=>'待填 '+h+' 小时数据').join(' · ') :
      complete(p.h24)&&complete(p.h72) ? '数据已齐' : '尚未到下次记录时间';
    return listItem({title:p.title,subtitle:p.publishDate+' · '+status,chevron:true,onClick:()=>editor(ctx,p)});
  }))]}));
}
