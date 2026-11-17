import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PoolAlertBanner } from '@/components/console/providers/PoolAlertBanner';
import { ProviderPoolCell } from '@/components/console/providers/ProviderPoolCell';
import { SelectionBar } from '@/components/console/providers/SelectionBar';
import { PoolSummaryTiles } from '@/components/console/providers/PoolSummaryTiles';
import { poolBadge, readPoolHealth } from '@/components/console/credential-view';
import { normalizeUsage } from '@/components/console/api';
import type {
  CredentialSummary,
  PoolAlert,
  PoolHealth,
  ProviderPublic,
} from '@/components/console/types';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const NOOP = (): void => {};

function read(relative: string): string {
  return readFileSync(join(SRC, relative), 'utf8');
}

const SUMMARY: CredentialSummary = {
  total: 8,
  enabled: 8,
  available: 7,
  cooling: 1,
  attention: 5,
  disabled: 0,
};

function health(overrides: Partial<PoolHealth> = {}): PoolHealth {
  return {
    total: 8,
    enabled: 8,
    usable: 4,
    cooling: 1,
    attention: 3,
    expiring: 0,
    expired: 0,
    level: 'ok',
    ...overrides,
  };
}

function provider(overrides: Partial<ProviderPublic> = {}): ProviderPublic {
  return {
    id: 'p1',
    name: 'OpenAI main',
    protocol: 'openai',
    baseUrl: 'https://api.example.com',
    enabled: true,
    maskedKey: 'sk-a…9fQz',
    createdAt: '2025-01-01T00:00:00.000Z',
    credentials: SUMMARY,
    pool: health(),
    ...overrides,
  };
}

describe('pool alert banner (AC2-6, console half)', () => {
  const alerts: PoolAlert[] = [
    { providerId: 'p1', name: 'OpenAI main', level: 'low', usable: 1, enabled: 8 },
    { providerId: 'p/2', name: 'Claude', level: 'depleted', usable: 0, enabled: 3 },
  ];

  it('is a polite status region that names each pool and links to its keys page', () => {
    const html = renderToStaticMarkup(<PoolAlertBanner alerts={alerts} />);
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('Pool low');
    expect(html).toContain('Pool depleted');
    expect(html).toContain('OpenAI main has 1 of 8 enabled keys usable.');
    expect(html).toContain('Claude has no usable key left.');
    expect(html).toContain('href="/console/providers/p1"');
    expect(html).toContain('href="/console/providers/p%2F2"');
    expect(html).toContain('aria-label="Manage keys of Claude"');
  });

  it('renders nothing when no pool needs attention - or the server sends no alerts at all', () => {
    expect(renderToStaticMarkup(<PoolAlertBanner alerts={[]} />)).toBe('');
    expect(renderToStaticMarkup(<PoolAlertBanner alerts={undefined} />)).toBe('');
  });

  it('is mounted at the top of the overview, fed by the statistics answer', () => {
    const overview = read('components/console/OverviewPanel.tsx');
    expect(overview).toContain('<PoolAlertBanner alerts={stats.data?.poolAlerts} />');
    expect(overview.indexOf('<PoolAlertBanner')).toBeLessThan(overview.indexOf('aria-label="Key metrics"'));
  });
});

describe('row badge on the providers list', () => {
  it('flags an enabled provider whose pool is low or depleted, in words', () => {
    expect(poolBadge(provider({ pool: health({ level: 'low' }) }))).toMatchObject({
      label: 'Pool low',
      tone: 'warning',
    });
    expect(poolBadge(provider({ pool: health({ level: 'depleted' }) }))).toMatchObject({
      label: 'Pool depleted',
      tone: 'danger',
    });
  });

  it('stays quiet for a healthy pool, an empty one and a provider that is switched off', () => {
    expect(poolBadge(provider({ pool: health({ level: 'ok' }) }))).toBeNull();
    expect(poolBadge(provider({ pool: health({ level: 'empty' }) }))).toBeNull();
    expect(poolBadge(provider({ enabled: false, pool: health({ level: 'depleted' }) }))).toBeNull();
  });

  it('never raises an alert on an upgrade: a server without pool health reads as healthy', () => {
    const old = provider({ pool: undefined });
    expect(poolBadge(old)).toBeNull();
    expect(readPoolHealth(old)).toMatchObject({ level: 'ok', usable: 7, enabled: 8 });
    expect(readPoolHealth(provider({ pool: undefined, credentials: undefined })).level).toBe('empty');
  });

  it('renders the badge in the pool cell only when given one', () => {
    const badge = poolBadge(provider({ pool: health({ level: 'low' }) }));
    const withBadge = renderToStaticMarkup(
      <ProviderPoolCell summary={SUMMARY} maskedKey="sk-a…9fQz" badge={badge} />,
    );
    expect(withBadge).toContain('Pool low');
    const without = renderToStaticMarkup(<ProviderPoolCell summary={SUMMARY} maskedKey="sk-a…9fQz" />);
    expect(without).not.toContain('Pool low');
    expect(read('components/console/ProvidersPanel.tsx')).toContain('badge={poolBadge(provider)}');
  });
});

describe('pool summary: Usable and Failover rate next to the legacy counters', () => {
  const usage = normalizeUsage({
    window: '24h',
    perCredential: [],
    pool: {
      requests: 200,
      failures: 6,
      failoverRate: 0.032,
      buckets: [
        { t: 0, requests: 10, failures: 0 },
        { t: 1, requests: 20, failures: 2 },
      ],
    },
  });

  it('keeps the five counters and labels the new ones so the two near-equal numbers differ', () => {
    const html = renderToStaticMarkup(
      <PoolSummaryTiles
        summary={SUMMARY}
        activeFilter="all"
        onSelectFilter={NOOP}
        pool={health({ usable: 4, expiring: 2, expired: 1 })}
        usage={usage}
      />,
    );
    expect(html).toContain('aria-label="Pool summary"');
    expect(html).toContain('aria-label="Pool health"');
    expect(html).toContain('Available');
    expect(html).toContain('Enabled and not cooling down');
    expect(html).toContain('Usable now');
    expect(html).toContain('Enabled, not cooling, not invalid, not expired');
    expect(html).toContain('Failover rate · 24 h');
    expect(html).toContain('3.2%');
    expect(html).toContain('200 requests');
    expect(html).toContain('1 already expired');
    // The sparkline is decoration only.
    expect(html).toContain('aria-hidden="true"');
  });

  it('adds nothing without pool health, and shows a dash while usage is unknown', () => {
    const legacy = renderToStaticMarkup(
      <PoolSummaryTiles summary={SUMMARY} activeFilter="all" onSelectFilter={NOOP} />,
    );
    expect(legacy).not.toContain('Usable now');
    const waiting = renderToStaticMarkup(
      <PoolSummaryTiles summary={SUMMARY} activeFilter="all" onSelectFilter={NOOP} pool={health()} />,
    );
    expect(waiting).toContain('Failover rate · 24 h');
    expect(waiting).toContain('—');
  });

  it('makes the expiring tile a filter button', () => {
    const html = renderToStaticMarkup(
      <PoolSummaryTiles
        summary={SUMMARY}
        activeFilter="expiring"
        onSelectFilter={NOOP}
        pool={health({ expiring: 2 })}
      />,
    );
    expect(html).toMatch(/aria-pressed="true"[^>]*>\s*<span class="label-caps">Expiring soon/);
  });
});

describe('selection bar once the whole filter is selected', () => {
  const props = {
    count: 37,
    loadedCount: 37,
    offerSelectAllMatching: true,
    matchingTotal: 37,
    collecting: null,
    busy: false,
    testBusy: false,
    concurrency: 5,
    onConcurrencyChange: NOOP,
    onSelectAllMatching: NOOP,
    onEnable: NOOP,
    onDisable: NOOP,
    onTest: NOOP,
    onResetHealth: NOOP,
    onDelete: NOOP,
    onClear: NOOP,
  };

  it('says the selection includes keys that are not on screen, instead of offering it again', () => {
    const html = renderToStaticMarkup(<SelectionBar {...props} scopeActive onSetExpiry={NOOP} />);
    expect(html).toContain('matching keys are');
    expect(html).toContain('including those not on screen');
    expect(html).not.toContain('Select all 37 matching keys');
    expect(html).toContain('Set expiry');
  });

  it('docks to the bottom on a phone and sticks to the top from `sm`', () => {
    const html = renderToStaticMarkup(<SelectionBar {...props} />);
    expect(html).toContain('fixed inset-x-3 bottom-3');
    expect(html).toContain('sm:sticky');
    expect(html).not.toContain('Set expiry');
  });
});

describe('toast action and typed confirmation wiring', () => {
  it('gives an action button that keeps focus where it was and closes only its own toast', () => {
    const toast = read('components/ui/Toast.tsx');
    expect(toast).toContain('action?: ToastAction');
    expect(toast).toContain('action.onAction();');
    expect(toast).toContain('onDismiss(toast.id);');
    // Never calls .focus(): a toast must not steal focus.
    expect(toast).not.toContain('.focus(');
    // The countdown holds still while the pointer or focus is on the toast.
    expect(toast).toContain('onMouseEnter');
    expect(toast).toContain('onFocus');
  });

  it('disables the confirm button until the phrase is typed', () => {
    const modal = read('components/ui/Modal.tsx');
    expect(modal).toContain('requireText?: string');
    // W3-6 e: a caller may also hold the button off (the purge preview is still loading).
    expect(modal).toContain('disabled={!matches || isConfirmDisabled}');
    expect(modal).toContain('aria-describedby={hintId}');
  });
});
