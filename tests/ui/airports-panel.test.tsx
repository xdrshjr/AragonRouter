/**
 * C-EGRESS acceptance: the `/console/airports` panel.
 *
 * Everything that can be asserted without a DOM is asserted here: the four renderable
 * states (no airport, nodes that need the core, no match, a table with rows), the two-step
 * sync contract, the optimistic switch and the batch scheduler. The interaction *sequencing*
 * lives in `AirportsPanel`, so it is pinned by reading the source - the same "static
 * evidence" the console's other panels are held to - while the decisions it calls are
 * executed for real.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { AuthSnapshot } from '@/components/auth/auth-machine';
import { AuthProvider } from '@/components/auth/AuthProvider';
import { AirportListTable } from '@/components/console/airports/AirportListTable';
import { AirportsPanel } from '@/components/console/airports/AirportsPanel';
import { NodeTable } from '@/components/console/airports/NodeTable';
import { NodeBulkBar } from '@/components/console/airports/NodeBulkBar';
import { SyncReportDialog } from '@/components/console/airports/SyncReportDialog';
import {
  AIRPORTS_EMPTY_TITLE, NODES_CORE_REQUIRED_TITLE, NODES_FILTER_EMPTY_TITLE, NODES_EMPTY_TITLE,
  SYNC_PREVIEW_TITLE, applyEnabledOverride, describeSyncReport, withEnabledOverride,
  withoutEnabledOverride,
} from '@/components/console/airports/airport-copy';
import {
  NODE_TEST_CONCURRENCY, createNodeTestQueue, resolveNodeConcurrency,
} from '@/components/console/airports/node-test-queue';
import type { AirportNodePublic, AirportPublic, UserPublic } from '@/components/console/types';
import { ToastProvider } from '@/components/ui/Toast';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const PANEL_DIR = 'components/console/airports';

function read(relative: string): string {
  return readFileSync(join(SRC, relative), 'utf8');
}

function account(overrides: Partial<UserPublic> = {}): UserPublic {
  return {
    id: 'user-member',
    username: 'member-one',
    displayName: 'Member One',
    role: 'member',
    status: 'active',
    tier: 'standard',
    createdAt: '2025-01-02T03:04:05.000Z',
    updatedAt: '2025-01-02T03:04:05.000Z',
    lastLoginAt: null,
    ...overrides,
  };
}

const MEMBER = account();
const ADMIN = account({ id: 'user-admin', username: 'admin', role: 'admin', tier: 'premium' });

const NOOP = (): void => undefined;

function renderBare(node: ReactElement): string {
  return renderToStaticMarkup(<ToastProvider>{node}</ToastProvider>);
}

function renderFor(state: Partial<AuthSnapshot>, node: ReactElement): string {
  return renderToStaticMarkup(
    <ToastProvider>
      <AuthProvider initialState={state}>{node}</AuthProvider>
    </ToastProvider>,
  );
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
    traffic: { uploadBytes: 1024, downloadBytes: 2048, totalBytes: 500 * 1024 ** 3 },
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
    sni: null,
    credentialHint: '••••abcd',
    params: null,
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

const NODE_TABLE_PROPS = {
  selectedIds: new Set<string>(),
  pendingIds: new Set<string>(),
  coreEnabled: true,
  filtered: false,
  busy: false,
  onToggleSelected: NOOP,
  onToggleAll: NOOP,
  onToggleEnabled: NOOP,
  onOpenDetail: NOOP,
  onTestOne: NOOP,
  onDelete: NOOP,
};

const AIRPORT_TABLE_PROPS = {
  pendingIds: new Set<string>(),
  enabledOverrides: {},
  syncingId: null,
  coreEnabled: true,
  busy: false,
  onToggleEnabled: NOOP,
  onEdit: NOOP,
  onSync: NOOP,
  onTestAll: NOOP,
  onDelete: NOOP,
  onAddAirport: NOOP,
};

describe('the panel refuses a non-administrator before querying anything', () => {
  it('shows the administrator notice to a member and the sign-in mask to a guest', () => {
    const member = renderFor({ status: 'authenticated', user: MEMBER }, <AirportsPanel />);
    expect(member).toContain('Administrator access required');
    expect(member).not.toContain('Egress pool');
    const guest = renderFor({ status: 'guest', registrationEnabled: true }, <AirportsPanel />);
    expect(guest).toContain('Sign in');
    expect(guest).not.toContain('Egress pool');
  });

  it('renders the admin surface for an administrator, and fetches nothing while rendering', () => {
    const calls: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL) => {
      calls.push(String(input));
      throw new Error('the airport console must not fetch during render');
    }) as typeof fetch;
    try {
      const html = renderFor({ status: 'authenticated', user: ADMIN }, <AirportsPanel />);
      expect(html).toContain('Egress pool');
      expect(html).toContain('Egress engine');
      expect(html).toContain('Nodes');
      expect(html).toContain('Add airport');
    } finally {
      globalThis.fetch = original;
    }
    expect(calls).toEqual([]);
  });
});

describe('the three empty states are distinct and all use EmptyState', () => {
  it('offers the first subscription when there is no airport', () => {
    const html = renderBare(<AirportListTable airports={[]} {...AIRPORT_TABLE_PROPS} />);
    expect(html).toContain(AIRPORTS_EMPTY_TITLE);
    expect(html).toContain('Add airport');
  });

  it('says a pool needs the core when every node is unsupported', () => {
    const rows = [
      node({ id: 'a', engine: 'unsupported', health: 'unsupported' }),
      node({ id: 'b', engine: 'unsupported', health: 'unsupported' }),
    ];
    const html = renderBare(
      <NodeTable nodes={rows} {...NODE_TABLE_PROPS} coreEnabled={false} />,
    );
    expect(html).toContain(NODES_CORE_REQUIRED_TITLE);
    // ... and the rows are not silently dropped from the page: the message is the table.
    expect(html).not.toContain('HK-01');
  });

  it('distinguishes "no node matches" from "this airport has no nodes"', () => {
    const filtered = renderBare(
      <NodeTable nodes={[]} {...NODE_TABLE_PROPS} filtered />,
    );
    expect(filtered).toContain(NODES_FILTER_EMPTY_TITLE);
    expect(filtered).not.toContain(NODES_EMPTY_TITLE);
    const empty = renderBare(<NodeTable nodes={[]} {...NODE_TABLE_PROPS} />);
    expect(empty).toContain(NODES_EMPTY_TITLE);
    expect(empty).not.toContain(NODES_FILTER_EMPTY_TITLE);
  });

  it('renders an all-supported pool even while the core is off', () => {
    const rows = [node({ id: 'a', engine: 'builtin', protocol: 'socks5' })];
    const html = renderBare(<NodeTable nodes={rows} {...NODE_TABLE_PROPS} coreEnabled={false} />);
    expect(html).not.toContain(NODES_CORE_REQUIRED_TITLE);
    expect(html).toContain('HK-01');
  });
});

describe('the tables show what an operator decides with', () => {
  it('renders the airport row with its summary, sync state and four actions', () => {
    const html = renderBare(
      <AirportListTable airports={[airport()]} {...AIRPORT_TABLE_PROPS} />,
    );
    expect(html).toContain('HK-Premium');
    expect(html).toContain('token=[redacted]');
    expect(html).toContain('41/48 healthy');
    expect(html).toContain('48 nodes imported');
    expect(html).toContain('every 6 h');
    expect(html).toContain('traffic 3 KB / 500 GB');
    expect(html).toContain('Sync');
    expect(html).toContain('Test all (48)');
    expect(html).toContain('aria-label="Delete HK-Premium"');
    expect(html.match(/role="switch"/g) ?? []).toHaveLength(1);
  });

  it('renders the node row with a labelled health badge and its switch', () => {
    const rows = [node(), node({ id: 'node-2', name: 'JP-02', health: 'failing', enabled: false })];
    const html = renderBare(<NodeTable nodes={rows} {...NODE_TABLE_PROPS} />);
    expect(html).toContain('HK-01');
    expect(html).toContain('3.0.181.100:50284');
    expect(html).toContain('VLESS');
    // Never colour alone: the word, the tooltip and the screen-reader sentence are all here.
    expect(html).toContain('>OK<');
    expect(html).toContain('>Failing<');
    expect(html).toContain('sr-only');
    expect(html).toContain('Node health: OK.');
    expect(html).toContain('182 ms');
    expect(html).toContain('aria-label="Select HK-01"');
    expect(html).toContain('aria-label="Enable JP-02"');
    expect(html.match(/role="switch"/g) ?? []).toHaveLength(2);
  });

  it('states the selection and both "select all" offers in the bulk bar', () => {
    const html = renderBare(
      <NodeBulkBar
        count={37}
        loadedCount={48}
        matchingTotal={48}
        allMatchingSelected={false}
        collecting={false}
        busy={false}
        progress={null}
        onSelectAllLoaded={NOOP}
        onSelectAllMatching={NOOP}
        onEnable={NOOP}
        onDisable={NOOP}
        onTest={NOOP}
        onDelete={NOOP}
        onCancelTest={NOOP}
        onClear={NOOP}
      />,
    );
    expect(html).toContain('37 selected');
    expect(html).toContain('Select all 48');
    expect(html).toContain('Test 37');
    expect(html).toContain('Enable');
    expect(html).toContain('Disable');
    expect(html).toContain('Delete');
  });
});

describe('sync is preview-then-apply', () => {
  const report = {
    runId: 'run-1',
    status: 'ok' as const,
    dryRun: true,
    added: 2,
    updated: 1,
    removed: 0,
    unchanged: 45,
    skipped: 0,
    nodes: [{ fingerprint: 'fp-1', name: 'HK-01', action: 'add' as const }],
    userinfo: null,
    format: 'base64',
    error: null,
    durationMs: 940,
  };

  it('titles the preview dialog and offers Apply only for a dry run', () => {
    expect(describeSyncReport(report).title).toBe(SYNC_PREVIEW_TITLE);
    expect(describeSyncReport({ ...report, dryRun: false }).title).toBe('Sync applied');
  });

  it('never writes from the Sync button: the first call is the dry run', () => {
    const panel = readPage();
    // The preview runs on the Sync click ...
    expect(panel).toContain('syncAirport(airport.id, { dryRun: true })');
    // ... and the only `dryRun: false` call is the Apply handler of the dialog.
    const applies = panel.match(/dryRun: false/g) ?? [];
    expect(applies).toHaveLength(1);
    expect(panel).toContain('onApply={sync.target === null ? undefined : sync.apply}');
    expect(panel).toContain('<SyncReportDialog');
  });

  it('renders the report counters and the capped row note', () => {
    // The dialog is a portal, so its body is asserted through the pure descriptors plus the
    // shipped title (a modal cannot be rendered without a DOM).
    const dialog = read(`${PANEL_DIR}/SyncReportDialog.tsx`);
    expect(dialog).toContain("from '@/components/ui/Modal'");
    expect(dialog).toContain('describeSyncReport');
    expect(dialog).toContain('visibleSyncRows');
    expect(dialog).toContain('LoadingBlock');
  });
});

/** The whole page as one string: the panel, its hooks and its section modules. */
function readPage(): string {
  return ['AirportsPanel.tsx', 'airport-workbench.ts', 'AirportsPageSections.tsx',
    'AirportsNodesSections.tsx']
    .map((name) => read(`${PANEL_DIR}/${name}`))
    .join('\n');
}

describe('the enable switch is optimistic and rolls back', () => {
  it('shows the confirmed value and drops it again on a rollback', () => {
    const row = { id: 'node-1', enabled: true };
    const optimistic = withEnabledOverride({}, row.id, false);
    expect(applyEnabledOverride(row, optimistic).enabled).toBe(false);
    expect(applyEnabledOverride(row, withoutEnabledOverride(optimistic, row.id)).enabled).toBe(true);
  });

  it('reports a refusal in a danger toast and restores the fetched value', () => {
    const panel = readPage();
    // Both switches (airport and node) roll back the overlay before they report the failure.
    expect(panel.match(/withoutEnabledOverride\(current, airport\.id\)/g) ?? []).toHaveLength(1);
    expect(panel.match(/withoutEnabledOverride\(current, node\.id\)/g) ?? []).toHaveLength(1);
    expect(panel.match(/tone: 'danger'/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(panel).toContain('describeAirportFailure(cause)');
  });
});

describe('the batch tester runs three at a time', () => {
  it('caps the concurrency at three', () => {
    expect(NODE_TEST_CONCURRENCY).toBe(3);
    expect(resolveNodeConcurrency()).toBe(1);
    expect(resolveNodeConcurrency(2)).toBe(2);
    expect(resolveNodeConcurrency(99)).toBe(3);
  });

  it('reports progress per node and settles every item', async () => {
    const seen: string[] = [];
    let inFlight = 0;
    let peak = 0;
    const queue = createNodeTestQueue({
      run: async (nodeId) => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight -= 1;
        if (nodeId === 'bad') throw new Error('a test for this node is already running');
        return {
          ok: nodeId !== 'slow',
          latencyMs: 120,
          health: nodeId === 'slow' ? 'failing' : 'ok',
          message: 'ok',
          checkedAt: '2026-01-02T00:00:00.000Z',
        };
      },
      onItem: (event) => seen.push(`${event.nodeId}:${event.state}`),
    });
    const summary = await queue.start(['a', 'b', 'c', 'slow', 'bad', 'd', 'a']);
    expect(peak).toBeLessThanOrEqual(NODE_TEST_CONCURRENCY);
    expect(summary.total).toBe(6); // the duplicate id is probed once
    expect(summary.ok).toBe(4);
    expect(summary.failed).toBe(2);
    expect(summary.failedIds).toEqual(['slow', 'bad']);
    expect(seen).toContain('bad:failed');
    expect(seen.filter((entry) => entry.endsWith(':skipped'))).toEqual([]);
  });

  it('stops on an expired session and marks the rest skipped', async () => {
    const events: string[] = [];
    const queue = createNodeTestQueue({
      run: async (nodeId) => {
        if (nodeId === 'b') {
          const error = new Error('Your session has expired. Sign in again.');
          (error as Error & { status?: number }).status = 401;
          throw Object.assign(error, { name: 'ApiError' });
        }
        return { ok: true, latencyMs: 10, health: 'ok', message: 'ok', checkedAt: 'x' };
      },
      isFatal: (error) => (error as Error).message.includes('session has expired'),
      onItem: (event) => events.push(`${event.nodeId}:${event.state}`),
    });
    const summary = await queue.start(['a', 'b', 'c', 'd']);
    expect(summary.stoppedBySession).toBe(true);
    expect(summary.failed).toBe(0);
    expect(summary.skippedIds).toContain('b');
    expect(events).toContain('c:skipped');
  });
});
