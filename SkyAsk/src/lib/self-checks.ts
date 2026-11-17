import { api } from './api';

export type CheckTopic = 'mach' | 'lift' | 'stall';
export type CheckPurpose = 'initial' | 'transfer' | 'review';
export interface CheckResult {
  correct: boolean; submittedAnswer: number; expectedAnswer: number; answerUnit: string;
  reasoning: string; confidence: 'sure' | 'unsure'; hintUsed: boolean;
  evidenceCode: string; evidenceLabel: string; explanationSteps: string[];
  errorHypothesis: string | null; gradedAt: string; reviewDueAt: string; limitations: string[];
}
export interface SelfCheck {
  id: string; topic: CheckTopic; topicName: string; purpose: CheckPurpose; difficulty: string;
  parentId: string | null; stem: string; answerUnit: string; assumptions: string[];
  expiresAt: string; hintUsed: boolean; hint?: string; result: CheckResult | null; reviewDueAt: string | null;
}
export interface SelfCheckOverview {
  topics: { id: CheckTopic; name: string }[]; recent: SelfCheck[]; counts: Record<string, number>; due: SelfCheck[]; basis: string;
}
async function data<T>(promise: ReturnType<typeof api.get<{ code: number; message: string; data: T }>>): Promise<T> {
  const response = await promise;
  if (response.data.code !== 0) throw new Error(response.data.message);
  return response.data.data;
}
export const selfCheckService = {
  overview: () => data<SelfCheckOverview>(api.get('/learning/self-checks')),
  start: (topic: CheckTopic, purpose: CheckPurpose = 'initial', parentId?: string) =>
    data<SelfCheck>(api.post('/learning/self-checks', { topic, purpose, ...(parentId ? { parent_id: parentId } : {}) })),
  hint: (id: string) => data<{ hint: string; hintUsed: boolean }>(api.post(`/learning/self-checks/${id}/hint`, {})),
  answer: (id: string, answer: number, reasoning: string, confidence: 'sure' | 'unsure') =>
    data<CheckResult>(api.post(`/learning/self-checks/${id}/answer`, { answer, reasoning, confidence })),
};
