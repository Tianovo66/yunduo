const {fail}=require('../services/learningEvidence');
function numericExpression(input) {
  if(typeof input!=='string'||input.length>300)throw fail(422,'数值题缺少可核对的计算表达式');
  const s=input.replace(/\s+/g,'').replace(/×/g,'*').replace(/÷/g,'/');
  const tokens=s.match(/(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|sqrt|abs|[()+\-*/^]/gi)||[];
  if(tokens.join('')!==s||tokens.length>120)throw fail(422,'计算表达式含不支持的字符');
  let i=0;
  function atom(){const t=tokens[i++];if(t==='('){const v=add();if(tokens[i++]!==')')throw fail(422,'计算表达式括号不完整');return v;}if(t==='sqrt'||t==='abs'){if(tokens[i++]!=='(')throw fail(422,'函数参数格式无效');const v=add();if(tokens[i++]!==')')throw fail(422,'函数参数括号缺失');return t==='sqrt'?Math.sqrt(v):Math.abs(v);}if(!t||!/^\d|^\./.test(t))throw fail(422,'计算表达式缺少数值');return Number(t);}
  function power(){const a=atom();return tokens[i]==='^'?(i++,Math.pow(a,unary())):a;}
  function unary(){if(tokens[i]==='+'){i++;return unary();}if(tokens[i]==='-'){i++;return -unary();}return power();}
  function mul(){let v=unary();while(['*','/'].includes(tokens[i])){const op=tokens[i++],b=unary();v=op==='*'?v*b:v/b;}return v;}
  function add(){let v=mul();while(['+','-'].includes(tokens[i])){const op=tokens[i++],b=mul();v=op==='+'?v+b:v-b;}return v;}
  const value=add();if(i!==tokens.length||!Number.isFinite(value))throw fail(422,'计算表达式不能得到有限数值');return value;
}
module.exports={numericExpression};
