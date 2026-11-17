import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnoseLearning } from '../src/diagnosis.js';
import { callTool } from '../src/tools.js';
const topic = (id, attempted, correct) => ({ topic_id: id, topic_name: id, attempted, correct });
test('sparse evidence stays unclassified even at 100 percent', () => {
  const result = diagnoseLearning({ topics: [topic('mach', 2, 2), topic('new', 0, 0)], practice_budget: 3 });
  assert.ok(result.topics.every(t => t.status === 'needs_evidence'));
  assert.equal(result.topics.find(t => t.topic_id === 'new').accuracy, null);
});
test('rule boundaries and priority with exact budget', () => {
  const input = { topics: [topic('good', 5, 4), topic('mid', 5, 3), topic('weak', 5, 2), topic('new', 0, 0)], practice_budget: 7 };
  const result = diagnoseLearning(input);
  assert.deepEqual(result.topics.map(t => t.status), ['needs_support', 'needs_evidence', 'needs_consolidation', 'review_candidate']);
  assert.equal(result.topics.reduce((n, t) => n + t.suggested_questions, 0), 7);
  assert.deepEqual(diagnoseLearning(input), result);
  assert.equal(input.topics[0].topic_id, 'good');
});
test('small budget explicitly leaves lower priorities unassigned', () => {
  const result = diagnoseLearning({ topics: [topic('good', 10, 10), topic('weak', 10, 0)], practice_budget: 1 });
  assert.deepEqual(result.topics.map(t => t.suggested_questions), [1, 0]);
});
test('reject invalid, duplicate, inconsistent and extra identifying data', () => {
  for (const input of [null, {}, { topics: [], practice_budget: 1 },
    { topics: [topic('a', 1, 2)], practice_budget: 1 },
    { topics: [topic('a', 1.5, 1)], practice_budget: 1 },
    { topics: [topic('a', 1, 1), topic(' a ', 2, 1)], practice_budget: 1 },
    { topics: [topic('a', 1, 1)], practice_budget: 0 },
    { topics: [topic('a', 1, 1)], practice_budget: 51 },
    { topics: [topic('a', 1, 1)], practice_budget: 1, student_name: 'x' }]) {
    assert.equal(callTool('diagnose_learning', input).isError, true);
  }
});
