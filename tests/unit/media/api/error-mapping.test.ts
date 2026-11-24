import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { respondToMediaError } from '@/app/api/v1/media/_shared';
import { POST as postImages } from '@/app/api/v1/media/images/generations/route';
import { EgressEngineError, EgressError } from '@/lib/egress/types';
import { FAILURE_HTTP } from '@/lib/media/classify';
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
  MediaAssetNotFoundError,
  MediaError,
  MediaValidationError,
  NoCredentialError,
  ProbeThrottledError,
  ProviderValidationError,
  RemoteUrlRejectedError,
  StorageQuotaExceededError,
  type UrlSource,
} from '@/lib/media/errors';
import {
  MEDIA_ERROR_CODES,
  type CapabilityFailure,
  type MediaErrorCode,
} from '@/lib/media/types';
import {
  apiRequest,
  beginMediaApiTest,
  makeMember,
  readError,
  type MediaApiWorld,
} from './fixtures';

interface Answer {
  status: number;
  error: { message: string; code?: string; [extra: string]: unknown };
  retryAfter: string | null;
}

async function answerOf(error: unknown): Promise<Answer> {
  const response = respondToMediaError(error, 'test');
  const body = (await response.json()) as { error: Answer['error'] };
  const retryAfter = response.headers.get('retry-after');
  return { status: response.status, error: body.error, retryAfter };
}

/** Section 7.5 written out in full, independently of `MEDIA_ERROR_STATUS`. */
const DOCUMENTED_STATUS: Record<string, number> = {
  invalid_request: 400,
  text_too_long: 400,
  invalid_cursor: 400,
  no_credential: 400,
  confirm_required: 400,
  authentication_error: 401,
  capability_disabled: 403,
  tier_denied: 403,
  not_found: 404,
  job_already_finished: 409,
  scope_changed: 409,
  conflict: 409,
  request_too_large: 413,
  asset_too_large: 413,
  storage_quota_exceeded: 413,
  unsupported_media: 415,
  content_rejected: 422,
  quota_exceeded: 429,
  too_many_inflight: 429,
  too_many_jobs: 429,
  upstream_rate_limited: 429,
  probe_throttled: 429,
  upstream_unavailable: 502,
  invalid_provider_response: 502,
  capability_not_configured: 503,
  capability_unavailable: 503,
  egress_unavailable: 503,
  upstream_timeout: 504,
};

describe('the error table of the client surface (section 7.5)', () => {
  it('documents_exactly_the_twenty_eight_codes_of_the_spec', () => {
    expect([...MEDIA_ERROR_CODES].sort()).toEqual(Object.keys(DOCUMENTED_STATUS).sort());
  });

  it.each(Object.entries(DOCUMENTED_STATUS))('answers_%s_with_status_%i', async (code, status) => {
    const answer = await answerOf(new MediaError(code as (typeof MEDIA_ERROR_CODES)[number], 'm'));

    expect(answer.status).toBe(status);
    expect(answer.error.code).toBe(code);
  });
});

describe('every error class becomes a documented answer', () => {
  type Make = () => unknown;
  type ClassCase = [name: string, make: Make, status: number, code: string];
  const validation = (code: MediaErrorCode): Make => () => new MediaValidationError('x', code);
  const rejected = (source: UrlSource): Make => () => new RemoteUrlRejectedError('no', source);
  const adapter =
    (code: 'invalid_request' | 'invalid_provider_response'): Make =>
    () =>
      new AdapterContractError(code, 'bad');

  const CLASSES: ClassCase[] = [
    ['MediaValidationError', validation('invalid_request'), 400, 'invalid_request'],
    ['MediaValidationError(text)', validation('text_too_long'), 400, 'text_too_long'],
    ['MediaValidationError(cursor)', validation('invalid_cursor'), 400, 'invalid_cursor'],
    [
      'ProviderValidationError',
      () => new ProviderValidationError('x', 'name'),
      400,
      'invalid_request',
    ],
    ['AssetTooLargeError', () => new AssetTooLargeError(256 * 1048576), 413, 'asset_too_large'],
    [
      'StorageQuotaExceededError',
      () => new StorageQuotaExceededError(2, 1),
      413,
      'storage_quota_exceeded',
    ],
    ['AssetDownloadError', () => new AssetDownloadError('broken'), 502, 'upstream_unavailable'],
    ['AssetMimeError', () => new AssetMimeError('svg'), 415, 'unsupported_media'],
    ['RemoteUrlRejectedError(client)', rejected('client'), 400, 'invalid_request'],
    ['RemoteUrlRejectedError(admin)', rejected('admin'), 400, 'invalid_request'],
    ['RemoteUrlRejectedError(upstream)', rejected('upstream'), 502, 'upstream_unavailable'],
    ['MediaAssetNotFoundError', () => new MediaAssetNotFoundError(), 404, 'not_found'],
    ['CapabilityNotFoundError', () => new CapabilityNotFoundError(), 404, 'not_found'],
    ['CapabilityConflictError', () => new CapabilityConflictError('taken'), 409, 'conflict'],
    [
      'CapabilityScopeChangedError',
      () => new CapabilityScopeChangedError(3),
      409,
      'scope_changed',
    ],
    [
      'JobAlreadyFinishedError',
      () => new JobAlreadyFinishedError(),
      409,
      'job_already_finished',
    ],
    ['ProbeThrottledError', () => new ProbeThrottledError(4), 429, 'probe_throttled'],
    ['ConfirmRequiredError', () => new ConfirmRequiredError(), 400, 'confirm_required'],
    ['NoCredentialError', () => new NoCredentialError(), 400, 'no_credential'],
    ['EgressError', () => new EgressError('pool empty'), 503, 'egress_unavailable'],
    ['EgressEngineError', () => new EgressEngineError('core off'), 503, 'egress_unavailable'],
    ['AdapterContractError(request)', adapter('invalid_request'), 400, 'invalid_request'],
    [
      'AdapterContractError(response)',
      adapter('invalid_provider_response'),
      502,
      'invalid_provider_response',
    ],
  ];

  it.each(CLASSES)('maps_%s_to_its_status_and_code', async (_name, make, status, code) => {
    const answer = await answerOf(make());

    expect(answer.status).toBe(status);
    expect(answer.error.code).toBe(code);
    expect(typeof answer.error.message).toBe('string');
  });

  it('carries_the_changed_count_of_a_bulk_scope_and_the_retry_hint_of_a_throttle', async () => {
    expect((await answerOf(new CapabilityScopeChangedError(3))).error.actual).toBe(3);
    expect((await answerOf(new ProbeThrottledError(4))).retryAfter).toBe('4');
  });

  it('names_the_offending_field_in_the_message_and_as_a_field_property', async () => {
    const fault = new MediaValidationError('must be a non-empty string', 'invalid_request', 'text');

    const answer = await answerOf(fault);

    expect(answer.error).toMatchObject({
      message: 'text: must be a non-empty string',
      field: 'text',
    });
  });

  it('does_not_repeat_a_field_name_the_message_already_carries', async () => {
    const fault = new AdapterContractError('invalid_request', 'prompt is required', 'prompt');

    const answer = await answerOf(fault);

    expect(answer.error).toMatchObject({ message: 'prompt is required', field: 'prompt' });
  });

  it('omits_the_field_property_when_the_error_names_no_field', async () => {
    const answer = await answerOf(new MediaValidationError('bad'));

    expect(answer.error).not.toHaveProperty('field');
  });
});

describe('upstream failures reach the client through the classifier table (section 5.9)', () => {
  const DOCUMENTED: Record<CapabilityFailure, [number, string]> = {
    invalid_request: [400, 'invalid_request'],
    content_rejected: [422, 'content_rejected'],
    rate_limited: [429, 'upstream_rate_limited'],
    invalid_credentials: [503, 'capability_unavailable'],
    quota_exhausted: [503, 'capability_unavailable'],
    not_entitled: [503, 'capability_unavailable'],
    upstream_misconfigured: [503, 'capability_unavailable'],
    upstream_error: [502, 'upstream_unavailable'],
    timeout: [504, 'upstream_timeout'],
    unreachable: [502, 'upstream_unavailable'],
    submission_unknown: [502, 'upstream_unavailable'],
    invalid_provider_response: [502, 'invalid_provider_response'],
    aborted: [502, 'upstream_unavailable'],
  };

  it('covers_every_classified_failure', () => {
    expect(Object.keys(DOCUMENTED).sort()).toEqual(Object.keys(FAILURE_HTTP).sort());
  });

  it.each(Object.entries(DOCUMENTED))('answers_%s_as_documented', async (failure, expected) => {
    const [status, code] = expected;
    const answer = await answerOf(new CapabilityRequestError(failure as CapabilityFailure, 'm'));

    expect(answer.status).toBe(status);
    expect(answer.error.code).toBe(code);
  });

  it.each([
    'invalid_credentials',
    'quota_exhausted',
    'not_entitled',
    'upstream_misconfigured',
  ] as const)('tells_the_client_nothing_about_the_operator_problem_%s', async (failure) => {
    const logged = new CapabilityRequestError(
      failure,
      'HTTP 401: the upstream rejected the credential ({"error":"bad key ending 4242"})',
    );

    const answer = await answerOf(logged);

    expect(answer.error.message).toBe(
      'this capability is temporarily unavailable; try again later',
    );
    expect(JSON.stringify(answer)).not.toMatch(/HTTP 401|4242|credential/);
  });

  it('keeps_the_moderation_refusal_actionable_without_quoting_the_upstream', async () => {
    const answer = await answerOf(
      new CapabilityRequestError('content_rejected', 'HTTP 400: refused ({"code":"Sensitive"})'),
    );

    expect(answer.error.message).toMatch(/change the prompt/);
    expect(JSON.stringify(answer)).not.toContain('Sensitive');
  });

  it('never_quotes_the_operator_message_of_any_classified_failure', async () => {
    for (const failure of Object.keys(DOCUMENTED) as CapabilityFailure[]) {
      const answer = await answerOf(
        new CapabilityRequestError(failure, 'OPERATOR-DETAIL https://ark.internal.example/x'),
      );

      expect(JSON.stringify(answer), failure).not.toContain('OPERATOR-DETAIL');
    }
  });

  it('turns_the_retry_after_of_a_rate_limit_into_whole_seconds', async () => {
    const slow = new CapabilityRequestError('rate_limited', 'slow', { retryAfterMs: 7_200 });

    const answer = await answerOf(slow);

    expect(answer.retryAfter).toBe('8');
  });

  it('suggests_thirty_seconds_when_the_upstream_gave_no_retry_hint', async () => {
    const answer = await answerOf(new CapabilityRequestError('rate_limited', 'slow'));

    expect(answer.retryAfter).toBe('30');
  });

  it('tells_the_client_whether_the_request_ever_left_the_machine (spec CG 4.7)', async () => {
    // One code, four situations: only `unreachable` means nothing was sent, so only it is retryable.
    const unsent = await answerOf(new CapabilityRequestError('unreachable', 'm'));
    expect(unsent.error).toMatchObject({ code: 'upstream_unavailable', retryable: true });
    const answered = await answerOf(new CapabilityRequestError('upstream_error', 'm'));
    expect(answered.error).toMatchObject({ code: 'upstream_unavailable', retryable: false });
    const unknown = await answerOf(new CapabilityRequestError('submission_unknown', 'm'));
    expect(unknown.error).toMatchObject({ code: 'upstream_unavailable', retryable: false });
    const cancelled = await answerOf(new CapabilityRequestError('aborted', 'm'));
    expect(cancelled.error).toMatchObject({ code: 'upstream_unavailable', retryable: false });
  });

  it('answers_the_same_question_for_the_egress_path_by_requestSent (spec CG 4.7)', async () => {
    // Same error class, two conclusions: the tunnel never got the bytes, or it did.
    const neverSent = await answerOf(new EgressError('pool empty', { requestSent: false }));
    expect(neverSent.error).toMatchObject({ code: 'egress_unavailable', retryable: true });
    const maybeSent = await answerOf(new EgressError('node died mid-call', { requestSent: true }));
    expect(maybeSent.error).toMatchObject({ code: 'egress_unavailable', retryable: false });
  });

  it('hands_the_agent_a_readable_envelope_with_the_verdict_last (spec CG 4.7)', async () => {
    // The digest parser finds `retryable` only because it reads the untruncated text; this asserts
    // the shape it is looking for, not an implementation detail: `{ message, code, retryable }`.
    const answer = await answerOf(new CapabilityRequestError('unreachable', 'm'));
    expect(Object.keys(answer.error)).toEqual(['message', 'code', 'retryable']);
    expect(JSON.stringify(answer.error).endsWith(':true}')).toBe(true);
    // Last field of the envelope, so a client keeping the tail of the body still finds it.
    expect(JSON.stringify(answer.error).endsWith('"retryable":true}')).toBe(true);
  });

  it('sends_no_retry_hint_for_a_failure_that_is_not_a_rate_limit', async () => {
    const late = new CapabilityRequestError('timeout', 'late', { retryAfterMs: 5_000 });

    const answer = await answerOf(late);

    expect(answer.retryAfter).toBeNull();
  });
});

describe('what is not a known error', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ['an Error', new Error('boom: secret-token-123')],
    ['a TypeError', new TypeError('cannot read secret-token-123')],
    ['a thrown string', 'secret-token-123'],
    ['undefined', undefined],
  ])('answers_500_internal_error_for_%s_without_echoing_it', async (_label, thrown) => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const answer = await answerOf(thrown);

    expect(answer).toMatchObject({ status: 500, error: { code: 'internal_error' } });
    expect(JSON.stringify(answer)).not.toContain('secret-token-123');
    expect(logged).toHaveBeenCalledTimes(1);
  });

  it('never_answers_a_client_error_class_with_a_5xx_that_is_not_documented', async () => {
    const clientFaults = [
      new MediaValidationError('x'),
      new RemoteUrlRejectedError('x', 'client'),
      new AdapterContractError('invalid_request', 'x'),
      new AssetMimeError('x'),
      new StorageQuotaExceededError(2, 1),
    ];

    for (const fault of clientFaults) {
      expect((await answerOf(fault)).status, fault.constructor.name).toBeLessThan(500);
    }
  });
});

describe('reading the request body (section 7.1)', () => {
  let world: MediaApiWorld;
  beforeEach(() => {
    world = beginMediaApiTest({ MEDIA_REQUEST_MAX_BYTES_MB: '1' });
  });
  afterEach(() => world.dispose());

  function post(body: string): Promise<Response> {
    const alice = makeMember('alice');
    return postImages(
      new Request('http://gateway.test/api/v1/media/images/generations', {
        method: 'POST',
        headers: { ...alice.cookie, 'content-type': 'application/json' },
        body,
      }),
    );
  }

  it('answers_413_request_too_large_for_a_body_over_the_media_limit', async () => {
    const response = await post(JSON.stringify({ prompt: 'x'.repeat(1_200_000) }));

    expect(response.status).toBe(413);
    expect((await readError(response)).code).toBe('request_too_large');
  });

  it.each([
    ['an empty body', ''],
    ['text that is not JSON', 'prompt=a cat'],
    ['a JSON array', '[1,2]'],
    ['a JSON string', '"a cat"'],
    ['JSON null', 'null'],
  ])('answers_400_invalid_request_for_%s', async (_label, body) => {
    const response = await post(body);

    expect(response.status).toBe(400);
    expect((await readError(response)).code).toBe('invalid_request');
    expect(world.stub.calls).toEqual([]);
  });

  it('checks_the_credentials_before_it_reads_the_body', async () => {
    const body = { prompt: 'x'.repeat(1_200_000) };

    const response = await postImages(
      apiRequest('POST', '/api/v1/media/images/generations', { body }),
    );

    expect(response.status).toBe(401);
  });
});
