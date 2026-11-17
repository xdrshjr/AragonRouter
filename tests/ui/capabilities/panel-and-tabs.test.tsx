/**
 * The page shell: admin-only gating (AC-16), the page title, and the static states of the
 * quotas, assets, jobs and activity tabs. Dialog bodies that live behind a portal are rendered
 * through their exported body components.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AuthSnapshot } from '@/components/auth/auth-machine';
import { AuthProvider } from '@/components/auth/AuthProvider';
import {
  AssetsTable,
  PurgeReportView,
  UsagePanel,
} from '@/components/console/capabilities/AssetsParts';
import { ActivityTab } from '@/components/console/capabilities/ActivityTab';
import { CapabilitiesPanel } from '@/components/console/capabilities/CapabilitiesPanel';
import { DailyLimitEditor } from '@/components/console/capabilities/DailyLimitEditor';
import { GrantsForm } from '@/components/console/capabilities/GrantsDialog';
import { QuotasTab } from '@/components/console/capabilities/QuotasTab';
import { ToastProvider } from '@/components/ui/Toast';
import type { UserPublic } from '@/components/console/types';
import { en, renderZh, zh } from '../support/i18n';
import { NOW, capability, provider } from './support/fixtures';

const SRC = fileURLToPath(new URL('../../../src/', import.meta.url));
const read = (relative: string): string => readFileSync(join(SRC, relative), 'utf8');

function account(overrides: Partial<UserPublic>): UserPublic {
  return {
    id: 'user-1',
    username: 'someone',
    displayName: null,
    role: 'member',
    status: 'active',
    tier: 'standard',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    lastLoginAt: null,
    ...overrides,
  };
}

function renderFor(state: Partial<AuthSnapshot>, node: ReactElement): string {
  return renderToStaticMarkup(
    <ToastProvider>
      <AuthProvider initialState={state}>{node}</AuthProvider>
    </ToastProvider>,
  );
}

describe('/console/capabilities access (AC-16)', () => {
  it('asks a guest to sign in and requests nothing', () => {
    const html = renderFor({ status: 'guest', registrationEnabled: true }, <CapabilitiesPanel />);
    expect(html).toContain(en('capability.access.guest'));
    expect(html).toContain('Sign in');
    expect(html).not.toContain('Capability matrix');
  });

  it('tells a member that an administrator is required', () => {
    const html = renderFor(
      { status: 'authenticated', user: account({ role: 'member' }) },
      <CapabilitiesPanel />,
    );
    expect(html).toContain('Administrator access required');
    expect(html).toContain('Sign in with another account');
    expect(html).not.toContain('Capability matrix');
  });

  it('shows an administrator the loading state of the matrix while the queries run', () => {
    const html = renderFor(
      { status: 'authenticated', user: account({ role: 'admin', username: 'admin' }) },
      <CapabilitiesPanel />,
    );
    expect(html).toContain('Loading capabilities');
    expect(html).not.toContain('Administrator access required');
  });

  it('says the same thing in Chinese to a guest', () => {
    const html = renderToStaticMarkup(
      <ToastProvider>
        <AuthProvider initialState={{ status: 'guest', registrationEnabled: true }}>
          <CapabilitiesPanel />
        </AuthProvider>
      </ToastProvider>,
    );
    expect(html).toContain('Sign in with an administrator account');
    expect(zh('capability.access.guest')).toContain('管理员账号');
  });

  it('is a thin page: metadata from the dictionary title, then the panel', () => {
    const page = read('app/console/capabilities/page.tsx');
    expect(page).toContain("t('capability.page.title')");
    expect(page).toContain('<CapabilitiesPanel />');
    expect(page).not.toContain('fetch(');
    expect(en('capability.page.title')).toBe('Capabilities');
    expect(zh('capability.page.title')).toBe('能力管理');
  });

  it('is reachable from the sidebar as an admin-only entry', () => {
    const nav = read('components/console/nav.ts');
    expect(nav).toMatch(/\/capabilities`[\s\S]{0,260}adminOnly: true/);
  });
});

describe('the tier dialog', () => {
  it('has a switch per tier and states the consequence of leaving one off', () => {
    const html = renderToStaticMarkup(
      <GrantsForm
        grants={{ basic: true, standard: false, premium: true }}
        disabled={false}
        onChange={() => undefined}
      />,
    );
    expect(html.match(/role="switch"/g)).toHaveLength(3);
    expect(html).toContain('Basic');
    expect(html).toContain('Standard');
    expect(html).toContain('Premium');
    expect(html).toContain('refused with 403 tier_denied');
    expect(renderZh(<GrantsForm grants={{ basic: true, standard: true, premium: true }} disabled={false} onChange={() => undefined} />))
      .toContain('未勾选的档位调用将得到 403 tier_denied');
  });
});

describe('the quotas tab', () => {
  it('lists the default limit of every capability with its unit and the reset note', () => {
    const html = renderFor(
      { status: 'authenticated', user: account({ role: 'admin' }) },
      <QuotasTab
        capabilities={[
          capability(),
          capability({ id: 'tts', label: { en: 'Speech', zh: '语音合成' }, quotaUnit: 'thousand_chars', defaultDailyLimit: 0 }),
        ]}
        onSaveDefault={async () => true}
      />,
    );
    expect(html).toContain('Default daily limits');
    expect(html).toContain('AI image generation');
    expect(html).toContain('Speech');
    expect(html).toContain('value="20"');
    expect(html).toContain('value="0"');
    expect(html).toContain('images');
    expect(html).toContain('k chars');
    expect(html).toContain('0 means unlimited; counters reset at 00:00 UTC');
    expect(html).toContain('Overrides');
    expect(html).toContain('Accounts');
    expect(html).toContain('Add override');
  });

  it('refuses a limit that is not a whole number next to the box, and explains 0', () => {
    const html = renderToStaticMarkup(
      <DailyLimitEditor value={5} unitLabel="images" label="Daily limit of Speech" onSave={async () => true} />,
    );
    expect(html).toContain('aria-label="Daily limit of Speech"');
    expect(html).toContain('0 = unlimited. Counters reset at 00:00 UTC.');
    expect(html).toContain('inputMode="numeric"');
  });
});

describe('the assets tab', () => {
  const asset = {
    id: 'asset-1',
    kind: 'image' as const,
    mime: 'image/png',
    bytes: 2_500_000,
    width: 1024,
    height: 1024,
    durationMs: null,
    url: '/api/v1/media/assets/asset-1',
    title: 'Red apple',
    origin: 'admin_test' as const,
    createdAt: NOW - 3_600_000,
    expiresAt: NOW + 20 * 3_600_000,
    attribution: null,
    userId: 'user-aaaaaaaa-1',
    ownerApiKeyId: null,
    capabilityId: 'ai_image',
    providerId: 'prov-1',
    deleted: false,
  };

  it('shows the total usage and the largest users as filter buttons', () => {
    const html = renderToStaticMarkup(
      <UsagePanel
        activeUserId="u2"
        onPickUser={() => undefined}
        usage={{
          totalBytes: 5 * 1024 * 1024 * 1024,
          topUsers: [
            { userId: 'u1', label: 'alice', bytes: 3 * 1024 * 1024 * 1024 },
            { userId: 'u2', label: 'bob', bytes: 1024 * 1024 * 1024 },
          ],
        }}
      />,
    );
    expect(html).toContain('5.0 GB');
    expect(html).toContain('Largest users (click to filter)');
    expect(html).toContain('alice');
    expect(html).toContain('3.0 GB');
    expect(html).toContain('aria-pressed="true"');
  });

  it('lists assets with a thumbnail, owner, source and expiry, and a delete per row', () => {
    const html = renderToStaticMarkup(
      <AssetsTable assets={[asset]} now={NOW} narrow={false} onDelete={() => undefined} />,
    );
    expect(html).toContain('<table');
    expect(html).toContain('src="/api/v1/media/assets/asset-1"');
    expect(html).toContain('Red apple');
    expect(html).toContain('2.4 MB');
    expect(html).toContain('user-aaa');
    expect(html).toContain('Admin test');
    expect(html).toContain('in 20 h');
    expect(html).toContain('Delete asset Red apple');
  });

  it('folds into cards below 640 px', () => {
    const html = renderToStaticMarkup(
      <AssetsTable assets={[asset]} now={NOW} narrow onDelete={() => undefined} />,
    );
    expect(html).not.toContain('<table');
    expect(html).toContain('Red apple');
  });

  it('keeps the three purge counts apart in the dry-run report', () => {
    const html = renderToStaticMarkup(
      <PurgeReportView report={{ softDeleted: 3, rowsRemoved: 12, filesRemoved: 9, bytesFreed: 4_194_304 }} />,
    );
    expect(html).toContain('Marked deleted');
    expect(html).toContain('Rows removed');
    expect(html).toContain('Files removed');
    expect(html).toContain('4.0 MB');
  });
});

describe('responsive and keyboard conventions (spec 9.1)', () => {
  const FILES = [
    'CapabilityMatrix',
    'CredentialTable',
    'JobsParts',
    'AssetsParts',
    'QuotasTab',
  ].map((name) => read(`components/console/capabilities/${name}.tsx`));

  it('every table component has a card layout for narrow screens', () => {
    for (const source of FILES) expect(source).toMatch(/narrow/);
  });

  it('folds the six tabs into one select below 640 px', () => {
    const panel = read('components/console/capabilities/CapabilitiesPanel.tsx');
    expect(panel).toContain('hidden sm:block');
    expect(panel).toContain('sm:hidden');
    expect(panel).toContain('useCardLayout()');
    expect(read('components/console/capabilities/use-card-layout.ts')).toContain('(max-width: 639px)');
  });

  it('draws every list from one card-layout query, not from a private breakpoint', () => {
    for (const name of ['CredentialPool', 'JobsTab', 'AssetsTab', 'QuotasTab', 'CapabilitiesPanel']) {
      const source = read(`components/console/capabilities/${name}.tsx`);
      expect(source, name).toContain('useCardLayout()');
      expect(source, name).not.toContain('NARROW_QUERY');
    }
  });

  it('opens the drawer and the dialogs through the shared overlay behaviour only', () => {
    const drawer = read('components/console/capabilities/ProviderDrawer.tsx');
    expect(drawer).toContain("from '@/components/ui/Drawer'");
    const overlays = read('components/console/capabilities/CapabilityOverlays.tsx');
    expect(overlays).not.toMatch(/addEventListener\('keydown'/);
  });
});

describe('the activity tab (RW-4)', () => {
  const rows = [capability({ id: 'ai_image' }), capability({ id: 'tts' })];
  const upstreams = [
    provider({ id: 'img-1', capabilityId: 'ai_image', name: 'Seedream main' }),
    provider({ id: 'tts-1', capabilityId: 'tts', name: 'Volcano voice' }),
  ];

  it('picks a capability first, then offers only that capability’s upstreams', () => {
    const html = renderToStaticMarkup(
      <ToastProvider>
        <ActivityTab capabilities={rows} providers={upstreams} />
      </ToastProvider>,
    );
    expect(html).toContain(en('capability.activity.filterCapability'));
    expect(html).toContain(en('capability.activity.allProviders'));
    expect(html).toContain(en('capability.activity.capabilityOnly'));
    expect(html).toContain('Seedream main');
    expect(html).not.toContain('Volcano voice');
  });

  it('still opens with no upstream at all, because capability-level changes need none', () => {
    const html = renderToStaticMarkup(
      <ToastProvider>
        <ActivityTab capabilities={rows} providers={[]} />
      </ToastProvider>,
    );
    expect(html).toContain(en('capability.activity.capabilityOnly'));
    expect(html).not.toContain('Add one on the Upstreams tab');
  });
});
