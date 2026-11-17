import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as credentialsRoute from '@/app/api/admin/capability-providers/[id]/credentials/route';
import * as bulkRoute from '@/app/api/admin/capability-providers/[id]/credentials/bulk/route';
import * as credentialRoute from '@/app/api/admin/capability-providers/[id]/credentials/[credentialId]/route';
import * as credentialTestRoute from '@/app/api/admin/capability-providers/[id]/credentials/[credentialId]/test/route';
import * as eventsRoute from '@/app/api/admin/capability-providers/[id]/events/route';
import * as providerRoute from '@/app/api/admin/capability-providers/[id]/route';
import { closeDb, queryAll, queryOne } from '@/lib/db';
import type { CredentialDto, CredentialSummaryDto, EventDto } from '@/lib/media/view-types';
import { keyFor, patchCredential, readRawCredential } from '../pool-fixtures';
import {
  adminUserId,
  apiRequest,
  beginAdminApiTest,
  paramsOf,
  readData,
  readError,
  seedImageUpstream,
  seedSearchUpstream,
  type AdminApiWorld,
} from './admin-fixtures';

/**
 * Spec 5.11 / 7.3: the credential pool endpoints and the activity timeline, through the real
 * handlers. The recurring assertion is that a response never carries a secret: a masked
 * `keyHint` is the only thing a key leaves behind.
 */

let world: AdminApiWorld;

beforeEach(() => {
  world = beginAdminApiTest();
});

afterEach(() => {
  world.dispose();
  closeDb();
});

const ROOT = '/api/admin/capability-providers';

function listCredentials(id: string, query = ''): Promise<Response> {
  return credentialsRoute.GET(
    apiRequest('GET', `${ROOT}/${id}/credentials${query}`),
    paramsOf({ id }),
  );
}

function addCredentials(id: string, body: unknown): Promise<Response> {
  return credentialsRoute.POST(
    apiRequest('POST', `${ROOT}/${id}/credentials`, { body }),
    paramsOf({ id }),
  );
}

function bulk(id: string, body: unknown): Promise<Response> {
  return bulkRoute.POST(
    apiRequest('POST', `${ROOT}/${id}/credentials/bulk`, { body }),
    paramsOf({ id }),
  );
}

interface TestedCredential {
  result: { outcome: string };
  credential: CredentialDto;
}

function patchOne(id: string, credentialId: string, body: unknown): Promise<Response> {
  return credentialRoute.PATCH(
    apiRequest('PATCH', `${ROOT}/${id}/credentials/${credentialId}`, { body }),
    paramsOf({ id, credentialId }),
  );
}

function deleteOne(id: string, credentialId: string): Promise<Response> {
  return credentialRoute.DELETE(
    apiRequest('DELETE', `${ROOT}/${id}/credentials/${credentialId}`),
    paramsOf({ id, credentialId }),
  );
}

function testOne(id: string, credentialId: string): Promise<Response> {
  return credentialTestRoute.POST(
    apiRequest('POST', `${ROOT}/${id}/credentials/${credentialId}/test`),
    paramsOf({ id, credentialId }),
  );
}

function listEvents(id: string, query = ''): Promise<Response> {
  return eventsRoute.GET(apiRequest('GET', `${ROOT}/${id}/events${query}`), paramsOf({ id }));
}

describe('GET .../credentials', () => {
  it('lists_masked_rows_with_the_total_and_the_whole_pool_summary', async () => {
    const { provider, credentialIds } = seedImageUpstream(3);
    patchCredential(credentialIds[1] as string, { enabled: 0 });

    const response = await listCredentials(provider.id);

    expect(response.status).toBe(200);
    const text = await response.clone().text();
    const body = (await response.json()) as {
      data: CredentialDto[];
      total: number;
      summary: CredentialSummaryDto;
    };
    expect(body.total).toBe(3);
    expect(body.summary).toMatchObject({ total: 3, available: 2, disabled: 1 });
    expect(body.data[0]).toMatchObject({
      providerId: provider.id,
      keyHint: expect.stringMatching(/^sk-.….{4}$/),
      enabled: true,
      state: 'available',
    });
    expect(text).not.toContain(keyFor('seed-0'));
    expect(text).not.toMatch(/key_enc|keyEnc|fingerprint/i);
  });

  it('filters_by_status_and_search_and_pages_with_limit_and_offset', async () => {
    const { provider, credentialIds } = seedImageUpstream(4);
    patchCredential(credentialIds[0] as string, { health: 'invalid' });

    const invalid = await readData<CredentialDto[]>(
      await listCredentials(provider.id, '?status=invalid'),
    );
    const page = (await (await listCredentials(provider.id, '?limit=2&offset=2')).json()) as {
      data: CredentialDto[];
      total: number;
    };

    expect(invalid.map((row) => row.id)).toEqual([credentialIds[0]]);
    expect(page.data).toHaveLength(2);
    expect(page.total).toBe(4);
  });

  it('answers_400_for_a_bad_status_sort_or_limit_and_404_for_an_unknown_upstream', async () => {
    const { provider } = seedImageUpstream(1);

    const statuses = await Promise.all([
      listCredentials(provider.id, '?status=sleepy'),
      listCredentials(provider.id, '?sort=colour'),
      listCredentials(provider.id, '?limit=0'),
      listCredentials('missing'),
    ]);

    expect(statuses.map((response) => response.status)).toEqual([400, 400, 400, 404]);
  });
});

describe('POST .../credentials', () => {
  it('adds_one_key_and_never_echoes_it', async () => {
    const { provider } = seedImageUpstream(0);

    const response = await addCredentials(provider.id, {
      key: 'sk-fresh-key-0123456789',
      label: 'Main',
    });

    expect(response.status).toBe(201);
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({
      data: { added: 1, duplicates: 0, invalid: [], invalidTotal: 0 },
    });
    expect(text).not.toContain('sk-fresh-key-0123456789');
    const rows = await readData<CredentialDto[]>(await listCredentials(provider.id));
    expect(rows[0]).toMatchObject({ label: 'Main', keyHint: expect.stringContaining('6789') });
  });

  it('counts_a_repeated_key_as_a_duplicate_instead_of_failing', async () => {
    const { provider } = seedImageUpstream(0);
    await addCredentials(provider.id, { key: 'sk-fresh-key-0123456789' });

    const again = await addCredentials(provider.id, { key: 'sk-fresh-key-0123456789' });

    expect(again.status).toBe(201);
    expect(await readData(again)).toMatchObject({ added: 0, duplicates: 1 });
  });

  it('adds_a_pasted_block_and_reports_bad_lines_by_number_and_reason_only', async () => {
    const { provider } = seedImageUpstream(0);
    const keys = [
      'sk-batch-aaaaaaaaaaaa',
      '# a comment',
      'sk-batch-bbbbbbbbbbbb',
      'short',
    ].join('\n');

    const response = await addCredentials(provider.id, { keys, labelPrefix: 'Batch' });

    expect(response.status).toBe(201);
    const report = await readData<{
      added: number;
      invalid: Array<{ line: number; reason: string }>;
    }>(response);
    expect(report.added).toBe(2);
    expect(report.invalid).toEqual([{ line: 4, reason: expect.any(String) }]);
    const labels = (await readData<CredentialDto[]>(await listCredentials(provider.id))).map(
      (row) => row.label,
    );
    expect(labels).toEqual(['Batch 1', 'Batch 2']);
  });

  it('adds_an_array_of_keys', async () => {
    const { provider } = seedImageUpstream(0);

    const response = await addCredentials(provider.id, {
      keys: ['sk-array-aaaaaaaaaaaa', 'sk-array-bbbbbbbbbbbb'],
    });

    expect(await readData(response)).toMatchObject({ added: 2, duplicates: 0 });
  });

  it('answers_400_for_a_body_with_both_forms_a_missing_key_and_a_non_text_key', async () => {
    const { provider } = seedImageUpstream(0);

    const both = await addCredentials(provider.id, { key: 'sk-one-aaaaaaaaaaaa', keys: 'sk-two' });
    const none = await addCredentials(provider.id, { label: 'no key' });
    const number = await addCredentials(provider.id, { key: 12345678 });

    expect([both.status, none.status, number.status]).toEqual([400, 400, 400]);
    expect((await readError(both)).code).toBe('invalid_request');
  });

  it('answers_404_for_an_unknown_upstream', async () => {
    const response = await addCredentials('missing', { key: 'sk-fresh-key-0123456789' });

    expect(response.status).toBe(404);
  });
});

describe('PATCH and DELETE .../credentials/{credentialId}', () => {
  it('edits_label_note_switch_expiry_and_rpm_limit_and_returns_the_row', async () => {
    const { provider, credentialIds } = seedImageUpstream(1);
    const expiresAt = '2099-01-01';

    const response = await patchOne(provider.id, credentialIds[0] as string, {
      label: 'Renamed',
      note: 'billing team',
      enabled: false,
      expiresAt,
      rpmLimit: 30,
    });

    expect(response.status).toBe(200);
    expect(await readData<CredentialDto>(response)).toMatchObject({
      label: 'Renamed',
      note: 'billing team',
      enabled: false,
      state: 'disabled',
      rpmLimit: 30,
      // A bare date means "valid through that day": the end of it, in UTC.
      expiresAt: Date.parse('2099-01-01T23:59:59.999Z'),
    });
  });

  it('answers_400_for_a_malformed_field_and_404_for_a_credential_of_another_upstream', async () => {
    const { provider, credentialIds } = seedImageUpstream(1);
    const other = seedSearchUpstream();

    const malformed = await patchOne(provider.id, credentialIds[0] as string, { label: 7 });
    const foreign = await patchOne(other.provider.id, credentialIds[0] as string, { label: 'x' });

    expect([malformed.status, foreign.status]).toEqual([400, 404]);
  });

  it('deletes_immediately_with_204_logs_it_and_answers_404_the_second_time', async () => {
    const { provider, credentialIds } = seedImageUpstream(2);
    const [target] = credentialIds as [string, string];

    const first = await deleteOne(provider.id, target);
    const second = await deleteOne(provider.id, target);

    expect(first.status).toBe(204);
    expect(await first.text()).toBe('');
    expect(second.status).toBe(404);
    const remaining = queryOne('SELECT id FROM capability_credentials WHERE id = ?', [target]);
    expect(remaining).toBeUndefined();
    const removed = queryAll<{ actor: string }>(
      "SELECT actor FROM capability_events WHERE kind = 'credential_removed'",
    );
    expect(removed).toEqual([{ actor: `user:${adminUserId()}` }]);
  });
});

describe('POST .../credentials/bulk', () => {
  it('disables_the_named_credentials_and_reports_affected_and_skipped', async () => {
    const { provider, credentialIds } = seedImageUpstream(3);

    const response = await bulk(provider.id, {
      action: 'disable',
      ids: [credentialIds[0], credentialIds[1], 'unknown-id'],
    });

    expect(response.status).toBe(200);
    expect(await readData(response)).toEqual({ affected: 2, skipped: 1 });
    const summary = (await (await listCredentials(provider.id)).json()) as {
      summary: CredentialSummaryDto;
    };
    expect(summary.summary.disabled).toBe(2);
  });

  it('deletes_a_scope_when_the_confirmed_count_matches', async () => {
    const { provider, credentialIds } = seedImageUpstream(3);
    patchCredential(credentialIds[0] as string, { health: 'invalid' });
    patchCredential(credentialIds[1] as string, { health: 'exhausted' });

    const response = await bulk(provider.id, {
      action: 'delete',
      scope: { status: 'failed' },
      expectedCount: 2,
    });

    expect(await readData(response)).toEqual({ affected: 2, skipped: 0 });
    expect((await readData<CredentialDto[]>(await listCredentials(provider.id))).length).toBe(1);
  });

  it('answers_409_scope_changed_with_the_actual_count_and_touches_nothing', async () => {
    const { provider, credentialIds } = seedImageUpstream(3);
    patchCredential(credentialIds[0] as string, { health: 'invalid' });

    const response = await bulk(provider.id, {
      action: 'delete',
      scope: { status: 'failed' },
      expectedCount: 5,
    });

    expect(response.status).toBe(409);
    expect(await readError(response)).toMatchObject({ code: 'scope_changed', actual: 1 });
    expect((await readData<CredentialDto[]>(await listCredentials(provider.id))).length).toBe(3);
  });

  it('answers_400_for_an_unconfirmed_scope_delete_an_unknown_action_and_both_targets', async () => {
    const { provider } = seedImageUpstream(1);

    const unconfirmed = await bulk(provider.id, { action: 'delete', scope: { status: 'failed' } });
    const unknownAction = await bulk(provider.id, { action: 'explode', ids: ['x'] });
    const both = await bulk(provider.id, {
      action: 'enable',
      ids: ['x'],
      scope: { status: 'failed' },
    });

    expect([unconfirmed.status, unknownAction.status, both.status]).toEqual([400, 400, 400]);
  });

  it('answers_404_for_an_unknown_upstream', async () => {
    const response = await bulk('missing', { action: 'enable', ids: ['x'] });

    expect(response.status).toBe(404);
  });
});

describe('POST .../credentials/{credentialId}/test', () => {
  it('probes_the_key_and_returns_the_result_with_the_refreshed_credential_row', async () => {
    const { provider, credentialId } = seedSearchUpstream();

    const response = await testOne(provider.id, credentialId);

    expect(response.status).toBe(200);
    const body = await readData<TestedCredential>(response);
    expect(body.result).toMatchObject({ outcome: 'ok', httpStatus: 200 });
    expect(body.credential).toMatchObject({
      id: credentialId,
      lastCheckOutcome: 'ok',
      health: 'ok',
    });
    expect(body.credential.lastCheckedAt).not.toBeNull();
  });

  it('books_a_rejected_key_as_invalid_without_ever_disabling_it', async () => {
    const { provider, credentialId } = seedSearchUpstream();
    world.upstream.answer = () => new Response('denied', { status: 401 });

    const response = await testOne(provider.id, credentialId);

    const body = await readData<TestedCredential>(response);
    expect(body.result.outcome).toBe('invalid_credentials');
    expect(body.credential).toMatchObject({ health: 'invalid', state: 'invalid', enabled: true });
  });

  it('answers_404_for_a_credential_that_belongs_to_another_upstream', async () => {
    const { provider } = seedSearchUpstream();
    const other = seedImageUpstream(1);

    const response = await testOne(provider.id, other.credentialIds[0] as string);

    expect(response.status).toBe(404);
    expect(world.upstream.calls).toEqual([]);
  });

  it('answers_429_probe_throttled_for_a_second_test_of_the_same_key', async () => {
    process.env.MEDIA_PROBE_THROTTLE_MS = '60000';
    const { provider, credentialId } = seedSearchUpstream();
    await testOne(provider.id, credentialId);

    const again = await testOne(provider.id, credentialId);

    expect(again.status).toBe(429);
    expect((await readError(again)).code).toBe('probe_throttled');
    expect(Number(again.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});

describe('GET .../events', () => {
  it('lists_the_timeline_newest_first_with_numeric_times_and_the_actor', async () => {
    const { provider, credentialIds } = seedImageUpstream(1);
    await patchOne(provider.id, credentialIds[0] as string, { label: 'Renamed' });

    const response = await listEvents(provider.id);

    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: EventDto[]; nextCursor: string | null };
    expect(body.nextCursor).toBeNull();
    // The seeding events share one fixed clock tick, so only the live edit has a place.
    expect(body.data[0]?.kind).toBe('credential_updated');
    expect(body.data.slice(1).map((event) => event.kind).sort()).toEqual([
      'credential_added',
      'provider_created',
    ]);
    expect(body.data[0]).toMatchObject({
      providerId: provider.id,
      credentialId: credentialIds[0],
      actor: `user:${adminUserId()}`,
      createdAt: expect.any(Number),
    });
  });

  it('pages_with_limit_and_cursor_and_filters_by_kind_and_credential', async () => {
    const { provider, credentialIds } = seedImageUpstream(2);

    const firstPage = (await (await listEvents(provider.id, '?limit=2')).json()) as {
      data: EventDto[];
      nextCursor: string | null;
    };
    const secondPage = (await (
      await listEvents(provider.id, `?limit=2&cursor=${firstPage.nextCursor}`)
    ).json()) as { data: EventDto[]; nextCursor: string | null };
    const added = await readData<EventDto[]>(
      await listEvents(provider.id, `?kind=credential_added&credentialId=${credentialIds[1]}`),
    );

    expect(firstPage.data).toHaveLength(2);
    expect(firstPage.nextCursor).toEqual(expect.any(String));
    expect(secondPage.data).toHaveLength(1);
    expect(secondPage.nextCursor).toBeNull();
    expect(added).toHaveLength(1);
  });

  it('answers_400_for_a_bad_kind_limit_or_cursor', async () => {
    const { provider } = seedImageUpstream(1);

    const statuses = await Promise.all([
      listEvents(provider.id, '?kind=nonsense'),
      listEvents(provider.id, '?limit=0'),
      listEvents(provider.id, '?cursor=garbage'),
    ]);

    expect(statuses.map((response) => response.status)).toEqual([400, 400, 400]);
  });

  it('stays_readable_after_the_upstream_is_deleted_and_is_empty_for_an_id_never_used', async () => {
    const { provider } = seedImageUpstream(1);
    await providerRoute.DELETE(
      apiRequest('DELETE', `${ROOT}/${provider.id}`),
      paramsOf({ id: provider.id }),
    );

    const kept = await readData<EventDto[]>(await listEvents(provider.id));
    const unknown = await listEvents('never-existed');

    expect(kept.map((event) => event.kind)).toContain('provider_removed');
    expect(unknown.status).toBe(200);
    expect(await readData(unknown)).toEqual([]);
  });

  it('never_carries_the_stored_ciphertext_or_the_plaintext_of_a_key', async () => {
    const { provider, credentialIds } = seedImageUpstream(1);
    const ciphertext = String(readRawCredential(credentialIds[0] as string).key_enc);

    const text = await (await listEvents(provider.id)).text();

    expect(text).not.toContain(keyFor('seed-0'));
    expect(text).not.toContain(ciphertext);
  });
});
