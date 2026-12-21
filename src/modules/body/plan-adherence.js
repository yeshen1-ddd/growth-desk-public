import { lastDaysAdherence, resultText, activePackForDate } from '../../core/plan-pack.js';
import { addDays } from '../../core/date.js';

// 使用身体首页已加载的健康记录；没有计划目标时不占页面空间。
export async function appendPlanAdherence(container,ctx,sleepLogs,bodyMetrics,endKey) {
  const records=await ctx.db.getAll('planPacks');
  if (!records.length) return;
  const {days,sleepRate,stepsRate}=lastDaysAdherence({records,sleepLogs,bodyMetrics,endKey});
  if (!days.some(d=>d.plan)&&!activePackForDate(records,addDays(days[0].date,-1))) return;
  const {el}=ctx.ui;
  const stat=(name,rate)=>el('div',{className:'body-stat-box'},
    el('span',{className:'body-stat-label'},name),el('strong',{className:'body-stat-val'},rate===null?'暂无可判定':Math.round(rate*100)+'%'));
  const cell=(tag,text)=>el(tag,null,text);
  container.appendChild(ctx.ui.card({id:'plan-adherence',title:'最近 7 天达成',subtitle:'睡眠按起床日；没有数据、不在计划内的天不计入达成率。',children:[
    el('div',{className:'body-stat-grid'},stat('睡眠达成率',sleepRate),stat('步数达成率',stepsRate)),
    el('table',{className:'gd-table text-sm'},
      el('thead',null,el('tr',null,...['日期','睡眠','步数'].map(s=>cell('th',s)))),
      el('tbody',null,days.slice().reverse().map(d=>el('tr',null,cell('td',d.date.slice(5)),cell('td',resultText(d.sleep)),cell('td',resultText(d.steps))))))]}));
}
