/**
 * The copy tables are exhaustive (AC-17, AC-28): every value of every enum the console shows
 * has a sentence in both languages. The tables are compared with the *server's* enums, not
 * with the console's own mirror, so a value added to the gateway without copy is a red test.
 */

import { describe, expect, it } from 'vitest';
import {
  ASSET_KIND_KEYS,
  ASSET_ORIGIN_KEYS,
  CHECKLIST_STEP_KEYS,
  CREDENTIAL_FILTER_KEYS,
  CREDENTIAL_STATE_KEYS,
  DRAFT_PROBLEM_KEYS,
  DRAWER_SECTION_KEYS,
  EVENT_KIND_KEYS,
  FORM_PROBLEM_KEYS,
  JOB_ERROR_KEYS,
  JOB_PHASE_KEYS,
  JOB_STATUS_KEYS,
  KEY_STRATEGY_KEYS,
  KIND_KEYS,
  MEDIA_ERROR_KEYS,
  NEXT_ACTION_KEYS,
  PARAM_COPY_KEYS,
  PARAM_PROBLEM_KEYS,
  POOL_SEGMENT_KEYS,
  PROBE_KEYS,
  READINESS_LABEL_KEYS,
  READINESS_REASON_KEYS,
  SAMPLE_KEYS,
  TAB_KEYS,
  TIER_KEYS,
  TIER_SHORT_KEYS,
  UNIT_KEYS,
  describeFailure,
  describeProbeSummary,
  formatRelativeEpoch,
  jobErrorKey,
  mediaErrorKey,
  pickLabel,
} from '@/components/console/capabilities/capability-copy';
import { ApiError } from '@/components/console/api';
import {
  CREDENTIAL_FILTERS,
  DRAWER_SECTIONS,
  TAB_IDS,
} from '@/components/console/capabilities/capability-state';
import { CAPABILITY_EVENT_KINDS } from '@/lib/media/credentials/events';
import { MEDIA_ERROR_STATUS } from '@/lib/media/errors';
import { PROVIDER_PRESETS } from '@/lib/media/presets';
import { READINESS_REASONS } from '@/lib/media/readiness';
import { CAPABILITY_REGISTRY } from '@/lib/media/registry';
import {
  CAPABILITY_IDS,
  JOB_ERROR_CODES,
  JOB_PHASES,
  JOB_STATUSES,
  MEDIA_ERROR_CODES,
  PROBE_OUTCOMES,
  type AssetKind,
  type AssetOrigin,
} from '@/lib/media/types';

/** The server declares these two as unions only, so the test restates them (type-checked). */
const ASSET_KINDS = ['image', 'video', 'audio'] satisfies AssetKind[];
const ASSET_ORIGINS = ['generated', 'ingest', 'admin_test'] satisfies AssetOrigin[];
import { USER_TIERS, KEY_STRATEGIES } from '@/lib/types';
import { createTranslator } from '@/i18n/translate';
import type { MessageKey } from '@/i18n/types';
import { en as englishDictionary } from '@/i18n/messages/en';
import { zhCN as chineseDictionary } from '@/i18n/messages/zh-CN';
import { NOW } from './support/fixtures';

const EN = createTranslator('en');
const ZH = createTranslator('zh-CN');

/** Every value of `table` is a key both dictionaries define. */
function expectKeys(table: Readonly<Record<string, MessageKey>>, label: string): void {
  for (const [name, key] of Object.entries(table)) {
    expect(key in englishDictionary, `${label}.${name} -> ${key} (en)`).toBe(true);
    expect(key in chineseDictionary, `${label}.${name} -> ${key} (zh-CN)`).toBe(true);
  }
}

describe('every enum value has a key in both languages', () => {
  it('covers the capability enums the gateway declares', () => {
    expect(Object.keys(KIND_KEYS).sort()).toEqual(
      [...new Set(CAPABILITY_IDS.map((id) => CAPABILITY_REGISTRY[id].kind))].sort(),
    );
    expect(Object.keys(UNIT_KEYS).sort()).toEqual(
      [...new Set(CAPABILITY_IDS.map((id) => CAPABILITY_REGISTRY[id].quotaUnit))].sort(),
    );
    expect(Object.keys(TIER_KEYS).sort()).toEqual([...USER_TIERS].sort());
    expect(Object.keys(TIER_SHORT_KEYS).sort()).toEqual([...USER_TIERS].sort());
    expect(Object.keys(KEY_STRATEGY_KEYS).sort()).toEqual([...KEY_STRATEGIES].sort());
    expect(Object.keys(SAMPLE_KEYS).sort()).toEqual([...CAPABILITY_IDS].sort());
    for (const [label, table] of Object.entries({
      KIND_KEYS,
      UNIT_KEYS,
      TIER_KEYS,
      TIER_SHORT_KEYS,
      KEY_STRATEGY_KEYS,
      SAMPLE_KEYS,
    })) {
      expectKeys(table, label);
    }
  });

  it('covers the six readiness states and every reason token the gateway can send', () => {
    expect(Object.keys(READINESS_LABEL_KEYS).sort()).toEqual(
      ['degraded', 'down', 'no_credential', 'no_provider', 'off', 'ready'],
    );
    expect(Object.keys(READINESS_REASON_KEYS).sort()).toEqual(
      Object.values(READINESS_REASONS).sort(),
    );
    expectKeys(READINESS_LABEL_KEYS, 'READINESS_LABEL_KEYS');
    expectKeys(READINESS_REASON_KEYS, 'READINESS_REASON_KEYS');
    expectKeys(NEXT_ACTION_KEYS, 'NEXT_ACTION_KEYS');
    expectKeys(CHECKLIST_STEP_KEYS, 'CHECKLIST_STEP_KEYS');
    expectKeys(POOL_SEGMENT_KEYS, 'POOL_SEGMENT_KEYS');
  });

  it('gives all seven probe outcomes a label, a diagnosis and a next step', () => {
    expect(Object.keys(PROBE_KEYS).sort()).toEqual([...PROBE_OUTCOMES].sort());
    for (const outcome of PROBE_OUTCOMES) {
      for (const part of ['label', 'diagnosis', 'next'] as const) {
        const key = PROBE_KEYS[outcome][part];
        expect(EN.t(key).length, `${outcome}.${part} en`).toBeGreaterThan(0);
        expect(ZH.t(key).length, `${outcome}.${part} zh`).toBeGreaterThan(0);
        expect(ZH.t(key), `${outcome}.${part} is translated`).not.toBe(EN.t(key));
      }
    }
  });

  it('names the 28 media error codes and the 6 task-level codes, none missing', () => {
    expect(Object.keys(MEDIA_ERROR_KEYS).sort()).toEqual([...MEDIA_ERROR_CODES].sort());
    expect(Object.keys(MEDIA_ERROR_KEYS).sort()).toEqual(Object.keys(MEDIA_ERROR_STATUS).sort());
    expect(MEDIA_ERROR_CODES).toHaveLength(28);
    expect(Object.keys(JOB_ERROR_KEYS).sort()).toEqual([...JOB_ERROR_CODES].sort());
    expect(JOB_ERROR_CODES).toHaveLength(6);
    expectKeys(MEDIA_ERROR_KEYS, 'MEDIA_ERROR_KEYS');
    expectKeys(JOB_ERROR_KEYS, 'JOB_ERROR_KEYS');
  });

  it('covers job, credential, asset and event vocabularies', () => {
    expect(Object.keys(JOB_STATUS_KEYS).sort()).toEqual([...JOB_STATUSES].sort());
    expect(Object.keys(JOB_PHASE_KEYS).sort()).toEqual([...JOB_PHASES].sort());
    expect(Object.keys(ASSET_KIND_KEYS).sort()).toEqual([...ASSET_KINDS].sort());
    expect(Object.keys(ASSET_ORIGIN_KEYS).sort()).toEqual([...ASSET_ORIGINS].sort());
    expect(Object.keys(EVENT_KIND_KEYS).sort()).toEqual([...CAPABILITY_EVENT_KINDS].sort());
    expect(Object.keys(CREDENTIAL_FILTER_KEYS).sort()).toEqual([...CREDENTIAL_FILTERS].sort());
    expect(Object.keys(CREDENTIAL_STATE_KEYS).sort()).toEqual(
      ['available', 'cooling', 'disabled', 'exhausted', 'expired', 'invalid'],
    );
    expect(Object.keys(TAB_KEYS).sort()).toEqual([...TAB_IDS].sort());
    expect(Object.keys(DRAWER_SECTION_KEYS).sort()).toEqual([...DRAWER_SECTIONS].sort());
    for (const [label, table] of Object.entries({
      JOB_STATUS_KEYS,
      JOB_PHASE_KEYS,
      ASSET_KIND_KEYS,
      ASSET_ORIGIN_KEYS,
      EVENT_KIND_KEYS,
      CREDENTIAL_FILTER_KEYS,
      CREDENTIAL_STATE_KEYS,
      TAB_KEYS,
      DRAWER_SECTION_KEYS,
      FORM_PROBLEM_KEYS,
      DRAFT_PROBLEM_KEYS,
      PARAM_PROBLEM_KEYS,
    })) {
      expectKeys(table, label);
    }
  });

  it('has a label and a hint for every field any preset declares (a new preset cannot go blank)', () => {
    const labelKeys = new Set(
      PROVIDER_PRESETS.flatMap((preset) => preset.params.map((field) => field.labelKey)),
    );
    expect(labelKeys.size).toBeGreaterThan(0);
    for (const labelKey of labelKeys) {
      expect(PARAM_COPY_KEYS[labelKey], `no copy for preset field ${labelKey}`).toBeDefined();
      expectKeys({ label: PARAM_COPY_KEYS[labelKey]?.label ?? 'x', hint: PARAM_COPY_KEYS[labelKey]?.hint ?? 'x' } as never, labelKey);
    }
  });
});

describe('one-line diagnosis and a next step for every probe outcome (spec 9.2 table)', () => {
  const EXPECTED_EN: Record<string, { label: string; next: RegExp }> = {
    ok: { label: 'OK', next: /Nothing to do/ },
    invalid_credentials: { label: 'Invalid key', next: /typo|another product line|expired/ },
    not_entitled: { label: 'Not entitled', next: /Activate the model|resource id/ },
    rate_limited: { label: 'Rate limited', next: /later|more keys|RPM/ },
    unreachable: { label: 'Unreachable', next: /base URL|network|airport/ },
    upstream_error: { label: 'Upstream error', next: /Retry later|status page/ },
    unverifiable: { label: 'Cannot verify', next: /live test/ },
  };

  it('says the same thing the spec table says, in English', () => {
    for (const outcome of PROBE_OUTCOMES) {
      const keys = PROBE_KEYS[outcome];
      expect(EN.t(keys.label)).toBe(EXPECTED_EN[outcome]?.label);
      expect(EN.t(keys.next)).toMatch(EXPECTED_EN[outcome]?.next as RegExp);
    }
  });

  it('writes the Chinese labels the console promises', () => {
    expect(ZH.t(PROBE_KEYS.invalid_credentials.label)).toBe('密钥无效');
    expect(ZH.t(PROBE_KEYS.not_entitled.label)).toBe('无权使用');
    expect(ZH.t(READINESS_LABEL_KEYS.ready)).toBe('就绪');
    expect(ZH.t(READINESS_LABEL_KEYS.degraded)).toBe('部分异常');
    expect(ZH.t(READINESS_LABEL_KEYS.down)).toBe('全部凭证失效');
    expect(ZH.t(READINESS_LABEL_KEYS.no_provider)).toBe('未配置上游');
    expect(ZH.t(READINESS_LABEL_KEYS.off)).toBe('已关闭');
  });

  it('keeps the placeholders of the English template in the Chinese one', () => {
    const keys = Object.keys(englishDictionary).filter((key) => key.startsWith('capability.'));
    for (const key of keys) {
      const placeholders = (text: string): string[] =>
        [...text.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((match) => match[1] ?? '').sort();
      expect(placeholders(chineseDictionary[key as keyof typeof chineseDictionary]), key).toEqual(
        placeholders(englishDictionary[key as keyof typeof englishDictionary]),
      );
    }
  });
});

describe('error copy', () => {
  it('maps a known error code to its sentence and an unknown one to the server message', () => {
    expect(mediaErrorKey('scope_changed')).toBe('api.mediaError.scopeChanged');
    expect(mediaErrorKey('nope')).toBeNull();
    expect(mediaErrorKey(null)).toBeNull();
    expect(jobErrorKey('submission_unknown')).toBe('api.jobError.submissionUnknown');
    expect(jobErrorKey('invalid_provider_response')).toBe('api.mediaError.invalidProviderResponse');
    expect(jobErrorKey('mystery')).toBeNull();
  });

  it('reports a failed request with its cause and next step, never a bare "failed"', () => {
    const throttled = new ApiError('slow down', 429, 'http', { code: 'probe_throttled' });
    expect(describeFailure(EN.t, throttled, 'capability.error.generic')).toBe(
      EN.t('api.mediaError.probeThrottled'),
    );
    expect(describeFailure(ZH.t, throttled, 'capability.error.generic')).toBe(
      ZH.t('api.mediaError.probeThrottled'),
    );
    const invalid = new ApiError('name must not be empty', 400, 'http', { code: 'invalid_request' });
    expect(describeFailure(EN.t, invalid, 'capability.error.generic')).toContain(
      'name must not be empty',
    );
    const network = new ApiError('Unable to reach the console API.', 0, 'network');
    expect(describeFailure(EN.t, network, 'capability.error.generic')).toBe(
      EN.t('capability.error.network'),
    );
    const plain = new ApiError('The server reported an internal error.', 500, 'http');
    expect(describeFailure(EN.t, plain, 'capability.error.generic')).toBe(plain.message);
    expect(describeFailure(EN.t, new Error('boom'), 'capability.error.generic')).toBe(
      EN.t('capability.error.generic'),
    );
  });
});

describe('small copy helpers', () => {
  it('picks the name in the viewer language and never returns an empty one', () => {
    const label = { en: 'AI image', zh: 'AI 图片生成' };
    expect(pickLabel(label, 'en')).toBe('AI image');
    expect(pickLabel(label, 'zh-CN')).toBe('AI 图片生成');
    expect(pickLabel({ en: 'Only', zh: '' }, 'zh-CN')).toBe('Only');
  });

  it('writes the last-probe summary as outcome, latency and age', () => {
    const text = describeProbeSummary(
      EN.t,
      { outcome: 'ok', at: NOW - 180_000, latencyMs: 120, reason: null },
      NOW,
    );
    expect(text).toContain('OK');
    expect(text).toContain('120 ms');
    expect(text).toContain('3 min ago');
    const failed = describeProbeSummary(
      EN.t,
      { outcome: 'invalid_credentials', at: NOW - 10_000, latencyMs: null, reason: null },
      NOW,
    );
    expect(failed).toContain('Invalid key');
    expect(failed).toContain('just now');
  });

  it('says "never" for an unset instant', () => {
    expect(formatRelativeEpoch(EN.t, null, NOW)).toBe('never');
    expect(formatRelativeEpoch(EN.t, 0, NOW)).toBe('never');
    expect(formatRelativeEpoch(ZH.t, NOW - 180_000, NOW)).toBe('3 分钟前');
  });
});
