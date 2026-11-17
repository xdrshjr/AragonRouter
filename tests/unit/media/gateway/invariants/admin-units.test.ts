import { describe, expect, it } from 'vitest';
import { runCase } from './harness';
import { assertInvariants } from './invariants';
import { nameOf, type CaseSpec } from './spec';
import { isVerdict, verdictFor, type CapabilityKey, type FailurePoint } from './verdicts';

/**
 * AC-45 / W3-5 a: an administrator is exempt from the daily quota, but a call is still usage.
 * The counter never moves (I2 is "zero" for them) while `capability_units` of the one log row
 * is what the call consumed: the same units as a member's, refunds included. The cells are the
 * member's own verdicts; only the quota counter differs.
 */
const ADMIN_CALLS: ReadonlyArray<readonly [CapabilityKey, FailurePoint]> = [
  ['image', 'ok'],
  ['image', 'dial_all'],
  ['image', 'cut'],
  ['image', 'artifact'],
  ['image', 'planning'],
  ['batch', 'partial'],
  ['batch', 'cut'],
  ['speech', 'ok'],
  ['speech', 'cut'],
  ['video', 'ok'],
  ['video', 'planning'],
  ['video', 'cut'],
  ['search_images', 'dial_all'],
  ['ingest', 'ok'],
  ['ingest', 'artifact'],
];

describe('an administrator is exempt from quota but still counted', () => {
  for (const [capability, failure] of ADMIN_CALLS) {
    const spec: CaseSpec = { capability, failure, egress: 'direct', isAdmin: true };
    it(nameOf(spec), async () => {
      const verdict = verdictFor(capability, failure, 'direct');
      if (!isVerdict(verdict)) throw new Error(`${nameOf(spec)} must be a verdict cell`);
      const observation = await runCase(spec, null);
      expect(observation.isQuotaExempt).toBe(true);
      assertInvariants(observation, verdict);
    });
  }
});
