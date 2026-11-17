/**
 * The upstream form as plain data (spec 9.2: "new upstream" and the drawer's settings).
 *
 * The draft keeps every field as the text the administrator typed; `validateDraft` judges it
 * once and `build*Payload` turns it into the request, sending only what changed on an edit.
 * The server stays the authority (it also runs the SSRF guard on `baseUrl`), so these checks
 * only spare a round trip and put the message next to the field.
 */

import type {
  CapabilityId,
  CreateCapabilityProviderPayload,
  KeyStrategyName,
  PresetDto,
  ProviderDto,
  UpdateCapabilityProviderPayload,
} from '@/components/console/capability-types';
import {
  KEY_MAX_ATTEMPTS_DEFAULT,
  KEY_MAX_ATTEMPTS_MAX,
  KEY_MAX_ATTEMPTS_MIN,
  PROVIDER_NAME_MAX,
  PROVIDER_TIMEOUT_DEFAULT_MS,
  PROVIDER_TIMEOUT_MAX_MS,
  PROVIDER_TIMEOUT_MIN_MS,
} from '@/components/console/capability-types';
import {
  collectParams,
  initialParamValues,
  validateParamValues,
  type ParamProblem,
} from '@/components/console/capabilities/capability-state';

export interface ProviderDraft {
  capabilityId: CapabilityId | null;
  presetId: string | null;
  name: string;
  /** Empty means "the preset's default host". */
  baseUrl: string;
  params: Record<string, string>;
  /** The timeout in whole seconds, as typed. */
  timeoutSeconds: string;
  keyStrategy: KeyStrategyName;
  keyMaxAttempts: string;
  isEnabled: boolean;
}

export type DraftField = 'name' | 'baseUrl' | 'timeoutSeconds' | 'keyMaxAttempts';
export type DraftProblem = 'required' | 'tooLong' | 'invalidUrl' | 'outOfRange';

export interface DraftProblems {
  fields: Partial<Record<DraftField, DraftProblem>>;
  params: Record<string, ParamProblem>;
}

/** A blank draft; `capabilityId` is preselected when the form opens from a capability row. */
export function emptyDraft(capabilityId: CapabilityId | null = null): ProviderDraft {
  return {
    capabilityId,
    presetId: null,
    name: '',
    baseUrl: '',
    params: {},
    timeoutSeconds: String(PROVIDER_TIMEOUT_DEFAULT_MS / 1000),
    keyStrategy: 'failover',
    keyMaxAttempts: String(KEY_MAX_ATTEMPTS_DEFAULT),
    isEnabled: true,
  };
}

/** Choose a preset: its parameter defaults replace whatever the previous preset left. */
export function applyPreset(draft: ProviderDraft, preset: PresetDto): ProviderDraft {
  return {
    ...draft,
    capabilityId: preset.capabilityId,
    presetId: preset.id,
    params: initialParamValues(preset),
  };
}

/** The draft of an existing upstream, for the drawer's settings form. */
export function draftFromProvider(
  provider: ProviderDto,
  preset: PresetDto | undefined,
): ProviderDraft {
  return {
    capabilityId: provider.capabilityId,
    presetId: provider.preset,
    name: provider.name,
    baseUrl: provider.baseUrl,
    params: preset ? initialParamValues(preset, provider.params) : {},
    timeoutSeconds: String(Math.round(provider.timeoutMs / 1000)),
    keyStrategy: provider.keyStrategy,
    keyMaxAttempts: String(provider.keyMaxAttempts),
    isEnabled: provider.enabled,
  };
}

function isWholeNumberIn(text: string, min: number, max: number): boolean {
  if (!/^\d{1,7}$/.test(text.trim())) return false;
  const value = Number(text);
  return value >= min && value <= max;
}

function isHttpUrl(text: string): boolean {
  try {
    const { protocol } = new URL(text);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    // Not parseable as a URL at all: reported as an invalid address next to the field.
    return false;
  }
}

function nameProblem(name: string): DraftProblem | null {
  const trimmed = name.trim();
  if (trimmed.length === 0) return 'required';
  return trimmed.length > PROVIDER_NAME_MAX ? 'tooLong' : null;
}

/** Everything wrong with a draft; both maps are empty when it may be submitted. */
export function validateDraft(draft: ProviderDraft, preset: PresetDto | undefined): DraftProblems {
  const fields: DraftProblems['fields'] = {};
  const name = nameProblem(draft.name);
  if (name !== null) fields.name = name;
  if (draft.baseUrl.trim().length > 0 && !isHttpUrl(draft.baseUrl.trim())) {
    fields.baseUrl = 'invalidUrl';
  }
  const seconds = [PROVIDER_TIMEOUT_MIN_MS / 1000, PROVIDER_TIMEOUT_MAX_MS / 1000] as const;
  if (!isWholeNumberIn(draft.timeoutSeconds, seconds[0], seconds[1])) {
    fields.timeoutSeconds = 'outOfRange';
  }
  if (!isWholeNumberIn(draft.keyMaxAttempts, KEY_MAX_ATTEMPTS_MIN, KEY_MAX_ATTEMPTS_MAX)) {
    fields.keyMaxAttempts = 'outOfRange';
  }
  return { fields, params: preset ? validateParamValues(preset, draft.params) : {} };
}

/** True when a draft has no problem at all. */
export function isDraftValid(problems: DraftProblems): boolean {
  return Object.keys(problems.fields).length === 0 && Object.keys(problems.params).length === 0;
}

/**
 * The `POST` body of a new upstream.
 *
 * @throws Error when the draft has no capability or preset; the form only enables its submit
 *   button once both are chosen, so reaching this is a programming error.
 */
export function buildCreatePayload(
  draft: ProviderDraft,
  preset: PresetDto,
): CreateCapabilityProviderPayload {
  if (draft.capabilityId === null) throw new Error('buildCreatePayload: no capability chosen');
  const payload: CreateCapabilityProviderPayload = {
    capabilityId: draft.capabilityId,
    preset: preset.id,
    name: draft.name.trim(),
    params: collectParams(preset, draft.params),
    timeoutMs: Number(draft.timeoutSeconds) * 1000,
    keyStrategy: draft.keyStrategy,
    keyMaxAttempts: Number(draft.keyMaxAttempts),
    enabled: draft.isEnabled,
  };
  const baseUrl = draft.baseUrl.trim();
  if (baseUrl.length > 0) payload.baseUrl = baseUrl;
  return payload;
}

function sameParams(
  left: Readonly<Record<string, unknown>>,
  right: Record<string, string>,
): boolean {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...keys].every((key) => (left[key] ?? '') === (right[key] ?? ''));
}

/** The `PATCH` body of an edit: only the fields whose value differs from the stored one. */
export function buildUpdatePayload(
  provider: ProviderDto,
  draft: ProviderDraft,
  preset: PresetDto | undefined,
): UpdateCapabilityProviderPayload {
  const patch: UpdateCapabilityProviderPayload = {};
  if (draft.name.trim() !== provider.name) patch.name = draft.name.trim();
  const baseUrl = draft.baseUrl.trim();
  if (baseUrl.length > 0 && baseUrl !== provider.baseUrl) patch.baseUrl = baseUrl;
  const params = preset ? collectParams(preset, draft.params) : {};
  if (preset && !sameParams(provider.params, params)) patch.params = params;
  const timeoutMs = Number(draft.timeoutSeconds) * 1000;
  if (timeoutMs !== provider.timeoutMs) patch.timeoutMs = timeoutMs;
  if (draft.keyStrategy !== provider.keyStrategy) patch.keyStrategy = draft.keyStrategy;
  const attempts = Number(draft.keyMaxAttempts);
  if (attempts !== provider.keyMaxAttempts) patch.keyMaxAttempts = attempts;
  if (draft.isEnabled !== provider.enabled) patch.enabled = draft.isEnabled;
  return patch;
}

/** True when an edit would send nothing: the Save button stays disabled. */
export function isPatchEmpty(patch: UpdateCapabilityProviderPayload): boolean {
  return Object.keys(patch).length === 0;
}
