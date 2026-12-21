import test from 'node:test';
import assert from 'node:assert/strict';
import {createApplication, transitionApplication, filterApplications, dueApplications, careerStats, todaySummary, saveJdReport, addQuestion, updateQuestion, parseCompanyImport, companyRecord, applicationFromCompany} from '../logic.js';
import {buildJdPrompt, validateJdReport} from '../ai-prompts.js';
import {setFollowUp} from '../logic.js';

const context = (today = '2024-02-26', id = 'A') => ({today, id, now: today + 'T00:15:00+08:00'});
const create = (extra = {}) => createApplication({company:'样例', role:'测试', ...extra}, context());
const move = (a, s, date) => transitionApplication(a, s, context(date));
const resume = '实现了样例功能';
const report = {matchScore:7.5, verdict:'投', hardRequirements:[{item:'项目经验',status:'满足'}],
  matches:[{point:'功能开发',evidence:'实现了样例功能'}], gaps:[{gap:'测试',howToFix:'补充测试'}],
  resumeEdits:[{original:resume,suggestion:'说明实现步骤'}], interviewQuestions:['如何验证结果？']};

test('创建默认值、索引、时间戳和初始历史；拒绝空岗位', () => {
  const a = create();
  assert.equal(a.status, '待投'); assert.equal(a.city,'广州'); assert.equal(a.id,'A');
  assert.equal(a.updatedAt, a.createdAt); assert.equal(a.createdAt, '2024-02-25T16:15:00.000Z');
  assert.deepEqual(a.history, [{status:'待投',date:'2024-02-26',at:a.createdAt}]);
  assert.throws(() => create({role:' '})); assert.throws(() => create({nextFollowUp:'2023-02-29'}));
});
test('状态流转不修改原记录；同状态不重复记历史，禁止倒退和重开', () => {
  const a = create();
  let next = a;
  for (const s of ['已投','笔试','一面','二面','HR面','Offer']) next = move(next,s);
  assert.deepEqual(next.history.map(h => h.status), ['待投','已投','笔试','一面','二面','HR面','Offer']);
  assert.equal(a.history.length, 1);
  assert.equal(move(next,'Offer'),next);
  for (const s of ['已拒','已投','未知']) assert.throws(() => move(next,s));
  assert.throws(() => move(a,'一面')); assert.throws(() => move(move(a,'已投'),'待投'));
});
test('已投自动加七个日历日跨闰日、跨年；保留手填日期', () => {
  assert.equal(move(create(),'已投').nextFollowUp,'2024-03-04');
  assert.equal(move(create(),'已投','2024-12-31').nextFollowUp,'2025-01-07');
  assert.equal(move(create({nextFollowUp:'2024-03-01'}),'已投').nextFollowUp,'2024-03-01');
});
test('待办按过期天数排序，排除结束、未来、空日期；今日卡片限三条', () => {
  const a = ['2024-03-01','2024-02-28','2024-02-29','2024-02-25','2024-03-02',''].map(d => create({nextFollowUp:d}));
  a.push(move(a[0],'放弃'));
  assert.deepEqual(dueApplications(a,'2024-03-01').map(x => x.overdueDays),[5,2,1,0]);
  assert.deepEqual(todaySummary(a,'2024-03-01',3).followUps, dueApplications(a,'2024-03-01').slice(0,3));
});
test('分段和公司关键词可组合', () => {
  const a = create({company:'Test样例'}), b = move(a,'放弃'), c = create();
  assert.deepEqual(filterApplications([a,b,c],'进行中',' test '),[a]);
  assert.deepEqual(filterApplications([a,b,c],'已结束'),[b]);
});
test('完成本次跟进后可改期或清空，不新增状态历史', () => {
  const a = move(create(),'已投');
  const b = setFollowUp(a,'2024-03-10',context().now);
  assert.deepEqual(dueApplications([b],'2024-03-04'),[]);
  assert.deepEqual(b.history,a.history); assert.equal(a.nextFollowUp,'2024-03-04');
  assert.equal(setFollowUp(b,'',context().now).nextFollowUp,'');
  assert.throws(() => setFollowUp(a,'2023-02-29',context().now));
});
test('统计按当前状态分布，按实际历史算进面，周一至当天只计首次投递', () => {
  const a = move(create(),'已投','2024-03-03'), b = move(create(),'已投','2024-03-04');
  const c = move(move(b,'二面','2024-03-05'),'已拒','2024-03-06');
  const s = careerStats([move(a,'Offer','2024-03-04'),c,move(create(),'放弃'),create()], '2024-03-06',4);
  assert.deepEqual([s.applied,s.interviewed,s.interviewRate,s.weekCount,s.weeklyGoal],[2,1,0.5,1,4]);
  assert.deepEqual(s.counts,{'待投':1,'已投':0,'笔试':0,'一面':0,'二面':0,'HR面':0,Offer:1,'已拒':1,'放弃':1});
  assert.equal(careerStats([], '2024-03-03').interviewRate,0);
  assert.throws(() => careerStats([], '2024-03-03',-1));
});
test('提示词含原始材料、全部字段和禁止编造约束', () => {
  const prompt = buildJdPrompt('样例岗位',resume);
  for (const key of [...Object.keys(report),resume,'样例岗位','不得编造经历']) assert.ok(prompt.includes(key));
  assert.throws(() => buildJdPrompt('  ', resume));
});
test('报告所有字段必填，分数严格为范围内数字', () => {
  for (const field of Object.keys(report)) {
    const r = {...report}; delete r[field]; assert.equal(validateJdReport(r).ok,false,field);
  }
  for (const score of [-1,10.01,'7',null,NaN,Infinity]) assert.equal(validateJdReport({...report,matchScore:score}).ok,false);
  for (const score of [0,10]) assert.equal(validateJdReport({...report,matchScore:score}).ok,true);
});
test('校验枚举、嵌套类型、非空题目和原文引用', () => {
  for (const patch of [{verdict:'可以'},{hardRequirements:[{item:'项目',status:'是'}]},
    {matches:[null]},{gaps:[{}]},{resumeEdits:'改'},{interviewQuestions:[' ']}]) {
    const result = validateJdReport({...report,...patch}); assert.equal(result.data,null); assert.ok(result.errors.length);
  }
  assert.equal(validateJdReport(report,'不同的原文').ok,false);
});
test('模拟回复经校验关联投递并同步分数；题目去重，修改回答与准备状态', () => {
  const a = create(), ctx = {...context(undefined,'R'),jd:'测试岗位',resume};
  const {application, report:r} = saveJdReport(a,JSON.parse(JSON.stringify({...report,id:'不可信'})),ctx);
  assert.equal(r.id,'R'); assert.equal(r.applicationId,a.id); assert.equal(application.matchScore,7.5);
  assert.equal(a.matchScore,null); assert.throws(() => saveJdReport(a,report,{...ctx,resume:'不同'}));
  const q = addQuestion(application,r.interviewQuestions[0],context(undefined,'Q'));
  assert.equal(addQuestion(q,r.interviewQuestions[0],context()),q);
  const ready = updateQuestion(q,'Q','检查边界',true,ctx.now);
  assert.equal(q.questions[0].prepared,false); assert.equal(ready.questions[0].prepared,true);
  assert.equal(ready.questions[0].answer,'检查边界'); assert.throws(() => updateQuestion(q,'X','',true,ctx.now));
});
const company = {name:'公司A',sector:'样例行业',district:'未知',techStack:'Java',match:'中',matchReason:'样例理由',
  channels:['官网'],sources:[{title:'样例',url:'https://example.org/jobs',date:'2024-02-29'}]};
test('公司导入按名称与库内、批内去重；创建记录后带公司关联新建投递', () => {
  const result = parseCompanyImport(JSON.stringify([company,{...company,name:' 公司a '},{...company,name:'公司Ｂ'}]),[{name:'公司B'}]);
  assert.equal(result.ok,true); assert.equal(result.data.length,1); assert.deepEqual(result.duplicates,['公司a','公司Ｂ']);
  const c = companyRecord(result.data[0],context(undefined,'C')), a = applicationFromCompany(c,{role:'样例岗位'},context());
  assert.equal(a.company,c.name); assert.equal(a.companyId,'C'); assert.equal(c.updatedAt,c.createdAt); assert.equal(a.channel,'官网');
  assert.equal(a.link,'');
});
test('公司 JSON 类型、缺字段、来源日期、危险链接不合规时整批拒绝', () => {
  for (const text of ['{','{}','[false]']) assert.equal(parseCompanyImport(text).ok,false);
  for (const patch of [{name:' '},{match:'强'},{channels:'官网'},{techStack:2},{matchReason:null},{sources:[{...company.sources[0],date:'2024-02-30'}]},
    {sources:[{...company.sources[0],url:'javascript:void(0)'}]}]) {
    const r = parseCompanyImport(JSON.stringify([company,{...company,...patch}]));
    assert.equal(r.data,null); assert.match(r.errors[0],/第 2 家/);
  }
});
