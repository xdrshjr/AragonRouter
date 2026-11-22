/**
 * Pure decisions of the capability console (spec 3.2, 3.3, 9.2).
 *
 * Nothing here renders, fetches or reads the clock: every time-dependent answer takes `now`
 * as an argument, so the same call returns the same value on the server, in the browser and
 * in a test. The components turn these decisions into copy (`capability-copy.ts`).
 */

import type {
  CapabilityAdminDto,
  CapabilityId,
  CredentialDto,
  CredentialState,
  CredentialStatusFilter,
  CredentialSummaryDto,
  EventDto,
  JobDto,
  JobStatus,
  LiveTestRequest,
  ParamFieldDto,
  PoolSummaryDto,
  PresetDto,
  ProbeOutcome,
  ProviderDto,
  PurgeReportDto,
  Readiness,
  ReadinessState,
} from '@/components/console/capability-types';
import { CAPABILITY_IDS } from '@/components/console/capability-types';

/* ------------------------------------------------------------------ readiness */

export type StatusTone = 'success' | 'warning' | 'danger' | 'neutral';

/** What the administrator should do next about a capability. */
export type NextActionKind = 'enable' | 'addProvider' | 'addCredential' | 'test';

/** Reason tokens the server sends with a readiness verdict (`readiness.ts`). */
export type ReadinessReason =
  | 'capability_off'
  | 'no_provider'
  | 'no_credential'
  | 'all_credentials_down'
  | 'awaiting_recheck'
  | 'credentials_unhealthy'
  | 'last_test_failed'
  | 'healthy';

export const READINESS_TONES: Readonly<Record<ReadinessState, StatusTone>> = {
  off: 'neutral',
  no_provider: 'warning',
  no_credential: 'warning',
  down: 'danger',
  degraded: 'warning',
  ready: 'success',
};

const NEXT_ACTIONS: Readonly<Record<ReadinessState, NextActionKind | null>> = {
  off: 'enable',
  no_provider: 'addProvider',
  no_credential: 'addCredential',
  down: 'test',
  degraded: 'test',
  ready: null,
};

export interface ReadinessView {
  state: ReadinessState;
  tone: StatusTone;
  nextAction: NextActionKind | null;
  /**
   * The `degraded` flavour of RV-2: every serviceable key is persistently bad but at least
   * one has served its cooldown, so the next real request will retry it ("waiting for
   * re-check"). It is what a `down` pool turns into the moment its cooldown ends.
   */
  isAwaitingRecheck: boolean;
}

/** Tone, next step and the re-check flavour of one readiness verdict. */
export function describeReadiness(readiness: Readiness): ReadinessView {
  const { state, reason, counts } = readiness;
  const isAwaitingRecheck =
    state === 'degraded' &&
    (reason === 'awaiting_recheck' || (counts.healthy === 0 && counts.awaitingRecheck > 0));
  return {
    state,
    tone: READINESS_TONES[state],
    nextAction: NEXT_ACTIONS[state],
    isAwaitingRecheck,
  };
}

/** Counts the reason sentences interpolate. */
export function readinessParams(readiness: Readiness): Record<string, number> {
  const { counts } = readiness;
  return {
    providers: counts.enabledProviders,
    credentials: counts.serviceable,
    healthy: counts.healthy,
    down: counts.downCooling,
    awaiting: counts.awaitingRecheck,
    cooling: counts.cooling,
  };
}

/** Whether a reason token is one the console has copy for. */
export function isReadinessReason(value: string): value is ReadinessReason {
  return (
    value === 'capability_off' ||
    value === 'no_provider' ||
    value === 'no_credential' ||
    value === 'all_credentials_down' ||
    value === 'awaiting_recheck' ||
    value === 'credentials_unhealthy' ||
    value === 'last_test_failed' ||
    value === 'healthy'
  );
}

/* ------------------------------------------------------------------ checklist */

export type ChecklistStepId = 'switch' | 'provider' | 'credential';

export interface ChecklistStep {
  id: ChecklistStepId;
  isDone: boolean;
}

export interface Checklist {
  steps: readonly ChecklistStep[];
  doneCount: number;
  totalCount: number;
  /** The first step still open, or `null` when the capability is fully set up. */
  next: ChecklistStepId | null;
}

/**
 * The three-step setup checklist of one capability (spec 3.3): switch on, at least one
 * enabled upstream, at least one serviceable credential whose upstream passed a test.
 */
export function buildChecklist(
  capability: Pick<CapabilityAdminDto, 'enabled' | 'readiness' | 'tested'>,
): Checklist {
  const { counts } = capability.readiness;
  const steps: ChecklistStep[] = [
    { id: 'switch', isDone: capability.enabled },
    { id: 'provider', isDone: counts.enabledProviders > 0 },
    { id: 'credential', isDone: capability.tested && counts.serviceable > 0 },
  ];
  const doneCount = steps.filter((step) => step.isDone).length;
  return {
    steps,
    doneCount,
    totalCount: steps.length,
    next: steps.find((step) => !step.isDone)?.id ?? null,
  };
}

export interface OverviewSummary {
  ready: number;
  /** Capabilities that are on but need work: not set up, failing or partly failing. */
  attention: number;
  off: number;
}

/** The header line: `N ready - M need attention`. A switched-off capability is neither. */
export function summarizeOverview(capabilities: readonly CapabilityAdminDto[]): OverviewSummary {
  const summary: OverviewSummary = { ready: 0, attention: 0, off: 0 };
  for (const capability of capabilities) {
    const { state } = capability.readiness;
    if (state === 'ready') summary.ready += 1;
    else if (state === 'off') summary.off += 1;
    else summary.attention += 1;
  }
  return summary;
}

/** The onboarding card shows while no capability has even an upstream yet. */
export function isFirstRun(capabilities: readonly CapabilityAdminDto[]): boolean {
  return (
    capabilities.length > 0 &&
    capabilities.every((capability) => capability.readiness.state === 'no_provider')
  );
}

/* ------------------------------------------------------------------ pools */

export type PoolSegmentId = 'available' | 'cooling' | 'failed' | 'disabled' | 'expired';

export interface PoolSegment {
  id: PoolSegmentId;
  count: number;
  /** Share of the bar, 0 to 100. */
  percent: number;
}

const POOL_SEGMENT_ORDER: readonly PoolSegmentId[] = [
  'available',
  'cooling',
  'failed',
  'disabled',
  'expired',
];

/**
 * The segments of an upstream's pool bar. A segment with no keys is left out, so the bar and
 * its text counters always agree; an empty pool has no segments at all.
 */
export function buildPoolSegments(pool: PoolSummaryDto): PoolSegment[] {
  const counted = POOL_SEGMENT_ORDER.map((id) => ({ id, count: pool[id] }));
  const present = counted.filter((segment) => segment.count > 0);
  const sum = present.reduce((total, segment) => total + segment.count, 0);
  return present.map((segment) => ({ ...segment, percent: (segment.count / sum) * 100 }));
}

export const CREDENTIAL_FILTERS = [
  'all',
  'available',
  'cooling',
  'failed',
  'disabled',
  'expired',
] as const;

export type CredentialFilter = (typeof CREDENTIAL_FILTERS)[number];

/** How many keys a filter chip announces; the counters come from the whole pool. */
export function countForFilter(summary: CredentialSummaryDto, filter: CredentialFilter): number {
  return filter === 'all' ? summary.total : summary[filter];
}

/** The `status` query value of a filter chip; `all` sends none. */
export function toStatusFilter(filter: CredentialFilter): CredentialStatusFilter | undefined {
  return filter === 'all' ? undefined : filter;
}

/**
 * The credential state a row falls back to when the server omitted it, using the same
 * precedence as the server: disabled and expired beat health, health beats cooling.
 */
export function deriveCredentialState(
  credential: Pick<CredentialDto, 'enabled' | 'health' | 'cooldownUntil' | 'expiresAt'>,
  now: number,
): CredentialState {
  if (!credential.enabled) return 'disabled';
  if (credential.expiresAt !== null && credential.expiresAt <= now) return 'expired';
  if (credential.health === 'invalid' || credential.health === 'exhausted') {
    return credential.health;
  }
  const isCooling = credential.cooldownUntil !== null && credential.cooldownUntil > now;
  return isCooling ? 'cooling' : 'available';
}

const CREDENTIAL_TONES: Readonly<Record<CredentialState, StatusTone>> = {
  available: 'success',
  cooling: 'warning',
  invalid: 'danger',
  exhausted: 'danger',
  disabled: 'neutral',
  expired: 'neutral',
};

/** The badge tone of a credential state. */
export function credentialTone(state: CredentialState): StatusTone {
  return CREDENTIAL_TONES[state];
}

export type CooldownNote =
  | { kind: 'cooling'; minutes: number; seconds: number }
  | { kind: 'awaitingRecheck' }
  | null;

/**
 * What the status cell says under the badge: a countdown while the key is cooling, or
 * "waiting for re-check" once a persistently bad key has served its cooldown (RV-2).
 */
export function describeCooldownNote(credential: CredentialDto, now: number): CooldownNote {
  const remainingMs = (credential.cooldownUntil ?? 0) - now;
  if (credential.state === 'cooling' || (remainingMs > 0 && credential.enabled)) {
    const totalSeconds = Math.max(1, Math.ceil(remainingMs / 1000));
    return { kind: 'cooling', minutes: Math.floor(totalSeconds / 60), seconds: totalSeconds % 60 };
  }
  const isBad = credential.state === 'invalid' || credential.state === 'exhausted';
  return isBad ? { kind: 'awaitingRecheck' } : null;
}

/** The rows with one credential swapped for a fresher copy (a test answer, a switch). */
export function replaceCredential(
  rows: readonly CredentialDto[],
  updated: CredentialDto,
): CredentialDto[] {
  return rows.map((row) => (row.id === updated.id ? updated : row));
}

/** The ids of the rows a "test all" run covers: every key that can still be served. */
export function testableCredentialIds(rows: readonly CredentialDto[]): string[] {
  return rows.filter((row) => row.state !== 'disabled').map((row) => row.id);
}

/** Split ids into batches of at most `size` (the probe endpoint takes 25 keys at a time). */
export function chunkIds(ids: readonly string[], size: number): string[][] {
  const batches: string[][] = [];
  for (let start = 0; start < ids.length; start += size) {
    batches.push(ids.slice(start, start + size));
  }
  return batches;
}

/** Lines of a pasted key list that will be sent: blank lines and `#` comments do not count. */
export function countKeyLines(text: string): number {
  return text
    .split(/\r\n|\n|\r/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#')).length;
}

/* ------------------------------------------------------------------ providers */

/** Providers in display order: capability order first, then failover position. */
export function sortProviders(providers: readonly ProviderDto[]): ProviderDto[] {
  const rank = (id: CapabilityId): number => CAPABILITY_IDS.indexOf(id);
  return [...providers].sort(
    (left, right) =>
      rank(left.capabilityId) - rank(right.capabilityId) || left.position - right.position,
  );
}

/** The providers a filter chip shows; `all` keeps every capability. */
export function filterProviders(
  providers: readonly ProviderDto[],
  capabilityId: CapabilityId | 'all',
): ProviderDto[] {
  const sorted = sortProviders(providers);
  return capabilityId === 'all'
    ? sorted
    : sorted.filter((provider) => provider.capabilityId === capabilityId);
}

/**
 * The `position` to PATCH for moving a provider one step, or `null` at the ends of its
 * capability's failover order. `siblings` are the providers of that one capability.
 */
export function reorderTarget(
  siblings: readonly ProviderDto[],
  providerId: string,
  direction: -1 | 1,
): number | null {
  const ordered = sortProviders(siblings);
  const index = ordered.findIndex((provider) => provider.id === providerId);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= ordered.length) return null;
  return target;
}

/* ------------------------------------------------------------------ preset form */

/** A field that only makes sense together with another one (the custom video profile). */
const DEPENDENT_FIELDS: Readonly<Record<string, string>> = { customProfile: 'customModel' };

export type ParamProblem = 'required' | 'format' | 'choice';

/** The condition under which a conditional field is shown, if it has one. */
function conditionOf(
  field: ParamFieldDto,
  fields: readonly ParamFieldDto[],
): ParamFieldDto['requiredWhen'] {
  if (field.requiredWhen) return field.requiredWhen;
  const owner = DEPENDENT_FIELDS[field.name];
  return owner ? fields.find((candidate) => candidate.name === owner)?.requiredWhen : undefined;
}

/** Whether the form shows a field for the current values. */
export function isParamVisible(
  field: ParamFieldDto,
  fields: readonly ParamFieldDto[],
  values: Readonly<Record<string, string>>,
): boolean {
  const condition = conditionOf(field, fields);
  return condition === undefined || values[condition.field] === condition.equals;
}

/** Starting values of the form: the stored ones when editing, else each field's default. */
export function initialParamValues(
  preset: PresetDto,
  stored: Readonly<Record<string, unknown>> = {},
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of preset.params) {
    const kept = stored[field.name];
    values[field.name] = typeof kept === 'string' ? kept : (field.default ?? '');
  }
  return values;
}

function problemOf(field: ParamFieldDto, text: string, isMandatory: boolean): ParamProblem | null {
  if (text.length === 0) return isMandatory ? 'required' : null;
  if (field.kind === 'choice' && !(field.choices ?? []).includes(text)) return 'choice';
  if (field.pattern !== undefined && !new RegExp(field.pattern).test(text)) return 'format';
  return null;
}

/** Problems of the visible fields, by field name; an empty object means the form may go. */
export function validateParamValues(
  preset: PresetDto,
  values: Readonly<Record<string, string>>,
): Record<string, ParamProblem> {
  const problems: Record<string, ParamProblem> = {};
  for (const field of preset.params) {
    if (!isParamVisible(field, preset.params, values)) continue;
    const text = (values[field.name] ?? '').trim();
    const isConditional = field.requiredWhen !== undefined;
    const problem = problemOf(field, text, field.required || isConditional);
    if (problem !== null) problems[field.name] = problem;
  }
  return problems;
}

/** The `params` object to send: visible, non-empty fields only (hidden ones are dropped). */
export function collectParams(
  preset: PresetDto,
  values: Readonly<Record<string, string>>,
): Record<string, string> {
  const params: Record<string, string> = {};
  for (const field of preset.params) {
    const text = (values[field.name] ?? '').trim();
    if (text.length > 0 && isParamVisible(field, preset.params, values)) params[field.name] = text;
  }
  return params;
}

/* ------------------------------------------------------------------ jobs, assets, numbers */

/** How an asset is named on screen: its title, or the start of its id when it has none. */
export function assetDisplayName(asset: { title: string | null; id: string }): string {
  return asset.title ?? asset.id.slice(0, 8);
}

/** The start of a job id: enough to tell two jobs apart in a dialog title. */
export function shortJobId(id: string): string {
  return id.slice(0, 8);
}

const LIVE_JOB_STATUSES: ReadonlySet<JobStatus> = new Set(['queued', 'running']);

/** A job can be cancelled (locally) only while it is queued or running. */
export function isJobLive(status: JobStatus): boolean {
  return LIVE_JOB_STATUSES.has(status);
}

/** Milliseconds a job has been (or was) running; never negative. */
export function jobElapsedMs(job: Pick<JobDto, 'createdAt' | 'finishedAt'>, now: number): number {
  return Math.max(0, (job.finishedAt ?? now) - job.createdAt);
}

const JOB_TONES: Readonly<Record<JobStatus, StatusTone>> = {
  queued: 'neutral',
  running: 'warning',
  succeeded: 'success',
  failed: 'danger',
  expired: 'neutral',
  cancelled: 'neutral',
};

/** The badge tone of a job status. */
export function jobTone(status: JobStatus): StatusTone {
  return JOB_TONES[status];
}

/** `45s`, `3m 20s`, `2h 5m`: units are symbols, so no dictionary is needed. */
export function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  if (minutes < 60) return `${minutes}m ${totalSeconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

/** `1536` -> `1.5 KB`; whole bytes stay whole. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), BYTE_UNITS.length - 1);
  const value = bytes / 1024 ** exponent;
  const digits = exponent === 0 || value >= 100 ? 0 : 1;
  return `${value.toFixed(digits)} ${BYTE_UNITS[exponent]}`;
}

export type SpanBucket =
  | { kind: 'now' }
  | { kind: 'minutes'; value: number }
  | { kind: 'hours'; value: number }
  | { kind: 'days'; value: number };

/** How far away a future instant is, in the largest whole unit (`2` days, `5` hours). */
export function describeTimeUntil(at: number, now: number): SpanBucket {
  const minutes = Math.floor((at - now) / 60_000);
  if (minutes < 1) return { kind: 'now' };
  if (minutes < 60) return { kind: 'minutes', value: minutes };
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return { kind: 'hours', value: hours };
  return { kind: 'days', value: Math.floor(hours / 24) };
}

/** A daily limit typed into an input: a non-negative whole number (`0` = unlimited). */
export function parseDailyLimit(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,9}$/.test(trimmed)) return null;
  return Number(trimmed);
}

/** `http:` and `https:` URLs only; anything else (`javascript:`, `data:`) is dropped. */
export function toSafeHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    // Not a URL at all: the credit line then renders as plain text.
    return null;
  }
}

/* ------------------------------------------------------------------ live tests */

/** Capabilities whose live-test sample costs real money (spec 5.10). */
const BILLED_CAPABILITIES: ReadonlySet<CapabilityId> = new Set(['ai_image', 'ai_video', 'tts']);

/** True when the live test of this capability needs the "will incur real charges" tick. */
export function isBilledCapability(capabilityId: CapabilityId): boolean {
  return BILLED_CAPABILITIES.has(capabilityId);
}

/** Whether a live test may be started: a billed sample only after the tick. */
export function canRunLiveTest(capabilityId: CapabilityId, hasConfirmedBilling: boolean): boolean {
  return !isBilledCapability(capabilityId) || hasConfirmedBilling;
}

/**
 * Whether "clear expired" may be confirmed: only once the dry run has said what it would do.
 * While the preview is loading, or failed, the button would have done nothing.
 */
export function canConfirmPurge(preview: PurgeReportDto | null): boolean {
  return preview !== null;
}

/**
 * The capability the activity tab opens on: the first one that is switched on but not fully
 * ready, which is where an operator who opens "activity" is usually headed. A switched-off
 * capability is a decision, not a problem. All healthy (or nothing loaded yet) -> the first.
 */
export function firstCapabilityNeedingAttention(
  capabilities: readonly CapabilityAdminDto[],
): CapabilityId {
  const needsAttention = capabilities.find(
    (capability) => capability.readiness.state !== 'ready' && capability.readiness.state !== 'off',
  );
  return needsAttention?.id ?? CAPABILITY_IDS[0] ?? 'ai_image';
}

/* ------------------------------------------------------------------ probes */

const PROBE_TONES: Readonly<Record<ProbeOutcome, StatusTone>> = {
  ok: 'success',
  invalid_credentials: 'danger',
  not_entitled: 'warning',
  rate_limited: 'warning',
  unreachable: 'danger',
  upstream_error: 'danger',
  unverifiable: 'neutral',
};

/** The tone of a probe outcome: green only for `ok`, grey when the probe could not decide. */
export function probeTone(outcome: ProbeOutcome): StatusTone {
  return PROBE_TONES[outcome];
}

/* ------------------------------------------------------------------ search previews */

export interface PreviewItem {
  id: string;
  title: string;
  /** A thumbnail address, only when it is a plain http(s) URL. */
  thumbUrl: string | null;
  /** A playable preview address, only when it is a plain http(s) URL. */
  previewUrl: string | null;
}

function textField(item: Readonly<Record<string, unknown>>, name: string): string | null {
  const value = item[name];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

/**
 * One live-test search hit as the preview shows it. The item is an upstream's own record, so
 * every field is read defensively and both addresses must pass the `http(s)` whitelist before
 * they reach an `<img>` or an `<audio>` element.
 */
export function describePreviewItem(item: Readonly<Record<string, unknown>>): PreviewItem {
  const id = textField(item, 'id') ?? '';
  const title = textField(item, 'name') ?? textField(item, 'description') ?? id;
  return {
    id,
    title,
    thumbUrl: toSafeHttpUrl(item.thumbUrl),
    previewUrl: toSafeHttpUrl(item.previewUrl),
  };
}

/** The first `limit` hits of a search preview, described. */
export function describePreviewItems(
  items: ReadonlyArray<Readonly<Record<string, unknown>>>,
  limit = 3,
): PreviewItem[] {
  return items.slice(0, limit).map(describePreviewItem);
}

/** A job is finished (succeeded, failed, expired or cancelled): nothing left to wait for. */
export function isJobTerminal(status: JobStatus): boolean {
  return !LIVE_JOB_STATUSES.has(status);
}

/**
 * The live-test request: `confirmBilled` travels only for a billed sample that was confirmed,
 * and `credentialId` only when one key was picked (otherwise the server takes the first
 * serviceable one).
 */
export function buildLiveTestRequest(
  capabilityId: CapabilityId,
  credentialId: string,
  hasConfirmedBilling: boolean,
): LiveTestRequest {
  const request: LiveTestRequest = {};
  if (credentialId.length > 0) request.credentialId = credentialId;
  if (isBilledCapability(capabilityId) && hasConfirmedBilling) request.confirmBilled = true;
  return request;
}

/* ------------------------------------------------------------------ activity */

/**
 * Which timeline a feed reads: one upstream's (the drawer) or a whole capability's, which
 * also holds the capability-level events and the history of deleted upstreams (RW-4).
 */
export type ActivitySource =
  | { endpoint: 'provider'; providerId: string }
  | {
      endpoint: 'capability';
      capabilityId: CapabilityId;
      /** One upstream of the capability; absent reads all of them. */
      providerId?: string;
      /** Only the events that belong to no upstream. Wins over `providerId`. */
      isCapabilityLevelOnly?: boolean;
    };

/** A stable identity of a source, for effect dependencies and "did it change" checks. */
export function activitySourceKey(source: ActivitySource): string {
  if (source.endpoint === 'provider') return `provider:${source.providerId}`;
  const scope = source.isCapabilityLevelOnly ? 'level' : (source.providerId ?? 'all');
  return `capability:${source.capabilityId}:${scope}`;
}

export type ActorKind = 'traffic' | 'probe' | 'scheduler' | 'alerts' | 'user' | 'unknown';

/** Who did it, from the `actor` token the server writes (`user:<id>`, `system:<part>`). */
export function describeActor(actor: string): ActorKind {
  if (actor === 'system:traffic') return 'traffic';
  if (actor === 'system:probe') return 'probe';
  if (actor === 'system:scheduler') return 'scheduler';
  if (actor === 'system:alerts') return 'alerts';
  return actor.startsWith('user:') ? 'user' : 'unknown';
}

/* ------------------------------------------------------------------ navigation */

export const TAB_IDS = ['overview', 'providers', 'jobs', 'quotas', 'assets', 'activity'] as const;
export type TabId = (typeof TAB_IDS)[number];

export const DRAWER_SECTIONS = ['settings', 'credentials', 'egress', 'activity'] as const;
export type DrawerSection = (typeof DRAWER_SECTIONS)[number];
