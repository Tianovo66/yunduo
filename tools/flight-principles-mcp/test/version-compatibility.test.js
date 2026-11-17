import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createHttpServer} from '../src/http.js';
import {calculationRegistry,diagnosisRegistry} from '../src/tools.js';
const versions=['2025-03-26','2025-06-18','2025-11-25'];
async function fixture(t,registry){const server=createHttpServer({registry});server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();});const url=`http://127.0.0.1:${server.address().port}/mcp`;
  return (value,version)=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream',...(version?{'MCP-Protocol-Version':version}:{})},body:JSON.stringify(value)});
}
for(const registry of [calculationRegistry,diagnosisRegistry])for(const version of versions){
  test(`${registry.name}: ${version} header initialize, notification, discovery and real tool`,async t=>{
    const post=await fixture(t,registry),init={jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:version,clientInfo:{name:'coze-compatible-isolated-test',version:'1'},capabilities:{}}};
    const response=await post(init,version);assert.equal(response.status,200);assert.equal((await response.json()).result.protocolVersion,version);
    const notice=await post({jsonrpc:'2.0',method:'notifications/initialized'},version);assert.equal(notice.status,202);assert.equal(await notice.text(),'');
    const tools=(await (await post({jsonrpc:'2.0',id:2,method:'tools/list'},version)).json()).result.tools;assert.deepEqual(tools.map(t=>t.name),registry.tools.map(t=>t.name));
    const calculation=registry===calculationRegistry;
    const output=await post({jsonrpc:'2.0',id:3,method:'tools/call',params:{name:calculation?'calculate_mach':'diagnose_learning',arguments:calculation?{true_airspeed:100,airspeed_unit:'m/s',speed_of_sound:200,sound_speed_unit:'m/s'}:{practice_budget:1,topics:[{topic_id:'isolated-topic',topic_name:'隔离测试知识点',attempted:5,correct:2}]}}},version);
    const result=(await output.json()).result;assert.equal(result.isError,false);const value=JSON.parse(result.content[0].text);if(calculation)assert.equal(value.result.value,.5);else assert.equal(value.topics[0].status,'needs_support');
  });
}
test('unknown preferred initialization version counteroffers, unsupported operational headers remain rejected',async t=>{
  const post=await fixture(t,diagnosisRegistry);
  const response=await post({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'future-version',clientInfo:{name:'isolated',version:'1'},capabilities:{}}},'future-version');
  assert.equal(response.status,200);assert.equal((await response.json()).result.protocolVersion,'2025-03-26');
  assert.equal((await post({jsonrpc:'2.0',id:2,method:'tools/list'},'future-version')).status,400);
  assert.equal((await post([{jsonrpc:'2.0',id:2,method:'tools/list'}],'2025-06-18')).status,400);
  assert.equal((await post([{jsonrpc:'2.0',id:2,method:'tools/list'}],'2025-03-26')).status,200);
});
