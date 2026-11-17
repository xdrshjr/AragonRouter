import { beforeEach, describe, expect, it } from 'vitest';
import { execute } from '@/lib/db';
import { ProviderValidationError } from '@/lib/media/errors';
import {
  CAPABILITY_CREDENTIAL_STATUSES,
  countCredentials,
  getCredential,
  listCredentialIdsByStatus,
  listCredentials,
  listCredentialsByIds,
  openCapabilityCredential,
  parseCredentialStatus,
  requireCredential,
  summarizePool,
  toCredentialStub,
} from '@/lib/media/credentials/repository';
import { CapabilityNotFoundError } from '@/lib/media/errors';
import {
  NOW,
  addCredential,
  createImageProvider,
  keyFor,
  patchCredential,
  resetMediaPool,
} from '../pool-fixtures';

/** One pool holding exactly one credential in each state the list can filter on. */
function seedStatePool(providerId: string): Record<string, string> {
  const ids: Record<string, string> = {};
  for (const tag of ['healthy', 'cooling', 'invalid', 'exhausted', 'error', 'disabled', 'expired']) {
    ids[tag] = addCredential(providerId, tag, { label: `Label ${tag}` }).id;
  }
  patchCredential(ids.cooling as string, { health: 'rate_limited', cooldown_until: NOW + 60_000 });
  patchCredential(ids.invalid as string, { health: 'invalid', cooldown_until: NOW + 60_000 });
  patchCredential(ids.exhausted as string, { health: 'exhausted', cooldown_until: NOW - 1 });
  patchCredential(ids.error as string, { health: 'error' });
  patchCredential(ids.disabled as string, { enabled: 0 });
  patchCredential(ids.expired as string, { expires_at: NOW - 1 });
  return ids;
}

describe('credential listing', () => {
  let providerId: string;
  let ids: Record<string, string>;

  beforeEach(() => {
    resetMediaPool();
    providerId = createImageProvider().id;
    ids = seedStatePool(providerId);
  });

  function idsFor(status: string): string[] {
    return listCredentials(providerId, { status, now: NOW }).data.map((row) => row.id).sort();
  }

  it.each([
    ['available', ['healthy', 'exhausted', 'error']],
    ['cooling', ['cooling', 'invalid']],
    ['invalid', ['invalid']],
    ['exhausted', ['exhausted']],
    ['disabled', ['disabled']],
    ['expired', ['expired']],
    ['failed', ['invalid', 'exhausted', 'error']],
  ])('filters_by_the_%s_status', (status, expected) => {
    expect(idsFor(status)).toEqual(expected.map((tag) => ids[tag] as string).sort());
  });

  it('keeps_rate_limited_keys_out_of_the_failed_filter', () => {
    expect(idsFor('failed')).not.toContain(ids.cooling);
  });

  it('counts_available_cooling_disabled_and_expired_as_a_partition_of_the_pool', () => {
    const { summary } = listCredentials(providerId, { now: NOW });

    expect(summary.total).toBe(7);
    expect(summary.available + summary.cooling + summary.disabled + summary.expired).toBe(7);
    expect(summary).toMatchObject({
      available: 3,
      cooling: 2,
      disabled: 1,
      expired: 1,
      invalid: 1,
      exhausted: 1,
      failed: 3,
    });
  });

  it('reports_the_whole_pool_summary_whatever_the_filter_or_page', () => {
    const page = listCredentials(providerId, { status: 'invalid', limit: 1, now: NOW });

    expect(page.total).toBe(1);
    expect(page.summary).toEqual(summarizePool(providerId, NOW));
    expect(page.summary.total).toBe(7);
  });

  it('searches_label_note_and_masked_key_case_insensitively_without_wildcards', () => {
    execute('UPDATE capability_credentials SET note = ? WHERE id = ?', [
      '100%_special note',
      ids.healthy as string,
    ]);
    const labels = (q: string) =>
      listCredentials(providerId, { q, now: NOW }).data.map((row) => row.label);

    expect(labels('LABEL HEALTHY')).toEqual(['Label healthy']);
    expect(labels('100%_spec')).toEqual(['Label healthy']);
    // A literal underscore or percent must not behave as a wildcard.
    expect(labels('%')).toEqual(['Label healthy']);
    expect(labels('Label_')).toEqual([]);
    expect(labels('nothing matches this')).toEqual([]);
  });

  it('pages_with_limit_and_offset_and_reports_the_filtered_total', () => {
    const first = listCredentials(providerId, { limit: 3, now: NOW });
    const second = listCredentials(providerId, { limit: 3, offset: 3, now: NOW });
    const last = listCredentials(providerId, { limit: 3, offset: 6, now: NOW });

    expect([first.data.length, second.data.length, last.data.length]).toEqual([3, 3, 1]);
    expect(first.total).toBe(7);
    const all = [...first.data, ...second.data, ...last.data].map((row) => row.label);
    expect(new Set(all).size).toBe(7);
  });

  it('sorts_by_label_descending_and_puts_unchecked_rows_last_when_sorting_by_last_check', () => {
    patchCredential(ids.healthy as string, { last_checked_at: NOW - 10 });
    patchCredential(ids.error as string, { last_checked_at: NOW - 5 });

    const byLabel = listCredentials(providerId, { sort: 'label', order: 'desc', now: NOW }).data;
    expect(byLabel[0]?.label).toBe('Label invalid');
    const byCheck = listCredentials(providerId, { sort: 'lastChecked', order: 'desc', now: NOW }).data;
    expect(byCheck.slice(0, 2).map((row) => row.id)).toEqual([ids.error, ids.healthy]);
    expect(byCheck.slice(2).every((row) => row.last_checked_at === null)).toBe(true);
  });

  it.each([
    ['an unknown status', { status: 'weird' }, 'status'],
    ['an unknown sort', { sort: 'password' }, 'sort'],
    ['an unknown order', { order: 'sideways' }, 'order'],
    ['a zero limit', { limit: 0 }, 'limit'],
    ['a huge limit', { limit: 100_000 }, 'limit'],
    ['a fractional limit', { limit: '2.5' }, 'limit'],
    ['a negative offset', { offset: -1 }, 'offset'],
  ])('rejects_%s_naming_the_field', (_label, options, field) => {
    try {
      listCredentials(providerId, options);
      throw new Error('expected a validation error');
    } catch (error) {
      expect(error).toBeInstanceOf(ProviderValidationError);
      expect((error as ProviderValidationError).field).toBe(field);
    }
  });

  it('never_takes_the_sort_column_from_the_request_text', () => {
    expect(() => listCredentials(providerId, { sort: 'position; DROP TABLE capability_credentials' })).toThrow(
      ProviderValidationError,
    );
    expect(countCredentials(providerId)).toBe(7);
  });

  it('lists_the_ids_of_a_status_in_priority_order_for_a_bulk_scope', () => {
    expect(listCredentialIdsByStatus(providerId, 'failed', NOW)).toEqual(
      [ids.invalid, ids.exhausted, ids.error] as string[],
    );
  });

  it('knows_exactly_the_seven_statuses', () => {
    expect([...CAPABILITY_CREDENTIAL_STATUSES].sort()).toEqual(
      ['available', 'cooling', 'disabled', 'exhausted', 'expired', 'failed', 'invalid'].sort(),
    );
    expect(parseCredentialStatus(undefined)).toBeNull();
    expect(parseCredentialStatus('')).toBeNull();
    expect(() => parseCredentialStatus('all')).toThrow(ProviderValidationError);
  });
});

describe('credential rows', () => {
  let providerId: string;

  beforeEach(() => {
    resetMediaPool();
    providerId = createImageProvider().id;
  });

  it('decrypts_a_credential_only_through_the_one_door', () => {
    const row = addCredential(providerId, 'alpha');

    expect(openCapabilityCredential(row.id)).toBe(keyFor('alpha'));
    expect(JSON.stringify(row)).not.toContain(keyFor('alpha'));
  });

  it('opens_a_disabled_credential_so_a_pinned_test_can_exercise_it', () => {
    const row = addCredential(providerId, 'alpha', { enabled: false });

    expect(openCapabilityCredential(row.id)).toBe(keyFor('alpha'));
  });

  it('reports_a_missing_credential_as_not_found', () => {
    expect(() => openCapabilityCredential('missing')).toThrow(CapabilityNotFoundError);
    expect(() => requireCredential(providerId, 'missing')).toThrow(CapabilityNotFoundError);
    expect(getCredential('missing')).toBeUndefined();
  });

  it('scopes_a_lookup_to_the_upstream', () => {
    const other = createImageProvider({ name: 'Other' });
    const row = addCredential(providerId, 'alpha');

    expect(() => requireCredential(other.id, row.id)).toThrow(CapabilityNotFoundError);
    expect(listCredentialsByIds(other.id, [row.id]).size).toBe(0);
    expect(listCredentialsByIds(providerId, [row.id, 'missing']).size).toBe(1);
    expect(listCredentialsByIds(providerId, []).size).toBe(0);
  });

  it('turns_a_row_into_a_picker_stub_without_the_secret', () => {
    const row = addCredential(providerId, 'alpha');
    patchCredential(row.id, { health: 'invalid', cooldown_until: NOW + 5, consecutive_failures: 2, rpm_limit: 9 });

    const stub = toCredentialStub(requireCredential(providerId, row.id));

    expect(stub).toEqual({
      id: row.id,
      position: 0,
      cooldownUntil: NOW + 5,
      health: 'invalid',
      consecutiveFailures: 2,
      rpmLimit: 9,
    });
  });
});
