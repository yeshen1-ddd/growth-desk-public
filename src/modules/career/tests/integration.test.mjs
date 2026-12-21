import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {parseCompanyImport,companyRecord} from '../logic.js';
import {validateJdReport} from '../ai-prompts.js';
import {parseReply} from '../../../core/ai-bridge.js';
import {createMemoryDB} from '../../../core/db.js';

test('公开示例公司文件可整批写入框架表，再导入全部识别为重复',async()=>{
  const text=await readFile(new URL('../../../../tests/fixtures/companies.json',import.meta.url),'utf8');
  const rows=JSON.parse(text), first=parseCompanyImport(text);
  assert.ok(rows.length>0);assert.deepEqual(first.errors,[]);assert.equal(first.data.length,rows.length);
  const db=createMemoryDB(),now='2026-01-01T00:00:00Z';
  await db.putMany('companies',first.data.map((r,i)=>companyRecord(r,{id:String(i),now})));
  const again=parseCompanyImport(text,await db.getAll('companies'));
  assert.deepEqual(again.data,[]);assert.equal(again.duplicates.length,rows.length);
});
test('框架 AI 桥接从代码块提取 JD，并通过回调拒绝捏造的简历证据',()=>{
  const resume='实现订单查询', report={matchScore:8,verdict:'投',matches:[{point:'查询开发',evidence:resume}],hardRequirements:[],gaps:[],resumeEdits:[],interviewQuestions:[]};
  const reply='分析如下：\n```json\n'+JSON.stringify(report)+'\n```';
  assert.deepEqual(parseReply(reply,v=>validateJdReport(v,resume)).data,report);
  assert.equal(parseReply(reply,v=>validateJdReport(v,'另一段简历')).ok,false);
});
