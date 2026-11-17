const test=require('node:test');
const assert=require('node:assert/strict');
const {selectAgentHistory,prepareAgentRequest}=require('../utils/agentContext');

test('recalculation retains a recent correction even without matching topic words',()=>{
 const messages=[{role:'user',content:'先计算升力，ρ=1.2、V=10、S=2、CL=0.5。'},
  {role:'assistant',content:'升力为60 N。'},{role:'user',content:'把V更正为20m/s，同时把CL改为0.25。'},
  {role:'assistant',content:'已更新两个参数。'},{role:'user',content:'现在重算升力，是否仍是最初的四倍？'}];
 const selected=selectAgentHistory(messages,messages.at(-1).content);
 assert.ok(selected.some(m=>m.role==='user'&&m.content===messages[2].content));
 assert.ok(selected.findIndex(m=>m.content===messages[0].content)<selected.findIndex(m=>m.content===messages[2].content));
});

test('current-parameter follow-up retains three complete recent turns within its byte limit',()=>{
 const previous=[{role:'user',content:'把速度恢复10m/s，其他不变，重算'}, {role:'assistant',content:'已恢复，结果30 N。'},
  {role:'user',content:'解释固定参数时的平方关系'}, {role:'assistant',content:'与速度平方成正比。'},
  {role:'user',content:'当前密度、面积和CL分别是什么'}, {role:'assistant',content:'1.2 kg/m³、2 m²、0.25。'}];
 const question='我刚才的真空速现在是多少';
 const selected=selectAgentHistory([...previous,{role:'user',content:question}],question);
 assert.deepEqual(selected.slice(0,-1),previous);
});
test('history removes unrelated turns and repeated source footers, preserving the current input verbatim',()=>{
 const current='当前题目：质量=3000kg，力臂=2.55m。学生原文：我不会。';
 const old=[{role:'user',content:'解释雷暴'},{role:'assistant',content:'雷暴说明'},{role:'user',content:'MEL是什么'},{role:'assistant',content:'MEL说明\n\n资料：旧目录/文件.md'},{role:'user',content:current}];
 const copy=JSON.stringify(old),history=selectAgentHistory(old,'MEL和MMEL有什么区别');
 assert.equal(history.at(-1).content,current);assert.ok(history.some(m=>m.content==='MEL说明'));assert.ok(!JSON.stringify(history).includes('解释雷暴'));assert.equal(JSON.stringify(old),copy);
});

test('short follow-ups retain the recent turn, and source questions retain its document name',()=>{
 const pair=[{role:'user',content:'MEL是什么'},{role:'assistant',content:'MEL说明\n\n资料：《运行规则》'}];
 const detail=selectAgentHistory([...pair,{role:'user',content:'请详细解释一下'}],'请详细解释一下');assert.equal(detail[0].content,'MEL是什么');
 const source=selectAgentHistory([...pair,{role:'user',content:'刚才的来源是哪份文档？'}],'刚才的来源是哪份文档？');assert.match(source[1].content,/《运行规则》/);
});
test('budget fitting drops old complete turns without splitting a live tool exchange or current input',()=>{
 const tail=[{role:'user',content:'原始作答 12.50m/s'},{role:'assistant',content:null,tool_calls:[{id:'call1',function:{name:'search'}}]},{role:'tool',tool_call_id:'call1',content:'真实原文'}];
 const options={maxTokens:900,messages:[{role:'system',content:'规则'},{role:'user',content:'旧'.repeat(2000)},{role:'assistant',content:'过时回答'},...tail]};
 const prepared=prepareAgentRequest(options,2000);
 assert.equal(prepared.contextTrimmed,true);assert.deepEqual(prepared.messages.slice(-3),tail);assert.equal(options.messages.length,6);assert.ok(prepared.inputBound+prepared.maxTokens<=2000);
});
test('structured evidence and the latest turn remain intact; available output budget can be used',()=>{
 const payload={question:'当前问题',sources:[{id:'s1',text:'原文公式和单位，不可裁剪'}],conversation:[{role:'user',content:'旧'.repeat(2000)},{role:'assistant',content:'旧解释'},{role:'user',content:'最近题干'},{role:'assistant',content:'最近答案'}]};
 const p=prepareAgentRequest({maxTokens:1800,messages:[{role:'system',content:'规则'},{role:'user',content:JSON.stringify(payload)}]},1800);
 const after=JSON.parse(p.messages[1].content);assert.deepEqual(after.sources,payload.sources);assert.deepEqual(after.conversation,payload.conversation.slice(-2));assert.equal(after.question,payload.question);
 assert.throws(()=>prepareAgentRequest({messages:[{role:'user',content:'大'.repeat(3000)}]},400),e=>e.statusCode===429);
});

test('structured trimming preserves the latest full exchange before an enriched current input',()=>{
 const conversation=[
  {role:'user',content:'旧'.repeat(2000)},
  {role:'assistant',content:'旧回答'},
  {role:'user',content:'力臂从哪里量起？'},
  {role:'assistant',content:'从同一参考基准面量起，需保留正负号。'},
  {role:'user',content:'我不会。\n当前题目上下文：质量3000kg，力臂2.55m。'}
 ];
 const payload={question:'我不会',conversation,sources:[{id:'s1',text:'真实参考基准面原文'}],verified_tools:[{status:'awaiting_answer'}]};
 const options={maxTokens:1800,messages:[{role:'system',content:'规则'},{role:'user',content:JSON.stringify(payload)}]};
 const original=JSON.stringify(options);
 const p=prepareAgentRequest(options,2000),after=JSON.parse(p.messages[1].content);
 assert.equal(p.contextTrimmed,true);
 assert.deepEqual(after.conversation,conversation.slice(-3));
 assert.deepEqual(after.sources,payload.sources);
 assert.deepEqual(after.verified_tools,payload.verified_tools);
 assert.equal(after.question,payload.question);
 assert.equal(JSON.stringify(options),original);
 assert.ok(p.inputBound+p.maxTokens<=2000);
});
