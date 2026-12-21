import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {compile,release} from '../scripts/build-gym-plan.mjs';
import {mergePlan,syncPlan,contentHash} from '../gym-src/plan-sync.mjs';

const json = p => JSON.parse(fs.readFileSync(new URL(p,import.meta.url)));
const demo = json('./fixtures/opengym-demo-state.json');
const builtIn={id:'0757',name:'示例动作',sets:3,reps:[6,10],rir:'2',restSeconds:[90,120],note:''};
const source={name:'测试周',period:'测试',notes:'示例',days:[
  {id:'D1',name:'新名称',exercises:[builtIn,{...builtIn,id:'gd:test',name:'示例自定义',bodyPart:'chest'}]},
  {id:'D4',name:'新增日',exercises:[builtIn]}],
  week:{0:[],1:['D1'],2:[],3:[],4:[],5:[],6:['D4']},
  exceptions:{'2026-12-09':'D4','2026-12-12':'rest'}};
const known = id => id==='0757';
const plan = compile(source,known);
const artifact = await release(plan,null);
const today = '2026-12-04';
const RECORD = 'gd:gym-plan:exceptions';
// 同一份虚构计划，只换按日期的例外
const dated = exceptions => compile({...source,exceptions},known);

test('仓库规范计划与发布产物、版本账本相符',async()=>{
  const {EXDB} = await import('../gym-src/opengym/frontend/src/lib/exercises-data.js');
  const src = compile(json('../gym-src/plan.json'),id=>EXDB.some(x=>x.id===id));
  const ledger=json('../gym-src/plan-release.json'), output=await release(src,ledger);
  assert.equal(output.hash,ledger.hash);
  assert.deepEqual(output,json('../gym/plan-sync.json'));
  assert.equal(src.sampleOnly,true);
  assert.equal(ledger.legacyExceptions,undefined);
  assert.deepEqual(src.exceptions,{});
});
test('生成器：动作与周表、内容寻址递增版本；再次生成字节稳定；格式号与旧版例外不进摘要',async()=>{
  assert.deepEqual(plan.week[6],['gd-r-D4']);
  assert.equal(plan.exceptions['2026-12-09'],'gd-r-D4');
  assert.equal(artifact.format,2);
  assert.equal(artifact.hash,await contentHash(plan));
  assert.equal('legacyExceptions' in artifact,false);
  // 旧运行时把 version、hash 以外的字段都算进摘要，对不上就不会按旧规则套用新格式
  const {version,hash,...withFormat}=artifact;
  assert.notEqual(await contentHash(withFormat),hash);
  assert.deepEqual(await release(plan,artifact),artifact);
  const changed = {...plan,name:'调整后的计划'};
  const next = await release(changed,artifact);
  assert.equal(next.version,artifact.version+1);
  assert.notEqual(next.hash,artifact.hash);
  assert.deepEqual(await release(changed,next),next);
  const legacy={1:{'2026-12-09':'gd-r-D1'}};
  assert.deepEqual(await release(changed,{...next,legacyExceptions:legacy}),{...next,legacyExceptions:legacy});
  for (const bad of [{1:'坏'},{x:{}},{1:{'12-09':'gd-r-D1'}},[]])
    await assert.rejects(release(changed,{...next,legacyExceptions:bad}),/日期例外/);
});

test('生成器：未知内置动作、无效组数、缺失周引用、休息倒置均拒绝；支持秒数',()=>{
  for (const edit of [s=>s.days[0].exercises[0].id='000000',s=>s.days[0].exercises[0].sets=0,
    s=>s.week[6]=['D8'],s=>s.days[0].exercises[0].restSeconds=[180,120]]) {
    const s=structuredClone(source);edit(s);assert.throws(()=>compile(s,known));
  }
  const timed=structuredClone(source), x=timed.days[0].exercises[0];
  delete x.reps;x.seconds=30;
  assert.equal(compile(timed,known).routines[0].ex[0].sec,30);
});

test('合并新增/改名/删除计划；过去覆盖不动、未来无效引用清理、没同步过的自排不覆盖',()=>{
  const old=structuredClone(demo);
  old.routines=[{id:'gd-r-D1',name:'旧名',ex:[]},{id:'retired',name:'已删',ex:[]}];
  old.dayPlan={'2026-11-30':'retired','2026-12-04':'retired','2026-12-09':'rest','2026-12-15':'gd-r-D1','2026-12-16':'other'};
  const before=structuredClone(old);
  const {state:next,synced}=mergePlan(old,plan,today,known);
  assert.deepEqual(old,before);
  assert.deepEqual(next.routines,plan.routines);
  assert.deepEqual(next.dayPlan,{'2026-11-30':'retired','2026-12-15':'gd-r-D1','2026-12-16':'other',...plan.exceptions,'2026-12-09':'rest'});
  assert.deepEqual(synced,{'2026-12-12':'rest'}); // 只记同步真正写入的日期
  for (const key of Object.keys(old).filter(k=>!['routines','week','dayPlan','customEx'].includes(k))) assert.strictEqual(next[key],old[key],key);
  assert.deepEqual(mergePlan(next,plan,today,known,synced),{state:next,synced});
  assert.deepEqual(mergePlan({...old,dayPlan:{}},plan,'2027-01-01',known),{state:{...next,dayPlan:{}},synced:{}});
});

test('按日期覆盖：新增、修改、撤回跟随新版；用户改过或清掉的、过去的、同步前自排的日期不动',()=>{
  const v1=dated({'2026-12-02':'D1','2026-12-05':'D1','2026-12-06':'rest','2026-12-07':'D4','2026-12-08':'D4','2026-12-09':'D1'});
  const v2=dated({'2026-12-02':'D4','2026-12-05':'D4','2026-12-07':'rest','2026-12-08':'D4','2026-12-09':'D1','2026-12-10':'D4','2026-12-11':'rest'});
  const phone={...demo,routines:plan.routines,queue:{ids:['gd-r-D1']},rotation:{on:true},dayPlan:{'2026-12-11':'gd-r-D1'}};
  const first=mergePlan(phone,v1,'2026-12-01',known);
  assert.deepEqual(first.synced,v1.exceptions);
  // 同步后用户在手机上把 12-07 改成 D1、清掉 12-08
  const edited={...first.state,dayPlan:{...first.state.dayPlan,'2026-12-07':'gd-r-D1'}};
  delete edited.dayPlan['2026-12-08'];
  const second=mergePlan(edited,v2,today,known,first.synced);
  assert.deepEqual(second.state.dayPlan,{
    '2026-12-02':'gd-r-D1', // 过去的日期：不动
    '2026-12-05':'gd-r-D4', // 修改
    '2026-12-07':'gd-r-D1', // 用户改过：保留用户的
    '2026-12-09':'gd-r-D1', // 没变
    '2026-12-10':'gd-r-D4', // 新增
    '2026-12-11':'gd-r-D1', // 同步前就自己排的：不覆盖
  }); // 12-06 撤回后删除；12-08 用户清掉的不补回
  // 记录保留用户改过的日期上次同步的值，以后的版本也不接管
  assert.deepEqual(second.synced,{'2026-12-05':'gd-r-D4','2026-12-07':'gd-r-D4','2026-12-08':'gd-r-D4','2026-12-09':'gd-r-D1','2026-12-10':'gd-r-D4'});
  for (const key of ['queue','rotation','scheduleMode','workouts','bodyweight','measurements','active','unit','lang','targetW','weekStart'])
    assert.strictEqual(second.state[key],phone[key],key);
  const v3=dated({'2026-12-07':'D4','2026-12-08':'D1','2026-12-10':'rest'});
  const third=mergePlan(second.state,v3,'2026-12-06',known,second.synced);
  assert.deepEqual(third.state.dayPlan,{'2026-12-02':'gd-r-D1','2026-12-05':'gd-r-D4','2026-12-07':'gd-r-D1','2026-12-10':'rest','2026-12-11':'gd-r-D1'});
  assert.deepEqual(third.synced,{'2026-12-07':'gd-r-D4','2026-12-08':'gd-r-D4','2026-12-10':'rest'});
  // 用户把某天改回同步写的值，之后又跟随新版
  const back=mergePlan({...third.state,dayPlan:{...third.state.dayPlan,'2026-12-07':'gd-r-D4'}},dated({'2026-12-07':'rest'}),'2026-12-06',known,third.synced);
  assert.equal(back.state.dayPlan['2026-12-07'],'rest');
});

test('自定义只追加、同名同部位复用现有 ID，已占用的冲突 ID 不覆盖',()=>{
  const x=plan.customEx[0], keep={...x,id:'my-id',desc:'保留'}, state={...demo,customEx:[keep]};
  const n=mergePlan(state,plan,today,known).state;
  assert.equal(n.customEx[0],keep);
  assert.equal(n.routines[0].ex[1].id,'my-id');
  assert.equal(n.customEx.length,plan.customEx.length);
  assert.equal(mergePlan({...demo,customEx:[{...x,n:'私人动作'}]},plan,today,known),null);
});

function device(state=demo) {
  const data=new Map([['gym_state_v1',JSON.stringify(state)]]);
  let reloads=0;
  const storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  return {data,storage,count:()=>reloads, run:(doc,day=today)=>syncPlan({load:async()=>doc,storage,today:()=>day,known,reload:()=>reloads++})};
}
test('示例计划只初始化空白设备，已有模板或临时排课不会被覆盖',async()=>{
  const sample=await release({...plan, sampleOnly:true},null);
  for (const state of [demo, {routines:[],week:{1:['mine']}}, {routines:[],week:{},dayPlan:{'2031-01-01':'rest'}}]) {
    const d=device(state), before=new Map(d.data);
    assert.equal(await d.run(sample),false);
    assert.deepEqual(d.data,before);
  }
  const d=device({routines:[],week:{}});
  assert.equal(await d.run(sample),true);
  assert.equal(d.count(),1);
  assert.deepEqual(JSON.parse(d.data.get('gym_state_v1')).routines,plan.routines);
});
const stored = (d,key='gym_state_v1') => JSON.parse(d.data.get(key));
test('状态先备份后落盘，仅刷新一次；同版、旧版不覆盖后续手工修改',async()=>{
  const d=device();assert.ok(await d.run(artifact));
  const bak=stored(d,'gd:gym-plan:before-v'+artifact.version);
  assert.deepEqual(bak.routines,demo.routines);assert.deepEqual(bak.week,demo.week);
  assert.deepEqual(stored(d,RECORD),{version:artifact.version,dates:plan.exceptions});
  d.data.set('gym_state_v1','手工修改');const before=new Map(d.data);
  for(const version of [artifact.version,artifact.version-1]) assert.equal(await d.run({...artifact,version}),false);
  assert.deepEqual(d.data,before);assert.equal(d.count(),1);
});
test('同步把写过的日期记在本机，下一版据此改值或撤回，用户改过的日期保留',async()=>{
  const doc1=await release(dated({'2026-12-05':'D1','2026-12-06':'rest','2026-12-07':'D4'}),null);
  const doc2=await release(dated({'2026-12-05':'D4','2026-12-06':'D4'}),doc1);
  const d=device({...demo,routines:plan.routines,dayPlan:{}});
  assert.ok(await d.run(doc1,'2026-12-01'));
  assert.deepEqual(stored(d,RECORD),{version:1,dates:doc1.exceptions});
  const s=stored(d);s.dayPlan['2026-12-06']='gd-r-D1';d.data.set('gym_state_v1',JSON.stringify(s));
  assert.ok(await d.run(doc2));
  assert.deepEqual(stored(d).dayPlan,{'2026-12-05':'gd-r-D4','2026-12-06':'gd-r-D1'});
  assert.deepEqual(stored(d,RECORD),{version:2,dates:{'2026-12-05':'gd-r-D4','2026-12-06':'rest'}});
  assert.equal(d.data.get('gd:gym-plan:version'),'2');assert.equal(d.count(),2);
});
test('旧版本没有记录时的兼容：按随版发布的旧例外与同步前备份认出旧运行时写过的日期',async()=>{
  const v1=dated({'2026-12-05':'D1','2026-12-06':'rest','2026-12-09':'D1'});
  const doc2=await release(dated({'2026-12-05':'D4','2026-12-09':'D4','2026-12-10':'D4'}),
    {...await release(v1,null),legacyExceptions:{1:v1.exceptions}});
  assert.equal(doc2.version,2);
  // 旧运行时在 12-01 同步第 1 版：12-09 用户事先排了 D1 所以没写；之后用户把 12-06 改成 D4。没有记录。
  const phone = prior => {
    const d=device({...demo,routines:plan.routines,dayPlan:{'2026-12-05':'gd-r-D1','2026-12-06':'gd-r-D4','2026-12-09':'gd-r-D1'}});
    d.data.set('gd:gym-plan:version','1');
    if (prior) d.data.set('gd:gym-plan:before-v1',JSON.stringify({version:0,routines:[],week:{},dayPlan:prior}));
    return d;
  };
  for (const record of [undefined,'坏',JSON.stringify({version:7,dates:{}})]) {
    const d=phone({'2026-12-09':'gd-r-D1'});
    if (record) d.data.set(RECORD,record);
    assert.ok(await d.run(doc2));
    assert.deepEqual(stored(d).dayPlan,{'2026-12-05':'gd-r-D4','2026-12-06':'gd-r-D4','2026-12-09':'gd-r-D1','2026-12-10':'gd-r-D4'});
    assert.deepEqual(stored(d,RECORD),{version:2,dates:{'2026-12-05':'gd-r-D4','2026-12-06':'rest','2026-12-10':'gd-r-D4'}});
  }
  // 同步前备份也没有：当前值仍等于旧版例外的日期按同步写的算
  const noBackup=phone(null);assert.ok(await noBackup.run(doc2));
  assert.equal(stored(noBackup).dayPlan['2026-12-09'],'gd-r-D4');
  // 新版不带旧版例外：退回只补空着的日期，并开始记录
  const {legacyExceptions,...bare}=doc2;
  const old=phone({'2026-12-09':'gd-r-D1'});assert.ok(await old.run(bare));
  assert.deepEqual(stored(old).dayPlan,{'2026-12-05':'gd-r-D1','2026-12-06':'gd-r-D4','2026-12-09':'gd-r-D1','2026-12-10':'gd-r-D4'});
  assert.deepEqual(stored(old,RECORD),{version:2,dates:{'2026-12-10':'gd-r-D4'}});
});
test('坏载荷、格式号不符、摘要不符（含结构仍合法的篡改）、损坏本机状态及备份写失败都不动',async()=>{
  const changed={...plan,week:{}}, {format,...noFormat}=artifact;
  for (const doc of [null,{}, {...artifact,version:1.5},{...artifact,name:'篡改'},noFormat,{...artifact,format:3},
    {...artifact,...changed,hash:await contentHash(changed)}]) {
    const d=device(), before=new Map(d.data);assert.equal(await d.run(doc),false);assert.deepEqual(d.data,before);
  }
  const d=device();d.data.set('gym_state_v1','[]');assert.equal(await d.run(artifact),false);assert.equal(d.data.size,1);
  const f=device();f.storage.setItem=()=>{throw Error('空间不足')};
  assert.equal(await f.run(artifact),false);assert.equal(f.data.get('gym_state_v1'),JSON.stringify(demo));assert.equal(f.count(),0);
});
test('记录或版本写失败时整次回滚：训练状态、同步记录、版本号保持原样',async()=>{
  for (const failing of [RECORD,'gd:gym-plan:version']) {
    const d=device(), set=d.storage.setItem;
    d.data.set('gd:gym-plan:version','1');d.data.set(RECORD,JSON.stringify({version:1,dates:{}}));
    const before=new Map(d.data);
    d.storage.setItem=(k,v)=>{if(k===failing)throw Error('空间不足');set(k,v);};
    assert.equal(await d.run({...artifact,version:2}),false,failing);
    d.data.delete('gd:gym-plan:before-v2');
    assert.deepEqual(d.data,before,failing);assert.equal(d.count(),0);
  }
});
