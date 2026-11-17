const test=require('node:test');
const assert=require('node:assert/strict');
let pings=0;
const pool=require.resolve('../db/pool'),business=require.resolve('../services/agentTools');
require.cache[pool]={id:pool,filename:pool,loaded:true,exports:{ping:async()=>{pings++;}}};
require.cache[business]={id:business,filename:business,loaded:true,exports:{getLearningOverview:async user=>({bound_user:user}),searchQuestions:async()=>({list:[]})}};
const {resolveUserId,processMessage}=require('../mcp/common');
test('personal MCP identity is exclusively trusted transport context; service/env/model selectors cannot replace it',()=>{
  process.env.SKYASK_MCP_USER_ID='99';
  assert.throws(()=>resolveUserId({userId:99}));assert.throws(()=>resolveUserId({userId:2},{userId:1}));
  assert.throws(()=>resolveUserId({userId:'1'},{userId:1}));assert.equal(resolveUserId({userId:1},{userId:1}),1);assert.equal(resolveUserId({}, {userId:1}),1);
});
test('RPC rejects private calls before DB access and preserves same-person legacy callers',async()=>{
  let reply;await processMessage({id:1,method:'tools/call',params:{name:'getLearningOverview',arguments:{userId:2}}},value=>{reply=value;},{userId:1});
  assert.ok(reply.error);assert.equal(pings,0);
  await processMessage({id:2,method:'tools/call',params:{name:'getLearningOverview',arguments:{userId:1}}},value=>{reply=value;},{userId:1});
  assert.deepEqual(JSON.parse(reply.result.content[0].text),{bound_user:1});assert.equal(pings,1);
  await processMessage({id:3,method:'tools/call',params:{name:'getLearningOverview',arguments:{userId:1}}},value=>{reply=value;},{key:'service'});
  assert.ok(reply.error);assert.equal(pings,1);
});
