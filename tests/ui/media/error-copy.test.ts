/**
 * Error code -> Studio copy (AC-17 for the Studio namespace, AC-28 for what it may say).
 *
 * The table is exhaustive in both directions: every one of the 28 request-level codes of the
 * server's error table and the six task-level job codes has a sentence in both languages, and no
 * sentence anywhere in the Studio names an upstream, a credential, a host or a provider.
 */

import { describe, expect, it } from 'vitest';
import { MEDIA_ERROR_STATUS } from '@/lib/media/errors';
import { ApiError } from '@/components/console/api';
import {
  JOB_ERROR_COPY_KEYS,
  MEDIA_ERROR_COPY_KEYS,
  describeErrorCode,
  describeJobFailure,
  describeMediaFailure,
} from '@/components/console/media/media-error-copy';
import { en as enDictionary } from '@/i18n/messages/en';
import { zhCN } from '@/i18n/messages/zh-CN';
import { en, zh } from '../support/i18n';
import { FORBIDDEN_STUDIO_TERMS } from './support/fixtures';

const JOB_CODES = [
  'submission_unknown',
  'upstream_generation_failed',
  'upstream_task_expired',
  'local_deadline_exceeded',
  'asset_download_failed',
  'invalid_provider_response',
] as const;

const CJK = /[一-鿿]/;

describe('the request-level table (28 codes)', () => {
  it('covers exactly the codes of the server error table, no more and no fewer', () => {
    expect(Object.keys(MEDIA_ERROR_COPY_KEYS).sort()).toEqual(Object.keys(MEDIA_ERROR_STATUS).sort());
    expect(Object.keys(MEDIA_ERROR_COPY_KEYS)).toHaveLength(28);
  });

  it('gives every code a distinct key that exists in both dictionaries', () => {
    const keys = Object.values(MEDIA_ERROR_COPY_KEYS);
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) {
      expect(enDictionary[key], key).toBeTypeOf('string');
      expect(zhCN[key], key).toBeTypeOf('string');
    }
  });

  it('writes every sentence in English and in Chinese', () => {
    for (const code of Object.keys(MEDIA_ERROR_COPY_KEYS)) {
      const english = describeErrorCode(en, code);
      const chinese = describeErrorCode(zh, code);
      expect(english.length, code).toBeGreaterThan(10);
      expect(CJK.test(english), code).toBe(false);
      expect(CJK.test(chinese), code).toBe(true);
    }
  });

  it('answers with the neutral line for a code it does not know', () => {
    expect(describeErrorCode(en, 'brand_new_code')).toBe(en('media.error.generic'));
    expect(describeErrorCode(en, null)).toBe(en('media.error.generic'));
  });

  it('says what to do next for the codes a member can fix', () => {
    expect(describeErrorCode(en, 'content_rejected')).toMatch(/another prompt/i);
    expect(describeErrorCode(en, 'quota_exceeded')).toMatch(/00:00 UTC/);
    expect(describeErrorCode(zh, 'quota_exceeded')).toMatch(/UTC/);
    expect(describeErrorCode(en, 'text_too_long')).toMatch(/shorten/i);
    expect(describeErrorCode(en, 'storage_quota_exceeded')).toMatch(/delete/i);
    expect(describeErrorCode(en, 'too_many_inflight')).toMatch(/wait/i);
    expect(describeErrorCode(en, 'too_many_jobs')).toMatch(/wait|cancel/i);
    expect(describeErrorCode(en, 'asset_too_large')).toMatch(/smaller/i);
  });
});

describe('the job-level table (6 codes)', () => {
  it('covers exactly the six task-level codes', () => {
    expect(Object.keys(JOB_ERROR_COPY_KEYS).sort()).toEqual([...JOB_CODES].sort());
  });

  it('writes a sentence for each in both languages', () => {
    for (const code of JOB_CODES) {
      const english = describeJobFailure(en, code);
      const chinese = describeJobFailure(zh, code);
      expect(english.length, code).toBeGreaterThan(10);
      expect(CJK.test(english), code).toBe(false);
      expect(CJK.test(chinese), code).toBe(true);
      expect(english, code).not.toBe(en('media.error.generic'));
    }
  });

  it('gives the actionable wording the spec asks for', () => {
    expect(describeJobFailure(en, 'submission_unknown')).toMatch(/unknown/i);
    expect(describeJobFailure(en, 'submission_unknown')).toMatch(/before submitting again/i);
    expect(describeJobFailure(en, 'upstream_task_expired')).toMatch(/submit it again/i);
    expect(describeJobFailure(en, 'local_deadline_exceeded')).toMatch(/timed out/i);
    expect(describeJobFailure(zh, 'upstream_task_expired')).toMatch(/重新提交/);
    expect(describeJobFailure(zh, 'local_deadline_exceeded')).toMatch(/重新提交/);
    expect(describeJobFailure(zh, 'submission_unknown')).toMatch(/未知/);
  });

  it('falls back to the request table, then to the neutral line', () => {
    expect(describeJobFailure(en, 'content_rejected')).toBe(describeErrorCode(en, 'content_rejected'));
    expect(describeJobFailure(en, 'something_else')).toBe(en('media.error.generic'));
    expect(describeJobFailure(en, null)).toBe(en('media.error.generic'));
  });
});

describe('describing a failed request', () => {
  it('maps the stable code of an ApiError, not its English message', () => {
    const error = new ApiError('upstream said no with a long technical message', 422, 'http', {
      code: 'content_rejected',
    });
    expect(describeMediaFailure(en, error)).toBe(en('media.error.contentRejected'));
    expect(describeMediaFailure(en, error)).not.toContain('technical');
    expect(describeMediaFailure(zh, error)).toBe(zh('media.error.contentRejected'));
  });

  it('answers a dead session with the sign-in sentence even without a code', () => {
    expect(describeMediaFailure(en, new ApiError('Your session has expired.', 401))).toBe(
      en('media.error.authenticationError'),
    );
  });

  it('says so when the request never reached the server', () => {
    expect(describeMediaFailure(en, new ApiError('offline', 0, 'network'))).toBe(
      en('media.error.network'),
    );
  });

  it('is neutral for a 500 without a code and for a value that is not an ApiError', () => {
    expect(describeMediaFailure(en, new ApiError('boom', 500))).toBe(en('media.error.generic'));
    expect(describeMediaFailure(en, new Error('boom'))).toBe(en('media.error.generic'));
    expect(describeMediaFailure(en, 'boom')).toBe(en('media.error.generic'));
  });
});

describe('what the Studio copy may say (AC-28)', () => {
  const studioKeys = Object.keys(enDictionary).filter((key) => key.startsWith('media.'));

  it('names no upstream, credential, host or provider in any Studio sentence', () => {
    // The log and overview strings are the one place a capability *name* may appear, and they
    // name capabilities (Images, Video), never an upstream.
    const offenders: string[] = [];
    for (const key of studioKeys) {
      for (const text of [enDictionary[key as keyof typeof enDictionary], zhCN[key as keyof typeof zhCN]]) {
        for (const term of FORBIDDEN_STUDIO_TERMS) {
          if (term.test(text)) offenders.push(`${key}: ${text}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('keeps the Studio copy in its own namespace, with room for every control it shows', () => {
    expect(studioKeys.length).toBeGreaterThanOrEqual(150);
    for (const key of studioKeys) expect(key).toMatch(/^media\.[A-Za-z]+\.[A-Za-z0-9]+$/);
  });
});
