/**
 * `/console/providers` once providers own a key pool: the "Key pool" column, the Keys link,
 * a create form that needs no key, and an edit form that stops offering a key field the
 * moment the pool holds one (the gateway refuses to "replace" one of several keys).
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/console/providers',
}));

import { AuthProvider } from '@/components/auth/AuthProvider';
import { ToastProvider } from '@/components/ui/Toast';
import { Table, TableBody } from '@/components/ui/Table';
import { ProviderRow, ProvidersPanel } from '@/components/console/ProvidersPanel';
import { ProviderFormFields } from '@/components/console/providers/ProviderFormDialog';
import { KeysLink, ProviderPoolCell } from '@/components/console/providers/ProviderPoolCell';
import {
  EMPTY_PROVIDER_FORM,
  buildCreateProviderPayload,
  buildUpdateProviderPayload,
  hasErrors,
  validateProviderForm,
  type ProviderFormValues,
} from '@/components/console/validation';
import { ADD_PROVIDER_KEY_HINT } from '@/components/console/credential-copy';
import type { CredentialSummary, ProviderPublic } from '@/components/console/types';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));

const POOL: CredentialSummary = { total: 12, enabled: 10, available: 9, cooling: 2, attention: 1, disabled: 2 };
const NO_KEYS: CredentialSummary = { total: 0, enabled: 0, available: 0, cooling: 0, attention: 0, disabled: 0 };

function provider(overrides: Partial<ProviderPublic> = {}): ProviderPublic {
  return {
    id: 'prov-1',
    name: 'Anthropic',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    enabled: true,
    maskedKey: 'sk-a…9fQz',
    createdAt: '2025-01-01T00:00:00.000Z',
    keyStrategy: 'round-robin',
    keyMaxAttempts: 3,
    credentials: POOL,
    ...overrides,
  };
}

const NOOP = (): void => {};

function renderRow(row: ProviderPublic): string {
  return renderToStaticMarkup(
    <Table>
      <TableBody>
        <ProviderRow
          provider={row}
          result={undefined}
          toggling={false}
          testing={false}
          busy={false}
          onToggle={NOOP}
          onTest={NOOP}
          onEdit={NOOP}
          onDelete={NOOP}
        />
      </TableBody>
    </Table>,
  );
}

describe('Key pool column', () => {
  it('summarises the pool as text and a bar that does not rely on colour', () => {
    const html = renderToStaticMarkup(<ProviderPoolCell summary={POOL} maskedKey="sk-a…9fQz" />);
    expect(html).toContain('9 / 12 available');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('class="sr-only">9 available, 2 cooling down, 1 need attention, 2 disabled<');
    expect(html).toContain('First key sk-a…9fQz');
  });

  it('flags a provider without keys with a warning badge instead of a bar', () => {
    const html = renderToStaticMarkup(<ProviderPoolCell summary={NO_KEYS} maskedKey="" />);
    expect(html).toContain('No keys');
    expect(html).not.toContain('available');
  });

  it('puts the pool column and a Keys link in every provider row', () => {
    const html = renderRow(provider());
    expect(html).toContain('9 / 12 available');
    expect(html).toContain('href="/console/providers/prov-1"');
    expect(html).toContain('aria-label="Manage keys of Anthropic"');
    expect(html).toContain('>Keys<');
  });

  it('reads a provider from a server without the pool as having no keys', () => {
    const html = renderRow(provider({ credentials: undefined }));
    expect(html).toContain('No keys');
  });

  it('encodes the provider id in the link', () => {
    const html = renderToStaticMarkup(<KeysLink providerId="a/b c" providerName="X" />);
    expect(html).toContain('href="/console/providers/a%2Fb%20c"');
  });
});

function renderForm(editing: ProviderPublic | null, form: ProviderFormValues = EMPTY_PROVIDER_FORM): string {
  return renderToStaticMarkup(
    <ProviderFormFields
      editing={editing}
      form={form}
      errors={{}}
      pending={false}
      onChange={NOOP}
      onSubmit={NOOP}
    />,
  );
}

describe('provider form', () => {
  it('create: the key field is optional and says where more keys come from', () => {
    const html = renderForm(null);
    expect(html).toContain('type="password"');
    expect(html).toContain(ADD_PROVIDER_KEY_HINT);
    expect(html).toContain('Optional. Add more keys or import a .txt on the provider’s Keys page.');
    expect(html).not.toMatch(/Upstream API key<span[^>]*>\*/);
  });

  it('edit with keys in the pool: no key input, a read-only line that links to the Keys page', () => {
    const html = renderForm(provider());
    expect(html).not.toContain('type="password"');
    expect(html).toContain('Keys: <span class="tabular text-text">12 in pool</span>');
    expect(html).toContain('Manage keys →');
    expect(html).toContain('href="/console/providers/prov-1"');
  });

  it('edit with exactly one key is still a pool, not a field', () => {
    const html = renderForm(provider({ credentials: { ...POOL, total: 1, enabled: 1, available: 1, cooling: 0, attention: 0, disabled: 0 } }));
    expect(html).not.toContain('type="password"');
    expect(html).toContain('1 in pool');
  });

  it('edit with an empty pool keeps the key input: it adds the first key', () => {
    const html = renderForm(provider({ credentials: NO_KEYS }));
    expect(html).toContain('type="password"');
    expect(html).toContain('adds it as the first key');
    expect(html).not.toContain('in pool');
  });

  it('edit against a server that predates the pool still offers the key input', () => {
    expect(renderForm(provider({ credentials: undefined }))).toContain('type="password"');
  });
});

describe('provider form rules', () => {
  const valid: ProviderFormValues = {
    name: 'Anthropic',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/',
    apiKey: '',
    enabled: true,
  };

  it('accepts a create form without a key and leaves the key out of the request', () => {
    expect(hasErrors(validateProviderForm(valid, { mode: 'create' }))).toBe(false);
    const payload = buildCreateProviderPayload(valid);
    expect('apiKey' in payload).toBe(false);
    expect(payload.baseUrl).toBe('https://api.anthropic.com');
  });

  it('still validates a key that was typed', () => {
    const errors = validateProviderForm({ ...valid, apiKey: 'sk-\u0007bad' }, { mode: 'create' });
    expect(errors.apiKey).toBeTruthy();
    const withKey = buildCreateProviderPayload({ ...valid, apiKey: '  sk-live-123  ' });
    expect(withKey.apiKey).toBe('sk-live-123');
  });

  it('an edit never sends a blank key, so it cannot reach the gateway’s 400', () => {
    expect('apiKey' in buildUpdateProviderPayload({ ...valid, apiKey: '   ' })).toBe(false);
  });
});

describe('panel wiring', () => {
  it('renders its header, the add button and a loading state before the list arrives', () => {
    const html = renderToStaticMarkup(
      <ToastProvider>
        <AuthProvider initialState={{ status: 'loading', user: null, registrationEnabled: false }}>
          <ProvidersPanel />
        </AuthProvider>
      </ToastProvider>,
    );
    expect(html).toContain('Upstreams');
    expect(html).toContain('Add provider');
    expect(html).toContain('Loading providers');
  });

  it('sends a provider created without a key to its Keys page', () => {
    const source = readFileSync(join(SRC, 'components/console/ProvidersPanel.tsx'), 'utf8');
    expect(source).toContain('needsFirstKey(payload)');
    expect(source).toContain('router.push(keysPageHref(result.id))');
  });

  it('keeps the table to the documented columns', () => {
    const source = readFileSync(join(SRC, 'components/console/ProvidersPanel.tsx'), 'utf8');
    expect(source).toContain('<TableHead>Key pool</TableHead>');
    expect(source).not.toContain('<TableHead>Key</TableHead>');
  });
});
