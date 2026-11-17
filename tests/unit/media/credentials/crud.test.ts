import { beforeEach, describe, expect, it } from 'vitest';
import {
  CAPABILITY_CREDENTIALS_MAX,
  CREDENTIAL_BATCH_MAX,
  createCapabilityCredential,
  createCapabilityCredentials,
  deleteCapabilityCredential,
  updateCapabilityCredential,
} from '@/lib/media/credentials/crud';
import {
  countCredentials,
  getCredential,
  listCredentials,
  openCapabilityCredential,
  requireCredential,
} from '@/lib/media/credentials/repository';
import { CapabilityNotFoundError, ProviderValidationError } from '@/lib/media/errors';
import {
  ADMIN_CONTEXT,
  NOW,
  addCredential,
  createImageProvider,
  keyFor,
  readEvents,
  readRawCredential,
  resetMediaPool,
} from '../pool-fixtures';

function validationField(action: () => unknown): string | undefined {
  try {
    action();
  } catch (error) {
    if (error instanceof ProviderValidationError) return error.field;
    throw error;
  }
  throw new Error('expected a ProviderValidationError');
}

describe('adding one credential', () => {
  let providerId: string;

  beforeEach(() => {
    resetMediaPool();
    providerId = createImageProvider().id;
  });

  it('stores_the_key_sealed_with_a_mask_and_reports_one_added', () => {
    const report = createCapabilityCredential(
      providerId,
      { key: keyFor('alpha'), label: 'Alpha', note: 'main key', rpmLimit: 30 },
      ADMIN_CONTEXT,
    );

    expect(report).toMatchObject({ added: 1, duplicates: 0, invalid: [], invalidTotal: 0 });
    const id = report.credentialIds[0] as string;
    expect(openCapabilityCredential(id)).toBe(keyFor('alpha'));
    const stored = readRawCredential(id);
    expect(stored.key_enc).not.toContain('alpha');
    expect(stored.key_hint).toBe(`${keyFor('alpha').slice(0, 4)}…${keyFor('alpha').slice(-4)}`);
    expect(getCredential(id)).toMatchObject({
      label: 'Alpha',
      note: 'main key',
      rpm_limit: 30,
      enabled: 1,
      position: 0,
      health: 'unknown',
      created_at: NOW,
    });
  });

  it('never_returns_the_ciphertext_or_the_fingerprint_in_a_listing', () => {
    addCredential(providerId, 'alpha');

    const [row] = listCredentials(providerId).data;
    expect(Object.keys(row as object)).not.toContain('key_enc');
    expect(Object.keys(row as object)).not.toContain('key_fingerprint');
    expect(JSON.stringify(row)).not.toContain('alpha-0123456789abcdef');
  });

  it('numbers_default_labels_after_the_highest_in_use', () => {
    const first = addCredential(providerId, 'one');
    addCredential(providerId, 'two');
    deleteCapabilityCredential(providerId, first.id, ADMIN_CONTEXT);

    const third = addCredential(providerId, 'three');

    expect(third.label).toBe('Key 3');
  });

  it('counts_the_same_key_twice_as_a_duplicate_and_writes_nothing', () => {
    addCredential(providerId, 'alpha');

    const report = createCapabilityCredential(providerId, { key: keyFor('alpha') }, ADMIN_CONTEXT);

    expect(report).toMatchObject({ added: 0, duplicates: 1, credentialIds: [] });
    expect(countCredentials(providerId)).toBe(1);
  });

  it('lets_the_same_key_live_in_two_different_upstreams', () => {
    const other = createImageProvider({ name: 'Other' });
    addCredential(providerId, 'shared');

    const report = createCapabilityCredential(other.id, { key: keyFor('shared') }, ADMIN_CONTEXT);

    expect(report.added).toBe(1);
  });

  it.each([
    ['a too-short key', { key: 'short' }, 'key'],
    ['a key with whitespace', { key: 'sk-has space-0123456789' }, 'key'],
    ['a non-string key', { key: 12345678 }, 'key'],
    ['a past expiry', { key: keyFor('e'), expiresAt: '2001-01-01' }, 'expiresAt'],
    ['a zero rpm limit', { key: keyFor('r'), rpmLimit: 0 }, 'rpmLimit'],
    ['an over-long label', { key: keyFor('l'), label: 'x'.repeat(65) }, 'label'],
    ['a non-boolean enabled', { key: keyFor('b'), enabled: 'yes' }, 'enabled'],
  ])('rejects_%s_naming_the_field', (_label, input, field) => {
    expect(validationField(() => createCapabilityCredential(providerId, input, ADMIN_CONTEXT))).toBe(
      field,
    );
    expect(countCredentials(providerId)).toBe(0);
  });

  it('does_not_echo_a_rejected_key_in_the_error', () => {
    try {
      createCapabilityCredential(providerId, { key: 'sk-has space-0123456789' }, ADMIN_CONTEXT);
      throw new Error('expected a rejection');
    } catch (error) {
      expect((error as Error).message).not.toContain('sk-has');
    }
  });

  it('reports_an_unknown_upstream_as_not_found', () => {
    expect(() =>
      createCapabilityCredential('missing', { key: keyFor('a') }, ADMIN_CONTEXT),
    ).toThrow(CapabilityNotFoundError);
  });

  it('records_a_credential_added_event_without_the_key', () => {
    const row = addCredential(providerId, 'alpha', { label: 'Alpha' });

    const events = readEvents(providerId).filter((event) => event.kind === 'credential_added');
    expect(events).toEqual([
      expect.objectContaining({
        credential_id: row.id,
        label: 'Alpha',
        actor: 'user:admin-1',
        capability_id: 'ai_image',
      }),
    ]);
    expect(JSON.stringify(events)).not.toContain('alpha-0123');
  });

  it('refuses_the_501st_credential', () => {
    const keys = Array.from({ length: CAPABILITY_CREDENTIALS_MAX }, (_, index) => keyFor(`n${index}`));
    createCapabilityCredentials(providerId, { keys }, ADMIN_CONTEXT);
    expect(countCredentials(providerId)).toBe(CAPABILITY_CREDENTIALS_MAX);

    expect(validationField(() => createCapabilityCredential(providerId, { key: keyFor('over') }))).toBe(
      'keys',
    );
    expect(countCredentials(providerId)).toBe(CAPABILITY_CREDENTIALS_MAX);
  });
});

describe('adding credentials in a batch', () => {
  let providerId: string;

  beforeEach(() => {
    resetMediaPool();
    providerId = createImageProvider().id;
  });

  it('reports_added_duplicates_and_invalid_lines_separately', () => {
    addCredential(providerId, 'existing');
    const pasted = [
      '# a comment',
      '',
      keyFor('new-1'),
      keyFor('existing'),
      `"${keyFor('new-2')}",`,
      keyFor('new-1'),
      'short',
      'has space inside-0123456789',
    ].join('\n');

    const report = createCapabilityCredentials(providerId, { keys: pasted }, ADMIN_CONTEXT);

    expect(report.added).toBe(2);
    // One already in the pool, one repeated inside the paste.
    expect(report.duplicates).toBe(2);
    expect(report.invalidTotal).toBe(2);
    expect(report.invalid.map((entry) => entry.line)).toEqual([7, 8]);
    expect(JSON.stringify(report.invalid)).not.toContain('inside');
    expect(countCredentials(providerId)).toBe(3);
  });

  it('accepts_an_array_of_keys_as_well_as_pasted_text', () => {
    const report = createCapabilityCredentials(
      providerId,
      { keys: [keyFor('a'), keyFor('b')] },
      ADMIN_CONTEXT,
    );

    expect(report.added).toBe(2);
    expect(report.credentialIds).toHaveLength(2);
  });

  it('is_idempotent_when_the_same_batch_is_sent_twice', () => {
    const keys = [keyFor('a'), keyFor('b'), keyFor('c')];
    createCapabilityCredentials(providerId, { keys }, ADMIN_CONTEXT);

    const again = createCapabilityCredentials(providerId, { keys }, ADMIN_CONTEXT);

    expect(again).toMatchObject({ added: 0, duplicates: 3 });
    expect(countCredentials(providerId)).toBe(3);
  });

  it('numbers_labels_from_the_prefix_and_keeps_pool_order_as_position', () => {
    createCapabilityCredentials(
      providerId,
      { keys: [keyFor('a'), keyFor('b')], labelPrefix: 'Account' },
      ADMIN_CONTEXT,
    );
    createCapabilityCredentials(
      providerId,
      { keys: [keyFor('c')], labelPrefix: 'Account' },
      ADMIN_CONTEXT,
    );

    const rows = listCredentials(providerId).data;
    expect(rows.map((row) => [row.label, row.position])).toEqual([
      ['Account 1', 0],
      ['Account 2', 1],
      ['Account 3', 2],
    ]);
  });

  it('can_add_keys_switched_off', () => {
    const report = createCapabilityCredentials(
      providerId,
      { keys: [keyFor('a')], enabled: false },
      ADMIN_CONTEXT,
    );

    expect(getCredential(report.credentialIds[0] as string)?.enabled).toBe(0);
  });

  it('writes_one_summary_event_for_the_whole_batch', () => {
    createCapabilityCredentials(providerId, { keys: [keyFor('a'), keyFor('a'), keyFor('b')] }, ADMIN_CONTEXT);

    const events = readEvents(providerId).filter((event) => event.kind === 'credential_added');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ credential_id: '', label: '2 keys', detail: '2 added, 1 duplicates' });
  });

  it('refuses_more_than_five_hundred_keys_in_one_request', () => {
    const keys = Array.from({ length: CREDENTIAL_BATCH_MAX + 1 }, (_, index) => keyFor(`n${index}`));

    expect(validationField(() => createCapabilityCredentials(providerId, { keys }, ADMIN_CONTEXT))).toBe(
      'keys',
    );
    expect(countCredentials(providerId)).toBe(0);
  });

  it('adds_nothing_when_the_batch_would_overflow_the_pool', () => {
    const first = Array.from({ length: CAPABILITY_CREDENTIALS_MAX - 1 }, (_, index) => keyFor(`f${index}`));
    createCapabilityCredentials(providerId, { keys: first }, ADMIN_CONTEXT);

    expect(
      validationField(() =>
        createCapabilityCredentials(providerId, { keys: [keyFor('x'), keyFor('y')] }, ADMIN_CONTEXT),
      ),
    ).toBe('keys');
    expect(countCredentials(providerId)).toBe(CAPABILITY_CREDENTIALS_MAX - 1);
  });

  it.each([
    ['a number', 42, 'keys'],
    ['a mixed array', [keyFor('a'), 7], 'keys'],
    ['nothing', undefined, 'keys'],
  ])('rejects_%s_as_the_keys_field', (_label, keys, field) => {
    expect(validationField(() => createCapabilityCredentials(providerId, { keys }, ADMIN_CONTEXT))).toBe(
      field,
    );
  });

  it('rejects_a_bad_label_prefix', () => {
    expect(
      validationField(() =>
        createCapabilityCredentials(providerId, { keys: [keyFor('a')], labelPrefix: 'p'.repeat(40) }),
      ),
    ).toBe('labelPrefix');
  });
});

describe('editing and deleting a credential', () => {
  let providerId: string;
  let credentialId: string;

  beforeEach(() => {
    resetMediaPool();
    providerId = createImageProvider().id;
    credentialId = addCredential(providerId, 'alpha', { label: 'Alpha' }).id;
  });

  it('updates_each_editable_field_and_names_them_in_the_event', () => {
    const updated = updateCapabilityCredential(
      providerId,
      credentialId,
      {
        label: 'Renamed',
        note: 'rotated in May',
        enabled: false,
        expiresAt: '2099-01-01',
        rpmLimit: 120,
        position: 7,
      },
      { actor: 'user:admin-1', now: NOW + 5 },
    );

    expect(updated).toMatchObject({
      label: 'Renamed',
      note: 'rotated in May',
      enabled: 0,
      rpm_limit: 120,
      position: 7,
      updated_at: NOW + 5,
    });
    expect(updated.expires_at).toBe(Date.parse('2099-01-01T00:00:00.000Z') + 24 * 3600 * 1000 - 1);
    const event = readEvents(providerId).find((entry) => entry.kind === 'credential_updated');
    expect(event?.detail).toBe('label, note, expiry, rpm limit, disabled, position');
  });

  it('clears_a_note_an_expiry_and_a_limit_with_null', () => {
    updateCapabilityCredential(
      providerId,
      credentialId,
      { note: 'x', expiresAt: '2099-01-01', rpmLimit: 5 },
      ADMIN_CONTEXT,
    );

    const cleared = updateCapabilityCredential(
      providerId,
      credentialId,
      { note: null, expiresAt: null, rpmLimit: null },
      ADMIN_CONTEXT,
    );

    expect(cleared).toMatchObject({ note: null, expires_at: null, rpm_limit: null });
  });

  it('writes_and_logs_nothing_for_a_patch_that_changes_nothing', () => {
    const before = readEvents(providerId).length;

    const same = updateCapabilityCredential(
      providerId,
      credentialId,
      { label: 'Alpha', enabled: true },
      { actor: 'user:admin-1', now: NOW + 50 },
    );

    expect(same.updated_at).toBe(NOW);
    expect(readEvents(providerId)).toHaveLength(before);
  });

  it.each([
    ['a past expiry', { expiresAt: '2001-01-01' }, 'expiresAt'],
    ['a fractional limit', { rpmLimit: 1.5 }, 'rpmLimit'],
    ['a non-integer position', { position: 'first' }, 'position'],
    ['a non-boolean flag', { enabled: 'no' }, 'enabled'],
  ])('rejects_%s_without_writing', (_label, patch, field) => {
    expect(
      validationField(() => updateCapabilityCredential(providerId, credentialId, patch, ADMIN_CONTEXT)),
    ).toBe(field);
    expect(requireCredential(providerId, credentialId).updated_at).toBe(NOW);
  });

  it('refuses_to_edit_a_credential_through_another_upstream', () => {
    const other = createImageProvider({ name: 'Other' });

    expect(() =>
      updateCapabilityCredential(other.id, credentialId, { label: 'x' }, ADMIN_CONTEXT),
    ).toThrow(CapabilityNotFoundError);
    expect(() => deleteCapabilityCredential(other.id, credentialId, ADMIN_CONTEXT)).toThrow(
      CapabilityNotFoundError,
    );
    expect(getCredential(credentialId)).toBeDefined();
  });

  it('deletes_immediately_and_leaves_nothing_to_restore', () => {
    deleteCapabilityCredential(providerId, credentialId, ADMIN_CONTEXT);

    expect(getCredential(credentialId)).toBeUndefined();
    expect(() => openCapabilityCredential(credentialId)).toThrow(CapabilityNotFoundError);
    expect(countCredentials(providerId)).toBe(0);
    const removal = readEvents(providerId).find((event) => event.kind === 'credential_removed');
    expect(removal).toMatchObject({ credential_id: credentialId, label: 'Alpha' });
  });

  it('reports_deleting_a_missing_credential_as_not_found', () => {
    deleteCapabilityCredential(providerId, credentialId, ADMIN_CONTEXT);

    expect(() => deleteCapabilityCredential(providerId, credentialId, ADMIN_CONTEXT)).toThrow(
      CapabilityNotFoundError,
    );
  });
});
