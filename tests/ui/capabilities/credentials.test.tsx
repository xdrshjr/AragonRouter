/**
 * AC-28 (admin part), the credential pool: the add summary (`added / duplicates / invalid`
 * with per-line reasons), "clear failed" with its count, the actionable test result card for
 * the seven probe outcomes, the live test (billed confirmation, preview), the cancel dialog
 * that says the upstream still bills, and the source-level pins for lesson L-14 (a test
 * refreshes its row at once; closing the dialog wipes the key field).
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  ClearFailedNotice,
  DeleteCredentialNotice,
} from '@/components/console/capabilities/CredentialDialogs';
import { CredentialBulkBar } from '@/components/console/capabilities/CredentialBulkBar';
import { CredentialFilterBar } from '@/components/console/capabilities/CredentialFilterBar';
import { AddResultView } from '@/components/console/capabilities/CredentialFormDialog';
import { AddForm } from '@/components/console/capabilities/CredentialFormFields';
import {
  CredentialLastCheck,
  CredentialStatusCell,
} from '@/components/console/capabilities/CredentialStatusCell';
import { CredentialTable } from '@/components/console/capabilities/CredentialTable';
import { EventList } from '@/components/console/capabilities/EventList';
import { CancelJobNotice, JobsTable } from '@/components/console/capabilities/JobsParts';
import {
  BilledNotice,
  LiveResultView,
} from '@/components/console/capabilities/LiveTestDialog';
import { LivePreview } from '@/components/console/capabilities/LivePreview';
import { PoolToolbar } from '@/components/console/capabilities/PoolToolbar';
import { ProbeDialogBody } from '@/components/console/capabilities/ProbeDialog';
import { TestResultCard } from '@/components/console/capabilities/TestResultCard';
import { emptyAddDraft } from '@/components/console/capabilities/credential-form';
import { PROBE_OUTCOMES, type EventDto } from '@/components/console/capability-types';
import { en, renderZh, zh } from '../support/i18n';
import { NOW, credential, job, summary } from './support/fixtures';

const SRC = fileURLToPath(new URL('../../../src/', import.meta.url));
const read = (relative: string): string => readFileSync(join(SRC, relative), 'utf8');
const render = (node: ReactElement): string => renderToStaticMarkup(node);

describe('adding credentials: the three-count summary', () => {
  const result = {
    added: 5,
    duplicates: 2,
    invalid: [
      { line: 3, reason: 'shorter than 8 characters' },
      { line: 9, reason: 'contains whitespace' },
    ],
    invalidTotal: 4,
  };

  it('shows added / duplicates / invalid and names every unusable line with its reason', () => {
    const html = render(<AddResultView result={result} />);
    expect(html).toContain('Added 5 · Duplicates 2 · Invalid 4');
    expect(html).toContain('Line 3: shorter than 8 characters');
    expect(html).toContain('Line 9: contains whitespace');
    expect(html).toContain('and 2 more');
    expect(html).toContain('aria-live="polite"');
  });

  it('writes the summary in Chinese as 新增 / 重复 / 无效', () => {
    const html = renderZh(<AddResultView result={result} />);
    expect(html).toContain('新增 5 · 重复 2 · 无效 4');
    expect(html).toContain('第 3 行：shorter than 8 characters');
  });

  it('lists nothing extra for a clean import', () => {
    const html = render(<AddResultView result={{ added: 3, duplicates: 0, invalid: [], invalidTotal: 0 }} />);
    expect(html).toContain('Added 3 · Duplicates 0 · Invalid 0');
    expect(html).not.toContain('Lines that were not added');
  });

  it('keeps the key in a password field and counts the pasted lines that will be sent', () => {
    const single = render(
      <AddForm draft={{ ...emptyAddDraft(), key: '' }} problem="keyRequired" isBusy={false} onChange={() => undefined} />,
    );
    expect(single).toContain('type="password"');
    expect(single).toContain('autoComplete="off"');
    expect(single).toContain('Paste the key.');
    const paste = render(
      <AddForm
        draft={{ ...emptyAddDraft('paste'), pasted: 'sk-1\nsk-2\n# comment\n' }}
        problem={null}
        isBusy={false}
        onChange={() => undefined}
      />,
    );
    expect(paste).toContain('2 lines will be sent');
    expect(paste).toContain('<textarea');
    expect(paste).toContain('Up to 500 keys per upstream');
  });
});

describe('"clear failed": the dialog states the count it will send back as expectedCount', () => {
  it('says how many keys will go, and that it cannot be undone', () => {
    const html = render(<ClearFailedNotice count={7} />);
    expect(html).toContain('This will delete 7 failed keys');
    expect(html).toContain('cannot be undone');
    expect(renderZh(<ClearFailedNotice count={7} />)).toContain('将删除 7 把失效的凭证');
  });

  it('appears in the toolbar only while failed keys exist, with the count on the button', () => {
    const none = render(
      <PoolToolbar
        total={4}
        failedCount={0}
        batch={{ isRunning: false, done: 0, total: 0 }}
        onAdd={() => undefined}
        onTestAll={() => undefined}
        onCancelTestAll={() => undefined}
        onClearFailed={() => undefined}
        onLiveTest={() => undefined}
      />,
    );
    expect(none).not.toContain('Clear ');
    const some = render(
      <PoolToolbar
        total={4}
        failedCount={3}
        batch={{ isRunning: false, done: 0, total: 0 }}
        onAdd={() => undefined}
        onTestAll={() => undefined}
        onCancelTestAll={() => undefined}
        onClearFailed={() => undefined}
        onLiveTest={() => undefined}
      />,
    );
    expect(some).toContain('Clear 3 failed');
  });

  it('shows the progress and a cancel button while "test all" runs', () => {
    const html = render(
      <PoolToolbar
        total={60}
        failedCount={0}
        batch={{ isRunning: true, done: 25, total: 60 }}
        onAdd={() => undefined}
        onTestAll={() => undefined}
        onCancelTestAll={() => undefined}
        onClearFailed={() => undefined}
        onLiveTest={() => undefined}
      />,
    );
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="25"');
    expect(html).toContain('aria-valuemax="60"');
    expect(html).toContain('Tested 25 of 60');
    expect(html).toContain('Cancel');
  });
});

describe('the credential table', () => {
  const rows = [
    credential({ id: 'a', label: 'Team key', keyHint: '****abcd' }),
    credential({
      id: 'b',
      label: 'Cooling key',
      state: 'invalid',
      health: 'invalid',
      cooldownUntil: NOW + 150_000,
      lastCheckOutcome: 'invalid_credentials',
    }),
    credential({
      id: 'c',
      label: 'Served key',
      state: 'exhausted',
      health: 'exhausted',
      cooldownUntil: NOW - 1000,
    }),
    credential({ id: 'd', label: 'Off key', enabled: false, state: 'disabled' }),
    credential({ id: 'e', label: 'Fresh key', lastCheckedAt: null, lastCheckOutcome: null }),
  ];
  const baseProps = {
    rows,
    selected: new Set(['a']),
    pendingIds: new Set(['b']),
    header: 'some' as const,
    onToggleAll: () => undefined,
    onToggleSelected: () => undefined,
    onToggleEnabled: () => undefined,
    onTest: () => undefined,
    onEdit: () => undefined,
    onDelete: () => undefined,
    now: NOW,
  };

  it('shows each key by label and masked tail, with its state in words', () => {
    const html = render(<CredentialTable {...baseProps} narrow={false} />);
    expect(html).toContain('<table');
    expect(html).toContain('Team key');
    expect(html).toContain('****abcd');
    for (const state of ['Available', 'Invalid', 'Out of balance', 'Disabled']) {
      expect(html).toContain(state);
    }
    expect(html).toContain('Cooling down: 2m 30s left');
    expect(html).toContain('Waiting for re-check');
    expect(html).toContain('Not tested yet');
    expect(html).toContain('Never tested');
    expect(html).toContain('<span class="sr-only">Key status: </span>');
  });

  it('makes a row focusable and the actions nameable per key', () => {
    const html = render(<CredentialTable {...baseProps} narrow={false} />);
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('Test key Team key');
    expect(html).toContain('Edit key Team key');
    expect(html).toContain('Delete key Team key');
    expect(html).toContain('Enable key Team key');
    expect(html).toContain('Select all keys');
    expect(html).toContain('aria-checked="mixed"');
  });

  it('marks the key being tested as busy', () => {
    const html = render(<CredentialTable {...baseProps} narrow={false} />);
    expect(html).toContain('data-loading=""');
  });

  it('collapses to cards below 640 px', () => {
    const html = render(<CredentialTable {...baseProps} narrow />);
    expect(html).not.toContain('<table');
    expect(html).toContain('<ul');
    expect(html).toContain('Cooling key');
  });

  it('never prints a secret: only the masked tail ever reaches the markup', () => {
    const html = render(<CredentialTable {...baseProps} narrow={false} />);
    expect(html).not.toMatch(/sk-[A-Za-z0-9]{8,}/);
  });

  it('shows the latest test of a key with its outcome and age', () => {
    const html = render(
      <CredentialLastCheck
        now={NOW}
        credential={credential({ lastCheckOutcome: 'rate_limited', lastCheckLatencyMs: 300 })}
      />,
    );
    expect(html).toContain('Rate limited');
    expect(html).toContain('300 ms');
    expect(html).toContain('1 min ago');
    const cell = render(
      <CredentialStatusCell now={NOW} credential={credential({ lastError: 'HTTP 401 from upstream', state: 'invalid' })} />,
    );
    expect(cell).toContain('title="HTTP 401 from upstream"');
  });
});

describe('filter and bulk bars', () => {
  it('shows a chip per state with its count from the whole pool, and a search box', () => {
    const html = render(
      <CredentialFilterBar
        summary={summary({ total: 9, available: 4, cooling: 2, failed: 2, disabled: 1, expired: 0 })}
        filter="failed"
        search=""
        onFilterChange={() => undefined}
        onSearchChange={() => undefined}
      />,
    );
    for (const label of ['All', 'Available', 'Cooling', 'Failed', 'Disabled', 'Expired']) {
      expect(html).toContain(label);
    }
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('type="search"');
    expect(html).toContain('>9<');
    expect(html).toContain('>4<');
  });

  it('appears only while rows are ticked, with delete as the one irreversible action', () => {
    expect(
      render(
        <CredentialBulkBar count={0} isBusy={false} onAction={() => undefined} onDelete={() => undefined} onClear={() => undefined} />,
      ),
    ).toBe('');
    const html = render(
      <CredentialBulkBar count={3} isBusy={false} onAction={() => undefined} onDelete={() => undefined} onClear={() => undefined} />,
    );
    for (const label of ['3 selected', 'Enable', 'Disable', 'Test', 'Reset health', 'Delete', 'Clear selection']) {
      expect(html).toContain(label);
    }
  });

  it('says deleting a key is for good', () => {
    const html = render(<DeleteCredentialNotice label="Team key" />);
    expect(html).toContain('Team key will be deleted at once');
    expect(html).toContain('there is no recycle bin');
  });
});

describe('TestResultCard: an actionable diagnosis for the seven outcomes (spec 9.2)', () => {
  it.each(PROBE_OUTCOMES)('shows a badge, a diagnosis and a next step for %s', (outcome) => {
    const html = render(<TestResultCard outcome={outcome} latencyMs={120} />);
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('Next step:');
    expect(html).toContain('120 ms');
    expect(html).toContain('<span class="sr-only">Test result: </span>');
    // The same card in Chinese carries a Chinese diagnosis and next step.
    const zhHtml = renderZh(<TestResultCard outcome={outcome} latencyMs={120} />);
    expect(zhHtml).toContain('下一步：');
    expect(zhHtml).toMatch(/[一-鿿]/);
  });

  it('writes the English diagnosis and next step of the spec table', () => {
    const invalid = render(<TestResultCard outcome="invalid_credentials" />);
    expect(invalid).toContain('The key is invalid or has been revoked.');
    expect(invalid).toContain('Check for a typo');
    const entitled = render(<TestResultCard outcome="not_entitled" />);
    expect(entitled).toContain('The key is valid, but the account may not use this model, voice or resource.');
    expect(entitled).toContain('Activate the model in the provider console');
    const unreachable = render(<TestResultCard outcome="unreachable" />);
    expect(unreachable).toContain('bind an airport egress');
    const unverifiable = render(<TestResultCard outcome="unverifiable" />);
    expect(unverifiable).toContain('Run a live test to prove it.');
  });

  it('adds the egress node and the redacted reason behind a disclosure', () => {
    const html = render(
      <TestResultCard outcome="upstream_error" nodeName="HK-01" reason="HTTP 502 Bad Gateway" subject="Team key" />,
    );
    expect(html).toContain('via HK-01');
    expect(html).toContain('Team key');
    expect(html).toContain('<details');
    expect(html).toContain('HTTP 502 Bad Gateway');
    expect(render(<TestResultCard outcome="ok" />)).not.toContain('<details');
  });

  it('adds "run a live test" to an ok probe of an ARK preset only', () => {
    expect(render(<TestResultCard outcome="ok" presetId="ark-seedream" />)).toContain(
      'only proven by a live test',
    );
    expect(render(<TestResultCard outcome="ok" presetId="ark-seedance" />)).toContain(
      'only proven by a live test',
    );
    expect(render(<TestResultCard outcome="ok" presetId="pexels" />)).not.toContain(
      'only proven by a live test',
    );
    expect(render(<TestResultCard outcome="invalid_credentials" presetId="ark-seedream" />)).not.toContain(
      'only proven by a live test',
    );
  });

  it('colours only ok green', () => {
    expect(render(<TestResultCard outcome="ok" />)).toContain('border-brand/40');
    expect(render(<TestResultCard outcome="invalid_credentials" />)).toContain('border-danger/40');
    expect(render(<TestResultCard outcome="rate_limited" />)).toContain('border-warning/40');
    expect(render(<TestResultCard outcome="unverifiable" />)).toContain('border-border');
  });

  it('shows the three states of the probe dialog: running, answered, failed', () => {
    expect(render(<ProbeDialogBody state={{ status: 'running' }} presetId="x" />)).toContain(
      'Checking the key…',
    );
    expect(
      render(
        <ProbeDialogBody
          presetId="x"
          state={{
            status: 'done',
            result: { outcome: 'rate_limited', latencyMs: 80, httpStatus: 429, reason: null, egressNodeName: null },
          }}
        />,
      ),
    ).toContain('Rate limited');
    expect(
      render(<ProbeDialogBody presetId="x" state={{ status: 'failed', message: 'Tests are throttled' }} />),
    ).toContain('role="alert"');
  });
});

describe('the live test', () => {
  it('states in red that a billed sample will incur real charges', () => {
    const html = render(<BilledNotice />);
    expect(html).toContain('This will incur real charges.');
    expect(html).toContain('border-danger/40');
    expect(zh('capability.live.billedTitle')).toBe('将产生真实费用。');
    expect(zh('capability.live.confirm')).toBe('我了解此测试将产生真实费用。');
  });

  it('shows the product of a successful image or speech sample from the same-origin asset URL', () => {
    const image = render(
      <LiveResultView
        presetId="ark-seedream"
        capabilityId="ai_image"
        result={{
          ok: true,
          outcome: 'ok',
          failure: null,
          latencyMs: 4200,
          credentialLabel: 'Team key',
          egress: null,
          preview: { assetId: 'asset-1' },
          error: null,
        }}
      />,
    );
    expect(image).toContain('src="/api/v1/media/assets/asset-1"');
    expect(image).toContain('<img');
    expect(image).toContain('The sample passed in 4s.');
    const speech = render(
      <LivePreview preview={{ assetId: 'asset-2' }} capabilityId="tts" />,
    );
    expect(speech).toContain('<audio');
    expect(speech).toContain('src="/api/v1/media/assets/asset-2"');
  });

  it('shows the first three search hits and drops anything that is not an http(s) address', () => {
    const html = render(
      <LivePreview
        capabilityId="image_search"
        preview={{
          items: [
            { id: '1', description: 'Forest', thumbUrl: 'https://images.unsplash.com/1.jpg' },
            { id: '2', description: 'Evil', thumbUrl: 'javascript:alert(1)' },
            { id: '3', description: 'Lake', thumbUrl: 'https://images.unsplash.com/3.jpg' },
            { id: '4', description: 'Fourth', thumbUrl: 'https://images.unsplash.com/4.jpg' },
          ],
        }}
      />,
    );
    expect(html.match(/<img/g)).toHaveLength(2);
    expect(html).toContain('Forest');
    expect(html).toContain('Lake');
    expect(html).not.toContain('Fourth');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('referrerPolicy="no-referrer"');
  });

  it('draws a failed sample with its diagnosis and no preview', () => {
    const html = render(
      <LiveResultView
        presetId="ark-seedance"
        capabilityId="ai_video"
        result={{
          ok: false,
          outcome: 'not_entitled',
          failure: 'model not activated',
          latencyMs: 900,
          credentialLabel: 'Team key',
          egress: { nodeName: 'HK-01' },
          preview: null,
          error: null,
        }}
      />,
    );
    expect(html).toContain('Not entitled');
    expect(html).toContain('via HK-01');
    expect(html).not.toContain('The sample passed');
    expect(html).not.toContain('<video');
  });

  it('gives a gateway-side failure its own sentence', () => {
    const html = render(
      <LiveResultView
        presetId="volcano-tts"
        capabilityId="tts"
        result={{
          ok: false,
          outcome: null,
          failure: null,
          latencyMs: 0,
          credentialLabel: '',
          egress: null,
          preview: null,
          error: { code: 'egress_unavailable', message: 'no node' },
        }}
      />,
    );
    expect(html).toContain('No egress node is available for this upstream.');
  });
});

describe('jobs', () => {
  it('says that cancelling a video job leaves the upstream task running and billing', () => {
    const html = render(<CancelJobNotice />);
    expect(html).toContain('The upstream task is NOT cancelled: it keeps running and billing.');
    expect(renderZh(<CancelJobNotice />)).toContain('上游任务不会被取消，仍会继续运行并计费。');
  });

  it('lists jobs with status, owner, model, time and an actionable error; cancel only while live', () => {
    const rows = [
      job({ id: 'job-live-0001' }),
      job({
        id: 'job-bad-0002',
        status: 'failed',
        phase: null,
        finishedAt: NOW - 30_000,
        error: { code: 'content_rejected' as never, message: null },
      }),
      job({
        id: 'job-ok-00003',
        status: 'succeeded',
        phase: 'ready',
        finishedAt: NOW - 20_000,
        asset: {
          id: 'asset-9',
          kind: 'video',
          mime: 'video/mp4',
          bytes: 1000,
          width: 854,
          height: 480,
          durationMs: 4000,
          url: '/api/v1/media/assets/asset-9',
          title: null,
          origin: 'generated',
          createdAt: NOW,
          expiresAt: null,
          attribution: null,
        },
      }),
      job({ id: 'job-test-0004', origin: 'admin_test', userId: null }),
      job({
        id: 'job-gone-0005',
        status: 'failed',
        finishedAt: NOW,
        error: { code: 'submission_unknown', message: null },
      }),
    ];
    const html = render(
      <JobsTable jobs={rows} now={NOW} narrow={false} onPreview={() => undefined} onCancel={() => undefined} />,
    );
    expect(html).toContain('job-live');
    expect(html).toContain('Running');
    expect(html).toContain('Generating');
    expect(html).toContain('Succeeded');
    expect(html).toContain('doubao-seedance-2-0-260128');
    expect(html).toContain('4s · 480p · 16:9');
    expect(html).toContain('Admin test');
    // The failed job's error is an instruction, not a code.
    expect(html).toContain('Check the provider console before retrying');
    // A code this console has no sentence for stays visible as its token.
    expect(html).toContain('content_rejected');
    // Cancel for the live ones, Preview for the one with a video.
    expect(html.match(/Cancel job/g)).toHaveLength(2);
    expect(html.match(/>Preview</g)).toHaveLength(1);
  });

  it('folds into cards below 640 px', () => {
    const html = render(
      <JobsTable jobs={[job()]} now={NOW} narrow onPreview={() => undefined} onCancel={() => undefined} />,
    );
    expect(html).not.toContain('<table');
    expect(html).toContain('Cancel job');
  });
});

describe('the activity timeline', () => {
  it('writes what happened, to which key, who did it and how long ago', () => {
    const html = render(
      <EventList
        now={NOW}
        events={[
          {
            id: 'e1',
            capabilityId: 'ai_image',
            providerId: 'prov-1',
            credentialId: 'cred-1',
            label: 'Team key',
            kind: 'health_changed',
            fromHealth: 'ok',
            toHealth: 'invalid',
            status: 401,
            detail: 'HTTP 401 from upstream',
            actor: 'system:traffic',
            actorLabel: null,
            createdAt: NOW - 120_000,
          },
          {
            id: 'e2',
            capabilityId: 'ai_image',
            providerId: 'prov-1',
            credentialId: '',
            label: '',
            kind: 'something_new',
            fromHealth: null,
            toHealth: null,
            status: null,
            detail: null,
            actor: 'user:abc',
            actorLabel: null,
            createdAt: NOW - 3_600_000,
          },
        ]}
      />,
    );
    expect(html).toContain('Health changed');
    expect(html).toContain('ok → invalid');
    expect(html).toContain('Team key');
    expect(html).toContain('HTTP 401 from upstream');
    expect(html).toContain('Live traffic');
    expect(html).toContain('2 min ago');
    // An event kind the console has no copy for falls back to its token.
    expect(html).toContain('something_new');
    expect(html).toContain('An administrator');
  });
});

describe('the capability activity timeline (RW-4)', () => {
  const event = (overrides: Partial<EventDto>): EventDto => ({
    id: 'e',
    capabilityId: 'tts',
    providerId: '',
    credentialId: '',
    label: '',
    kind: 'capability_toggled',
    fromHealth: null,
    toHealth: null,
    status: null,
    detail: null,
    actor: 'user:abc',
    actorLabel: 'ops-admin',
    createdAt: NOW - 60_000,
    ...overrides,
  });
  const names = new Map([['prov-live', 'Volcano TTS']]);

  it('names the administrator behind a change, and falls back to the role without a name', () => {
    const html = render(
      <EventList
        now={NOW}
        events={[
          event({ id: 'named' }),
          event({ id: 'removed', actorLabel: null, createdAt: NOW - 120_000 }),
        ]}
      />,
    );
    expect(html).toContain(en('capability.activity.actorBy', { name: 'ops-admin' }));
    expect(html).toContain(en('capability.activity.actorAdmin'));
  });

  it('says whether a row belongs to the whole capability, a live upstream or a deleted one', () => {
    const html = render(
      <EventList
        now={NOW}
        providerNames={names}
        events={[
          event({ id: 'level' }),
          event({ id: 'live', providerId: 'prov-live', kind: 'provider_updated' }),
          event({ id: 'gone', providerId: 'prov-gone', kind: 'provider_removed' }),
        ]}
      />,
    );
    expect(html).toContain(en('capability.activity.scopeCapability'));
    expect(html).toContain('Volcano TTS');
    expect(html).toContain(en('capability.activity.scopeRemoved'));
  });

  it('shows no scope badge in an upstream drawer, whose rows all belong to it', () => {
    const html = render(<EventList now={NOW} events={[event({ providerId: 'prov-live' })]} />);
    expect(html).not.toContain(en('capability.activity.scopeCapability'));
    expect(html).not.toContain(en('capability.activity.scopeRemoved'));
  });

  it('speaks Chinese when the console does', () => {
    const html = renderZh(<EventList now={NOW} events={[event({})]} />);
    expect(html).toContain(zh('capability.activity.actorBy', { name: 'ops-admin' }));
  });
});

describe('source-level pins (lesson L-14)', () => {
  it('refreshes a credential row from the test response before anything else', () => {
    const hook = read('components/console/capabilities/use-credential-pool.ts');
    const answer = hook.indexOf('const answer = await testCapabilityCredential(');
    const patch = hook.indexOf('patchRow(answer.credential)');
    const latest = hook.indexOf('setLatest(');
    const refetch = hook.indexOf('onChanged()', answer);
    expect(answer).toBeGreaterThan(-1);
    expect(patch).toBeGreaterThan(answer);
    expect(patch).toBeLessThan(latest);
    expect(patch).toBeLessThan(refetch);
  });

  it('wipes the add form when the dialog closes and never keeps a key in a text field', () => {
    const dialog = read('components/console/capabilities/CredentialFormDialog.tsx');
    expect(dialog).toMatch(/if \(open\) return;\s*setDraft\(emptyAddDraft\(\)\)/);
    const fields = read('components/console/capabilities/CredentialFormFields.tsx');
    expect(fields).toContain('type="password"');
  });

  it('sends the count the administrator confirmed with "clear failed"', () => {
    const dialog = read('components/console/capabilities/CredentialDialogs.tsx');
    expect(dialog).toContain('buildClearFailedRequest(count)');
    const pool = read('components/console/capabilities/CredentialPool.tsx');
    expect(pool).toMatch(/count=\{page\.summary\?\.failed \?\? 0\}/);
  });

  it('refetches the pool after a stale clear so the next confirmation shows the real count', () => {
    const dialog = read('components/console/capabilities/CredentialDialogs.tsx');
    expect(dialog).toContain("cause.code === 'scope_changed'");
    expect(dialog).toContain('cause.actual');
  });

  it('keeps English as the display text of the detached renderer', () => {
    expect(en('capability.credential.clearConfirm', { count: 3 })).toBe('Delete 3 keys');
  });
});
