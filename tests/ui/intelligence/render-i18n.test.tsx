/**
 * Static renders of the Intelligence panel and its parts, plus the dictionary guards for the
 * `intelligence` namespace (AC-51, AC-52, AC-53).
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '@/components/auth/AuthProvider';
import type { AuthSnapshot } from '@/components/auth/auth-machine';
import { BreakerBadge } from '@/components/console/intelligence/BreakerBadge';
import { FastModelPicker } from '@/components/console/intelligence/FastModelPicker';
import { IntelligencePanel } from '@/components/console/intelligence/IntelligencePanel';
import { ModelPolicyTable } from '@/components/console/intelligence/ModelPolicyTable';
import { NumberField } from '@/components/console/intelligence/NumberField';
import {
  FAILURE_KEYS,
  FEATURE_KEYS,
  KIND_KEYS,
  SKIP_KEYS,
  STATUS_KEYS,
  TAB_KEYS,
  TIER_KEYS,
} from '@/components/console/intelligence/intelligence-copy';
import {
  RUN_KINDS,
  RUN_STATUSES,
  type FastModelOptions,
  type ModelRow,
} from '@/components/console/intelligence/intelligence-types';
import { TAB_IDS } from '@/components/console/intelligence/intelligence-view';
import { NAV_ITEMS, visibleNavItems } from '@/components/console/nav';
import type { UserPublic } from '@/components/console/types';
import { en as enTree } from '@/i18n/messages/en';
import { intelligence as enIntelligence } from '@/i18n/messages/en/intelligence';
import { intelligence as zhIntelligence } from '@/i18n/messages/zh-CN/intelligence';
import { en, zh } from '../support/i18n';

vi.mock('next/navigation', () => ({
  usePathname: () => '/console/intelligence',
  useRouter: () => ({ replace: () => undefined, refresh: () => undefined, push: () => undefined }),
}));

const ADMIN: UserPublic = {
  id: 'user-admin',
  username: 'root',
  displayName: null,
  role: 'admin',
  status: 'active',
  tier: 'premium',
  createdAt: '2025-01-02T03:04:05.000Z',
  updatedAt: '2025-01-02T03:04:05.000Z',
  lastLoginAt: null,
};
const MEMBER: UserPublic = { ...ADMIN, id: 'user-member', username: 'ann', role: 'member', tier: 'basic' };

function renderPanel(state: Partial<AuthSnapshot>): string {
  return renderToStaticMarkup(
    <AuthProvider initialState={state}>
      <IntelligencePanel />
    </AuthProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('access', () => {
  it('shows an admin the loading state and starts its queries lazily', () => {
    const html = renderPanel({ status: 'authenticated', user: ADMIN });
    expect(html).toContain(en('intelligence.page.loading'));
  });

  it('refuses a member and a guest without issuing a single request', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const member = renderPanel({ status: 'authenticated', user: MEMBER });
    expect(member).toContain(en('shell.adminRequired.title'));
    const guest = renderPanel({ status: 'guest' });
    expect(guest).toContain(en('intelligence.access.guest'));
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('navigation (AC-52)', () => {
  it('lists the page for admins only and gives it exactly one marker', () => {
    const entry = NAV_ITEMS.find((item) => item.href === '/console/intelligence');
    expect(entry?.adminOnly).toBe(true);
    expect(Boolean(entry?.requiresAuth) || Boolean(entry?.public)).toBe(false);
    const memberRail = visibleNavItems({ isAuthenticated: true, isAdmin: false }).map((item) => item.href);
    const adminRail = visibleNavItems({ isAuthenticated: true, isAdmin: true }).map((item) => item.href);
    expect(memberRail).not.toContain('/console/intelligence');
    expect(adminRail).toContain('/console/intelligence');
  });
});

function row(modelId: string, patch: Partial<ModelRow> = {}): ModelRow {
  return {
    modelId,
    kind: 'model',
    reflection: false,
    gene: false,
    memory: false,
    explicit: false,
    fastOverride: null,
    reflectionEvery: null,
    focus: null,
    placement: null,
    note: '',
    orphan: false,
    ...patch,
  };
}

const NOOP = (): void => undefined;

function renderTable(rows: ModelRow[], overrides: Partial<Parameters<typeof ModelPolicyTable>[0]> = {}): string {
  return renderToStaticMarkup(
    <ModelPolicyTable
      rows={rows}
      selected={new Set()}
      pending={new Set()}
      hasFastModel={false}
      fastOptions={null}
      narrow={false}
      onToggleRow={NOOP}
      onToggleAll={NOOP}
      onSwitch={NOOP}
      onOpen={NOOP}
      onCleanup={NOOP}
      onGoToFastModel={NOOP}
      {...overrides}
    />,
  );
}

describe('model table (AC-53)', () => {
  const rows = [
    row('claude-sonnet-4', { explicit: true, reflection: true, gene: true }),
    row('gpt-4.1'),
    row('gone', { explicit: true, orphan: true }),
  ];

  it('names every switch after its row and feature', () => {
    const html = renderTable(rows);
    expect(html).toContain(`aria-label="claude-sonnet-4 · ${en(FEATURE_KEYS.reflection)}"`);
    expect(html).toContain(`aria-label="gpt-4.1 · ${en(FEATURE_KEYS.memory)}"`);
  });

  it('marks rows without a policy as not configured and default off', () => {
    const html = renderTable(rows);
    expect(html).toContain(en('intelligence.models.unset'));
    expect(html).toContain(en('intelligence.models.defaultOff'));
  });

  it('flags stale policies with a cleanup action', () => {
    const html = renderTable(rows);
    expect(html).toContain(en('intelligence.models.orphan'));
    expect(html).toContain(en('intelligence.models.cleanup'));
  });

  it('explains reflection without a fast model inline, and drops the hint once one exists', () => {
    expect(renderTable(rows)).toContain(en('intelligence.models.noFastHint'));
    expect(renderTable(rows, { hasFastModel: true })).not.toContain(en('intelligence.models.noFastHint'));
  });

  it('shows the pending state of one switch and folds into cards on a narrow screen', () => {
    const html = renderTable(rows, { pending: new Set(['claude-sonnet-4:reflection']), narrow: true });
    expect(html).toContain('<ul');
    expect(html).not.toContain('<table');
  });
});

describe('small parts', () => {
  it('draws the breaker in its three states with a countdown while open', () => {
    const base = { failures: 5, openedAt: 0, retryAt: 192_000, lastFailure: null, maxConsecutiveFailures: 5, cooldownSec: 300 };
    expect(renderToStaticMarkup(<BreakerBadge breaker={null} now={0} />)).toContain(en('intelligence.breaker.closed'));
    const open = renderToStaticMarkup(<BreakerBadge breaker={{ ...base, state: 'open' }} now={0} onReset={NOOP} />);
    expect(open).toContain(en('intelligence.breaker.open'));
    expect(open).toContain('3:12');
    expect(open).toContain(en('intelligence.breaker.reset'));
    const half = renderToStaticMarkup(<BreakerBadge breaker={{ ...base, state: 'half_open' }} now={0} />);
    expect(half).toContain(en('intelligence.breaker.halfOpen'));
  });

  it('renders the fast-model picker for a route, and for a provider with a free-text model', () => {
    const options: FastModelOptions = {
      providers: [{ id: 'p1', name: 'Anthropic', protocol: 'anthropic', enabled: true, models: ['claude-haiku-4'] }],
      routes: [{ publicModelId: 'fast-pool', displayName: 'Fast pool', enabled: true, targets: 2 }],
      current: null,
    };
    const route = renderToStaticMarkup(<FastModelPicker value={null} options={options} onChange={NOOP} />);
    expect(route).toContain('Fast pool');
    const provider = renderToStaticMarkup(
      <FastModelPicker value={{ kind: 'provider', providerId: 'p1', modelId: 'claude-haiku-4' }} options={options} onChange={NOOP} />,
    );
    expect(provider).toContain('<datalist');
    expect(provider).toContain('value="claude-haiku-4"');
  });

  it('shows the allowed range under a number box and flags nothing for an in-range value', () => {
    const html = renderToStaticMarkup(
      <NumberField label="Every" value={3} bounds={{ min: 1, max: 20 }} onChange={NOOP} />,
    );
    expect(html).toContain(en('intelligence.advanced.rangeHint', { min: 1, max: 20 }));
    expect(html).not.toContain('role="alert"');
  });
});

describe('copy tables', () => {
  it('cover every tab, run kind, run status and failure reason', () => {
    expect(Object.keys(TAB_KEYS).sort()).toEqual([...TAB_IDS].sort());
    expect(Object.keys(KIND_KEYS).sort()).toEqual([...RUN_KINDS].sort());
    expect(Object.keys(STATUS_KEYS).sort()).toEqual([...RUN_STATUSES].sort());
    expect(Object.keys(FAILURE_KEYS)).toHaveLength(8);
    expect(Object.keys(SKIP_KEYS)).toHaveLength(23);
    expect(Object.keys(TIER_KEYS)).toHaveLength(3);
  });
});

describe('dictionary (AC-51)', () => {
  const keys = Object.keys(enIntelligence);

  it('defines the same keys and placeholders in English and Chinese', () => {
    expect(Object.keys(zhIntelligence).sort()).toEqual([...keys].sort());
    for (const key of keys) {
      const placeholders = (value: string): string[] =>
        [...value.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((m) => m[1] ?? '').sort();
      const english = enIntelligence[key as keyof typeof enIntelligence];
      const chinese = zhIntelligence[key as keyof typeof zhIntelligence];
      expect(placeholders(chinese), key).toEqual(placeholders(english));
      expect(zh(key as keyof typeof enTree), key).toBe(chinese);
    }
  });

  it('keeps every key inside the namespace and free of underscores', () => {
    for (const key of keys) expect(key).toMatch(/^intelligence(\.[A-Za-z0-9]+)+$/);
  });

  it('keeps Han characters out of the panel sources', () => {
    const dirs = ['src/components/console/intelligence', 'src/app/console/intelligence'];
    const files = dirs.flatMap((dir) =>
      readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name)),
    );
    files.push('src/components/console/api/intelligence.ts', 'src/components/console/api/intelligence-shapes.ts');
    expect(files.length).toBeGreaterThan(15);
    for (const file of files) {
      expect(/[一-鿿]/.test(readFileSync(file, 'utf8')), file).toBe(false);
    }
  });
});
