import { execute, queryAll, queryOne } from '@/lib/db';
import type { SqliteValue } from '@/lib/db';
import { ensureCapabilityCatalog } from '@/lib/media/catalog';
import {
  createCapabilityCredential,
  createCapabilityCredentials,
} from '@/lib/media/credentials/crud';
import type { CapabilityCredentialListRow } from '@/lib/media/credentials/repository';
import { getCredential } from '@/lib/media/credentials/repository';
import { createProvider } from '@/lib/media/providers/crud';
import type { NewProviderInput } from '@/lib/media/providers/crud';
import type { CapabilityProviderRow } from '@/lib/media/types';
import { clearRateWindow } from '@/lib/provider-credentials/rate-window';
import { prepareTestEnv, useDefaultMediaQuota } from '../test-helpers';

/** The fixed clock of the pool tests; every function under test takes it as `now`. */
export const NOW = 1_700_000_000_000;
export const ADMIN_CONTEXT = { actor: 'user:admin-1', now: NOW };

/** A fresh in-memory database with the six capability rows and no media-related env. */
export function resetMediaPool(): void {
  prepareTestEnv();
  delete process.env.MEDIA_ALLOW_PRIVATE_UPSTREAM;
  delete process.env.MEDIA_PROBE_THROTTLE_MS;
  clearRateWindow();
  ensureCapabilityCatalog();
  // A member is on the free plan (media multiplier 50): these suites test the capability default.
  useDefaultMediaQuota();
}

/** An `ai_image` upstream on the Seedream preset (a header-only probe recipe). */
export function createImageProvider(overrides: NewProviderInput = {}): CapabilityProviderRow {
  return createProvider(
    { capabilityId: 'ai_image', preset: 'ark-seedream', name: 'Primary', ...overrides },
    ADMIN_CONTEXT,
  );
}

/** A `video_search` upstream (Pexels): a plain GET probe with a bare Authorization header. */
export function createSearchProvider(overrides: NewProviderInput = {}): CapabilityProviderRow {
  return createProvider(
    { capabilityId: 'video_search', preset: 'pexels', name: 'Pexels', ...overrides },
    ADMIN_CONTEXT,
  );
}

/** A TTS upstream: its probe really synthesises one character. */
export function createSpeechProvider(overrides: NewProviderInput = {}): CapabilityProviderRow {
  return createProvider(
    { capabilityId: 'tts', preset: 'volcano-tts', name: 'Voice', ...overrides },
    ADMIN_CONTEXT,
  );
}

/** A key long enough for the pool's rules and unique per `tag`. */
export function keyFor(tag: string | number): string {
  return `sk-test-${tag}-0123456789abcdef`;
}

/** Add one credential and return its row; the key is derived from `tag`. */
export function addCredential(
  providerId: string,
  tag: string | number,
  extra: { label?: string; enabled?: boolean } = {},
): CapabilityCredentialListRow {
  const report = createCapabilityCredential(
    providerId,
    { key: keyFor(tag), ...extra },
    ADMIN_CONTEXT,
  );
  const id = report.credentialIds[0];
  const row = id === undefined ? undefined : getCredential(id);
  if (!row) throw new Error(`fixture: the credential ${String(tag)} was not added`);
  return row;
}

/** Add `count` credentials in one batch; the ids come back in position order. */
export function addCredentials(providerId: string, count: number): string[] {
  const keys = Array.from({ length: count }, (_, index) => keyFor(`bulk-${index}`));
  return createCapabilityCredentials(providerId, { keys }, ADMIN_CONTEXT).credentialIds;
}

const SETTABLE_COLUMNS = [
  'health',
  'cooldown_until',
  'consecutive_failures',
  'enabled',
  'expires_at',
  'position',
  'last_checked_at',
  'last_failure_at',
  'last_error',
  'last_status',
  'rpm_limit',
] as const;

type SettableColumn = (typeof SETTABLE_COLUMNS)[number];

/** Force stored credential columns (test setup only; the column list is a closed set). */
export function patchCredential(
  id: string,
  columns: Partial<Record<SettableColumn, SqliteValue>>,
): void {
  for (const [column, value] of Object.entries(columns)) {
    if (!(SETTABLE_COLUMNS as readonly string[]).includes(column)) {
      throw new Error(`fixture: ${column} is not a settable column`);
    }
    execute(`UPDATE capability_credentials SET ${column} = ? WHERE id = ?`, [value ?? null, id]);
  }
}

/** The stored credential row, ciphertext included, for leak assertions. */
export function readRawCredential(id: string): Record<string, SqliteValue> {
  const row = queryOne<Record<string, SqliteValue>>(
    'SELECT * FROM capability_credentials WHERE id = ?',
    [id],
  );
  if (!row) throw new Error(`fixture: credential ${id} does not exist`);
  return row;
}

/** Every event row of an upstream, oldest first. */
export function readEvents(providerId: string): Array<Record<string, SqliteValue>> {
  return queryAll<Record<string, SqliteValue>>(
    'SELECT * FROM capability_events WHERE provider_id = ? ORDER BY created_at, id',
    [providerId],
  );
}
