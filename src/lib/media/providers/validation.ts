/**
 * Admin-side validation of upstream instances (spec §5.11, §6.1).
 *
 * Everything an administrator types about an upstream is checked once, here, at the
 * boundary; `crud.ts` then trusts the normalised values. Every failure is a
 * `ProviderValidationError` (400 `invalid_request`) that names the offending field.
 */

import { isMediaPrivateUpstreamAllowed } from '@/lib/env';
import {
  KEY_MAX_ATTEMPTS_MAX,
  KEY_MAX_ATTEMPTS_MIN,
} from '@/lib/provider-credentials/validation';
import { isKeyStrategy } from '@/lib/types';
import { validateBaseUrl } from '../adapters/url-guard';
import { ProviderValidationError } from '../errors';
import { getPreset } from '../presets';
import { isCapabilityId } from '../types';
import type { CapabilityId, KeyStrategyName, ProviderPreset } from '../types';

/** Upstream instances one capability may hold; the console mirrors this number. */
export const PROVIDERS_PER_CAPABILITY_MAX = 10;
export const PROVIDER_NAME_MAX = 64;
export const PROVIDER_TIMEOUT_MIN_MS = 1000;
export const PROVIDER_TIMEOUT_MAX_MS = 900_000;
export const PROVIDER_TIMEOUT_DEFAULT_MS = 120_000;

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/g;

/** A capability id from a request body. */
export function normalizeCapabilityId(value: unknown): CapabilityId {
  if (!isCapabilityId(value)) {
    throw new ProviderValidationError('capabilityId is not a known capability', 'capabilityId');
  }
  return value;
}

/**
 * The preset an upstream is built from. It must exist and belong to the capability: a
 * Pexels preset under `ai_image` would be a form the console cannot render honestly.
 */
export function resolvePreset(capabilityId: CapabilityId, value: unknown): ProviderPreset {
  if (typeof value !== 'string' || value.length === 0) {
    throw new ProviderValidationError('preset must be a string', 'preset');
  }
  const preset = getPreset(value);
  if (!preset) throw new ProviderValidationError('preset is not a known preset', 'preset');
  if (preset.capabilityId !== capabilityId) {
    throw new ProviderValidationError(
      `preset ${preset.id} does not serve the capability ${capabilityId}`,
      'preset',
    );
  }
  return preset;
}

/** A display name: control characters dropped, trimmed, 1 to {@link PROVIDER_NAME_MAX} long. */
export function normalizeProviderName(value: unknown): string {
  if (typeof value !== 'string') throw new ProviderValidationError('name must be a string', 'name');
  const name = value.replace(CONTROL_CHARACTERS, '').trim();
  if (name.length === 0) throw new ProviderValidationError('name must not be empty', 'name');
  if (name.length > PROVIDER_NAME_MAX) {
    throw new ProviderValidationError(
      `name must be at most ${PROVIDER_NAME_MAX} characters`,
      'name',
    );
  }
  return name;
}

/**
 * Run the SSRF guard on an administrator-supplied base URL. Private hosts are refused
 * unless `MEDIA_ALLOW_PRIVATE_UPSTREAM=on` (local stubs only).
 *
 * @throws ProviderValidationError (`field: 'baseUrl'`), from this check or the guard.
 */
export function normalizeProviderBaseUrl(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ProviderValidationError('baseUrl must be a non-empty string', 'baseUrl');
  }
  return validateBaseUrl(value, { allowPrivate: isMediaPrivateUpstreamAllowed() });
}

/** Per-call timeout in ms; `undefined` means "not provided". */
export function normalizeProviderTimeout(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  const valid =
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= PROVIDER_TIMEOUT_MIN_MS &&
    value <= PROVIDER_TIMEOUT_MAX_MS;
  if (!valid) {
    const range = `${PROVIDER_TIMEOUT_MIN_MS} and ${PROVIDER_TIMEOUT_MAX_MS}`;
    throw new ProviderValidationError(`timeoutMs must be an integer between ${range}`, 'timeoutMs');
  }
  return value as number;
}

/** Credential rotation strategy; `undefined` means "not provided". */
export function normalizeKeyStrategyName(value: unknown): KeyStrategyName | undefined {
  if (value === undefined) return undefined;
  if (!isKeyStrategy(value)) {
    throw new ProviderValidationError(
      'keyStrategy must be failover, round-robin or random',
      'keyStrategy',
    );
  }
  return value;
}

/** Credentials one request may try on one upstream; `undefined` means "not provided". */
export function normalizeKeyMaxAttempts(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  const valid =
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= KEY_MAX_ATTEMPTS_MIN &&
    value <= KEY_MAX_ATTEMPTS_MAX;
  if (!valid) {
    const range = `${KEY_MAX_ATTEMPTS_MIN} and ${KEY_MAX_ATTEMPTS_MAX}`;
    throw new ProviderValidationError(
      `keyMaxAttempts must be an integer between ${range}`,
      'keyMaxAttempts',
    );
  }
  return value as number;
}

/** A strict boolean flag; `undefined` means "not provided". */
export function normalizeEnabledFlag(
  value: unknown,
  field: string = 'enabled',
): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') {
    throw new ProviderValidationError(`${field} must be a boolean`, field);
  }
  return value;
}

/** Target index of a re-order; `undefined` means "not provided". */
export function normalizePosition(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  const valid =
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value < PROVIDERS_PER_CAPABILITY_MAX;
  if (!valid) {
    throw new ProviderValidationError(
      `position must be an integer between 0 and ${PROVIDERS_PER_CAPABILITY_MAX - 1}`,
      'position',
    );
  }
  return value as number;
}
