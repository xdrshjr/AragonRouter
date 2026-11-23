import { queryAll } from '@/lib/db';
import { percentile } from '@/lib/agent/preflight-stats';

/** What the administrator's snapshot says about task triage in the window (spec CA2 15.4.12). */
export interface IntakeStats {
  /** Triages that finished and wrote an outcome (a queue-dropped job has none). */
  asked: number;
  hit: number;
  none: number;
  timeout: number;
  late: number;
  unparsed: number;
  /** Triages whose `USE:` sentence the safety gate refused. */
  noteRejected: number;
  /** Wait of the requests that waited; `null` without a sample. */
  p50WaitMs: number | null;
  p95WaitMs: number | null;
}

const WAIT_ROWS_MAX = 2000;

/**
 * Triage rows are `kind='reflection'` rows with `detail.mode='intake'`. `json_valid` guards every
 * `json_extract`, so one damaged row cannot fail the whole snapshot (as in `preflightWaits`).
 */
const INTAKE_ROWS = `FROM agent_runs
  WHERE kind = 'reflection' AND created_at >= ? AND json_valid(detail_json)
    AND json_extract(detail_json, '$.mode') = 'intake'
    AND json_extract(detail_json, '$.outcome') IS NOT NULL`;

interface OutcomeRow {
  outcome: string;
  n: number;
  rejected: number;
}

interface OutcomeCounts {
  byOutcome: Map<string, number>;
  rejected: number;
}

function outcomeCounts(sinceMs: number): OutcomeCounts {
  const rows = queryAll<OutcomeRow>(
    `SELECT json_extract(detail_json, '$.outcome') AS outcome, COUNT(*) AS n,
       SUM(CASE WHEN json_extract(detail_json, '$.noteRejected') = 1 THEN 1 ELSE 0 END) AS rejected
     ${INTAKE_ROWS} GROUP BY outcome`,
    [sinceMs],
  );
  const counts: OutcomeCounts = { byOutcome: new Map(), rejected: 0 };
  for (const row of rows) {
    counts.byOutcome.set(String(row.outcome), Number(row.n));
    counts.rejected += Number(row.rejected ?? 0);
  }
  return counts;
}

/** Only requests that really waited have a number: a background triage records `waitedMs: null`. */
function waitedMillis(sinceMs: number): number[] {
  return queryAll<{ waited: number }>(
    `SELECT json_extract(detail_json, '$.waitedMs') AS waited ${INTAKE_ROWS}
       AND typeof(json_extract(detail_json, '$.waitedMs')) IN ('integer', 'real')
     ORDER BY created_at DESC LIMIT ?`,
    [sinceMs, WAIT_ROWS_MAX],
  )
    .map((row) => Number(row.waited))
    .sort((a, b) => a - b);
}

/** Outcome counts and wait percentiles of the triage rows since `sinceMs` (epoch ms). */
export function intakeSummary(sinceMs: number): IntakeStats {
  const counts = outcomeCounts(sinceMs);
  const waits = waitedMillis(sinceMs);
  const read = (outcome: string): number => counts.byOutcome.get(outcome) ?? 0;
  return {
    asked: [...counts.byOutcome.values()].reduce((sum, n) => sum + n, 0),
    hit: read('hit'),
    none: read('none'),
    timeout: read('timeout'),
    late: read('late'),
    unparsed: read('unparsed'),
    noteRejected: counts.rejected,
    p50WaitMs: percentile(waits, 0.5),
    p95WaitMs: percentile(waits, 0.95),
  };
}
