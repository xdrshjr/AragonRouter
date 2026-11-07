/**
 * C-EGRESS acceptance: the words and the tones of the airport console.
 *
 * Every badge, every toast and every empty state is decided by `airport-copy.ts`, so this
 * file is where "does the operator see a word and not just a colour" is actually proven:
 * each health value must carry a label, a tone, a tooltip sentence and a screen-reader
 * sentence, and each descriptor is pinned by its rendered text rather than by a class name.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { formatDateTimeShort } from '@/components/console/format';
import { ADMIN_REQUIRED_MESSAGE, ApiError } from '@/components/console/api';
import {
  AIRPORTS_EMPTY_TITLE, AIRPORTS_FAILURE_MESSAGE, AIRPORTS_INTRO, BULK_ACTION_LABELS,
  CORE_DISABLED_NOTE,
  DIRECT_EGRESS_LABEL, EGRESS_EXCLUSION_LABELS, HEALTH_HINTS, HEALTH_LABELS, HEALTH_TONES,
  NODES_CORE_REQUIRED_TITLE, NODES_FILTER_EMPTY_TITLE, NODES_EMPTY_TITLE, PROTOCOL_LABELS,
  SYNC_PREVIEW_TITLE, SYNC_REPORT_ROW_LIMIT, applyEnabledOverride, countSyncChanges,
  describeAirportFailure, describeAirportHealthDetail, describeAirportSummary,
  describeAirportSync, describeAutoSync, describeBulkResult, describeDeleteAirport,
  describeEgressExclusion, describeEgressExclusions, describeEgressSummary, describeEndpoint,
  describeLastCheck, describeLatency, describeLogEgress, describeNodeHealth, describeSelectAll,
  describeSelection, describeSyncApplied, describeSyncCounts, describeSyncReport,
  describeSyncReportRow, describeSyncSnapshot, describeTestSummary, describeTraffic,
  filterNodesForView, hasEgressFields, healthTone, isNodeFilterActive, needsCore, protocolHint,
  protocolLabel, relativeTime, toAirportError, toNodeQuery, visibleSyncRows,
  withEnabledOverride, withoutEnabledOverride, EMPTY_NODE_FILTERS,
} from '@/components/console/airports/airport-copy';
import {
  AIRPORT_PROTOCOLS, NODE_HEALTHS, type AirportNodePublic, type AirportPublic,
  type AirportSyncReport, type ProviderEgressPublic,
} from '@/components/console/types';

const NOW = Date.UTC(2026, 0, 2, 3, 4, 5);
const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** Every `AIRPORT_*` name a text mentions; `DEFAULT_AIRPORT_*` constants are not variables. */
function airportVariableNames(text: string): string[] {
  const names = text.match(/AIRPORT_[A-Z0-9_]+/g) ?? [];
  return [...new Set(names)].filter((name) => !name.startsWith('DEFAULT_')).sort();
}

/**
 * Every `AIRPORT_*` name that appears inside a *string literal* of a source file.
 *
 * Only the copy the operator reads counts: the identifiers of the module itself
 * (`AIRPORT_LIST_TITLE`) and constants mirrored from the server (`AIRPORT_NAME_MAX`) are not
 * configuration, and treating them as such would make the rule vacuous.
 */
function airportNamesInCopy(text: string): string[] {
  const literals = text.match(/'(?:[^'\\\n]|\\.)*'/g) ?? [];
  const names = literals.flatMap((literal) => literal.match(/AIRPORT_[A-Z0-9_]+/g) ?? []);
  return [...new Set(names)].filter((name) => !name.startsWith('DEFAULT_')).sort();
}

function airport(overrides: Partial<AirportPublic> = {}): AirportPublic {
  return {
    id: 'airport-1',
    name: 'HK-Premium',
    enabled: true,
    autoSync: true,
    syncIntervalMin: 360,
    subscriptionUrlHint: 'https://yuyun.mhlnf.cn/sub?token=[redacted]',
    lastSyncAt: '2026-01-02T01:04:05.000Z',
    lastSyncStatus: 'ok',
    lastSyncError: null,
    traffic: { uploadBytes: null, downloadBytes: null, totalBytes: null },
    expiresAt: '2026-11-23T00:00:00.000Z',
    nodeCount: 48,
    summary: { nodes: 48, healthy: 41, degraded: 2, failing: 1, unsupported: 4, cooling: 1 },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function node(overrides: Partial<AirportNodePublic> = {}): AirportNodePublic {
  return {
    id: 'node-1',
    airportId: 'airport-1',
    airportName: 'HK-Premium',
    name: 'HK-01',
    groupName: null,
    protocol: 'vless',
    server: '3.0.181.100',
    port: 50284,
    transport: 'tcp',
    security: 'reality',
    sni: 'www.example.com',
    credentialHint: '••••abcd',
    params: { pbk: 'key', sid: 'ab', fp: 'chrome', flow: 'xtls-rprx-vision' },
    coreName: 'hk-01',
    engine: 'core',
    source: 'subscription',
    enabled: true,
    position: 0,
    health: 'ok',
    consecutiveFailures: 0,
    cooldownUntil: null,
    lastLatencyMs: 182,
    lastCheckedAt: '2026-01-02T03:01:05.000Z',
    lastOkAt: '2026-01-02T03:01:05.000Z',
    lastError: null,
    missingSince: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function report(overrides: Partial<AirportSyncReport> = {}): AirportSyncReport {
  return {
    runId: 'run-1',
    status: 'ok',
    dryRun: true,
    added: 2,
    updated: 1,
    removed: 0,
    unchanged: 45,
    skipped: 0,
    nodes: [
      { fingerprint: 'fp-1', name: 'HK-01', action: 'add' },
      { fingerprint: 'fp-2', name: 'JP-02', action: 'update', reason: 'port changed' },
      { fingerprint: 'fp-3', name: 'SG-03', action: 'keep' },
    ],
    userinfo: { uploadBytes: 1024, downloadBytes: 2048, totalBytes: 500 * 1024 ** 3, expiresAt: null },
    format: 'base64',
    error: null,
    durationMs: 940,
    ...overrides,
  };
}

function binding(overrides: Partial<ProviderEgressPublic> = {}): ProviderEgressPublic {
  return {
    providerId: 'provider-1',
    mode: 'airport',
    strategy: 'failover',
    airports: [
      { id: 'airport-1', name: 'HK-Premium', position: 0, nodeCount: 48, healthy: 41 },
      { id: 'airport-2', name: 'Tokyo-Relay', position: 1, nodeCount: 12, healthy: 0 },
    ],
    pinnedNodeId: null,
    pinnedNodeName: null,
    allowDirectFallback: false,
    updatedAt: '2026-01-02T00:00:00.000Z',
    ...overrides,
  };
}

describe('health is never colour alone', () => {
  it('labels, tones, explains and announces every one of the five values', () => {
    expect(NODE_HEALTHS).toEqual(['unknown', 'ok', 'degraded', 'failing', 'unsupported']);
    for (const health of NODE_HEALTHS) {
      const described = describeNodeHealth(health);
      expect(described.label, health).toBe(HEALTH_LABELS[health]);
      expect(described.tone, health).toBe(HEALTH_TONES[health]);
      expect(described.title.length, health).toBeGreaterThan(10);
      expect(described.srText, health).toContain(described.label);
      expect(described.srText, health).toContain(described.title);
      expect(healthTone(health)).toBe(described.tone);
      expect(HEALTH_HINTS[health].length).toBeGreaterThan(10);
    }
  });

  it('uses a distinct word per value, so a badge is readable without its colour', () => {
    const labels = NODE_HEALTHS.map((health) => describeNodeHealth(health).label);
    expect(new Set(labels).size).toBe(NODE_HEALTHS.length);
    // `unsupported` is not a failure, so it must not borrow the failure tone.
    expect(describeNodeHealth('unsupported').tone).not.toBe(describeNodeHealth('failing').tone);
  });
});

describe('protocol vocabulary', () => {
  it('labels all eight protocols and degrades an unknown one to a word', () => {
    expect(AIRPORT_PROTOCOLS).toHaveLength(8);
    for (const protocol of AIRPORT_PROTOCOLS) {
      expect(protocolLabel(protocol)).toBe(PROTOCOL_LABELS[protocol]);
      expect(protocolHint(protocol).length).toBeGreaterThan(10);
    }
    expect(protocolLabel('wireguard')).toBe('Unknown');
    expect(protocolHint('wireguard')).toContain('does not know');
  });
});

describe('the airport row', () => {
  it('summarises healthy over total and the trouble underneath', () => {
    expect(describeAirportSummary(airport())).toBe('41/48 healthy');
    expect(describeAirportHealthDetail(airport())).toBe('2 degraded · 1 failing · 4 unsupported · 1 cooling');
    expect(
      describeAirportSummary(airport({ summary: { ...airport().summary, nodes: 0 }, nodeCount: 0 })),
    ).toBe('no nodes yet');
    // A summary the server left empty falls back to the row count instead of printing 0/0.
    expect(describeAirportSummary(airport({ summary: { ...airport().summary, nodes: 0 } }))).toBe(
      '41/48 healthy',
    );
    expect(describeAirportHealthDetail(airport({ summary: { nodes: 1, healthy: 1, degraded: 0, failing: 0, unsupported: 0, cooling: 0 } }))).toBeNull();
  });

  it('turns the interval into a phrase and the last sync into a badge', () => {
    expect(describeAutoSync(airport())).toBe('every 6 h');
    expect(describeAutoSync(airport({ syncIntervalMin: 30 }))).toBe('every 30 min');
    expect(describeAutoSync(airport({ autoSync: false }))).toBe('off');
    expect(describeAutoSync(airport({ syncIntervalMin: 90 }))).toBe('every 1.5 h');
    expect(describeAirportSync(airport(), NOW)).toMatchObject({ tone: 'success' });
    expect(describeAirportSync(airport({ lastSyncStatus: 'partial' }), NOW).tone).toBe('warning');
    const failed = describeAirportSync(
      airport({ lastSyncStatus: 'failed', lastSyncError: 'subscription fetch failed: timeout' }),
      NOW,
    );
    expect(failed.tone).toBe('danger');
    expect(failed.title).toContain('timeout');
    expect(describeAirportSync(airport({ lastSyncStatus: null }), NOW).text).toBe('never synced');
  });

  it('renders traffic and expiry without a locale call', () => {
    expect(describeTraffic({ uploadBytes: 1024, downloadBytes: 2048, totalBytes: 500 * 1024 ** 3 }))
      .toBe('traffic 3 KB / 500 GB');
    expect(describeTraffic(null)).toBeNull();
    expect(describeTraffic({ uploadBytes: null, downloadBytes: null, totalBytes: null })).toBeNull();
  });

  it('knows when a pool cannot be dialled at all', () => {
    expect(needsCore({ nodes: 12, healthy: 0, degraded: 0, failing: 0, unsupported: 12, cooling: 0 })).toBe(true);
    expect(needsCore({ nodes: 12, healthy: 1, degraded: 0, failing: 0, unsupported: 11, cooling: 0 })).toBe(false);
    expect(needsCore({ nodes: 0, healthy: 0, degraded: 0, failing: 0, unsupported: 0, cooling: 0 })).toBe(false);
  });

  /**
   * C-4: the install hint is the only guidance an operator gets when the engine will not
   * start, so every `AIRPORT_*` name in the copy has to be a real variable. The panel used to
   * tell people to set `AIRPORT_CORE_ENABLED`, which no accessor, no `.env.example` line and
   * no README row defines - following the instruction changed nothing, silently.
   */
  it('names only environment variables the server actually reads', () => {

    const copy = readFileSync(
      join(REPO_ROOT, 'src/components/console/airports/airport-copy.ts'),
      'utf8',
    );
    const env = readFileSync(join(REPO_ROOT, 'src/lib/env.ts'), 'utf8');
    const defined = new Set(airportVariableNames(env));
    const mentioned = airportNamesInCopy(copy);

    expect(mentioned.length).toBeGreaterThan(0);
    expect(mentioned.filter((name) => !defined.has(name))).toEqual([]);
    expect(CORE_DISABLED_NOTE).toContain('AIRPORT_CORE=mihomo');
    expect(CORE_DISABLED_NOTE).toContain('AIRPORT_CORE_BIN');
  });

  /**
   * D-1 / C-1: after a core-only subscription is imported the server reports
   * `{nodes:40, healthy:0, unsupported:40}`, and the row has to say so. The regression it
   * pins is the "40/40 healthy" cell that used to sit next to an egress plan with zero nodes.
   */
  it('never renders a pool with nothing dialable as healthy', () => {

    const coreless = airport({
      nodeCount: 40,
      summary: { nodes: 40, healthy: 0, degraded: 0, failing: 0, unsupported: 40, cooling: 0 },
    });
    expect(describeAirportSummary(coreless)).toBe('0/40 healthy');
    expect(describeAirportHealthDetail(coreless)).toBe('40 unsupported');
    expect(needsCore(coreless.summary)).toBe(true);
  });
});

describe('the node row', () => {
  it('renders the endpoint, the latency and a relative last check', () => {
    expect(describeEndpoint(node())).toBe('3.0.181.100:50284');
    expect(describeLatency(node())).toBe('182 ms');
    expect(describeLatency(node({ lastLatencyMs: null }))).toBe('—');
    expect(describeLastCheck(node({ lastCheckedAt: null }))).toEqual({
      text: 'never',
      title: 'No probe has run yet.',
    });
    expect(describeLastCheck(node(), NOW).text).toBe('3 min ago');
    expect(describeLastCheck(node(), NOW).title).toContain('Last checked');
    expect(relativeTime(null, NOW)).toBe('never');
  });

  it('applies the Unhealthy shortcut in the browser, not in the URL', () => {
    const rows = [
      node({ id: 'a', health: 'ok' }),
      node({ id: 'b', health: 'degraded' }),
      node({ id: 'c', health: 'failing' }),
    ];
    expect(filterNodesForView(rows, { onlyUnhealthy: false })).toHaveLength(3);
    expect(filterNodesForView(rows, { onlyUnhealthy: true }).map((row) => row.id)).toEqual([
      'b',
      'c',
    ]);
  });

  it('sends exactly the shortcuts the ids endpoint reads', () => {
    const query = toNodeQuery({ ...EMPTY_NODE_FILTERS, search: ' hk ', onlyUnhealthy: true });
    expect(query).toEqual({
      search: 'hk',
      health: '',
      protocol: '',
      enabled: undefined,
      onlyUnhealthy: true,
      airportId: undefined,
      limit: 200,
    });
    expect(isNodeFilterActive(EMPTY_NODE_FILTERS)).toBe(false);
    expect(isNodeFilterActive({ ...EMPTY_NODE_FILTERS, onlyUnhealthy: true })).toBe(true);
  });
});

describe('sync report wording', () => {
  it('titles a dry run as a preview and an apply as done', () => {
    expect(describeSyncReport(report()).title).toBe(SYNC_PREVIEW_TITLE);
    expect(SYNC_PREVIEW_TITLE).toBe('Preview only - nothing was saved');
    expect(describeSyncReport(report({ dryRun: false })).title).toBe('Sync applied');
    expect(describeSyncReport(report({ dryRun: false, status: 'partial' })).tone).toBe('warning');
    expect(describeSyncReport(report({ dryRun: false, status: 'failed' })).title).toBe('Sync failed');
    expect(describeSyncCounts(report())).toBe('2 added, 1 updated, 0 removed, 45 unchanged, 0 skipped');
    expect(countSyncChanges(report())).toBe(3);
    expect(describeSyncReport(report()).description).toContain('base64 subscription');
  });

  it('caps the detail table and says so', () => {
    const many = report({
      nodes: Array.from({ length: SYNC_REPORT_ROW_LIMIT + 5 }, (_unused, index) => ({
        fingerprint: `fp-${index}`,
        name: `node-${index}`,
        action: 'add' as const,
      })),
    });
    const visible = visibleSyncRows(many);
    expect(visible.rows).toHaveLength(SYNC_REPORT_ROW_LIMIT);
    expect(visible.truncated).toBe(true);
    // Unchanged rows are not changes, so they are not rendered as one.
    expect(visibleSyncRows(report()).rows.map((row) => row.name)).toEqual(['HK-01', 'JP-02']);
  });

  it('describes one row, its snapshot and the applied toast', () => {
    expect(describeSyncReportRow({ fingerprint: 'fp', name: '', action: 'skip', reason: 'type 7' }))
      .toEqual({ action: 'Skipped', name: 'fp', detail: 'type 7' });
    expect(describeSyncSnapshot(report())).toEqual([
      { label: 'Traffic', value: '3 KB / 500 GB' },
    ]);
    // P1-8: the wire carries epoch ms, and the snapshot has to render it. The expiry used to
    // be dropped because the reader expected a string while the kernel produced a number, so
    // one of the three facts of an airport card was always missing.
    const expiresAt = Date.UTC(2026, 10, 23);
    expect(
      describeSyncSnapshot(
        report({
          userinfo: { uploadBytes: 1, downloadBytes: 2, totalBytes: 3, expiresAt },
        }),
      ),
    ).toEqual([
      { label: 'Traffic', value: '3 B / 3 B' },
      { label: 'Expiry', value: formatDateTimeShort(new Date(expiresAt).toISOString()) },
    ]);
    expect(describeSyncApplied(report({ dryRun: false }))).toMatchObject({ tone: 'success' });
  });
});

describe('egress binding wording', () => {
  it('prints Direct or the first airport plus the count', () => {
    expect(describeEgressSummary(null).label).toBe(DIRECT_EGRESS_LABEL);
    expect(describeEgressSummary(binding({ mode: 'direct' })).tone).toBe('neutral');
    const summary = describeEgressSummary(binding());
    expect(summary.label).toBe('Airport: HK-Premium +1');
    expect(summary.tone).toBe('info');
    expect(summary.title).toContain('HK-Premium 41/48 healthy');
    expect(describeEgressSummary(binding({ airports: [] })).tone).toBe('warning');
    expect(describeEgressSummary(binding({ airports: [binding().airports[0]!] })).label).toBe(
      'Airport: HK-Premium',
    );
  });

  it('labels every exclusion reason and counts the ones that happened', () => {
    expect(Object.keys(EGRESS_EXCLUSION_LABELS)).toHaveLength(7);
    expect(describeEgressExclusion('core_unavailable', 3)).toBe('Core not running (3)');
    expect(describeEgressExclusions({ core_unavailable: 2, no_nodes: 0 })).toEqual([
      'Core not running (2)',
    ]);
  });
});

describe('the log column', () => {
  it('names the node and keeps the airport as the tooltip', () => {
    expect(hasEgressFields({})).toBe(false);
    expect(hasEgressFields({ egressNodeName: null })).toBe(true);
    expect(describeLogEgress({ egressNodeName: 'HK-01', egressAirportId: 'airport-1', egressAttempts: 2 }))
      .toMatchObject({ label: 'HK-01', title: 'Airport airport-1', attempts: '2 node attempts' });
    // A row that did not go through the pool says so instead of staying blank.
    expect(describeLogEgress({ egressNodeName: null, egressNodeId: null })).toMatchObject({
      label: 'Direct',
    });
  });
});

describe('selection, bulk and test wording', () => {
  it('states the count, the offer and the capped offer', () => {
    expect(describeSelection(37)).toBe('37 selected');
    expect(describeSelectAll(48, false)).toBe('Select all 48');
    expect(describeSelectAll(500, true)).toBe('Select first 500');
    expect(BULK_ACTION_LABELS).toEqual({ enable: 'Enable', disable: 'Disable', delete: 'Delete' });
    expect(describeBulkResult('enable', 2)).toMatchObject({ title: 'Nodes enabled', tone: 'success' });
    expect(describeBulkResult('delete', 1)).toMatchObject({ title: 'Nodes deleted' });
  });

  it('reports a truncated batch honestly', () => {
    const described = describeTestSummary({
      tested: 20,
      ok: 18,
      failed: 2,
      skipped: 0,
      truncated: true,
      pending: 28,
    });
    expect(described.tone).toBe('warning');
    expect(described.description).toContain('28 left for the next run');
  });
});

describe('optimistic overlays roll back cleanly', () => {
  it('shows a confirmed write and drops it again', () => {
    const row = { id: 'airport-1', enabled: true };
    const applied = withEnabledOverride({}, row.id, false);
    expect(applyEnabledOverride(row, applied).enabled).toBe(false);
    expect(row.enabled).toBe(true);
    expect(applyEnabledOverride(row, withoutEnabledOverride(applied, row.id)).enabled).toBe(true);
    expect(withoutEnabledOverride({}, 'unknown')).toEqual({});
  });
});

describe('failure wording', () => {
  it('translates a 403 and keeps every other message', () => {
    expect(describeAirportFailure(new ApiError('forbidden', 403))).toBe(ADMIN_REQUIRED_MESSAGE);
    expect(describeAirportFailure(new ApiError('a sync for this airport is already running', 409)))
      .toBe('a sync for this airport is already running');
    expect(toAirportError(undefined)).toBeInstanceOf(ApiError);
    expect(toAirportError(undefined).message).toBe(AIRPORTS_FAILURE_MESSAGE);
    expect(toAirportError(new ApiError('known', 400)).message).toBe('known');
  });

  it('worded the delete confirmation and the three empty states', () => {
    expect(describeDeleteAirport(airport())).toContain('48 nodes imported');
    expect(AIRPORTS_INTRO).toContain('egress nodes');
    expect(AIRPORTS_EMPTY_TITLE).toBe('No airports yet');
    expect(NODES_CORE_REQUIRED_TITLE).toBe('These nodes need the egress core');
    expect(NODES_FILTER_EMPTY_TITLE).toBe('No node matches these filters');
    expect(NODES_EMPTY_TITLE).toBe('This airport has no nodes yet');
  });
});
