const test = require('node:test');
const assert = require('node:assert/strict');
const { nativeAgentConfig } = require('../utils/nativeAgentConfig');
test('published keys enable native integration; explicit false stays authoritative', () => {
  assert.equal(nativeAgentConfig({}).nativeAgentEnabled, false);
  assert.equal(nativeAgentConfig({ NUWA_AGENT_API_KEY: 'isolated' }).nativeAgentEnabled, true);
  assert.equal(nativeAgentConfig({ NUWA_SPEED_AGENT_API_KEY: 'isolated' }).nativeAgentEnabled, true);
  assert.equal(nativeAgentConfig({ NUWA_AGENT_API_KEY: 'isolated', NUWA_NATIVE_AGENT_ENABLED: 'false' }).nativeAgentEnabled, false);
  assert.equal(nativeAgentConfig({ NUWA_NATIVE_AGENT_ENABLED: 'true' }).nativeAgentEnabled, true);
});
test('maintenance only enabled explicitly', () => {
  assert.equal(nativeAgentConfig({ NUWA_NATIVE_MAINTENANCE: 'true' }).nativeMaintenance, true);
  assert.equal(nativeAgentConfig({ NUWA_NATIVE_MAINTENANCE: 'false' }).nativeMaintenance, false);
});
