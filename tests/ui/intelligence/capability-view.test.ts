/**
 * The pure helpers behind the "Capability awareness" tab: the settings patch (only changed
 * keys), the origin rule the server applies silently, the adoption threshold and the dry-run
 * body. There is no DOM in this suite, so the save path is tested at the function the card
 * calls (`submitCapabilityPatch`), with a stand-in for the shared configuration PATCH.
 */

import { describe, expect, it, vi } from 'vitest';
import {
  CAPABILITY_IDS,
  DEFAULT_CAPABILITY_SETTINGS,
  DRY_RUN_TEXT_MAX,
} from '@/components/console/intelligence/capability/capability-types';
import {
  DRY_RUN_EXAMPLES,
  MIN_HINTS_FOR_RATE,
  adoptionRate,
  buildDryRunBody,
  canRunDryRun,
  capabilityPatchOf,
  isPatchEmpty,
  isServing,
  isWindowEmpty,
  normalizeOrigin,
  originProblem,
  shareOf,
  submitCapabilityPatch,
  widestHints,
  withExcluded,
} from '@/components/console/intelligence/capability/capability-view';
import {
  DEFAULT_CONFIG_VIEW,
  type SaveConfig,
} from '@/components/console/intelligence/intelligence-types';
import { rowFixture, settingsFixture } from './support/capability-fixtures';

const HAN = /[一-鿿]/;

describe('capabilityPatchOf', () => {
  const base = settingsFixture();

  it('is empty for an untouched draft', () => {
    expect(capabilityPatchOf(settingsFixture(), base)).toEqual({});
    expect(isPatchEmpty(capabilityPatchOf(settingsFixture(), base))).toBe(true);
  });

  it('carries only the scalar keys that changed', () => {
    const patch = capabilityPatchOf(settingsFixture({ enabled: true, maxCards: 3 }), base);
    expect(patch).toEqual({ enabled: true, maxCards: 3 });
  });

  it('carries only the changed member of a nested group', () => {
    const draft = settingsFixture({ sources: { ...base.sources, gap: false } });
    expect(capabilityPatchOf(draft, base)).toEqual({ sources: { gap: false } });
    const pass = settingsFixture({ pass: { enabled: true, ttlSec: 600 } });
    expect(capabilityPatchOf(pass, base)).toEqual({ pass: { ttlSec: 600 } });
  });

  it('sends the whole exclude list, and ignores a reordering of the same set', () => {
    expect(capabilityPatchOf(settingsFixture({ exclude: ['tts', 'ai_video'] }), base)).toEqual({
      exclude: ['tts', 'ai_video'],
    });
    const stored = settingsFixture({ exclude: ['ai_video', 'tts'] });
    expect(capabilityPatchOf(settingsFixture({ exclude: ['tts', 'ai_video'] }), stored)).toEqual({});
  });

  it('sends the origin as the server stores it, and nothing while it is invalid', () => {
    expect(
      capabilityPatchOf(settingsFixture({ publicOrigin: ' https://R.example.com/ ' }), base),
    ).toEqual({ publicOrigin: 'https://r.example.com' });
    expect(capabilityPatchOf(settingsFixture({ publicOrigin: 'ftp://x' }), base)).toEqual({});
    const stored = settingsFixture({ publicOrigin: 'https://r.example.com' });
    expect(
      capabilityPatchOf(settingsFixture({ publicOrigin: 'https://r.example.com/' }), stored),
    ).toEqual({});
    expect(capabilityPatchOf(settingsFixture({ publicOrigin: '' }), stored)).toEqual({
      publicOrigin: '',
    });
  });
});

describe('submitCapabilityPatch', () => {
  it('saves through the shared config patch as { capability: {...changed keys} }', async () => {
    const save = vi.fn<SaveConfig>(async () => DEFAULT_CONFIG_VIEW);
    const draft = settingsFixture({
      enabled: true,
      sources: { lexicon: true, reflection: false, gap: true, intake: true },
    });
    const saved = await submitCapabilityPatch(draft, settingsFixture(), save);
    expect(saved).toBe(DEFAULT_CONFIG_VIEW);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0]).toEqual({
      capability: { enabled: true, sources: { reflection: false } },
    });
    expect(save.mock.calls[0]?.[1]).toBe('intelligence.capability.saveFailed');
  });

  it('does not call the server when nothing changed', async () => {
    const save = vi.fn<SaveConfig>(async () => DEFAULT_CONFIG_VIEW);
    expect(await submitCapabilityPatch(settingsFixture(), settingsFixture(), save)).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });

  it('resolves to null when the write failed, so the card keeps the draft', async () => {
    const save = vi.fn<SaveConfig>(async () => null);
    const draft = settingsFixture({ enabled: true });
    expect(await submitCapabilityPatch(draft, settingsFixture(), save)).toBeNull();
    expect(save).toHaveBeenCalledTimes(1);
  });
});

describe('originProblem', () => {
  it.each([
    ['', null],
    ['   ', null],
    ['https://router.example.com', null],
    ['http://10.0.0.5:8080', null],
    ['https://router.example.com/', null],
    ['https://router.example.com/api', 'invalid'],
    ['https://router.example.com?x=1', 'invalid'],
    ['https://user:pw@router.example.com', 'invalid'],
    ['ftp://router.example.com', 'invalid'],
    ['router.example.com', 'invalid'],
    [`https://${'a'.repeat(200)}.com`, 'tooLong'],
  ])('judges %j as %j', (value, problem) => {
    expect(originProblem(value)).toBe(problem);
  });

  it('normalises like the server does', () => {
    expect(normalizeOrigin('')).toBe('');
    expect(normalizeOrigin(' HTTPS://Router.Example.com:443/ ')).toBe('https://router.example.com');
  });
});

describe('adoption', () => {
  it('shows no percentage below the sample threshold', () => {
    expect(adoptionRate(MIN_HINTS_FOR_RATE - 1, MIN_HINTS_FOR_RATE - 1)).toBeNull();
    expect(adoptionRate(0, 0)).toBeNull();
  });

  it('rounds the followed share once the sample is large enough, and never passes 100', () => {
    expect(adoptionRate(30, 15)).toBe(50);
    expect(adoptionRate(40, 13)).toBe(33);
    expect(adoptionRate(30, 45)).toBe(100);
  });

  it('computes shares, widths and emptiness without dividing by zero', () => {
    expect(shareOf(1, 4)).toBe(25);
    expect(shareOf(3, 0)).toBe(0);
    expect(widestHints([])).toBe(1);
    expect(widestHints([rowFixture({ hints: 9 }), rowFixture({ hints: 40 })])).toBe(40);
    expect(isWindowEmpty([rowFixture(), rowFixture()])).toBe(true);
    expect(isWindowEmpty([rowFixture(), rowFixture({ unmet: 1 })])).toBe(false);
  });

  it('treats ready and degraded as serving, and nothing else', () => {
    expect(isServing('ready') && isServing('degraded')).toBe(true);
    for (const state of ['off', 'no_provider', 'no_credential', 'down'] as const) {
      expect(isServing(state), state).toBe(false);
    }
  });
});

describe('exclude list', () => {
  it('keeps the registry order whichever box is ticked first', () => {
    const first = withExcluded([], 'tts', true, CAPABILITY_IDS);
    expect(withExcluded(first, 'ai_image', true, CAPABILITY_IDS)).toEqual(['ai_image', 'tts']);
    expect(withExcluded(['ai_image', 'tts'], 'ai_image', false, CAPABILITY_IDS)).toEqual(['tts']);
  });
});

describe('dry-run body', () => {
  it('maps the shell checkbox to toolNames', () => {
    const base = { text: ' draw me a cat ', tier: 'basic', locale: 'en' } as const;
    expect(buildDryRunBody({ ...base, hasShell: true })).toEqual({
      text: 'draw me a cat',
      toolNames: ['Bash'],
      tier: 'basic',
      locale: 'en',
    });
    expect(buildDryRunBody({ ...base, hasShell: false }).toolNames).toEqual([]);
  });

  it('never sends more than the server accepts', () => {
    const body = buildDryRunBody({
      text: 'x'.repeat(DRY_RUN_TEXT_MAX + 50),
      hasShell: false,
      tier: 'premium',
      locale: 'zh-CN',
    });
    expect(body.text).toHaveLength(DRY_RUN_TEXT_MAX);
    expect(body.tier).toBe('premium');
  });

  it('disables the run for an empty or over-long text', () => {
    expect(canRunDryRun('')).toBe(false);
    expect(canRunDryRun('   ')).toBe(false);
    expect(canRunDryRun('draw a cat')).toBe(true);
    expect(canRunDryRun('x'.repeat(DRY_RUN_TEXT_MAX + 1))).toBe(false);
  });

  it('offers one Chinese and one English example that should trigger and one that should not', () => {
    expect(DRY_RUN_EXAMPLES.map((example) => example.id)).toEqual(['zh', 'en', 'negative']);
    expect(HAN.test(DRY_RUN_EXAMPLES[0]?.text ?? '')).toBe(true);
    expect(HAN.test(DRY_RUN_EXAMPLES[1]?.text ?? '')).toBe(false);
  });
});

describe('the console defaults', () => {
  it('start with capability awareness off, as the server does', () => {
    expect(DEFAULT_CAPABILITY_SETTINGS.enabled).toBe(false);
    expect(DEFAULT_CONFIG_VIEW.capability).toEqual(DEFAULT_CAPABILITY_SETTINGS);
  });
});
