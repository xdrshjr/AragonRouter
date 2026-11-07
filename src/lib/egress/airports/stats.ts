import { queryAll } from '@/lib/db';
import type { AirportHealthSummary } from '@/lib/types';

/**
 * Per-airport health counters in one query.
 *
 * `healthy` counts `ok` **and** `unknown` — a freshly imported node is treated as usable,
 * which is exactly what `orderNodes()` does when it builds a plan. Computing the summary
 * with a different rule than the ordering would make the console promise something the
 * relay does not do.
 */
const SUMMARY_SQL = `
  SELECT airport_id,
         COUNT(*) AS nodes,
         COALESCE(SUM(CASE WHEN health IN ('ok', 'unknown') THEN 1 ELSE 0 END), 0) AS healthy,
         COALESCE(SUM(CASE WHEN health = 'degraded' THEN 1 ELSE 0 END), 0) AS degraded,
         COALESCE(SUM(CASE WHEN health = 'failing' THEN 1 ELSE 0 END), 0) AS failing,
         COALESCE(SUM(CASE WHEN health = 'unsupported' THEN 1 ELSE 0 END), 0) AS unsupported
    FROM airport_nodes
   WHERE enabled = 1
   GROUP BY airport_id
`;

/** Cooling nodes are counted separately because a node can be healthy *and* cooling. */
const COOLING_SQL = `
  SELECT airport_id, COUNT(*) AS cooling
    FROM airport_nodes
   WHERE enabled = 1 AND cooldown_until IS NOT NULL AND cooldown_until > ?
   GROUP BY airport_id
`;

export function emptyHealthSummary(): AirportHealthSummary {
  return { nodes: 0, healthy: 0, degraded: 0, failing: 0, unsupported: 0, cooling: 0 };
}

interface SummaryRow {
  airport_id: string;
  nodes: number;
  healthy: number;
  degraded: number;
  failing: number;
  unsupported: number;
}

/**
 * Health of every airport, keyed by id.
 *
 * @param airportIds restrict the query to these airports (`undefined` = all of them).
 * @param now clock for the cooling counter, injectable for tests.
 */
export function airportHealthSummaries(
  airportIds?: readonly string[],
  now: number = Date.now(),
): Map<string, AirportHealthSummary> {
  if (airportIds && airportIds.length === 0) return new Map();
  const filter = airportIds
    ? ` AND airport_id IN (${airportIds.map(() => '?').join(', ')})`
    : '';
  const rows = queryAll<SummaryRow>(
    `${SUMMARY_SQL.replace('WHERE enabled = 1', `WHERE enabled = 1${filter}`)}`,
    airportIds ? [...airportIds] : [],
  );
  const cooling = queryAll<{ airport_id: string; cooling: number }>(
    `${COOLING_SQL.replace('WHERE enabled = 1', `WHERE enabled = 1${filter}`)}`,
    airportIds ? [now, ...airportIds] : [now],
  );
  const coolingById = new Map(cooling.map((row) => [row.airport_id, Number(row.cooling)]));
  const result = new Map<string, AirportHealthSummary>();
  for (const row of rows) {
    result.set(row.airport_id, {
      nodes: Number(row.nodes),
      healthy: Number(row.healthy),
      degraded: Number(row.degraded),
      failing: Number(row.failing),
      unsupported: Number(row.unsupported),
      cooling: coolingById.get(row.airport_id) ?? 0,
    });
  }
  return result;
}

/** One airport's summary; a missing row means "no enabled nodes". */
export function airportHealthSummary(
  airportId: string,
  now: number = Date.now(),
): AirportHealthSummary {
  return airportHealthSummaries([airportId], now).get(airportId) ?? emptyHealthSummary();
}
