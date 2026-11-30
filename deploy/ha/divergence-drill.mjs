#!/usr/bin/env node
// Verification helper for the HA divergence guard. NOT part of the deployment:
// it exists so the guard can be exercised on purpose, and it is deleted again by
// the runbook after the drill.
//
//   node divergence-drill.mjs insert   # add one row the primary never wrote
//   node divergence-drill.mjs clear    # remove it again
//   node divergence-drill.mjs count    # print the marker row count

import { DatabaseSync } from 'node:sqlite';

const DB = process.argv[3] ?? '/opt/aragon-router/data/aragon.db';
const action = process.argv[2];
const db = new DatabaseSync(DB);

if (action === 'insert') {
  db.prepare(
    `INSERT INTO request_logs (status, model, path, protocol, created_at)
     VALUES (200, 'divergence-probe', '/api/v1/messages', 'anthropic', datetime('now'))`,
  ).run();
  console.log('inserted 1 divergence-probe row');
} else if (action === 'clear') {
  const info = db.prepare("DELETE FROM request_logs WHERE model = 'divergence-probe'").run();
  console.log(`deleted ${info.changes} divergence-probe row(s)`);
} else if (action === 'count') {
  const row = db.prepare("SELECT COUNT(*) AS c FROM request_logs WHERE model = 'divergence-probe'").get();
  console.log(Number(row.c));
} else {
  console.error('usage: divergence-drill.mjs <insert|clear|count> [db]');
  process.exit(2);
}
db.close();
