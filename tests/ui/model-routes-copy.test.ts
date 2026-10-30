/**
 * WP route-console-ui: the words and the derived numbers of the route console.
 *
 * Acceptance covered here:
 *   - the list column "targets + unavailable" counts come from the stored pool and only
 *     from the stored switch (a protocol mismatch belongs to the preview, not the list);
 *   - the system-prompt counter uses the backend ceiling and the backend's own measuring
 *     rule (trim + NUL strip), so the number an operator sees is the number enforced;
 *   - a preview is described from the server's own `selected`/`candidates`, never from a
 *     second selection computed here;
 *   - every excluded candidate carries a readable reason (the protocol boundary included);
 *   - a failure is rendered from the typed `ApiError` and never echoes a response body.
 */

import { describe, expect, it } from 'vitest';

import { ApiError } from '@/components/console/api';
import {
  ROUTE_SYSTEM_PROMPT_MAX_LENGTH,
  type ModelRoutePublic,
  type RoutePreviewCandidate,
  type RoutePreviewPayload,
  type RouteTargetPublic,
} from '@/components/console/types';
import {
  EXCLUSION_LABELS,
  MAX_ATTEMPTS_OPTIONS,
  NO_SYSTEM_PROMPT_LABEL,
  ROUTES_FAILURE_MESSAGE,
  STRATEGY_HINTS,
  STRATEGY_LABELS,
  STRATEGY_OPTIONS,
  countTargets,
  countUnavailableTargets,
  countExcludedCandidates,
  countUsableCandidates,
  describeAttemptSequence,
  describeCandidateCooldown,
  describeDeleteConfirmation,
  describeEffectivePrompt,
  describeExcludedCandidate,
  describePoolProtocols,
  describePreviewDisabledRoute,
  describePreviewSummary,
  describeRouteFailure,
  describeRouteStatus,
  describeRouteUpdatedAt,
  describeRoutingSummary,
  describeTargetSummary,
  hasSystemPrompt,
  promptCounter,
  routeTimestampIso,
  strategyHint,
  strategyLabel,
  toRouteError,
} from '@/components/console/routes/route-copy';

function target(overrides: Partial<RouteTargetPublic> = {}): RouteTargetPublic {
  return {
    id: 'target-1',
    providerId: 'provider-1',
    providerName: 'Primary',
    protocol: 'anthropic',
    upstreamModelId: 'claude-sonnet-4-20250514',
    weight: 1,
    enabled: true,
    position: 0,
    ...overrides,
  };
}

function route(overrides: Partial<ModelRoutePublic> = {}): ModelRoutePublic {
  return {
    id: 'route-1',
    publicModelId: 'aragon-fast',
    displayName: 'Fast chat',
    description: null,
    systemPrompt: null,
    strategy: 'failover',
    enabled: true,
    maxAttempts: 2,
    targets: [target()],
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_100_000,
    ...overrides,
  };
}

function candidate(overrides: Partial<RoutePreviewCandidate> = {}): RoutePreviewCandidate {
  return {
    targetId: 'target-1',
    providerId: 'provider-1',
    providerName: 'Primary',
    protocol: 'anthropic',
    upstreamModelId: 'claude-sonnet-4-20250514',
    weight: 1,
    position: 0,
    order: 0,
    eligible: true,
    reason: null,
    message: null,
    coolingDown: false,
    consecutiveFailures: 0,
    cooldownUntil: null,
    ...overrides,
  };
}

function preview(overrides: Partial<RoutePreviewPayload> = {}): RoutePreviewPayload {
  return {
    routeId: 'route-1',
    publicModelId: 'aragon-fast',
    displayName: 'Fast chat',
    description: null,
    strategy: 'failover',
    enabled: true,
    maxAttempts: 2,
    protocol: 'anthropic',
    effectiveSystemPrompt: null,
    selected: [],
    candidates: [],
    ...overrides,
  };
}

describe('strategy copy follows the kernel vocabulary', () => {
  it('labels every strategy the kernel accepts, in its order', () => {
    expect(STRATEGY_OPTIONS.map((option) => option.value)).toEqual([
      'failover',
      'round-robin',
      'weighted',
    ]);
    expect(strategyLabel('failover')).toBe(STRATEGY_LABELS.failover);
    expect(strategyLabel('round-robin')).toBe(STRATEGY_LABELS['round-robin']);
    expect(strategyLabel('weighted')).toBe(STRATEGY_LABELS.weighted);
  });

  it('explains each strategy so the picker is not a vocabulary test', () => {
    for (const label of Object.values(STRATEGY_LABELS)) {
      expect(label.length).toBeGreaterThan(3);
    }
    expect(strategyHint('failover')).toBe(STRATEGY_HINTS.failover);
    expect(STRATEGY_HINTS.weighted).toContain('weight');
  });

  it('offers exactly the failure budget the server accepts (1..5)', () => {
    expect(MAX_ATTEMPTS_OPTIONS).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('the pool summary counts stored targets and stored switches', () => {
  it('counts every target of the pool', () => {
    expect(countTargets(route({ targets: [target(), target({ id: 'target-2' })] }))).toBe(2);
  });

  it('counts only switched-off targets as unavailable', () => {
    const pool = [
      target(),
      target({ id: 'target-2', enabled: false }),
      // A target whose provider speaks the other protocol is *not* unavailable for the
      // route: it serves the other endpoint of the same route name.
      target({ id: 'target-3', protocol: 'openai' }),
    ];
    expect(countUnavailableTargets(route({ targets: pool }))).toBe(1);
    expect(describeTargetSummary(route({ targets: pool }))).toBe('3 targets · 1 unavailable');
  });

  it('says just the count when every target can serve', () => {
    expect(describeTargetSummary(route({ targets: [target()] }))).toBe('1 target');
    expect(describeTargetSummary(route({ targets: [] }))).toBe('0 targets');
  });

  it('lists the protocols the pool covers', () => {
    expect(
      describePoolProtocols(
        route({ targets: [target(), target({ id: 't2', protocol: 'openai' })] }),
      ),
    ).toBe('anthropic + openai');
    expect(describePoolProtocols(route({ targets: [] }))).toBe('—');
  });

  it('renders the strategy column as strategy plus failure budget', () => {
    expect(describeRoutingSummary(route({ strategy: 'weighted', maxAttempts: 3 }))).toBe(
      'Weighted · 3 attempts',
    );
    expect(describeRoutingSummary(route({ maxAttempts: 1 }))).toBe('Failover · 1 attempt');
  });

  it('marks a route live or off', () => {
    expect(describeRouteStatus(route())).toEqual({ tone: 'success', label: 'Live' });
    expect(describeRouteStatus(route({ enabled: false }))).toEqual({
      tone: 'neutral',
      label: 'Off',
    });
  });

  it('formats the epoch-millisecond timestamps the route tables store', () => {
    const iso = routeTimestampIso(1_700_000_000_000);
    expect(iso).toBe('2023-11-14T22:13:20.000Z');
    // A zero/NaN timestamp renders as a dash instead of `Invalid Date`.
    expect(routeTimestampIso(0)).toBeNull();
    expect(describeRouteUpdatedAt(route({ updatedAt: 0 }))).toBe('—');
  });

  it('treats a blank prompt as "no prompt"', () => {
    expect(hasSystemPrompt(route())).toBe(false);
    expect(hasSystemPrompt(route({ systemPrompt: '   ' }))).toBe(false);
    expect(hasSystemPrompt(route({ systemPrompt: 'Be brief.' }))).toBe(true);
  });
});

describe('the prompt counter mirrors the backend ceiling and rule', () => {
  it('counts what the kernel would store: trimmed, NUL-free', () => {
    expect(promptCounter('  hello  ')).toMatchObject({ used: 5, overLimit: false });
    expect(promptCounter('a\u0000b')).toMatchObject({ used: 2 });
  });

  it('uses the same 8000-character ceiling the kernel enforces', () => {
    const atLimit = 'x'.repeat(ROUTE_SYSTEM_PROMPT_MAX_LENGTH);
    expect(ROUTE_SYSTEM_PROMPT_MAX_LENGTH).toBe(8000);
    expect(promptCounter(atLimit)).toMatchObject({ used: 8000, remaining: 0, overLimit: false });
    expect(promptCounter(`${atLimit}x`)).toMatchObject({ used: 8001, overLimit: true });
    expect(promptCounter('')).toMatchObject({ used: 0, remaining: 8000, overLimit: false });
  });
});

describe('the preview is described from the server answer', () => {
  const usable = candidate({ order: 0 });
  const second = candidate({ targetId: 'target-2', order: 1, providerName: 'Secondary' });
  const excluded = candidate({
    targetId: 'target-3',
    order: null,
    eligible: false,
    reason: 'protocol_mismatch',
    message: 'provider speaks openai, this endpoint speaks anthropic',
    protocol: 'openai',
    upstreamModelId: 'gpt-4o',
  });
  const data = preview({
    selected: [
      {
        targetId: 'target-1',
        providerName: 'Primary',
        protocol: 'anthropic',
        upstreamModelId: 'claude',
        weight: 1,
      },
      {
        targetId: 'target-2',
        providerName: 'Secondary',
        protocol: 'anthropic',
        upstreamModelId: 'haiku',
        weight: 2,
      },
    ],
    candidates: [usable, second, excluded],
  });

  it('counts usable and excluded candidates the way the server split them', () => {
    expect(countUsableCandidates(data)).toBe(2);
    expect(countExcludedCandidates(data)).toBe(1);
    expect(describePreviewSummary(data)).toBe('2 of 3 targets usable for the anthropic endpoint.');
  });

  it('numbers the attempt order of the selected targets', () => {
    expect(describeAttemptSequence(data)).toEqual([
      '1. Primary · claude',
      '2. Secondary · haiku',
    ]);
  });

  it('explains an excluded candidate with its machine reason and the server sentence', () => {
    expect(describeExcludedCandidate(excluded)).toEqual({
      label: EXCLUSION_LABELS.protocol_mismatch,
      detail: 'provider speaks openai, this endpoint speaks anthropic',
    });
    // An unknown reason still renders a label instead of `undefined`.
    expect(describeExcludedCandidate({ ...excluded, reason: null }).label).toBe('Unavailable');
  });

  it('states the effective prompt, and that no prompt means "body untouched"', () => {
    expect(describeEffectivePrompt(data)).toEqual({ injects: false, body: NO_SYSTEM_PROMPT_LABEL });
    const french = preview({ effectiveSystemPrompt: 'Answer in French.' });
    expect(describeEffectivePrompt(french)).toEqual({
      injects: true,
      body: 'Answer in French.',
    });
  });

  it('labels a cooling-down target as attempted last, not removed', () => {
    const cooling = candidate({
      coolingDown: true,
      consecutiveFailures: 2,
      cooldownUntil: 1_700_000_180_000,
    });
    const note = describeCandidateCooldown(cooling);
    expect(note).toContain('Cooling down');
    expect(note).toContain('tried last, not removed');
    expect(describeCandidateCooldown(candidate())).toBeNull();
    expect(describeCandidateCooldown(candidate({ consecutiveFailures: 1 }))).toContain(
      '1 consecutive failure',
    );
  });

  it('warns that a disabled route serves nobody', () => {
    expect(describePreviewDisabledRoute(data)).toBeNull();
    expect(describePreviewDisabledRoute(preview({ enabled: false }))).toContain('switched off');
  });
});

describe('failures are readable and never echo a response body', () => {
  it('translates a 403 into the shell wording', () => {
    expect(describeRouteFailure(new ApiError('forbidden', 403))).toContain(
      'Administrator access required',
    );
  });

  it('keeps the envelope message of any other status and no payload text', () => {
    const failure = new ApiError('publicModelId "x" is already in use', 400);
    expect(describeRouteFailure(failure)).toBe('publicModelId "x" is already in use');
  });

  it('wraps a non-ApiError throw into the typed shape with a fallback', () => {
    const wrapped = toRouteError(new Error('socket hang up'));
    expect(wrapped).toBeInstanceOf(ApiError);
    expect(wrapped.message).toBe('socket hang up');
    expect(toRouteError('weird').message).toBe(ROUTES_FAILURE_MESSAGE);
  });

  it('describes a delete without promising the catalog entry is gone', () => {
    const text = describeDeleteConfirmation(route({ targets: [target()] }));
    expect(text).toContain('aragon-fast');
    expect(text).toContain('1 target');
    expect(text).toContain('disabled rather than removed');
  });
});
