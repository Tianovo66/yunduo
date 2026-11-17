const {test}=require('node:test');
const assert=require('node:assert/strict');
const {assertForceResult}=require('./helpers/numeric-oracle.cjs');
test('numeric oracle checks the final result and rejects contradictory equations',()=>{
 assertForceResult('原值为60 N；更正后L=240 N。',240);
 assertForceResult('不是240 N，而是120 N。',120);
 assertForceResult('L=120.0 牛顿。',120);
 assertForceResult('若以最初条件计算，L0=60 N。按更新后参数重算，L1=120 N，因此是2倍。',120);
 assert.throws(()=>assertForceResult('L=120 N；60×4=240 N，因此以本轮为准结果120 N。',240));
 assert.throws(()=>assertForceResult('L=120 N；因此升力240 N。',240));
 assert.throws(()=>assertForceResult('240 N出现在参考中，当前结果60 N。',240));
 assert.throws(()=>assertForceResult('因此L′=4L。',240));
 assert.throws(()=>assertForceResult('原值60 N，当前结果999 N，因此最终120 N。',120));
});
