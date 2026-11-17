const db=require('./pool');
const {randomUUID}=require('node:crypto');
const {fail}=require('../services/learningEvidence');
function createConversationRepository(store=db){
  return {
    async acquire(user,thread,mode,agentId,create){
      return store.tx(async()=>{
        const learner=await store.one('SELECT id FROM users WHERE id=? FOR UPDATE',[user]);
        if(!learner)throw fail(401,'当前学生账号已失效');
        let row=await store.one('SELECT *, (lease_id IS NOT NULL AND lease_until>UTC_TIMESTAMP()) AS busy FROM platform_conversation_bindings WHERE user_id=? AND thread_key=? AND chat_mode=? AND platform=? AND agent_id=? FOR UPDATE',[user,thread,mode,'nuwa',agentId]);
        if(row?.busy)throw fail(409,'本会话正在回答，请等待完成或停止后重试');
        if(!row){
          const conversationId=await create();
          await store.run('INSERT INTO platform_conversation_bindings (user_id,thread_key,chat_mode,platform,agent_id,conversation_id) VALUES (?,?,?,?,?,?)',[user,thread,mode,'nuwa',agentId,conversationId]);
          row={conversation_id:conversationId};
        }
        const lease=randomUUID();
        await store.run('UPDATE platform_conversation_bindings SET lease_id=?,lease_until=DATE_ADD(UTC_TIMESTAMP(),INTERVAL 360 SECOND) WHERE user_id=? AND thread_key=? AND chat_mode=? AND platform=? AND agent_id=?',[lease,user,thread,mode,'nuwa',agentId]);
        return {conversationId:row.conversation_id,lease,user,thread,mode,agentId};
      });
    },
    async release(binding){
      await store.run('UPDATE platform_conversation_bindings SET lease_id=NULL,lease_until=NULL WHERE user_id=? AND thread_key=? AND chat_mode=? AND platform=? AND agent_id=? AND lease_id=?',
        [binding.user,binding.thread,binding.mode,'nuwa',binding.agentId,binding.lease]);
    },
  };
}
module.exports={createConversationRepository};
