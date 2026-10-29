/**
 * Shared public types (C4-C8). These describe the JSON shapes returned by the API
 * and are imported by both the gateway and the console UI.
 */

export type Protocol = 'anthropic' | 'openai';

/**
 * C5: never contains the plaintext key or its hash.
 *
 * C-OWNERSHIP added the two owner fields. They are additive on purpose: an owner of
 * `null` is a *system level* key, which is exactly what every key created before the
 * ownership migration means, so old consoles keep working unchanged.
 */
export interface ApiKeyPublic {
  id: string;
  name: string;
  keyPrefix: string;
  /** C-OWNERSHIP: owning account, `null` for a system-level key. */
  ownerUserId: string | null;
  /** C-OWNERSHIP: username of the owner; `null` for system keys and deleted owners. */
  ownerUsername: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

/** C5 response for `POST /api/admin/keys`: plaintext key is returned exactly once. */
export interface ApiKeyCreated extends ApiKeyPublic {
  key: string;
}

/** C6: `maskedKey` is always a redacted rendering, never the upstream secret. */
export interface ProviderPublic {
  id: string;
  name: string;
  protocol: Protocol;
  baseUrl: string;
  enabled: boolean;
  maskedKey: string;
  createdAt: string;
}

/** C8: one proxied request. */
export interface RequestLogPublic {
  id: string;
  createdAt: string;
  protocol: Protocol;
  path: string;
  model: string | null;
  upstream: string | null;
  status: number;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  apiKeyId: string | null;
  error: string | null;
  stream: boolean;
}

/** C7 */
export type StatsRange = '24h' | '7d' | '30d';

export interface StatsTotals {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  errorRate: number;
  avgLatencyMs: number;
}

export interface StatsSeriesPoint {
  t: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  errors: number;
}

export interface StatsByModel {
  model: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
}

export interface StatsByKey {
  apiKeyId: string | null;
  name: string;
  requests: number;
}

export interface StatsPayload {
  range: StatsRange;
  totals: StatsTotals;
  series: StatsSeriesPoint[];
  byModel: StatsByModel[];
  byKey: StatsByKey[];
}

/** C4: success envelope. */
export interface DataEnvelope<T> {
  data: T;
}

/** C-DTO: role of a database-backed account. */
export type UserRole = 'admin' | 'member';

/** C-DTO: only `active` accounts may authenticate. */
export type UserStatus = 'active' | 'disabled';

export const USER_ROLES: readonly UserRole[] = ['admin', 'member'] as const;
export const USER_STATUSES: readonly UserStatus[] = ['active', 'disabled'] as const;

/**
 * C-TIER: how much of the model catalog an account may use.
 *
 * Declared low to high so that consumers can compare plan levels by index instead
 * of hard-coding another ladder. `USER_TIERS` is the single source of truth: it backs
 * the runtime validator, the DDL CHECK constraint and the console matrix columns.
 */
export type UserTier = 'basic' | 'standard' | 'premium';

/** C-TIER: ordered low -> high. */
export const USER_TIERS: readonly UserTier[] = ['basic', 'standard', 'premium'] as const;

/** C-TIER: the tier every account starts with (registration always writes this). */
export const DEFAULT_USER_TIER: UserTier = 'basic';

/** C-TIER: runtime guard; also rejects non-strings and unknown plan names. */
export function isUserTier(value: unknown): value is UserTier {
  return typeof value === 'string' && (USER_TIERS as readonly string[]).includes(value);
}

/**
 * C-CATALOG: one catalog entry plus its per-tier switch matrix.
 *
 * Declared next to the other wire DTOs because it crosses the server/console
 * boundary; `src/lib/model-catalog.ts` re-exports it, so both documented import
 * paths (`@/lib/types` and `@/lib/model-catalog`) resolve to this one shape.
 */
export interface ModelPublic {
  id: string;
  modelId: string;
  provider: string | null;
  note: string | null;
  enabled: boolean;
  createdAt: string;
  /** Always has all three keys; a tier without a row is `true` (default open). */
  grants: Record<UserTier, boolean>;
}

/** C-SCHEMA: `settings.registration_enabled`, a missing row means "open". */
export const REGISTRATION_ENABLED_KEY = 'registration_enabled';

/** C-DTO: every user field the API may expose. Never the password hash. */
export interface UserPublic {
  id: string;
  username: string;
  displayName: string | null;
  role: UserRole;
  status: UserStatus;
  /** C-TIER: plan of the account; admins are unrestricted regardless of this value. */
  tier: UserTier;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
}

/** C-DTO: one device/session as shown in the console. */
export interface UserSessionPublic {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  userAgent: string | null;
  ip: string | null;
  current: boolean;
}

/** C-DTO: user plus the sessions the console lists on the detail page. */
export interface UserDetailPublic extends UserPublic {
  sessions: UserSessionPublic[];
}

/** C-GUARD: the authenticated actor a route handler receives. */
export interface AuthContext {
  session: {
    id: string;
    userId: string;
    createdAt: string;
    lastSeenAt: string;
    expiresAt: string;
    userAgent: string | null;
    ip: string | null;
  };
  user: {
    id: string;
    username: string;
    role: UserRole;
    status: UserStatus;
  };
}

/** C-CAPTCHA: what `GET /api/auth/captcha` returns. */
export interface CaptchaChallengePublic {
  challengeId: string;
  imageDataUrl: string;
  expiresAt: string;
}

/** C-DTO: `registration_enabled` as the UI consumes it. */
export interface RegistrationSetting {
  enabled: boolean;
}

/** C4: failure envelope. */
export interface ErrorEnvelope {
  error: { message: string };
}

/** C4: list envelope. */
export interface ListEnvelope<T> {
  data: T[];
  nextCursor?: string | null;
}

/** C2: client-facing error body (Anthropic-compatible). */
export interface ClientErrorBody {
  type: 'error';
  error: { type: string; message: string };
}

/** Upstream protocols the relay understands. */
export const PROTOCOLS: readonly Protocol[] = ['anthropic', 'openai'] as const;

export function isProtocol(value: unknown): value is Protocol {
  return value === 'anthropic' || value === 'openai';
}
