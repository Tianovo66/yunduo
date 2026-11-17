const assert=require('node:assert/strict');
function assertForceResult(text,expected){
 const plain=text.normalize('NFKC').replace(/\\(?:mathrm|text)/g,'').replace(/[$*{}]/g,'').replace(/\\[,;! ]/g,' ');
 const quantities=[...plain.matchAll(/(?<![\d.])([+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?)\s*(?:N(?![\p{L}])|牛顿|牛)/giu)];
 assert.ok(quantities.length,'expected an explicit force result with unit');
 const equal=value=>Math.abs(Number(value)-expected)<=Math.max(1,Math.abs(expected))*1e-9;
 assert.ok(equal(quantities.at(-1)[1]),'final force result must be '+expected+' N');
 for(const q of quantities){
  if(equal(q[1]))continue;
  const prefix=plain.slice(0,q.index),clause=prefix.split(/[。；;\n]/u).at(-1);
  // Other forces may be labelled historical comparisons or explicitly rejected.
  // An unqualified conflicting result remains a failure, even if the expected
  // value occurs elsewhere in the answer.
  const previous=[...clause.matchAll(/原来|原值|原升力|原简化升力|最初|初始|此前|之前|原V|原.*对应|不是|并非|不应|错误值|错误结果/gu)].at(-1)?.index??-1;
  const current=[...clause.matchAll(/当前|更新后|更正后|现在|本轮|本次|重算|因此|最终|所以/gu)].at(-1)?.index??-1;
  assert.ok(previous>=0&&previous>=current,'unqualified conflicting force result '+q[1]+' N');
 }
}
module.exports={assertForceResult};
