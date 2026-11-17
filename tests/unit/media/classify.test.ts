import { describe, expect, it } from 'vitest';
import {
  FAILURE_HTTP,
  MODERATION_BRANCHES,
  NOT_ENTITLED_BRANCHES,
  classifyCapabilityOutcome,
  failureToHttp,
  type ClassifyInput,
} from '@/lib/media/classify';
import { MEDIA_ERROR_CODES, type CapabilityFailure } from '@/lib/media/types';
import { MEDIA_ERROR_STATUS } from '@/lib/media/errors';
import type { RetryKind } from '@/lib/media/types';
import type { CredentialOutcomeKind } from '@/lib/provider-credentials/health';

const NOW = 1_700_000_000_000;

function classify(overrides: Partial<ClassifyInput> = {}) {
  return classifyCapabilityOutcome({
    presetId: 'pexels',
    status: 200,
    bodyPeek: '',
    retryAfter: null,
    networkPhase: 'none',
    idempotent: false,
    now: NOW,
    ...overrides,
  });
}

/** The three columns of the §5.9 table that decide what happens next. */
function triple(overrides: Partial<ClassifyInput>): [CapabilityFailure | null, RetryKind, string] {
  const result = classify(overrides);
  return [result.failure, result.retry, result.kind];
}

const SUCCESS: [null, RetryKind, string] = [null, 'none', 'ok'];
const NOT_ENTITLED: [CapabilityFailure, RetryKind, string] = [
  'not_entitled',
  'credential',
  'model_denied',
];
const CONTENT_REJECTED: [CapabilityFailure, RetryKind, string] = [
  'content_rejected',
  'none',
  'request',
];
const INVALID_REQUEST: [CapabilityFailure, RetryKind, string] = [
  'invalid_request',
  'none',
  'request',
];
const INVALID_CREDENTIALS: [CapabilityFailure, RetryKind, string] = [
  'invalid_credentials',
  'credential',
  'invalid',
];
const QUOTA_EXHAUSTED: [CapabilityFailure, RetryKind, string] = [
  'quota_exhausted',
  'credential',
  'exhausted',
];
const MISCONFIGURED: [CapabilityFailure, RetryKind, string] = [
  'upstream_misconfigured',
  'none',
  'request',
];
const TIMEOUT: [CapabilityFailure, RetryKind, string] = ['timeout', 'provider', 'error'];
const RATE_LIMITED: [CapabilityFailure, RetryKind, string] = [
  'rate_limited',
  'credential',
  'rate_limited',
];
const UPSTREAM_ERROR: [CapabilityFailure, RetryKind, string] = [
  'upstream_error',
  'provider',
  'error',
];
/** Nothing is known about the key, so nothing is booked: `aborted` is a no-op outcome. */
const SUBMISSION_UNKNOWN: [CapabilityFailure, RetryKind, string] = [
  'submission_unknown',
  'none',
  'aborted',
];

describe('§5.9 row: 2xx', () => {
  it.each([200, 201, 202, 204, 299])('answers %i with a success and books it as ok', (status) => {
    const result = classify({ status });
    expect([result.failure, result.retry, result.kind]).toEqual(SUCCESS);
    expect(result.verdict).toEqual({ kind: 'ok', status, message: null, retryAfterMs: null });
    expect(result.message).toBe('');
  });
});

/** One sample per branch, in branch order: the pin that makes a new branch need a new sample. */
const NOT_ENTITLED_SAMPLES: readonly string[] = [
  'Your account has not activated the model doubao-seedance',
  '{"code":"not_entitled"}',
  'PermissionDenied: the api key has no access',
  'The model or endpoint ep-123 does not exist or you do not have access to it.',
  '{"error":{"code":"ModelNotOpen"}}',
  '[resource_id=seed-tts-2.0] requested resource not granted',
  'resource ID is mismatched with speaker related resource',
  'the speaker is not available for this resource',
  '该账号未开通模型服务',
  '[resource_id=seed-tts-2.0] requested grant not found',
  'this voice is not licensed for the resource id',
];

const MODERATION_SAMPLES: readonly string[] = [
  'OutputImageSensitiveContentDetected',
  '{"error":{"code":"moderation_blocked"}}',
  'request rejected by content_policy',
  '提示词违规，请修改',
  '输入内容包含敏感信息',
];

describe('the body feature branches', () => {
  it('pins every not-entitled branch to one sample, in order', () => {
    expect(NOT_ENTITLED_BRANCHES).toHaveLength(NOT_ENTITLED_SAMPLES.length);
    NOT_ENTITLED_BRANCHES.forEach((branch, index) => {
      expect(branch.test(NOT_ENTITLED_SAMPLES[index] ?? '')).toBe(true);
    });
  });

  it('pins every moderation branch to one sample, in order', () => {
    expect(MODERATION_BRANCHES).toHaveLength(MODERATION_SAMPLES.length);
    MODERATION_BRANCHES.forEach((branch, index) => {
      expect(branch.test(MODERATION_SAMPLES[index] ?? '')).toBe(true);
    });
  });

  it('keeps the two vocabularies apart', () => {
    for (const sample of NOT_ENTITLED_SAMPLES) {
      expect(MODERATION_BRANCHES.some((branch) => branch.test(sample))).toBe(false);
    }
    for (const sample of MODERATION_SAMPLES) {
      expect(NOT_ENTITLED_BRANCHES.some((branch) => branch.test(sample))).toBe(false);
    }
  });
});

describe('§5.9 row: 400 / 403 / 404 with a "not entitled" body', () => {
  it.each(NOT_ENTITLED_SAMPLES.map((sample, index) => [index, sample] as const))(
    'reads branch %i as not_entitled, retried on the next credential, books nothing',
    (_index, sample) => {
      expect(triple({ status: 400, bodyPeek: sample })).toEqual(NOT_ENTITLED);
    },
  );

  it.each([400, 403, 404])('applies the body feature to %i', (status) => {
    expect(triple({ status, bodyPeek: 'model has not activated' })).toEqual(NOT_ENTITLED);
  });

  it('ignores the feature on statuses outside the row', () => {
    expect(triple({ status: 422, bodyPeek: 'model not activated' })).toEqual(INVALID_REQUEST);
    expect(triple({ status: 401, bodyPeek: 'no permission' })).toEqual(INVALID_CREDENTIALS);
    expect(triple({ status: 500, bodyPeek: 'no permission' })).toEqual(UPSTREAM_ERROR);
  });

  it('treats an ARK 403 as not entitled even with an empty body', () => {
    expect(triple({ presetId: 'ark-seedream', status: 403 })).toEqual(NOT_ENTITLED);
    expect(triple({ presetId: 'ark-seedance', status: 403 })).toEqual(NOT_ENTITLED);
  });

  it('keeps a plain 403 from any other product a bad credential', () => {
    for (const presetId of ['pexels', 'freesound', 'volcano-tts']) {
      expect(triple({ presetId, status: 403 })).toEqual(INVALID_CREDENTIALS);
    }
  });
});

describe('§5.9 row: 400 / 422 with a moderation body', () => {
  it.each(MODERATION_SAMPLES.map((sample, index) => [index, sample] as const))(
    'reads branch %i as content_rejected, not retried, books nothing',
    (_index, sample) => {
      expect(triple({ status: 400, bodyPeek: sample })).toEqual(CONTENT_REJECTED);
      expect(triple({ status: 422, bodyPeek: sample })).toEqual(CONTENT_REJECTED);
    },
  );

  it('does not read a moderation word on other statuses as a refusal', () => {
    expect(triple({ status: 403, bodyPeek: 'sensitive' })).toEqual(INVALID_CREDENTIALS);
    expect(triple({ status: 500, bodyPeek: 'sensitive' })).toEqual(UPSTREAM_ERROR);
  });
});

describe('§5.9 row: other 400 / 422', () => {
  it.each([400, 422])('reads %i with no feature as invalid_request', (status) => {
    expect(triple({ status, bodyPeek: '{"error":"size is not supported"}' })).toEqual(
      INVALID_REQUEST,
    );
    expect(triple({ status })).toEqual(INVALID_REQUEST);
  });

  it('quotes the upstream summary so the client can fix the field', () => {
    const result = classify({ status: 400, bodyPeek: '{"error":"size is not supported"}' });
    expect(result.message).toContain('HTTP 400');
    expect(result.message).toContain('size is not supported');
  });
});

describe('§5.9 rows: 401 and 403', () => {
  it('reads 401 as an invalid credential, rotated and booked as invalid', () => {
    expect(triple({ status: 401 })).toEqual(INVALID_CREDENTIALS);
  });

  it('reads a generic 403 the same way', () => {
    expect(triple({ status: 403, bodyPeek: 'forbidden' })).toEqual(INVALID_CREDENTIALS);
  });

  it('reads an Unsplash 403 as a rate limit, rotated and booked as rate_limited', () => {
    const result = classify({ presetId: 'unsplash', status: 403, bodyPeek: 'Rate Limit Exceeded' });
    expect([result.failure, result.retry, result.kind]).toEqual(RATE_LIMITED);
    expect(result.verdict.kind).toBe('rate_limited');
  });

  it('keeps Unsplash 401 a bad credential', () => {
    expect(triple({ presetId: 'unsplash', status: 401 })).toEqual(INVALID_CREDENTIALS);
  });
});

describe('§5.9 row: 402 and balance wording', () => {
  it('reads 402 as an empty wallet, booked as exhausted', () => {
    expect(triple({ status: 402 })).toEqual(QUOTA_EXHAUSTED);
  });

  it.each([
    [400, 'insufficient_quota'],
    [403, 'Your account balance is too low'],
    [429, '{"code":"insufficient_user_quota","message":"用户额度不足"}'],
    [403, 'billing issue'],
  ])('reads %i with the body "%s" as quota_exhausted', (status, bodyPeek) => {
    expect(triple({ status, bodyPeek })).toEqual(QUOTA_EXHAUSTED);
  });

  it('puts an empty wallet ahead of the per-product readings and the other features', () => {
    expect(
      triple({ presetId: 'ark-seedance', status: 403, bodyPeek: 'credit balance exhausted' }),
    ).toEqual(QUOTA_EXHAUSTED);
    expect(
      triple({ presetId: 'unsplash', status: 403, bodyPeek: 'quota exceeded' }),
    ).toEqual(QUOTA_EXHAUSTED);
  });

  it('does not read balance wording on an HTML 404 page as an empty wallet', () => {
    const page = '<html><a href="/billing">Billing</a></html>';
    expect(triple({ status: 404, bodyPeek: page })).toEqual(MISCONFIGURED);
  });
});

describe('§5.9 row: 404', () => {
  it('reads a bare 404 as a misconfigured endpoint, not retried, books nothing', () => {
    expect(triple({ status: 404 })).toEqual(MISCONFIGURED);
  });
});

describe('a poll of an existing task (pollsTask)', () => {
  it('reads a 404 as "not under this key": the next credential is tried, nothing is booked', () => {
    expect(triple({ status: 404, idempotent: true, pollsTask: true })).toEqual([
      'upstream_misconfigured',
      'credential',
      'request',
    ]);
  });

  it('leaves the 404 of a submission and of a search to the table', () => {
    expect(triple({ status: 404, idempotent: false, pollsTask: false })).toEqual(MISCONFIGURED);
    expect(triple({ status: 404, idempotent: true })).toEqual(MISCONFIGURED);
  });

  it('leaves every other status of a poll to the table', () => {
    expect(triple({ status: 401, idempotent: true, pollsTask: true })).toEqual(
      INVALID_CREDENTIALS,
    );
    expect(triple({ status: 500, idempotent: true, pollsTask: true })).toEqual(UPSTREAM_ERROR);
    expect(triple({ status: 429, idempotent: true, pollsTask: true })).toEqual(RATE_LIMITED);
  });
});

describe('§5.9 row: 408 / 425', () => {
  it.each([408, 425])('reads %i as a timeout handled by the next upstream', (status) => {
    expect(triple({ status })).toEqual(TIMEOUT);
    expect(triple({ status, idempotent: true })).toEqual(TIMEOUT);
  });
});

describe('§5.9 row: 429', () => {
  it('reads 429 as a rate limit, rotated and booked as rate_limited', () => {
    expect(triple({ status: 429 })).toEqual(RATE_LIMITED);
  });

  it('reads Retry-After in seconds and as an HTTP date', () => {
    const seconds = classify({ status: 429, retryAfter: '7' });
    expect(seconds.retryAfterMs).toBe(7_000);
    expect(seconds.verdict.retryAfterMs).toBe(7_000);
    const date = classify({ status: 429, retryAfter: new Date(NOW + 30_000).toUTCString() });
    expect(date.retryAfterMs).toBe(30_000);
  });

  it('reports no delay when the header is absent or unusable', () => {
    expect(classify({ status: 429 }).retryAfterMs).toBeNull();
    expect(classify({ status: 429, retryAfter: 'soon' }).retryAfterMs).toBeNull();
  });

  it('takes Retry-After from an Unsplash 403 as well, and from nothing else', () => {
    const unsplash = classify({ presetId: 'unsplash', status: 403, retryAfter: '5' });
    expect(unsplash.retryAfterMs).toBe(5_000);
    expect(classify({ status: 401, retryAfter: '5' }).retryAfterMs).toBeNull();
    expect(classify({ status: 503, retryAfter: '5' }).retryAfterMs).toBeNull();
  });
});

describe('§5.9 rows: 5xx', () => {
  it.each([500, 503])('lets a paid POST retry the next upstream after %i', (status) => {
    expect(triple({ status, idempotent: false })).toEqual(UPSTREAM_ERROR);
    expect(triple({ status, idempotent: true })).toEqual(UPSTREAM_ERROR);
  });

  it.each([500, 501, 502, 503, 504, 520, 521, 522, 523, 524, 599])(
    'lets a read retry after any 5xx (%i)',
    (status) => {
      expect(triple({ status, idempotent: true })).toEqual(UPSTREAM_ERROR);
    },
  );

  // 520 / 522 / 524 widen spec §5.9 / RV-4, which names only 502 and 504.
  it.each([502, 504, 520, 522, 524])(
    'ends a paid POST on %i as submission_unknown: one upstream call, nothing booked (RV-4)',
    (status) => {
      const result = classify({ status, idempotent: false });
      expect([result.failure, result.retry, result.kind]).toEqual(SUBMISSION_UNKNOWN);
      expect(result.verdict.kind).toBe('aborted');
    },
  );

  it('keeps the other 5xx of a paid POST retryable, 521 and 523 (origin down) included', () => {
    for (const status of [500, 501, 503, 505, 507, 521, 523, 525]) {
      expect(triple({ status, idempotent: false })).toEqual(UPSTREAM_ERROR);
    }
  });
});

/** A Volcano TTS failure frame, as the upstream sends it inside an HTTP 200. */
function failureFrame(message: string, code: number | string = 45_000_000): string {
  return JSON.stringify({ code, message });
}

const SUCCESS_FRAME = JSON.stringify({ code: 0, data: 'AAAA' });
const CLOSING_FRAME = JSON.stringify({ code: 20_000_000, message: 'OK' });

function speech(body: string, overrides: Partial<ClassifyInput> = {}) {
  return classify({ presetId: 'volcano-tts', status: 200, bodyPeek: body, ...overrides });
}

function speechTriple(
  body: string,
  overrides: Partial<ClassifyInput> = {},
): [CapabilityFailure | null, RetryKind, string] {
  const result = speech(body, overrides);
  return [result.failure, result.retry, result.kind];
}

describe('Volcano TTS answers a refusal as a failure frame inside HTTP 200', () => {
  it.each(NOT_ENTITLED_SAMPLES.map((sample, index) => [index, sample] as const))(
    'reads not-entitled branch %i in a frame as not_entitled, next credential, books nothing',
    (_index, sample) => {
      expect(speechTriple(failureFrame(sample))).toEqual(NOT_ENTITLED);
    },
  );

  it('reads the frame code in its string form too', () => {
    expect(speechTriple(failureFrame('requested resource not granted', '45000030'))).toEqual(
      NOT_ENTITLED,
    );
  });

  it.each([
    'Invalid X-Api-Key',
    'unauthorized',
    'authentication failed',
    '鉴权失败',
    'the api key is invalid',
  ])('reads the bad-key frame "%s" as invalid_credentials', (message) => {
    expect(speechTriple(failureFrame(message))).toEqual(INVALID_CREDENTIALS);
  });

  it.each(['insufficient_quota', 'account balance is too low', '账户余额不足'])(
    'reads the balance frame "%s" as quota_exhausted',
    (message) => {
      expect(speechTriple(failureFrame(message))).toEqual(QUOTA_EXHAUSTED);
    },
  );

  it.each([
    'quota exceeded for types: concurrency',
    'too many requests',
    'request rate limit reached',
  ])('reads the throttle frame "%s" as a transient limit, not an empty wallet', (message) => {
    expect(speechTriple(failureFrame(message))).toEqual(RATE_LIMITED);
  });

  it('puts a throttle ahead of balance wording, and balance ahead of entitlement', () => {
    expect(speechTriple(failureFrame('quota exceeded: concurrency limit'))).toEqual(RATE_LIMITED);
    expect(speechTriple(failureFrame('balance is too low, permission pending'))).toEqual(
      QUOTA_EXHAUSTED,
    );
  });

  it.each(['service internal error', 'server busy, try later', ''])(
    'reads the unrecognised frame "%s" as an unusable answer: not retried, nothing booked',
    (message) => {
      const result = speech(failureFrame(message, 55_000_000));
      expect([result.failure, result.retry, result.kind]).toEqual([
        'invalid_provider_response',
        'none',
        'aborted',
      ]);
      expect(result.verdict.kind).toBe('aborted');
    },
  );

  it('finds a failure frame that follows audio frames inside the peek', () => {
    const body = [SUCCESS_FRAME, SUCCESS_FRAME, failureFrame('requested resource not granted')];
    expect(speechTriple(body.join('\n'))).toEqual(NOT_ENTITLED);
  });

  it('keeps a body of success frames a success', () => {
    const body = [SUCCESS_FRAME, SUCCESS_FRAME, CLOSING_FRAME].join('\n');
    const result = speech(body);
    expect([result.failure, result.retry, result.kind]).toEqual(SUCCESS);
    expect(result.message).toBe('');
    expect(result.verdict).toEqual({ kind: 'ok', status: 200, message: null, retryAfterMs: null });
  });

  it('keeps an empty body, a non-frame body and a peek cut mid-frame successes', () => {
    expect(speechTriple('')).toEqual(SUCCESS);
    expect(speechTriple('<html>not a frame stream</html>')).toEqual(SUCCESS);
    const cut = `${SUCCESS_FRAME}\n{"code":4500`;
    expect(speechTriple(cut)).toEqual(SUCCESS);
  });

  it('reads only Volcano TTS bodies: another product answering 200 stays a success', () => {
    const body = failureFrame('requested resource not granted');
    expect(speechTriple(body, { presetId: 'pexels' })).toEqual(SUCCESS);
    expect(speechTriple(body, { presetId: 'unsplash' })).toEqual(SUCCESS);
  });

  it('leaves the statuses of a Volcano TTS answer to the table', () => {
    expect(speechTriple('', { status: 401 })).toEqual(INVALID_CREDENTIALS);
    expect(speechTriple('', { status: 429 })).toEqual(RATE_LIMITED);
    expect(speechTriple('', { status: 502, idempotent: false })).toEqual(SUBMISSION_UNKNOWN);
  });

  it('quotes the frame, not the audio, in the message', () => {
    const body = [SUCCESS_FRAME, failureFrame('requested resource not granted')].join('\n');
    const result = speech(body);
    expect(result.message).toContain('HTTP 200');
    expect(result.message).toContain('frame code 45000000');
    expect(result.message).toContain('requested resource not granted');
    expect(result.message).not.toContain('AAAA');
    expect(result.verdict.status).toBe(200);
    expect(result.verdict.message).toBe(result.message);
  });

  it('maps the frame failures onto the documented client answers', () => {
    const answer = (body: string) => {
      const failure = speech(body).failure;
      return failure ? failureToHttp(failure).code : null;
    };
    expect(answer(failureFrame('requested resource not granted'))).toBe('capability_unavailable');
    expect(answer(failureFrame('service internal error'))).toBe('invalid_provider_response');
    expect(answer(failureFrame('too many requests'))).toBe('upstream_rate_limited');
  });
});

describe('§5.9 rows: network errors', () => {
  it.each([true, false])('reads a provable non-delivery as unreachable (idempotent=%s)', (idem) => {
    const result = classify({ status: 0, networkPhase: 'not_sent', idempotent: idem });
    expect([result.failure, result.retry, result.kind]).toEqual([
      'unreachable',
      'provider',
      'aborted',
    ]);
    expect(result.verdict.status).toBeNull();
  });

  it('moves on to another node when the plan still has one', () => {
    const result = classify({ status: 0, networkPhase: 'not_sent', hasOtherNodes: true });
    expect(result.retry).toBe('node');
    expect(result.failure).toBe('unreachable');
  });

  it('retries an uncertain delivery of a read on the next upstream', () => {
    const result = classify({ status: 0, networkPhase: 'maybe_sent', idempotent: true });
    expect([result.failure, result.retry, result.kind]).toEqual(TIMEOUT);
  });

  it('never retries an uncertain delivery of a paid POST (RV-4)', () => {
    const result = classify({ status: 0, networkPhase: 'maybe_sent', idempotent: false });
    expect([result.failure, result.retry, result.kind]).toEqual(SUBMISSION_UNKNOWN);
    expect(result.verdict.kind).toBe('aborted');
    expect(result.verdict.status).toBeNull();
  });

  it('ignores a status and a body when the phase says there was no answer', () => {
    const result = classify({
      status: 500,
      bodyPeek: 'not activated',
      networkPhase: 'maybe_sent',
      idempotent: false,
    });
    expect(result.failure).toBe('submission_unknown');
  });

  it('treats a missing phase like "an answer was received"', () => {
    const input: ClassifyInput = {
      presetId: 'pexels',
      status: 401,
      bodyPeek: '',
      retryAfter: null,
      idempotent: false,
      now: NOW,
    };
    expect(classifyCapabilityOutcome(input).failure).toBe('invalid_credentials');
  });
});

describe('statuses the table does not name', () => {
  it.each([301, 302, 308])('reads the redirect %i as a wrong base URL', (status) => {
    expect(triple({ status })).toEqual(MISCONFIGURED);
  });

  it.each([405, 409, 410, 413, 415, 451])('reads the other 4xx (%i) as a bad request', (status) => {
    expect(triple({ status })).toEqual(INVALID_REQUEST);
  });

  it.each([0, 100, 600, 999])('reads the non-HTTP status %i as an upstream failure', (status) => {
    expect(triple({ status, idempotent: false })).toEqual(UPSTREAM_ERROR);
  });
});

describe('the body prefix', () => {
  it('reads only the first 8 KiB', () => {
    const buried = `${'x'.repeat(9_000)} sensitive`;
    expect(triple({ status: 400, bodyPeek: buried })).toEqual(INVALID_REQUEST);
    const inside = `${'x'.repeat(100)} sensitive`;
    expect(triple({ status: 400, bodyPeek: inside })).toEqual(CONTENT_REJECTED);
  });

  it('survives a hostile body without backtracking', () => {
    const hostile = `${'mismatch '.repeat(900)}${'a'.repeat(900)}`;
    const startedAt = performance.now();
    classify({ status: 400, bodyPeek: hostile });
    expect(performance.now() - startedAt).toBeLessThan(200);
  });
});

describe('the verdict handed to the credential books', () => {
  it('echoes the HTTP status and a one-line message for every failure', () => {
    const result = classify({ status: 401, bodyPeek: 'invalid api key' });
    expect(result.verdict.status).toBe(401);
    expect(result.verdict.message).toBe(result.message);
    expect(result.message).toContain('HTTP 401');
  });

  it('keeps `kind` and `verdict.kind` the same for every table row', () => {
    const probes: Partial<ClassifyInput>[] = [
      { status: 200 },
      { status: 400 },
      { status: 401 },
      { status: 402 },
      { status: 404 },
      { status: 429 },
      { status: 500 },
      { status: 502 },
      { status: 0, networkPhase: 'not_sent' },
      { status: 0, networkPhase: 'maybe_sent' },
    ];
    const kinds: CredentialOutcomeKind[] = [];
    for (const probe of probes) {
      const result = classify(probe);
      expect(result.verdict.kind).toBe(result.kind);
      kinds.push(result.kind);
    }
    expect(new Set(kinds)).toEqual(
      new Set(['ok', 'request', 'invalid', 'exhausted', 'rate_limited', 'error', 'aborted']),
    );
  });

  it('never carries a bearer token from the upstream body into the message', () => {
    const result = classify({
      status: 401,
      bodyPeek: 'invalid header Authorization: Bearer abc.def-0123456789xyz',
    });
    expect(result.message).not.toContain('abc.def-0123456789xyz');
    expect(result.verdict.message).not.toContain('abc.def-0123456789xyz');
  });

  it('clips a long upstream body to a short excerpt', () => {
    const result = classify({ status: 400, bodyPeek: 'y'.repeat(4_000) });
    expect(result.message.length).toBeLessThan(260);
  });
});

/** The thirteen failures, spelled out so a new one cannot slip past the table below. */
const EXPECTED_HTTP = {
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
} satisfies Record<CapabilityFailure, readonly [number, string]>;

describe('failureToHttp', () => {
  it.each(Object.entries(EXPECTED_HTTP))('maps %s as documented', (failure, row) => {
    const [status, code] = row;
    expect(failureToHttp(failure as CapabilityFailure)).toEqual({ status, code });
  });

  it('covers exactly the failures the classifier can produce, no more', () => {
    expect(Object.keys(FAILURE_HTTP).sort()).toEqual(Object.keys(EXPECTED_HTTP).sort());
  });

  it('only uses documented error codes, with the status the error table gives them', () => {
    for (const { status, code } of Object.values(FAILURE_HTTP)) {
      expect(MEDIA_ERROR_CODES).toContain(code);
      expect(MEDIA_ERROR_STATUS[code]).toBe(status);
    }
  });

  it('answers a client-visible operator problem with one neutral code', () => {
    const operatorFailures: CapabilityFailure[] = [
      'invalid_credentials',
      'quota_exhausted',
      'not_entitled',
      'upstream_misconfigured',
    ];
    for (const failure of operatorFailures) {
      expect(failureToHttp(failure).code).toBe('capability_unavailable');
    }
  });

  it('maps every failure the classifier returns for a table row', () => {
    const probes: Partial<ClassifyInput>[] = [
      { status: 400 },
      { status: 401 },
      { status: 402 },
      { status: 404 },
      { status: 408 },
      { status: 429 },
      { status: 500 },
      { status: 502 },
      { status: 400, bodyPeek: 'moderation' },
      { status: 400, bodyPeek: 'not activated' },
      { status: 0, networkPhase: 'not_sent' },
      { status: 0, networkPhase: 'maybe_sent' },
    ];
    for (const probe of probes) {
      const failure = classify(probe).failure;
      expect(failure).not.toBeNull();
      const mapped = failureToHttp(failure as CapabilityFailure);
      expect(mapped.status).toBeGreaterThanOrEqual(400);
    }
  });
});
