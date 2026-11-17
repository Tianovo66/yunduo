import test from 'node:test';
import assert from 'node:assert/strict';
import {diagnosisInput} from '../src/diagnosis-input.js';
import {diagnoseLearning} from '../../flight-principles-mcp/src/diagnosis.js';
test('diagnosis uses real independent first-answer counts, excluding retries and unknown assistance',()=>{
  const envelope={code:0,data:{data_source:'flyask_authenticated_database',is_demo:false,truncated:false,topics:[{topic_id:9,topic_name:'测试知识点',independent_attempts:5,independent_correct:2,historical_attempts:30,assisted_attempts:20,pending_review:3}]}};
  const mapped=diagnosisInput(envelope,6);assert.equal(mapped.topics[0].attempted,5);assert.equal(mapped.topics[0].correct,2);assert.equal(diagnoseLearning(mapped).topics[0].status,'needs_support');
  assert.equal(JSON.stringify(mapped).includes('learning_code'),false);
  for(const patch of [{is_demo:true},{truncated:true},{data_source:'answer_attempts_including_retries'}])assert.throws(()=>diagnosisInput({...envelope,data:{...envelope.data,...patch}},6));
  assert.throws(()=>diagnosisInput({code:0,data:{trend:[]}},6));
});
