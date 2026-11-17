const test=require('node:test');
const assert=require('node:assert/strict');
// Do not initialize a real DB for isolated repository checks.
const cacheId=require.resolve('../db/pool');require.cache[cacheId]={id:cacheId,filename:cacheId,loaded:true,exports:{}};
const {createConversationRepository}=require('../db/platformConversations');
test('all mappings and leases bind website owner, thread, mode and provider',async()=>{
  const calls=[];let row=null,created=0;
  const store={tx:async fn=>fn(),one:async(sql,args)=>{calls.push({sql,args});return sql.includes('FROM users')?{id:7}:row;},run:async(sql,args)=>{calls.push({sql,args});return {affectedRows:1};}};
  const repo=createConversationRepository(store);
  const first=await repo.acquire(7,'one','guide','33295753',async()=>{created++;return '123';});assert.equal(first.conversationId,'123');
  row={conversation_id:'123',busy:1};await assert.rejects(repo.acquire(7,'one','guide','33295753',()=>{throw Error('must not create');}),e=>e.statusCode===409);
  row={conversation_id:'123',busy:0};const again=await repo.acquire(7,'one','guide','33295753',()=>{throw Error('must reuse');});assert.equal(created,1);assert.notEqual(again.lease,first.lease);
  await repo.release(again);
  for(const {sql,args} of calls){assert.equal((sql.match(/\?/g)||[]).length,args.length);assert.ok(args.includes(7));}
  assert.match(calls.at(-1).sql,/lease_id=\?/);assert.ok(calls.at(-1).args.includes(again.lease));
});
