/**
 * Evidence summary: how often the paid media POSTs died with `submission_unknown`, how fast
 * they died, and how the same transport trouble polluted the credential health timeline.
 *
 * Read-only. Run on the router host:
 *   /opt/node22/bin/node submission-unknown-summary.mjs [/opt/aragon-router/data/aragon.db]
 */
import { DatabaseSync } from 'node:sqlite';

const dbPath = process.argv[2] ?? '/opt/aragon-router/data/aragon.db';
const db = new DatabaseSync(dbPath, { readOnly: true });

function rows(title, sql) {
  console.log(`\n=== ${title} ===`);
  for (const row of db.prepare(sql).all()) console.log(JSON.stringify(row));
}

// Video jobs that never got an upstream task id: the submission itself was classified unknown.
rows(
  'video jobs that died at submission (all time)',
  `SELECT j.created_at, j.model, j.error_code, l.latency_ms, l.status AS client_status,
          l.capability_units, j.api_key_id IS NOT NULL AS via_api_key
     FROM media_jobs j
     LEFT JOIN request_logs l ON l.job_id = j.id
    WHERE j.error_code = 'submission_unknown'
    ORDER BY j.created_at`,
);

rows(
  'how many paid media POSTs ended as submission_unknown, by capability',
  `SELECT capability,
          COUNT(*) AS calls,
          MIN(latency_ms) AS min_ms,
          MAX(latency_ms) AS max_ms,
          SUM(capability_units) AS units_spent,
          GROUP_CONCAT(DISTINCT status) AS client_status
     FROM request_logs
    WHERE error = 'submission_unknown'
    GROUP BY capability`,
);

rows(
  'credential health damage blamed on the upstream (ai_video)',
  `SELECT e.created_at, e.kind, e.from_health, e.to_health, e.detail, e.actor
     FROM capability_events e
    WHERE e.capability_id = 'ai_video' AND e.kind = 'health_changed'
    ORDER BY e.created_at`,
);

rows(
  'total video calls vs failures',
  `SELECT (SELECT COUNT(*) FROM request_logs WHERE capability = 'ai_video') AS video_calls,
          (SELECT COUNT(*) FROM request_logs WHERE capability = 'ai_video'
             AND error = 'submission_unknown') AS unknown_submissions`,
);
