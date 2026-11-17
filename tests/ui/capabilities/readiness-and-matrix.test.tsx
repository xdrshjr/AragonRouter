/**
 * AC-28 (admin part), the overview: the six readiness states, the cooldown boundary wording,
 * the setup checklist, the onboarding card and the capability matrix - rendered to static
 * markup in both languages. Status is colour + text + a spoken prefix, never colour alone.
 */

import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CapabilityMatrix, type MatrixActions } from '@/components/console/capabilities/CapabilityMatrix';
import { OnboardingCard } from '@/components/console/capabilities/OnboardingCard';
import {
  ReadinessBadge,
  ReadinessDetail,
} from '@/components/console/capabilities/ReadinessBadge';
import { SetupChecklist } from '@/components/console/capabilities/SetupChecklist';
import { TierBadges } from '@/components/console/capabilities/TierBadges';
import { buildChecklist } from '@/components/console/capabilities/capability-state';
import { en, zh } from '../support/i18n';
import { renderZh } from '../support/i18n';
import { capability, readiness } from './support/fixtures';

const render = (node: ReactElement): string => renderToStaticMarkup(node);

const NOOP_ACTIONS: MatrixActions = {
  onToggle: () => undefined,
  onSaveLimit: async () => true,
  onStep: () => undefined,
  onNextAction: () => undefined,
  onOpenGrants: () => undefined,
};

const SIX_STATES = [
  ['off', 'capability_off', 'Off', '已关闭'],
  ['no_provider', 'no_provider', 'No upstream', '未配置上游'],
  ['no_credential', 'no_credential', 'No usable key', '没有可用凭证'],
  ['down', 'all_credentials_down', 'All keys failed', '全部凭证失效'],
  ['degraded', 'credentials_unhealthy', 'Partly failing', '部分异常'],
  ['ready', 'healthy', 'Ready', '就绪'],
] as const;

describe('ReadinessBadge: the six states of spec 3.2', () => {
  it.each(SIX_STATES)('renders %s as a word, a glyph and a spoken prefix', (state, reason, label) => {
    const html = render(<ReadinessBadge readiness={readiness(state, reason)} />);
    expect(html).toContain(label);
    // Not colour alone: the word is visible text and the state is also spoken.
    expect(html).toContain('<span class="sr-only">Readiness: </span>');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('aria-expanded="false"');
  });

  it.each(SIX_STATES)('writes %s in Chinese', (state, reason, _label, zhLabel) => {
    const html = renderZh(<ReadinessBadge readiness={readiness(state, reason)} />);
    expect(html).toContain(zhLabel);
    expect(html).toContain('就绪度');
  });

  it('uses the tone of the state: amber for unfinished setup, red for down, green for ready', () => {
    const tone = (state: (typeof SIX_STATES)[number][0], reason: string): string =>
      render(<ReadinessBadge readiness={readiness(state, reason)} />);
    expect(tone('no_provider', 'no_provider')).toContain('border-warning/40');
    expect(tone('no_credential', 'no_credential')).toContain('border-warning/40');
    expect(tone('down', 'all_credentials_down')).toContain('border-danger/40');
    expect(tone('degraded', 'credentials_unhealthy')).toContain('border-warning/40');
    expect(tone('ready', 'healthy')).toContain('border-brand/40');
    expect(tone('off', 'capability_off')).toContain('border-border-strong');
  });

  it('expands to the reason and a next-step button for each state that has a next step', () => {
    const open = (state: (typeof SIX_STATES)[number][0], reason: string): string =>
      render(
        <ReadinessBadge
          defaultExpanded
          readiness={readiness(state, reason)}
          onAction={() => undefined}
        />,
      );
    expect(open('no_provider', 'no_provider')).toContain(en('capability.next.addProvider'));
    expect(open('no_credential', 'no_credential')).toContain(en('capability.next.addCredential'));
    expect(open('down', 'all_credentials_down')).toContain(en('capability.next.test'));
    expect(open('off', 'capability_off')).toContain(en('capability.next.enable'));
    expect(open('ready', 'healthy')).not.toContain('<button type="button" class="inline-flex select-none');
    expect(open('ready', 'healthy')).toContain('aria-expanded="true"');
  });

  it('states the reason with the counts the server sent', () => {
    const html = render(
      <ReadinessDetail
        readiness={readiness('down', 'all_credentials_down', { serviceable: 4, downCooling: 4 })}
      />,
    );
    expect(html).toContain('All 4 usable keys have failed and are still cooling down');
  });
});

describe('the down <-> degraded cooldown boundary (RV-2)', () => {
  const DOWN = readiness('down', 'all_credentials_down', {
    healthy: 0,
    downCooling: 3,
    awaitingRecheck: 0,
  });
  const WAITING = readiness('degraded', 'awaiting_recheck', {
    healthy: 0,
    downCooling: 0,
    awaitingRecheck: 3,
  });

  it('says "waiting for re-check" once the cooldown has ended, and not before', () => {
    const before = render(<ReadinessBadge readiness={DOWN} />);
    const after = render(<ReadinessBadge readiness={WAITING} />);
    expect(before).toContain('All keys failed');
    expect(before).not.toContain('waiting for re-check');
    expect(after).toContain('Partly failing');
    expect(after).toContain('Keys waiting for re-check');
    expect(after).not.toContain('All keys failed');
  });

  it('explains that the next real request will try the keys again', () => {
    const detail = render(<ReadinessDetail readiness={WAITING} />);
    expect(detail).toContain('cooldown is over');
    expect(detail).toContain('next request will try them again');
    expect(renderZh(<ReadinessBadge readiness={WAITING} />)).toContain('凭证等待重新验证');
  });
});

describe('SetupChecklist', () => {
  it('shows the three steps as grey or green with the progress spoken', () => {
    const partial = capability({ tested: false });
    const html = render(
      <SetupChecklist checklist={buildChecklist(partial)} capabilityName="AI image" onStep={() => undefined} />,
    );
    expect(html).toContain('Setup steps of AI image');
    expect(html).toContain('Switch');
    expect(html).toContain('Upstream');
    expect(html).toContain('Key tested');
    expect(html).toContain('2 of 3 setup steps done');
    // Two done (green + glyph), one to do (grey + number); each carries its spoken state.
    expect(html.match(/>done</g)).toHaveLength(2);
    expect(html.match(/>to do</g)).toHaveLength(1);
    expect(html).toContain('border-brand/40');
    expect(html).toContain('border-border-strong');
  });

  it('is complete for a fully set-up capability and empty for a new one', () => {
    const full = render(
      <SetupChecklist checklist={buildChecklist(capability())} capabilityName="x" onStep={() => undefined} />,
    );
    expect(full).toContain('3 of 3 setup steps done');
    const fresh = render(
      <SetupChecklist
        checklist={buildChecklist(
          capability({
            enabled: false,
            tested: false,
            readiness: readiness('off', 'capability_off', { enabledProviders: 0, serviceable: 0 }),
          }),
        )}
        capabilityName="x"
        onStep={() => undefined}
      />,
    );
    expect(fresh).toContain('0 of 3 setup steps done');
    expect(fresh).not.toContain('>done<');
  });

  it('reads in Chinese', () => {
    const html = renderZh(
      <SetupChecklist checklist={buildChecklist(capability())} capabilityName="图片" onStep={() => undefined} />,
    );
    expect(html).toContain('图片 的设置步骤');
    expect(html).toContain('凭证已测');
    expect(html).toContain('设置步骤已完成 3/3');
  });
});

describe('TierBadges', () => {
  it('shows B S P, solid where the tier is open, with the verdict spoken', () => {
    const html = render(
      <TierBadges
        grants={{ basic: true, standard: false, premium: true }}
        capabilityName="AI image"
        onOpen={() => undefined}
      />,
    );
    expect(html).toContain('>B<');
    expect(html).toContain('>S<');
    expect(html).toContain('>P<');
    expect(html).toContain('Basic: allowed');
    expect(html).toContain('Standard: not allowed');
    expect(html).toContain('Set the tiers of AI image');
  });

  it('marks a denied tier without fading it: opacity-60 left 11px text at 2.3-2.7:1', () => {
    // Measured in the second walkthrough (W3-6 f): `text-muted` under `opacity-60` is #626262 on
    // #1f1f1f (dark) and #a0a0a0 on #f1f1f1 (light). The verdict is state information, so the
    // badge keeps its full-strength muted text and says "denied" with a strike-through too.
    const html = render(
      <TierBadges
        grants={{ basic: false, standard: true, premium: true }}
        capabilityName="AI image"
        onOpen={() => undefined}
      />,
    );
    const denied = /<span[^>]*class="([^"]*)"[^>]*>\s*<span aria-hidden="true">B<\/span>/.exec(html);
    expect(denied?.[1]).toBeDefined();
    expect(denied?.[1]).not.toMatch(/opacity-/);
    expect(denied?.[1]).toContain('line-through');
    const allowed = /<span[^>]*class="([^"]*)"[^>]*>\s*<span aria-hidden="true">S<\/span>/.exec(html);
    expect(allowed?.[1]).not.toContain('line-through');
  });
});

describe('OnboardingCard', () => {
  it('names the four first moves and a button that starts the first one', () => {
    const html = render(<OnboardingCard onStart={() => undefined} />);
    for (const key of [
      'capability.onboarding.step1',
      'capability.onboarding.step2',
      'capability.onboarding.step3',
      'capability.onboarding.step4',
      'capability.onboarding.start',
    ] as const) {
      expect(html).toContain(en(key));
    }
    expect(en('capability.onboarding.step4')).toBe('Click Test');
    expect(zh('capability.onboarding.step4')).toBe('点「测试」');
  });
});

describe('CapabilityMatrix', () => {
  const rows = [
    capability(),
    capability({
      id: 'tts',
      kind: 'stream',
      quotaUnit: 'thousand_chars',
      label: { en: 'Speech', zh: '语音合成' },
      enabled: false,
      tested: false,
      defaultDailyLimit: 0,
      today: { calls: 0, errors: 0 },
      grants: { basic: true, standard: true, premium: false },
      readiness: readiness('off', 'capability_off', { enabledProviders: 0, serviceable: 0 }),
    }),
  ];
  const props = {
    capabilities: rows,
    pendingIds: new Set<string>(),
    isEnabled: (row: (typeof rows)[number]) => row.enabled,
    actions: NOOP_ACTIONS,
  };

  it('renders one row per capability with switch, readiness, checklist, tiers, traffic and limit', () => {
    const html = render(<CapabilityMatrix {...props} narrow={false} />);
    expect(html).toContain('<table');
    expect(html).toContain('AI image generation');
    expect(html).toContain('Speech');
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain('Enable Speech');
    expect(html).toContain('Ready');
    expect(html).toContain('Off');
    expect(html).toContain('Calls 12');
    expect(html).toContain('Errors 1');
    expect(html).toContain('value="20"');
    expect(html).toContain('value="0"');
    expect(html).toContain('0 = unlimited. Counters reset at 00:00 UTC.');
    expect(html).toContain('>images<');
    expect(html).toContain('>k chars<');
    expect(html).toContain('Sync');
    expect(html).toContain('Streaming');
  });

  it('folds into cards below 640 px (no table, so 320 px never scrolls sideways)', () => {
    const html = render(<CapabilityMatrix {...props} narrow />);
    expect(html).not.toContain('<table');
    expect(html).toContain('<ul');
    expect(html).toContain('AI image generation');
    expect(html).toContain('role="switch"');
  });

  it('reads in Chinese, with the unit words of the spec', () => {
    const html = renderZh(<CapabilityMatrix {...props} narrow={false} />);
    expect(html).toContain('语音合成');
    expect(html).toContain('就绪');
    expect(html).toContain('已关闭');
    expect(html).toContain('每人日额度');
    expect(html).toContain('>张<');
    expect(html).toContain('>千字<');
    expect(html).toContain('UTC 零点重置');
  });

  it('disables the switch of a row whose write is in flight', () => {
    const html = render(<CapabilityMatrix {...props} pendingIds={new Set(['tts'])} narrow={false} />);
    expect(html).toContain('animate-pulse');
  });
});
