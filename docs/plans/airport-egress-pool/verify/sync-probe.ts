/**
 * Design-document probe #2: the shipped sync pipeline against the live test airport, twice,
 * on a throwaway in-memory database.
 *
 * Purpose: turn AC-1 (import counts) and AC-2 (a second sync is a no-op) of this spec from
 * "planned" into "measured", and print the per-protocol / per-engine breakdown the console will
 * show. Nothing is written outside the process - `DATABASE_PATH` is `:memory:`.
 *
 * Run (PowerShell, from the repo root):
 *
 *     npx esbuild docs/plans/airport-egress-pool/verify/sync-probe.ts --bundle `
 *       --platform=node --format=esm `
 *       --outfile=docs/plans/airport-egress-pool/verify/.build/sync-probe.mjs
 *
 *     $env:SUBSCRIPTION_URL='https://<host>/<path>?token=<token>'
 *     $env:ENCRYPTION_KEY='<64 hex chars>'
 *     $env:DATABASE_PATH=':memory:'
 *     node docs/plans/airport-egress-pool/verify/.build/sync-probe.mjs
 */

import { createHash, randomBytes } from 'node:crypto';
import { createAirport } from '../../../../src/lib/egress/airports/crud';
import { listAirportRows } from '../../../../src/lib/egress/airports/repository';
import { airportHealthSummary } from '../../../../src/lib/egress/airports/stats';
import { previewEgressPlan, putProviderEgress } from '../../../../src/lib/egress/binding';
import { countNodes, listNodeRows } from '../../../../src/lib/egress/nodes/repository';
import { assertSubscriptionUrl, redactSubscriptionUrl } from '../../../../src/lib/egress/subscribe/fetch';
import { syncAirport, type SyncReport } from '../../../../src/lib/egress/subscribe/sync';
import { execute } from '../../../../src/lib/db';

/** AC-18: the shipped URL guard, exercised on the addresses the review asked about. */
function ssrfMatrix(url: string): Record<string, string> {
  const cases: Record<string, string> = {
    public: url,
    loopback: 'https://127.0.0.1/sub',
    loopbackV6: 'https://[::1]/sub',
    linkLocal: 'https://169.254.169.254/latest/meta-data',
    private: 'https://10.0.0.5/sub',
    ipv6Private: 'https://[fe80::1]/sub',
    plainHttp: 'http://example.com/sub',
  };
  const verdicts: Record<string, string> = {};
  for (const [name, candidate] of Object.entries(cases)) {
    try {
      assertSubscriptionUrl(candidate, false);
      verdicts[name] = 'accepted';
    } catch (error) {
      verdicts[name] = `rejected: ${error instanceof Error ? error.message : String(error)}`;
    }
  }
  verdicts.redactedHint = redactSubscriptionUrl(url);
  return verdicts;
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 12);
}

function countBy(values: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const value of values) counts[value] = (counts[value] ?? 0) + 1;
  return counts;
}

function summarise(report: SyncReport): Record<string, unknown> {
  return {
    status: report.status,
    dryRun: report.dryRun,
    format: report.format,
    added: report.added,
    updated: report.updated,
    removed: report.removed,
    unchanged: report.unchanged,
    skipped: report.skipped,
    nodesReported: report.nodes.length,
    error: report.error,
  };
}

async function main(): Promise<void> {
  const url = process.env.SUBSCRIPTION_URL;
  if (!url) {
    console.error('SUBSCRIPTION_URL is not set.');
    process.exitCode = 2;
    return;
  }
  process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY ?? randomBytes(32).toString('hex');
  process.env.DATABASE_PATH = ':memory:';

  const airport = createAirport({
    name: `probe-${digest(url)}`,
    subscriptionUrl: url,
    autoSync: false,
  });

  const dryRun = await syncAirport({ airportId: airport.id, dryRun: true, actor: 'probe' });
  const first = await syncAirport({ airportId: airport.id, dryRun: false, actor: 'probe' });
  const second = await syncAirport({ airportId: airport.id, dryRun: false, actor: 'probe' });
  const page = listNodeRows({ airportId: airport.id, limit: 200 });
  const inventory = {
    stored: countNodes({ airportId: airport.id }),
    protocols: countBy(page.rows.map((row) => row.protocol)),
    health: countBy(page.rows.map((row) => row.health)),
    enabled: page.rows.filter((row) => row.enabled === 1).length,
    uniqueCoreNames: new Set(page.rows.map((row) => row.core_name)).size,
    publicParamsLeakSecret: page.rows.some((row) =>
      JSON.stringify(row.params_json ?? '').includes('password'),
    ),
    summary: airportHealthSummary(airport.id),
  };

  const providerId = `probe-provider-${digest(url)}`;
  execute(
    `INSERT INTO providers (id, name, protocol, base_url, api_key_enc, enabled, created_at)
     VALUES (?, ?, 'anthropic', 'https://api.anthropic.com', 'sealed', 1, ?)`,
    [providerId, 'probe-upstream', Date.now()],
  );
  putProviderEgress(providerId, { mode: 'airport', strategy: 'round-robin', airportIds: [airport.id] });

  console.log(
    JSON.stringify(
      {
        dryRun: summarise(dryRun),
        firstApply: summarise(first),
        secondApply: summarise(second),
        inventory,
        egressPreview: previewEgressPlan(providerId),
        ssrfGuard: ssrfMatrix(url),
        airports: listAirportRows({}).rows.map((row) => ({
          name: row.name,
          nodeCount: row.node_count,
          lastSyncStatus: row.last_sync_status,
          trafficTotalBytes: row.traffic_total_bytes,
          expiresAt: row.subscription_expires_at,
        })),
      },
      null,
      2,
    ),
  );
}

main().catch((error: unknown) => {
  console.error('probe failed:', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
