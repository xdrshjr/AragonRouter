/**
 * The smaller pieces of the key pool UI: the add / edit key form and its rules, the rotation
 * settings card, the admin-only log columns and the new route-preview exclusion reason.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

import { LogDetailList } from '@/components/console/LogTable';
import { CredentialFormFields } from '@/components/console/providers/CredentialFormDialog';
import { PoolSettingsCard } from '@/components/console/providers/PoolSettingsCard';
import { previewModelRoute } from '@/components/console/api';
import {
  EXCLUSION_LABELS,
  NO_CREDENTIAL_DETAIL,
  describeExcludedCandidate,
} from '@/components/console/routes/route-copy';
import {
  COOLDOWN_NOTE,
  LAST_KEY_WARNING,
  STRATEGY_DESCRIPTIONS,
  describeBulkDelete,
  describeSequentialWarning,
  estimateSequentialMinutes,
} from '@/components/console/credential-copy';
import {
  EMPTY_CREDENTIAL_FORM,
  buildCreateCredentialPayload,
  buildUpdateCredentialPayload,
  hasErrors,
  validateCredentialForm,
  validateCredentialKey,
  validateKeyMaxAttempts,
  type CredentialFormValues,
} from '@/components/console/validation';
import type {
  CredentialPublic,
  RequestLogPublic,
  RoutePreviewCandidate,
} from '@/components/console/types';

const NOOP = (): void => {};

function credential(overrides: Partial<CredentialPublic> = {}): CredentialPublic {
  return {
    id: 'cred-1',
    providerId: 'prov-1',
    label: 'Team key',
    maskedKey: 'sk-a…9fQz',
    enabled: true,
    health: 'ok',
    availability: 'available',
    cooldownUntil: null,
    consecutiveFailures: 0,
    lastStatus: 200,
    lastError: null,
    lastCheckedAt: null,
    lastCheckLatencyMs: null,
    lastUsedAt: null,
    lastSuccessAt: null,
    lastFailureAt: null,
    successCount: 0,
    failureCount: 0,
    position: 0,
    note: null,
    expiresAt: null,
    expiry: 'none',
    rpmLimit: null,
    createdAt: null,
    updatedAt: null,
    ...overrides,
  };
}

describe('key rules', () => {
  const GOOD = 'sk-live-0123456789';

  it('mirrors the gateway: 8..4096 characters, no spaces, no control characters', () => {
    expect(validateCredentialKey(GOOD, { required: true })).toBeNull();
    expect(validateCredentialKey('x'.repeat(8), { required: true })).toBeNull();
    expect(validateCredentialKey('x'.repeat(7), { required: true })).toMatch(/at least 8/);
    expect(validateCredentialKey('x'.repeat(4096), { required: true })).toBeNull();
    expect(validateCredentialKey('x'.repeat(4097), { required: true })).toMatch(/at most 4096/);
    expect(validateCredentialKey('Bearer sk-live-0123456789', { required: true })).toMatch(/spaces/);
    expect(validateCredentialKey('sk-live-\u0007-0123', { required: true })).toMatch(/not allowed/);
  });

  it('requires a key on create and lets an edit leave it blank', () => {
    expect(validateCredentialKey('   ', { required: true })).toBe('Enter the API key.');
    expect(validateCredentialKey('   ', { required: false })).toBeNull();
    const form: CredentialFormValues = { ...EMPTY_CREDENTIAL_FORM };
    expect(validateCredentialForm(form, { mode: 'create' }).apiKey).toBeTruthy();
    expect(hasErrors(validateCredentialForm(form, { mode: 'edit' }))).toBe(false);
  });

  it('caps the label at 64 characters', () => {
    const form = { ...EMPTY_CREDENTIAL_FORM, apiKey: GOOD, label: 'x'.repeat(65) };
    expect(validateCredentialForm(form, { mode: 'create' }).label).toMatch(/64/);
    expect(hasErrors(validateCredentialForm({ ...form, label: 'x'.repeat(64) }, { mode: 'create' }))).toBe(false);
  });

  it('builds the create body with a trimmed key and no empty label', () => {
    expect(buildCreateCredentialPayload({ label: '  ', apiKey: ` ${GOOD} `, enabled: true })).toEqual({
      apiKey: GOOD,
      enabled: true,
    });
    expect(buildCreateCredentialPayload({ label: ' Team ', apiKey: GOOD, enabled: false })).toEqual({
      apiKey: GOOD,
      enabled: false,
      label: 'Team',
    });
  });

  it('sends an edit only what changed, and never a blank key', () => {
    const original = { label: 'Team key', enabled: true };
    expect(buildUpdateCredentialPayload({ label: 'Team key', apiKey: '', enabled: true }, original)).toEqual({});
    expect(buildUpdateCredentialPayload({ label: 'Renamed', apiKey: '  ', enabled: false }, original)).toEqual({
      label: 'Renamed',
      enabled: false,
    });
    expect(buildUpdateCredentialPayload({ label: 'Team key', apiKey: GOOD, enabled: true }, original)).toEqual({
      apiKey: GOOD,
    });
  });

  it('bounds "max keys per request" to 1..10', () => {
    expect(validateKeyMaxAttempts(1)).toBeNull();
    expect(validateKeyMaxAttempts(10)).toBeNull();
    expect(validateKeyMaxAttempts(0)).toMatch(/between 1 and 10/);
    expect(validateKeyMaxAttempts(11)).toMatch(/between 1 and 10/);
    expect(validateKeyMaxAttempts(2.5)).toMatch(/whole number/);
    expect(validateKeyMaxAttempts(Number.NaN)).toMatch(/whole number/);
  });
});

function renderFields(editing: CredentialPublic | null, values: CredentialFormValues, errors = {}): string {
  return renderToStaticMarkup(
    <CredentialFormFields
      editing={editing}
      values={values}
      errors={errors}
      pending={false}
      onChange={NOOP}
      onSubmit={NOOP}
    />,
  );
}

describe('key form', () => {
  it('add: a required password field, never autofilled', () => {
    const html = renderFields(null, EMPTY_CREDENTIAL_FORM);
    expect(html).toContain('type="password"');
    expect(html).toContain('autoComplete="new-password"');
    expect(html).toContain('Stored encrypted; only a masked form is ever shown.');
    expect(html).toContain('<span class="ml-0.5 text-danger" aria-hidden="true">*</span>');
    expect(html).toContain('Optional, up to 64 characters.');
  });

  it('edit: shows the stored mask as a hint, never as a value, and keeps the key when blank', () => {
    const html = renderFields(credential(), { label: 'Team key', apiKey: '', enabled: true });
    expect(html).toContain('Currently sk-a…9fQz. Leave blank to keep it.');
    expect(html).toContain('placeholder="Leave blank to keep the current key"');
    expect(html).not.toContain('value="sk-a');
    expect(html).toContain('value="Team key"');
  });

  it('shows validation messages as alerts tied to their field', () => {
    const html = renderFields(null, EMPTY_CREDENTIAL_FORM, { apiKey: 'Enter the API key.' });
    expect(html).toContain('role="alert"');
    expect(html).toContain('Enter the API key.');
    expect(html).toContain('aria-invalid="true"');
  });
});

describe('rotation settings card', () => {
  it('explains the strategy in use and the cooldown rule', () => {
    const html = renderToStaticMarkup(
      <PoolSettingsCard provider={{ keyStrategy: 'failover', keyMaxAttempts: 4 }} saving={false} error={null} onSave={NOOP} />,
    );
    expect(html).toContain('Max keys per request');
    expect(html).toContain(STRATEGY_DESCRIPTIONS.failover);
    expect(html).toContain(COOLDOWN_NOTE);
    expect(html).toContain('value="4"');
    expect(html).toContain('Failover (priority order)');
    // Nothing changed yet, so there is nothing to save.
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Save settings/);
  });

  it('falls back to round-robin and 3 for a provider from an older server', () => {
    const html = renderToStaticMarkup(
      <PoolSettingsCard provider={{}} saving={false} error="Could not save." onSave={NOOP} />,
    );
    expect(html).toContain(STRATEGY_DESCRIPTIONS['round-robin']);
    expect(html).toContain('value="3"');
    expect(html).toContain('Could not save.');
  });

  it('has labelled stepper buttons for keyboard and screen-reader use', () => {
    const html = renderToStaticMarkup(
      <PoolSettingsCard provider={{ keyStrategy: 'random', keyMaxAttempts: 1 }} saving={false} error={null} onSave={NOOP} />,
    );
    expect(html).toContain('aria-label="Fewer keys per request"');
    expect(html).toContain('aria-label="More keys per request"');
    // At the lower bound the decrement is disabled.
    expect(html).toMatch(/aria-label="Fewer keys per request"[^>]*disabled=""|disabled=""[^>]*aria-label="Fewer keys per request"/);
  });
});

function logRow(overrides: Partial<RequestLogPublic> = {}): RequestLogPublic {
  return {
    id: 'log-1',
    createdAt: '2025-01-01T00:00:00.000Z',
    protocol: 'anthropic',
    path: '/v1/messages',
    model: 'claude',
    upstream: 'https://api.anthropic.com',
    status: 200,
    latencyMs: 100,
    inputTokens: 1,
    outputTokens: 2,
    apiKeyId: 'key-1',
    error: null,
    stream: false,
    ...overrides,
  };
}

describe('log details', () => {
  it('administrator view: the pool key and how many keys were tried', () => {
    const html = renderToStaticMarkup(
      <LogDetailList
        showCredential
        row={logRow({ credentialId: 'c1', credentialLabel: 'Key 002', credentialAttempts: 2 })}
      />,
    );
    expect(html).toContain('Upstream key');
    expect(html).toContain('Key 002');
    expect(html).toContain('Keys tried');
    expect(html).toMatch(/Keys tried<\/dt><dd[^>]*>2</);
  });

  it('shows "Deleted key" with a short id when the key is gone', () => {
    const html = renderToStaticMarkup(
      <LogDetailList showCredential row={logRow({ credentialId: '0123456789abcdef', credentialLabel: null, credentialAttempts: 1 })} />,
    );
    expect(html).toContain('Deleted key');
    expect(html).toContain('01234567');
    expect(html).not.toContain('89abcdef');
  });

  it('a request that used no key reads as a dash', () => {
    const html = renderToStaticMarkup(<LogDetailList showCredential row={logRow({ credentialId: null, credentialAttempts: null })} />);
    expect(html).toMatch(/Upstream key<\/dt><dd[^>]*>—</);
    expect(html).toMatch(/Keys tried<\/dt><dd[^>]*>—</);
  });

  it('member view (the default): none of the pool columns, even if a row carried them', () => {
    const html = renderToStaticMarkup(
      <LogDetailList row={logRow({ credentialId: 'c1', credentialLabel: 'Key 002', credentialAttempts: 2 })} />,
    );
    expect(html).not.toContain('Upstream key');
    expect(html).not.toContain('Keys tried');
    expect(html).not.toContain('Key 002');
  });
});

describe('route preview: no usable key', () => {
  const candidate: RoutePreviewCandidate = {
    targetId: 't1',
    providerId: 'prov-1',
    providerName: 'Primary',
    protocol: 'anthropic',
    upstreamModelId: 'claude',
    weight: 1,
    position: 0,
    order: null,
    eligible: false,
    reason: 'no_credential',
    message: null,
    coolingDown: false,
    consecutiveFailures: 0,
    cooldownUntil: null,
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('has a label and a fallback sentence that sends the operator to the Keys page', () => {
    expect(EXCLUSION_LABELS.no_credential).toBe('No usable key');
    expect(describeExcludedCandidate(candidate)).toEqual({
      label: 'No usable key',
      detail: NO_CREDENTIAL_DETAIL,
    });
    expect(NO_CREDENTIAL_DETAIL).toMatch(/Keys page/);
    expect(describeExcludedCandidate({ ...candidate, message: 'provider has no enabled key' }).detail).toBe(
      'provider has no enabled key',
    );
  });

  it('keeps the reason through the client instead of dropping it as unknown', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            data: {
              routeId: 'r1',
              publicModelId: 'fast',
              displayName: 'Fast',
              strategy: 'failover',
              enabled: true,
              maxAttempts: 2,
              protocol: 'anthropic',
              selected: [],
              candidates: [{ ...candidate, message: 'x' }],
            },
          }),
          { status: 200 },
        ),
      ),
    );
    const preview = await previewModelRoute('r1', 'anthropic');
    expect(preview.candidates[0]?.reason).toBe('no_credential');
  });
});

describe('copy', () => {
  it('words the dangerous cases plainly', () => {
    expect(LAST_KEY_WARNING).toBe('This provider will stop serving requests until a key is added.');
    expect(describeBulkDelete(1)).toMatch(/^1 key will be removed/);
    expect(describeBulkDelete(5)).toMatch(/^5 keys will be removed/);
    expect(describeBulkDelete(5)).toMatch(/Request logs that already used them keep their history/);
  });

  it('estimates a one-by-one run at about twenty seconds a key (both legs)', () => {
    expect(estimateSequentialMinutes(120)).toBe(40);
    expect(estimateSequentialMinutes(1)).toBe(1);
    expect(describeSequentialWarning(240)).toContain('Testing 240 keys one by one can take up to about 80 minutes');
    expect(describeSequentialWarning(240)).toContain('test them all at once?');
  });
});
