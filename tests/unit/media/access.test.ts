import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { queryAll } from '@/lib/db';
import {
  DENIAL_SPECS,
  authorizeCapabilityAccess,
  beginJobSubmission,
  mediaDenial,
  resetAccessStateForTests,
  type AccessVerdict,
  type DenialSpec,
} from '@/lib/media/access';
import {
  ensureCapabilityCatalog,
  setCapabilityDefaultLimit,
  setCapabilityEnabled,
  setCapabilityGrant,
} from '@/lib/media/catalog';
import { MEDIA_ERROR_STATUS } from '@/lib/media/errors';
import {
  DAY_MS,
  dayStartOf,
  getQuotaView,
  releaseQuota,
  secondsUntilQuotaReset,
  setQuotaOverride,
} from '@/lib/media/quota';
import { quotaUnitsFor } from '@/lib/media/registry';
import { MEDIA_ERROR_CODES, type CapabilityId, type DenialReason } from '@/lib/media/types';
import { prepareTestEnv, useDefaultMediaQuota } from '../test-helpers';
import {
  NOW,
  adminCaller,
  makeCapabilityReady,
  memberCaller,
  memberKeyCaller,
  seedCredential,
  seedJob,
  seedProvider,
  systemKeyCaller,
} from './caller-fixtures';

type Admitted = Extract<AccessVerdict, { ok: true }>;

function ask(
  caller = memberCaller(),
  capabilityId: CapabilityId = 'ai_image',
  units = 1,
  now: number = NOW,
): AccessVerdict {
  return authorizeCapabilityAccess(caller, capabilityId, { units, now });
}

function admitted(verdict: AccessVerdict): Admitted {
  if (!verdict.ok) throw new Error(`expected an admission, got ${verdict.reason}`);
  return verdict;
}

function reasonOf(verdict: AccessVerdict): string {
  return verdict.ok ? 'ok' : verdict.reason;
}

interface LogRow {
  protocol: string;
  path: string;
  status: number;
  error: string | null;
  capability: string | null;
  user_id: string | null;
  api_key_id: string | null;
  latency_ms: number;
  input_tokens: number | null;
  output_tokens: number | null;
  model: string | null;
  upstream: string | null;
}

function readLogs(): LogRow[] {
  return queryAll<LogRow>(
    `SELECT protocol, path, status, error, capability, user_id, api_key_id, latency_ms,
            input_tokens, output_tokens, model, upstream
       FROM request_logs ORDER BY created_at, id`,
  );
}

function quotaRows(): number {
  const rows = queryAll<{ total: number }>('SELECT COUNT(*) AS total FROM capability_quotas');
  return Number(rows[0]?.total ?? 0);
}

function usedBy(caller = memberCaller(), capabilityId: CapabilityId = 'ai_image'): number {
  return getQuotaView(caller, capabilityId, NOW).used;
}

beforeEach(() => {
  prepareTestEnv();
  process.env.MEDIA_MAX_INFLIGHT_PER_CALLER = '2';
  process.env.MEDIA_MAX_LIVE_JOBS_PER_CALLER = '3';
  resetAccessStateForTests();
  ensureCapabilityCatalog();
  useDefaultMediaQuota();
  for (const id of ['ai_image', 'ai_video', 'tts', 'image_search'] as const) {
    makeCapabilityReady(id);
  }
});

afterEach(() => {
  resetAccessStateForTests();
  delete process.env.MEDIA_MAX_INFLIGHT_PER_CALLER;
  delete process.env.MEDIA_MAX_LIVE_JOBS_PER_CALLER;
});

/* ------------------------------------------------------------------ *
 * AC-5: the denial table
 * ------------------------------------------------------------------ */

const DOCUMENTED = {
  capability_disabled: { status: 403, code: 'capability_disabled' },
  tier_denied: { status: 403, code: 'tier_denied' },
  not_configured: { status: 503, code: 'capability_not_configured' },
  too_many_inflight: { status: 429, code: 'too_many_inflight', retryAfterSeconds: 2 },
  too_many_jobs: { status: 429, code: 'too_many_jobs', retryAfterSeconds: 5 },
  quota_exceeded: { status: 429, code: 'quota_exceeded' },
} satisfies Record<DenialReason, DenialSpec>;

describe('DENIAL_SPECS', () => {
  it.each(Object.entries(DOCUMENTED))('answers %s as documented', (reason, spec) => {
    expect(DENIAL_SPECS[reason as DenialReason]).toEqual(spec);
  });

  it('has a row for every denial reason and no other', () => {
    expect(Object.keys(DENIAL_SPECS).sort()).toEqual(Object.keys(DOCUMENTED).sort());
  });

  it('only uses documented error codes with the status the §7.5 table gives them', () => {
    for (const { status, code } of Object.values(DENIAL_SPECS)) {
      expect(MEDIA_ERROR_CODES).toContain(code);
      expect(MEDIA_ERROR_STATUS[code]).toBe(status);
    }
  });

  it('serves the same answer through mediaDenial, letting a verdict retry hint win', () => {
    for (const reason of Object.keys(DOCUMENTED) as DenialReason[]) {
      expect(mediaDenial(reason)).toEqual(DENIAL_SPECS[reason]);
    }
    expect(mediaDenial('quota_exceeded', 3_600)).toEqual({
      status: 429,
      code: 'quota_exceeded',
      retryAfterSeconds: 3_600,
    });
    expect(mediaDenial('too_many_inflight', 9).retryAfterSeconds).toBe(9);
  });

  it('is what authorizeCapabilityAccess refuses with, reason for reason', () => {
    setCapabilityEnabled('tts', false, 'admin', NOW);
    setCapabilityGrant('ai_video', 'standard', false, 'admin', NOW);
    setCapabilityDefaultLimit('image_search', 1, 'admin', NOW);
    const asUser = (userId: string, tier: 'standard' | 'premium' = 'standard') =>
      memberCaller({ userId, tier, key: `user:${userId}` });
    const busy = asUser('user-busy');
    ask(busy);
    ask(busy);
    const jobHolder = asUser('user-jobs', 'premium');
    for (let index = 0; index < 3; index += 1) ask(jobHolder, 'ai_video');
    const spender = asUser('user-spender');
    ask(spender, 'image_search');

    const refusals: Record<DenialReason, AccessVerdict> = {
      capability_disabled: ask(asUser('user-a'), 'tts'),
      tier_denied: ask(asUser('user-b'), 'ai_video'),
      not_configured: ask(asUser('user-c'), 'audio_search'),
      too_many_inflight: ask(busy),
      too_many_jobs: ask(jobHolder, 'ai_video'),
      quota_exceeded: ask(spender, 'image_search'),
    };
    for (const [reason, verdict] of Object.entries(refusals)) {
      expect(reasonOf(verdict)).toBe(reason);
      if (!verdict.ok) {
        const { status, code } = mediaDenial(verdict.reason, verdict.retryAfterSeconds);
        expect(status).toBe(MEDIA_ERROR_STATUS[code]);
        expect(code).toBe(DOCUMENTED[verdict.reason].code);
      }
    }
  });
});

describe('a refusal hands out nothing', () => {
  it('carries no release function and no reservation', () => {
    setCapabilityEnabled('ai_image', false, 'admin', NOW);
    const verdict = ask();
    expect(verdict).toEqual({ ok: false, reason: 'capability_disabled' });
    expect(verdict).not.toHaveProperty('release');
  });
});

/* ------------------------------------------------------------------ *
 * Steps 1-3
 * ------------------------------------------------------------------ */

describe('step 1: the capability must be on', () => {
  it('refuses with capability_disabled, writes no audit row and reserves nothing', () => {
    setCapabilityEnabled('ai_image', false, 'admin', NOW);
    expect(ask()).toEqual({ ok: false, reason: 'capability_disabled' });
    expect(readLogs()).toEqual([]);
    expect(quotaRows()).toBe(0);
  });

  it('refuses everybody alike, administrators and system keys included', () => {
    setCapabilityEnabled('ai_image', false, 'admin', NOW);
    expect(reasonOf(ask(adminCaller()))).toBe('capability_disabled');
    expect(reasonOf(ask(systemKeyCaller()))).toBe('capability_disabled');
  });
});

describe('step 2: the tier gate', () => {
  beforeEach(() => {
    setCapabilityGrant('ai_image', 'standard', false, 'admin', NOW);
  });

  it('refuses a denied tier with tier_denied and writes exactly one audit row', () => {
    const caller = memberCaller({ userId: 'user-7', key: 'user:user-7' });
    expect(ask(caller)).toEqual({ ok: false, reason: 'tier_denied' });
    expect(readLogs()).toEqual([
      {
        protocol: 'media',
        path: '/api/v1/media/images/generations',
        status: 403,
        error: 'tier_denied',
        capability: 'ai_image',
        user_id: 'user-7',
        api_key_id: null,
        latency_ms: 0,
        input_tokens: null,
        output_tokens: null,
        model: null,
        upstream: null,
      },
    ]);
  });

  it('writes one row per refused request, naming the key when a key was used', () => {
    ask(memberKeyCaller());
    ask(memberKeyCaller());
    const rows = readLogs();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ user_id: 'user-1', api_key_id: 'key-member-1' });
  });

  it('files the audit row under the path the route passes', () => {
    authorizeCapabilityAccess(memberCaller(), 'ai_image', {
      units: 1,
      now: NOW,
      path: '/api/v1/media/images/generations?x=1',
    });
    expect(readLogs()[0]?.path).toBe('/api/v1/media/images/generations?x=1');
  });

  it('consumes no quota and no slot', () => {
    ask();
    ask();
    ask();
    expect(quotaRows()).toBe(0);
    setCapabilityGrant('ai_image', 'standard', true, 'admin', NOW);
    expect(reasonOf(ask())).toBe('ok');
    expect(reasonOf(ask())).toBe('ok');
  });

  it('lets the other tiers through', () => {
    expect(reasonOf(ask(memberCaller({ tier: 'premium' })))).toBe('ok');
    expect(reasonOf(ask(memberCaller({ tier: 'basic', key: 'user:other' })))).toBe('ok');
    expect(readLogs()).toEqual([]);
  });

  it('judges a restricted caller without a tier as the lowest tier', () => {
    setCapabilityGrant('ai_image', 'standard', true, 'admin', NOW);
    setCapabilityGrant('ai_image', 'basic', false, 'admin', NOW);
    expect(reasonOf(ask(memberCaller({ tier: null })))).toBe('tier_denied');
  });

  it('exempts a system-level key and an administrator, and audits neither', () => {
    for (const tier of ['basic', 'standard', 'premium'] as const) {
      setCapabilityGrant('ai_image', tier, false, 'admin', NOW);
    }
    const system = admitted(ask(systemKeyCaller()));
    const admin = admitted(ask(adminCaller()));
    system.release();
    admin.release();
    expect(readLogs()).toEqual([]);
  });

  it('reads the unscoped flag, not the tier, to exempt a caller', () => {
    const unscopedWithTier = memberCaller({ isUnscoped: true, tier: 'standard' });
    expect(reasonOf(ask(unscopedWithTier))).toBe('ok');
    const scopedWithoutFlag = memberCaller({ isUnscoped: false, tier: 'standard' });
    expect(reasonOf(ask(scopedWithoutFlag))).toBe('tier_denied');
  });

  it('leaves a capability with no grant row open to every tier', () => {
    expect(reasonOf(ask(memberCaller(), 'tts'))).toBe('ok');
  });
});

describe('step 3: readiness (AC-5, AC-28)', () => {
  it('refuses a capability with no upstream as not_configured, without an audit row', () => {
    expect(ask(memberCaller(), 'audio_search')).toEqual({ ok: false, reason: 'not_configured' });
    expect(readLogs()).toEqual([]);
    expect(quotaRows()).toBe(0);
  });

  it('refuses when every credential is bad and still cooling (down)', () => {
    const provider = seedProvider('audio_search');
    seedCredential(provider, { health: 'invalid', cooldownUntil: NOW + 1 });
    expect(reasonOf(ask(memberCaller(), 'audio_search'))).toBe('not_configured');
  });

  it('lets a request through once the cooldown has passed so it can observe the key (RV-2)', () => {
    const provider = seedProvider('audio_search');
    seedCredential(provider, { health: 'exhausted', cooldownUntil: NOW });
    const verdict = ask(memberCaller(), 'audio_search');
    expect(reasonOf(verdict)).toBe('ok');
  });

  it('flips from refusing to admitting exactly when the cooldown ends', () => {
    const provider = seedProvider('audio_search');
    seedCredential(provider, { health: 'invalid', cooldownUntil: NOW + 10_000 });
    expect(reasonOf(ask(memberCaller(), 'audio_search', 1, NOW))).toBe('not_configured');
    expect(reasonOf(ask(memberCaller(), 'audio_search', 1, NOW + 9_999))).toBe('not_configured');
    expect(reasonOf(ask(memberCaller(), 'audio_search', 1, NOW + 10_000))).toBe('ok');
  });

  it('admits a degraded capability', () => {
    const provider = seedProvider('video_search');
    seedCredential(provider);
    seedCredential(provider, { health: 'invalid', cooldownUntil: NOW + 60_000 });
    expect(reasonOf(ask(memberCaller(), 'video_search'))).toBe('ok');
  });

  it('refuses a capability whose only credential is disabled', () => {
    seedCredential(seedProvider('video_search'), { enabled: false });
    expect(reasonOf(ask(memberCaller(), 'video_search'))).toBe('not_configured');
  });
});

describe('the order of the steps', () => {
  it('reports a disabled capability before a tier refusal, and does not audit it', () => {
    setCapabilityEnabled('ai_image', false, 'admin', NOW);
    setCapabilityGrant('ai_image', 'standard', false, 'admin', NOW);
    expect(reasonOf(ask())).toBe('capability_disabled');
    expect(readLogs()).toEqual([]);
  });

  it('reports a tier refusal before an unconfigured capability', () => {
    setCapabilityGrant('audio_search', 'standard', false, 'admin', NOW);
    expect(reasonOf(ask(memberCaller(), 'audio_search'))).toBe('tier_denied');
    expect(readLogs()).toHaveLength(1);
  });

  it('reports an unconfigured capability before a full concurrency budget', () => {
    ask();
    ask();
    expect(reasonOf(ask(memberCaller(), 'audio_search'))).toBe('not_configured');
  });

  it('reports a full concurrency budget before a spent quota, and spends nothing', () => {
    setCapabilityDefaultLimit('ai_image', 2, 'admin', NOW);
    ask();
    ask();
    const used = usedBy();
    expect(reasonOf(ask())).toBe('too_many_inflight');
    expect(usedBy()).toBe(used);
  });
});

/* ------------------------------------------------------------------ *
 * Step 4: concurrency
 * ------------------------------------------------------------------ */

describe('step 4: image and speech calls in flight', () => {
  it('admits as many calls as the limit and refuses the next with a 2 s retry hint', () => {
    admitted(ask());
    admitted(ask());
    expect(ask()).toEqual({ ok: false, reason: 'too_many_inflight', retryAfterSeconds: 2 });
  });

  it('frees a slot when its holder releases', () => {
    const first = admitted(ask());
    admitted(ask());
    expect(reasonOf(ask())).toBe('too_many_inflight');
    first.release();
    expect(reasonOf(ask())).toBe('ok');
  });

  it('frees the slot once however often release is called (a stream may end twice)', () => {
    const first = admitted(ask());
    admitted(ask());
    first.release();
    first.release();
    first.release();
    admitted(ask());
    expect(reasonOf(ask())).toBe('too_many_inflight');
  });

  it('shares one budget between images and speech for the same caller', () => {
    admitted(ask(memberCaller(), 'ai_image'));
    admitted(ask(memberCaller(), 'tts'));
    expect(reasonOf(ask(memberCaller(), 'tts'))).toBe('too_many_inflight');
    expect(reasonOf(ask(memberCaller(), 'ai_image'))).toBe('too_many_inflight');
  });

  it('keeps callers apart: another account and a system key have their own budget', () => {
    admitted(ask());
    admitted(ask());
    expect(reasonOf(ask())).toBe('too_many_inflight');
    expect(reasonOf(ask(memberCaller({ userId: 'user-2', key: 'user:user-2' })))).toBe('ok');
    expect(reasonOf(ask(systemKeyCaller()))).toBe('ok');
  });

  it('lets a member key and the same member in the console share the account budget', () => {
    admitted(ask(memberCaller()));
    admitted(ask(memberKeyCaller()));
    expect(reasonOf(ask(memberCaller()))).toBe('too_many_inflight');
  });

  it('reads the limit from the environment on every call', () => {
    process.env.MEDIA_MAX_INFLIGHT_PER_CALLER = '1';
    admitted(ask());
    expect(reasonOf(ask())).toBe('too_many_inflight');
    process.env.MEDIA_MAX_INFLIGHT_PER_CALLER = '3';
    admitted(ask());
    admitted(ask());
    expect(reasonOf(ask())).toBe('too_many_inflight');
  });

  it('does not count searches at all', () => {
    for (let index = 0; index < 20; index += 1) {
      expect(reasonOf(ask(memberCaller(), 'image_search'))).toBe('ok');
    }
    expect(reasonOf(ask(memberCaller(), 'image_search'))).toBe('ok');
    expect(reasonOf(ask())).toBe('ok');
  });

  it('gives searches a release that does nothing harmful', () => {
    const search = admitted(ask(memberCaller(), 'image_search'));
    admitted(ask());
    search.release();
    search.release();
    admitted(ask());
    expect(reasonOf(ask())).toBe('too_many_inflight');
  });

  it('exempts nobody from the concurrency limit, administrators included', () => {
    admitted(ask(adminCaller()));
    admitted(ask(adminCaller()));
    expect(reasonOf(ask(adminCaller()))).toBe('too_many_inflight');
  });
});

describe('step 4: active video jobs (RV-6)', () => {
  it('admits exactly MAX of MAX + 2 simultaneous submissions that hold their mark', () => {
    const verdicts = Array.from({ length: 5 }, () => ask(memberCaller(), 'ai_video'));
    expect(verdicts.filter((verdict) => verdict.ok)).toHaveLength(3);
    const refused = verdicts.filter((verdict) => !verdict.ok);
    expect(refused).toHaveLength(2);
    expect(refused[0]).toEqual({ ok: false, reason: 'too_many_jobs', retryAfterSeconds: 5 });
  });

  it('admits again as soon as one submission finishes and releases its mark', () => {
    const marks = [0, 1, 2].map(() => admitted(ask(memberCaller(), 'ai_video')));
    expect(reasonOf(ask(memberCaller(), 'ai_video'))).toBe('too_many_jobs');
    marks[0]?.release();
    expect(reasonOf(ask(memberCaller(), 'ai_video'))).toBe('ok');
    expect(reasonOf(ask(memberCaller(), 'ai_video'))).toBe('too_many_jobs');
  });

  it('counts the jobs already queued or running in the database', () => {
    const provider = seedProvider('ai_video');
    seedJob(provider, { userId: 'user-1', status: 'queued' });
    seedJob(provider, { userId: 'user-1', status: 'running' });
    expect(reasonOf(ask(memberCaller(), 'ai_video'))).toBe('ok');
    expect(reasonOf(ask(memberCaller(), 'ai_video'))).toBe('too_many_jobs');
  });

  it('does not count jobs that already ended', () => {
    const provider = seedProvider('ai_video');
    for (const status of ['succeeded', 'failed', 'expired', 'cancelled']) {
      seedJob(provider, { userId: 'user-1', status });
    }
    for (let index = 0; index < 3; index += 1) admitted(ask(memberCaller(), 'ai_video'));
    expect(reasonOf(ask(memberCaller(), 'ai_video'))).toBe('too_many_jobs');
  });

  it('adds the database count and the marks of submissions still in flight', () => {
    const provider = seedProvider('ai_video');
    seedJob(provider, { userId: 'user-1' });
    seedJob(provider, { userId: 'user-1' });
    admitted(ask(memberCaller(), 'ai_video'));
    expect(reasonOf(ask(memberCaller(), 'ai_video'))).toBe('too_many_jobs');
  });

  it('does not count another account\'s jobs', () => {
    const provider = seedProvider('ai_video');
    for (let index = 0; index < 5; index += 1) seedJob(provider, { userId: 'user-2' });
    expect(reasonOf(ask(memberCaller(), 'ai_video'))).toBe('ok');
  });

  it('counts a system-level key\'s jobs by the key, not by an account', () => {
    const provider = seedProvider('ai_video');
    for (let index = 0; index < 3; index += 1) {
      seedJob(provider, { userId: null, apiKeyId: 'key-system-1' });
    }
    seedJob(provider, { userId: null, apiKeyId: 'key-system-2' });
    expect(reasonOf(ask(systemKeyCaller('key-system-1'), 'ai_video'))).toBe('too_many_jobs');
    expect(reasonOf(ask(systemKeyCaller('key-system-2'), 'ai_video'))).toBe('ok');
    expect(reasonOf(ask(systemKeyCaller('key-system-3'), 'ai_video'))).toBe('ok');
  });

  it('counts an account\'s jobs whichever key submitted them', () => {
    const provider = seedProvider('ai_video');
    for (const apiKeyId of ['key-a', 'key-b', null]) {
      seedJob(provider, { userId: 'user-1', apiKeyId });
    }
    expect(reasonOf(ask(memberKeyCaller(), 'ai_video'))).toBe('too_many_jobs');
  });

  it('holds the mark for the caller who submitted, not for the capability', () => {
    for (let index = 0; index < 3; index += 1) admitted(ask(memberCaller(), 'ai_video'));
    expect(reasonOf(ask(memberCaller({ userId: 'user-2', key: 'user:user-2' }), 'ai_video'))).toBe(
      'ok',
    );
    expect(reasonOf(ask(memberCaller(), 'ai_image'))).toBe('ok');
  });

  it('exposes the submission mark for a path that bypasses the verdict', () => {
    const marks = [0, 1, 2].map(() => beginJobSubmission(memberCaller()));
    expect(reasonOf(ask(memberCaller(), 'ai_video'))).toBe('too_many_jobs');
    marks[0]?.();
    marks[0]?.();
    expect(reasonOf(ask(memberCaller(), 'ai_video'))).toBe('ok');
    expect(reasonOf(ask(memberCaller(), 'ai_video'))).toBe('too_many_jobs');
  });
});

/* ------------------------------------------------------------------ *
 * Step 5: quota
 * ------------------------------------------------------------------ */

describe('step 5: the daily quota', () => {
  it('admits up to the limit and then refuses until the next UTC midnight', () => {
    setCapabilityDefaultLimit('image_search', 2, 'admin', NOW);
    admitted(ask(memberCaller(), 'image_search'));
    admitted(ask(memberCaller(), 'image_search'));
    const refused = ask(memberCaller(), 'image_search');
    expect(refused).toEqual({
      ok: false,
      reason: 'quota_exceeded',
      retryAfterSeconds: secondsUntilQuotaReset(NOW),
    });
    expect(reasonOf(ask(memberCaller(), 'image_search', 1, NOW + DAY_MS))).toBe('ok');
  });

  it('hands back the reservation that releaseQuota can undo', () => {
    const verdict = admitted(ask(memberCaller(), 'ai_image', 3));
    expect(verdict.reservation).toMatchObject({
      capabilityId: 'ai_image',
      units: 3,
      day: dayStartOf(NOW),
      scope: { scopeType: 'user', scopeId: 'user-1' },
    });
    expect(usedBy()).toBe(3);
    if (verdict.reservation) releaseQuota(verdict.reservation);
    expect(usedBy()).toBe(0);
  });

  it('refuses a batch that does not fit without consuming anything', () => {
    setCapabilityDefaultLimit('ai_image', 2, 'admin', NOW);
    expect(reasonOf(ask(memberCaller(), 'ai_image', 3))).toBe('quota_exceeded');
    expect(usedBy()).toBe(0);
    admitted(ask(memberCaller(), 'ai_image', 2));
    expect(usedBy()).toBe(2);
  });

  it('counts a speech request in thousands of characters', () => {
    setCapabilityDefaultLimit('tts', 3, 'admin', NOW);
    const units = quotaUnitsFor('tts', { text: 'x'.repeat(2_500) });
    expect(units).toBe(3);
    admitted(ask(memberCaller(), 'tts', units));
    expect(reasonOf(ask(memberCaller(), 'tts', 1))).toBe('quota_exceeded');
  });

  it('counts a search as one unit', () => {
    admitted(ask(memberCaller(), 'image_search', quotaUnitsFor('image_search')));
    expect(usedBy(memberCaller(), 'image_search')).toBe(1);
  });

  it('prefers the account\'s override over the default', () => {
    setQuotaOverride({
      scope: { scopeType: 'user', scopeId: 'user-1' },
      capabilityId: 'ai_image',
      dailyLimit: 1,
      actor: 'admin',
    });
    admitted(ask()).release();
    expect(reasonOf(ask())).toBe('quota_exceeded');
    expect(reasonOf(ask(memberCaller({ userId: 'user-2', key: 'user:user-2' })))).toBe('ok');
  });

  it('charges a member key to the account it belongs to', () => {
    setCapabilityDefaultLimit('image_search', 2, 'admin', NOW);
    admitted(ask(memberCaller(), 'image_search'));
    admitted(ask(memberKeyCaller(), 'image_search'));
    expect(reasonOf(ask(memberCaller(), 'image_search'))).toBe('quota_exceeded');
  });

  describe('administrators and system-level keys', () => {
    beforeEach(() => {
      setCapabilityDefaultLimit('image_search', 1, 'admin', NOW);
    });

    it('exempts an administrator: no reservation, no counter, no refusal', () => {
      for (let index = 0; index < 5; index += 1) {
        const verdict = admitted(ask(adminCaller(), 'image_search'));
        expect(verdict.reservation).toBeNull();
      }
      expect(quotaRows()).toBe(0);
    });

    it('does not exempt a system-level key: it is not an administrator (L-1)', () => {
      const key = systemKeyCaller('key-system-1');
      expect(admitted(ask(key, 'image_search')).reservation).not.toBeNull();
      expect(reasonOf(ask(key, 'image_search'))).toBe('quota_exceeded');
      const rows = queryAll<{ scope_type: string; scope_id: string }>(
        'SELECT scope_type, scope_id FROM capability_quotas',
      );
      expect(rows).toEqual([{ scope_type: 'key', scope_id: 'key-system-1' }]);
    });

    it('lets an override of 0 lift the limit of one system-level key', () => {
      setQuotaOverride({
        scope: { scopeType: 'key', scopeId: 'key-system-1' },
        capabilityId: 'image_search',
        dailyLimit: 0,
        actor: 'admin',
      });
      for (let index = 0; index < 5; index += 1) {
        expect(reasonOf(ask(systemKeyCaller('key-system-1'), 'image_search'))).toBe('ok');
      }
      expect(reasonOf(ask(systemKeyCaller('key-system-2'), 'image_search'))).toBe('ok');
      expect(reasonOf(ask(systemKeyCaller('key-system-2'), 'image_search'))).toBe('quota_exceeded');
    });

    it('treats an administrator\'s own key as an administrator', () => {
      const adminKey = { ...adminCaller(), via: 'key' as const, apiKeyId: 'key-admin-1' };
      for (let index = 0; index < 3; index += 1) {
        expect(admitted(ask(adminKey, 'image_search')).reservation).toBeNull();
      }
    });
  });
});

/* ------------------------------------------------------------------ *
 * RV-26 and the rest of "a refusal holds nothing"
 * ------------------------------------------------------------------ */

describe('RV-26: a refusal at step 5 gives the step 4 slot back', () => {
  it('lets the first request after a reset through after three quota refusals', () => {
    setCapabilityDefaultLimit('ai_image', 1, 'admin', NOW);
    admitted(ask()).release();
    for (let index = 0; index < 3; index += 1) {
      expect(reasonOf(ask())).toBe('quota_exceeded');
    }
    const afterReset = ask(memberCaller(), 'ai_image', 1, NOW + DAY_MS);
    expect(reasonOf(afterReset)).toBe('ok');
    expect(reasonOf(ask(memberCaller(), 'ai_image', 1, NOW + DAY_MS))).toBe('quota_exceeded');
  });

  it('gives the video submission mark back too', () => {
    setCapabilityDefaultLimit('ai_video', 1, 'admin', NOW);
    admitted(ask(memberCaller(), 'ai_video')).release();
    for (let index = 0; index < 4; index += 1) {
      expect(reasonOf(ask(memberCaller(), 'ai_video'))).toBe('quota_exceeded');
    }
    setQuotaOverride({
      scope: { scopeType: 'user', scopeId: 'user-1' },
      capabilityId: 'ai_video',
      dailyLimit: 0,
      actor: 'admin',
    });
    for (let index = 0; index < 3; index += 1) {
      expect(reasonOf(ask(memberCaller(), 'ai_video'))).toBe('ok');
    }
    expect(reasonOf(ask(memberCaller(), 'ai_video'))).toBe('too_many_jobs');
  });

  it('still frees the slot when the reservation itself throws', () => {
    for (let index = 0; index < 3; index += 1) {
      expect(() => ask(memberCaller(), 'ai_image', 0)).toThrow(/positive integer/);
    }
    admitted(ask());
    admitted(ask());
    expect(reasonOf(ask())).toBe('too_many_inflight');
  });

  it('consumes no quota when the concurrency step refuses', () => {
    setCapabilityDefaultLimit('ai_image', 10, 'admin', NOW);
    admitted(ask());
    admitted(ask());
    for (let index = 0; index < 4; index += 1) {
      expect(reasonOf(ask())).toBe('too_many_inflight');
    }
    expect(usedBy()).toBe(2);
  });

  it('admits again after the refused calls once the real holders release', () => {
    const first = admitted(ask());
    const second = admitted(ask());
    ask();
    ask();
    first.release();
    second.release();
    admitted(ask());
    admitted(ask());
    expect(reasonOf(ask())).toBe('too_many_inflight');
  });
});

describe('the in-process counters', () => {
  it('forget everything on reset, as a restart would', () => {
    admitted(ask());
    admitted(ask());
    expect(reasonOf(ask())).toBe('too_many_inflight');
    resetAccessStateForTests();
    admitted(ask());
    admitted(ask());
  });

  it('are held on globalThis so a duplicated bundle shares them', () => {
    admitted(ask());
    const holder = globalThis as unknown as Record<symbol, { inflight: Map<string, number> }>;
    const state = holder[Symbol.for('aragon-router.media.concurrency')];
    expect(state?.inflight.get('user:user-1')).toBe(1);
  });
});
