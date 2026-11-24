import { beforeEach, describe, expect, it } from 'vitest';
import { resetAvailabilityCacheForTests } from '@/lib/agent/capability/availability';
import {
  FAILURE_ACTIONS,
  classifyMediaFailure,
  mediaCapabilityOf,
  mediaCodeOf,
  mediaRetryableOf,
  type FailureAction,
} from '@/lib/agent/capability/failure';
import { planCapabilityHints } from '@/lib/agent/capability/plan';
import { resetCapabilityStatesForTests } from '@/lib/agent/capability/state';
import { resetUnclassifiedToolsForTests } from '@/lib/agent/capability/executors';
import { loadAgentConfig } from '@/lib/agent/config';
import { parseConversation } from '@/lib/agent/digest/messages';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import { resetPolicyFastCacheForTests, resolveAgentPlan } from '@/lib/agent/policy';
import { resetPolicyCachesForTests } from '@/lib/agent/policy-repo';
import { resetPrefsCacheForTests } from '@/lib/agent/prefs';
import { skipCounters, resetSkipCountersForTests } from '@/lib/agent/counters';
import type { AgentPlan, NeutralConversation } from '@/lib/agent/types';
import {
  JOB_ERROR_CODES,
  MEDIA_ERROR_CODES,
  type MediaErrorCode,
  type MediaFailureCode,
} from '@/lib/media/types';
import { enableCapability, setupReadyMedia } from './helpers';

const MODEL = 'claude-test';
const CONV_KEY = 'conv-failure';
const IMAGE_CALL = 'curl -X POST https://gw.test/api/v1/media/images/generations -d @body.json';

let userId = '';

function planOf(): AgentPlan {
  const planned = resolveAgentPlan({ keyId: 'key-1', ownerUserId: userId, modelKey: MODEL, headerOff: false });
  if (!planned.ok) throw new Error(`no plan: ${planned.reason}`);
  return planned.plan;
}

type RawMessage = Record<string, unknown>;

function userText(text: string): RawMessage {
  return { role: 'user', content: text };
}

/** One tool round whose result is the exact body the media plane sends. */
function toolRound(preview: string, arg = IMAGE_CALL): RawMessage[] {
  return [
    { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: arg } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: preview }] },
  ];
}

function errorBody(code: MediaFailureCode, message = 'nope'): string {
  return JSON.stringify({ error: { message, code } });
}

/** The envelope `mediaFail` really writes: `{ message, code, ...extra }`, so `retryable` is last. */
function envelope(code: MediaFailureCode, retryable: boolean, message = 'nope'): string {
  return JSON.stringify({ error: { message, code, retryable } });
}

function convOf(messages: RawMessage[], tools: string[] = ['Bash']): NeutralConversation {
  const body: Record<string, unknown> = { messages };
  if (tools.length > 0) body.tools = tools.map((name) => ({ name }));
  const conv = parseConversation('anthropic', body);
  if (!conv) throw new Error('unparseable');
  return conv;
}

function afterFailure(preview: string, arg = IMAGE_CALL): NeutralConversation {
  return convOf([userText('画一张猫的海报'), ...toolRound(preview, arg)]);
}

function counted(reason: string): number {
  return skipCounters().snapshot().find((row) => row.reason === reason)?.count ?? 0;
}

beforeEach(() => {
  ({ userId } = setupReadyMedia());
  resetPolicyCachesForTests();
  resetPrefsCacheForTests();
  resetPolicyFastCacheForTests();
  resetCapabilityStatesForTests();
  resetAvailabilityCacheForTests();
  resetUnclassifiedToolsForTests();
  resetSkipCountersForTests();
  enableCapability({ menu: { enabled: true }, failureRecovery: { enabled: true } });
});

describe('classifyMediaFailure: the exhaustive table (AC-CG-07, CG-INV-8)', () => {
  /**
   * The table the design fixes (spec CG 4.4, extended by 4.7 with the task-level codes); any change
   * here is a behaviour change. `retry` is empty on purpose: it is produced by the gateway's
   * `retryable` verdict, never by a code.
   */
  const EXPECTED: Record<FailureAction, MediaFailureCode[]> = {
    recover: ['authentication_error'],
    escalate: [
      'invalid_request',
      'text_too_long',
      'request_too_large',
      'asset_too_large',
      'unsupported_media',
      'content_rejected',
      'not_found',
      'upstream_generation_failed',
      'upstream_task_expired',
      'local_deadline_exceeded',
    ],
    wait: [
      'quota_exceeded',
      'too_many_inflight',
      'too_many_jobs',
      'upstream_rate_limited',
      'upstream_unavailable',
      'upstream_timeout',
      'invalid_provider_response',
      'egress_unavailable',
      'asset_download_failed',
    ],
    retry: [],
    terminal: [
      'tier_denied',
      'capability_disabled',
      'capability_not_configured',
      'capability_unavailable',
      'no_credential',
      'storage_quota_exceeded',
      'submission_unknown',
    ],
    silent: [
      'invalid_cursor',
      'conflict',
      'job_already_finished',
      'probe_throttled',
      'confirm_required',
      'scope_changed',
    ],
  };

  /** 28 request-level codes plus 6 task-level ones, minus the one they share. */
  const ALL_CODES: readonly MediaFailureCode[] = [
    ...MEDIA_ERROR_CODES,
    ...JOB_ERROR_CODES.filter((code) => !(MEDIA_ERROR_CODES as readonly string[]).includes(code)),
  ];

  it('covers all 33 codes exactly once and matches the design table row for row', () => {
    const flat = Object.values(EXPECTED).flat();
    expect(ALL_CODES).toHaveLength(33);
    expect(flat).toHaveLength(ALL_CODES.length);
    expect(new Set(flat).size).toBe(ALL_CODES.length);
    expect(Object.keys(FAILURE_ACTIONS).sort()).toEqual([...ALL_CODES].sort());
    for (const code of ALL_CODES) {
      expect(FAILURE_ACTIONS[code], code).toBe(
        (Object.keys(EXPECTED) as FailureAction[]).find((action) => EXPECTED[action].includes(code)),
      );
    }
  });

  it('classifies every code from a real error body', () => {
    for (const code of ALL_CODES) {
      const failure = classifyMediaFailure(afterFailure(errorBody(code)));
      expect(failure?.code, code).toBe(code);
      expect(failure?.action, code).toBe(FAILURE_ACTIONS[code]);
      expect(failure?.retryable, code).toBe(false);
    }
  });

  it('names the capability the failing line points at, and survives a body without one', () => {
    // An error body alone carries no endpoint, so the id stays unknown: the ledger supplies it.
    expect(classifyMediaFailure(afterFailure(errorBody('invalid_request')))?.id).toBeNull();
    const printed = `${errorBody('invalid_request')} POST /api/v1/media/images/generations`;
    expect(classifyMediaFailure(afterFailure(printed))?.id).toBe('ai_image');
    const search = 'curl -X POST https://gw.test/api/v1/media/search/videos -d @b.json';
    const found = classifyMediaFailure(
      afterFailure(`${errorBody('quota_exceeded')} /media/search/videos`, search),
    );
    expect(found?.id).toBe('video_search');
  });

  it('reads the code even when it sits past the 160-character preview (AC-CG-08)', () => {
    const message = 'x'.repeat(200);
    const body = errorBody('authentication_error', message);
    const conv = afterFailure(body);
    const [message0] = conv.messages.slice(-1);
    expect(message0?.toolResults[0]?.preview).not.toContain('authentication_error');
    expect(message0?.toolResults[0]?.preview.length).toBe(AGENT_LIMITS.toolResultPreviewChars);
    expect(message0?.toolResults[0]?.mediaCode).toBe('authentication_error');
    expect(classifyMediaFailure(conv)?.code).toBe('authentication_error');
  });
});

describe('the gateway retryable verdict decides retry instead of wait (spec CG 4.7)', () => {
  it('turns a provably-not-sent call into retry, and an answered one into its table action', () => {
    const unsent = classifyMediaFailure(afterFailure(envelope('upstream_unavailable', true)));
    expect(unsent).toMatchObject({
      code: 'upstream_unavailable',
      retryable: true,
      action: 'retry',
      // The envelope names no endpoint, so the ledger supplies the capability (spec CG 4.5).
      id: null,
    });

    const answered = classifyMediaFailure(afterFailure(envelope('upstream_unavailable', false)));
    expect(answered).toMatchObject({ retryable: false, action: 'wait' });

    // The same verdict reaches the egress code, which has its own sentence-free path.
    const egress = classifyMediaFailure(afterFailure(envelope('egress_unavailable', true)));
    expect(egress).toMatchObject({ code: 'egress_unavailable', action: 'retry' });
  });

  it('reads retryable from the untruncated text, with a command line in front of it', () => {
    // The shape of a real session: the shell echo of the command comes first, the envelope after it.
    const prefix = `$ curl -s -X POST https://gw.test/api/v1/media/videos/generations ${'x'.repeat(120)}`;
    const text = `${prefix}\n${envelope('upstream_unavailable', true)}`;
    expect(text.length).toBeGreaterThan(AGENT_LIMITS.toolResultPreviewChars);
    const conv = afterFailure(text);
    const [result] = conv.messages.slice(-1)[0]?.toolResults ?? [];
    expect(result?.preview).not.toContain('retryable');
    // The parse-time field is what makes the verdict readable: `preview` ends long before it.
    expect(result?.mediaRetryable).toBe(true);
    expect(classifyMediaFailure(conv)).toMatchObject({ action: 'retry', retryable: true });
  });

  it('injects the retry line and does not mute the following turns (AC-CG-14)', () => {
    const outcome = planCapabilityHints({
      plan: planOf(),
      conv: afterFailure(envelope('upstream_unavailable', true)),
      config: loadAgentConfig(),
      request: new Request('http://internal/api/v1/messages', {
        headers: { host: 'gw.test', 'x-forwarded-proto': 'https' },
      }),
      convKey: CONV_KEY,
      needs: null,
    });

    expect(outcome.plan?.mode).toBe('continue');
    expect(outcome.plan?.head).toContain('never reached the upstream');
    expect(outcome.plan?.head).toContain('retrying it now is free');
    expect(outcome.plan?.head).not.toContain('rate limited or busy');
    expect(counted('capability_failure_retry')).toBe(1);
    expect(counted('capability_failure_wait')).toBe(0);
  });
});

describe('mediaCodeOf: the untruncated extractor (CG-INV-5)', () => {
  it('finds the code on a whole result text and ignores anything else', () => {
    expect(mediaCodeOf('{"error":{"message":"nope","code":"quota_exceeded"}}')).toBe('quota_exceeded');
    expect(mediaCodeOf('{"status":"succeeded"}')).toBeUndefined();
    expect(mediaCodeOf('just a line of text')).toBeUndefined();
    expect(mediaCodeOf('{"error":{"message":"x","code":"not_a_code"}}')).toBeUndefined();
  });

  it('finds a task-level code as well, since it arrives in the same envelope', () => {
    expect(mediaCodeOf('{"data":{"job":{"status":"failed","error":{"code":"submission_unknown"}}}}'))
      .toBe('submission_unknown');
    expect(mediaCodeOf('{"error":{"code":"asset_download_failed"}}')).toBe('asset_download_failed');
  });

  it('reads a body whose quotes were escaped by the client', () => {
    expect(mediaCodeOf('{"output":"{\\"error\\":{\\"code\\":\\"not_found\\"}}"}')).toBe('not_found');
  });

  it('stops at the scan bound instead of reading an unbounded body', () => {
    const far = `${'y'.repeat(4000)}"code":"not_found"`;
    expect(mediaCodeOf(far)).toBeUndefined();
  });
});

describe('mediaRetryableOf / mediaCapabilityOf: the two fields after the code', () => {
  it('reads the verdict as a tri-state, never as a guess', () => {
    expect(mediaRetryableOf('{"error":{"code":"upstream_unavailable","retryable":true}}')).toBe(true);
    expect(mediaRetryableOf('{"error":{"code":"upstream_unavailable","retryable":false}}')).toBe(false);
    expect(mediaRetryableOf('{"error":{"code":"upstream_unavailable"}}')).toBeUndefined();
  });

  it('reads the capability a job body names about itself', () => {
    const body = JSON.stringify({ data: { job: { id: 'j1', capability: 'ai_video', status: 'failed' } } });
    expect(mediaCapabilityOf(body)).toBe('ai_video');
    expect(mediaCapabilityOf('{"data":{"job":{"id":"j1"}}}')).toBeUndefined();
    expect(mediaCapabilityOf('{"capability":"web_search"}')).toBeUndefined();
  });

  it('attributes a failed poll through "capability" when no submit path is in the history', () => {
    // Exactly the user's session: a submit, then a `GET /api/v1/media/jobs/<id>` that reports the
    // failure. `/media/jobs/` is shared, so only the body's own field can name the capability.
    const poll = JSON.stringify({
      data: { job: { id: 'j1', capability: 'ai_video', status: 'failed' } },
      error: { code: 'submission_unknown', message: 'may or may not have reached the upstream' },
    });
    const conv = convOf([
      userText('生成一个5S的AI视频，介绍约克夏小狗'),
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'p1', name: 'Bash', input: { command: 'curl https://gw.test/api/v1/media/jobs/j1' } }],
      },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'p1', content: poll }] },
    ]);

    const failure = classifyMediaFailure(conv);
    expect(failure?.code).toBe('submission_unknown');
    expect(failure?.id).toBe('ai_video');

    const outcome = planCapabilityHints({
      plan: planOf(),
      conv,
      config: loadAgentConfig(),
      request: new Request('http://internal/api/v1/messages', {
        headers: { host: 'gw.test', 'x-forwarded-proto': 'https' },
      }),
      convKey: `${CONV_KEY}-poll`,
      needs: null,
    });
    expect(outcome.plan?.head).toContain('may or may not have reached the upstream');
    expect(counted('capability_failure_terminal')).toBe(1);
  });

  it('says nothing at all when the body names no capability and nothing else can (AC-CG-14)', () => {
    const anonymous = JSON.stringify({ error: { code: 'submission_unknown' } });
    const conv = convOf([
      userText('生成一个5S的AI视频'),
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'p1', name: 'Bash', input: { command: 'curl https://gw.test/api/v1/media/jobs/j1' } }],
      },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'p1', content: anonymous }] },
    ]);

    expect(classifyMediaFailure(conv)?.id).toBeNull();
    const outcome = planCapabilityHints({
      plan: planOf(),
      conv,
      config: loadAgentConfig(),
      request: new Request('http://internal/api/v1/messages', {
        headers: { host: 'gw.test', 'x-forwarded-proto': 'https' },
      }),
      convKey: `${CONV_KEY}-anonymous`,
      needs: null,
    });
    expect(outcome.plan).toBeNull();
    expect(counted('capability_failure_terminal')).toBe(0);
  });
});

describe('classifyMediaFailure: degraded input never throws (AC-CG-21)', () => {
  it('returns null for an empty conversation, no tool results and an empty preview', () => {
    const empty = parseConversation('anthropic', { messages: [] });
    expect(empty).not.toBeNull();
    expect(classifyMediaFailure(empty as NeutralConversation)).toBeNull();
    expect(classifyMediaFailure(convOf([userText('hello')]))).toBeNull();
    expect(classifyMediaFailure(afterFailure(''))).toBeNull();
  });

  it('reads the OpenAI tool role as well', () => {
    const body = {
      messages: [
        { role: 'user', content: 'draw a cat' },
        { role: 'tool', tool_call_id: 'call-1', content: errorBody('upstream_timeout') },
      ],
    };
    const conv = parseConversation('openai', body);
    expect(conv).not.toBeNull();
    expect(classifyMediaFailure(conv as NeutralConversation)).toMatchObject({
      code: 'upstream_timeout',
      action: 'wait',
    });
  });

  it('reads the retryable verdict of an OpenAI tool message too', () => {
    const body = {
      messages: [
        { role: 'user', content: 'make a video' },
        { role: 'tool', tool_call_id: 'call-1', content: envelope('upstream_unavailable', true) },
      ],
    };
    const conv = parseConversation('openai', body);
    expect(classifyMediaFailure(conv as NeutralConversation)).toMatchObject({
      code: 'upstream_unavailable',
      action: 'retry',
    });
  });
});

describe('the four administrator-only codes inject nothing (AC-CG-07, L-CG-7)', () => {
  it.each(['confirm_required', 'probe_throttled', 'conflict', 'scope_changed'] as const)(
    '%s is silent on a client tool result',
    (code) => {
      const conv = afterFailure(errorBody(code));
      const outcome = planCapabilityHints({
        plan: planOf(),
        conv,
        config: loadAgentConfig(),
        request: new Request('http://internal/api/v1/messages', {
          headers: { host: 'gw.test', 'x-forwarded-proto': 'https' },
        }),
        convKey: CONV_KEY,
        needs: null,
      });
      expect(outcome.plan).toBeNull();
      expect(counted('capability_failure_silent')).toBe(1);
    },
  );
});

/** Guard: the media codes kept by the old tests still exist, so the count above cannot drift alone. */
describe('the code space the table is built from', () => {
  it('still has the 28 request-level codes and the 6 task-level ones', () => {
    expect(MEDIA_ERROR_CODES).toHaveLength(28);
    expect(JOB_ERROR_CODES).toHaveLength(6);
    expect((MEDIA_ERROR_CODES as readonly MediaErrorCode[]).includes('invalid_provider_response')).toBe(true);
  });
});
