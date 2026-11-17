const test=require('node:test');
const assert=require('node:assert/strict');
const {bridgeCall}=require('../utils/nuwaLearning');
test('website authorization uses fixed loopback and never accepts a shared identity',async()=>{
  for(const req of [{headers:{}},{headers:{authorization:'Bearer A'},user:{service:true}},{headers:{authorization:'Bearer A','x-skyask-service-token':'shared'}}])
    await assert.rejects(bridgeCall(req,'/authorize',{},()=>{throw Error('must not call');}),e=>e.statusCode===401);
  const result=await bridgeCall({headers:{authorization:'Bearer student_A'},user:{id:1}},'/authorize',{consent:true,scopes:['learning:read','learning:practice']},async(url,init)=>{
    assert.equal(url,'http://127.0.0.1:3473/plugins/nuwa-learning/authorize');assert.equal(init.headers.Authorization,'Bearer student_A');
    assert.equal(JSON.parse(init.body).userId,undefined);return Response.json({code:0,data:{learning_code:'x'.repeat(32)}});
  });assert.equal(result.learning_code.length,32);
});
