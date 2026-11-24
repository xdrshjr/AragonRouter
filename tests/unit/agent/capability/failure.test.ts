import { beforeEach, describe, expect, it } from 'vitest';
import { resetAvailabilityCacheForTests } from '@/lib/agent/capability/availability';
import {
  FAILURE_ACTIONS,
  classifyMediaFailure,
  mediaCodeOf,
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
import { MEDIA_ERROR_CODES, type MediaErrorCode } from '@/lib/media/types';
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

function errorBody(code: MediaErrorCode, message = 'nope'): string {
  return JSON.stringify({ error: { message, code } });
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
  /** The table the design fixes (spec CG 4.4); any change here is a behaviour change. */
  const EXPECTED: Record<FailureAction, MediaErrorCode[]> = {
    recover: ['authentication_error'],
    escalate: [
      'invalid_request',
      'text_too_long',
      'request_too_large',
      'asset_too_large',
      'unsupported_media',
      'content_rejected',
      'not_found',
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
    ],
    terminal: [
      'tier_denied',
      'capability_disabled',
      'capability_not_configured',
      'capability_unavailable',
      'no_credential',
      'storage_quota_exceeded',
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

  it('covers all 28 codes exactly once and matches the design table row for row', () => {
    const flat = Object.values(EXPECTED).flat();
    expect(flat).toHaveLength(MEDIA_ERROR_CODES.length);
    expect(new Set(flat).size).toBe(MEDIA_ERROR_CODES.length);
    for (const code of MEDIA_ERROR_CODES) {
      expect(FAILURE_ACTIONS[code], code).toBe(
        (Object.keys(EXPECTED) as FailureAction[]).find((action) => EXPECTED[action].includes(code)),
      );
    }
  });

  it('classifies every code from a real error body', () => {
    for (const code of MEDIA_ERROR_CODES) {
      const failure = classifyMediaFailure(afterFailure(errorBody(code)));
      expect(failure?.code, code).toBe(code);
      expect(failure?.action, code).toBe(FAILURE_ACTIONS[code]);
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

describe('mediaCodeOf: the untruncated extractor (CG-INV-5)', () => {
  it('finds the code on a whole result text and ignores anything else', () => {
    expect(mediaCodeOf('{"error":{"message":"nope","code":"quota_exceeded"}}')).toBe('quota_exceeded');
    expect(mediaCodeOf('{"status":"succeeded"}')).toBeUndefined();
    expect(mediaCodeOf('just a line of text')).toBeUndefined();
    expect(mediaCodeOf('{"error":{"message":"x","code":"not_a_code"}}')).toBeUndefined();
  });

  it('reads a body whose quotes were escaped by the client', () => {
    expect(mediaCodeOf('{"output":"{\\"error\\":{\\"code\\":\\"not_found\\"}}"}')).toBe('not_found');
  });

  it('stops at the scan bound instead of reading an unbounded body', () => {
    const far = `${'y'.repeat(4000)}"code":"not_found"`;
    expect(mediaCodeOf(far)).toBeUndefined();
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
