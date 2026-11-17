import test from 'node:test';
import assert from 'node:assert/strict';
import { buildQuestion } from '../src/practice.js';

// Recompute from the displayed question, not the generator's hidden seed/parameters.
function solveDisplayed(topic, level, stem) {
  let match;
  if (topic === 'mach' && level === 'basic') {
    match = stem.match(/真空速为([\d.]+) km\/h，当地声速为([\d.]+) m\/s/);
    assert.ok(match); return Number(match[1]) * 1000 / 3600 / Number(match[2]);
  }
  if (topic === 'mach') {
    match = stem.match(/当地声速为([\d.]+) m\/s，目标马赫数为([\d.]+)/);
    assert.ok(match); return Number(match[1]) * Number(match[2]) * 3600 / 1000;
  }
  if (topic === 'lift' && level === 'basic') {
    match = stem.match(/空气密度([\d.]+) kg\/m³、真空速([\d.]+) m\/s、参考机翼面积([\d.]+) m²、升力系数([\d.]+)/);
    assert.ok(match); return Number(match[1]) * Number(match[2]) ** 2 * Number(match[3]) * Number(match[4]) / 2;
  }
  if (topic === 'lift') {
    match = stem.match(/初始升力为([\d.]+) N，真空速由([\d.]+) m\/s增至([\d.]+) m\/s/);
    assert.ok(match); return Number(match[1]) * (Number(match[3]) / Number(match[2])) ** 2;
  }
  if (level === 'basic') {
    match = stem.match(/1g失速速度为([\d.]+) m\/s，载荷因数为([\d.]+)/);
    assert.ok(match); return Number(match[1]) * Math.sqrt(Number(match[2]));
  }
  match = stem.match(/失速速度从([\d.]+) m\/s变为([\d.]+) m\/s/);
  assert.ok(match); return (Number(match[2]) / Number(match[1])) ** 2;
}

// Generator pick periods: mach lcm(4,40)=40; lift lcm(2,40,300,3000,30000)=30000;
// stall lcm(4,30)=60. Enumerate a complete period for all currently authored templates.
for (const [topic, period] of [['mach', 40], ['lift', 30000], ['stall', 60]]) {
  for (const level of ['basic', 'transfer']) {
    test(`${topic}/${level}: every parameter combination matches the displayed problem`, t => {
      const stems = new Set();
      for (let seed = 0; seed < period; seed++) {
        const q = buildQuestion(topic, level, seed);
        const shown = solveDisplayed(topic, level, q.stem);
        assert.ok(Number.isFinite(q.answer) && q.answer >= 0);
        assert.ok(Math.abs(q.answer - shown) < 1e-8 * Math.max(1, shown), q.stem);
        assert.ok(q.tolerance > 0 && q.tolerance < 1);
        assert.ok(q.assumptions.length >= 2);
        // Verify that all higher seeds reduce to the same mathematical period, including the maximum seed.
        const equivalent = seed + Math.floor((999999 - seed) / period) * period;
        assert.deepEqual(buildQuestion(topic, level, equivalent), q);
        stems.add(q.stem);
      }
      assert.ok(stems.size >= 12);
      t.diagnostic(`当前模板的不同题干数量：${stems.size}；仅说明参数覆盖，不代表独立知识点或教学效果。`);
    });
  }
}
