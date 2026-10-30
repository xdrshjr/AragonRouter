import { beforeEach, describe, expect, it, vi } from 'vitest';
import { execute } from '@/lib/db';
import {
  CredentialValidationError,
  EXPIRY_SOON_DAYS,
  createCredential,
  deriveAvailability,
  deriveExpiry,
  getCredential,
  listCredentials,
  normalizeExpiresAt,
  selectCredentialOrder,
  sendWithCredentialPool,
  updateCredential,
} from '@/lib/provider-credentials';
import { prepareTestEnv } from '../test-helpers';
import { makePool } from './fixtures';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 9, 29, 12, 0, 0);

beforeEach(() => {
  prepareTestEnv();
});

describe('normalizeExpiresAt', () => {
  it('reads a bare date as the end of that UTC day and an ISO stamp as itself', () => {
    expect(normalizeExpiresAt('2026-11-01', NOW)).toBe(Date.UTC(2026, 10, 1, 23, 59, 59, 999));
    expect(normalizeExpiresAt('2026-11-01T08:30:00Z', NOW)).toBe(Date.UTC(2026, 10, 1, 8, 30));
    expect(normalizeExpiresAt('2026-11-01T10:30:00+02:00', NOW)).toBe(Date.UTC(2026, 10, 1, 8, 30));
    expect(normalizeExpiresAt(null, NOW)).toBeNull();
    expect(normalizeExpiresAt('', NOW)).toBeNull();
    expect(normalizeExpiresAt(undefined, NOW)).toBeUndefined();
  });

  it('refuses a moment in the past and anything that is not a date, without echoing it', () => {
    expect(() => normalizeExpiresAt('2026-10-28', NOW)).toThrow(/in the future/);
    expect(() => normalizeExpiresAt('sk-secret-value-123456', NOW)).toThrow(
      /ISO 8601 date string or null/,
    );
    try {
      normalizeExpiresAt('sk-secret-value-123456', NOW);
    } catch (error) {
      expect((error as Error).message).not.toContain('sk-secret');
    }
    expect(() => normalizeExpiresAt(12345, NOW)).toThrow(CredentialValidationError);
    expect(() => normalizeExpiresAt('2026-13-45', NOW)).toThrow(CredentialValidationError);
  });
});

describe('expiry state', () => {
  it('puts the soon boundary at exactly seven days', () => {
    expect(deriveExpiry(null, NOW)).toBe('none');
    expect(deriveExpiry(NOW - 1, NOW)).toBe('expired');
    expect(deriveExpiry(NOW + EXPIRY_SOON_DAYS * DAY, NOW)).toBe('soon');
    expect(deriveExpiry(NOW + EXPIRY_SOON_DAYS * DAY + 1, NOW)).toBe('ok');
  });

  it('ranks disabled above expired above cooling', () => {
    expect(deriveAvailability(false, null, NOW, NOW - 1)).toBe('disabled');
    expect(deriveAvailability(true, NOW + 1000, NOW, NOW - 1)).toBe('expired');
    expect(deriveAvailability(true, NOW + 1000, NOW, null)).toBe('cooling');
    expect(deriveAvailability(true, null, NOW, NOW + 1)).toBe('available');
  });

  it('stores note, expiry and rpm limit, lists them and lets them be cleared', () => {
    const { provider, ids } = makePool({ keyCount: 1 });
    const id = ids[0] as string;
    const patched = updateCredential(
      provider.id,
      id,
      { note: ' prod key ', expiresAt: '2099-01-01', rpmLimit: 60 },
      NOW,
    );
    expect(patched).toMatchObject({ note: 'prod key', rpmLimit: 60, expiry: 'ok' });
    expect(patched.expiresAt).toBe('2099-01-01T23:59:59.999Z');
    const cleared = updateCredential(provider.id, id, { note: '', expiresAt: null, rpmLimit: null });
    expect(cleared).toMatchObject({ note: null, expiresAt: null, expiry: 'none', rpmLimit: null });
    expect(() => updateCredential(provider.id, id, { rpmLimit: 0 })).toThrow(/rpmLimit/);
    expect(() => updateCredential(provider.id, id, { note: 'x'.repeat(201) })).toThrow(/note/);
  });

  it('accepts the metadata when a key is created', () => {
    const { provider } = makePool({ keyCount: 0, keys: [] });
    const created = createCredential(
      provider.id,
      { apiKey: 'sk-meta-secret-0001-abcdefghij', note: 'n', expiresAt: '2099-01-01', rpmLimit: 5 },
      NOW,
    );
    expect(created).toMatchObject({ note: 'n', rpmLimit: 5, expiry: 'ok' });
  });
});

describe('selection and rotation', () => {
  it('never offers an expired key, and brings it back when the date moves out', () => {
    const { provider, ids } = makePool({ keyCount: 3 });
    // Set directly: the API refuses a past date, but a date can lapse after being set.
    execute('UPDATE provider_credentials SET expires_at = ? WHERE id = ?', [Date.now() - 1000, ids[0] as string]);
    const picked = selectCredentialOrder(provider.id, Date.now()).map((stub) => stub.id);
    expect(picked).toEqual([ids[1], ids[2]]);
    expect(listCredentials(provider.id, { status: 'expired' }).data.map((c) => c.id)).toEqual([ids[0]]);
    expect(getCredential(provider.id, ids[0] as string)?.availability).toBe('expired');
    updateCredential(provider.id, ids[0] as string, { expiresAt: '2099-01-01' });
    expect(selectCredentialOrder(provider.id, Date.now())).toHaveLength(3);
  });

  it('answers 503 and says "expired" when every key has lapsed', async () => {
    const { provider, ids } = makePool({ keyCount: 2 });
    ids.forEach((id) => execute('UPDATE provider_credentials SET expires_at = ? WHERE id = ?', [Date.now() - 5, id]));
    const send = vi.fn();
    const outcome = await sendWithCredentialPool({
      provider: { id: provider.id, name: 'p', protocol: 'anthropic', baseUrl: 'https://p.test' },
      budget: { remaining: 5 },
      send,
    });
    expect(send).not.toHaveBeenCalled();
    expect(outcome.failure).toMatchObject({ kind: 'no_credential', status: 503 });
    expect(outcome.failure?.message).toContain('all credentials expired');
  });

  it('keeps the plain wording for an empty or disabled pool', async () => {
    const { provider } = makePool({ keyCount: 0, keys: [] });
    const outcome = await sendWithCredentialPool({
      provider: { id: provider.id, name: 'p', protocol: 'anthropic', baseUrl: 'https://p.test' },
      budget: { remaining: 5 },
      send: vi.fn(),
    });
    expect(outcome.failure?.message).toBe('provider "p" has no usable credential');
  });
});
