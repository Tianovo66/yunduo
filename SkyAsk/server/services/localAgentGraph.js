// Framework orchestration only. Teaching, authorization and storage remain in
// the existing business services. There is deliberately no checkpoint replay
// or automatic node retry around non-idempotent business operations.
const {StateGraph, Annotation, START, END}=require('@langchain/langgraph');
const {fail}=require('./learningEvidence');
const {randomUUID}=require('node:crypto');

function assertLocalDiagnostics() {
  // This service has no authorization to upload student/source data to tracing
  // providers. Fail closed instead of mutating process-wide settings or relying
  // on a per-invocation callback override that the framework may not preserve.
  for(const key of ['LANGSMITH_TRACING','LANGCHAIN_TRACING_V2','LANGCHAIN_TRACING','LANGCHAIN_VERBOSE']) {
    if(!['','false','0'].includes((process.env[key]||'').trim().toLowerCase())) {
      throw fail(503,'云朵仅允许本地脱敏诊断，请关闭LangChain/LangSmith外部追踪及详细日志开关');
    }
  }
}

const AgentState=Annotation.Root({
  route:Annotation(),
  round:Annotation(),
  conversation:Annotation(),
  sources:Annotation(),
  decision:Annotation(),
  result:Annotation(),
});

function createAgentGraph(handlers,{signal,onGraphEvent,now=Date.now}={}) {
  assertLocalDiagnostics();
  const runId=randomUUID();
  // Only allowlisted metadata leaves this observer. Never emit prompts,
  // student answers, source text, tool parameters or private exercise tokens.
  const observe=value=>{try{onGraphEvent?.({run_id:runId,...value});}catch{/* diagnostics cannot change learning results */}};
  const node=(name,handler)=>async state=>{
    signal?.throwIfAborted();
    const started=now();
    observe({framework:'langgraph',node:name,state:'running',round:state.round||0});
    try {
      const update=await handler(state);
      signal?.throwIfAborted();
      observe({framework:'langgraph',node:name,state:'done',round:update.round??state.round??0,elapsed_ms:Math.max(0,now()-started)});
      return update;
    } catch(error) {
      observe({framework:'langgraph',node:name,state:'error',round:state.round||0,elapsed_ms:Math.max(0,now()-started)});
      throw error;
    }
  };
  return new StateGraph(AgentState)
    .addNode('dispatch',node('dispatch',handlers.route),{retryPolicy:{maxAttempts:1}})
    .addNode('respond',node('respond',handlers.respond),{retryPolicy:{maxAttempts:1}})
    .addNode('plan',node('plan',handlers.plan),{retryPolicy:{maxAttempts:1}})
    .addNode('tools',node('tools',handlers.tools),{retryPolicy:{maxAttempts:1}})
    .addNode('answer',node('answer',handlers.answer),{retryPolicy:{maxAttempts:1}})
    .addEdge(START,'dispatch')
    .addConditionalEdges('dispatch',s=>s.route,{respond:'respond',plan:'plan',answer:'answer'})
    .addEdge('respond',END)
    .addConditionalEdges('plan',s=>s.route,{tools:'tools',answer:'answer'})
    .addConditionalEdges('tools',s=>s.route,{plan:'plan',answer:'answer',done:END})
    .addEdge('answer',END)
    .compile();
}

function invokeAgentGraph(graph,input) {
  assertLocalDiagnostics();
  return graph.invoke(input,{recursionLimit:20,callbacks:[]});
}

module.exports={createAgentGraph,invokeAgentGraph};
