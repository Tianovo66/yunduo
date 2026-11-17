const test=require('node:test');
const assert=require('node:assert/strict');
const {createNuwaPracticeVerifier}=require('../services/nuwaPracticeSync');

test('Nuwa practice verifier accepts only the fixed loopback signed-status service',async()=>{
  const token='a'.repeat(48)+'.'+'b'.repeat(43);let seen;
  const verifier=createNuwaPracticeVerifier({fetchImpl:async(url,init)=>{seen={url,init};return Response.json({status:'graded',record_saved:true});}});
  assert.equal((await verifier.status(token)).status,'graded');assert.equal(seen.url,'http://127.0.0.1:3472/plugins/original-practice/aviation/status');
  assert.deepEqual(JSON.parse(seen.init.body),{exercise_token:token});
  for(const endpoint of ['https://example.com/status','http://localhost:3472/plugins/original-practice/aviation/status','http://127.0.0.1:3472/other'])
    assert.throws(()=>createNuwaPracticeVerifier({endpoint}));
  await assert.rejects(verifier.status('fake'),e=>e.statusCode===400);
});
