const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const code=ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/lib/buffered-task.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
function clock(){let time=0,id=0;const tasks=new Map(),exports={};
 new Function('exports','setTimeout','clearTimeout',code)(exports,(fn,wait)=>{tasks.set(++id,{at:time+wait,fn});return id;},key=>tasks.delete(key));
 return {create:exports.createBufferedTask,advance(ms){time+=ms;for(const [key,t]of [...tasks])if(t.at<=time){tasks.delete(key);t.fn();}},pending:()=>tasks.size};
}
test('100 streamed updates save bounded snapshots and flush the exact final message',()=>{
 const c=clock(),task=c.create(500),saved=[];
 for(let i=0;i<100;i++){task.schedule(()=>saved.push(i));c.advance(24);}
 task.flush();assert.equal(saved.at(-1),99);assert.ok(saved.length<=5);assert.equal(c.pending(),0);
 c.advance(1000);assert.equal(saved.length,5);
});
test('switch and pagehide flush pending writes once; account buffers remain independent',()=>{
 const c=clock(),one=c.create(),two=c.create(),saved=[];
 one.schedule(()=>saved.push('account-one-old'));one.schedule(()=>saved.push('account-one-latest'));
 two.schedule(()=>saved.push('account-two'));one.flush();one.flush();assert.deepEqual(saved,['account-one-latest']);
 two.flush();assert.deepEqual(saved,['account-one-latest','account-two']);assert.equal(c.pending(),0);
});
