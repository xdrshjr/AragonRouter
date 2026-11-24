import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execute, queryOne } from '@/lib/db';
import { EgressEngineError, EgressError } from '@/lib/egress/types';
import {
  AdapterContractError,
  AssetDownloadError,
  AssetMimeError,
  AssetTooLargeError,
  CapabilityConflictError,
  CapabilityNotFoundError,
  CapabilityRequestError,
  CapabilityScopeChangedError,
  ConfirmRequiredError,
  JobAlreadyFinishedError,
  MEDIA_ERROR_STATUS,
  MediaAssetNotFoundError,
  MediaError,
  MediaValidationError,
  NoCredentialError,
  ProbeThrottledError,
  ProviderValidationError,
  RemoteUrlRejectedError,
  StorageQuotaExceededError,
} from '@/lib/media/errors';
import { respondToMediaError } from '@/app/api/v1/media/_shared';
import {
  CLIENT_FAILURE_MESSAGES,
  failureClientFields,
  failureDetailField,
  failureLogFields,
  logMediaRequest,
} from '@/lib/media/logging';
import { MEDIA_ERROR_CODES } from '@/lib/media/types';
import type { CapabilityFailure } from '@/lib/media/types';
import { NOW, memberCaller, memberKeyCaller, systemKeyCaller } from './caller-fixtures';
import { closeWorld, openWorld, readLogRows, type GatewayWorld } from './gateway/gateway-fixtures';

describe('the media log row', () => {
  let world: GatewayWorld;

  beforeEach(() => {
    world = openWorld();
  });

  afterEach(() => {
    closeWorld(world);
  });

  it('writes_a_media_row_with_null_tokens_and_every_media_column', () => {
    const id = logMediaRequest({
      path: '/api/v1/media/images/generations',
      capability: 'ai_image',
      caller: memberKeyCaller(),
      status: 200,
      latencyMs: 1234,
      model: 'doubao-seedream-5-0-260128',
      upstream: 'Primary',
      providerId: 'provider-1',
      credentialId: 'credential-1',
      jobId: 'job-1',
      assetId: 'asset-1',
      error: null,
      stream: false,
      attempts: 2,
      credentialAttempts: 3,
      egress: { airportId: 'airport-1', nodeId: 'node-1', nodeName: 'HK-1', attempts: 4 },
      now: NOW,
    });

    expect(id).toBeTruthy();
    const row = queryOne<Record<string, unknown>>('SELECT * FROM request_logs WHERE id = ?', [id]);
    expect(row).toMatchObject({
      created_at: NOW,
      protocol: 'media',
      path: '/api/v1/media/images/generations',
      model: 'doubao-seedream-5-0-260128',
      upstream: 'Primary',
      status: 200,
      latency_ms: 1234,
      input_tokens: null,
      output_tokens: null,
      api_key_id: 'key-member-1',
      error: null,
      stream: 0,
      attempts: 2,
      credential_id: 'credential-1',
      credential_attempts: 3,
      egress_airport_id: 'airport-1',
      egress_node_id: 'node-1',
      egress_node_name: 'HK-1',
      egress_attempts: 4,
      capability: 'ai_image',
      capability_provider_id: 'provider-1',
      job_id: 'job-1',
      asset_id: 'asset-1',
      user_id: 'user-1',
    });
  });

  it('keeps_the_failure_code_in_error_and_the_sentence_in_error_detail', () => {
    logMediaRequest({
      path: '/api/v1/media/videos/generations',
      capability: 'ai_video',
      caller: memberCaller(),
      status: 502,
      latencyMs: 271,
      error: 'unreachable',
      errorDetail: 'no HTTP answer: fetch failed: connect ETIMEDOUT 180.184.47.154:443',
      now: NOW,
    });

    // Two columns for two audiences: `error` is the enumerable code the console filters on,
    // `error_detail` is what tells an operator whether the call ever left this host.
    expect(readLogRows()[0]).toMatchObject({
      error: 'unreachable',
      error_detail: 'no HTTP answer: fetch failed: connect ETIMEDOUT 180.184.47.154:443',
    });
  });

  it('leaves_every_optional_column_null_rather_than_zero', () => {
    logMediaRequest({
      path: '/api/v1/media/search/images',
      capability: 'image_search',
      caller: memberCaller(),
      status: 200,
      latencyMs: 5,
    });

    expect(readLogRows()[0]).toMatchObject({
      model: null,
      upstream: null,
      input_tokens: null,
      output_tokens: null,
      api_key_id: null,
      error: null,
      stream: 0,
      attempts: null,
      credential_id: null,
      credential_attempts: null,
      egress_node_name: null,
      egress_attempts: null,
      capability_provider_id: null,
      job_id: null,
      asset_id: null,
    });
  });

  it.each([
    ['units_a_call_consumed', 3, 3],
    ['zero_units_for_a_refunded_call', 0, 0],
    ['no_units_for_a_call_that_is_not_metered', null, null],
  ])('writes_%s', (_name, units, stored) => {
    logMediaRequest({
      path: '/api/v1/media/images/generations',
      capability: 'ai_image',
      caller: memberCaller(),
      status: 200,
      latencyMs: 5,
      units,
    });

    expect(readLogRows()[0]).toMatchObject({ capability_units: stored });
  });

  it('leaves_the_units_null_when_the_caller_of_the_writer_reports_none', () => {
    logMediaRequest({
      path: '/api/v1/media/images/generations',
      capability: 'ai_image',
      caller: memberCaller(),
      status: 200,
      latencyMs: 5,
    });

    expect(readLogRows()[0]).toMatchObject({ capability_units: null });
  });

  it('flags_only_a_streamed_response_as_a_stream', () => {
    const base = {
      path: '/p',
      capability: 'tts',
      caller: memberCaller(),
      status: 200,
      latencyMs: 1,
    };
    logMediaRequest({ ...base, stream: true });
    logMediaRequest(base);

    expect(readLogRows().map((row) => row.stream)).toEqual([1, 0]);
  });

  it.each([
    ['a_session', memberCaller(), 'user-1', null],
    ['a_members_key', memberKeyCaller(), 'user-1', 'key-member-1'],
    ['a_system_key', systemKeyCaller(), null, 'key-system-1'],
  ])('records_who_paid_for_%s', (_name, caller, userId, apiKeyId) => {
    logMediaRequest({ path: '/p', capability: 'ai_image', caller, status: 200, latencyMs: 1 });

    expect(readLogRows()[0]).toMatchObject({ user_id: userId, api_key_id: apiKeyId });
  });

  it('files_a_failure_with_its_stable_error_token', () => {
    logMediaRequest({
      path: '/p',
      capability: 'ai_image',
      caller: memberCaller(),
      status: 422,
      latencyMs: 1,
      error: 'content_rejected',
    });

    expect(readLogRows()[0]).toMatchObject({ status: 422, error: 'content_rejected' });
  });

  it('never_throws_when_the_row_cannot_be_written', () => {
    const complaint = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    execute('DROP TABLE request_logs');

    const id = logMediaRequest({
      path: '/p',
      capability: 'ai_image',
      caller: memberCaller(),
      status: 200,
      latencyMs: 1,
    });

    expect(id).toBeNull();
    expect(complaint).toHaveBeenCalledWith(
      '[media] unable to persist request log:',
      expect.anything(),
    );
  });
});

describe('failureLogFields', () => {
  it('maps_every_error_code_to_its_documented_status_and_keeps_the_code', () => {
    for (const code of MEDIA_ERROR_CODES) {
      const fields = failureLogFields(new MediaError(code, 'x'));
      expect(fields).toEqual({ status: MEDIA_ERROR_STATUS[code], error: code });
    }
  });

  it.each([
    ['a_validation_error', new MediaValidationError('bad'), 400, 'invalid_request'],
    [
      'a_validation_error_with_a_code',
      new MediaValidationError('long', 'text_too_long'),
      400,
      'text_too_long',
    ],
    ['an_oversize_artifact', new AssetTooLargeError(1048576), 413, 'asset_too_large'],
    [
      'a_full_account',
      new StorageQuotaExceededError(2097152, 1048576),
      413,
      'storage_quota_exceeded',
    ],
    ['a_failed_download', new AssetDownloadError('x'), 502, 'upstream_unavailable'],
    ['an_unsupported_type', new AssetMimeError('x'), 415, 'unsupported_media'],
    [
      'a_client_url_the_guard_refused',
      new RemoteUrlRejectedError('x', 'client'),
      400,
      'invalid_request',
    ],
    [
      'an_admin_url_the_guard_refused',
      new RemoteUrlRejectedError('x', 'admin'),
      400,
      'invalid_request',
    ],
    [
      'an_upstream_url_the_guard_refused',
      new RemoteUrlRejectedError('x', 'upstream'),
      502,
      'upstream_unavailable',
    ],
    ['a_missing_asset', new MediaAssetNotFoundError(), 404, 'not_found'],
    ['an_admin_validation_error', new ProviderValidationError('x', 'name'), 400, 'invalid_request'],
    ['a_missing_capability_record', new CapabilityNotFoundError(), 404, 'not_found'],
    ['a_name_clash', new CapabilityConflictError('x'), 409, 'conflict'],
    ['a_changed_scope', new CapabilityScopeChangedError(3), 409, 'scope_changed'],
    ['a_throttled_probe', new ProbeThrottledError(4), 429, 'probe_throttled'],
    ['a_missing_confirmation', new ConfirmRequiredError(), 400, 'confirm_required'],
    ['a_missing_credential', new NoCredentialError(), 400, 'no_credential'],
    ['a_finished_job', new JobAlreadyFinishedError(), 409, 'job_already_finished'],
    ['an_exhausted_egress_plan', new EgressError('no node'), 503, 'egress_unavailable'],
    ['a_broken_egress_engine', new EgressEngineError('no core'), 503, 'egress_unavailable'],
    [
      'a_bad_request_field_from_an_adapter',
      new AdapterContractError('invalid_request', 'x', 'size'),
      400,
      'invalid_request',
    ],
    [
      'an_unusable_upstream_answer_from_an_adapter',
      new AdapterContractError('invalid_provider_response', 'x'),
      502,
      'invalid_provider_response',
    ],
    ['an_unexpected_error', new Error('secret detail'), 500, 'internal_error'],
    ['something_thrown_that_is_not_an_error', 'oops', 500, 'internal_error'],
    ['nothing', null, 500, 'internal_error'],
  ])('maps_%s', (_name, error, status, token) => {
    expect(failureLogFields(error)).toEqual({ status, error: token });
  });

  it.each<[CapabilityFailure, number]>([
    ['invalid_request', 400],
    ['content_rejected', 422],
    ['rate_limited', 429],
    ['invalid_credentials', 503],
    ['quota_exhausted', 503],
    ['not_entitled', 503],
    ['upstream_misconfigured', 503],
    ['upstream_error', 502],
    ['timeout', 504],
    ['unreachable', 502],
    ['submission_unknown', 502],
    ['invalid_provider_response', 502],
    ['aborted', 502],
  ])('logs_the_upstream_failure_%s_as_%i_with_the_failure_as_the_token', (failure, status) => {
    const error = new CapabilityRequestError(failure, 'x');
    expect(failureLogFields(error)).toEqual({ status, error: failure });
  });
});

describe('failureDetailField', () => {
  it('prefixes_a_failure_that_never_got_an_http_answer', () => {
    // The sentence the diagnosis needed and could not find: which address, which syscall.
    // `upstreamStatus` is null exactly when nothing came back.
    const error = new CapabilityRequestError(
      'unreachable',
      'fetch failed: connect ETIMEDOUT 180.184.47.154:443',
    );

    expect(failureDetailField(error)).toBe(
      'no HTTP answer: fetch failed: connect ETIMEDOUT 180.184.47.154:443',
    );
  });

  it('leaves_an_answered_failure_alone_so_the_status_is_not_written_twice', () => {
    const error = new CapabilityRequestError('upstream_error', 'HTTP 502: the upstream failed', {
      upstreamStatus: 502,
    });

    expect(failureDetailField(error)).toBe('HTTP 502: the upstream failed');
  });

  it('records_nothing_when_the_failure_carries_no_transport_sentence', () => {
    // A refusal never reached a socket: the code is the whole story, and the column keeps
    // NULL so a reader can tell "nothing to say" from "said nothing".
    expect(failureDetailField(new MediaError('quota_exceeded', 'x'))).toBeNull();
    expect(failureDetailField(new EgressError('no node'))).toBeNull();
    expect(failureDetailField(new Error('boom'))).toBeNull();
    expect(failureDetailField(undefined)).toBeNull();
  });
});

describe('failureClientFields', () => {
  it.each<[CapabilityFailure, string]>([
    ['invalid_request', 'invalid_request'],
    ['content_rejected', 'content_rejected'],
    ['rate_limited', 'upstream_rate_limited'],
    ['invalid_credentials', 'capability_unavailable'],
    ['quota_exhausted', 'capability_unavailable'],
    ['not_entitled', 'capability_unavailable'],
    ['upstream_misconfigured', 'capability_unavailable'],
    ['upstream_error', 'upstream_unavailable'],
    ['timeout', 'upstream_timeout'],
    ['unreachable', 'upstream_unavailable'],
    ['submission_unknown', 'upstream_unavailable'],
    ['invalid_provider_response', 'invalid_provider_response'],
  ])('reports_the_upstream_failure_%s_to_a_client_as_%s', (failure, code) => {
    const error = new CapabilityRequestError(failure, 'HTTP 401: detail');
    expect(failureClientFields(error).code).toBe(code);
  });

  it.each<CapabilityFailure>([
    'invalid_credentials',
    'quota_exhausted',
    'not_entitled',
    'upstream_misconfigured',
  ])('says_nothing_about_why_when_the_failure_is_%s', (failure) => {
    const error = new CapabilityRequestError(failure, 'HTTP 401: bad key sk-abc');
    const { message } = failureClientFields(error);

    expect(message).toBe('this capability is temporarily unavailable; try again later');
  });

  it('words_a_failure_the_client_can_act_on_with_its_own_sentence', () => {
    const error = new CapabilityRequestError('content_rejected', 'HTTP 400: Sensitive');
    const { message } = failureClientFields(error);

    expect(message).toBe(
      'the content was refused by the provider moderation; change the prompt',
    );
  });

  it.each(Object.keys(CLIENT_FAILURE_MESSAGES) as CapabilityFailure[])(
    'never_quotes_the_operator_message_of_%s',
    (failure) => {
      const logged = 'HTTP 500: the upstream failed ({stub: induced failure}) sk-abc';
      const { message } = failureClientFields(new CapabilityRequestError(failure, logged));

      expect(message).toBe(CLIENT_FAILURE_MESSAGES[failure]);
      expect(message).not.toMatch(/HTTP \d{3}|stub:|sk-abc/);
    },
  );

  it.each(Object.keys(CLIENT_FAILURE_MESSAGES) as CapabilityFailure[])(
    'words_%s_alike_in_a_batch_entry_and_in_a_whole_request_answer',
    async (failure) => {
      const error = new CapabilityRequestError(failure, 'OPERATOR-DETAIL');

      const answer = await respondToMediaError(error, 'test').json();

      expect(answer.error.message).toBe(failureClientFields(error).message);
      expect(answer.error.code).toBe(failureClientFields(error).code);
    },
  );

  it('uses_the_typed_error_as_it_is', () => {
    const typed = new MediaValidationError('count is wrong', 'invalid_request', 'count');
    expect(failureClientFields(typed)).toEqual({
      code: 'invalid_request',
      message: 'count is wrong',
    });
    expect(failureClientFields(new AssetMimeError('not an image')).code).toBe('unsupported_media');
  });

  it('hides_the_node_behind_an_egress_failure', () => {
    const fields = failureClientFields(new EgressError('no healthy egress node for "hk-1"'));

    expect(fields.code).toBe('egress_unavailable');
    expect(fields.message).not.toContain('hk-1');
  });

  it('never_echoes_an_unexpected_error', () => {
    expect(failureClientFields(new Error('password=hunter2'))).toEqual({
      code: 'internal_error',
      message: 'internal server error',
    });
  });
});
