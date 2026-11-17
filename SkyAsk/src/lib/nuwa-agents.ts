// Public published-page IDs read from the owner's 2026-10-18 .agent exports.
// No API key, FlyAsk identity, question, or learning record belongs in these URLs.
export const NUWA_AGENTS = {
  guide: { id: '33295753', label: '学习版', description: '跟着提示，一步一步理解问题' },
  speed: { id: '33301418', label: '快速版', description: '直接提问，查看结论与关键解释' },
} as const;
export type NuwaMode = keyof typeof NUWA_AGENTS;
export const nuwaAgentUrl = (mode: NuwaMode) => `https://agent.nuwax.com/app/${NUWA_AGENTS[mode].id}`;
