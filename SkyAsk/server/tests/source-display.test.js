const test=require('node:test');
const assert=require('node:assert/strict');
const {sourceDisplayName,sourceDisplayNames}=require('../utils/sourceDisplay');
test('student sources show document names, not storage paths or knowledge point IDs',()=>{
 assert.equal(sourceDisplayName({file:'民航法规/04-民航局规章/106-小型商业运输和空中游览运营人运行合格审定规则.md'}),'《小型商业运输和空中游览运营人运行合格审定规则》');
 assert.equal(sourceDisplayName({file:'飞行原理/正文/《大型飞机公共航空运输承运人运行合格审定规则》（CCAR-121）.md'}),'《大型飞机公共航空运输承运人运行合格审定规则》（CCAR-121）');
 assert.equal(sourceDisplayName({file:'飞行原理/KP-C03-009_翼型升力产生原理.md'}),'《翼型升力产生原理》');
 assert.deepEqual(sourceDisplayNames([{file:'一/教材.md'},{file:'二/教材.md'}]),['《教材》']);
});
