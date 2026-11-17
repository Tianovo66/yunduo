const test=require('node:test');
const assert=require('node:assert/strict');
const {streamVerifiedAnswer}=require('../utils/streamVerifiedAnswer');
test('verified answer chunks preserve Unicode, order and immediate mode',async()=>{
 const text='文字😀公式𝑉=20 m/s\n'.repeat(10),events=[];
 await streamVerifiedAnswer(text,e=>events.push(e),{immediate:true});
 assert.ok(events.length>1);assert.equal(events.map(e=>e.content).join(''),text);
 for(const e of events)assert.equal(e.content.isWellFormed(),true);
});
test('cancellation stops subsequent chunks',async()=>{
 const controller=new AbortController(),events=[];
 await assert.rejects(streamVerifiedAnswer('中'.repeat(100),e=>{events.push(e);controller.abort();},{signal:controller.signal}),e=>e.name==='AbortError');
 assert.equal(events.length,1);
});
