/**
 * Read-only evidence collector for the "agent video submission fails" diagnosis.
 *
 * Run on the production host with the bundled Node 22 binary:
 *   /opt/node22/bin/node query-media-jobs.mjs [/opt/aragon-router/data/aragon.db]
 *
 * It never writes: the database handle is opened readOnly.
 */
import { DatabaseSync } from 'node:sqlite';

const dbPath = process.argv[2] ?? '/opt/aragon-router/data/aragon.db';
const db = new DatabaseSync(dbPath, { readOnly: true });

function dump(title, sql, params = []) {
  console.log(`\n=== ${title} ===`);
  const rows = db.prepare(sql).all(...params);
  for (const row of rows) console.log(JSON.stringify(row));
  console.log(`(${rows.length} rows)`);
}

dump(
  'recent media jobs',
  `SELECT id, capability_id, provider_id, status, phase, upstream_task_id, model,
          error_code, error_message, origin, attempts, poll_count,
          created_at, updated_at, finished_at, deadline_at, user_id, api_key_id
     FROM media_jobs
    ORDER BY created_at DESC
    LIMIT 15`,
);

dump(
  'recent media request logs',
  `SELECT id, created_at, status, path, capability, error, model,
          capability_provider_id, job_id, latency_ms, attempts, credential_attempts,
          egress_attempts, capability_units, user_id
     FROM request_logs
    WHERE capability IS NOT NULL
    ORDER BY id DESC
    LIMIT 25`,
);

dump(
  'recent capability events',
  `SELECT id, created_at, capability_id, provider_id, credential_id, kind,
          from_health, to_health, status, detail, actor
     FROM capability_events
    ORDER BY id DESC
    LIMIT 20`,
);
