import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CredentialTable } from '@/components/console/providers/CredentialTable';
import { CredentialTimeline } from '@/components/console/providers/CredentialTimeline';
import { CredentialUsagePanel } from '@/components/console/providers/CredentialUsagePanel';
import { Sparkline, sparklinePoints } from '@/components/console/providers/Sparkline';
import {
  ANNOUNCE_STEP_PERCENT,
  queuePercent,
  shouldAnnounceProgress,
} from '@/components/console/providers/TestQueueBanner';
import {
  isShortcutBlocked,
  readShortcutsEnabled,
  shortcutFor,
} from '@/components/console/providers/use-pool-shortcuts';
import {
  describeActor,
  describeEvent,
  describePoolAlert,
} from '@/components/console/credential-copy';
import {
  buildMetaPatch,
  metaValuesOf,
  validateCredentialMeta,
  validatePatrolForm,
} from '@/components/console/credential-meta';
import {
  describeCredentialStatus,
  describeExpiry,
  expiryInputValue,
  formatFailoverRate,
  withEnabled,
} from '@/components/console/credential-view';
import type { CredentialEvent, CredentialPublic } from '@/components/console/types';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const NOW = Date.parse('2025-06-01T12:00:00.000Z');
const NOOP = (): void => {};

function read(relative: string): string {
  return readFileSync(join(SRC, relative), 'utf8');
}

function cred(overrides: Partial<CredentialPublic> = {}): CredentialPublic {
  return {
    id: 'c1',
    providerId: 'p1',
    label: 'Team A',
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

function table(overrides: Partial<Parameters<typeof CredentialTable>[0]> = {}): string {
  return renderToStaticMarkup(
    <CredentialTable
      items={[cred(), cred({ id: 'c2', label: 'Team B' })]}
      selected={new Set()}
      activeStates={new Map()}
      latestResults={new Map()}
      pendingIds={new Set()}
      writeErrors={new Map()}
      now={NOW}
      showMakePrimary={false}
      refreshing={false}
      header={{ checked: false, indeterminate: false }}
      onToggleAll={NOOP}
      onToggleSelected={NOOP}
      onToggleEnabled={NOOP}
      onTest={NOOP}
      onEdit={NOOP}
      onMakePrimary={NOOP}
      onDelete={NOOP}
      {...overrides}
    />,
  );
}

describe('details drawer: the contract it shares with the modal (AC2-16)', () => {
  it('is a modal dialog with a title, a labelled close button and reduced-motion-safe sliding', () => {
    const drawer = read('components/ui/Drawer.tsx');
    expect(drawer).toContain('role="dialog"');
    expect(drawer).toContain('aria-modal="true"');
    expect(drawer).toContain('aria-labelledby={titleId}');
    expect(drawer).toContain("t('common.a11y.closePanel')");
    expect(drawer).toContain('onClick={requestClose}');
    expect(drawer).toContain('motion-safe:animate-slide-in-right');
    // Full screen on a phone, a side panel from `sm`.
    expect(drawer).toContain('w-full max-w-full');
    expect(drawer).toContain('sm:w-[28rem]');
  });

  it('gets its focus trap, Escape and focus return from the one hook Modal also uses', () => {
    const behaviour = read('components/ui/use-dialog-behavior.ts');
    for (const needle of [
      "event.key === 'Escape'",
      "event.key !== 'Tab'",
      'previouslyFocused.current?.focus?.()',
      'lockPageScroll(document.body)',
      "target.style.overflow = 'hidden'",
    ]) {
      expect(behaviour).toContain(needle);
    }
    expect(read('components/ui/Drawer.tsx')).toContain('useDialogBehavior(open, panelRef');
    expect(read('components/ui/Modal.tsx')).toContain('useDialogBehavior(open, panelRef');
  });

  it('stays closed (renders nothing) on the server and without a key', () => {
    expect(table()).not.toContain('role="dialog"');
  });

  it('has three tabs, Overview first, and Activity / Usage load on demand', () => {
    const drawer = read('components/console/providers/CredentialDrawer.tsx');
    expect(drawer).toContain("label: 'Overview'");
    expect(drawer).toContain("label: 'Activity'");
    expect(drawer).toContain("label: 'Usage'");
    expect(drawer).toMatch(/tab === 'activity' \? \(\s*<CredentialTimeline/);
    expect(drawer).toMatch(/tab === 'usage' \? \(\s*<CredentialUsagePanel/);
  });

  it('its tabs render a status while their data is on the way', () => {
    const timeline = renderToStaticMarkup(
      <CredentialTimeline providerId="p1" credentialId="c1" now={NOW} />,
    );
    expect(timeline).toContain('role="status"');
    expect(timeline).toContain('Loading activity');
    const usage = renderToStaticMarkup(<CredentialUsagePanel providerId="p1" credentialId="c1" />);
    expect(usage).toContain('Loading usage');
    expect(usage).toContain('aria-label="Usage window"');
  });
});

describe('opening the drawer from a row', () => {
  it('gives every label a real button with aria-haspopup, and makes the row clickable', () => {
    const html = table({ onOpen: NOOP });
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-label="Open details of Team A"');
    expect(html).toMatch(/<tr class="[^"]*cursor-pointer/);
  });

  it('keeps rows plain when nothing can open', () => {
    const html = table();
    expect(html).not.toContain('aria-haspopup');
    expect(html).not.toMatch(/<tr class="[^"]*cursor-pointer/);
  });

  it('stops clicks of the box, the switch and the actions from reaching the row', () => {
    const source = read('components/console/providers/CredentialTable.tsx');
    expect(source).toContain('event.stopPropagation()');
    expect(source.match(/onClick=\{stop\}/g)?.length).toBe(3);
  });
});

describe('sortable headers and the narrow layout', () => {
  it('puts aria-sort on every sortable column and a button inside it', () => {
    const html = table({ sort: { sort: 'health', order: 'desc' }, onSort: NOOP });
    expect(html).toContain('aria-sort="descending"');
    expect(html.match(/aria-sort="none"/g)?.length).toBe(4);
    expect(html).toContain('title="Sort by status"');
  });

  it('leaves the header plain without a sort handler', () => {
    expect(table()).not.toContain('aria-sort');
  });

  it('shows cards instead of a table on a narrow screen, keeping box, status and actions', () => {
    const html = table({ narrow: true });
    expect(html).not.toContain('<table');
    expect(html).toContain('<ul');
    expect(html).toContain('aria-label="Select Team A"');
    expect(html).toContain('Healthy');
    expect(html).toContain('aria-label="Delete Team A"');
    expect(html).toContain('role="switch"');
  });
});

describe('state is never colour alone', () => {
  it('words an expired key as Expired, whatever its last health was', () => {
    const expired = cred({ availability: 'expired', expiry: 'expired', health: 'ok' });
    expect(describeCredentialStatus(expired, NOW)).toMatchObject({ label: 'Expired', tone: 'danger' });
    // Switched off still wins over expired.
    const off = cred({ enabled: false, availability: 'disabled', expiry: 'expired' });
    expect(describeCredentialStatus(off, NOW).label).toBe('Disabled');
  });

  it('turns an optimistic enable of an expired key into "expired", not "available"', () => {
    const expired = cred({ enabled: false, availability: 'disabled', expiry: 'expired' });
    expect(withEnabled(expired, true, NOW).availability).toBe('expired');
    expect(withEnabled(cred(), false, NOW).availability).toBe('disabled');
  });

  it('describes expiry in words with the UTC moment in the tooltip', () => {
    const soon = describeExpiry(
      { expiresAt: '2025-06-04T23:59:59.999Z', expiry: 'soon' },
      NOW,
    );
    expect(soon).toMatchObject({ label: 'Expires in 3 days', tone: 'warning' });
    expect(soon.title).toBe('2025-06-04T23:59:59.999Z (UTC)');
    expect(describeExpiry({ expiresAt: '2025-06-01T20:00:00.000Z', expiry: 'soon' }, NOW).label).toBe(
      'Expires today',
    );
    expect(describeExpiry({ expiresAt: '2025-05-30T00:00:00.000Z', expiry: 'expired' }, NOW)).toMatchObject({
      label: 'Expired 2 d ago',
      tone: 'danger',
    });
    expect(describeExpiry({ expiresAt: null, expiry: 'none' }, NOW)).toMatchObject({
      label: 'No expiry',
      title: null,
    });
    expect(expiryInputValue('2025-06-04T23:59:59.999Z')).toBe('2025-06-04');
    expect(expiryInputValue(null)).toBe('');
  });

  it('rounds the failover rate for display', () => {
    expect(formatFailoverRate(0)).toBe('0%');
    expect(formatFailoverRate(0.032)).toBe('3.2%');
    expect(formatFailoverRate(0.5)).toBe('50%');
    expect(formatFailoverRate(Number.NaN)).toBe('0%');
  });
});

describe('timeline wording', () => {
  const event = (overrides: Partial<CredentialEvent>): CredentialEvent => ({
    id: 'e1',
    credentialId: 'c1',
    label: 'Key 001',
    kind: 'health_changed',
    fromHealth: 'ok',
    toHealth: 'invalid',
    status: 401,
    detail: null,
    actor: 'system:patrol',
    createdAt: '2025-06-01T11:00:00.000Z',
    ...overrides,
  });

  it('says what changed and from what, with the HTTP status', () => {
    expect(describeEvent(event({}))).toBe('Status changed: Healthy → Invalid (401)');
    expect(describeEvent(event({ fromHealth: null, toHealth: 'ok', status: 200 }))).toBe(
      'Status changed: Untested → Healthy (200)',
    );
    expect(describeEvent(event({ kind: 'auto_disabled' }))).toBe('Disabled automatically');
  });

  it('names who did it without exposing an account id', () => {
    expect(describeActor('admin:3f2a-9c')).toBe('an administrator');
    expect(describeActor('system:patrol')).toBe('the patrol');
    expect(describeActor('system:traffic')).toBe('live traffic');
    expect(describeActor('whatever')).toBe('the gateway');
  });
});

describe('editing a key’s details', () => {
  it('sends only what changed, and never a date the operator did not touch', () => {
    const expired = cred({ note: 'old', expiresAt: '2025-05-01T23:59:59.999Z', expiry: 'expired' });
    const saved = metaValuesOf(expired);
    expect(buildMetaPatch(saved, { ...saved })).toBeNull();
    expect(buildMetaPatch(saved, { ...saved, note: 'renewed next week' })).toEqual({
      note: 'renewed next week',
    });
    expect(buildMetaPatch(saved, { ...saved, note: '  ', expiresOn: '', rpmLimit: '60' })).toEqual({
      note: null,
      expiresAt: null,
      rpmLimit: 60,
    });
  });

  it('mirrors the gateway’s limits', () => {
    const ok = { note: '', expiresOn: '', rpmLimit: '' };
    expect(validateCredentialMeta(ok, NOW)).toEqual({});
    expect(validateCredentialMeta({ ...ok, note: 'x'.repeat(201) }, NOW).note).toContain('200');
    expect(validateCredentialMeta({ ...ok, rpmLimit: '0' }, NOW).rpmLimit).toContain('100000');
    expect(validateCredentialMeta({ ...ok, rpmLimit: '1.5' }, NOW).rpmLimit).toBeDefined();
    expect(validateCredentialMeta({ ...ok, expiresOn: '2025-05-31' }, NOW).expiresOn).toContain(
      'today or a later day',
    );
    // Today is still valid: the gateway ends the day at 23:59:59.999 UTC.
    expect(validateCredentialMeta({ ...ok, expiresOn: '2025-06-01' }, NOW)).toEqual({});
  });

  it('checks the patrol form', () => {
    expect(validatePatrolForm({ enabled: true, intervalMin: '30', autoDisableAfter: '0' })).toEqual({});
    expect(validatePatrolForm({ enabled: true, intervalMin: '4', autoDisableAfter: '21' })).toEqual({
      intervalMin: expect.stringContaining('5 and 1440'),
      autoDisableAfter: expect.stringContaining('0 and 20'),
    });
  });
});

describe('sparkline', () => {
  it('scales a series into the box and survives an empty or flat one', () => {
    expect(sparklinePoints([], 100, 20)).toEqual([]);
    const flat = sparklinePoints([0, 0, 0], 100, 20);
    expect(flat.every((point) => point.y === 19)).toBe(true);
    const rising = sparklinePoints([0, 5, 10], 101, 21);
    expect(rising[0]).toEqual({ x: 1, y: 20 });
    expect(rising[2]).toEqual({ x: 100, y: 1 });
  });

  it('is decorative: hidden from assistive technology, with a dashed failure line', () => {
    const html = renderToStaticMarkup(
      <Sparkline
        buckets={[
          { t: 0, requests: 4, failures: 1 },
          { t: 1, requests: 8, failures: 0 },
        ]}
      />,
    );
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('stroke-dasharray');
  });
});

describe('progress announcements', () => {
  it('speak first, then every 5 points, and always at the end', () => {
    expect(ANNOUNCE_STEP_PERCENT).toBe(5);
    expect(shouldAnnounceProgress(null, 0, false)).toBe(true);
    expect(shouldAnnounceProgress(10, 12, false)).toBe(false);
    expect(shouldAnnounceProgress(10, 15, false)).toBe(true);
    expect(shouldAnnounceProgress(95, 98, false)).toBe(false);
    expect(shouldAnnounceProgress(95, 100, true)).toBe(true);
    expect(shouldAnnounceProgress(50, 51, true)).toBe(true);
  });

  it('derives the percentage from the run, safely for an empty one', () => {
    const view = (done: number, total: number) =>
      ({ progress: { done, total } }) as Parameters<typeof queuePercent>[0];
    expect(queuePercent(view(12, 40))).toBe(30);
    expect(queuePercent(view(0, 0))).toBe(0);
    expect(queuePercent(view(50, 40))).toBe(100);
  });
});

describe('keyboard shortcuts (WCAG 2.1.4)', () => {
  const key = (value: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean }> = {}) => ({
    key: value,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    ...mods,
  });

  it('maps / Escape ? on the page itself', () => {
    expect(shortcutFor(key('/'), { tagName: 'BODY' })).toBe('focus-search');
    expect(shortcutFor(key('Escape'), { tagName: 'DIV' })).toBe('clear-selection');
    expect(shortcutFor(key('?'), null)).toBe('show-help');
    expect(shortcutFor(key('x'), null)).toBeNull();
  });

  it('never fires while typing, in an editable region, or inside a dialog or drawer', () => {
    for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) {
      expect(shortcutFor(key('/'), { tagName })).toBeNull();
    }
    expect(shortcutFor(key('/'), { tagName: 'DIV', isContentEditable: true })).toBeNull();
    expect(shortcutFor(key('Escape'), { tagName: 'BUTTON', insideDialog: true })).toBeNull();
    expect(isShortcutBlocked({ tagName: 'input' })).toBe(true);
  });

  it('leaves browser and OS combinations alone', () => {
    expect(shortcutFor(key('/', { ctrlKey: true }), null)).toBeNull();
    expect(shortcutFor(key('?', { metaKey: true }), null)).toBeNull();
    expect(shortcutFor(key('/', { altKey: true }), null)).toBeNull();
  });

  it('reads the on/off choice safely: on by default, and storage that throws is survivable', () => {
    expect(readShortcutsEnabled(null)).toBe(true);
    expect(readShortcutsEnabled({ getItem: () => null })).toBe(true);
    expect(readShortcutsEnabled({ getItem: () => 'off' })).toBe(false);
    expect(
      readShortcutsEnabled({
        getItem: () => {
          throw new Error('blocked');
        },
      }),
    ).toBe(true);
  });
});

describe('alert wording', () => {
  it('says how many keys are left', () => {
    expect(describePoolAlert({ name: 'OpenAI', level: 'low', usable: 1, enabled: 8 })).toBe(
      'OpenAI has 1 of 8 enabled keys usable.',
    );
    expect(describePoolAlert({ name: 'OpenAI', level: 'depleted', usable: 0, enabled: 3 })).toBe(
      'OpenAI has no usable key left.',
    );
  });
});
