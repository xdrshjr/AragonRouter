import { beforeEach, describe, expect, it } from 'vitest';
import { bulkCredentialAction } from '@/lib/media/credentials/bulk';
import { countCredentials, getCredential } from '@/lib/media/credentials/repository';
import {
  CapabilityNotFoundError,
  CapabilityScopeChangedError,
  MediaError,
  ProviderValidationError,
} from '@/lib/media/errors';
import {
  ADMIN_CONTEXT,
  NOW,
  addCredential,
  addCredentials,
  createImageProvider,
  createSearchProvider,
  patchCredential,
  readEvents,
  resetMediaPool,
} from '../pool-fixtures';

describe('bulk credential actions', () => {
  let providerId: string;

  beforeEach(() => {
    resetMediaPool();
    providerId = createImageProvider().id;
  });

  it('enables_and_disables_only_the_rows_that_change', async () => {
    const [a, b, c] = addCredentials(providerId, 3) as [string, string, string];
    patchCredential(c, { enabled: 0 });

    const disabled = await bulkCredentialAction(
      providerId,
      { action: 'disable', ids: [a, b, c] },
      ADMIN_CONTEXT,
    );
    expect(disabled).toEqual({ affected: 2, skipped: 1 });
    expect(getCredential(a)?.enabled).toBe(0);

    const enabled = await bulkCredentialAction(
      providerId,
      { action: 'enable', ids: [a, c, 'missing'] },
      ADMIN_CONTEXT,
    );
    expect(enabled).toEqual({ affected: 2, skipped: 1 });
    expect([a, b, c].map((id) => getCredential(id)?.enabled)).toEqual([1, 0, 1]);
  });

  it('resets_health_cooldown_and_last_result', async () => {
    const [a] = addCredentials(providerId, 1) as [string];
    patchCredential(a, { health: 'invalid', cooldown_until: NOW + 60_000, last_error: 'bad key' });

    const result = await bulkCredentialAction(providerId, { action: 'reset', ids: [a] }, ADMIN_CONTEXT);

    expect(result.affected).toBe(1);
    expect(getCredential(a)).toMatchObject({ health: 'unknown', cooldown_until: null, last_error: null });
  });

  it('deletes_immediately_and_leaves_one_event_per_key_plus_a_summary', async () => {
    const [a, b] = addCredentials(providerId, 2) as [string, string];

    const result = await bulkCredentialAction(providerId, { action: 'delete', ids: [a, b, 'missing'] }, ADMIN_CONTEXT);

    expect(result).toEqual({ affected: 2, skipped: 1 });
    expect(countCredentials(providerId)).toBe(0);
    const removals = readEvents(providerId).filter((event) => event.kind === 'credential_removed');
    expect(removals.map((event) => event.credential_id).sort()).toEqual(['', a, b].sort());
    expect(removals.find((event) => event.credential_id === '')?.detail).toBe('deleted 2 credentials');
  });

  it('writes_a_single_summary_event_for_a_non_destructive_action', async () => {
    const ids = addCredentials(providerId, 3);

    await bulkCredentialAction(providerId, { action: 'disable', ids }, ADMIN_CONTEXT);

    const updates = readEvents(providerId).filter((event) => event.kind === 'credential_updated');
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ label: '3 keys', detail: 'disabled 3 credentials' });
  });

  it('ignores_ids_that_belong_to_another_upstream', async () => {
    const other = createImageProvider({ name: 'Other' });
    const foreign = addCredential(other.id, 'foreign').id;

    const result = await bulkCredentialAction(providerId, { action: 'delete', ids: [foreign] }, ADMIN_CONTEXT);

    expect(result).toEqual({ affected: 0, skipped: 1 });
    expect(getCredential(foreign)).toBeDefined();
  });

  it('answers_not_found_for_an_unknown_upstream', async () => {
    await expect(
      bulkCredentialAction('missing', { action: 'enable', ids: ['x'] }, ADMIN_CONTEXT),
    ).rejects.toBeInstanceOf(CapabilityNotFoundError);
  });
});

describe('bulk actions over a scope', () => {
  let providerId: string;
  let ids: Record<string, string>;

  beforeEach(() => {
    resetMediaPool();
    providerId = createImageProvider().id;
    ids = {};
    for (const tag of ['ok', 'unknown', 'rate-limited', 'invalid', 'exhausted', 'error']) {
      ids[tag] = addCredential(providerId, tag).id;
    }
    patchCredential(ids.ok as string, { health: 'ok' });
    patchCredential(ids['rate-limited'] as string, { health: 'rate_limited', cooldown_until: NOW + 60_000 });
    patchCredential(ids.invalid as string, { health: 'invalid' });
    patchCredential(ids.exhausted as string, { health: 'exhausted' });
    patchCredential(ids.error as string, { health: 'error' });
  });

  it('clears_only_the_failed_credentials_when_the_confirmed_count_matches', async () => {
    const result = await bulkCredentialAction(
      providerId,
      { action: 'delete', scope: { status: 'failed' }, expectedCount: 3 },
      ADMIN_CONTEXT,
    );

    expect(result).toEqual({ affected: 3, skipped: 0 });
    expect(['ok', 'unknown', 'rate-limited'].every((tag) => getCredential(ids[tag] as string))).toBe(true);
    expect(['invalid', 'exhausted', 'error'].some((tag) => getCredential(ids[tag] as string))).toBe(false);
  });

  it('touches_nothing_and_reports_the_real_count_when_the_scope_changed', async () => {
    const attempt = bulkCredentialAction(
      providerId,
      { action: 'delete', scope: { status: 'failed' }, expectedCount: 2 },
      ADMIN_CONTEXT,
    );

    await expect(attempt).rejects.toBeInstanceOf(CapabilityScopeChangedError);
    await attempt.catch((error: MediaError) => {
      expect(error.code).toBe('scope_changed');
      expect(error.status).toBe(409);
      expect(error.extra).toEqual({ actual: 3 });
    });
    expect(countCredentials(providerId)).toBe(6);
  });

  it('refuses_a_destructive_scope_without_an_expected_count', async () => {
    await expect(
      bulkCredentialAction(providerId, { action: 'delete', scope: { status: 'failed' } }, ADMIN_CONTEXT),
    ).rejects.toMatchObject({ field: 'expectedCount' });
    expect(countCredentials(providerId)).toBe(6);
  });

  it('lets_a_non_destructive_scope_run_without_a_count_but_still_checks_one_if_given', async () => {
    const disabled = await bulkCredentialAction(
      providerId,
      { action: 'disable', scope: { status: 'invalid' } },
      ADMIN_CONTEXT,
    );
    expect(disabled.affected).toBe(1);

    await expect(
      bulkCredentialAction(providerId, { action: 'reset', scope: { status: 'failed' }, expectedCount: 99 }, ADMIN_CONTEXT),
    ).rejects.toBeInstanceOf(CapabilityScopeChangedError);
  });

  it('does_nothing_for_an_empty_scope', async () => {
    const result = await bulkCredentialAction(
      providerId,
      { action: 'delete', scope: { status: 'expired' }, expectedCount: 0 },
      ADMIN_CONTEXT,
    );

    expect(result).toEqual({ affected: 0, skipped: 0 });
  });
});

describe('bulk request validation', () => {
  let providerId: string;

  beforeEach(() => {
    resetMediaPool();
    providerId = createImageProvider().id;
  });

  it.each([
    ['an unknown action', { action: 'explode', ids: ['a'] }, 'action'],
    ['neither ids nor scope', { action: 'enable' }, 'ids'],
    ['both ids and scope', { action: 'enable', ids: ['a'], scope: { status: 'failed' } }, 'ids'],
    ['an empty id list', { action: 'enable', ids: [] }, 'ids'],
    ['a non-string id', { action: 'enable', ids: [7] }, 'ids'],
    ['too many ids', { action: 'enable', ids: Array.from({ length: 501 }, (_, i) => `id-${i}`) }, 'ids'],
    ['an expected count with ids', { action: 'enable', ids: ['a'], expectedCount: 1 }, 'expectedCount'],
    ['a negative expected count', { action: 'delete', scope: { status: 'failed' }, expectedCount: -1 }, 'expectedCount'],
    ['a scope without a status', { action: 'enable', scope: {} }, 'scope'],
    ['a scope of everything', { action: 'delete', scope: { status: 'all' }, expectedCount: 0 }, 'scope'],
  ])('rejects_%s', async (_label, request, field) => {
    const attempt = bulkCredentialAction(providerId, request, ADMIN_CONTEXT);

    await expect(attempt).rejects.toBeInstanceOf(ProviderValidationError);
    await attempt.catch((error: ProviderValidationError) => expect(error.field).toBe(field));
  });
});

describe('bulk test action', () => {
  let providerId: string;

  beforeEach(() => {
    resetMediaPool();
    providerId = createSearchProvider().id;
  });

  function stubFetch(): { fetchImpl: typeof fetch; stats: { calls: number; peak: number } } {
    const stats = { calls: 0, peak: 0 };
    let inFlight = 0;
    const fetchImpl = (async () => {
      stats.calls += 1;
      inFlight += 1;
      stats.peak = Math.max(stats.peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return new Response('{}', { status: 200 });
    }) as typeof fetch;
    return { fetchImpl, stats };
  }

  it('probes_each_credential_with_at_most_five_in_flight', async () => {
    const ids = addCredentials(providerId, 12);
    const { fetchImpl, stats } = stubFetch();

    const result = await bulkCredentialAction(providerId, { action: 'test', ids }, { ...ADMIN_CONTEXT, fetchImpl });

    expect(result).toEqual({ affected: 12, skipped: 0 });
    expect(stats.calls).toBe(12);
    expect(stats.peak).toBeLessThanOrEqual(5);
    expect(stats.peak).toBeGreaterThan(1);
    expect(getCredential(ids[0] as string)).toMatchObject({ health: 'ok', last_check_outcome: 'ok' });
  });

  it('refuses_a_batch_of_more_than_twenty_five', async () => {
    const ids = addCredentials(providerId, 26);
    const { fetchImpl, stats } = stubFetch();

    await expect(
      bulkCredentialAction(providerId, { action: 'test', ids }, { ...ADMIN_CONTEXT, fetchImpl }),
    ).rejects.toBeInstanceOf(ProviderValidationError);
    expect(stats.calls).toBe(0);
  });

  it('skips_a_credential_checked_a_moment_ago_and_one_that_is_gone', async () => {
    const [fresh, stale] = addCredentials(providerId, 2) as [string, string];
    patchCredential(fresh, { last_checked_at: NOW - 1000 });
    const { fetchImpl, stats } = stubFetch();

    const result = await bulkCredentialAction(
      providerId,
      { action: 'test', ids: [fresh, stale, 'missing'] },
      { ...ADMIN_CONTEXT, fetchImpl },
    );

    expect(result).toEqual({ affected: 1, skipped: 2 });
    expect(stats.calls).toBe(1);
  });

  it('tests_a_scope_after_recounting_it', async () => {
    const ids = addCredentials(providerId, 3);
    patchCredential(ids[0] as string, { health: 'invalid' });
    const { fetchImpl } = stubFetch();

    const result = await bulkCredentialAction(
      providerId,
      { action: 'test', scope: { status: 'invalid' }, expectedCount: 1 },
      { ...ADMIN_CONTEXT, fetchImpl },
    );

    expect(result.affected).toBe(1);
    expect(getCredential(ids[0] as string)?.health).toBe('ok');
  });
});
