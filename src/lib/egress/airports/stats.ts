import { queryAll } from '@/lib/db';
import { engineForProtocol } from '@/lib/egress/nodes/validation';
import type { AirportHealthSummary } from '@/lib/types';

/**
 * Per-airport health counters in one query.
 *
 * `healthy` counts `ok` **and** `unknown` — a freshly imported node is treated as usable,
 * which is exactly what `orderNodes()` does when it builds a plan. Computing the summary
 * with a different rule than the ordering would make the console promise something the
 * relay does not do.
 *
 * The rows are grouped by protocol on purpose: whether a node can be dialed at all is a
 * property of its protocol and of the engine that is configured **now**
 * (`engineForProtocol`, the same pure function `binding.ts` uses to build a plan). Reading
 * it from the `health` column instead is what made a core-less airport render
 * "40/40 healthy" next to a plan with zero usable nodes: the column is only written at
 * boot, on a stop and after a probe, so a freshly imported subscription shows `unknown`
 * for every node no matter which protocols it contains.
 */
const SUMMARY_SQL = `
  SELECT airport_id, protocol,
         COUNT(*) AS nodes,
         COALESCE(SUM(CASE WHEN health IN ('ok', 'unknown') THEN 1 ELSE 0 END), 0) AS healthy,
         COALESCE(SUM(CASE WHEN health = 'degraded' THEN 1 ELSE 0 END), 0) AS degraded,
         COALESCE(SUM(CASE WHEN health = 'failing' THEN 1 ELSE 0 END), 0) AS failing,
         COALESCE(SUM(CASE WHEN health = 'unsupported' THEN 1 ELSE 0 END), 0) AS unsupported
    FROM airport_nodes
   WHERE enabled = 1
   GROUP BY airport_id, protocol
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
  protocol: string;
  nodes: number;
  healthy: number;
  degraded: number;
  failing: number;
  unsupported: number;
}

/**
 * Fold one protocol group into the airport's counters.
 *
 * A protocol no configured engine can dial is counted **only** as `unsupported`: its
 * `ok`/`unknown` rows are not evidence that anything is usable, which is the whole point of
 * the read-time rule. For a dialable protocol the health column is the truth, and an
 * `unsupported` mark left over from a stopped core is still reported as `unsupported`.
 */
function foldGroup(summary: AirportHealthSummary, row: SummaryRow): void {
  const nodes = Number(row.nodes);
  summary.nodes += nodes;
  if (engineForProtocol(row.protocol) === 'unsupported') {
    summary.unsupported += nodes;
    return;
  }
  summary.healthy += Number(row.healthy);
  summary.degraded += Number(row.degraded);
  summary.failing += Number(row.failing);
  summary.unsupported += Number(row.unsupported);
}

/**
 * Health of every airport, keyed by id.
 *
 * The four health counters always add up to `nodes`; `cooling` overlaps on purpose.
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
    const summary = result.get(row.airport_id) ?? emptyHealthSummary();
    foldGroup(summary, row);
    result.set(row.airport_id, summary);
  }
  for (const [airportId, summary] of result) {
    summary.cooling = coolingById.get(airportId) ?? 0;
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
