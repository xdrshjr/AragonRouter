/**
 * Stable code -> copy tables of the member page, and AC-51: the `agent.*` namespace has the
 * same keys, the same placeholders and no Han characters outside the Chinese file.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ApiError } from '@/components/console/api';
import {
  AGENT_ERROR_KEYS,
  describeAgentFailure,
  describeReason,
  describeRun,
  describeSkip,
  FEEDBACK_KEYS,
  RUN_KIND_KEYS,
  RUN_STATUS_KEYS,
  SIGNAL_KEYS,
} from '@/components/console/agent/agent-copy';
import { agent as enAgent } from '@/i18n/messages/en/agent';
import { zhCN } from '@/i18n/messages/zh-CN';
import { en as enMessages } from '@/i18n/messages/en';
import { agent as zhAgent } from '@/i18n/messages/zh-CN/agent';
import { en, zh } from '../support/i18n';
import { runFixture } from './support/fixtures';

const ERROR_CODES = [
  'AGENT_VALIDATION',
  'AGENT_CONFIRM_REQUIRED',
  'AGENT_SECRET_DETECTED',
  'AGENT_NOT_FOUND',
  'AGENT_CONFLICT',
  'AGENT_LIMIT_REACHED',
  'AGENT_FAST_UNAVAILABLE',
  'AGENT_FAST_FAILED',
  'AGENT_DISABLED',
];

describe('error copy', () => {
  it('has a sentence for every stable code, in both languages', () => {
    for (const code of ERROR_CODES) {
      const key = AGENT_ERROR_KEYS[code];
      expect(key, code).toBeDefined();
      const error = new ApiError('server wording', 409, 'http', { code });
      expect(describeAgentFailure(en, error)).toBe(en(key as never));
      expect(describeAgentFailure(zh, error)).toBe(zh(key as never));
      expect(describeAgentFailure(en, error)).not.toBe('server wording');
    }
  });

  it('answers a 401, a network failure and an unknown code with their own sentences', () => {
    expect(describeAgentFailure(en, new ApiError('x', 401))).toBe(en('agent.error.unauthorized'));
    expect(describeAgentFailure(en, new ApiError('x', 0, 'network'))).toBe(en('agent.error.network'));
    expect(describeAgentFailure(en, new ApiError('x', 500, 'http', { code: 'SOMETHING_NEW' }))).toBe(
      en('agent.error.generic'),
    );
    expect(describeAgentFailure(en, new Error('boom'))).toBe(en('agent.error.generic'));
  });

  it('never leaks the English server message into a Chinese screen', () => {
    const error = new ApiError('Gene not found', 404, 'http', { code: 'AGENT_NOT_FOUND' });
    expect(describeAgentFailure(zh, error)).not.toContain('not found');
  });
});

describe('enumeration tables', () => {
  it('covers every signal, feedback kind, run kind and run status', () => {
    expect(Object.keys(SIGNAL_KEYS).sort()).toEqual(
      ['explicit_preference', 'import', 'periodic', 'recovery', 'user_correction'],
    );
    expect(Object.keys(FEEDBACK_KEYS).sort()).toEqual(['helped', 'misleading', 'not_applicable', 'outdated']);
    expect(Object.keys(RUN_KIND_KEYS).sort()).toEqual(['command', 'inject', 'learn', 'maintenance', 'reflection']);
    expect(Object.keys(RUN_STATUS_KEYS)).toHaveLength(8);
  });

  it('translates known reason codes and shows an unknown one as it is', () => {
    expect(describeReason(en, 'breaker_open')).toBe(en('agent.reason.breakerOpen'));
    expect(describeReason(en, 'brand_new_code')).toBe('brand_new_code');
    expect(describeReason(en, null)).toBe(en('agent.activity.noReason'));
  });

  it('maps preview skip codes and falls back for a new one', () => {
    expect(describeSkip(en, 'tier_denied')).toBe(en('agent.preview.skipTierDenied'));
    expect(describeSkip(en, 'something_new')).toBe(en('agent.preview.skipOther'));
  });
});

describe('activity lines', () => {
  it('describes an injection with its counts and a review note', () => {
    const run = runFixture({ detail: { genes: [{ id: 'a' }, { id: 'b' }], memory: [{ id: 'm' }], review: true } });
    expect(describeRun(en, run)).toBe(en('agent.activity.lineInjectReview', { genes: 2, memories: 1 }));
  });

  it('describes advice with its turn and a failure with its reason', () => {
    const advice = runFixture({ kind: 'reflection', status: 'advice', turn: 6 });
    expect(describeRun(en, advice)).toBe(en('agent.activity.lineReviewAdviceTurn', { turn: 6 }));
    const failed = runFixture({ kind: 'reflection', status: 'failed', reason: 'timeout' });
    expect(describeRun(en, failed)).toContain(en('agent.reason.timeout'));
  });

  it('says when a learning pass found nothing', () => {
    expect(describeRun(en, runFixture({ kind: 'learn', detail: {} }))).toBe(en('agent.activity.lineLearnNone'));
    expect(describeRun(en, runFixture({ kind: 'learn', detail: { created: 2 } }))).toBe(
      en('agent.activity.lineLearn', { count: 2 }),
    );
  });
});

describe('AC-51: the agent namespace in both languages', () => {
  const enKeys = Object.keys(enAgent).sort();

  it('defines exactly the same keys', () => {
    expect(Object.keys(zhAgent).sort()).toEqual(enKeys);
  });

  it('is merged into both dictionaries', () => {
    for (const key of enKeys) {
      expect(key in enMessages, key).toBe(true);
      expect(key in zhCN, key).toBe(true);
    }
  });

  it('keeps every placeholder and uses camelCase key segments', () => {
    for (const key of enKeys) {
      expect(key).toMatch(/^agent(\.[A-Za-z0-9]+)+$/);
      const holes = (value: string): string[] => [...value.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? '').sort();
      expect(holes(zhAgent[key as keyof typeof zhAgent]), key).toEqual(holes(enAgent[key as keyof typeof enAgent]));
    }
  });

  it('writes no Han characters in the English tree', () => {
    for (const key of enKeys) expect(/[一-鿿]/.test(enAgent[key as keyof typeof enAgent]), key).toBe(false);
  });
});

describe('no Han characters in the member page sources', () => {
  function walk(dir: string): string[] {
    return readdirSync(dir).flatMap((entry) => {
      const path = join(dir, entry);
      return statSync(path).isDirectory() ? walk(path) : [path];
    });
  }

  it('keeps src/components/console/agent and src/app/console/agent free of Han', () => {
    const roots = ['src/components/console/agent', 'src/app/console/agent'];
    const files = roots.flatMap(walk).filter((file) => /\.(ts|tsx)$/.test(file));
    expect(files.length).toBeGreaterThan(20);
    const offenders = files.filter((file) => /[一-鿿]/.test(readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
