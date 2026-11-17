// Explicit integration gate: isolated tables in an existing *_test database only.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const config = require('../config/env');
const db = require('../db/pool');
const { getDdlStatements } = require('../db/schema');
const { createSecurityBudgets } = require('../db/securityBudgets');
const suffix = crypto.randomBytes(5).toString('hex');
const names = ['security_daily_usage', 'security_ai_leases'];
const replace = sql => names.reduce((s, n) => s.replaceAll(n, `${n}_${suffix}`), sql);
const isolated = Object.fromEntries(['one', 'run'].map(k => [k, (sql, args) => db[k](replace(sql), args)]));
isolated.tx = fn => db.tx(fn);
async function main() {
  assert.match(config.db.name, /_test$/, 'Use an isolated *_test database, never production');
  await db.ping();
  try {
    for (const ddl of getDdlStatements().filter(s => names.some(n => s.includes(`EXISTS ${n} (`)))) await db.q(replace(ddl));
    const limits = { ...config, aiDailyMax: 2000, aiIpDailyMax: 10000, aiGlobalDailyMax: 20000, aiMaxConcurrent: 8, registerIpDailyMax: 2, registerGlobalDailyMax: 3 };
    const a = createSecurityBudgets(isolated, limits), b = createSecurityBudgets(isolated, limits);
    const first = await a.reserve(1, '192.0.2.1', 1500);
    await first.settle(true, 1000);
    assert.equal((await b.usage(1)).used, 1000);
    const results = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => (i % 2 ? a : b).reserve(1, '192.0.2.1', 800)));
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    for (const r of results.filter(r => r.status === 'rejected')) assert.ok([409, 429].includes(r.reason.statusCode), `Unexpected DB failure: ${r.reason.code || r.reason.message}`);
    assert.equal((await a.usage(1)).used, 1800);
    await results.find(r => r.status === 'fulfilled').value.settle(false);
    assert.equal((await a.usage(1)).used, 1000);
    const active = await a.reserve(2, '192.0.2.2', 1000);
    await Promise.all([active.settle(true, 500), active.settle(false)]);
    assert.equal((await b.usage(2)).used, 500);
    await a.registerAttempt('192.0.2.3'); await b.registerAttempt('192.0.2.3');
    await assert.rejects(a.registerAttempt('192.0.2.3'), e => e.statusCode === 429);
    console.log(JSON.stringify({ ok: true, database: config.db.name, checks: ['real DDL', 'cross-instance accounting', 'concurrent admission', 'atomic rollback', 'idempotent settlement', 'durable registration cap'] }));
  } finally {
    for (const name of names) await db.q(`DROP TABLE IF EXISTS ${name}_${suffix}`);
  }
}
main().catch(e => { console.error(e.message); process.exitCode = 1; }).finally(() => db.close());
