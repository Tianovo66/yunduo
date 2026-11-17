const {fail}=require('../services/learningEvidence');
const bytes=value=>Buffer.byteLength(JSON.stringify(value),'utf8');
const topicTerms=text=>new Set(String(text).normalize('NFKC').toLowerCase().match(/[a-z][a-z0-9_-]+|[\p{Script=Han}]{2}/gu)||[]);
function selectAgentHistory(messages,message,maxBytes=6500) {
  const list=messages.filter(m=>['user','assistant'].includes(m.role)).map(m=>({role:m.role,content:String(m.content)}));
  const current=list.at(-1)?.role==='user'?list.pop():{role:'user',content:message};
  const turns=[];for(const m of list){if(m.role==='user'||!turns.length)turns.push([]);turns.at(-1).push(m);}
  const terms=topicTerms(message),followup=/^(?:那|它|这个|那个|这两个|所以|为什么|继续|还有|不懂|不会|刚才|刚刚|之前|上面|上一|再|详细|具体|现在|当前|目前|我刚才|我刚刚|仅|只|把|其余|其他)/u.test(message.trim())||(message.length<80&&/更正|重算|恢复|其余不变|其他不变/u.test(message))||(message.length<24&&/详细|展开|举例|解释一下|什么意思/u.test(message));
  const selected=[];let used=0;
  for(let i=turns.length-1;i>=0;i--){
    const turn=turns[i].map(m=>m.role==='assistant'&&!/来源|出处|哪份|文档|哪条|引用/u.test(message)?{...m,content:m.content.replace(/\n\n资料：[\s\S]*$/u,'')}:m);
    const sameTopic=turn.some(m=>[...topicTerms(m.content)].some(t=>terms.has(t)));
    if(!sameTopic&&!(followup&&i>=turns.length-3))continue;
    const size=bytes(turn);if(used+size>maxBytes)continue;
    selected.unshift(...turn);used+=size;if(selected.length>=6)break;
  }
  // Keep current input, attachments and question context verbatim. Stored
  // conversations and authoritative first answers are never rewritten.
  return [...selected,current];
}
function prepareAgentRequest(options,remaining) {
  const messages=options.messages.map(m=>({...m}));let trimmed=false;
  const bound=()=>bytes({messages,tools:options.tools})+128;
  // Remove old complete turns only. The current user and every following
  // assistant tool_call / tool reply remain intact and in order.
  while(bound()+Math.min(options.maxTokens||3500,512)>remaining){
    const lastUser=messages.findLastIndex(m=>m.role==='user');
    const first=messages.findIndex(m=>m.role!=='system');
    if(first<0||first>=lastUser)break;
    let next=first+1;while(next<lastUser&&messages[next].role!=='user')next++;
    messages.splice(first,next-first);trimmed=true;
  }
  // Structured answer calls have optional history inside their JSON payload.
  // Preserve its most recent turn and the entire question/evidence/tool result.
  if(bound()+512>remaining&&messages.length===2&&messages[1].role==='user'){
    let payload;try{payload=JSON.parse(messages[1].content);}catch{}
    if(payload&&typeof payload.question==='string'&&Array.isArray(payload.conversation)){
      const last=payload.conversation.at(-1);
      const minimum=last?.role==='user'&&last.content!==payload.question?3:2;
      while(payload.conversation.length>minimum&&bound()+512>remaining){
        let remove=1;
        while(remove<payload.conversation.length&&payload.conversation[remove].role!=='user')remove++;
        if(payload.conversation.length-remove<minimum)break;
        payload.conversation.splice(0,remove);
        messages[1].content=JSON.stringify(payload);trimmed=true;
      }
    }
  }
  const inputBound=bound(),output=Math.min(options.maxTokens||3500,remaining-inputBound);
  if(inputBound>65000||output<128)throw fail(429,'当前必要内容超过剩余额度，请缩小问题范围或稍后重试');
  return {...options,messages,maxTokens:output,inputBound,contextTrimmed:trimmed};
}
module.exports={selectAgentHistory,prepareAgentRequest};
