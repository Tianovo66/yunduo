const path = require('node:path');
const mysql = require('mysql2/promise');
const { getDdlStatements, TABLE_ORDER } = require('../db/schema');
const env = require('dotenv').parse(require('node:fs').readFileSync(path.join(__dirname, '../.env')));

async function main() {
  const database = 'flyask_test';
  if (env.DB_NAME === database || (env.TEST_DB_NAME && env.TEST_DB_NAME !== database)) {
    throw new Error('TEST_DATABASE_CONFIGURATION_MISMATCH');
  }
  const connection = await mysql.createConnection({
    host: '127.0.0.1', port: 13307, database,
    user: env.DB_USER, password: env.DB_PASSWORD, connectTimeout: 5000,
  });
  try {
    const [[selected]] = await connection.query('SELECT DATABASE() AS name');
    if (selected.name !== database) throw new Error('UNEXPECTED_DATABASE');
    const [before] = await connection.query('SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=?', [database]);
    const existing = new Set(before.map(row => row.name));
    const missing = TABLE_ORDER.filter(name => !existing.has(name));
    const statements = getDdlStatements();
    for (const name of missing) await connection.query(statements[TABLE_ORDER.indexOf(name)]);
    const [after] = await connection.query('SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=?', [database]);
    const found = new Set(after.map(row => row.name));
    if (TABLE_ORDER.some(name => !found.has(name))) throw new Error('SCHEMA_INCOMPLETE');
    const [constraints] = await connection.query(
      'SELECT TABLE_NAME AS table_name, CONSTRAINT_NAME AS name, COLUMN_NAME AS column_name, ORDINAL_POSITION AS position, REFERENCED_TABLE_NAME AS parent FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=? AND TABLE_NAME IN (?,?,?) ORDER BY TABLE_NAME, CONSTRAINT_NAME, ORDINAL_POSITION',
      [database, 'learning_plans', 'learning_exercise_sessions', 'local_agent_threads'],
    );
    console.log(JSON.stringify({ database, missing_before: missing, expected_tables: TABLE_ORDER.length, missing_after: [], constraints }, null, 2));
  } finally {
    await connection.end();
  }
}

main().catch(error => {
  console.error(error.code || error.message);
  process.exitCode = 1;
});
