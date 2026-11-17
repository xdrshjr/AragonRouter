/**
 * Hand-built DTOs for the capability console tests. Every factory takes overrides, so a test
 * names only the field it is about; the defaults describe a healthy, fully set-up row.
 */

import type {
  CapabilityAdminDto,
  CredentialDto,
  CredentialSummaryDto,
  JobDto,
  PresetDto,
  ProviderDto,
  Readiness,
  ReadinessCounts,
} from '@/components/console/capability-types';

export const NOW = 1_800_000_000_000;

export function counts(overrides: Partial<ReadinessCounts> = {}): ReadinessCounts {
  return {
    providers: 1,
    enabledProviders: 1,
    credentials: 3,
    serviceable: 3,
    healthy: 3,
    downCooling: 0,
    awaitingRecheck: 0,
    cooling: 0,
    ...overrides,
  };
}

export function readiness(
  state: Readiness['state'],
  reason: string,
  overrides: Partial<ReadinessCounts> = {},
): Readiness {
  return { state, reason, counts: counts(overrides) };
}

export function capability(overrides: Partial<CapabilityAdminDto> = {}): CapabilityAdminDto {
  return {
    id: 'ai_image',
    kind: 'generate',
    label: { en: 'AI image generation', zh: 'AI 图片生成' },
    quotaUnit: 'image',
    enabled: true,
    defaultDailyLimit: 20,
    readiness: readiness('ready', 'healthy'),
    grants: { basic: true, standard: true, premium: true },
    today: { calls: 12, errors: 1 },
    sortOrder: 0,
    tested: true,
    ...overrides,
  };
}

export function provider(overrides: Partial<ProviderDto> = {}): ProviderDto {
  return {
    id: 'prov-1',
    capabilityId: 'ai_image',
    preset: 'ark-seedream',
    name: 'Seedream main',
    baseUrl: 'https://ark.cn-beijing.volces.com',
    params: { defaultModel: 'doubao-seedream-5-0-260128' },
    enabled: true,
    position: 0,
    timeoutMs: 120_000,
    keyStrategy: 'failover',
    keyMaxAttempts: 3,
    pool: { total: 4, available: 2, cooling: 1, failed: 1, disabled: 0, expired: 0 },
    egress: {
      mode: 'direct',
      strategy: 'failover',
      airportCount: 0,
      pinnedNodeName: null,
      allowDirectFallback: false,
    },
    liveJobs: 0,
    lastTest: { outcome: 'ok', at: NOW - 180_000, latencyMs: 120, reason: null },
    lastLive: null,
    createdAt: NOW - 86_400_000,
    updatedAt: NOW - 3_600_000,
    ...overrides,
  };
}

export function credential(overrides: Partial<CredentialDto> = {}): CredentialDto {
  return {
    id: 'cred-1',
    providerId: 'prov-1',
    label: 'Team key',
    keyHint: '****abcd',
    enabled: true,
    position: 0,
    health: 'ok',
    state: 'available',
    consecutiveFailures: 0,
    cooldownUntil: null,
    lastStatus: 200,
    lastError: null,
    lastCheckedAt: NOW - 60_000,
    lastCheckLatencyMs: 95,
    lastCheckOutcome: 'ok',
    lastUsedAt: NOW - 30_000,
    lastSuccessAt: NOW - 30_000,
    lastFailureAt: null,
    successCount: 41,
    failureCount: 2,
    note: null,
    expiresAt: null,
    rpmLimit: null,
    createdAt: NOW - 86_400_000,
    updatedAt: NOW - 60_000,
    ...overrides,
  };
}

export function summary(overrides: Partial<CredentialSummaryDto> = {}): CredentialSummaryDto {
  return {
    total: 4,
    available: 2,
    cooling: 1,
    invalid: 1,
    exhausted: 0,
    disabled: 0,
    expired: 0,
    failed: 1,
    ...overrides,
  };
}

export function job(overrides: Partial<JobDto> = {}): JobDto {
  return {
    id: 'job-aaaaaaaa-1',
    capability: 'ai_video',
    status: 'running',
    phase: 'generating',
    model: 'doubao-seedance-2-0-260128',
    params: { promptChars: 24, duration: 4, resolution: '480p', aspectRatio: '16:9', mode: null },
    error: null,
    asset: null,
    createdAt: NOW - 90_000,
    updatedAt: NOW - 10_000,
    finishedAt: null,
    deadlineAt: NOW + 600_000,
    userId: 'user-1',
    apiKeyId: null,
    providerId: 'prov-1',
    origin: 'api',
    ...overrides,
  };
}

/** The TTS preset exactly as `describePreset` publishes it. */
export const TTS_PRESET: PresetDto = {
  id: 'volcano-tts',
  capabilityId: 'tts',
  label: { en: 'Volcengine TTS', zh: '火山引擎语音合成' },
  defaultBaseUrl: 'https://openspeech.bytedance.com',
  params: [
    {
      name: 'resourceId',
      kind: 'choice',
      labelKey: 'resourceId',
      required: true,
      default: 'seed-tts-2.0',
      choices: ['seed-tts-2.0', 'seed-tts-1.0', 'seed-tts-1.0-concurr'],
    },
    {
      name: 'defaultVoice',
      kind: 'text',
      labelKey: 'defaultVoice',
      required: false,
      pattern: '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$',
    },
  ],
  verifyLevel: 'billed_minimal',
  probeSummary: 'Synthesises one character (a billed minimal call)',
  assetHostSuffixes: [],
  docsUrl: 'https://www.volcengine.com/docs/6561',
};

/** The video preset: a model choice that unlocks the custom-model fields. */
export const VIDEO_PRESET: PresetDto = {
  id: 'ark-seedance',
  capabilityId: 'ai_video',
  label: { en: 'Volcengine ARK Seedance', zh: '火山方舟 Seedance' },
  defaultBaseUrl: 'https://ark.cn-beijing.volces.com',
  params: [
    {
      name: 'defaultModel',
      kind: 'choice',
      labelKey: 'defaultModel',
      required: true,
      default: 'doubao-seedance-2-0-260128',
      choices: ['doubao-seedance-2-0-260128', 'custom'],
    },
    {
      name: 'customModel',
      kind: 'text',
      labelKey: 'customModel',
      required: false,
      pattern: '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$',
      requiredWhen: { field: 'defaultModel', equals: 'custom' },
    },
    {
      name: 'customProfile',
      kind: 'choice',
      labelKey: 'customProfile',
      required: false,
      default: 'text_only',
      choices: ['text_only', 'first_frame', 'reference_images'],
    },
  ],
  verifyLevel: 'free',
  probeSummary: 'GET /api/v3/contents/generations/tasks',
  assetHostSuffixes: [],
  docsUrl: 'https://www.volcengine.com/docs/82379',
};
