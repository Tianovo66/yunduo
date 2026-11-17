// Explicit, opt-in live provider smoke test. Uses synthetic questions only.
const fs = require('node:fs');
const path = require('node:path');
const config = require('../config/env');
const { nuwaStreamChat } = require('../utils/nuwaClient');
const { localSystemPrompt } = require('../utils/aiConnection');

async function main() {
  if (!config.nuwa.apiKey) throw new Error('NUWA_API_KEY 未配置');
  const results = [];
  const modes = process.argv.includes('--guide-only') ? ['guide'] : ['speed', 'guide'];
  for (const mode of modes) {
    const start = Date.now();
    let chunks = 0;
    const model = mode === 'guide' ? config.nuwa.agentGuideId : config.nuwa.agentSpeedId;
    try {
      const reply = await nuwaStreamChat({
        model, temperature: 0.3, maxTokens: 1024,
        messages: [
          { role: 'system', content: localSystemPrompt(mode) },
          { role: 'user', content: '学习测试题：机翼迎角是哪个夹角？A. 弦线与相对气流方向的夹角；B. 机身与地平线的夹角。请用不超过150字帮助我学习。' },
        ],
        signal: AbortSignal.timeout(60000),
        onChunk: () => { chunks++; },
      });
      const result = { mode, model, ok: true, elapsedMs: Date.now() - start, chunks, reply };
      results.push(result);
      console.log(JSON.stringify(result));
    } catch (error) {
      const result = { mode, model, ok: false, elapsedMs: Date.now() - start, error: error.message };
      results.push(result);
      console.log(JSON.stringify(result));
      break;
    }
  }
  const suffix = modes.length === 1 ? '-guide-recheck' : '';
  const output = path.resolve(__dirname, `../../../output/aic2026/tests/ai-live-smoke-20261009${suffix}.json`);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify({ testedAt: new Date().toISOString(), scope: 'provider client only; synthetic question; no database', results }, null, 2));
  if (results.length !== modes.length || results.some(x => !x.ok)) process.exitCode = 1;
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
