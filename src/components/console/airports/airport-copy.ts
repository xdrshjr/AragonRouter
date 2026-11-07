/**
 * The DOM-free decisions of the airport console (C-EGRESS).
 *
 * Everything an operator reads - and every branch that decides *what* they read - lives
 * here instead of in the components, so `tests/ui/airports-copy.test.ts` can pin the whole
 * vocabulary once and the table, the dialogs and the log column cannot drift apart. The two
 * rules match `routes/route-copy.ts`: the server owns every decision (health, exclusion
 * counts and traffic land here already computed - nothing is re-derived), and a failure is
 * reported through the typed `ApiError`, never by echoing a response body.
 *
 * Health is the one place where colour is not enough: each descriptor returns a word, a
 * tone, a tooltip sentence and a screen-reader sentence, so a badge stays legible in a
 * theme the author did not try and to a reader who cannot see it.
 */

import {
  ADMIN_REQUIRED_MESSAGE, ApiError, describeApiFailure, isForbidden,
} from '@/components/console/api';
import {
  formatCompactNumber, formatDateTime, formatDateTimeShort, formatLatency, formatRelativeTime,
} from '@/components/console/format';
import {
  UNHEALTHY_NODE_HEALTHS, type AirportHealthSummary, type AirportNodePublic, type AirportProtocol,
  type AirportNodesQuery, type AirportPublic, type AirportSyncReport, type AirportSyncReportNode,
  type AirportSyncStatus, type AirportTrafficSnapshot, type CreateAirportPayload,
  type EgressExclusionReason, type EgressMode, type NodeHealth, type NodeStrategy,
  type ProviderEgressPublic, type UpdateAirportPayload,
} from '@/components/console/types';

/** The tones the design system offers; a copy module never invents a colour. */
export type CopyTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

/** The subset a toast accepts (it has no `neutral`). */
export type ToastCopyTone = 'success' | 'warning' | 'danger' | 'info';

/* ---- section copy ---- */

/** Subtitle of the page: what this console is for. */
export const AIRPORTS_INTRO =
  'An airport is one subscription URL that imports a pool of egress nodes. A provider can ' +
  'then leave the building through that pool instead of the server IP.';

export const AIRPORT_LIST_TITLE = 'Airports';
export const AIRPORT_LIST_EYEBROW = 'Subscriptions';
export const AIRPORT_LIST_DESCRIPTION =
  'One row per subscription. Sync previews the diff first; nothing is written until you apply it.';

export const NODES_TITLE = 'Nodes';
export const NODES_EYEBROW = 'Egress pool';
export const NODES_DESCRIPTION =
  'Every dialable node of the selected airports. Health is written by the probes, not by hand.';

/** Titles of the two list failure cards. */
export const AIRPORTS_FAILURE_TITLE = 'The airports are unavailable';
export const AIRPORTS_FAILURE_MESSAGE = 'The airports could not be loaded.';
export const NODES_FAILURE_TITLE = 'The nodes are unavailable';
export const NODES_FAILURE_MESSAGE = 'The egress nodes could not be loaded.';

/** Empty state 1: there is no airport yet. */
export const AIRPORTS_EMPTY_TITLE = 'No airports yet';
export const AIRPORTS_EMPTY_DESCRIPTION =
  'Add your first airport subscription. The URL is sealed on the server and only its host ' +
  'and a redacted token ever come back.';
export const AIRPORTS_EMPTY_ACTION = 'Add airport';

/** Empty state 2: the running engine cannot dial any of these nodes. */
export const NODES_CORE_REQUIRED_TITLE = 'These nodes need the egress core';
export const NODES_CORE_REQUIRED_DESCRIPTION =
  'Every node of this selection speaks a protocol the built-in dialer cannot tunnel ' +
  '(vless, vmess, trojan, ss, hysteria2, tuic). Install and enable the core engine, then ' +
  'restart it from the card above; the nodes are kept and become usable.';

/** Empty state 3: the filters match nothing. */
export const NODES_FILTER_EMPTY_TITLE = 'No node matches these filters';
export const NODES_FILTER_EMPTY_DESCRIPTION =
  'Clear the search or widen a filter. The nodes are not gone - the view is.';

/** Empty state for an airport whose subscription imported nothing yet. */
export const NODES_EMPTY_TITLE = 'This airport has no nodes yet';
export const NODES_EMPTY_DESCRIPTION =
  'Run Sync on the airport (preview first) to import its subscription.';

/** How the airport dialog explains a blank URL field. */
export const SUBSCRIPTION_URL_KEEP_NOTE =
  'Leave this blank to keep the stored subscription URL. The console only ever receives a ' +
  'redacted hint, so the value cannot be pre-filled.';

export const SYNC_NOW_NOTE =
  'Sync now imports the subscription immediately and shows the report. It is the same diff ' +
  'the Sync button previews later.';

/** Title of a sync report that wrote nothing. */
export const SYNC_PREVIEW_TITLE = 'Preview only - nothing was saved';
/** How many report rows the dialog renders before it stops. */
export const SYNC_REPORT_ROW_LIMIT = 200;
export const SYNC_REPORT_TRUNCATED_NOTE =
  `Showing the first ${SYNC_REPORT_ROW_LIMIT} changes; the counters above cover all of them.`;
export const SYNC_APPLY_NOTE =
  'Applying deletes and rewrites nodes, which cannot be undone. Check the diff first.';

export const DIRECT_FALLBACK_WARNING =
  'Off keeps your providers off the server IP; when every node is down requests fail with 503.';
export const DIRECT_FALLBACK_LABEL = 'Allow direct fallback';

export const CORE_DISABLED_NOTE =
  'The core engine is not enabled, so there is nothing to restart. Set AIRPORT_CORE=mihomo ' +
  'and point AIRPORT_CORE_BIN at the binary, then reload this page.';
export const CORE_STOPPED_NOTE =
  'The core is enabled but not running: nodes that need it are marked unsupported until it starts.';
export const ENGINE_CARD_TITLE = 'Egress engine';
export const ENGINE_CARD_EYEBROW = 'Exit';

/* ---- vocabulary ---- */

/** Short label per protocol (the badge text). */
export const PROTOCOL_LABELS: Readonly<Record<AirportProtocol, string>> = {
  vless: 'VLESS', vmess: 'VMess', trojan: 'Trojan', ss: 'SS',
  hysteria2: 'Hysteria2', tuic: 'TUIC', socks5: 'SOCKS5', http: 'HTTP',
};

/** One sentence per protocol, used as the badge tooltip. */
export const PROTOCOL_HINTS: Readonly<Record<AirportProtocol, string>> = {
  vless: 'VLESS: needs the core engine.',
  vmess: 'VMess: needs the core engine.',
  trojan: 'Trojan: needs the core engine.',
  ss: 'Shadowsocks: needs the core engine.',
  hysteria2: 'Hysteria2 (QUIC): needs the core engine.',
  tuic: 'TUIC (QUIC): needs the core engine.',
  socks5: 'SOCKS5: dialled by the built-in engine.',
  http: 'HTTP CONNECT: dialled by the built-in engine.',
};

/** Label per health value; never colour alone. */
export const HEALTH_LABELS: Readonly<Record<NodeHealth, string>> = {
  ok: 'OK', degraded: 'Degraded', failing: 'Failing', unsupported: 'Unsupported', unknown: 'Untested',
};

/** Tone per health value (the design system's own vocabulary). */
export const HEALTH_TONES: Readonly<Record<NodeHealth, CopyTone>> = {
  ok: 'success', degraded: 'warning', failing: 'danger', unsupported: 'info', unknown: 'neutral',
};

/** What each health value means, as one sentence for the tooltip. */
export const HEALTH_HINTS: Readonly<Record<NodeHealth, string>> = {
  ok: 'The last probe succeeded; the node is in rotation.',
  degraded: 'The last probes failed intermittently; the node is still tried.',
  failing: 'The last probes failed; the node is cooling down and tried last.',
  unsupported: 'The running engine cannot dial this protocol, so the node is skipped.',
  unknown: 'No probe has run yet, so the relay has no opinion about it.',
};

export const SYNC_STATUS_LABELS: Readonly<Record<AirportSyncStatus, string>> = {
  ok: 'Synced', partial: 'Synced partially', failed: 'Sync failed',
};

export const SYNC_ACTION_LABELS: Readonly<Record<AirportSyncReportNode['action'], string>> = {
  add: 'Added', update: 'Updated', remove: 'Removed', keep: 'Unchanged', skip: 'Skipped',
};

export const NODE_STRATEGY_LABELS: Readonly<Record<NodeStrategy, string>> = {
  failover: 'Failover', 'round-robin': 'Round robin', random: 'Random',
};

export const NODE_STRATEGY_HINTS: Readonly<Record<NodeStrategy, string>> = {
  failover: 'Airports in order: the first usable node is tried first, the next one on failure.',
  'round-robin': 'Rotates a cursor so every healthy node of every airport takes its turn.',
  random: 'Picks a healthy node at random for each upstream call.',
};

export const EGRESS_MODE_LABELS: Readonly<Record<EgressMode, string>> = {
  direct: 'Direct (server IP)', airport: 'Airport pool',
};

export const EGRESS_MODE_HINTS: Readonly<Record<EgressMode, string>> = {
  direct: 'Requests leave from the server IP, exactly as before this feature existed.',
  airport: 'Requests leave through a healthy node of the airports below.',
};

export const EGRESS_EXCLUSION_LABELS: Readonly<Record<EgressExclusionReason, string>> = {
  node_disabled: 'Node switched off',
  airport_disabled: 'Airport switched off',
  protocol_unsupported: 'Protocol needs the core',
  core_unavailable: 'Core not running',
  no_nodes: 'Airport has no nodes',
  pinned_node_missing: 'Pinned node is gone',
  direct_fallback: 'Direct fallback attempt',
};

/** The single word the Providers table prints for an unbound provider. */
export const DIRECT_EGRESS_LABEL = 'Direct';

/* ---- node health ---- */

/** The badge text of a protocol (`VLESS`), or `Unknown` for a value nobody published. */
export function protocolLabel(protocol: string): string {
  return PROTOCOL_LABELS[protocol as AirportProtocol] ?? 'Unknown';
}

/** The tooltip of a protocol badge. */
export function protocolHint(protocol: string): string {
  return PROTOCOL_HINTS[protocol as AirportProtocol] ?? 'A protocol this console does not know.';
}

/** The tone of a health value. */
export function healthTone(health: NodeHealth): CopyTone {
  return HEALTH_TONES[health];
}

/**
 * Everything a health badge needs: the word, the tone, the tooltip and the screen-reader
 * sentence. One function so the four can never disagree.
 */
export function describeNodeHealth(health: NodeHealth): {
  label: string;
  tone: CopyTone;
  title: string;
  srText: string;
} {
  const label = HEALTH_LABELS[health];
  const title = HEALTH_HINTS[health];
  return { label, tone: healthTone(health), title, srText: `Node health: ${label}. ${title}` };
}

/** True when the `Unhealthy` shortcut means this node (health IN degraded, failing). */
export function isUnhealthyNode(node: AirportNodePublic): boolean {
  return UNHEALTHY_NODE_HEALTHS.includes(node.health);
}

/**
 * The node list after the purely local filters.
 *
 * `onlyUnhealthy` is the one filter the endpoint does not accept, so it is applied here and
 * the URL stays exactly what the API documents.
 */
export function filterNodesForView(
  nodes: readonly AirportNodePublic[],
  options: { onlyUnhealthy: boolean },
): AirportNodePublic[] {
  return options.onlyUnhealthy ? nodes.filter(isUnhealthyNode) : [...nodes];
}

/** True when every node of an airport needs an engine that is not running. */
export function needsCore(summary: AirportHealthSummary): boolean {
  return summary.nodes > 0 && summary.unsupported === summary.nodes;
}

/** True when the selection is non-empty and entirely unsupported. */
export function allNodesUnsupported(nodes: readonly AirportNodePublic[]): boolean {
  return nodes.length > 0 && nodes.every((node) => node.engine === 'unsupported');
}

/** A latency cell (`182 ms`, `—` when never measured). */
export function describeLatency(node: AirportNodePublic): string {
  return formatLatency(node.lastLatencyMs);
}

/** A relative time with an injectable clock, so a test can freeze "now". */
export function relativeTime(iso: string | null, now: number = Date.now()): string {
  return formatRelativeTime(iso, now);
}

/** The last-check cell: a relative time plus the absolute one as its tooltip. */
export function describeLastCheck(
  node: AirportNodePublic,
  now: number = Date.now(),
): { text: string; title: string } {
  if (node.lastCheckedAt === null) return { text: 'never', title: 'No probe has run yet.' };
  return {
    text: relativeTime(node.lastCheckedAt, now),
    title: `Last checked ${formatDateTime(node.lastCheckedAt)}`,
  };
}

/** The detail dialog's probe history, as label/value rows. */
export function describeNodeChecks(node: AirportNodePublic): { label: string; value: string }[] {
  return [
    { label: 'Last checked', value: formatDateTime(node.lastCheckedAt) },
    { label: 'Last success', value: formatDateTime(node.lastOkAt) },
    { label: 'Consecutive failures', value: String(node.consecutiveFailures) },
    { label: 'Cooling down until', value: formatDateTime(node.cooldownUntil) },
    { label: 'Missing since', value: formatDateTime(node.missingSince) },
    { label: 'Last error', value: node.lastError ?? '—' },
  ];
}

/** The endpoint column: `host:port` (the port is part of the identity of a node). */
export function describeEndpoint(node: AirportNodePublic): string {
  return node.port > 0 ? `${node.server}:${node.port}` : node.server;
}

/* ---- airports ---- */

/** `41/48 healthy` - the summary column of the airport table. */
export function describeAirportSummary(airport: AirportPublic): string {
  const total = airport.summary.nodes || airport.nodeCount;
  if (total === 0) return 'no nodes yet';
  return `${airport.summary.healthy}/${total} healthy`;
}

/** The second line of the summary cell: what is wrong, when something is. */
export function describeAirportHealthDetail(airport: AirportPublic): string | null {
  const { degraded, failing, unsupported, cooling } = airport.summary;
  const parts: string[] = [];
  if (degraded > 0) parts.push(`${degraded} degraded`);
  if (failing > 0) parts.push(`${failing} failing`);
  if (unsupported > 0) parts.push(`${unsupported} unsupported`);
  if (cooling > 0) parts.push(`${cooling} cooling`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** `every 6h` / `off` - the auto-sync column. */
export function describeAutoSync(airport: AirportPublic): string {
  if (!airport.autoSync) return 'off';
  const minutes = airport.syncIntervalMin;
  if (minutes <= 0) return 'on';
  if (minutes < 60) return `every ${minutes} min`;
  const hours = minutes / 60;
  return `every ${Number.isInteger(hours) ? hours : hours.toFixed(1)} h`;
}

/** The last-sync cell: outcome, when, and the tone that carries it. */
export function describeAirportSync(
  airport: AirportPublic,
  now: number = Date.now(),
): { text: string; tone: CopyTone; title: string } {
  if (airport.lastSyncStatus === null) {
    return { text: 'never synced', tone: 'neutral', title: 'This airport was never synced.' };
  }
  const when = relativeTime(airport.lastSyncAt, now);
  if (airport.lastSyncStatus === 'failed') {
    return {
      text: `failed ${when}`,
      tone: 'danger',
      title: airport.lastSyncError ?? 'The last sync failed.',
    };
  }
  return {
    text: when,
    tone: airport.lastSyncStatus === 'partial' ? 'warning' : 'success',
    title: `${SYNC_STATUS_LABELS[airport.lastSyncStatus]} at ${formatDateTime(airport.lastSyncAt)}`,
  };
}

/** Bytes as `364.7 GB`, or `null` when there is no usable number. */
export function formatBytes(bytes: number | null): string | null {
  if (bytes === null || !Number.isFinite(bytes) || bytes <= 0) return null;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const rounded = value >= 100 || unit === 0 ? Math.round(value) : Number(value.toFixed(1));
  return `${rounded} ${units[unit]}`;
}

/** `traffic 364.7 GB / 500 GB`, or `null` when the subscription advertised nothing. */
export function describeTraffic(traffic: AirportTrafficSnapshot | null): string | null {
  if (traffic === null) return null;
  const both = traffic.uploadBytes === null && traffic.downloadBytes === null;
  const used = formatBytes(both ? null : (traffic.uploadBytes ?? 0) + (traffic.downloadBytes ?? 0));
  const total = formatBytes(traffic.totalBytes);
  if (used === null && total === null) return null;
  return total === null ? `traffic ${used ?? '—'}` : `traffic ${used ?? '0 B'} / ${total}`;
}

/** `expires 2026-11-23`, or `null` when the subscription advertises no expiry. */
export function describeExpiry(expiresAt: string | null): string | null {
  return expiresAt === null ? null : `expires ${formatDateTimeShort(expiresAt)}`;
}

/** `48 nodes imported` - the sentence the delete confirmation quotes. */
export function describeNodeCount(airport: AirportPublic): string {
  return `${airport.summary.nodes} node${airport.summary.nodes === 1 ? '' : 's'} imported`;
}

/* ---- sync reports ---- */

/** `2 added, 1 updated, 0 removed, 41 unchanged, 0 skipped`. */
export function describeSyncCounts(report: AirportSyncReport): string {
  return (
    `${report.added} added, ${report.updated} updated, ${report.removed} removed, ` +
    `${report.unchanged} unchanged, ${report.skipped} skipped`
  );
}

/** How many rows actually change something (everything but `keep`). */
export function countSyncChanges(report: AirportSyncReport): number {
  return report.added + report.updated + report.removed;
}

/**
 * The report's headline, subtitle and tone.
 *
 * A dry run is titled `Preview only - nothing was saved` whatever the counters say, because
 * that is the fact the operator has to act on: only Apply writes.
 */
export function describeSyncReport(report: AirportSyncReport): {
  title: string;
  description: string;
  tone: CopyTone;
} {
  const title = report.dryRun
    ? SYNC_PREVIEW_TITLE
    : report.status === 'failed'
      ? 'Sync failed'
      : report.status === 'partial'
        ? 'Sync applied partially'
        : 'Sync applied';
  const tone: CopyTone =
    report.status === 'failed' ? 'danger' : report.status === 'partial' ? 'warning' : 'success';
  const format = report.format === null ? 'subscription' : `${report.format} subscription`;
  return { title, description: `${format}: ${describeSyncCounts(report)}.`, tone };
}

/** The traffic/expiry snapshot a report carries, as label/value rows. */
export function describeSyncSnapshot(report: AirportSyncReport): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [];
  const traffic = describeTraffic(report.userinfo);
  if (traffic !== null) rows.push({ label: 'Traffic', value: traffic.replace('traffic ', '') });
  // The wire carries epoch ms; `describeExpiry` formats the ISO form like every other date.
  const expiresAtMs = report.userinfo?.expiresAt ?? null;
  const expiry = describeExpiry(expiresAtMs === null ? null : new Date(expiresAtMs).toISOString());
  if (expiry !== null) rows.push({ label: 'Expiry', value: expiry.replace('expires ', '') });
  return rows;
}

/** One row of the report detail table. */
export function describeSyncReportRow(node: AirportSyncReportNode): {
  action: string;
  name: string;
  detail: string;
} {
  return {
    action: SYNC_ACTION_LABELS[node.action],
    name: node.name.length > 0 ? node.name : node.fingerprint,
    detail: node.reason ?? '',
  };
}

/** The report rows to render, capped at {@link SYNC_REPORT_ROW_LIMIT}. */
export function visibleSyncRows(
  report: AirportSyncReport,
): { rows: AirportSyncReportNode[]; truncated: boolean } {
  const rows = report.nodes.filter((node) => node.action !== 'keep');
  return {
    rows: rows.slice(0, SYNC_REPORT_ROW_LIMIT),
    truncated: rows.length > SYNC_REPORT_ROW_LIMIT,
  };
}

/** The toast after an apply. */
export function describeSyncApplied(report: AirportSyncReport): {
  title: string;
  description: string;
  tone: ToastCopyTone;
} {
  return {
    title: 'Airport synced',
    description: describeSyncCounts(report),
    tone: report.status === 'ok' ? 'success' : 'warning',
  };
}

/* ---- egress bindings ---- */

/** `Airport: HK-Premium +1` - the Providers table's Egress cell. */
export function describeEgressSummary(binding: ProviderEgressPublic | null): {
  label: string;
  tone: CopyTone;
  title: string;
} {
  if (binding === null || binding.mode === 'direct') {
    return { label: DIRECT_EGRESS_LABEL, tone: 'neutral', title: 'Server IP.' };
  }
  const first = binding.airports[0];
  const extra = binding.airports.length - 1;
  if (!first) {
    return {
      label: 'Airport pool',
      tone: 'warning',
      title: 'The pool has no airports yet, so this provider cannot leave the building.',
    };
  }
  const healthy = binding.airports
    .map((airport) => `${airport.name} ${airport.healthy}/${airport.nodeCount} healthy`)
    .join(' · ');
  return { label: `Airport: ${first.name}${extra > 0 ? ` +${extra}` : ''}`, tone: 'info', title: healthy };
}

/** The exclusion counts of a dry-run plan, as sorted `reason (count)` strings. */
export function describeEgressExclusions(
  excluded: Partial<Record<EgressExclusionReason, number>>,
): string[] {
  return Object.entries(excluded)
    .filter(([, count]) => typeof count === 'number' && count > 0)
    .map(([reason, count]) => describeEgressExclusion(reason as EgressExclusionReason, count ?? 0));
}

/** One exclusion line: `Node switched off (3)`. */
export function describeEgressExclusion(reason: EgressExclusionReason, count: number): string {
  return `${EGRESS_EXCLUSION_LABELS[reason]} (${count})`;
}

/** True when the binding sends traffic through a pool (the dialog's mode). */
export function isAirportBindable(binding: ProviderEgressPublic | null): boolean {
  return binding !== null && binding.mode === 'airport';
}

/* ---- log column ---- */

/** The four optional egress columns a log row may carry (the member view has none). */
export interface LogEgressFields {
  egressNodeName?: string | null;
  egressAirportId?: string | null;
  egressNodeId?: string | null;
  egressAttempts?: number | null;
}

/** True when this row carries the egress columns at all. */
export function hasEgressFields(row: LogEgressFields): boolean {
  return row.egressNodeName !== undefined || row.egressNodeId !== undefined;
}

/**
 * The Egress cell of one log row: the node name, with the airport id as its tooltip.
 *
 * `Direct` is stated instead of left blank: an operator scanning for "did this leave through
 * the pool?" must be able to answer for every row, including the ones that did not.
 */
export function describeLogEgress(row: LogEgressFields): {
  label: string;
  title: string;
  attempts: string | null;
} {
  const name = row.egressNodeName ?? null;
  const airport = row.egressAirportId ?? null;
  const attempts =
    typeof row.egressAttempts === 'number' && row.egressAttempts > 0
      ? `${row.egressAttempts} node attempt${row.egressAttempts === 1 ? '' : 's'}`
      : null;
  if (name !== null && name.length > 0) {
    return { label: name, title: airport ? `Airport ${airport}` : 'Egress node', attempts };
  }
  return { label: 'Direct', title: 'Left from the server IP.', attempts };
}

/* ---- selection and tests ---- */

/** `37 selected` - the bulk bar's count. */
export function describeSelection(count: number): string {
  return `${count} selected`;
}

/** `Select all 48` - the bulk bar's offer, capped exactly like the ids endpoint. */
export function describeSelectAll(total: number, truncated: boolean): string {
  return truncated ? `Select first ${total}` : `Select all ${total}`;
}

/** The airport table's "Test all" label, which states the pool size it will probe. */
export function describeTestAll(count: number): string {
  return count > 0 ? `Test all (${count})` : 'Test all';
}

/** What the batch result toast says. */
export function describeTestSummary(summary: {
  tested: number;
  ok: number;
  failed: number;
  skipped: number;
  truncated: boolean;
  pending: number;
}): { title: string; description: string; tone: ToastCopyTone } {
  const base = `${summary.ok} ok · ${summary.failed} failed · ${summary.skipped} skipped`;
  const budget = summary.truncated
    ? ` · ${summary.pending} left for the next run (time budget reached)`
    : '';
  return {
    title: `Tested ${summary.tested} node${summary.tested === 1 ? '' : 's'}`,
    description: `${base}${budget}`,
    tone: summary.failed > 0 ? 'warning' : 'success',
  };
}

/** How the running scheduler describes itself. */
export function describeNodeTestProgress(progress: { done: number; total: number }): string {
  return `${progress.done} of ${progress.total} tested`;
}

export const BULK_ACTION_LABELS = { enable: 'Enable', disable: 'Disable', delete: 'Delete' } as const;

/** The toast after a bulk action. */
export function describeBulkResult(
  action: keyof typeof BULK_ACTION_LABELS,
  affected: number,
): { title: string; description: string; tone: ToastCopyTone } {
  const noun = `${affected} node${affected === 1 ? '' : 's'}`;
  if (action === 'delete') return { title: 'Nodes deleted', description: noun, tone: 'success' };
  const enabled = action === 'enable';
  return {
    title: enabled ? 'Nodes enabled' : 'Nodes disabled',
    description: `${noun} ${enabled ? 'enabled' : 'disabled'}.`,
    tone: enabled ? 'success' : 'warning',
  };
}

/* ---- node filters (the bar's pure half) ---- */

/** The filter bar's value set; the airport scope is part of it because the API is per-airport. */
export interface NodeFilterValues {
  search: string;
  airportId: string;
  protocol: AirportProtocol | '';
  health: NodeHealth | '';
  onlyEnabled: boolean;
  onlyUnhealthy: boolean;
}

/** The unfiltered view: every airport, every protocol, every health value. */
export const EMPTY_NODE_FILTERS: NodeFilterValues = {
  search: '',
  airportId: '',
  protocol: '',
  health: '',
  onlyEnabled: false,
  onlyUnhealthy: false,
};

/** True when the operator narrowed the view (so an empty table means "no match"). */
export function isNodeFilterActive(values: NodeFilterValues): boolean {
  return (
    values.search.trim().length > 0 ||
    values.airportId.length > 0 ||
    values.protocol !== '' ||
    values.health !== '' ||
    values.onlyEnabled ||
    values.onlyUnhealthy
  );
}

/**
 * The query the endpoint accepts.
 *
 * `airportId` and `onlyUnhealthy` are part of it on purpose: `GET /api/admin/nodes/ids` takes
 * them, so "select all M nodes" resolves to exactly the rows the table shows. The table still
 * applies the same shortcut locally, which is idempotent.
 */
export function toNodeQuery(values: NodeFilterValues): AirportNodesQuery {
  return {
    search: values.search.trim(),
    health: values.health,
    protocol: values.protocol,
    enabled: values.onlyEnabled ? true : undefined,
    onlyUnhealthy: values.onlyUnhealthy ? true : undefined,
    airportId: values.airportId.length > 0 ? values.airportId : undefined,
    limit: 200,
  };
}

/* ---- airport form (the dialog's pure half) ---- */

// Mirrors the server's rules (AIRPORT_NAME_MAX / SYNC_INTERVAL_* in
// `src/lib/egress/nodes/validation.ts`): a form that accepts more than the server does only
// moves the refusal later, and one that accepts less hides a legal setting.
export const AIRPORT_NAME_MAX_LENGTH = 80;
export const SYNC_INTERVAL_MIN = 15;
export const SYNC_INTERVAL_MAX = 10_080;

/** The create/edit form of one airport. The interval stays text (`<input>` value). */
export interface AirportFormValues {
  name: string;
  subscriptionUrl: string;
  autoSync: boolean;
  syncIntervalMin: string;
  enabled: boolean;
  syncNow: boolean;
}

export interface AirportFormErrors {
  name: string | null;
  subscriptionUrl: string | null;
  syncIntervalMin: string | null;
}

/** A blank create form. */
export function emptyAirportForm(): AirportFormValues {
  return {
    name: '',
    subscriptionUrl: '',
    autoSync: true,
    syncIntervalMin: '360',
    enabled: true,
    syncNow: false,
  };
}

/** The edit form of a stored airport: the URL is never pre-filled (only a hint comes back). */
export function airportToFormValues(airport: AirportPublic): AirportFormValues {
  return {
    name: airport.name,
    subscriptionUrl: '',
    autoSync: airport.autoSync,
    syncIntervalMin: String(airport.syncIntervalMin),
    enabled: airport.enabled,
    syncNow: false,
  };
}

export function emptyAirportFormErrors(): AirportFormErrors {
  return { name: null, subscriptionUrl: null, syncIntervalMin: null };
}

/** True when at least one message is set. */
export function hasAirportFormErrors(errors: AirportFormErrors): boolean {
  return errors.name !== null || errors.subscriptionUrl !== null || errors.syncIntervalMin !== null;
}

/** An `http(s)://host/…` URL, or the reason it is not one. */
export function validateSubscriptionUrl(value: string, required: boolean): string | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) return required ? 'Enter the subscription URL.' : null;
  return /^https?:\/\//i.test(trimmed) ? null : 'The URL must start with http:// or https://.';
}

/** The whole airport form, validated once. */
export function validateAirportForm(
  values: AirportFormValues,
  mode: 'create' | 'edit',
): AirportFormErrors {
  const name = values.name.trim();
  const interval = Number(values.syncIntervalMin.trim());
  const intervalOk =
    Number.isInteger(interval) && interval >= SYNC_INTERVAL_MIN && interval <= SYNC_INTERVAL_MAX;
  return {
    name:
      name.length === 0
        ? 'Enter a name for this airport.'
        : name.length > AIRPORT_NAME_MAX_LENGTH
          ? `The name must be at most ${AIRPORT_NAME_MAX_LENGTH} characters.`
          : null,
    subscriptionUrl: validateSubscriptionUrl(values.subscriptionUrl, mode === 'create'),
    syncIntervalMin: intervalOk
      ? null
      : `The interval must be a whole number of minutes between ${SYNC_INTERVAL_MIN} ` +
        `and ${SYNC_INTERVAL_MAX}.`,
  };
}

function intervalOf(values: AirportFormValues): number {
  const interval = Number(values.syncIntervalMin.trim());
  return Number.isInteger(interval) ? interval : SYNC_INTERVAL_MIN;
}

/** `POST /api/admin/airports` body. */
export function buildCreateAirportInput(values: AirportFormValues): CreateAirportPayload {
  return {
    name: values.name.trim(),
    subscriptionUrl: values.subscriptionUrl.trim(),
    autoSync: values.autoSync,
    syncIntervalMin: intervalOf(values),
    enabled: values.enabled,
    syncNow: values.syncNow,
  };
}

/**
 * `PATCH /api/admin/airports/[id]` body.
 *
 * A blank URL is *omitted* rather than sent as `''`: the server keeps the stored
 * subscription, which is the only honest option for a field the console cannot read back.
 */
export function buildUpdateAirportInput(values: AirportFormValues): UpdateAirportPayload {
  const url = values.subscriptionUrl.trim();
  const patch: UpdateAirportPayload = {
    name: values.name.trim(),
    autoSync: values.autoSync,
    syncIntervalMin: intervalOf(values),
    enabled: values.enabled,
  };
  return url.length > 0 ? { ...patch, subscriptionUrl: url } : patch;
}

/* ---- optimistic overlays (the panel owns the rollback) ---- */

/**
 * The confirmed writes the fetched rows may not show yet - the same overlay
 * `models/model-copy.ts` uses: a switch that was just accepted must not snap back to the
 * fetched value while the follow-up list request is still in flight.
 */
export function withEnabledOverride(
  overrides: Readonly<Record<string, boolean>>,
  id: string,
  enabled: boolean,
): Record<string, boolean> {
  return { ...overrides, [id]: enabled };
}

/** Drop one confirmed write (a rollback, or a row that no longer exists). */
export function withoutEnabledOverride(
  overrides: Readonly<Record<string, boolean>>,
  id: string,
): Record<string, boolean> {
  if (!(id in overrides)) return { ...overrides };
  const next = { ...overrides };
  delete next[id];
  return next;
}

/** A row with its overlay applied; the fetched row itself is never mutated. */
export function applyEnabledOverride<T extends { id: string; enabled: boolean }>(
  row: T,
  overrides: Readonly<Record<string, boolean>>,
): T {
  const enabled = overrides[row.id];
  return enabled === undefined || enabled === row.enabled ? row : { ...row, enabled };
}

/* ---- failure wording ---- */

/** Operator text for a refused or failed request (403 becomes the shell's own sentence). */
export function describeAirportFailure(error: unknown, fallback = AIRPORTS_FAILURE_MESSAGE): string {
  if (isForbidden(error)) return ADMIN_REQUIRED_MESSAGE;
  const described = describeApiFailure(error);
  return described.length > 0 ? described : fallback;
}

/** Wrap anything the client threw into the `ApiError` shape the panels render. */
export function toAirportError(cause: unknown, fallback = AIRPORTS_FAILURE_MESSAGE): ApiError {
  if (cause instanceof ApiError) return cause;
  return new ApiError(cause instanceof Error ? cause.message : fallback, 0, 'network');
}

/** The delete confirmation body: what disappears and what merely stops being used. */
export function describeDeleteAirport(airport: AirportPublic): string {
  return (
    `${airport.name} and its ${describeNodeCount(airport)} will be deleted. Every provider ` +
    'bound to this airport loses it; a provider left with an empty pool falls back only if ' +
    'direct fallback is on.'
  );
}

/** What the operator is told after a save. */
export function describeSavedAirport(created: boolean): { title: string; description: string } {
  return created
    ? {
        title: 'Airport added',
        description: 'Sync it to import the subscription, or let the schedule do it.',
      }
    : { title: 'Airport saved', description: 'The subscription settings are stored.' };
}

/** What the operator is told after a delete. */
export function describeDeletedAirport(airport: AirportPublic): {
  title: string;
  description: string;
} {
  return { title: 'Airport deleted', description: `${airport.name} and its nodes are gone.` };
}

/** What the operator is told after a restart. */
export function describeRestartedEngine(running: boolean): {
  title: string;
  description: string;
  tone: ToastCopyTone;
} {
  return running
    ? { title: 'Core restarted', description: 'The lanes are bound again.', tone: 'success' }
    : {
        title: 'Core did not start',
        description:
          'Read the last error on the engine card; nodes that need it stay unsupported.',
        tone: 'danger',
      };
}

/** The node detail dialog's save note: what the PATCH actually changes. */
export const NODE_EDIT_NOTE =
  'Only the name, the on/off switch and the note are writable here. Server, port, protocol ' +
  'and parameters belong to the subscription; edit the subscription and sync to change them.';

/** The sentence under the node card: what a test actually does. */
export const POOL_FOOTER_NOTE =
  'A node test opens a real tunnel through the gateway, three at a time; health and latency ' +
  'are written by those probes, never by hand. A provider keeps leaving from the server IP ' +
  'until its Egress binding is set on the Providers page.';

/** `12 of 48 nodes are dialable by the running engine` - the engine card's summary line. */
export function describeEngineNodeCounts(counts: { total: number; supported: number }): string {
  return (
    `${formatCompactNumber(counts.supported)} of ${formatCompactNumber(counts.total)} nodes ` +
    'are dialable by the running engine'
  );
}
