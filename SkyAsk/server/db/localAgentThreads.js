const db=require('./pool');
const {randomUUID}=require('node:crypto');
const {fail}=require('../services/learningEvidence');
async function acquire(user,thread,mode) {
  const lease=randomUUID();
  return db.tx(async()=>{
    await db.run('INSERT IGNORE INTO local_agent_threads (user_id,thread_key,mode,state_json) VALUES (?,?,?,?)',[user,thread,mode,'{}']);
    const row=await db.one('SELECT * FROM local_agent_threads WHERE user_id=? AND thread_key=? AND mode=? FOR UPDATE',[user,thread,mode]);
    if(row.lease_until&&new Date(row.lease_until+'Z').getTime()>Date.now())throw fail(409,'本会话正在处理上一条消息，请稍后重试');
    await db.run('UPDATE local_agent_threads SET lease_id=?,lease_until=DATE_ADD(UTC_TIMESTAMP(),INTERVAL 360 SECOND) WHERE id=?',[lease,row.id]);
    return {id:row.id,lease,state:typeof row.state_json==='string'?JSON.parse(row.state_json):row.state_json};
  });
}
async function save(binding) {
  await db.run('UPDATE local_agent_threads SET state_json=?,updated_at=UTC_TIMESTAMP() WHERE id=? AND lease_id=?',[JSON.stringify(binding.state),binding.id,binding.lease]);
}
async function release(binding) {
  await db.run('UPDATE local_agent_threads SET state_json=?,lease_id=NULL,lease_until=NULL,updated_at=UTC_TIMESTAMP() WHERE id=? AND lease_id=?',[JSON.stringify(binding.state),binding.id,binding.lease]);
}
module.exports={acquire,save,release};
