/**
 * The pure decisions of the capability console (spec 3.2, 3.3, 9.2): readiness, the setup
 * checklist, pool bars, credential filtering, preset-driven form logic, jobs and formatters.
 * Nothing here renders; every time-dependent answer takes `now`.
 */

import { describe, expect, it } from 'vitest';
import {
  buildChecklist,
  buildLiveTestRequest,
  buildPoolSegments,
  canRunLiveTest,
  chunkIds,
  collectParams,
  countForFilter,
  countKeyLines,
  describeActor,
  describeCooldownNote,
  describePreviewItem,
  describePreviewItems,
  describeReadiness,
  describeTimeUntil,
  deriveCredentialState,
  filterProviders,
  formatBytes,
  formatElapsed,
  initialParamValues,
  isBilledCapability,
  isFirstRun,
  isJobLive,
  isJobTerminal,
  isParamVisible,
  jobElapsedMs,
  activitySourceKey,
  parseDailyLimit,
  probeTone,
  reorderTarget,
  replaceCredential,
  sortProviders,
  summarizeOverview,
  testableCredentialIds,
  toSafeHttpUrl,
  toStatusFilter,
  validateParamValues,
} from '@/components/console/capabilities/capability-state';
import {
  NOW,
  capability,
  credential,
  job,
  provider,
  readiness,
  summary,
  TTS_PRESET,
  VIDEO_PRESET,
} from './support/fixtures';

describe('readiness (spec 3.2)', () => {
  it('maps the six states to a tone and a next step', () => {
    const cases = [
      ['off', 'capability_off', 'neutral', 'enable'],
      ['no_provider', 'no_provider', 'warning', 'addProvider'],
      ['no_credential', 'no_credential', 'warning', 'addCredential'],
      ['down', 'all_credentials_down', 'danger', 'test'],
      ['degraded', 'credentials_unhealthy', 'warning', 'test'],
      ['ready', 'healthy', 'success', null],
    ] as const;
    for (const [state, reason, tone, nextAction] of cases) {
      const view = describeReadiness(readiness(state, reason));
      expect(view.state).toBe(state);
      expect(view.tone, state).toBe(tone);
      expect(view.nextAction, state).toBe(nextAction);
    }
  });

  it('marks the degraded flavour of RV-2 as awaiting a re-check, and only that one', () => {
    const waiting = describeReadiness(
      readiness('degraded', 'awaiting_recheck', { healthy: 0, awaitingRecheck: 3 }),
    );
    expect(waiting.isAwaitingRecheck).toBe(true);
    const down = describeReadiness(
      readiness('down', 'all_credentials_down', { healthy: 0, downCooling: 3 }),
    );
    expect(down.isAwaitingRecheck).toBe(false);
    const partial = describeReadiness(readiness('degraded', 'credentials_unhealthy'));
    expect(partial.isAwaitingRecheck).toBe(false);
  });

  it('still recognises the re-check flavour from the counts when the reason is unknown', () => {
    const view = describeReadiness(
      readiness('degraded', 'something_new', { healthy: 0, awaitingRecheck: 2 }),
    );
    expect(view.isAwaitingRecheck).toBe(true);
  });
});

describe('setup checklist (spec 3.3)', () => {
  it('counts the three steps: switch, an enabled upstream, a tested usable key', () => {
    const fresh = buildChecklist(
      capability({
        enabled: false,
        tested: false,
        readiness: readiness('off', 'capability_off', { enabledProviders: 0, serviceable: 0 }),
      }),
    );
    expect(fresh.steps.map((step) => step.isDone)).toEqual([false, false, false]);
    expect(fresh.doneCount).toBe(0);
    expect(fresh.next).toBe('switch');

    const half = buildChecklist(
      capability({ tested: false, readiness: readiness('ready', 'healthy') }),
    );
    expect(half.steps.map((step) => step.isDone)).toEqual([true, true, false]);
    expect(half.doneCount).toBe(2);
    expect(half.next).toBe('credential');

    const done = buildChecklist(capability());
    expect(done.doneCount).toBe(3);
    expect(done.totalCount).toBe(3);
    expect(done.next).toBeNull();
  });

  it('needs a serviceable key as well as a passing test for the third step', () => {
    const checklist = buildChecklist(
      capability({ tested: true, readiness: readiness('no_credential', 'no_credential', { serviceable: 0 }) }),
    );
    expect(checklist.steps[2]?.isDone).toBe(false);
  });

  it('summarises the page header: ready, needing attention, and switched off', () => {
    const rows = [
      capability(),
      capability({ id: 'tts', readiness: readiness('degraded', 'credentials_unhealthy') }),
      capability({ id: 'ai_video', readiness: readiness('no_provider', 'no_provider') }),
      capability({ id: 'image_search', enabled: false, readiness: readiness('off', 'capability_off') }),
    ];
    expect(summarizeOverview(rows)).toEqual({ ready: 1, attention: 2, off: 1 });
  });

  it('shows the onboarding card only while every capability lacks an upstream', () => {
    const empty = ['ai_image', 'ai_video', 'tts'].map((id) =>
      capability({ id: id as 'ai_image', readiness: readiness('no_provider', 'no_provider') }),
    );
    expect(isFirstRun(empty)).toBe(true);
    expect(isFirstRun([...empty, capability()])).toBe(false);
    expect(isFirstRun([])).toBe(false);
  });
});

describe('pool summary bar', () => {
  it('leaves out empty segments and shares the bar by count', () => {
    const segments = buildPoolSegments({
      total: 4,
      available: 2,
      cooling: 1,
      failed: 1,
      disabled: 0,
      expired: 0,
    });
    expect(segments.map((segment) => segment.id)).toEqual(['available', 'cooling', 'failed']);
    expect(segments.map((segment) => segment.percent)).toEqual([50, 25, 25]);
  });

  it('has no segment at all for an empty pool', () => {
    expect(
      buildPoolSegments({ total: 0, available: 0, cooling: 0, failed: 0, disabled: 0, expired: 0 }),
    ).toEqual([]);
  });
});

describe('credential filtering and rows', () => {
  it('reads the chip counts from the counters of the whole pool', () => {
    const counters = summary({ total: 9, available: 4, cooling: 2, failed: 2, disabled: 1 });
    expect(countForFilter(counters, 'all')).toBe(9);
    expect(countForFilter(counters, 'available')).toBe(4);
    expect(countForFilter(counters, 'failed')).toBe(2);
    expect(countForFilter(counters, 'disabled')).toBe(1);
  });

  it('sends no status for the "all" chip and the chip name otherwise', () => {
    expect(toStatusFilter('all')).toBeUndefined();
    expect(toStatusFilter('failed')).toBe('failed');
  });

  it('files a key with the same precedence as the server', () => {
    const base = { enabled: true, health: 'ok' as const, cooldownUntil: null, expiresAt: null };
    expect(deriveCredentialState({ ...base, enabled: false }, NOW)).toBe('disabled');
    expect(deriveCredentialState({ ...base, expiresAt: NOW }, NOW)).toBe('expired');
    expect(deriveCredentialState({ ...base, health: 'invalid' }, NOW)).toBe('invalid');
    expect(deriveCredentialState({ ...base, health: 'exhausted' }, NOW)).toBe('exhausted');
    expect(deriveCredentialState({ ...base, cooldownUntil: NOW + 1 }, NOW)).toBe('cooling');
    expect(deriveCredentialState({ ...base, cooldownUntil: NOW }, NOW)).toBe('available');
  });

  it('counts a cooling key down and calls a served cooldown "awaiting re-check" (RV-2)', () => {
    const cooling = credential({ state: 'invalid', health: 'invalid', cooldownUntil: NOW + 150_000 });
    expect(describeCooldownNote(cooling, NOW)).toEqual({ kind: 'cooling', minutes: 2, seconds: 30 });
    const served = credential({ state: 'invalid', health: 'invalid', cooldownUntil: NOW - 1 });
    expect(describeCooldownNote(served, NOW)).toEqual({ kind: 'awaitingRecheck' });
    expect(describeCooldownNote(credential(), NOW)).toBeNull();
    expect(describeCooldownNote(credential({ state: 'disabled', enabled: false }), NOW)).toBeNull();
  });

  it('swaps one row for the fresher copy and keeps the order (lesson L-14)', () => {
    const rows = [credential({ id: 'a' }), credential({ id: 'b' }), credential({ id: 'c' })];
    const tested = credential({ id: 'b', state: 'invalid', health: 'invalid' });
    const next = replaceCredential(rows, tested);
    expect(next.map((row) => row.id)).toEqual(['a', 'b', 'c']);
    expect(next[1]?.state).toBe('invalid');
    expect(rows[1]?.state).toBe('available');
  });

  it('tests every key that is not switched off', () => {
    const rows = [
      credential({ id: 'a' }),
      credential({ id: 'b', state: 'disabled', enabled: false }),
      credential({ id: 'c', state: 'invalid' }),
    ];
    expect(testableCredentialIds(rows)).toEqual(['a', 'c']);
  });

  it('splits the ids of a test-all run into batches of at most 25', () => {
    const ids = Array.from({ length: 60 }, (_, index) => `k${index}`);
    const batches = chunkIds(ids, 25);
    expect(batches.map((batch) => batch.length)).toEqual([25, 25, 10]);
    expect(batches.flat()).toEqual(ids);
    expect(chunkIds([], 25)).toEqual([]);
  });

  it('counts the lines a pasted list will send, skipping blanks and comments', () => {
    expect(countKeyLines('sk-1\n\n# note\r\nsk-2\r\n  \nsk-3')).toBe(3);
    expect(countKeyLines('')).toBe(0);
  });
});

describe('upstream ordering', () => {
  const a = provider({ id: 'a', capabilityId: 'tts', position: 1 });
  const b = provider({ id: 'b', capabilityId: 'ai_image', position: 1 });
  const c = provider({ id: 'c', capabilityId: 'ai_image', position: 0 });

  it('orders by capability, then by failover position', () => {
    expect(sortProviders([a, b, c]).map((row) => row.id)).toEqual(['c', 'b', 'a']);
  });

  it('filters by capability and keeps everything for "all"', () => {
    expect(filterProviders([a, b, c], 'ai_image').map((row) => row.id)).toEqual(['c', 'b']);
    expect(filterProviders([a, b, c], 'all')).toHaveLength(3);
  });

  it('gives the position to PATCH for a move, and none at the ends', () => {
    expect(reorderTarget([b, c], 'b', -1)).toBe(0);
    expect(reorderTarget([b, c], 'c', 1)).toBe(1);
    expect(reorderTarget([b, c], 'c', -1)).toBeNull();
    expect(reorderTarget([b, c], 'b', 1)).toBeNull();
    expect(reorderTarget([b, c], 'missing', 1)).toBeNull();
  });
});

describe('preset-driven form logic (spec 5.6)', () => {
  it('starts every field at its default, or at the stored value when editing', () => {
    expect(initialParamValues(TTS_PRESET)).toEqual({ resourceId: 'seed-tts-2.0', defaultVoice: '' });
    expect(initialParamValues(TTS_PRESET, { resourceId: 'seed-tts-1.0' }).resourceId).toBe(
      'seed-tts-1.0',
    );
  });

  it('shows the custom-model fields only while the model choice is "custom"', () => {
    const [model, customModel, customProfile] = VIDEO_PRESET.params;
    const stock = { defaultModel: 'doubao-seedance-2-0-260128' };
    const custom = { defaultModel: 'custom' };
    expect(isParamVisible(model!, VIDEO_PRESET.params, stock)).toBe(true);
    expect(isParamVisible(customModel!, VIDEO_PRESET.params, stock)).toBe(false);
    expect(isParamVisible(customProfile!, VIDEO_PRESET.params, stock)).toBe(false);
    expect(isParamVisible(customModel!, VIDEO_PRESET.params, custom)).toBe(true);
    expect(isParamVisible(customProfile!, VIDEO_PRESET.params, custom)).toBe(true);
  });

  it('requires the custom model id once "custom" is chosen, and checks its format', () => {
    const values = { defaultModel: 'custom', customModel: '', customProfile: 'text_only' };
    expect(validateParamValues(VIDEO_PRESET, values)).toEqual({ customModel: 'required' });
    expect(
      validateParamValues(VIDEO_PRESET, { ...values, customModel: 'bad id!' }),
    ).toEqual({ customModel: 'format' });
    expect(
      validateParamValues(VIDEO_PRESET, { ...values, customModel: 'ep-2026-abc' }),
    ).toEqual({});
  });

  it('rejects a resource id outside the preset choices', () => {
    expect(validateParamValues(TTS_PRESET, { resourceId: 'seed-tts-9', defaultVoice: '' })).toEqual({
      resourceId: 'choice',
    });
    expect(validateParamValues(TTS_PRESET, { resourceId: 'seed-tts-1.0', defaultVoice: '' })).toEqual(
      {},
    );
  });

  it('sends only visible, non-empty fields', () => {
    expect(
      collectParams(VIDEO_PRESET, {
        defaultModel: 'doubao-seedance-2-0-260128',
        customModel: 'left-over',
        customProfile: 'text_only',
      }),
    ).toEqual({ defaultModel: 'doubao-seedance-2-0-260128' });
    expect(
      collectParams(VIDEO_PRESET, {
        defaultModel: 'custom',
        customModel: 'ep-1',
        customProfile: 'first_frame',
      }),
    ).toEqual({ defaultModel: 'custom', customModel: 'ep-1', customProfile: 'first_frame' });
  });
});

describe('jobs, assets and numbers', () => {
  it('lets only a queued or running job be cancelled', () => {
    expect(isJobLive('queued')).toBe(true);
    expect(isJobLive('running')).toBe(true);
    for (const status of ['succeeded', 'failed', 'expired', 'cancelled'] as const) {
      expect(isJobLive(status), status).toBe(false);
      expect(isJobTerminal(status), status).toBe(true);
    }
  });

  it('measures a running job to now and a finished one to its end, never negative', () => {
    expect(jobElapsedMs(job(), NOW)).toBe(90_000);
    expect(jobElapsedMs(job({ finishedAt: NOW - 60_000 }), NOW)).toBe(30_000);
    expect(jobElapsedMs(job({ createdAt: NOW + 5000 }), NOW)).toBe(0);
  });

  it('writes durations and sizes without a dictionary', () => {
    expect(formatElapsed(45_000)).toBe('45s');
    expect(formatElapsed(200_000)).toBe('3m 20s');
    expect(formatElapsed(7_500_000)).toBe('2h 5m');
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatBytes(512)).toBe('512 B');
  });

  it('describes a future instant in its largest whole unit', () => {
    expect(describeTimeUntil(NOW + 30_000, NOW)).toEqual({ kind: 'now' });
    expect(describeTimeUntil(NOW + 12 * 60_000, NOW)).toEqual({ kind: 'minutes', value: 12 });
    expect(describeTimeUntil(NOW + 5 * 3_600_000, NOW)).toEqual({ kind: 'hours', value: 5 });
    expect(describeTimeUntil(NOW + 49 * 3_600_000, NOW)).toEqual({ kind: 'days', value: 2 });
  });

  it('accepts a daily limit only as a non-negative whole number', () => {
    expect(parseDailyLimit('0')).toBe(0);
    expect(parseDailyLimit(' 25 ')).toBe(25);
    for (const bad of ['', '-1', '1.5', 'abc', '1e3', '9999999999']) {
      expect(parseDailyLimit(bad), bad).toBeNull();
    }
  });

  it('lets only http(s) addresses through to an image or audio element', () => {
    expect(toSafeHttpUrl('https://images.unsplash.com/a.jpg')).toBe('https://images.unsplash.com/a.jpg');
    expect(toSafeHttpUrl('http://example.com/x')).toBe('http://example.com/x');
    expect(toSafeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(toSafeHttpUrl('data:text/html;base64,AAAA')).toBeNull();
    expect(toSafeHttpUrl('not a url')).toBeNull();
    expect(toSafeHttpUrl(42)).toBeNull();
  });

  it('describes the first three search hits defensively', () => {
    const items = [
      { id: '1', name: 'Rain', previewUrl: 'https://cdn.example/r.mp3', thumbUrl: 'javascript:x' },
      { id: '2', description: 'A lake', thumbUrl: 'https://cdn.example/l.jpg' },
      { id: '3' },
      { id: '4', name: 'dropped' },
    ];
    const described = describePreviewItems(items);
    expect(described).toHaveLength(3);
    expect(described[0]).toEqual({
      id: '1',
      title: 'Rain',
      thumbUrl: null,
      previewUrl: 'https://cdn.example/r.mp3',
    });
    expect(described[1]?.title).toBe('A lake');
    expect(describePreviewItem({}).title).toBe('');
  });

  it('gives every timeline a distinct, stable identity', () => {
    const keys = [
      activitySourceKey({ endpoint: 'provider', providerId: 'p1' }),
      activitySourceKey({ endpoint: 'capability', capabilityId: 'tts' }),
      activitySourceKey({ endpoint: 'capability', capabilityId: 'tts', providerId: 'p1' }),
      activitySourceKey({ endpoint: 'capability', capabilityId: 'tts', isCapabilityLevelOnly: true }),
      activitySourceKey({ endpoint: 'capability', capabilityId: 'ai_image' }),
    ];
    expect(new Set(keys).size).toBe(keys.length);
    expect(activitySourceKey({ endpoint: 'capability', capabilityId: 'tts' })).toBe(
      activitySourceKey({ endpoint: 'capability', capabilityId: 'tts', providerId: undefined }),
    );
  });

  it('lets "capability-level only" win over an upstream id', () => {
    expect(
      activitySourceKey({
        endpoint: 'capability',
        capabilityId: 'tts',
        providerId: 'p1',
        isCapabilityLevelOnly: true,
      }),
    ).toBe(activitySourceKey({ endpoint: 'capability', capabilityId: 'tts', isCapabilityLevelOnly: true }));
  });

  it('names the actor of an event from its token', () => {
    expect(describeActor('system:traffic')).toBe('traffic');
    expect(describeActor('system:probe')).toBe('probe');
    expect(describeActor('system:scheduler')).toBe('scheduler');
    expect(describeActor('system:alerts')).toBe('alerts');
    expect(describeActor('user:abc')).toBe('user');
    expect(describeActor('???')).toBe('unknown');
  });
});

describe('live test rules (spec 5.10)', () => {
  it('bills exactly image, video and speech', () => {
    expect(['ai_image', 'ai_video', 'tts'].every((id) => isBilledCapability(id as 'tts'))).toBe(true);
    expect(
      ['image_search', 'video_search', 'audio_search'].some((id) => isBilledCapability(id as 'tts')),
    ).toBe(false);
  });

  it('lets a billed sample run only after the confirmation, and a free one always', () => {
    expect(canRunLiveTest('ai_image', false)).toBe(false);
    expect(canRunLiveTest('ai_image', true)).toBe(true);
    expect(canRunLiveTest('image_search', false)).toBe(true);
  });

  it('sends confirmBilled only for a confirmed billed sample, and a key only when one is picked', () => {
    expect(buildLiveTestRequest('ai_image', '', true)).toEqual({ confirmBilled: true });
    expect(buildLiveTestRequest('ai_image', 'cred-1', false)).toEqual({ credentialId: 'cred-1' });
    expect(buildLiveTestRequest('image_search', '', true)).toEqual({});
  });

  it('colours the seven probe outcomes: green only for ok, grey when it cannot decide', () => {
    expect(probeTone('ok')).toBe('success');
    expect(probeTone('invalid_credentials')).toBe('danger');
    expect(probeTone('not_entitled')).toBe('warning');
    expect(probeTone('rate_limited')).toBe('warning');
    expect(probeTone('unreachable')).toBe('danger');
    expect(probeTone('upstream_error')).toBe('danger');
    expect(probeTone('unverifiable')).toBe('neutral');
  });
});
