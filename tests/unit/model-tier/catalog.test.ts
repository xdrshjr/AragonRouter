import { beforeEach, describe, expect, it } from 'vitest';
import { execute, queryAll, queryOne } from '@/lib/db';
import {
  MODEL_ID_MAX_LENGTH,
  ModelValidationError,
  findModelByModelId,
  getModel,
  isModelAllowedForTier,
  listModels,
  listTierGrants,
  modelsForTier,
  normalizeModelId,
  setModelEnabled,
  setTierGrant,
  upsertModel,
} from '@/lib/model-catalog';
import { USER_TIERS, type UserTier } from '@/lib/types';
import { prepareTestEnv } from '../test-helpers';

/**
 * C-CATALOG: the model catalog and the three-tier grant matrix.
 *
 * Two properties get the most attention here because both are easy to get wrong and
 * expensive in production:
 *  - **default open**: an unknown model and a tier without a grant row are allowed;
 *  - **re-adding never resets**: the upstream sync runs `upsertModel` repeatedly and
 *    must never re-open a model an administrator closed for a tier.
 */

const NOW = 1_700_000_000_000;

beforeEach(() => {
  prepareTestEnv();
});

function grantRows(): Array<{ model_id: string; tier: string; allowed: number }> {
  return queryAll<{ model_id: string; tier: string; allowed: number }>(
    'SELECT model_id, tier, allowed FROM model_tier_grants ORDER BY model_id, tier',
  );
}

function allowAllTiers(modelId: string): void {
  for (const tier of USER_TIERS) setTierGrant(modelId, tier, true);
}

describe('catalog: normalizeModelId', () => {
  it('trims and strips control characters', () => {
    expect(normalizeModelId('  claude-sonnet-4  ')).toBe('claude-sonnet-4');
    expect(normalizeModelId('claude\u0000-\u001fsonnet')).toBe('claude-sonnet');
  });

  it('keeps inner spacing and case untouched (upstream ids are exact)', () => {
    expect(normalizeModelId(' GPT 4o ')).toBe('GPT 4o');
  });

  it('accepts exactly the documented maximum length', () => {
    const longest = 'a'.repeat(MODEL_ID_MAX_LENGTH);
    expect(normalizeModelId(longest)).toBe(longest);
    expect(() => normalizeModelId(`${longest}a`)).toThrow(ModelValidationError);
    expect(() => normalizeModelId(`${longest}a`)).toThrow(/at most 200/);
  });

  it('rejects non-strings, empty and whitespace-only values with ModelValidationError', () => {
    for (const bad of [undefined, null, 42, {}, [], true, '', '   ', '\u0000\t']) {
      expect(() => normalizeModelId(bad)).toThrow(ModelValidationError);
    }
  });
});

describe('catalog: upsertModel', () => {
  it('seeds all three tiers with allowed=1 on the first insert', () => {
    const model = upsertModel({ modelId: 'claude-sonnet-4', provider: 'anthropic' }, NOW);

    expect(model.modelId).toBe('claude-sonnet-4');
    expect(model.provider).toBe('anthropic');
    expect(model.note).toBeNull();
    expect(model.enabled).toBe(true);
    expect(new Date(model.createdAt).toISOString()).toBe(model.createdAt);
    expect(model.grants).toEqual({ basic: true, standard: true, premium: true });

    const rows = grantRows();
    expect(rows.map((row) => `${row.model_id}|${row.tier}|${row.allowed}`)).toEqual([
      'claude-sonnet-4|basic|1',
      'claude-sonnet-4|premium|1',
      'claude-sonnet-4|standard|1',
    ]);
  });

  it('returns the existing row on a repeat add and does not reset its grants', () => {
    const first = upsertModel({ modelId: 'gpt-4o', provider: 'openai' }, NOW);
    setTierGrant('gpt-4o', 'basic', false);
    setTierGrant('gpt-4o', 'standard', false);

    const second = upsertModel({ modelId: 'gpt-4o', provider: 'openai' }, NOW + 1_000);

    expect(second.id).toBe(first.id);
    expect(second.createdAt).toBe(first.createdAt);
    expect(second.grants).toEqual({ basic: false, standard: false, premium: true });
    expect(grantRows().filter((row) => row.model_id === 'gpt-4o')).toHaveLength(3);
    expect(isModelAllowedForTier('basic', 'gpt-4o')).toBe(false);
    expect(isModelAllowedForTier('premium', 'gpt-4o')).toBe(true);
  });

  it('does not resurrect a disabled model and keeps its notes', () => {
    const created = upsertModel({ modelId: 'o3-mini', note: 'early access' }, NOW);
    setModelEnabled(created.id, false);
    setTierGrant('o3-mini', 'premium', false);

    const again = upsertModel({ modelId: 'o3-mini' }, NOW + 5);

    expect(again.id).toBe(created.id);
    expect(again.enabled).toBe(false);
    expect(again.note).toBe('early access');
    expect(again.grants.premium).toBe(false);
  });

  it('updates the descriptive columns a sync supplies and leaves the rest alone', () => {
    upsertModel({ modelId: 'llama-3', provider: 'meta', note: 'first note' }, NOW);
    const providerOnly = upsertModel({ modelId: 'llama-3', provider: 'meta-hosted' }, NOW + 1);
    expect(providerOnly.provider).toBe('meta-hosted');
    expect(providerOnly.note).toBe('first note');

    const cleared = upsertModel({ modelId: 'llama-3', provider: null, note: '  ' }, NOW + 2);
    expect(cleared.provider).toBeNull();
    expect(cleared.note).toBeNull();
  });

  it('trims the model id so a padded duplicate maps to the same row', () => {
    const first = upsertModel({ modelId: 'qwen-max' }, NOW);
    const padded = upsertModel({ modelId: '  qwen-max\u0007 ' }, NOW + 3);
    expect(padded.id).toBe(first.id);
    expect(listModels()).toHaveLength(1);
  });

  it('rejects malformed input without writing a row', () => {
    expect(() => upsertModel({ modelId: '' }, NOW)).toThrow(ModelValidationError);
    expect(() => upsertModel({ modelId: 42 }, NOW)).toThrow(ModelValidationError);
    expect(() => upsertModel({ modelId: 'ok', provider: 7 }, NOW)).toThrow(ModelValidationError);
    expect(() => upsertModel({ modelId: 'ok', note: {} }, NOW)).toThrow(ModelValidationError);
    expect(() => upsertModel({ modelId: 'ok', provider: 'p'.repeat(200) }, NOW)).toThrow(
      /at most 80/,
    );
    expect(listModels()).toEqual([]);
  });
});

describe('catalog: reads', () => {
  it('lists newest first with a full grant matrix on every entry', () => {
    upsertModel({ modelId: 'oldest' }, NOW);
    upsertModel({ modelId: 'middle' }, NOW + 1_000);
    const newest = upsertModel({ modelId: 'newest' }, NOW + 2_000);
    setTierGrant('newest', 'standard', false);

    const listed = listModels();
    expect(listed.map((model) => model.modelId)).toEqual(['newest', 'middle', 'oldest']);
    expect(listed[0]?.grants).toEqual({ basic: true, standard: false, premium: true });
    expect(listed[0]?.id).toBe(newest.id);
    // Baseline: unknown tiers are not invented.
    for (const model of listed) {
      expect(Object.keys(model.grants).sort()).toEqual(['basic', 'premium', 'standard']);
    }
  });

  it('finds by row id and by model id, and answers null for unknown values', () => {
    const model = upsertModel({ modelId: 'find-me', provider: 'acme' }, NOW);
    expect(getModel(model.id)?.modelId).toBe('find-me');
    expect(findModelByModelId('find-me')?.id).toBe(model.id);
    expect(findModelByModelId('  find-me  ')?.id).toBe(model.id);

    expect(getModel('nope')).toBeNull();
    expect(getModel(undefined)).toBeNull();
    expect(findModelByModelId('nope')).toBeNull();
    expect(findModelByModelId(12)).toBeNull();
  });
});

describe('catalog: setModelEnabled', () => {
  it('toggles the flag and reflects it in every read', () => {
    const model = upsertModel({ modelId: 'toggle' }, NOW);
    const off = setModelEnabled(model.id, false);
    expect(off.enabled).toBe(false);
    expect(getModel(model.id)?.enabled).toBe(false);
    expect(listModels()[0]?.enabled).toBe(false);

    expect(setModelEnabled(model.id, true).enabled).toBe(true);
    expect(listModels()[0]?.enabled).toBe(true);
  });

  it('throws ModelValidationError for an unknown id or a non-boolean flag', () => {
    const model = upsertModel({ modelId: 'known' }, NOW);
    expect(() => setModelEnabled('missing', true)).toThrow(ModelValidationError);
    expect(() => setModelEnabled('missing', true)).toThrow(/unknown model/);
    expect(() => setModelEnabled('', false)).toThrow(ModelValidationError);
    // A string flag is a caller bug: coercing it would silently disable a model.
    expect(() => setModelEnabled(model.id, 'false' as unknown as boolean)).toThrow(
      ModelValidationError,
    );
    expect(getModel(model.id)?.enabled).toBe(true);
  });
});

describe('catalog: setTierGrant', () => {
  it('writes, updates and keeps exactly one row per model and tier', () => {
    upsertModel({ modelId: 'matrix' }, NOW);
    setTierGrant('matrix', 'basic', false);
    expect(grantRows().filter((row) => row.model_id === 'matrix')).toHaveLength(3);

    setTierGrant('matrix', 'basic', true);
    expect(grantRows().filter((row) => row.model_id === 'matrix')).toHaveLength(3);
    expect(isModelAllowedForTier('basic', 'matrix')).toBe(true);

    setTierGrant('matrix', 'premium', false);
    expect(isModelAllowedForTier('premium', 'matrix')).toBe(false);
    expect(isModelAllowedForTier('standard', 'matrix')).toBe(true);

    const stored = queryOne<{ allowed: number }>(
      'SELECT allowed FROM model_tier_grants WHERE model_id = ? AND tier = ?',
      ['matrix', 'premium'],
    );
    expect(stored?.allowed).toBe(0);
  });

  it('throws for an unknown model, an unknown tier or a non-boolean flag', () => {
    upsertModel({ modelId: 'gated' }, NOW);
    expect(() => setTierGrant('not-in-catalog', 'basic', false)).toThrow(ModelValidationError);
    expect(() => setTierGrant('not-in-catalog', 'basic', false)).toThrow(/unknown model/);
    expect(() => setTierGrant('gated', 'platinum', false)).toThrow(ModelValidationError);
    expect(() => setTierGrant('gated', 'basic', 'no' as unknown as boolean)).toThrow(
      ModelValidationError,
    );
    expect(() => setTierGrant('', 'basic', false)).toThrow(ModelValidationError);
  });

  it('normalizes the model id before matching', () => {
    upsertModel({ modelId: 'padded' }, NOW);
    setTierGrant('  padded  ', 'basic', false);
    expect(isModelAllowedForTier('basic', 'padded')).toBe(false);
  });
});

describe('catalog: listTierGrants', () => {
  it('returns the stored rows of one tier only', () => {
    upsertModel({ modelId: 'a' }, NOW);
    upsertModel({ modelId: 'b' }, NOW);
    setTierGrant('a', 'basic', false);
    setTierGrant('b', 'premium', false);

    expect(listTierGrants('basic')).toEqual([
      { modelId: 'a', tier: 'basic', allowed: false },
      { modelId: 'b', tier: 'basic', allowed: true },
    ]);
    expect(listTierGrants('premium')).toEqual([
      { modelId: 'a', tier: 'premium', allowed: true },
      { modelId: 'b', tier: 'premium', allowed: false },
    ]);
    expect(listTierGrants('standard').every((row) => row.allowed)).toBe(true);
  });

  it('throws for an unknown tier', () => {
    expect(() => listTierGrants('platinum')).toThrow(ModelValidationError);
    expect(() => listTierGrants(null)).toThrow(ModelValidationError);
  });
});

describe('catalog: isModelAllowedForTier (default open)', () => {
  it('allows a model the catalog does not know', () => {
    for (const tier of USER_TIERS) {
      expect(isModelAllowedForTier(tier, 'never-heard-of-it')).toBe(true);
    }
  });

  it('allows a tier that has no grant row for a known model', () => {
    upsertModel({ modelId: 'partial' }, NOW);
    execute("DELETE FROM model_tier_grants WHERE model_id = 'partial' AND tier = 'standard'");
    expect(
      queryOne('SELECT 1 AS hit FROM model_tier_grants WHERE model_id = ? AND tier = ?', [
        'partial',
        'standard',
      ]),
    ).toBeUndefined();
    expect(isModelAllowedForTier('standard', 'partial')).toBe(true);
    // Deleting every row keeps the model open for everybody as well.
    execute("DELETE FROM model_tier_grants WHERE model_id = 'partial'");
    for (const tier of USER_TIERS) {
      expect(isModelAllowedForTier(tier, 'partial')).toBe(true);
    }
  });

  it('allows a missing or unusable model name (nothing to judge)', () => {
    for (const value of [undefined, null, 42, '', '   ']) {
      expect(isModelAllowedForTier('basic', value)).toBe(true);
    }
  });

  it('walks the full three-by-three matrix', () => {
    const plan: Record<string, UserTier[]> = {
      'open-to-all': ['basic', 'standard', 'premium'],
      'standard-and-up': ['standard', 'premium'],
      'premium-only': ['premium'],
      'closed-to-all': [],
    };
    for (const modelId of Object.keys(plan)) {
      upsertModel({ modelId }, NOW);
      allowAllTiers(modelId);
      for (const tier of USER_TIERS) {
        if (!plan[modelId]!.includes(tier)) setTierGrant(modelId, tier, false);
      }
    }

    for (const [modelId, allowedTiers] of Object.entries(plan)) {
      for (const tier of USER_TIERS) {
        expect(
          isModelAllowedForTier(tier, modelId),
          `${tier} -> ${modelId} should be ${allowedTiers.includes(tier)}`,
        ).toBe(allowedTiers.includes(tier));
      }
    }
  });

  it('throws for an unknown tier instead of guessing a default', () => {
    expect(() => isModelAllowedForTier('platinum' as UserTier, 'x')).toThrow(ModelValidationError);
  });
});

describe('catalog: modelsForTier', () => {
  it('returns the enabled models the tier may use, defaulting to open', () => {
    upsertModel({ modelId: 'for-everyone' }, NOW);
    upsertModel({ modelId: 'for-premium' }, NOW);
    setTierGrant('for-premium', 'basic', false);
    setTierGrant('for-premium', 'standard', false);
    const retired = upsertModel({ modelId: 'retired' }, NOW);
    setModelEnabled(retired.id, false);

    expect(modelsForTier('basic').map((model) => model.modelId)).toEqual(['for-everyone']);
    expect(modelsForTier('standard').map((model) => model.modelId)).toEqual(['for-everyone']);
    expect(modelsForTier('premium').map((model) => model.modelId).sort()).toEqual([
      'for-everyone',
      'for-premium',
    ]);
    expect(modelsForTier('premium').every((model) => model.enabled)).toBe(true);
  });

  it('throws for an unknown tier', () => {
    expect(() => modelsForTier('platinum')).toThrow(ModelValidationError);
  });
});
