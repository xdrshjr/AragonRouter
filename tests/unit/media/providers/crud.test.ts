import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execute, queryAll, queryOne } from '@/lib/db';
import { createAirport } from '@/lib/egress/airports/crud';
import { putProviderEgress, readProviderEgress } from '@/lib/egress/binding';
import { createCapabilityCredentials } from '@/lib/media/credentials/crud';
import {
  CapabilityConflictError,
  CapabilityNotFoundError,
  ProviderValidationError,
} from '@/lib/media/errors';
import {
  createProvider,
  deleteProvider,
  previewProviderDeletion,
  updateProvider,
} from '@/lib/media/providers/crud';
import { getProvider, listProviders, parseProviderParams } from '@/lib/media/providers/repository';
import { PROVIDERS_PER_CAPABILITY_MAX } from '@/lib/media/providers/validation';
import {
  ADMIN_CONTEXT,
  NOW,
  addCredentials,
  createImageProvider,
  createSpeechProvider,
  readEvents,
  resetMediaPool,
} from '../pool-fixtures';

function insertJob(providerId: string, status: string): string {
  const id = `job-${providerId}-${status}`;
  execute(
    `INSERT INTO media_jobs (id, capability_id, provider_id, status, deadline_at, created_at, updated_at)
     VALUES (?, 'ai_video', ?, ?, ?, ?, ?)`,
    [id, providerId, status, NOW + 3_600_000, NOW, NOW],
  );
  return id;
}

function jobRow(id: string): { status: string; error_code: string | null; finished_at: number | null } {
  return queryOne(
    'SELECT status, error_code, finished_at FROM media_jobs WHERE id = ?',
    [id],
  ) as { status: string; error_code: string | null; finished_at: number | null };
}

describe('createProvider', () => {
  beforeEach(() => resetMediaPool());
  afterEach(() => {
    delete process.env.MEDIA_ALLOW_PRIVATE_UPSTREAM;
  });

  it('creates_an_upstream_with_the_documented_defaults', () => {
    const row = createImageProvider();

    expect(row).toMatchObject({
      capability_id: 'ai_image',
      preset: 'ark-seedream',
      name: 'Primary',
      base_url: 'https://ark.cn-beijing.volces.com',
      enabled: 1,
      position: 0,
      timeout_ms: 120_000,
      key_strategy: 'failover',
      key_max_attempts: 3,
      key_cursor: 0,
      last_test_outcome: null,
    });
    expect(parseProviderParams(row)).toEqual({ defaultModel: expect.any(String) });
    expect(row.created_at).toBe(NOW);
  });

  it('appends_each_new_upstream_after_the_existing_ones', () => {
    const first = createImageProvider({ name: 'A' });
    const second = createImageProvider({ name: 'B' });

    expect([first.position, second.position]).toEqual([0, 1]);
  });

  it('keeps_names_unique_per_capability_ignoring_case', () => {
    createImageProvider({ name: 'Seedream' });

    expect(() => createImageProvider({ name: 'SEEDREAM' })).toThrow(CapabilityConflictError);
    // Another capability is another namespace.
    expect(createSpeechProvider({ name: 'Seedream' }).name).toBe('Seedream');
  });

  it('stops_at_ten_upstreams_per_capability', () => {
    for (let index = 0; index < PROVIDERS_PER_CAPABILITY_MAX; index += 1) {
      createImageProvider({ name: `Up ${index}` });
    }

    expect(() => createImageProvider({ name: 'One too many' })).toThrow(ProviderValidationError);
    expect(listProviders('ai_image')).toHaveLength(PROVIDERS_PER_CAPABILITY_MAX);
  });

  it('refuses_a_preset_of_another_capability', () => {
    expect(() => createImageProvider({ preset: 'pexels' })).toThrow(/does not serve/);
  });

  it('validates_preset_params_and_names_the_field', () => {
    try {
      createSpeechProvider({ params: { resourceId: 'seed-tts-9.9' } });
      throw new Error('expected a validation error');
    } catch (error) {
      expect(error).toBeInstanceOf(ProviderValidationError);
      expect((error as ProviderValidationError).field).toBe('resourceId');
    }
  });

  it('keeps_only_the_params_the_preset_declares', () => {
    const row = createSpeechProvider({
      params: { resourceId: 'seed-tts-1.0', apiKey: 'sk-should-not-be-stored-0000' },
    });

    expect(parseProviderParams(row)).toEqual({ resourceId: 'seed-tts-1.0' });
    expect(row.params_json).not.toContain('sk-should');
  });

  it('refuses_a_private_base_url_unless_the_local_stub_switch_is_on', () => {
    expect(() => createImageProvider({ baseUrl: 'http://127.0.0.1:9911' })).toThrow(
      ProviderValidationError,
    );
    process.env.MEDIA_ALLOW_PRIVATE_UPSTREAM = 'on';

    expect(createImageProvider({ baseUrl: 'http://127.0.0.1:9911' }).base_url).toBe(
      'http://127.0.0.1:9911',
    );
  });

  it('can_start_disabled_for_the_create_test_enable_flow', () => {
    const row = createImageProvider({ enabled: false, timeoutMs: 5000, keyStrategy: 'random' });

    expect(row).toMatchObject({ enabled: 0, timeout_ms: 5000, key_strategy: 'random' });
  });

  it('writes_a_provider_created_event_with_the_actor', () => {
    const row = createImageProvider();

    expect(readEvents(row.id)).toEqual([
      expect.objectContaining({
        kind: 'provider_created',
        actor: 'user:admin-1',
        capability_id: 'ai_image',
        label: 'Primary',
        detail: 'ark-seedream',
      }),
    ]);
  });
});

describe('updateProvider', () => {
  beforeEach(() => resetMediaPool());

  it('applies_only_the_fields_that_change_and_logs_their_names', () => {
    const row = createImageProvider();

    const updated = updateProvider(
      row.id,
      { name: 'Renamed', timeoutMs: 30_000, keyStrategy: 'round-robin', keyMaxAttempts: 5, enabled: false },
      { actor: 'user:admin-1', now: NOW + 10 },
    );

    expect(updated).toMatchObject({
      name: 'Renamed',
      timeout_ms: 30_000,
      key_strategy: 'round-robin',
      key_max_attempts: 5,
      enabled: 0,
      updated_at: NOW + 10,
    });
    const event = readEvents(row.id).find((entry) => entry.kind === 'provider_updated');
    expect(event?.detail).toBe('name, timeoutMs, keyStrategy, keyMaxAttempts, disabled');
  });

  it('writes_and_logs_nothing_for_a_patch_that_changes_nothing', () => {
    const row = createImageProvider();

    const same = updateProvider(
      row.id,
      { name: 'Primary', enabled: true, timeoutMs: 120_000 },
      { actor: 'user:admin-1', now: NOW + 99 },
    );

    expect(same.updated_at).toBe(NOW);
    expect(readEvents(row.id).filter((entry) => entry.kind === 'provider_updated')).toEqual([]);
  });

  it('lets_an_upstream_change_only_the_case_of_its_own_name', () => {
    const row = createImageProvider({ name: 'seedream' });

    expect(updateProvider(row.id, { name: 'Seedream' }, ADMIN_CONTEXT).name).toBe('Seedream');
  });

  it('refuses_a_rename_onto_a_sibling_name', () => {
    createImageProvider({ name: 'A' });
    const second = createImageProvider({ name: 'B' });

    expect(() => updateProvider(second.id, { name: 'a' }, ADMIN_CONTEXT)).toThrow(
      CapabilityConflictError,
    );
  });

  it('merges_patched_params_over_the_stored_ones_before_validating', () => {
    const row = createSpeechProvider({ params: { resourceId: 'seed-tts-1.0' } });

    const updated = updateProvider(
      row.id,
      { params: { defaultVoice: 'zh_female_linjianvhai_moon_bigtts' } },
      ADMIN_CONTEXT,
    );

    expect(parseProviderParams(updated)).toEqual({
      resourceId: 'seed-tts-1.0',
      defaultVoice: 'zh_female_linjianvhai_moon_bigtts',
    });
    expect(() => updateProvider(row.id, { params: 'nope' }, ADMIN_CONTEXT)).toThrow(
      ProviderValidationError,
    );
    expect(() => updateProvider(row.id, { params: { resourceId: 'bad' } }, ADMIN_CONTEXT)).toThrow(
      ProviderValidationError,
    );
  });

  it('forgets_earlier_test_results_when_the_endpoint_changes_but_not_for_a_rename', () => {
    const row = createImageProvider();
    execute(
      `UPDATE capability_providers SET last_test_outcome = 'ok', last_test_at = ?,
         last_test_latency_ms = 5, last_test_reason = 'fine', last_live_ok = 1, last_live_at = ?
       WHERE id = ?`,
      [NOW, NOW, row.id],
    );

    updateProvider(row.id, { name: 'Other name' }, ADMIN_CONTEXT);
    expect(getProvider(row.id)?.last_test_outcome).toBe('ok');

    updateProvider(row.id, { baseUrl: 'https://ark.example.com' }, ADMIN_CONTEXT);
    expect(getProvider(row.id)).toMatchObject({
      last_test_outcome: null,
      last_test_at: null,
      last_test_reason: null,
      last_live_ok: null,
      last_live_at: null,
    });
  });

  it('moves_an_upstream_to_a_new_index_and_keeps_positions_dense', () => {
    const a = createImageProvider({ name: 'A' });
    const b = createImageProvider({ name: 'B' });
    const c = createImageProvider({ name: 'C' });

    updateProvider(c.id, { position: 0 }, ADMIN_CONTEXT);

    expect(listProviders('ai_image').map((row) => [row.name, row.position])).toEqual([
      ['C', 0],
      ['A', 1],
      ['B', 2],
    ]);
    updateProvider(c.id, { position: 9 }, ADMIN_CONTEXT);
    expect(listProviders('ai_image').map((row) => row.name)).toEqual(['A', 'B', 'C']);
    expect([a.id, b.id]).not.toContain(c.id);
  });

  it('keeps_the_order_of_other_capabilities_untouched_by_a_move', () => {
    const image = createImageProvider({ name: 'A' });
    createImageProvider({ name: 'B' });
    const voice = createSpeechProvider();

    updateProvider(image.id, { position: 1 }, ADMIN_CONTEXT);

    expect(getProvider(voice.id)?.position).toBe(0);
  });

  it('reports_a_missing_upstream_as_not_found', () => {
    expect(() => updateProvider('missing', { enabled: false }, ADMIN_CONTEXT)).toThrow(
      CapabilityNotFoundError,
    );
  });
});

describe('deleteProvider', () => {
  beforeEach(() => resetMediaPool());

  it('previews_the_credentials_and_live_jobs_it_would_take_with_it', () => {
    const row = createImageProvider();
    addCredentials(row.id, 3);
    insertJob(row.id, 'queued');
    insertJob(row.id, 'running');
    insertJob(row.id, 'succeeded');

    expect(previewProviderDeletion(row.id)).toEqual({ credentialsRemoved: 3, jobsCancelled: 2 });
    expect(getProvider(row.id)).toBeDefined();
  });

  it('cancels_live_jobs_and_keeps_finished_ones_as_evidence', () => {
    const row = createImageProvider();
    const other = createImageProvider({ name: 'Other' });
    const queued = insertJob(row.id, 'queued');
    const running = insertJob(row.id, 'running');
    const succeeded = insertJob(row.id, 'succeeded');
    const failed = insertJob(row.id, 'failed');
    const foreign = insertJob(other.id, 'running');

    const impact = deleteProvider(row.id, { actor: 'user:admin-1', now: NOW + 5 });

    expect(impact.jobsCancelled).toBe(2);
    for (const id of [queued, running]) {
      expect(jobRow(id)).toEqual({ status: 'cancelled', error_code: null, finished_at: NOW + 5 });
    }
    expect(jobRow(succeeded).status).toBe('succeeded');
    expect(jobRow(failed).status).toBe('failed');
    expect(jobRow(foreign).status).toBe('running');
  });

  it('clears_the_phase_of_the_jobs_it_cancels_so_a_member_never_reads_cancelled_and_generating', () => {
    const row = createImageProvider();
    const running = insertJob(row.id, 'running');
    execute("UPDATE media_jobs SET phase = 'generating' WHERE id = ?", [running]);

    deleteProvider(row.id, { actor: 'user:admin-1', now: NOW + 5 });

    expect(queryOne('SELECT status, phase FROM media_jobs WHERE id = ?', [running])).toEqual({
      status: 'cancelled',
      phase: null,
    });
  });

  it('removes_the_credentials_and_the_egress_binding_with_the_row', () => {
    const row = createImageProvider();
    addCredentials(row.id, 4);
    const airport = createAirport({
      name: 'Alpha',
      subscriptionUrl: 'https://sub.example.invalid/link?token=fake',
    });
    putProviderEgress(
      { kind: 'capability', id: row.id },
      { mode: 'airport', airportIds: [airport.id] },
      NOW,
    );

    const impact = deleteProvider(row.id, ADMIN_CONTEXT);

    expect(impact.credentialsRemoved).toBe(4);
    expect(getProvider(row.id)).toBeUndefined();
    expect(queryAll('SELECT id FROM capability_credentials WHERE provider_id = ?', [row.id])).toEqual([]);
    expect(queryAll('SELECT provider_id FROM capability_provider_egress')).toEqual([]);
    expect(queryAll('SELECT provider_id FROM capability_provider_egress_airports')).toEqual([]);
    expect(readProviderEgress({ kind: 'capability', id: row.id }).mode).toBe('direct');
  });

  it('keeps_the_timeline_and_records_the_removal', () => {
    const row = createImageProvider();
    addCredentials(row.id, 2);

    deleteProvider(row.id, ADMIN_CONTEXT);

    const kinds = readEvents(row.id).map((event) => event.kind);
    expect(kinds).toContain('provider_created');
    expect(kinds).toContain('provider_removed');
    const removal = readEvents(row.id).find((event) => event.kind === 'provider_removed');
    expect(removal?.detail).toBe('2 credentials removed, 0 jobs cancelled');
  });

  it('renumbers_the_remaining_upstreams', () => {
    const a = createImageProvider({ name: 'A' });
    createImageProvider({ name: 'B' });
    createImageProvider({ name: 'C' });

    deleteProvider(a.id, ADMIN_CONTEXT);

    expect(listProviders('ai_image').map((row) => [row.name, row.position])).toEqual([
      ['B', 0],
      ['C', 1],
    ]);
  });

  it('rolls_everything_back_when_a_step_fails', () => {
    const row = createImageProvider();
    addCredentials(row.id, 2);
    insertJob(row.id, 'running');
    execute('DROP TABLE capability_provider_egress_airports');

    expect(() => deleteProvider(row.id, ADMIN_CONTEXT)).toThrow();

    expect(getProvider(row.id)).toBeDefined();
    expect(jobRow(`job-${row.id}-running`).status).toBe('running');
    expect(queryAll('SELECT id FROM capability_credentials WHERE provider_id = ?', [row.id])).toHaveLength(2);
  });

  it('reports_a_missing_upstream_as_not_found', () => {
    expect(() => deleteProvider('missing', ADMIN_CONTEXT)).toThrow(CapabilityNotFoundError);
    expect(() => previewProviderDeletion('missing')).toThrow(CapabilityNotFoundError);
  });

  it('does_not_leak_a_plaintext_key_into_the_deletion_record', () => {
    const row = createImageProvider();
    createCapabilityCredentials(row.id, { keys: ['sk-live-secret-value-123456789'] }, ADMIN_CONTEXT);

    deleteProvider(row.id, ADMIN_CONTEXT);

    expect(JSON.stringify(readEvents(row.id))).not.toContain('sk-live-secret');
  });
});
