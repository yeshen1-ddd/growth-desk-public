// 计划包只描述目标，不生成健康记录；日期全部按本地日历键比较。
// 训练日程（每天练什么）只以 openGym 为准：计划包里的 training.defaultWeek / overrides 不校验、不使用，只提示。
import { isValidDateKey as date, addDays, diffDays, recentDateKeys } from './date.js';
import { plannedTrainingCount, shanghaiDateKey } from './gym.js';

const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const words = x => typeof x === 'string' && x.trim().length > 0;
const clock = x => typeof x === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(x);
const between = (key,from,to) => key >= from && key <= to;
// 版本：日历日期，同一天的多版在后面加一个小写字母（2032-03-01 < 2032-03-01b < 2032-03-02），按字符串比较先后
const packVersion = x => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}[a-z]?$/.test(x) && date(x.slice(0,10));
const empty = () => ({status:'nodata'});
export const TRAINING_SCHEDULE_HINT = '训练日程请在训练里改，计划包里的训练日程不会生效';

export function validatePlanPack(p) {
  const errors = [];
  const check = (ok,why) => { if (!ok) errors.push(why); };
  const list = (arr,label,fn) => {
    if (!Array.isArray(arr)) return check(false,label+'必须是数组');
    arr.forEach((item,i)=>fn(item,label+'第'+(i+1)+'项'));
  };
  const texts = (arr,label) => list(arr,label,(x,k)=>check(words(x),k+'必须是非空文字'));
  const range = (arr,label,positive) => {
    if (!Array.isArray(arr)||arr.length!==2||!arr.every(Number.isFinite)) return check(false,label+'需要两个数值');
    check(arr[0]<=arr[1],label+'下限不能大于上限');
    if (positive) check(arr[0]>=0,label+'下限不能为负数');
  };
  if (!object(p)) return {ok:false,pack:null,errors:['计划包必须是 JSON 对象'],warnings:[]};
  check(p.type==='growth-desk-plan-pack','type 不是成长台计划包标识');
  check(packVersion(p.version),'版本必须是 YYYY-MM-DD 日期，同一天的多版可在日期后加一个小写字母');
  check(date(p.period?.start)&&date(p.period?.end),'周期起止必须是合法日期');
  check(!(p.period?.start>p.period?.end),'周期开始不能晚于结束');
  const t=p.targets??{};
  range(t.proteinG,'蛋白区间',true);range(t.weightWeeklyChangeKg,'每周体重变化区间',false);
  check(Number.isFinite(t.kcal)&&t.kcal>0,'热量目标必须是正数');
  check(Number.isSafeInteger(t.stepsMin)&&t.stepsMin>=0,'步数下限必须是非负整数');
  if ('source' in p) check(words(p.source),'来源必须是非空文字');
  if (t.weighDaily!==undefined) check(typeof t.weighDaily==='boolean','每日称重标记必须是布尔值');
  const spans=[];
  list(p.sleepRamp,'作息段',(s,k)=>{
    if (!date(s?.from)||!date(s?.to)||s.from>s.to) check(false,k+'的起止日期无效或颠倒');
    else spans.push(s);
    check(clock(s?.bed)&&clock(s?.wake),k+'的上床和起床时间必须是 HH:MM');
    if (s?.note!==undefined) check(words(s.note),k+'备注必须是非空文字');
  });
  check(p.sleepRamp?.length>0,'至少需要一段作息');
  spans.sort((a,b)=>a.from.localeCompare(b.from));
  check(!spans.some((s,i)=>i && s.from<=spans[i-1].to),'作息日期段互相重叠，请检查起止日（含当天）');
  const warnings=[];
  if (p.training!==undefined) check(object(p.training),'训练部分必须是对象');
  if (object(p.training)) {
    if (p.training.defaultWeek!==undefined||p.training.overrides!==undefined) warnings.push(TRAINING_SCHEDULE_HINT);
    if (p.training.plan!==undefined) check(words(p.training.plan),'训练计划名称必须是非空文字');
    if (p.training.rules!==undefined) texts(p.training.rules,'训练规则');
  }
  texts(p.diet?.rules,'饮食规则');
  list(p.milestones,'关键日期',(s,k)=>check(date(s?.date)&&words(s?.title),k+'需要合法日期与非空标题'));
  texts(p.focus,'重点');check(p.focus?.length>=1&&p.focus?.length<=3,'重点必须有 1 至 3 条');
  return {ok:!errors.length,pack:errors.length?null:p,errors,warnings};
}

// 残缺记录（如手改过的备份）不参与生效：启动时的蛋白同步、今日卡都靠它，不能因一条坏记录整页出错
const usable = r => object(r) && validatePlanPack(r.pack).ok;
export function activePackForDate(records,key) {
  return records.reduce((best,r)=>{
    if (!usable(r) || !between(key,r.periodStart,r.periodEnd)) return best;
    return !best || r.packVersion>best.packVersion ||
      (r.packVersion===best.packVersion && Date.parse(r.importedAt)>=Date.parse(best.importedAt)) ? r : best;
  },null);
}

export function planForDate(p,key) {
  if (!p||!date(key)||!between(key,p.period.start,p.period.end)) return null;
  const span=d=>p.sleepRamp.find(s=>between(d,s.from,s.to));
  const tonight=span(key),tomorrow=span(addDays(key,1))??tonight;
  const [min,max]=p.targets.proteinG;
  return {sleep:{bed:tonight?.bed??null,wake:tomorrow?.wake??null},protein:{min,max},kcal:p.targets.kcal,
    stepsMin:p.targets.stepsMin,weightWeekly:p.targets.weightWeeklyChangeKg,focus:p.focus,
    milestonesSoon:p.milestones.map(s=>({...s,daysLeft:diffDays(s.date,key)})).filter(s=>s.daysLeft>=0&&s.daysLeft<=7).sort((a,b)=>a.daysLeft-b.daysLeft)};
}

// 同一套可读字段供详情和变更预览使用；格式顺序固定，不依赖 JSON 属性顺序。训练只列名称与规则文字。
function sections(p) {
  if (!p) return {};
  const t=p.targets, note=x=>x.note?' · '+x.note:'';
  return {'计划周期':[p.period.start+' 至 '+p.period.end], '蛋白目标':[t.proteinG.join('–')+' 克'],
    '热量目标':[t.kcal+' 千卡'],'步数目标':[t.stepsMin+' 步'],'每周体重变化':[t.weightWeeklyChangeKg.join(' 至 ')+' kg'],
    '每日称重':[t.weighDaily===undefined?'未指定':t.weighDaily?'是':'否'],
    '作息':p.sleepRamp.map(s=>s.from+' 至 '+s.to+'：'+s.bed+' 上床 / '+s.wake+' 起床'+note(s)),
    '训练计划':p.training?.plan?[p.training.plan]:[], '训练规则':p.training?.rules??[],
    '饮食规则':p.diet.rules, '关键日期':p.milestones.map(s=>s.date+' '+s.title),'重点':p.focus};
}
export function diffPacks(oldPack,newPack) {
  const old=sections(oldPack), lines=[];
  for (const [label,values] of Object.entries(sections(newPack))) {
    const prev=old[label]??[];
    if (!oldPack && values.length) lines.push(label+'：'+values.join('；'));
    else if (prev.join('\n')!==values.join('\n')) {
      const removed=prev.filter(v=>!values.includes(v)),added=values.filter(v=>!prev.includes(v));
      lines.push(label+'：'+(removed.length||added.length?[removed.length?'移除 '+removed.join('；'):'',added.length?'改为 '+added.join('；'):''].filter(Boolean).join('；'):'调整为 '+values.join('；')));
    }
  }
  return lines;
}

export function sleepResult(log,p) {
  if (!date(log?.date)||!clock(log.sleepTime)) return empty();
  const bed=planForDate(p,addDays(log.date,-1))?.sleep.bed;
  if (!bed) return empty();
  const minutes=s=>Number(s.slice(0,2))*60+Number(s.slice(3));
  // 以正午为夜间分界，凌晨时间接在前一晚之后。
  const night=s=>(minutes(s)+720)%1440;
  const lateMinutes=Math.max(0,night(log.sleepTime)-night(bed));
  return {status:lateMinutes<=15?'achieved':'missed',lateMinutes};
}
export function stepsResult(steps,p,key) {
  if (!p||!between(key,p.period.start,p.period.end)||!Number.isFinite(steps)||steps<0) return empty();
  return {status:steps>=p.targets.stepsMin?'achieved':'missed'};
}
export function resultText(result) {
  return result.status==='nodata'?'没有数据':result.status==='outside'?'不在计划内':result.status==='running'?'还没走完':result.status==='achieved'?'达成':result.lateMinutes!==undefined?'晚 '+result.lateMinutes+' 分钟':'未达成';
}
const judged=result=>result.status==='achieved'||result.status==='missed';
// 同一日期取最近更新且有该指标的一条；避免另一次只记体脂的记录覆盖已有步数。
function latest(rows,valid) {
  const m=new Map();
  for (const r of rows) if (valid(r)&&(!m.has(r.date)||(r.updatedAt??'')>=(m.get(r.date).updatedAt??''))) m.set(r.date,r);
  return m;
}
function daily({records,sleepLogs,bodyMetrics,today=shanghaiDateKey()},keys) {
  const sleeps=latest(sleepLogs,r=>clock(r.sleepTime)),metrics=latest(bodyMetrics,r=>Number.isFinite(r.steps)&&r.steps>=0);
  const pack=d=>activePackForDate(records,d)?.pack;
  return keys.map(date=>{
    const p=pack(date),log=sleeps.get(date),steps=metrics.get(date)?.steps,result=stepsResult(steps,p,date);
    // 有记录、但那天不在计划里（周期外或当晚没有上床时间）：记为 outside，带上实际值，不算「没有数据」，也不进达成率分母
    const sleep=sleepResult(log,pack(addDays(date,-1)));
    // 今天的步数还在累计：没到目标先记「还没走完」，不算未达成、不进分母
    return {date,sleep:sleep.status==='nodata'&&log?{status:'outside',sleepTime:log.sleepTime}:sleep,
      steps:result.status==='nodata'&&Number.isFinite(steps)&&steps>=0?{status:'outside',steps}
        :date===today&&result.status==='missed'?{status:'running'}:result,
      stepsValue:steps,plan:planForDate(p,date)};
  });
}
function rate(days,field) {
  const data=days.filter(d=>judged(d[field]));
  return data.length?data.filter(d=>d[field].status==='achieved').length/data.length:null;
}
export function lastDaysAdherence(args) {
  const days=daily(args,recentDateKeys(7,args.endKey));
  return {days,sleepRate:rate(days,'sleep'),stepsRate:rate(days,'steps')};
}
// 计划训练次数按 openGym 计算：gymState 传 readGymState().state（读不到时为 null），today 默认上海今天（轮换按它排）。
export function planReviewStats(args) {
  const keys=[];
  for(let d=args.startKey;date(d)&&date(args.endKey)&&d<=args.endKey;d=addDays(d,1)) keys.push(d);
  const days=daily(args,keys),steps=days.filter(d=>judged(d.steps));
  const targets=new Set(days.filter(d=>d.plan).map(({plan:p})=>'蛋白 '+p.protein.min+'–'+p.protein.max+' 克，热量 '+p.kcal+' 千卡，步数 ≥ '+p.stepsMin+'，每周体重变化 '+p.weightWeekly.join(' 至 ')+' kg'));
  return {targetsText:[...targets].join('；')||'没有计划',sleepRate:rate(days,'sleep'),sleepDays:days.filter(d=>judged(d.sleep)).length,
    stepsAvg:steps.length?steps.reduce((sum,d)=>sum+d.stepsValue,0)/steps.length:null,stepsAchievedDays:steps.filter(d=>d.steps.status==='achieved').length,
    stepsDays:steps.length,plannedTrainingCount:plannedTrainingCount(args.gymState,args.startKey,args.endKey,args.today??shanghaiDateKey())};
}
