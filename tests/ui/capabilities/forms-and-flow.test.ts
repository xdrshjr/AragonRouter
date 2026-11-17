/**
 * The form drafts (upstream, credential) and the jump table of the setup checklist: what is
 * validated, what is sent, what is wiped, and where a click on a step leads.
 */

import { describe, expect, it } from 'vitest';
import {
  targetForAction,
  targetForStep,
} from '@/components/console/capabilities/capability-flow';
import {
  buildAddInput,
  buildClearFailedRequest,
  buildUpdatePatch,
  draftFromCredential,
  emptyAddDraft,
  isAddDraftWiped,
  parseExpiryDate,
  toDateInput,
  validateAddDraft,
  validateEditDraft,
} from '@/components/console/capabilities/credential-form';
import {
  applyPreset,
  buildCreatePayload,
  buildUpdatePayload,
  draftFromProvider,
  emptyDraft,
  isDraftValid,
  isPatchEmpty,
  validateDraft,
} from '@/components/console/capabilities/provider-form';
import {
  NOW,
  TTS_PRESET,
  VIDEO_PRESET,
  capability,
  credential,
  provider,
  readiness,
} from './support/fixtures';

describe('new upstream draft', () => {
  it('starts from the preset: its defaults become the form values and its capability sticks', () => {
    const draft = applyPreset(emptyDraft(), TTS_PRESET);
    expect(draft.capabilityId).toBe('tts');
    expect(draft.presetId).toBe('volcano-tts');
    expect(draft.params).toEqual({ resourceId: 'seed-tts-2.0', defaultVoice: '' });
  });

  it('refuses an empty or over-long name, a bad address and out-of-range numbers', () => {
    const base = { ...applyPreset(emptyDraft(), TTS_PRESET), name: 'Speech' };
    expect(isDraftValid(validateDraft(base, TTS_PRESET))).toBe(true);
    expect(validateDraft({ ...base, name: '  ' }, TTS_PRESET).fields.name).toBe('required');
    expect(validateDraft({ ...base, name: 'x'.repeat(65) }, TTS_PRESET).fields.name).toBe('tooLong');
    expect(validateDraft({ ...base, baseUrl: 'ftp://x' }, TTS_PRESET).fields.baseUrl).toBe('invalidUrl');
    expect(validateDraft({ ...base, baseUrl: 'https://proxy.example' }, TTS_PRESET).fields.baseUrl)
      .toBeUndefined();
    expect(validateDraft({ ...base, timeoutSeconds: '0' }, TTS_PRESET).fields.timeoutSeconds).toBe(
      'outOfRange',
    );
    expect(validateDraft({ ...base, timeoutSeconds: '901' }, TTS_PRESET).fields.timeoutSeconds).toBe(
      'outOfRange',
    );
    expect(validateDraft({ ...base, keyMaxAttempts: '11' }, TTS_PRESET).fields.keyMaxAttempts).toBe(
      'outOfRange',
    );
  });

  it('builds the TTS body with the chosen resource id (the resourceId choice)', () => {
    const draft = {
      ...applyPreset(emptyDraft(), TTS_PRESET),
      name: ' Speech ',
      params: { resourceId: 'seed-tts-1.0', defaultVoice: '' },
    };
    expect(buildCreatePayload(draft, TTS_PRESET)).toEqual({
      capabilityId: 'tts',
      preset: 'volcano-tts',
      name: 'Speech',
      params: { resourceId: 'seed-tts-1.0' },
      timeoutMs: 120_000,
      keyStrategy: 'failover',
      keyMaxAttempts: 3,
      enabled: true,
    });
  });

  it('builds the video body with the custom-model fields, and without them for a stock model', () => {
    const custom = {
      ...applyPreset(emptyDraft(), VIDEO_PRESET),
      name: 'Video',
      baseUrl: 'https://ark.example',
      params: { defaultModel: 'custom', customModel: 'ep-1', customProfile: 'first_frame' },
    };
    const payload = buildCreatePayload(custom, VIDEO_PRESET);
    expect(payload.params).toEqual({
      defaultModel: 'custom',
      customModel: 'ep-1',
      customProfile: 'first_frame',
    });
    expect(payload.baseUrl).toBe('https://ark.example');
    const stock = { ...custom, params: { ...custom.params, defaultModel: 'doubao-seedance-2-0-260128' } };
    expect(buildCreatePayload(stock, VIDEO_PRESET).params).toEqual({
      defaultModel: 'doubao-seedance-2-0-260128',
    });
  });

  it('refuses to build a body before a capability is chosen', () => {
    expect(() => buildCreatePayload(emptyDraft(), TTS_PRESET)).toThrow(/no capability/);
  });

  it('sends only what changed on an edit, and nothing when nothing did', () => {
    const stored = provider({ preset: 'volcano-tts', capabilityId: 'tts', params: { resourceId: 'seed-tts-2.0' } });
    const draft = draftFromProvider(stored, TTS_PRESET);
    expect(isPatchEmpty(buildUpdatePayload(stored, draft, TTS_PRESET))).toBe(true);
    const edited = { ...draft, name: 'Renamed', isEnabled: false, timeoutSeconds: '60' };
    expect(buildUpdatePayload(stored, edited, TTS_PRESET)).toEqual({
      name: 'Renamed',
      enabled: false,
      timeoutMs: 60_000,
    });
    const switched = { ...draft, params: { resourceId: 'seed-tts-1.0', defaultVoice: '' } };
    expect(buildUpdatePayload(stored, switched, TTS_PRESET).params).toEqual({
      resourceId: 'seed-tts-1.0',
    });
  });
});

describe('credential forms', () => {
  it('requires a key (single) or some pasted text (paste) before anything is sent', () => {
    expect(validateAddDraft(emptyAddDraft())).toBe('keyRequired');
    expect(validateAddDraft(emptyAddDraft('paste'))).toBe('pasteRequired');
    expect(validateAddDraft({ ...emptyAddDraft(), key: 'sk-secret-key' })).toBeNull();
    expect(validateAddDraft({ ...emptyAddDraft('paste'), pasted: 'sk-1\nsk-2' })).toBeNull();
  });

  it('checks the optional fields of a single key', () => {
    const base = { ...emptyAddDraft(), key: 'sk-secret-key' };
    expect(validateAddDraft({ ...base, label: 'x'.repeat(65) })).toBe('labelTooLong');
    expect(validateAddDraft({ ...base, note: 'x'.repeat(201) })).toBe('noteTooLong');
    expect(validateAddDraft({ ...base, expiresOn: '2026-13-45' })).toBe('expiryInvalid');
    expect(validateAddDraft({ ...base, rpmLimit: '0' })).toBe('rpmInvalid');
    expect(validateAddDraft({ ...base, rpmLimit: '600' })).toBeNull();
  });

  it('builds the single and the paste body the endpoint documents', () => {
    expect(
      buildAddInput({
        ...emptyAddDraft(),
        key: ' sk-secret-key ',
        label: 'Team',
        expiresOn: '2027-01-31',
        rpmLimit: '60',
      }),
    ).toEqual({
      key: 'sk-secret-key',
      label: 'Team',
      expiresAt: Date.parse('2027-01-31T23:59:59.000Z'),
      rpmLimit: 60,
    });
    expect(buildAddInput({ ...emptyAddDraft('paste'), pasted: 'a\nb', labelPrefix: ' Batch ' })).toEqual({
      keys: 'a\nb',
      labelPrefix: 'Batch',
    });
    expect(buildAddInput({ ...emptyAddDraft('paste'), pasted: 'a' })).toEqual({ keys: 'a' });
  });

  it('wipes the secret when the dialog resets (lesson L-14)', () => {
    const typed = { ...emptyAddDraft(), key: 'sk-very-secret', pasted: 'sk-1\nsk-2' };
    expect(isAddDraftWiped(typed)).toBe(false);
    expect(isAddDraftWiped(emptyAddDraft())).toBe(true);
    expect(isAddDraftWiped(emptyAddDraft('paste'))).toBe(true);
  });

  it('sends only the changed fields on an edit, with null clearing a note, expiry or limit', () => {
    const stored = credential({ note: 'old', expiresAt: Date.parse('2027-01-31T23:59:59.000Z'), rpmLimit: 60 });
    const draft = draftFromCredential(stored);
    expect(buildUpdatePatch(stored, draft)).toEqual({});
    expect(buildUpdatePatch(stored, { ...draft, label: 'New', note: '', expiresOn: '', rpmLimit: '' })).toEqual({
      label: 'New',
      note: null,
      expiresAt: null,
      rpmLimit: null,
    });
    expect(validateEditDraft({ ...draft, label: ' ' })).toBe('labelRequired');
  });

  it('turns a date into the end of that day in UTC and back', () => {
    expect(parseExpiryDate('2027-01-31')).toBe(Date.parse('2027-01-31T23:59:59.000Z'));
    expect(parseExpiryDate('31/01/2027')).toBeNull();
    expect(toDateInput(Date.parse('2027-01-31T23:59:59.000Z'))).toBe('2027-01-31');
    expect(toDateInput(null)).toBe('');
  });

  it('clears failed keys by scope and sends the confirmed count as expectedCount', () => {
    expect(buildClearFailedRequest(7)).toEqual({
      action: 'delete',
      scope: { status: 'failed' },
      expectedCount: 7,
    });
  });
});

describe('where the checklist leads (spec 3.3)', () => {
  const noUpstream = capability({
    enabled: true,
    tested: false,
    readiness: readiness('no_provider', 'no_provider', { enabledProviders: 0, serviceable: 0 }),
  });

  it('opens the upstream form for the capability when there is no upstream', () => {
    const expected = { kind: 'open', overlay: { kind: 'createProvider', capabilityId: 'ai_image' } };
    expect(targetForStep('provider', noUpstream, [])).toEqual(expected);
    expect(targetForAction('addProvider', noUpstream, [])).toEqual(expected);
    expect(targetForStep('credential', noUpstream, [])).toEqual(expected);
  });

  it('opens the drawer on "add credentials" where the pool is empty', () => {
    const empty = provider({ id: 'empty', pool: { total: 0, available: 0, cooling: 0, failed: 0, disabled: 0, expired: 0 } });
    const full = provider({ id: 'full', position: 0 });
    const target = targetForAction('addCredential', noUpstream, [full, { ...empty, position: 1 }]);
    expect(target).toEqual({
      kind: 'open',
      overlay: { kind: 'drawer', providerId: 'empty', section: 'credentials', autoAddCredential: true },
    });
  });

  it('looks at the first pool when every pool has keys, and tests start there too', () => {
    const first = provider({ id: 'first', position: 0 });
    const second = provider({ id: 'second', position: 1 });
    const expected = {
      kind: 'open',
      overlay: { kind: 'drawer', providerId: 'first', section: 'credentials', autoAddCredential: false },
    };
    expect(targetForStep('credential', noUpstream, [second, first])).toEqual(expected);
    expect(targetForAction('test', noUpstream, [second, first])).toEqual(expected);
  });

  it('opens the settings of the first upstream for the upstream step', () => {
    const only = provider({ id: 'only' });
    expect(targetForStep('provider', noUpstream, [only])).toEqual({
      kind: 'open',
      overlay: { kind: 'drawer', providerId: 'only', section: 'settings', autoAddCredential: false },
    });
  });

  it('switches the capability on from step one or the "switch it on" action, and only if it is off', () => {
    const off = capability({ enabled: false });
    expect(targetForStep('switch', off, [])).toEqual({ kind: 'enable' });
    expect(targetForAction('enable', off, [])).toEqual({ kind: 'enable' });
    expect(targetForStep('switch', capability(), [])).toBeNull();
  });

  it('never looks at another capability upstreams', () => {
    const foreign = provider({ id: 'tts-1', capabilityId: 'tts' });
    expect(targetForStep('provider', noUpstream, [foreign])).toEqual({
      kind: 'open',
      overlay: { kind: 'createProvider', capabilityId: 'ai_image' },
    });
    expect(NOW).toBeGreaterThan(0);
  });
});
