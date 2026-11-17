// Run with pnpm nuwa:check; never prints API keys, conversation IDs or tokens.
require('dotenv').config({ path: require('node:path').resolve(__dirname, '../.env') });
const { nativeAgentConfig } = require('../utils/nativeAgentConfig');
const { createPublishedAgent } = require('../utils/nuwaPublishedAgent');
const settings = nativeAgentConfig(process.env);
(async () => {
  const configurationOnly = process.argv.includes('--configuration-only');
  let failed = false;
  for (const mode of ['guide', 'speed']) {
    const apiKey = mode === 'guide' ? settings.nativeAgentApiKey : settings.nativeSpeedAgentApiKey || settings.nativeAgentApiKey;
    const agentId = mode === 'guide' ? settings.nativeGuideId : settings.nativeSpeedId;
    if (configurationOnly) {
      console.log(JSON.stringify({ mode, enabled: settings.nativeAgentEnabled, maintenance: settings.nativeMaintenance, configured: Boolean(apiKey), agent_id: agentId }));
      continue;
    }
    if (settings.nativeMaintenance) {
      console.log(JSON.stringify({ mode, ok: false, stage: 'maintenance', message: '本地维护开关已开启；确认平台恢复后关闭，再进行真实检查。' }));
      failed = true; continue;
    }
    if (!settings.nativeAgentEnabled) {
      console.log(JSON.stringify({ mode, ok: false, stage: 'configuration', message: '发布智能体接入未启用。' }));
      failed = true; continue;
    }
    try {
      const client = createPublishedAgent({ apiKey });
      const signal = AbortSignal.timeout(60000);
      const conversationId = await client.create(agentId, signal);
      await client.chat({ conversationId, signal, variables: { learning_enabled: 'false', learning_code: '', chat_mode: mode }, message: '请用一句话解释力臂的含义。不出题、不读取个人记录。' });
      console.log(JSON.stringify({ mode, ok: true, final_result: true }));
    } catch (error) {
      failed = true;
      const safe = error.statusCode ? error.message : '网络连接或平台响应异常，未取得最终回答。';
      console.log(JSON.stringify({ mode, ok: false, final_result: false, status: error.statusCode || 503, message: safe }));
    }
  }
  if (failed) process.exitCode = 1;
})().catch(() => { console.error('连通性检查未完成。'); process.exitCode = 1; });
