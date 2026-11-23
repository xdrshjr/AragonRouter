/**
 * The dry-run card (AC-CA-21): the form and its limits, the empty state with its three
 * examples, and the result blocks (hits with rule names, executor, the envelope in a copyable
 * monospace box with its units, and the reasons).
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CapabilityDryRun, DryRunButton } from '@/components/console/intelligence/capability/CapabilityDryRun';
import {
  CapabilityDryRunResultView,
  DryRunExamples,
} from '@/components/console/intelligence/capability/CapabilityDryRunResult';
import { describeReason } from '@/components/console/intelligence/capability/capability-copy';
import {
  DRY_RUN_ASK_FAST_TEXT_MAX,
  DRY_RUN_TEXT_MAX,
} from '@/components/console/intelligence/capability/capability-types';
import { DRY_RUN_EXAMPLES } from '@/components/console/intelligence/capability/capability-view';
import { en, enTranslator, renderZh, zh } from '../support/i18n';
import { dryRunFixture } from './support/capability-fixtures';
import {
  danglingReferences,
  removedFromTabOrder,
  textOf,
  unlabelledControls,
  unnamedButtons,
} from './support/markup';

const NOOP = (): void => undefined;

describe('the form', () => {
  const html = renderToStaticMarkup(<CapabilityDryRun budgetUnits={2000} />);

  it('has a labelled message box limited to the server maximum', () => {
    expect(html).toContain(`maxLength="${DRY_RUN_ASK_FAST_TEXT_MAX}"`);
    expect(textOf(html)).toContain(en('intelligence.capability.dryRunText'));
    expect(textOf(html)).toContain(en('intelligence.capability.dryRunTextHint', { max: DRY_RUN_TEXT_MAX }));
    expect(html).toMatch(/<textarea[^>]*aria-describedby="[^"]+-hint"/);
  });

  it('has the shell checkbox and the tier select, both labelled', () => {
    expect(html).toContain(`aria-label="${en('intelligence.capability.dryRunShell')}"`);
    expect(textOf(html)).toContain(en('intelligence.capability.dryRunTier'));
    for (const tier of ['basic', 'standard', 'premium']) expect(html).toContain(`value="${tier}"`);
    expect(unlabelledControls(html)).toEqual([]);
    expect(danglingReferences(html)).toEqual([]);
  });

  it('keeps the run button disabled while the message is empty', () => {
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>[^<]*Run</);
  });

  it('is reachable by keyboard: native controls, nothing removed from the tab order', () => {
    expect(removedFromTabOrder(html)).toBe(0);
    expect(unnamedButtons(html)).toEqual([]);
    expect(html).toContain('aria-live="polite"');
  });

  it('shows the three examples before any run', () => {
    expect(html).toContain('data-dry-run="examples"');
    expect(html.match(/<button[^>]*class="min-h-10 w-full/g)).toHaveLength(3);
    for (const example of DRY_RUN_EXAMPLES) expect(html).toContain(example.text);
    expect(textOf(html)).toContain(en('intelligence.capability.exampleNegative'));
  });
});

describe('the run button', () => {
  const render = (canRun: boolean, isRunning: boolean): string =>
    renderToStaticMarkup(<DryRunButton canRun={canRun} isRunning={isRunning} onRun={NOOP} />);

  it('is enabled for a usable message', () => {
    const html = render(true, false);
    expect(html).not.toContain('disabled=""');
    expect(html).not.toContain('aria-busy');
  });

  it('is disabled for an unusable message', () => {
    expect(render(false, false)).toContain('disabled=""');
  });

  it('is disabled and busy with a spinner while a run is pending', () => {
    const html = render(true, true);
    expect(html).toContain('disabled=""');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('<svg');
    expect(html).toContain(`aria-label="${en('intelligence.capability.dryRunRunning')}"`);
  });
});

describe('the examples', () => {
  it('are real buttons that fill the box when picked', () => {
    const html = renderToStaticMarkup(<DryRunExamples onPick={NOOP} />);
    expect(html.match(/<button type="button"/g)).toHaveLength(3);
    expect(textOf(html)).toContain(en('intelligence.capability.exampleZh'));
    expect(textOf(html)).toContain(en('intelligence.capability.exampleEn'));
  });
});

describe('the result', () => {
  const render = (patch = {}, budget = 2000): string =>
    renderToStaticMarkup(<CapabilityDryRunResultView result={dryRunFixture(patch)} budgetUnits={budget} />);

  it('lists each hit with the capability and the rule that fired', () => {
    const html = render({
      hits: [
        { id: 'ai_image', rule: 'en.image.make' },
        { id: 'tts', rule: 'en.tts.speak' },
      ],
    });
    expect(html).toContain('data-dry-run="hits"');
    expect(textOf(html)).toContain(`${en('media.cap.aiImage')} en.image.make`);
    expect(textOf(html)).toContain(`${en('media.cap.tts')} en.tts.speak`);
  });

  it('says so when no rule matched', () => {
    const html = render({ hits: [], usable: [], mode: 'none', envelope: null, units: 0, reasons: ['no_intent'] });
    expect(textOf(html)).toContain(en('intelligence.capability.hitsNone'));
    expect(html).toContain('data-dry-run="no-envelope"');
    expect(textOf(html)).toContain(en('intelligence.capability.reasonNoIntent'));
  });

  it('names the executor class and what it means for the client', () => {
    const html = render({ executor: 'get_only' });
    expect(html).toContain('data-dry-run="executor"');
    expect(textOf(html)).toContain(en('intelligence.capability.executorGetOnly'));
    expect(textOf(html)).toContain(en('intelligence.capability.executorGetOnlyHint'));
  });

  it('puts the envelope in a focusable monospace box with a copy button and the units used', () => {
    const html = render({ units: 412 }, 2000);
    expect(html).toMatch(/<pre[^>]*tabindex="0"[^>]*class="mono /);
    expect(html).toContain('select-all');
    expect(html).toContain('&lt;aragon_capabilities v=&quot;cap-v1&quot;');
    expect(textOf(html)).toContain(en('intelligence.capability.unitsOf', { units: 412, budget: 2000 }));
    expect(html).toContain(`aria-label="${en('intelligence.capability.envelopeCopy')}"`);
    expect(html).toContain('min-h-10');
  });

  it('shows the form of the block and lists usable and unmet capabilities', () => {
    const html = render({ mode: 'pointer', usable: ['ai_image'], unmet: ['ai_video', 'tts'] });
    const text = textOf(html);
    expect(text).toContain(en('intelligence.capability.modeLine', { mode: en('intelligence.capability.modePointer') }));
    expect(text).toContain(`${en('intelligence.capability.usableLine')} ${en('media.cap.aiImage')}`);
    expect(text).toContain(
      `${en('intelligence.capability.unmetLine')} ${en('media.cap.aiVideo')}, ${en('media.cap.tts')}`,
    );
  });

  it('turns reason tokens into sentences and shows an unknown token as it is', () => {
    const html = render({ reasons: ['capability_unmet', 'nothing_usable', 'brand_new_reason'] });
    expect(textOf(html)).toContain(en('intelligence.capability.reasonUnmet'));
    expect(textOf(html)).toContain(en('intelligence.capability.reasonNothingUsable'));
    expect(textOf(html)).toContain('brand_new_reason');
    expect(describeReason(enTranslator.t, 'capability_no_executor')).toBe(
      en('intelligence.capability.reasonNoExecutor'),
    );
  });

  it('does not leave an unresolved reference in the markup', () => {
    expect(danglingReferences(render())).toEqual([]);
  });

  it('is written in Chinese on a Chinese screen', () => {
    const html = renderZh(<CapabilityDryRunResultView result={dryRunFixture()} budgetUnits={2000} />);
    expect(html).toContain('命中情况');
    expect(textOf(html)).toContain(zh('intelligence.capability.unitsOf', { units: 412, budget: 2000 }));
  });
});
