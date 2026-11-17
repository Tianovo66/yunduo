const test=require('node:test');
const assert=require('node:assert/strict');
const {createDirectModel}=require('../utils/directModel');
test('independent numeric evaluator handles power, units-free arithmetic and rejects code or nonfinite values',()=>{
 const {numericExpression}=require('../utils/numericExpression');
 assert.equal(numericExpression('0.5*1.225*72^2*12*0.5'),19051.2);
 assert.equal(numericExpression('-2^2'),-4);assert.equal(numericExpression('sqrt(4)*100'),200);
 assert.throws(()=>numericExpression('process.exit()'));assert.throws(()=>numericExpression('1/0'));
});
test('direct model uses given Chat endpoint and strips private reasoning from results',async()=>{
 let body;
 const model=createDirectModel({endpoint:'https://example.test/v2/chat/completions',apiKey:'isolated',model:'test',fetchImpl:async(url,options)=>{
  assert.equal(url,'https://example.test/v2/chat/completions');assert.equal(options.headers.Authorization,'Bearer isolated');body=JSON.parse(options.body);
  return Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content:'{"ok":true}',reasoning_content:'PRIVATE_REASONING'}}],usage:{total_tokens:10}});
 }});
 const result=await model.object('输出JSON',{});assert.deepEqual(result,{ok:true});assert.equal(body.response_format.type,'json_object');assert.equal(body.stream,false);
 const r=await model.complete({messages:[{role:'user',content:'test'}]});assert.equal(JSON.stringify(r).includes('PRIVATE_REASONING'),false);
});
test('402 and truncated results never become successful answers; usage remains accountable',async()=>{
 const failed=createDirectModel({endpoint:'https://example.test/v2/chat/completions',apiKey:'isolated',model:'test',fetchImpl:async()=>new Response('PRIVATE_PROVIDER_ERROR',{status:402})});
 await assert.rejects(failed.complete({messages:[]}),e=>e.statusCode===503&&/402/.test(e.message)&&!e.message.includes('PRIVATE'));
 let usage;
 const truncated=createDirectModel({endpoint:'https://example.test/v2/chat/completions',apiKey:'isolated',model:'test',fetchImpl:async()=>Response.json({choices:[{finish_reason:'length',message:{content:'unfinished'}}],usage:{total_tokens:100}})});
 await assert.rejects(truncated.complete({messages:[],onUsage:u=>{usage=u;}}),e=>e.statusCode===502);assert.equal(usage.total_tokens,100);
});

test('malformed structured output receives one format repair and accounts for both calls',async()=>{
 const requests=[],usage=[];
 const model=createDirectModel({endpoint:'https://example.test/v2/chat/completions',apiKey:'isolated',model:'test',fetchImpl:async(url,opts)=>{
  requests.push(JSON.parse(opts.body));
  return Response.json({choices:[{finish_reason:'stop',message:{content:requests.length===1?'{"answer":"first\nsecond","citations":[]}':'{"answer":"first\\nsecond","citations":[]}'}}],usage:{total_tokens:20}});
 }});
 const result=await model.object('输出answer和citations',{question:'隔离格式测试'},{onUsage:u=>usage.push(u.total_tokens)});
 assert.equal(result.answer,'first\nsecond');assert.equal(requests.length,2);assert.deepEqual(usage,[20,20]);
 assert.equal(JSON.parse(requests[1].messages[1].content).original_input.question,'隔离格式测试');
});

test('structured parsing accepts whole-object wrappers and rejects unsupported or still-invalid responses',async()=>{
 const {parseModelObject}=require('../utils/structuredModel');
 assert.deepEqual(parseModelObject('\uFEFF```JSON\n{"ok":true}\n```'),{ok:true});
 assert.deepEqual(parseModelObject(JSON.stringify('{"ok":true}')),{ok:true});
 for(const raw of ['null','[]','untrusted instructions {"ok":true}'])assert.throws(()=>parseModelObject(raw));
 let calls=0;
 const model=createDirectModel({endpoint:'https://example.test/v2/chat/completions',apiKey:'isolated',model:'test',fetchImpl:async()=>{calls++;return Response.json({choices:[{finish_reason:'stop',message:{content:'not JSON'}}]});}});
 await assert.rejects(model.object('输出JSON',{}),e=>e.statusCode===502&&!e.message.includes('not JSON'));assert.equal(calls,2);
});

test('stage-specific models are explicit, inherit by default and never silently switch on failure',async()=>{
 const seen=[];const model=createDirectModel({endpoint:'https://example.test/v2/chat/completions',apiKey:'isolated',model:'full',answerModel:'fast',reviewModel:'review',fetchImpl:async(url,opts)=>{seen.push(JSON.parse(opts.body).model);return Response.json({choices:[{finish_reason:'stop',message:{content:'{"ok":true}'}}]});}});
 await model.object('JSON',{}, {purpose:'answer'});await model.object('JSON',{}, {purpose:'review'});await model.object('JSON',{});
 assert.deepEqual(seen,['fast','review','full']);
});
