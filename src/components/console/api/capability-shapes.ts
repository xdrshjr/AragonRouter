import {
  CAPABILITY_IDS,
  KEY_MAX_ATTEMPTS_DEFAULT,
  PROBE_OUTCOMES,
  PROVIDER_TIMEOUT_DEFAULT_MS,
  USER_TIERS,
  type CapabilityAdminDto,
  type CapabilityId,
  type CapabilityKind,
  type EgressSummaryDto,
  type KeyStrategyName,
  type ParamFieldDto,
  type PoolSummaryDto,
  type PresetDto,
  type ProbeSummaryDto,
  type ProviderDto,
  type QuotaUnit,
  type Readiness,
  type ReadinessCounts,
  type ReadinessState,
  type TierGrants,
} from '@/components/console/capability-types';
import { objectOf } from './airports-shapes';
import {
  protocolShapeError,
  readCount,
  readIdentifier,
  readOptionalCount,
  readOptionalText,
} from './shapes';

/**
 * Wire readers of the media plane's admin surface (lesson L-2).
 *
 * One normaliser per DTO of `view-types.ts` (capabilities, presets, upstreams; the pool is in
 * `capability-pool-shapes.ts`). An id, a state or an enum that decides what a
 * button does is a protocol fault when it is unusable (a row nobody can address is worse than
 * an error); everything presentational falls back to a neutral value, so a field the server
 * adds or drops never blanks the page. `capability-media-shapes.ts` holds jobs, assets and quotas.
 */

const CAPABILITY_KINDS: readonly CapabilityKind[] = ['generate', 'async', 'stream', 'search'];
const QUOTA_UNITS: readonly QuotaUnit[] = ['image', 'video', 'thousand_chars', 'search'];
const READINESS_STATES: readonly ReadinessState[] = [
  'off',
  'no_provider',
  'no_credential',
  'down',
  'degraded',
  'ready',
];
const STRATEGIES: readonly KeyStrategyName[] = ['failover', 'round-robin', 'random'];
const DEFAULT_UNITS: Readonly<Record<CapabilityId, QuotaUnit>> = {
  ai_image: 'image',
  ai_video: 'video',
  tts: 'thousand_chars',
  image_search: 'search',
  video_search: 'search',
  audio_search: 'search',
};

/** A member of `allowed`, or `null`. */
export function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : null;
}

/** A finite number, else `fallback`: a latency or a limit must never print `NaN`. */
export function readNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Text as sent, `''` when absent. */
export function readText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** A plain object, or `{}` for anything else. */
export function readRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** The rows of an array, or none. */
export function readRows(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** A capability id the page can key by; anything else is a protocol fault. */
export function readCapabilityId(value: unknown, what: string): CapabilityId {
  const id = oneOf(value, CAPABILITY_IDS);
  if (id === null) throw protocolShapeError(what);
  return id;
}

/** `{en, zh}` of a registry label; each side falls back to the other, then to `fallback`. */
function readLabel(value: unknown, fallback: string): { en: string; zh: string } {
  const record = readRecord(value);
  const en = readOptionalText(record.en) ?? readOptionalText(record.zh) ?? fallback;
  return { en, zh: readOptionalText(record.zh) ?? en };
}

/* ------------------------------------------------------------------ capabilities */

function normalizeCounts(value: unknown): ReadinessCounts {
  const record = readRecord(value);
  return {
    providers: readCount(record.providers),
    enabledProviders: readCount(record.enabledProviders),
    credentials: readCount(record.credentials),
    serviceable: readCount(record.serviceable),
    healthy: readCount(record.healthy),
    downCooling: readCount(record.downCooling),
    awaitingRecheck: readCount(record.awaitingRecheck),
    cooling: readCount(record.cooling),
  };
}

/** The verdict of one capability; the state decides which buttons exist, so it is mandatory. */
export function normalizeReadiness(raw: unknown): Readiness {
  const record = objectOf(raw, 'readiness');
  const state = oneOf(record.state, READINESS_STATES);
  if (state === null) throw protocolShapeError('readiness');
  return { state, reason: readText(record.reason), counts: normalizeCounts(record.counts) };
}

/** Tier verdicts; a tier the server did not name is open (the grants default). */
export function normalizeGrants(raw: unknown): TierGrants {
  const record = readRecord(raw);
  const grants = {} as TierGrants;
  for (const tier of USER_TIERS) grants[tier] = record[tier] !== false;
  return grants;
}

function normalizeToday(raw: unknown): { calls: number; errors: number } {
  const record = readRecord(raw);
  return { calls: readCount(record.calls), errors: readCount(record.errors) };
}

/** One row of the capability matrix. */
export function normalizeCapability(raw: unknown): CapabilityAdminDto {
  const record = objectOf(raw, 'capability');
  const id = readCapabilityId(record.id, 'capability');
  return {
    id,
    kind: oneOf(record.kind, CAPABILITY_KINDS) ?? 'generate',
    label: readLabel(record.label, id),
    quotaUnit: oneOf(record.quotaUnit, QUOTA_UNITS) ?? DEFAULT_UNITS[id],
    enabled: record.enabled === true,
    defaultDailyLimit: readCount(record.defaultDailyLimit),
    readiness: normalizeReadiness(record.readiness),
    grants: normalizeGrants(record.grants),
    today: normalizeToday(record.today),
    sortOrder: readCount(record.sortOrder),
    tested: record.tested === true,
  };
}

/* ------------------------------------------------------------------ presets */

function normalizeParamField(raw: unknown): ParamFieldDto {
  const record = objectOf(raw, 'preset field');
  const condition = readRecord(record.requiredWhen);
  const field: ParamFieldDto = {
    name: readIdentifier(record.name, 'preset field'),
    kind: record.kind === 'choice' ? 'choice' : 'text',
    labelKey: readOptionalText(record.labelKey) ?? readIdentifier(record.name, 'preset field'),
    required: record.required === true,
  };
  const fallback = readOptionalText(record.default);
  if (fallback !== null) field.default = fallback;
  if (Array.isArray(record.choices)) {
    field.choices = record.choices.filter((choice): choice is string => typeof choice === 'string');
  }
  const pattern = readOptionalText(record.pattern);
  if (pattern !== null) field.pattern = pattern;
  if (typeof condition.field === 'string' && typeof condition.equals === 'string') {
    field.requiredWhen = { field: condition.field, equals: condition.equals };
  }
  return field;
}

/** One preset of the "new upstream" form. */
export function normalizePreset(raw: unknown): PresetDto {
  const record = objectOf(raw, 'preset');
  const id = readIdentifier(record.id, 'preset');
  return {
    id,
    capabilityId: readCapabilityId(record.capabilityId, 'preset'),
    label: readLabel(record.label, id),
    defaultBaseUrl: readText(record.defaultBaseUrl),
    params: readRows(record.params).map(normalizeParamField),
    verifyLevel: record.verifyLevel === 'billed_minimal' ? 'billed_minimal' : 'free',
    probeSummary: readText(record.probeSummary),
    assetHostSuffixes: readRows(record.assetHostSuffixes).filter(
      (host): host is string => typeof host === 'string',
    ),
    docsUrl: readText(record.docsUrl),
  };
}

/* ------------------------------------------------------------------ providers */

function normalizePool(raw: unknown): PoolSummaryDto {
  const record = readRecord(raw);
  return {
    total: readCount(record.total),
    available: readCount(record.available),
    cooling: readCount(record.cooling),
    failed: readCount(record.failed),
    disabled: readCount(record.disabled),
    expired: readCount(record.expired),
  };
}

function normalizeEgressSummary(raw: unknown): EgressSummaryDto {
  const record = readRecord(raw);
  return {
    mode: record.mode === 'airport' ? 'airport' : 'direct',
    strategy: oneOf(record.strategy, STRATEGIES) ?? 'failover',
    airportCount: readCount(record.airportCount),
    pinnedNodeName: readOptionalText(record.pinnedNodeName),
    allowDirectFallback: record.allowDirectFallback === true,
  };
}

function normalizeProbeSummary(raw: unknown): ProbeSummaryDto | null {
  if (raw === null || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  return {
    outcome: oneOf(record.outcome, PROBE_OUTCOMES) ?? 'unverifiable',
    at: readCount(record.at),
    latencyMs: readOptionalCount(record.latencyMs),
    reason: readOptionalText(record.reason),
  };
}

function normalizeLastLive(raw: unknown): { ok: boolean; at: number } | null {
  if (raw === null || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  return { ok: record.ok === true, at: readCount(record.at) };
}

/** One upstream instance with its pool counters and egress summary. */
export function normalizeProvider(raw: unknown): ProviderDto {
  const record = objectOf(raw, 'upstream');
  const id = readIdentifier(record.id, 'upstream');
  return {
    id,
    capabilityId: readCapabilityId(record.capabilityId, 'upstream'),
    preset: readText(record.preset),
    name: readOptionalText(record.name) ?? id,
    baseUrl: readText(record.baseUrl),
    params: readRecord(record.params),
    enabled: record.enabled === true,
    position: readCount(record.position),
    timeoutMs: readCount(record.timeoutMs) || PROVIDER_TIMEOUT_DEFAULT_MS,
    keyStrategy: oneOf(record.keyStrategy, STRATEGIES) ?? 'failover',
    keyMaxAttempts: readCount(record.keyMaxAttempts) || KEY_MAX_ATTEMPTS_DEFAULT,
    pool: normalizePool(record.pool),
    egress: normalizeEgressSummary(record.egress),
    liveJobs: readCount(record.liveJobs),
    lastTest: normalizeProbeSummary(record.lastTest),
    lastLive: normalizeLastLive(record.lastLive),
    createdAt: readCount(record.createdAt),
    updatedAt: readCount(record.updatedAt),
  };
}
