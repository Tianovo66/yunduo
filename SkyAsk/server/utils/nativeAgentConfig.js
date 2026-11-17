function nativeAgentConfig(env) {
  const enabled = env.NUWA_NATIVE_AGENT_ENABLED;
  return {
    nativeAgentEnabled: enabled === 'false' ? false : enabled === 'true' || Boolean(env.NUWA_AGENT_API_KEY || env.NUWA_SPEED_AGENT_API_KEY),
    nativeMaintenance: env.NUWA_NATIVE_MAINTENANCE === 'true',
    nativeAgentApiKey: env.NUWA_AGENT_API_KEY || '',
    nativeSpeedAgentApiKey: env.NUWA_SPEED_AGENT_API_KEY || '',
    nativeGuideId: env.NUWA_NATIVE_GUIDE_ID || '33295753',
    nativeSpeedId: env.NUWA_NATIVE_SPEED_ID || '33301418',
  };
}
module.exports = { nativeAgentConfig };
