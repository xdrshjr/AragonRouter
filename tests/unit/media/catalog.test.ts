import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDb, execute, queryAll, resetDbForTests } from '@/lib/db';
import {
  MAX_DAILY_LIMIT,
  ensureCapabilityCatalog,
  getCapability,
  isCapabilityAllowedForTier,
  listCapabilities,
  listCapabilityGrants,
  setCapabilityDefaultLimit,
  setCapabilityEnabled,
  setCapabilityGrant,
} from '@/lib/media/catalog';
import { CapabilityNotFoundError, ProviderValidationError } from '@/lib/media/errors';
import { CAPABILITY_REGISTRY } from '@/lib/media/registry';
import { CAPABILITY_IDS, type CapabilityId } from '@/lib/media/types';
import { USER_TIERS } from '@/lib/types';
import { prepareTestEnv } from '../test-helpers';
import { NOW } from './caller-fixtures';

interface EventRow {
  capability_id: string;
  kind: string;
  detail: string | null;
  actor: string;
}

function event(capabilityId: string, kind: string, detail: string, actor: string): EventRow {
  return { capability_id: capabilityId, kind, detail, actor };
}

function readEvents(): EventRow[] {
  return queryAll<EventRow>(
    'SELECT capability_id, kind, detail, actor FROM capability_events ORDER BY created_at, id',
  );
}

beforeEach(() => {
  prepareTestEnv();
});

describe('ensureCapabilityCatalog', () => {
  it('seeds exactly the six capabilities with their registry defaults', () => {
    ensureCapabilityCatalog();
    const rows = listCapabilities();
    expect(rows.map((row) => row.id)).toEqual([...CAPABILITY_IDS]);
    for (const row of rows) {
      const definition = CAPABILITY_REGISTRY[row.id];
      expect(Number(row.enabled)).toBe(1);
      expect(Number(row.default_daily_limit)).toBe(definition.defaultDailyLimit);
      expect(Number(row.sort_order)).toBe(definition.sortOrder);
    }
    const count = queryAll<{ total: number }>('SELECT COUNT(*) AS total FROM capabilities');
    expect(Number(count[0]?.total)).toBe(6);
  });

  it('is idempotent and never duplicates a row', () => {
    ensureCapabilityCatalog();
    ensureCapabilityCatalog();
    expect(listCapabilities()).toHaveLength(6);
  });

  it('seeds a fresh database after resetDbForTests without being asked', () => {
    ensureCapabilityCatalog();
    execute('UPDATE capabilities SET default_daily_limit = 7 WHERE id = ?', ['ai_image']);
    resetDbForTests();
    const rows = listCapabilities();
    expect(rows).toHaveLength(6);
    expect(Number(rows.find((row) => row.id === 'ai_image')?.default_daily_limit)).toBe(20);
  });

  it('lets listCapabilities seed a database nobody seeded yet', () => {
    const rows = listCapabilities();
    expect(rows).toHaveLength(6);
  });

  it('lists the rows by their sort order', () => {
    ensureCapabilityCatalog();
    execute('UPDATE capabilities SET sort_order = 5 WHERE id = ?', ['audio_search']);
    expect(listCapabilities()[0]?.id).toBe('audio_search');
  });
});

describe('ensureCapabilityCatalog on a database file that survives a restart', () => {
  let directory = '';

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'catalog-test-'));
    process.env.DATABASE_PATH = join(directory, 'gateway.db');
    resetDbForTests();
  });

  afterEach(() => {
    closeDb();
    process.env.DATABASE_PATH = ':memory:';
    rmSync(directory, { recursive: true, force: true });
  });

  it('keeps a disabled capability disabled and a custom default after the re-seed', () => {
    ensureCapabilityCatalog();
    setCapabilityEnabled('tts', false, 'admin', NOW);
    setCapabilityDefaultLimit('ai_video', 9, 'admin', NOW);

    resetDbForTests();
    ensureCapabilityCatalog();

    expect(Number(getCapability('tts')?.enabled)).toBe(0);
    expect(Number(getCapability('ai_video')?.default_daily_limit)).toBe(9);
    expect(listCapabilities()).toHaveLength(6);
  });
});

describe('setCapabilityEnabled', () => {
  it('switches a capability off and on and records who did it', () => {
    const off = setCapabilityEnabled('ai_image', false, 'admin-a', NOW);
    expect(Number(off.enabled)).toBe(0);
    expect(off.updated_at).toBe(NOW);
    expect(Number(getCapability('ai_image')?.enabled)).toBe(0);

    setCapabilityEnabled('ai_image', true, 'admin-b', NOW + 1);
    expect(Number(getCapability('ai_image')?.enabled)).toBe(1);

    expect(readEvents()).toEqual([
      event('ai_image', 'capability_toggled', 'enabled on -> off', 'admin-a'),
      event('ai_image', 'capability_toggled', 'enabled off -> on', 'admin-b'),
    ]);
  });

  it('writes nothing when the value does not change', () => {
    setCapabilityEnabled('ai_image', true, 'admin', NOW);
    expect(readEvents()).toEqual([]);
  });

  it('rejects a capability that has no row', () => {
    expect(() => setCapabilityEnabled('nope' as CapabilityId, false, 'admin', NOW)).toThrow(
      CapabilityNotFoundError,
    );
  });
});

describe('setCapabilityDefaultLimit', () => {
  it('stores the limit and records the change as a quota event', () => {
    const row = setCapabilityDefaultLimit('tts', 80, 'admin', NOW);
    expect(Number(row.default_daily_limit)).toBe(80);
    expect(Number(getCapability('tts')?.default_daily_limit)).toBe(80);
    expect(readEvents()).toEqual([
      event('tts', 'quota_changed', 'default daily limit 50 -> 80', 'admin'),
    ]);
  });

  it('accepts both ends of the range, where 0 means unlimited', () => {
    expect(Number(setCapabilityDefaultLimit('tts', 0, 'admin', NOW).default_daily_limit)).toBe(0);
    expect(
      Number(setCapabilityDefaultLimit('tts', MAX_DAILY_LIMIT, 'admin', NOW).default_daily_limit),
    ).toBe(100_000);
  });

  it.each([-1, 100_001, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects %s without touching the row',
    (limit) => {
      expect(() => setCapabilityDefaultLimit('tts', limit, 'admin', NOW)).toThrow(
        ProviderValidationError,
      );
      expect(Number(getCapability('tts')?.default_daily_limit)).toBe(50);
      expect(readEvents()).toEqual([]);
    },
  );
});

describe('the tier matrix', () => {
  it('allows every tier of every capability while no row exists', () => {
    const matrix = listCapabilityGrants();
    for (const id of CAPABILITY_IDS) {
      for (const tier of USER_TIERS) {
        expect(matrix[id][tier]).toBe(true);
        expect(isCapabilityAllowedForTier(id, tier)).toBe(true);
      }
    }
  });

  it('denies only the tier that was switched off, and only for that capability', () => {
    setCapabilityGrant('ai_video', 'basic', false, 'admin', NOW);
    const matrix = listCapabilityGrants();
    expect(matrix.ai_video).toEqual({ basic: false, standard: true, premium: true });
    expect(matrix.ai_image).toEqual({ basic: true, standard: true, premium: true });
    expect(isCapabilityAllowedForTier('ai_video', 'basic')).toBe(false);
    expect(isCapabilityAllowedForTier('ai_video', 'premium')).toBe(true);
  });

  it('allows the tier again once the grant is restored', () => {
    setCapabilityGrant('tts', 'standard', false, 'admin', NOW);
    setCapabilityGrant('tts', 'standard', true, 'admin', NOW + 1);
    expect(isCapabilityAllowedForTier('tts', 'standard')).toBe(true);
    expect(listCapabilityGrants().tts.standard).toBe(true);
  });

  it('records a grant event only when the effective answer changes', () => {
    setCapabilityGrant('tts', 'basic', true, 'admin', NOW);
    expect(readEvents()).toEqual([]);
    setCapabilityGrant('tts', 'basic', false, 'admin', NOW);
    setCapabilityGrant('tts', 'basic', false, 'admin', NOW);
    expect(readEvents()).toEqual([event('tts', 'grant_changed', 'tier basic: denied', 'admin')]);
  });

  it('keeps one stored row per capability and tier', () => {
    setCapabilityGrant('tts', 'basic', false, 'admin', NOW);
    setCapabilityGrant('tts', 'basic', true, 'admin', NOW);
    const rows = queryAll<{ total: number }>(
      'SELECT COUNT(*) AS total FROM capability_tier_grants',
    );
    expect(Number(rows[0]?.total)).toBe(1);
  });

  it('rejects a grant for a capability that has no row', () => {
    expect(() => setCapabilityGrant('nope' as CapabilityId, 'basic', false, 'admin', NOW)).toThrow(
      CapabilityNotFoundError,
    );
  });
});
