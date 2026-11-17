import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ProviderValidationError } from '@/lib/media/errors';
import {
  PROVIDERS_PER_CAPABILITY_MAX,
  PROVIDER_NAME_MAX,
  normalizeCapabilityId,
  normalizeEnabledFlag,
  normalizeKeyMaxAttempts,
  normalizeKeyStrategyName,
  normalizePosition,
  normalizeProviderBaseUrl,
  normalizeProviderName,
  normalizeProviderTimeout,
  resolvePreset,
} from '@/lib/media/providers/validation';
import { resetMediaPool } from '../pool-fixtures';

function fieldOf(action: () => unknown): string | undefined {
  try {
    action();
  } catch (error) {
    if (error instanceof ProviderValidationError) return error.field;
    throw error;
  }
  throw new Error('expected a ProviderValidationError');
}

describe('upstream field validation', () => {
  beforeEach(() => resetMediaPool());
  afterEach(() => {
    delete process.env.MEDIA_ALLOW_PRIVATE_UPSTREAM;
  });

  it('caps_the_upstreams_of_one_capability_at_ten', () => {
    expect(PROVIDERS_PER_CAPABILITY_MAX).toBe(10);
  });

  it('trims_a_name_and_drops_control_characters', () => {
    expect(normalizeProviderName('  Seedream\u0007 EU  ')).toBe('Seedream EU');
  });

  it.each([
    ['an empty name', '   '],
    ['a non-string name', 42],
    ['an over-long name', 'x'.repeat(PROVIDER_NAME_MAX + 1)],
  ])('rejects_%s_naming_the_field', (_label, value) => {
    expect(fieldOf(() => normalizeProviderName(value))).toBe('name');
  });

  it('accepts_a_public_https_base_url_without_a_trailing_slash', () => {
    expect(normalizeProviderBaseUrl(' https://ark.cn-beijing.volces.com/ ')).toBe(
      'https://ark.cn-beijing.volces.com',
    );
  });

  it.each([
    ['plain http', 'http://api.example.com'],
    ['a loopback host', 'https://127.0.0.1'],
    ['a metadata address', 'https://169.254.169.254'],
    ['a query string', 'https://api.example.com/?x=1'],
    ['an empty value', ''],
  ])('rejects_%s_as_a_base_url', (_label, value) => {
    expect(fieldOf(() => normalizeProviderBaseUrl(value))).toBe('baseUrl');
  });

  it('lets_the_private_upstream_switch_through_for_local_stubs_only', () => {
    process.env.MEDIA_ALLOW_PRIVATE_UPSTREAM = 'on';

    expect(normalizeProviderBaseUrl('http://127.0.0.1:9911')).toBe('http://127.0.0.1:9911');
  });

  it('validates_the_timeout_range_and_passes_absence_through', () => {
    expect(normalizeProviderTimeout(undefined)).toBeUndefined();
    expect(normalizeProviderTimeout(1000)).toBe(1000);
    expect(normalizeProviderTimeout(900_000)).toBe(900_000);
    for (const bad of [999, 900_001, 1500.5, '5000', null]) {
      expect(fieldOf(() => normalizeProviderTimeout(bad))).toBe('timeoutMs');
    }
  });

  it('accepts_only_the_three_key_strategies', () => {
    for (const strategy of ['failover', 'round-robin', 'random'] as const) {
      expect(normalizeKeyStrategyName(strategy)).toBe(strategy);
    }
    expect(normalizeKeyStrategyName(undefined)).toBeUndefined();
    expect(fieldOf(() => normalizeKeyStrategyName('sticky'))).toBe('keyStrategy');
  });

  it('bounds_keyMaxAttempts_to_one_through_ten', () => {
    expect(normalizeKeyMaxAttempts(1)).toBe(1);
    expect(normalizeKeyMaxAttempts(10)).toBe(10);
    for (const bad of [0, 11, 2.5, '3']) {
      expect(fieldOf(() => normalizeKeyMaxAttempts(bad))).toBe('keyMaxAttempts');
    }
  });

  it('wants_a_real_boolean_for_the_enabled_flag', () => {
    expect(normalizeEnabledFlag(false)).toBe(false);
    expect(normalizeEnabledFlag(undefined)).toBeUndefined();
    expect(fieldOf(() => normalizeEnabledFlag('yes'))).toBe('enabled');
    expect(fieldOf(() => normalizeEnabledFlag(1))).toBe('enabled');
  });

  it('keeps_a_target_position_inside_the_capability_limit', () => {
    expect(normalizePosition(0)).toBe(0);
    expect(normalizePosition(PROVIDERS_PER_CAPABILITY_MAX - 1)).toBe(PROVIDERS_PER_CAPABILITY_MAX - 1);
    for (const bad of [-1, PROVIDERS_PER_CAPABILITY_MAX, 1.5, '1']) {
      expect(fieldOf(() => normalizePosition(bad))).toBe('position');
    }
  });

  it('knows_the_six_capabilities_and_nothing_else', () => {
    expect(normalizeCapabilityId('tts')).toBe('tts');
    expect(fieldOf(() => normalizeCapabilityId('asr'))).toBe('capabilityId');
    expect(fieldOf(() => normalizeCapabilityId(undefined))).toBe('capabilityId');
  });

  it('resolves_a_preset_only_inside_its_own_capability', () => {
    expect(resolvePreset('ai_image', 'ark-seedream').id).toBe('ark-seedream');
    expect(fieldOf(() => resolvePreset('ai_video', 'ark-seedream'))).toBe('preset');
    expect(fieldOf(() => resolvePreset('ai_image', 'no-such-preset'))).toBe('preset');
    expect(fieldOf(() => resolvePreset('ai_image', 7))).toBe('preset');
  });
});
