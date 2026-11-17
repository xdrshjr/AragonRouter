import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetAccessStateForTests } from '@/lib/media/access';
import { ensureCapabilityCatalog, setCapabilityDefaultLimit } from '@/lib/media/catalog';
import { MediaError } from '@/lib/media/errors';
import { admit, type Admission } from '@/lib/media/gateway/admission';
import { getQuotaView } from '@/lib/media/quota';
import type { CapabilityId, MediaCaller } from '@/lib/media/types';
import { prepareTestEnv } from '../../test-helpers';
import { NOW, adminCaller, makeCapabilityReady, memberCaller } from '../caller-fixtures';

/** `admit` is the gateway's door: the units it reports and the slot it takes are what these pin. */

function usedBy(caller: MediaCaller, capabilityId: CapabilityId): number {
  return getQuotaView(caller, capabilityId, Date.now()).used;
}

function refusalOf(attempt: () => Admission): MediaError {
  try {
    attempt();
  } catch (error) {
    if (error instanceof MediaError) return error;
    throw error;
  }
  throw new Error('expected the admission to be refused');
}

beforeEach(() => {
  prepareTestEnv();
  process.env.MEDIA_MAX_INFLIGHT_PER_CALLER = '2';
  resetAccessStateForTests();
  ensureCapabilityCatalog();
  for (const id of ['ai_image', 'tts', 'image_search'] as const) makeCapabilityReady(id);
});

afterEach(() => {
  resetAccessStateForTests();
  delete process.env.MEDIA_MAX_INFLIGHT_PER_CALLER;
});

describe('Admission.consumedUnits (W3-5 a)', () => {
  it('starts at the units the call reserved', () => {
    const admission = admit(memberCaller(), 'ai_image', 3);

    expect(admission.consumedUnits()).toBe(3);
    admission.release();
  });

  it('falls with every refund and agrees with what the quota counter holds', () => {
    const caller = memberCaller();
    const admission = admit(caller, 'ai_image', 4);

    admission.refund(1);
    expect(admission.consumedUnits()).toBe(3);
    expect(usedBy(caller, 'ai_image')).toBe(3);

    admission.refund();
    expect(admission.consumedUnits()).toBe(0);
    expect(usedBy(caller, 'ai_image')).toBe(0);
    admission.release();
  });

  it('never refunds more than was reserved, however often refund is called', () => {
    const admission = admit(memberCaller(), 'ai_image', 3);

    admission.refund(2);
    admission.refund(2);
    admission.refund(5);
    admission.refund();

    expect(admission.consumedUnits()).toBe(0);
    admission.release();
  });

  it('counts an administrator, whose reservation is null, and lets a refund lower it too', () => {
    const admin = adminCaller();
    const admission = admit(admin, 'tts', 2);

    expect(admission.reservation).toBeNull();
    expect(admission.consumedUnits()).toBe(2);
    admission.refund(1);
    expect(admission.consumedUnits()).toBe(1);
    admission.release();
  });

  it('is not changed by releasing the slot', () => {
    const admission = admit(memberCaller(), 'ai_image', 2);

    admission.release();

    expect(admission.consumedUnits()).toBe(2);
  });
});

describe('admit with a slot override (W3-5 c)', () => {
  it('lets a search-class capability take a generate-class slot when asked to', () => {
    process.env.MEDIA_MAX_INFLIGHT_PER_CALLER = '1';
    const caller = memberCaller();
    const holder = admit(caller, 'image_search', 1, { slot: 'generate' });

    const refusal = refusalOf(() => admit(caller, 'ai_image', 1));

    expect(refusal.code).toBe('too_many_inflight');
    holder.release();
    admit(caller, 'ai_image', 1).release();
  });

  it('refuses the override itself when the slots are full, and takes no quota for it', () => {
    process.env.MEDIA_MAX_INFLIGHT_PER_CALLER = '1';
    setCapabilityDefaultLimit('image_search', 5, 'admin', NOW);
    const caller = memberCaller();
    const holder = admit(caller, 'ai_image', 1);
    const usedBefore = usedBy(caller, 'image_search');

    const refusal = refusalOf(() => admit(caller, 'image_search', 1, { slot: 'generate' }));

    expect(refusal.code).toBe('too_many_inflight');
    expect(refusal.retryAfterSeconds).toBe(2);
    expect(usedBy(caller, 'image_search')).toBe(usedBefore);
    holder.release();
  });

  it('gives the slot back when the quota refuses the call after the slot was taken', () => {
    process.env.MEDIA_MAX_INFLIGHT_PER_CALLER = '1';
    setCapabilityDefaultLimit('image_search', 1, 'admin', NOW);
    const caller = memberCaller();
    admit(caller, 'image_search', 1, { slot: 'generate' }).release();

    const refusal = refusalOf(() => admit(caller, 'image_search', 1, { slot: 'generate' }));

    expect(refusal.code).toBe('quota_exceeded');
    admit(caller, 'ai_image', 1).release();
  });

  it('keeps a search without the override free of any slot', () => {
    process.env.MEDIA_MAX_INFLIGHT_PER_CALLER = '1';
    const caller = memberCaller();
    const holder = admit(caller, 'ai_image', 1);

    admit(caller, 'image_search', 1).release();

    holder.release();
  });
});
