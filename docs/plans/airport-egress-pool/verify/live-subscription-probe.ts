/**
 * Design-document probe for §附录 A / AC-1 / AC-18 of this spec.
 *
 * It runs the **shipped** subscription pipeline (`fetchSubscription` + `parseSubscription` +
 * `engineForProtocol`) against the live test airport and prints a machine-checkable summary,
 * so the "48 行 · vless 33 · hysteria2 15" claim in the design document is evidence produced by
 * the code that actually ships, not by an ad-hoc `fetch` in a shell.
 *
 * It deliberately lives under `docs/plans/` instead of `src/` or `tests/`: it is evidence for
 * the design document, not a shipped test (adding it to `tests/` would change the suite the
 * review gate counts). The token never appears in this file - it is read from
 * `SUBSCRIPTION_URL` so no credential lands in git.
 *
 * Build + run (PowerShell, from the repo root):
 *
 *     node_modules/.bin/esbuild docs/plans/airport-egress-pool/verify/live-subscription-probe.ts `
 *       --bundle --platform=node --format=esm `
 *       --outfile=docs/plans/airport-egress-pool/verify/.build/live-subscription-probe.mjs
 *
 *     $env:SUBSCRIPTION_URL='https://<airport-host>/<path>?token=<token>'
 *     node docs/plans/airport-egress-pool/verify/.build/live-subscription-probe.mjs
 */

import { engineForProtocol } from '../../../../src/lib/egress/nodes/validation';
import { nodeFingerprint } from '../../../../src/lib/egress/subscribe/fingerprint';
import { fetchSubscription, redactSubscriptionUrl } from '../../../../src/lib/egress/subscribe/fetch';
import { isInformationalName, type ParsedNode } from '../../../../src/lib/egress/subscribe/node-shape';
import { parseSubscription } from '../../../../src/lib/egress/subscribe/parse';

function histogram(values: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const value of values) counts[value] = (counts[value] ?? 0) + 1;
  return counts;
}

/**
 * The same accounting `dedupeParsed()` (subscribe/sync.ts) performs, recomputed from the parse
 * output so the sync report's `skipped` total can be explained item by item.
 *
 * `kept` must match what actually lands in the node table, which is the point: the design
 * document quotes these three counters.
 */
function dedupeAccounting(nodes: readonly ParsedNode[]): {
  kept: number;
  duplicateEndpoint: number;
  informationalEntry: number;
  superseded: number;
} {
  const byFingerprint = new Map<string, ParsedNode>();
  let duplicateEndpoint = 0;
  let superseded = 0;
  for (const node of nodes) {
    const fingerprint = nodeFingerprint(node);
    const existing = byFingerprint.get(fingerprint);
    if (!existing) {
      byFingerprint.set(fingerprint, node);
      continue;
    }
    if (existing.informational && !node.informational) {
      byFingerprint.set(fingerprint, node);
      superseded += 1;
      continue;
    }
    duplicateEndpoint += 1;
  }
  let kept = 0;
  let informationalEntry = 0;
  for (const node of byFingerprint.values()) {
    if (node.informational) informationalEntry += 1;
    else kept += 1;
  }
  return { kept, duplicateEndpoint, informationalEntry, superseded };
}

async function main(): Promise<void> {
  const url = process.env.SUBSCRIPTION_URL;
  if (!url) {
    console.error('SUBSCRIPTION_URL is not set - pass the test airport subscription URL.');
    process.exitCode = 2;
    return;
  }

  const fetched = await fetchSubscription(url);
  const report = parseSubscription(fetched.body);
  const fingerprints = new Set(report.nodes.map((node) => nodeFingerprint(node)));
  const informational = report.nodes.filter((node) => isInformationalName(node.name));
  const engines = report.nodes.map((node) => engineForProtocol(node.protocol));

  console.log(
    JSON.stringify(
      {
        subscription: redactSubscriptionUrl(url),
        transport: {
          bytes: fetched.bytes,
          contentType: fetched.contentType,
          userinfo: fetched.userinfo,
        },
        parse: {
          format: report.format,
          nodes: report.nodes.length,
          skipped: report.skipped.length,
          uniqueFingerprints: fingerprints.size,
          protocols: histogram(report.nodes.map((node) => node.protocol)),
          engines: histogram(engines),
          informationalNames: informational.map((node) => node.name),
          dedupe: dedupeAccounting(report.nodes),
          names: report.nodes.map((node) => node.name).slice(0, 5),
        },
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
