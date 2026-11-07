import { newId } from '@/lib/crypto';
import { execute, queryAll, queryOne, withTransaction } from '@/lib/db';
import { sendThroughPlan } from '@/lib/egress/attempts';
import { resolveEgressPlan } from '@/lib/egress/binding';
import { upstreamFetch } from '@/lib/egress/dispatch';
import { DIRECT_ATTEMPT, type EgressAttempt } from '@/lib/egress/types';
import {
  AUTO_DISABLE_MAX,
  KEY_MAX_ATTEMPTS_MAX,
  KEY_MAX_ATTEMPTS_MIN,
  PATROL_INTERVAL_MAX,
  PATROL_INTERVAL_MIN,
  clearPatrolUnsupported,
  countCredentials,
  createCredential,
  emptyPoolHealth,
  emptySummary,
  importCredentials,
  maskKey,
  mergeSignals,
  primaryHints,
  probeUpstream,
  readAllPoolHealth,
  readPoolHealth,
  sendWithCredentialPool,
  summarizeAllCredentials,
  toPatrolSettings,
  updateCredential,
  type PoolOutcome,
  type PoolProvider,
  type ProbeTarget,
} from '@/lib/provider-credentials';
import type {
  CredentialSummary,
  KeyStrategy,
  PoolHealth,
  Protocol,
  ProviderPublic,
} from '@/lib/types';
import { isKeyStrategy, isProtocol } from '@/lib/types';
import { MODELS_PATH, joinUpstreamUrl, upstreamAuthHeaders } from '@/lib/upstream';

const NAME_MAX_LENGTH = 64;
const BASE_URL_MAX_LENGTH = 500;
const API_KEY_MAX_LENGTH = 4096;

export interface ProviderRow {
  id: string;
  name: string;
  protocol: Protocol;
  base_url: string;
  /** Legacy single-key column: kept for rollback, `''` for providers created after pools. */
  api_key_enc: string;
  enabled: number;
  created_at: number;
  key_strategy: KeyStrategy;
  key_max_attempts: number;
  key_cursor: number;
  patrol_enabled: number;
  patrol_interval_min: number;
  auto_disable_after: number;
  patrol_last_run_at: number | null;
  patrol_last_summary: string | null;
}

/**
 * A provider as the relay sees it. It carries no secret: keys live in the provider's
 * credential pool and are decrypted only inside the rotation engine.
 */
export type RelayProvider = PoolProvider;
export type { PoolProvider };

export class ProviderValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProviderValidationError';
  }
}

export { maskKey };

function toPublic(
  row: ProviderRow,
  summary?: CredentialSummary,
  hint?: string,
  pool?: PoolHealth,
): ProviderPublic {
  return {
    id: row.id,
    name: row.name,
    protocol: row.protocol,
    baseUrl: row.base_url,
    enabled: Number(row.enabled) === 1,
    maskedKey: hint ?? '',
    createdAt: new Date(Number(row.created_at)).toISOString(),
    keyStrategy: row.key_strategy,
    keyMaxAttempts: Number(row.key_max_attempts),
    credentials: summary ?? emptySummary(),
    pool: pool ?? readPoolHealth(row.id),
    patrol: toPatrolSettings(row),
  };
}

function normalizeName(value: unknown): string {
  if (typeof value !== 'string') {
    throw new ProviderValidationError('name is required and must be a string');
  }
  const name = value.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (name.length === 0) throw new ProviderValidationError('name must not be empty');
  if (name.length > NAME_MAX_LENGTH) {
    throw new ProviderValidationError(`name must be at most ${NAME_MAX_LENGTH} characters`);
  }
  return name;
}

export function normalizeProtocol(value: unknown): Protocol {
  if (!isProtocol(value)) {
    throw new ProviderValidationError("protocol must be 'anthropic' or 'openai'");
  }
  return value;
}

/** Validate and canonicalize an upstream base URL (http/https only). */
export function normalizeBaseUrl(value: unknown): string {
  if (typeof value !== 'string') {
    throw new ProviderValidationError('baseUrl is required and must be a string');
  }
  const raw = value.trim().replace(/\/+$/, '');
  if (raw.length === 0) throw new ProviderValidationError('baseUrl must not be empty');
  if (raw.length > BASE_URL_MAX_LENGTH) {
    throw new ProviderValidationError(`baseUrl must be at most ${BASE_URL_MAX_LENGTH} characters`);
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new ProviderValidationError('baseUrl must be an absolute http(s) URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ProviderValidationError('baseUrl must use the http or https scheme');
  }
  if (parsed.username || parsed.password) {
    throw new ProviderValidationError('baseUrl must not contain credentials');
  }
  return raw;
}

/**
 * Validate an upstream credential. Control characters are rejected outright:
 * the value is written into an HTTP header and must never be able to inject one.
 */
export function normalizeApiKey(value: unknown, { required = true }: { required?: boolean } = {}): string | undefined {
  if (value === undefined || value === null) {
    if (required) throw new ProviderValidationError('apiKey is required');
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new ProviderValidationError('apiKey must be a string');
  }
  const key = value.trim();
  if (key.length === 0) {
    if (required) throw new ProviderValidationError('apiKey must not be empty');
    return undefined;
  }
  if (key.length > API_KEY_MAX_LENGTH) {
    throw new ProviderValidationError(`apiKey must be at most ${API_KEY_MAX_LENGTH} characters`);
  }
  if (/[\u0000-\u001f\u007f]/.test(key)) {
    throw new ProviderValidationError('apiKey must not contain control characters');
  }
  return key;
}

function parseEnabled(value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'boolean') return value;
  if (value === 1 || value === '1' || value === 'true') return true;
  if (value === 0 || value === '0' || value === 'false') return false;
  throw new ProviderValidationError('enabled must be a boolean');
}

export function listProviders(): ProviderPublic[] {
  const rows = queryAll<ProviderRow>(
    'SELECT * FROM providers ORDER BY created_at DESC, id DESC',
  );
  const summaries = summarizeAllCredentials();
  const hints = primaryHints();
  const pools = readAllPoolHealth();
  return rows.map((row) =>
    toPublic(row, summaries.get(row.id), hints.get(row.id), pools.get(row.id) ?? emptyPoolHealth()),
  );
}

export function getProvider(id: string): ProviderPublic | null {
  const row = queryOne<ProviderRow>('SELECT * FROM providers WHERE id = ?', [id]);
  if (!row) return null;
  return toPublic(row, summarizeAllCredentials().get(id), primaryHints().get(id));
}

function parseKeyStrategy(value: unknown): KeyStrategy {
  if (!isKeyStrategy(value)) {
    throw new ProviderValidationError("keyStrategy must be 'failover', 'round-robin' or 'random'");
  }
  return value;
}

function parseBoundedInt(value: unknown, field: string, min: number, max: number): number {
  const valid = typeof value === 'number' && Number.isInteger(value);
  if (!valid || (value as number) < min || (value as number) > max) {
    throw new ProviderValidationError(`${field} must be an integer between ${min} and ${max}`);
  }
  return value as number;
}

function parseKeyMaxAttempts(value: unknown): number {
  const valid =
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= KEY_MAX_ATTEMPTS_MIN &&
    value <= KEY_MAX_ATTEMPTS_MAX;
  if (!valid) {
    throw new ProviderValidationError(
      `keyMaxAttempts must be an integer between ${KEY_MAX_ATTEMPTS_MIN} and ${KEY_MAX_ATTEMPTS_MAX}`,
    );
  }
  return value as number;
}

export interface CreateProviderInput {
  name: unknown;
  protocol: unknown;
  baseUrl: unknown;
  /** Optional: the first credential of the pool. More can be added later. */
  apiKey?: unknown;
  /** Optional: further credentials, one key per entry. */
  apiKeys?: unknown;
  keyStrategy?: unknown;
  keyMaxAttempts?: unknown;
  enabled?: unknown;
}

/** Legacy single-key input stays valid for any non-empty key (local gateways use `x`). */
const LEGACY_KEY_OPTIONS = { minKeyLength: 1 } as const;
const PRIMARY_KEY_LABEL = 'Primary key';

function seedPool(providerId: string, input: CreateProviderInput, now: number): void {
  const apiKey = normalizeApiKey(input.apiKey, { required: false });
  if (apiKey !== undefined) {
    createCredential(providerId, { apiKey, label: PRIMARY_KEY_LABEL }, now, LEGACY_KEY_OPTIONS);
  }
  if (input.apiKeys === undefined || input.apiKeys === null) return;
  if (!Array.isArray(input.apiKeys)) {
    throw new ProviderValidationError('apiKeys must be an array of strings');
  }
  if (input.apiKeys.length > 0) importCredentials(providerId, { keys: input.apiKeys }, now);
}

export function createProvider(
  input: CreateProviderInput,
  id: string = newId(),
  now: number = Date.now(),
): ProviderPublic {
  const name = normalizeName(input.name);
  const protocol = normalizeProtocol(input.protocol);
  const baseUrl = normalizeBaseUrl(input.baseUrl);
  const enabled = parseEnabled(input.enabled, true);
  const strategy =
    input.keyStrategy === undefined ? 'round-robin' : parseKeyStrategy(input.keyStrategy);
  const maxAttempts =
    input.keyMaxAttempts === undefined ? 3 : parseKeyMaxAttempts(input.keyMaxAttempts);
  if (input.apiKey !== undefined && input.apiKey !== null) normalizeApiKey(input.apiKey);
  withTransaction(() => {
    execute(
      `INSERT INTO providers
         (id, name, protocol, base_url, api_key_enc, enabled, created_at,
          key_strategy, key_max_attempts)
       VALUES (?, ?, ?, ?, '', ?, ?, ?, ?)`,
      [id, name, protocol, baseUrl, enabled ? 1 : 0, now, strategy, maxAttempts],
    );
    seedPool(id, input, now);
  });
  const created = getProvider(id);
  if (!created) throw new Error('failed to persist the provider');
  return created;
}

export interface UpdateProviderInput {
  name?: unknown;
  protocol?: unknown;
  baseUrl?: unknown;
  /** Replaces the only key; adds the first one to an empty pool; rejected for 2+ keys. */
  apiKey?: unknown;
  keyStrategy?: unknown;
  keyMaxAttempts?: unknown;
  enabled?: unknown;
  /** Background key check: opt-in, off by default. */
  patrolEnabled?: unknown;
  patrolIntervalMin?: unknown;
  autoDisableAfter?: unknown;
}

/** Apply the legacy `apiKey` field to the provider's pool. */
function applyLegacyApiKey(id: string, rawKey: unknown): void {
  const apiKey = normalizeApiKey(rawKey, { required: false });
  if (apiKey === undefined) return;
  const size = countCredentials(id);
  if (size === 0) {
    const input = { apiKey, label: PRIMARY_KEY_LABEL };
    createCredential(id, input, Date.now(), LEGACY_KEY_OPTIONS);
    return;
  }
  if (size > 1) {
    throw new ProviderValidationError(
      'this provider has several keys; add, replace or remove them on its Keys page',
    );
  }
  const only = queryOne<{ id: string }>(
    'SELECT id FROM provider_credentials WHERE provider_id = ?',
    [id],
  );
  if (only) updateCredential(id, only.id, { apiKey }, Date.now(), LEGACY_KEY_OPTIONS);
}

/** Validate the patrol fields of a patch and hand each column to `assign`. */
function assignPatrolSettings(
  patch: UpdateProviderInput,
  assign: (column: string, value: string | number) => void,
): void {
  if (patch.patrolEnabled !== undefined) {
    if (typeof patch.patrolEnabled !== 'boolean') {
      throw new ProviderValidationError('patrolEnabled must be a boolean');
    }
    assign('patrol_enabled', patch.patrolEnabled ? 1 : 0);
  }
  if (patch.patrolIntervalMin !== undefined) {
    const interval = parseBoundedInt(
      patch.patrolIntervalMin,
      'patrolIntervalMin',
      PATROL_INTERVAL_MIN,
      PATROL_INTERVAL_MAX,
    );
    assign('patrol_interval_min', interval);
  }
  if (patch.autoDisableAfter !== undefined) {
    assign(
      'auto_disable_after',
      parseBoundedInt(patch.autoDisableAfter, 'autoDisableAfter', 0, AUTO_DISABLE_MAX),
    );
  }
}

/**
 * Patch a provider. `apiKey` is optional and only kept for single-key callers: with one
 * key in the pool it is replaced in place, with none it becomes the first key.
 */
export function updateProvider(id: string, patch: UpdateProviderInput): ProviderPublic | null {
  const row = queryOne<ProviderRow>('SELECT * FROM providers WHERE id = ?', [id]);
  if (!row) return null;

  const assignments: string[] = [];
  const params: (string | number | null)[] = [];
  const assign = (column: string, value: string | number): void => {
    assignments.push(`${column} = ?`);
    params.push(value);
  };

  if (patch.name !== undefined) assign('name', normalizeName(patch.name));
  if (patch.protocol !== undefined) assign('protocol', normalizeProtocol(patch.protocol));
  if (patch.baseUrl !== undefined) assign('base_url', normalizeBaseUrl(patch.baseUrl));
  if (patch.enabled !== undefined) assign('enabled', parseEnabled(patch.enabled, true) ? 1 : 0);
  if (patch.keyStrategy !== undefined) assign('key_strategy', parseKeyStrategy(patch.keyStrategy));
  if (patch.keyMaxAttempts !== undefined) {
    assign('key_max_attempts', parseKeyMaxAttempts(patch.keyMaxAttempts));
  }
  assignPatrolSettings(patch, assign);
  // A new address or protocol may support what the old one did not: check again.
  const moved =
    (patch.baseUrl !== undefined && normalizeBaseUrl(patch.baseUrl) !== row.base_url) ||
    (patch.protocol !== undefined && normalizeProtocol(patch.protocol) !== row.protocol);

  withTransaction(() => {
    if (patch.apiKey !== undefined) applyLegacyApiKey(id, patch.apiKey);
    if (assignments.length > 0) {
      execute(`UPDATE providers SET ${assignments.join(', ')} WHERE id = ?`, [...params, id]);
    }
    if (moved) clearPatrolUnsupported(id);
  });
  return getProvider(id);
}

export function deleteProvider(id: string): boolean {
  const result = execute('DELETE FROM providers WHERE id = ?', [id]);
  return result.changes > 0;
}

function toPoolProvider(row: ProviderRow): PoolProvider {
  return { id: row.id, name: row.name, protocol: row.protocol, baseUrl: row.base_url };
}

const HAS_USABLE_KEY =
  'EXISTS (SELECT 1 FROM provider_credentials c WHERE c.provider_id = providers.id AND c.enabled = 1)';

/**
 * Every enabled provider that has at least one enabled credential (model discovery).
 * A provider with an empty pool cannot be called, so it is simply not listed.
 */
export function listEnabledProviders(): RelayProvider[] {
  const rows = queryAll<ProviderRow>(
    `SELECT * FROM providers WHERE enabled = 1 AND ${HAS_USABLE_KEY}
      ORDER BY created_at ASC, id ASC`,
  );
  return rows.map(toPoolProvider);
}

/**
 * Pick the oldest enabled provider for a protocol that has an enabled credential.
 * Credentials are chosen later, per attempt, by the rotation engine.
 */
export function pickPoolProvider(protocol: Protocol): RelayProvider | null {
  const row = queryOne<ProviderRow>(
    `SELECT * FROM providers WHERE protocol = ? AND enabled = 1 AND ${HAS_USABLE_KEY}
      ORDER BY created_at ASC, id ASC LIMIT 1`,
    [protocol],
  );
  return row ? toPoolProvider(row) : null;
}

/** Alias kept for older imports; new code calls {@link pickPoolProvider}. */
export const pickProvider = pickPoolProvider;

/** The provider addressing data for a relay or a test; no secret, no decryption. */
export function getRelayProvider(id: string): RelayProvider | null {
  const row = queryOne<ProviderRow>('SELECT * FROM providers WHERE id = ?', [id]);
  return row ? toPoolProvider(row) : null;
}

/** Extra identity fields are tolerated so callers can pass a provider plus its key. */
export interface LegacyProbeTarget extends ProbeTarget {
  id?: string;
  name?: string;
}

export interface ProviderTestResult {
  ok: boolean;
  message: string;
}

/**
 * Probe `{baseUrl}/v1/models` with one explicit key and a 5 second budget.
 * Never throws and never echoes the credential.
 */
export async function testProviderConnection(
  target: LegacyProbeTarget,
  fetchImpl: typeof fetch = fetch,
): Promise<ProviderTestResult> {
  const probe = await probeUpstream(target, fetchImpl);
  return { ok: probe.ok, message: probe.message };
}

export interface ProviderPoolTestResult extends ProviderTestResult {
  credentialId?: string;
  attempts: number;
}

const POOL_TEST_BUDGET = 10;
const POOL_TEST_TIMEOUT_MS = 5_000;
const MODEL_DISCOVERY_BUDGET = 3;

/** Send `GET /v1/models` through a provider's pool; the engine picks and rotates keys. */
function sendModelsRequest(
  provider: RelayProvider,
  budget: number,
  fetchImpl: typeof fetch,
  egress: EgressAttempt = DIRECT_ATTEMPT,
): Promise<PoolOutcome> {
  const url = joinUpstreamUrl(provider.baseUrl, MODELS_PATH);
  const plan =
    egress.kind === 'node' ? null : resolveEgressPlan(provider.id);
  return sendWithCredentialPool({
    provider,
    budget: { remaining: budget, calls: 0 },
    send: (apiKey, ctx) => {
      const signal = mergeSignals(AbortSignal.timeout(POOL_TEST_TIMEOUT_MS), ctx.extraSignal);
      const init = {
        method: 'GET',
        headers: { accept: 'application/json', ...upstreamAuthHeaders(provider.protocol, apiKey) },
        signal,
        cache: 'no-store' as const,
      };
      if (!plan) return upstreamFetch(url, init, { fetchImpl, egress, signal });
      // Model discovery walks the provider's egress plan like live traffic does, so a
      // provider bound to an airport is probed from that airport, never from the server IP.
      return sendThroughPlan({
        plan,
        callIndex: ctx.callIndex,
        sendOnce: (attempt) => upstreamFetch(url, init, { fetchImpl, egress: attempt, signal }),
      }).then((sent) => sent.response);
    },
  });
}

/**
 * Model discovery: the successful `/v1/models` answer of a provider, or `null`.
 * A failed first key falls through to the next one, so a single dead key in the pool
 * no longer hides the provider's models.
 */
export async function fetchModelsViaPool(
  provider: RelayProvider,
  fetchImpl: typeof fetch = fetch,
  egress: EgressAttempt = DIRECT_ATTEMPT,
): Promise<Response | null> {
  const outcome = await sendModelsRequest(provider, MODEL_DISCOVERY_BUDGET, fetchImpl, egress);
  if (outcome.served && outcome.response) return outcome.response;
  await outcome.response?.body?.cancel().catch(() => undefined);
  return null;
}

/**
 * "Can the gateway reach this provider with its pool right now?" - one
 * `GET /v1/models` sent through the rotation engine, so it walks the pool exactly as
 * live traffic would.
 */
export async function testProviderPool(
  provider: RelayProvider,
  fetchImpl: typeof fetch = fetch,
  egress: EgressAttempt = DIRECT_ATTEMPT,
): Promise<ProviderPoolTestResult> {
  const enabled = queryOne<{ total: number }>(
    'SELECT COUNT(*) AS total FROM provider_credentials WHERE provider_id = ? AND enabled = 1',
    [provider.id],
  );
  if (!enabled || Number(enabled.total) === 0) {
    return {
      ok: false,
      message: 'this provider has no enabled key; add one on its Keys page',
      attempts: 0,
    };
  }
  const outcome = await sendModelsRequest(provider, POOL_TEST_BUDGET, fetchImpl, egress);
  const credentialId = outcome.credential?.id;
  const attempts = outcome.upstreamCalls;
  const answered = outcome.response?.status;
  await outcome.response?.body?.cancel().catch(() => undefined);
  if (outcome.served) {
    const message = `upstream reachable: GET /v1/models returned ${answered}`;
    return { ok: true, message, credentialId, attempts };
  }
  return { ok: false, message: describePoolTestFailure(outcome), credentialId, attempts };
}

/** Operator-facing wording for a failed pool test (same phrases as a single-key probe). */
function describePoolTestFailure(outcome: PoolOutcome): string {
  const failure = outcome.failure;
  const status = failure?.status;
  if (status === 404 || status === 405 || status === 501) {
    return 'provider does not offer /v1/models; keys could not be verified';
  }
  if (failure?.type === 'timeout_error') {
    return `upstream did not answer within ${POOL_TEST_TIMEOUT_MS} ms`;
  }
  const message = failure?.message ?? 'upstream relay failed';
  return message.replace(/^upstream request failed: /, 'upstream unreachable: ');
}
