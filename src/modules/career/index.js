import { actionPage } from '../../core/quick-actions.js';
import { home, newApplication, detail, reportView, questions, companies, stats, todayCards, settings, up } from './views.js';

const icon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="7" width="18" height="13" rx="2.5"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M3 12h18"/></svg>';
// 框架的 backTo 只能写固定路径：这几页左上角「返回」先到 /career/up，再由模块按当前页面跳到真正的上一级。
export default {
  id:'career', title:'求职', icon, tab:true, stores:['applications','companies','jdReports'],
  routes:[
    {path:'/career',title:'求职',render:home},
    {path:'/career/new',title:'新增投递',backTo:'/career/up',render:actionPage('新增投递',async ctx=>{
      const form=ctx.ui.el('div'); await newApplication(form,ctx);
      ctx.ui.openSheet({title:'新增投递',content:form});
    })},
    {path:'/career/app/:id',title:'投递详情',render:detail},
    {path:'/career/app/:id/questions',title:'面试准备',backTo:'/career/up',render:questions},
    {path:'/career/report/:id',title:'JD 报告',backTo:'/career/up',render:reportView},
    {path:'/career/companies',title:'公司库',render:companies},
    {path:'/career/stats',title:'投递统计',render:stats},
    {path:'/career/up',title:'求职',render:up},
  ],
  todayCards,
  settingsSections:[{id:'career-settings',title:'求职设置',description:'简历、每周目标与默认城市',render:settings}],
};
