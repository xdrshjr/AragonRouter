import { execute } from '@/lib/db';
import { ensureCapabilityCatalog } from '@/lib/media/catalog';
import type { CapabilityCredentialHealth, CapabilityId, MediaCaller } from '@/lib/media/types';

/** Fixed clock of the policy tests: 2023-11-14 22:13:20 UTC, far from a day boundary. */
export const NOW = 1_700_000_000_000;

/** A signed-in member on a tier, calling from the console. */
export function memberCaller(overrides: Partial<MediaCaller> = {}): MediaCaller {
  return {
    via: 'session',
    userId: 'user-1',
    apiKeyId: null,
    tier: 'standard',
    isAdmin: false,
    isUnscoped: false,
    key: 'user:user-1',
    ...overrides,
  };
}

/** A key owned by a member: charged to the account, limited by its tier. */
export function memberKeyCaller(overrides: Partial<MediaCaller> = {}): MediaCaller {
  return memberCaller({ via: 'key', apiKeyId: 'key-member-1', ...overrides });
}

/** A system-level key: no account, not tier limited, and NOT an administrator (L-1). */
export function systemKeyCaller(apiKeyId = 'key-system-1'): MediaCaller {
  return {
    via: 'key',
    userId: null,
    apiKeyId,
    tier: null,
    isAdmin: false,
    isUnscoped: true,
    key: `key:${apiKeyId}`,
  };
}

export function adminCaller(userId = 'admin-1'): MediaCaller {
  return {
    via: 'session',
    userId,
    apiKeyId: null,
    tier: null,
    isAdmin: true,
    isUnscoped: true,
    key: `user:${userId}`,
  };
}

let sequence = 0;

function nextId(prefix: string): string {
  sequence += 1;
  return `${prefix}-${sequence}`;
}

export interface SeedProviderOptions {
  enabled?: boolean;
  lastTestOutcome?: string | null;
  preset?: string;
}

/** Insert an upstream row directly; the policy tests do not depend on the provider CRUD. */
export function seedProvider(
  capabilityId: CapabilityId,
  options: SeedProviderOptions = {},
): string {
  ensureCapabilityCatalog();
  const id = nextId('provider');
  execute(
    `INSERT INTO capability_providers
       (id, capability_id, preset, name, base_url, enabled, last_test_outcome,
        created_at, updated_at)
     VALUES (?, ?, ?, ?, 'https://upstream.invalid', ?, ?, ?, ?)`,
    [
      id,
      capabilityId,
      options.preset ?? 'unsplash',
      `upstream ${id}`,
      options.enabled === false ? 0 : 1,
      options.lastTestOutcome ?? null,
      NOW,
      NOW,
    ],
  );
  return id;
}

export interface SeedCredentialOptions {
  enabled?: boolean;
  health?: CapabilityCredentialHealth;
  cooldownUntil?: number | null;
  expiresAt?: number | null;
}

/** Insert a credential row directly. The sealed key is a placeholder: nothing decrypts it. */
export function seedCredential(providerId: string, options: SeedCredentialOptions = {}): string {
  const id = nextId('credential');
  execute(
    `INSERT INTO capability_credentials
       (id, provider_id, label, key_enc, key_hint, key_fingerprint, enabled, health,
        cooldown_until, expires_at, created_at, updated_at)
     VALUES (?, ?, ?, 'sealed', '****', ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      providerId,
      id,
      `fingerprint-${id}`,
      options.enabled === false ? 0 : 1,
      options.health ?? 'ok',
      options.cooldownUntil ?? null,
      options.expiresAt ?? null,
      NOW,
      NOW,
    ],
  );
  return id;
}

/** One enabled upstream with one healthy credential: the capability reads as `ready`. */
export function makeCapabilityReady(capabilityId: CapabilityId): string {
  const providerId = seedProvider(capabilityId);
  seedCredential(providerId);
  return providerId;
}

export interface SeedJobOptions {
  userId?: string | null;
  apiKeyId?: string | null;
  status?: string;
}

/** Insert a `media_jobs` row in the given state. */
export function seedJob(providerId: string, options: SeedJobOptions = {}): string {
  const id = nextId('job');
  execute(
    `INSERT INTO media_jobs
       (id, capability_id, provider_id, user_id, api_key_id, status, deadline_at,
        created_at, updated_at)
     VALUES (?, 'ai_video', ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      providerId,
      options.userId ?? null,
      options.apiKeyId ?? null,
      options.status ?? 'running',
      NOW + 3_600_000,
      NOW,
      NOW,
    ],
  );
  return id;
}
