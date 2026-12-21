import { planForDate, lastDaysAdherence, resultText } from '../../core/plan-pack.js';
import { syncPlanProtein } from '../../core/plan-storage.js';
import { addDays } from '../../core/date.js';

/** 「今天的目标」展开还是收起，按设备记住；默认收起，打开今日页第一屏就能看到下面的操作格 */
export const PLAN_CARD_OPEN_KEY = 'today.planCardOpen';

const formatSteps = (n) => Math.round(n).toLocaleString('en-US');

/** 关键日期的短名：取第一个空白前的部分（「四级模考 9:00–11:20」→「四级模考」），太长截到 8 个字 */
export function shortMilestone(title) {
  const head = String(title ?? '').trim().split(/\s+/)[0] || '';
  const chars = Array.from(head);
  return chars.length > 8 ? chars.slice(0, 8).join('') + '…' : head;
}
const whenText = (daysLeft) => (daysLeft === 0 ? '今天' : daysLeft === 1 ? '明天' : '还有 ' + daysLeft + ' 天');

/** 收起时的一行摘要：上床、起床、步数下限、7 天内最近的关键日期（蛋白在下面的操作格里有，不重复） */
export function planSummaryItems(plan) {
  const next = plan.milestonesSoon[0];
  return [
    plan.sleep.bed ? '今晚 ' + plan.sleep.bed + ' 上床' : null,
    plan.sleep.wake ? '明早 ' + plan.sleep.wake + ' 起床' : null,
    '步数 ≥ ' + formatSteps(plan.stepsMin),
    next ? shortMilestone(next.title) + ' ' + whenText(next.daysLeft) : null,
  ].filter(Boolean);
}

// 计划外但有记录（比如计划包从今天才开始）：写出实际值，不写成「没有数据」
const sleepText = (r) => (r.status === 'outside' ? r.sleepTime + ' 入睡（不在计划内）' : resultText(r));
const stepsText = (r) => (r.status === 'outside' ? formatSteps(r.steps) + ' 步（不在计划内）' : resultText(r));

// 训练日程只以 openGym 为准：今天练什么看今日页原有的训练行，这张卡不再给训练安排。
// 昨晚睡眠或昨天步数没数据时，导入入口是今日页另有的「导入睡眠和步数」格（健康快捷导入），这张卡只写结果，不重复放按钮。
export async function todayPlanCard(ctx) {
  const {db,ui}=ctx, key=ctx.date.todayKey(), previous=addDays(key,-1);
  const records=await db.getAll('planPacks');
  const active=await syncPlanProtein(db,key,records);
  if (!active) return null;
  const plan=planForDate(active.pack,key);
  const [meals,sleepLogs,bodyMetrics,min,max,savedOpen]=await Promise.all([
    db.getByIndex('meals','date',key),db.getByIndex('sleepLogs','date',key),
    db.getByIndex('bodyMetrics','date',previous),ctx.settings.get('diet.proteinMin',plan.protein.min),
    ctx.settings.get('diet.proteinMax',plan.protein.max),
    // 折叠偏好读不到就按默认收起，不能因为它让整张卡（和今日页）出错
    Promise.resolve().then(()=>ctx.settings.get(PLAN_CARD_OPEN_KEY,false)).catch(()=>false)]);
  const days=lastDaysAdherence({records,sleepLogs,bodyMetrics,endKey:key}).days;
  const grams=Number(meals.reduce((sum,r)=>sum+(Number.isFinite(r.protein)?r.protein:0),0).toFixed(1));
  const open=savedOpen===true;
  const {el}=ui;
  const tile=(label,value)=>el('div',{className:'gd-plan-tile'},
    el('small',{className:'text-muted'},label),el('div',{className:'font-semibold'},value));

  const bodyId='today-plan-body';
  const body=el('div',{id:bodyId,className:'gd-plan-body stack-md',hidden:!open},
    el('div',{className:'gd-plan-tiles'},tile('今晚上床',plan.sleep.bed??'未知'),tile('明早起床',plan.sleep.wake??'未知')),
    Number.isFinite(min)&&Number.isFinite(max)
      ? ui.progressBar({label:'蛋白 · '+min+'–'+max+' 克',value:grams,max:min||max,rightText:'已记 '+grams+' 克'})
      : el('p',null,'蛋白未设目标 · 已记 '+grams+' 克'),
    el('p',null,'今日步数 ≥ '+plan.stepsMin+' 步'),
    plan.milestonesSoon.length?el('div',null,el('small',{className:'text-muted'},'临近的关键日期'),
      plan.milestonesSoon.map(m=>el('p',null,m.date.slice(5)+' · '+m.title+' ',el('span',{className:'nowrap'},'（'+whenText(m.daysLeft)+'）')))):null,
    el('div',null,el('small',{className:'text-muted'},'本期重点'),plan.focus.map(f=>el('p',null,'· '+f))),
    el('div',{className:'text-sm text-muted'},
      el('p',null,'昨晚睡眠：'+sleepText(days[6].sleep)),el('p',null,'昨天步数：'+stepsText(days[5].steps))));

  // 标题和摘要整块是一个按钮：点哪里都能展开收起；展开后摘要藏起来，内容在下面
  let root;
  const toggle=el('button',{type:'button',className:'gd-plan-toggle','aria-expanded':String(open),'aria-controls':bodyId,
    onClick:()=>{
      const next=toggle.getAttribute('aria-expanded')!=='true';
      toggle.setAttribute('aria-expanded',String(next));
      body.hidden=!next;
      root?.classList?.toggle('is-open',next);
      Promise.resolve(ctx.settings.set(PLAN_CARD_OPEN_KEY,next)).catch(()=>{});
    }},
    el('span',{className:'gd-plan-head'},
      el('span',{className:'gd-card-title'},'今天的目标'),ui.badge('周计划','primary'),
      el('span',{className:'gd-plan-chevron','aria-hidden':'true'})),
    el('span',{className:'gd-plan-summary'},planSummaryItems(plan).map(t=>el('span',{className:'gd-plan-chip'},t))));
  root=ui.card({id:'today-plan',className:'gd-plan-card'+(open?' is-open':''),children:[el('h3',{className:'gd-plan-heading'},toggle),body]});
  return root;
}
