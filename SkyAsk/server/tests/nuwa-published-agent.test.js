const test=require('node:test');
const assert=require('node:assert/strict');
const {createPublishedAgent}=require('../utils/nuwaPublishedAgent');
const event=(eventType,data)=>`data: ${JSON.stringify({eventType,data})}\r\n\r\n`;
test('official published Agent uses published conversation endpoints and server-only key',async()=>{
  const calls=[],chunks=[],usage=[],activity=[];
  const client=createPublishedAgent({apiKey:'isolated-private-key',fetchImpl:async(url,init)=>{
    calls.push({url,init});if(url.endsWith('/conversation/add'))return Response.json({code:'0000',data:1545551});
    const secret='x'.repeat(32),internal='a'.repeat(48)+'.'+'b'.repeat(43);
    return new Response(event('PROCESSING',{input:secret})+event('MESSAGE',{type:'THINK',role:'ASSISTANT',text:'private reasoning'})+
      event('MESSAGE',{type:'PROCESS_OUTPUT',role:'ASSISTANT',text:'reference answer'})+event('FINAL_RESULT',{success:true,outputText:`本次练习 ${secret} ${internal}`,totalTokens:17,promptTokens:10,completionTokens:7}));
  }});
  assert.equal(await client.create('33295753'),'1545551');
  const result=await client.chat({conversationId:'1545551',message:'给我出题',variables:{learning_code:'x'.repeat(32)},onChunk:v=>chunks.push(v),onUsage:v=>usage.push(v),onActivity:()=>activity.push(true)});
  assert.equal(chunks.length,1);assert.equal(activity.length,1);assert.equal(usage[0].total_tokens,17);
  assert.doesNotMatch(result,/private reasoning|reference answer|x{32}|a{48}/);
  const create=JSON.parse(calls[0].init.body);assert.equal(create.devMode,false);assert.equal(create.agentId,33295753);
  const chat=JSON.parse(calls[1].init.body);assert.equal(chat.message,'给我出题');assert.equal(chat.variableParams.learning_code,'x'.repeat(32));
  assert.equal(chat.debug,false);assert.equal(chat.model,undefined);
  assert.ok(calls.every(c=>c.url.startsWith('https://agent.nuwax.com/api/v1/chat/')));
  assert.equal(calls[1].init.headers.Authorization,'Bearer isolated-private-key');
});
test('split Unicode SSE frames render one authoritative final answer',async()=>{
  const bytes=new TextEncoder().encode(event('FINAL_RESULT',{success:true,outputText:'载重平衡基础题：请作答。'}));
  let i=0;const response=new Response(new ReadableStream({pull(controller){if(i>=bytes.length)return controller.close();controller.enqueue(bytes.slice(i,i+3));i+=3;}}));
  const client=createPublishedAgent({apiKey:'isolated',fetchImpl:async()=>response});
  assert.equal(await client.chat({conversationId:'123',message:'题目'}),'载重平衡基础题：请作答。');
});
test('failure, truncated completion and invalid IDs fail closed without leaking upstream body',async()=>{
  let stops=0;
  const client=createPublishedAgent({apiKey:'isolated',fetchImpl:async(url)=>{
    if(url.endsWith('/stop')){stops++;return Response.json({code:'0000'});}
    return new Response(event('MESSAGE',{role:'ASSISTANT',type:'CHAT',text:'partial'}));
  }});
  await assert.rejects(client.chat({conversationId:'123',message:'问题'}),/未收到最终/);assert.equal(stops,1);
  const failed=createPublishedAgent({apiKey:'isolated',fetchImpl:async()=>new Response('private-key or backend details',{status:401})});
  await assert.rejects(failed.create('123'),e=>e.message.includes('401')&&!e.message.includes('private-key'));
  await assert.rejects(client.chat({conversationId:'../other',message:'问题'}));
  await assert.rejects(client.create(Number.MAX_SAFE_INTEGER+1));
  assert.throws(()=>createPublishedAgent({apiKey:''}));
});
test('actual platform HTTP 402 final-result shape becomes a clear failure, not an answer',async()=>{
  const client=createPublishedAgent({apiKey:'isolated',fetchImpl:async url=>url.endsWith('/stop')?Response.json({code:'0000'}):new Response(event('FINAL_RESULT',{success:false,error:'402 Payment Required from POST http://private-model-gateway/chat/completions',outputText:null}))});
  let output=false;await assert.rejects(client.chat({conversationId:'123',message:'问题',onChunk:()=>{output=true;}}),e=>e.statusCode===503&&e.message.includes('402')&&!e.message.includes('private-model-gateway'));
  assert.equal(output,false);
});
