/**
 * The console of round 2 of capability awareness (AC-CA2-24): the "Task triage" settings
 * group, the gate-chain panel, the real fast-model trial, the triage metrics and the member's
 * activity label, plus bilingual key parity for every new key. Static renders only (the
 * suite has no DOM): behaviour that needs a click lives in pure helpers that are tested directly.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ApiError } from '@/components/console/api';
import { normalizeChain } from '@/components/console/api/intelligence-capability';
import { describeRun, TRIAGE_OUTCOME_KEYS } from '@/components/console/agent/agent-copy';
import { ActivityRow } from '@/components/console/agent/ActivityRow';
import { PreviewTab } from '@/components/console/agent/PreviewTab';
import { isTriageRun, runCapabilityNeeds, runTriage } from '@/components/console/agent/agent-view';
import { CapabilityAdoptionCard } from '@/components/console/intelligence/capability/CapabilityAdoptionCard';
import {
  ChainForm,
  ChainResult,
} from '@/components/console/intelligence/capability/CapabilityChain';
import { CapabilityDryRun } from '@/components/console/intelligence/capability/CapabilityDryRun';
import {
  AskFastButton,
  IntakeResultBlock,
  describeAskFastFailure,
} from '@/components/console/intelligence/capability/CapabilityDryRunIntake';
import { CapabilityDryRunResultView } from '@/components/console/intelligence/capability/CapabilityDryRunResult';
import { IntakeSection } from '@/components/console/intelligence/capability/CapabilityIntakeSection';
import {
  CHAIN_JUMPS,
  CHAIN_STATE_KEYS,
  CHAIN_STEP_KEYS,
  INTAKE_KIND_KEYS,
} from '@/components/console/intelligence/capability/capability-copy';
import {
  CAPABILITY_BOUNDS,
  CHAIN_STEP_IDS,
  DEFAULT_CAPABILITY_SETTINGS,
  INTAKE_KINDS,
  MIN_INTAKE_SAMPLE,
  type ChainStep,
  type DryRunIntake,
} from '@/components/console/intelligence/capability/capability-types';
import {
  buildChainBody,
  buildDryRunBody,
  canAskFast,
  capabilityPatchOf,
  failedSteps,
  isIntakeOn,
  waitSeconds,
  withIntakeEnabled,
} from '@/components/console/intelligence/capability/capability-view';
import { clampNumber } from '@/components/console/intelligence/intelligence-view';
import { en as enTree } from '@/i18n/messages/en';
import { zhCN as zhTree } from '@/i18n/messages/zh-CN';
import { en, enTranslator, renderZh, zh, zhTranslator } from '../support/i18n';
import { runFixture } from '../agent/support/fixtures';
import {
  dryRunFixture,
  intakeFixture,
  rowFixture,
  settingsFixture,
  snapshotFixture,
} from './support/capability-fixtures';
import { danglingReferences, textOf, unlabelledControls, unnamedButtons } from './support/markup';

const NOOP = (): void => undefined;

function section(
  options: { hasFastModel?: boolean; fastTimeoutMs?: number; settings?: ReturnType<typeof settingsFixture> } = {},
): string {
  const { hasFastModel = true, fastTimeoutMs = 8000, settings = settingsFixture() } = options;
  return renderToStaticMarkup(
    <IntakeSection
      draft={settings}
      change={NOOP}
      hasFastModel={hasFastModel}
      fastTimeoutMs={fastTimeoutMs}
      onGoToFastModel={NOOP}
    />,
  );
}

describe('the "Task triage" settings group', () => {
  it('names the switch, says how long a lexicon-blind request may wait, and shows the range', () => {
    const html = section();
    const text = textOf(html);
    expect(text).toContain(en('intelligence.capability.intakeTitle'));
    expect(text).toContain(en('intelligence.capability.intakeLabel'));
    expect(text).toContain(en('intelligence.capability.intakeHint', { seconds: '2.5' }));
    expect(text).toContain(en('intelligence.advanced.rangeHint', CAPABILITY_BOUNDS.intakeWaitMs));
    expect(html).toContain('min="500"');
    expect(html).toContain('max="6000"');
    expect(html).toContain('role="switch"');
  });

  it('gives the wait box a visible label and a description that resolves', () => {
    const html = section();
    expect(textOf(html)).toContain(en('intelligence.capability.intakeWaitLabel'));
    expect(danglingReferences(html)).toEqual([]);
    expect(unlabelledControls(html)).toEqual([]);
    expect(unnamedButtons(html)).toEqual([]);
  });

  it('keeps detach and follow-through inside a collapsed advanced fold', () => {
    const html = section();
    const fold = html.slice(html.indexOf('<details'));
    expect(html).toContain('<details');
    expect(html).not.toMatch(/<details[^>]*\sopen/);
    expect(fold).toContain(en('intelligence.capability.intakeDetachLabel'));
    expect(fold).toContain(en('intelligence.capability.intakeFollowLabel'));
  });

  it('shows the switch on only when both flags the server checks are on', () => {
    const base = settingsFixture();
    expect(isIntakeOn(base)).toBe(true);
    expect(isIntakeOn({ ...base, sources: { ...base.sources, intake: false } })).toBe(false);
    expect(isIntakeOn({ ...base, intake: { ...base.intake, enabled: false } })).toBe(false);
    const checked = [...section().matchAll(/aria-checked="(true|false)"/g)].map((m) => m[1]);
    expect(checked).toEqual(['true', 'true', 'true']);
  });

  it('moves both flags with the one switch, and leaves follow-through alone', () => {
    const off = withIntakeEnabled(settingsFixture(), false);
    expect(off.intake).toEqual({ ...DEFAULT_CAPABILITY_SETTINGS.intake, enabled: false });
    expect(off.sources.intake).toBe(false);
    const patch = capabilityPatchOf({ ...settingsFixture(), ...off }, settingsFixture());
    expect(patch).toEqual({ sources: { intake: false }, intake: { enabled: false } });
  });

  it('clamps the wait to 500..6000 and patches only the changed key', () => {
    const bounds = CAPABILITY_BOUNDS.intakeWaitMs;
    expect(clampNumber('100', bounds, 2500)).toBe(500);
    expect(clampNumber('99999', bounds, 2500)).toBe(6000);
    expect(clampNumber('abc', bounds, 2500)).toBe(2500);
    const draft = settingsFixture({ intake: { ...DEFAULT_CAPABILITY_SETTINGS.intake, waitMs: 4000 } });
    expect(capabilityPatchOf(draft, settingsFixture())).toEqual({ intake: { waitMs: 4000 } });
    expect(waitSeconds(2500)).toBe('2.5');
    expect(waitSeconds(3000)).toBe('3');
  });

  it('warns inline when the wait is longer than the fast model timeout, and says what applies', () => {
    const html = section({ fastTimeoutMs: 1500 });
    expect(html).toContain('data-capability-intake-hint="over_fast_timeout"');
    expect(textOf(html)).toContain(
      en('intelligence.capability.intakeWaitOverFast', { timeout: 1500, effective: 1500 }),
    );
    expect(textOf(html)).toContain(en('intelligence.capability.intakeHint', { seconds: '1.5' }));
    expect(section()).not.toContain('over_fast_timeout');
  });

  it('greys the whole group out without a fast model and links to the Fast model tab', () => {
    const html = section({ hasFastModel: false });
    expect(html).toContain('data-capability-intake="blocked"');
    expect(html).toContain('data-capability-intake-hint="no_fast_model"');
    expect(html).toMatch(/<button[^>]*>[^<]*Open the Fast model tab/);
    const controls = html.match(/<(?:button|input)\b[^>]*role="switch"[^>]*>|<input\b[^>]*type="number"[^>]*>/g);
    expect(controls?.length).toBe(4);
    for (const control of controls ?? []) expect(control).toContain('disabled=""');
  });

  it('is written in Chinese on a Chinese screen', () => {
    const html = renderZh(
      <IntakeSection
        draft={settingsFixture()}
        change={NOOP}
        hasFastModel
        fastTimeoutMs={8000}
        onGoToFastModel={NOOP}
      />,
    );
    expect(textOf(html)).toContain('任务一到就让快速模型判断是否需要路由站能力');
    expect(textOf(html)).toContain('最多 2.5 秒');
  });
});

function steps(overrides: Partial<Record<ChainStep['id'], ChainStep['state']>> = {}): ChainStep[] {
  return CHAIN_STEP_IDS.map((id) => ({ id, state: overrides[id] ?? 'pass', code: 'ok' }));
}

describe('the gate-chain panel', () => {
  it('lists all fifteen gates in order, each with an icon and written state', () => {
    const html = renderToStaticMarkup(<ChainResult steps={steps()} failure={null} onGoTab={NOOP} />);
    const ids = [...html.matchAll(/data-chain-step="([a-z_]+)"/g)].map((m) => m[1]);
    expect(CHAIN_STEP_IDS).toHaveLength(15);
    expect(ids).toEqual([...CHAIN_STEP_IDS]);
    expect(html.match(/<svg/g)?.length).toBe(15);
    expect(html.match(/aria-hidden="true"/g)?.length).toBeGreaterThanOrEqual(15);
    expect(textOf(html).split(en('intelligence.capability.chainStatePass')).length - 1).toBe(15);
    expect(html).toContain('<ol');
  });

  it('says all gates passed when none failed, and names the failures otherwise', () => {
    const pass = renderToStaticMarkup(<ChainResult steps={steps()} failure={null} onGoTab={NOOP} />);
    expect(pass).toContain('data-chain-summary="pass"');
    expect(textOf(pass)).toContain(en('intelligence.capability.chainSummaryPass'));
    const some = steps({ fast_model: 'fail', origin: 'fail', executor: 'not_applicable' });
    const html = renderToStaticMarkup(<ChainResult steps={some} failure={null} onGoTab={NOOP} />);
    expect(failedSteps(some).map((step) => step.id)).toEqual(['origin', 'fast_model']);
    expect(textOf(html)).toContain(
      en('intelligence.capability.chainSummaryMany', {
        count: 2,
        names: `${en('intelligence.capability.chainStepOrigin')}, ${en('intelligence.capability.chainStepFastModel')}`,
      }),
    );
    const one = renderToStaticMarkup(
      <ChainResult steps={steps({ tier_grant: 'fail' })} failure={null} onGoTab={NOOP} />,
    );
    expect(textOf(one)).toContain(
      en('intelligence.capability.chainSummaryOne', { names: en('intelligence.capability.chainStepTierGrant') }),
    );
  });

  it('writes the state out for every row, so colour is never the only signal', () => {
    const html = renderToStaticMarkup(
      <ChainResult
        steps={steps({ breaker: 'fail', executor: 'not_applicable' })}
        failure={null}
        onGoTab={NOOP}
      />,
    );
    const rows = html.split('data-chain-step=').slice(1);
    const breaker = rows.find((row) => row.startsWith('"breaker"')) ?? '';
    const executor = rows.find((row) => row.startsWith('"executor"')) ?? '';
    expect(textOf(breaker)).toContain(en(CHAIN_STATE_KEYS.fail));
    expect(textOf(executor)).toContain(en(CHAIN_STATE_KEYS.not_applicable));
    expect(textOf(executor)).not.toContain(en(CHAIN_STEP_KEYS.executor.reason));
  });

  it('gives each failed gate a human reason and a way to fix it', () => {
    const failing = steps({
      agent_enabled: 'fail',
      model_policy: 'fail',
      tier_grant: 'fail',
      fast_model: 'fail',
      usable_capability: 'fail',
      origin: 'fail',
    });
    const html = renderToStaticMarkup(<ChainResult steps={failing} failure={null} onGoTab={NOOP} />);
    for (const step of failedSteps(failing)) {
      expect(textOf(html)).toContain(en(CHAIN_STEP_KEYS[step.id].reason));
      expect(CHAIN_JUMPS[step.id], step.id).not.toBeNull();
    }
    expect(html).toContain('href="/console/capabilities"');
    for (const key of [
      'intelligence.capability.chainJumpModels',
      'intelligence.capability.chainJumpTiers',
      'intelligence.capability.chainJumpOrigin',
      'intelligence.capability.noFastModelLink',
    ] as const) {
      expect(textOf(html), key).toContain(en(key));
    }
    expect(unnamedButtons(html)).toEqual([]);
  });

  it('offers no jump for a gate an administrator cannot change here', () => {
    expect(CHAIN_JUMPS.layer).toBeNull();
    expect(CHAIN_JUMPS.member_reflection).toBeNull();
    expect(CHAIN_JUMPS.member_capability_hints).toBeNull();
    expect(CHAIN_JUMPS.executor).toBeNull();
    const html = renderToStaticMarkup(
      <ChainResult steps={steps({ layer: 'fail' })} failure={null} onGoTab={NOOP} />,
    );
    expect(html).not.toMatch(/<button/);
  });

  it('shows a code it does not know as it is, and keeps the row', () => {
    const odd: ChainStep[] = [{ id: 'origin', state: 'fail', code: 'brand_new_code' }];
    const html = renderToStaticMarkup(<ChainResult steps={odd} failure={null} onGoTab={NOOP} />);
    expect(textOf(html)).toContain(en('intelligence.capability.chainCode', { code: 'brand_new_code' }));
    expect(textOf(html)).toContain(en(CHAIN_STEP_KEYS.origin.reason));
  });

  it('is a polite live region that also carries a failure and the empty prompt', () => {
    const empty = renderToStaticMarkup(<ChainResult steps={null} failure={null} onGoTab={NOOP} />);
    expect(empty).toContain('aria-live="polite"');
    expect(textOf(empty)).toContain(en('intelligence.capability.chainEmpty'));
    const failed = renderToStaticMarkup(<ChainResult steps={null} failure="boom" onGoTab={NOOP} />);
    expect(failed).toMatch(/role="alert"[^>]*>boom/);
  });

  it('has a model select, a tier select and a Check button, or says there is no model', () => {
    const form = renderToStaticMarkup(
      <ChainForm
        models={['claude-sonnet-4', 'gpt-5']}
        modelKey="gpt-5"
        tier="basic"
        isChecking={false}
        onModelKey={NOOP}
        onTier={NOOP}
        onCheck={NOOP}
      />,
    );
    expect(form).toContain('value="gpt-5"');
    expect(textOf(form)).toContain(en('intelligence.capability.chainCheck'));
    expect(unlabelledControls(form)).toEqual([]);
    const busy = renderToStaticMarkup(
      <ChainForm models={['m']} modelKey="m" tier="basic" isChecking onModelKey={NOOP} onTier={NOOP} onCheck={NOOP} />,
    );
    expect(busy).toMatch(/<button[^>]*disabled=""[^>]*aria-busy="true"|<button[^>]*aria-busy="true"[^>]*disabled=""/);
    const none = renderToStaticMarkup(
      <ChainForm models={[]} modelKey="" tier="basic" isChecking={false} onModelKey={NOOP} onTier={NOOP} onCheck={NOOP} />,
    );
    expect(textOf(none)).toContain(en('intelligence.capability.chainNoModels'));
    expect(none).not.toContain('<button');
  });

  it('asks the dry run for the chosen model in a shell-capable request', () => {
    const body = buildChainBody({ modelKey: 'gpt-5', tier: 'premium', locale: 'en' });
    expect(body).toMatchObject({ modelKey: 'gpt-5', tier: 'premium', toolNames: ['Bash'] });
    expect(body.text.length).toBeGreaterThan(0);
    expect(body.askFast).toBeUndefined();
  });

  it('reads the chain defensively: unknown ids dropped, unknown states n/a, codes kept', () => {
    expect(normalizeChain(undefined)).toEqual([]);
    expect(
      normalizeChain([
        { id: 'origin', state: 'fail', code: 'no_origin' },
        { id: 'warp_drive', state: 'pass', code: 'ok' },
        { id: 'breaker', state: 'maybe', code: 7 },
        'junk',
      ]),
    ).toEqual([
      { id: 'origin', state: 'fail', code: 'no_origin' },
      { id: 'breaker', state: 'not_applicable', code: '' },
    ]);
  });
});

const NEED: DryRunIntake = {
  kind: 'need',
  needs: ['ai_image'],
  note: 'Generate a hero image of a cozy cafe.',
  noteRejected: false,
  latencyMs: 812,
  envelope: '<aragon_capabilities v="cap-v2" mode="card">\n[ai_image]\n</aragon_capabilities>',
};

describe('the real fast-model trial', () => {
  it('says it spends one fast-model call, on a button that can be disabled while it runs', () => {
    const idle = renderToStaticMarkup(<AskFastButton canRun isRunning={false} onRun={NOOP} />);
    expect(textOf(idle)).toContain(en('intelligence.capability.askFastRun'));
    expect(textOf(idle)).toContain('This spends one fast-model call');
    expect(idle).not.toContain('disabled=""');
    const running = renderToStaticMarkup(<AskFastButton canRun isRunning onRun={NOOP} />);
    expect(running).toContain('disabled=""');
    expect(running).toContain('aria-busy="true"');
    expect(running).toContain(en('intelligence.capability.askFastRunning'));
    const blocked = renderToStaticMarkup(<AskFastButton canRun={false} isRunning={false} onRun={NOOP} />);
    expect(blocked).toContain('disabled=""');
  });

  it('is part of the dry-run card, whose result region is a polite live region', () => {
    const html = renderToStaticMarkup(<CapabilityDryRun budgetUnits={2000} />);
    expect(html).toContain('data-ask-fast="true"');
    expect(html).toContain('aria-live="polite"');
    expect(unnamedButtons(html)).toEqual([]);
  });

  it('sends askFast and a longer text only for the trial', () => {
    const long = 'x'.repeat(3000);
    const plain = buildDryRunBody({ text: long, hasShell: true, tier: 'basic', locale: 'en' });
    expect(plain.text).toHaveLength(1000);
    expect(plain.askFast).toBeUndefined();
    const trial = buildDryRunBody({ text: long, hasShell: true, tier: 'basic', locale: 'en', askFast: true });
    expect(trial.text).toHaveLength(3000);
    expect(trial.askFast).toBe(true);
    expect(canAskFast(long)).toBe(true);
    expect(canAskFast('x'.repeat(4001))).toBe(false);
    expect(canAskFast('  ')).toBe(false);
  });

  it('shows the verdict, the needs, the clean note, the time and the envelope', () => {
    const html = renderToStaticMarkup(<IntakeResultBlock intake={NEED} />);
    const text = textOf(html);
    expect(html).toContain('data-dry-run-intake="need"');
    expect(text).toContain(en(INTAKE_KIND_KEYS.need));
    expect(text).toContain(NEED.note ?? '');
    expect(text).toContain(en('intelligence.capability.intakeLatency', { ms: 812 }));
    expect(text).toContain('[ai_image]');
    expect(html).toContain('<pre');
  });

  it('replaces a rejected note with the safety sentence and never prints the note', () => {
    const html = renderToStaticMarkup(
      <IntakeResultBlock intake={{ ...NEED, note: null, noteRejected: true }} />,
    );
    expect(html).toContain('data-intake-note="rejected"');
    expect(textOf(html)).toContain(en('intelligence.capability.intakeNoteRejected'));
    expect(zh('intelligence.capability.intakeNoteRejected')).toBe('说明被安全规则丢弃');
  });

  it('says plainly when there is no note, no capability and no envelope', () => {
    const html = renderToStaticMarkup(
      <IntakeResultBlock intake={{ ...NEED, kind: 'none', needs: [], note: null, envelope: null }} />,
    );
    expect(textOf(html)).toContain(en('intelligence.capability.intakeNoteNone'));
    expect(textOf(html)).toContain(en('intelligence.capability.intakeNoEnvelope'));
    expect(textOf(html)).toContain(en(INTAKE_KIND_KEYS.none));
    expect(html).not.toContain('<pre');
  });

  it('has a sentence for every kind the server can return', () => {
    expect(Object.keys(INTAKE_KIND_KEYS).sort()).toEqual([...INTAKE_KINDS].sort());
  });

  it('puts the triage block at the top of a dry-run result only when it was asked for', () => {
    const asked = renderToStaticMarkup(
      <CapabilityDryRunResultView result={dryRunFixture({ intake: NEED })} budgetUnits={2000} />,
    );
    expect(asked).toContain('data-dry-run-intake');
    const plain = renderToStaticMarkup(
      <CapabilityDryRunResultView result={dryRunFixture()} budgetUnits={2000} />,
    );
    expect(plain).not.toContain('data-dry-run-intake');
  });

  it('turns the stable failure codes into human sentences, and falls back to the server wording', () => {
    const t = enTranslator.t;
    const limited = new ApiError('Too many', 429, 'http', { code: 'AGENT_RATE_LIMITED' });
    expect(describeAskFastFailure(t, limited)).toBe(en('intelligence.capability.askFastRateLimited'));
    const noFast = new ApiError('x', 409, 'http', { code: 'AGENT_FAST_UNAVAILABLE' });
    expect(describeAskFastFailure(t, noFast)).toBe(en('intelligence.capability.askFastUnavailable'));
    const byStatus = new ApiError('x', 429, 'http', {});
    expect(describeAskFastFailure(t, byStatus)).toBe(en('intelligence.capability.askFastRateLimited'));
    const odd = new ApiError('Something odd happened', 500, 'http', { code: 'AGENT_NEW_CODE' });
    expect(describeAskFastFailure(t, odd)).toBe('Something odd happened');
    expect(describeAskFastFailure(t, 'nonsense')).toBe(en('intelligence.capability.askFastFailed'));
  });
});

describe('the triage metrics and the intake source', () => {
  function card(snapshot = snapshotFixture()): string {
    return renderToStaticMarkup(
      <CapabilityAdoptionCard snapshot={snapshot} days={7} onDays={NOOP} />,
    );
  }

  it('lists the intake source next to the other sources', () => {
    const html = card(
      snapshotFixture({
        bySource: { lexicon: 5, reflection: 0, gap: 0, sticky: 0, intake: 15, menu: 0 },
      }),
    );
    expect(html).toContain('data-distribution="intake"');
    expect(textOf(html)).toContain(en('intelligence.capability.sourceIntake'));
  });

  it('shows the seven counts, and "not enough data" while fewer than 30 were triaged', () => {
    const html = card(
      snapshotFixture({
        coverage: [rowFixture({ hints: 3 })],
        intake: intakeFixture({ asked: MIN_INTAKE_SAMPLE - 1, hit: 10, p50WaitMs: 800, p95WaitMs: 2100 }),
      }),
    );
    expect(html).toContain('data-intake-metrics="true"');
    for (const key of ['asked', 'hit', 'none', 'timeout', 'late', 'unparsed', 'noteRejected']) {
      expect(html, key).toContain(`data-intake-count="${key}"`);
    }
    expect(html).toContain('data-intake-wait="insufficient"');
    expect(textOf(html)).toContain(en('intelligence.capability.notEnoughData'));
    expect(textOf(html)).not.toContain('p50 800');
  });

  it('shows p50 and p95 once the sample is large enough', () => {
    const html = card(
      snapshotFixture({
        intake: intakeFixture({ asked: MIN_INTAKE_SAMPLE, p50WaitMs: 800, p95WaitMs: 2100 }),
      }),
    );
    expect(html).toContain('data-intake-wait="sample"');
    expect(textOf(html)).toContain(en('intelligence.capability.intakeWaitLine', { p50: 800, p95: 2100 }));
  });

  it('shows no percentile without a wait on record, whatever the count', () => {
    const html = card(snapshotFixture({ intake: intakeFixture({ asked: 500 }) }));
    expect(html).toContain('data-intake-wait="insufficient"');
  });
});

describe('the member activity label', () => {
  const intakeRun = (detail: Record<string, unknown>, status: 'ok' | 'empty' | 'timeout' = 'ok') =>
    runFixture({ kind: 'reflection', status, detail: { mode: 'intake', ...detail } });

  it('words a triage row as "Task triage", never as a review', () => {
    const hit = intakeRun({ outcome: 'hit', needs: ['ai_image'], injected: true });
    expect(isTriageRun(hit)).toBe(true);
    const line = describeRun(enTranslator.t, hit);
    expect(line).toBe('Task triage: Images · injected');
    expect(line).not.toBe(en('agent.activity.lineReviewOk'));
    expect(describeRun(enTranslator.t, intakeRun({ outcome: 'late', needs: ['tts'], late: true }))).toContain('arrived late');
    expect(describeRun(enTranslator.t, intakeRun({ outcome: 'none' }, 'empty'))).toBe(
      'Task triage: judged not needed',
    );
  });

  it('words it in Chinese as 任务分诊', () => {
    const hit = intakeRun({ outcome: 'hit', needs: ['ai_image'] });
    expect(describeRun(zhTranslator.t, hit)).toMatch(/^任务分诊：.+ · 已注入$/);
    expect(zh('agent.capability.triageLate')).toBe('晚到');
    expect(zh('agent.capability.triageNone')).toBe('判定无需');
  });

  it('keeps a timeout or failure of the triage worded as triage', () => {
    const line = describeRun(enTranslator.t, intakeRun({ outcome: 'timeout' }, 'timeout'));
    expect(line).toBe('Task triage: timed out');
    const dropped = runFixture({
      kind: 'reflection',
      status: 'dropped',
      reason: 'expired',
      detail: { mode: 'intake' },
    });
    expect(runTriage(dropped)).toBeNull();
    expect(describeRun(enTranslator.t, dropped)).toContain('Task triage dropped');
  });

  it('leaves ordinary reviews as they were, and does not repeat the needs as chips', () => {
    const review = runFixture({ kind: 'reflection', status: 'ok', detail: { needs: ['tts'] } });
    expect(isTriageRun(review)).toBe(false);
    expect(describeRun(enTranslator.t, review)).toBe(en('agent.activity.lineReviewOk'));
    expect(runCapabilityNeeds(review)).toEqual(['tts']);
    const triage = intakeRun({ outcome: 'hit', needs: ['tts'] });
    expect(runCapabilityNeeds(triage)).toEqual([]);
    const html = renderToStaticMarkup(<ActivityRow run={triage} />);
    expect(html).not.toContain('data-capability-needs');
    expect(textOf(html)).toContain('Task triage: Speech · injected');
  });

  it('has a sentence for every outcome the server records', () => {
    expect(Object.keys(TRIAGE_OUTCOME_KEYS).sort()).toEqual(
      ['failed', 'hit', 'late', 'none', 'timeout', 'unparsed'],
    );
    for (const key of Object.values(TRIAGE_OUTCOME_KEYS)) expect(key in enTree).toBe(true);
  });

  it('adds the triage sentence to the hints row copy and a note to the preview', () => {
    expect(en('agent.capability.hint')).toContain('the router also judges that');
    expect(zh('agent.capability.hint')).toContain(
      '当你的请求不明确提到画图 / 配音，但任务显然需要时，路由站也会判断并提醒（需要已开启反思）。',
    );
    const html = renderToStaticMarkup(<PreviewTab models={['claude-sonnet-4']} />);
    expect(html).toContain('data-testid="preview-triage-note"');
    expect(textOf(html)).toContain(en('agent.capability.previewNoTriage'));
    expect(zh('agent.capability.previewNoTriage')).toBe('预览不模拟分诊：任务是否被判定需要某项能力，取决于快速模型。');
  });
});

describe('bilingual parity of the new copy', () => {
  const keys = [
    ...Object.keys(CHAIN_STEP_KEYS).flatMap((id) => {
      const step = CHAIN_STEP_KEYS[id as keyof typeof CHAIN_STEP_KEYS];
      return [step.label, step.reason];
    }),
    ...Object.values(CHAIN_STATE_KEYS),
    ...Object.values(INTAKE_KIND_KEYS),
    ...Object.values(TRIAGE_OUTCOME_KEYS),
    ...Object.values(CHAIN_JUMPS).flatMap((jump) => (jump === null ? [] : [jump.label])),
  ];

  it('covers every gate with a label, a reason and a jump entry', () => {
    expect(Object.keys(CHAIN_STEP_KEYS).sort()).toEqual([...CHAIN_STEP_IDS].sort());
    expect(Object.keys(CHAIN_JUMPS).sort()).toEqual([...CHAIN_STEP_IDS].sort());
  });

  it('defines every referenced key in both languages with Han characters in Chinese only', () => {
    for (const key of keys) {
      expect(key in enTree, `${key} (en)`).toBe(true);
      expect(key in zhTree, `${key} (zh)`).toBe(true);
      expect(/[一-鿿]/.test(zhTree[key]), key).toBe(true);
      expect(/[一-鿿]/.test(enTree[key]), key).toBe(false);
    }
  });
});
