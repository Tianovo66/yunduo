// Bind envelope only to the evidence API response, never an LLM output or user text.
export function diagnosisInput(envelope,practiceBudget){
  if(envelope?.code!==0 || !envelope.data || envelope.data.data_source!=='flyask_authenticated_database' || envelope.data.is_demo!==false || envelope.data.truncated)throw Error('需要未截断的真实本人知识点证据，不能使用趋势、演示或模型生成的统计');
  const evidence=envelope.data;
  if(!Number.isSafeInteger(practiceBudget) || practiceBudget<1 || practiceBudget>50)throw Error('练习数量须为1—50');
  if(!Array.isArray(evidence.topics) || evidence.topics.length<1 || evidence.topics.length>100)throw Error('需要1—100个真实知识点，请缩小学科范围；不静默丢弃记录');
  const seen=new Set();
  const topics=evidence.topics.map(t=>{
    if(!Number.isSafeInteger(t.topic_id) || t.topic_id<1 || seen.has(t.topic_id) || typeof t.topic_name!=='string' || !t.topic_name.trim() || t.topic_name.length>100)throw Error('知识点标识、名称或去重状态无效');
    seen.add(t.topic_id);
    if(!Number.isSafeInteger(t.independent_attempts) || !Number.isSafeInteger(t.independent_correct) || t.independent_attempts<0 || t.independent_attempts>100000 || t.independent_correct<0 || t.independent_correct>t.independent_attempts)throw Error('独立首答证据无效，不能猜测或补填');
    return {topic_id:String(t.topic_id),topic_name:t.topic_name,attempted:t.independent_attempts,correct:t.independent_correct};
  });
  return {practice_budget:practiceBudget,topics};
}
