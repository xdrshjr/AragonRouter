/**
 * W3-6 e (D-36 subset): three interaction fixes of the capability console, pinned as pure
 * decisions because the console suite renders to static markup and cannot click.
 */

import { describe, expect, it } from 'vitest';
import {
  canConfirmPurge,
  canRunLiveTest,
  firstCapabilityNeedingAttention,
} from '@/components/console/capabilities/capability-state';
import {
  INITIAL_LIVE_TEST_FORM,
  reduceLiveTestForm,
} from '@/components/console/capabilities/live-test-form';
import type { CapabilityAdminDto } from '@/components/console/capability-types';
import { CAPABILITY_IDS } from '@/components/console/capability-types';

type State = CapabilityAdminDto['readiness']['state'];

function capability(id: CapabilityAdminDto['id'], readiness: State) {
  return { id, readiness: { state: readiness } } as unknown as CapabilityAdminDto;
}

describe('the billing tick of the live test does not outlive its run', () => {
  it('asks again for the tick after a billed run finished', () => {
    let form = reduceLiveTestForm(INITIAL_LIVE_TEST_FORM, { type: 'confirm', value: true });
    expect(canRunLiveTest('ai_image', form.hasConfirmedBilling)).toBe(true);

    form = reduceLiveTestForm(form, { type: 'finished' });

    expect(canRunLiveTest('ai_image', form.hasConfirmedBilling)).toBe(false);
  });

  it('keeps the chosen key across a finished run so the next run can reuse it', () => {
    let form = reduceLiveTestForm(INITIAL_LIVE_TEST_FORM, { type: 'credential', id: 'cred-7' });
    form = reduceLiveTestForm(form, { type: 'confirm', value: true });

    form = reduceLiveTestForm(form, { type: 'finished' });

    expect(form.credentialId).toBe('cred-7');
  });

  it('forgets the key and the tick when another upstream is opened', () => {
    let form = reduceLiveTestForm(INITIAL_LIVE_TEST_FORM, { type: 'credential', id: 'cred-7' });
    form = reduceLiveTestForm(form, { type: 'confirm', value: true });

    expect(reduceLiveTestForm(form, { type: 'reset' })).toEqual(INITIAL_LIVE_TEST_FORM);
  });
});

describe('the purge confirmation waits for its preview', () => {
  const preview = { softDeleted: 2, rowsRemoved: 1, filesRemoved: 1, bytesFreed: 10 };

  it('cannot be confirmed while the dry run is still loading or failed', () => {
    expect(canConfirmPurge(null)).toBe(false);
  });

  it('can be confirmed once the dry run answered', () => {
    expect(canConfirmPurge(preview)).toBe(true);
  });
});

describe('the activity tab opens on the first capability that needs attention', () => {
  const all = (readiness: State) =>
    CAPABILITY_IDS.map((id) => capability(id, readiness));

  it('picks the first capability that is not ready', () => {
    const list = all('ready');
    list[2] = capability(CAPABILITY_IDS[2]!, 'no_credential');
    list[4] = capability(CAPABILITY_IDS[4]!, 'down');
    expect(firstCapabilityNeedingAttention(list)).toBe(CAPABILITY_IDS[2]);
  });

  it('falls back to the first capability when everything is ready', () => {
    expect(firstCapabilityNeedingAttention(all('ready'))).toBe(CAPABILITY_IDS[0]);
  });

  it('falls back to the first capability while the list has not loaded', () => {
    expect(firstCapabilityNeedingAttention([])).toBe(CAPABILITY_IDS[0]);
  });

  it('does not treat a capability the admin switched off as needing attention', () => {
    const list = all('ready');
    list[1] = capability(CAPABILITY_IDS[1]!, 'off');
    list[3] = capability(CAPABILITY_IDS[3]!, 'degraded');
    expect(firstCapabilityNeedingAttention(list)).toBe(CAPABILITY_IDS[3]);
  });
});
