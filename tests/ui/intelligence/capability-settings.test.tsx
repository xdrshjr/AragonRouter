/**
 * The settings card of the "Capability awareness" tab (AC-CA-21): the switches, the estimate
 * line, the origin box with its detected address and warnings, the fast-model hint, the
 * collapsed advanced section and the save button that only wakes up when something changed.
 * Static renders only; the save path itself is covered where the card calls it
 * (`submitCapabilityPatch` in capability-view.test.ts).
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CapabilitySettingsCard } from '@/components/console/intelligence/capability/CapabilitySettingsCard';
import {
  AdvancedSection,
  OriginSection,
  SourcesSection,
} from '@/components/console/intelligence/capability/CapabilitySettingsParts';
import type { CapabilityWarning } from '@/components/console/intelligence/capability/capability-types';
import { en, renderZh } from '../support/i18n';
import { settingsFixture, snapshotFixture } from './support/capability-fixtures';
import {
  danglingReferences,
  removedFromTabOrder,
  textOf,
  unlabelledControls,
  unnamedButtons,
} from './support/markup';

const NOOP = (): void => undefined;
const SAVE = async (): Promise<null> => null;

function card(
  warnings: CapabilityWarning[] = [],
  settings = settingsFixture(),
  detectedOrigin: string | null = 'https://router.example.com',
): string {
  const snapshot = snapshotFixture({ warnings, detectedOrigin });
  return renderToStaticMarkup(
    <CapabilitySettingsCard
      settings={settings}
      snapshot={snapshot}
      onSave={SAVE}
      onSaved={NOOP}
      onGoToFastModel={NOOP}
      hasFastModel
      fastTimeoutMs={8000}
    />,
  );
}

describe('the switches', () => {
  it('names the master switch and says honestly what it costs', () => {
    const html = card();
    expect(textOf(html)).toContain(en('intelligence.capability.masterLabel'));
    expect(textOf(html)).toContain(en('intelligence.capability.estimate'));
    expect(en('intelligence.capability.estimate')).toContain('300-450');
    expect(html).toContain('role="switch"');
  });

  it('shows the three sources, each with its own explanation', () => {
    const text = textOf(card());
    for (const key of [
      'intelligence.capability.sourceLexicon',
      'intelligence.capability.sourceReflection',
      'intelligence.capability.sourceGap',
      'intelligence.capability.sourceLexiconHint',
      'intelligence.capability.sourceReflectionHint',
      'intelligence.capability.sourceGapHint',
    ] as const) {
      expect(text, key).toContain(en(key));
    }
  });

  it('reflects the stored values in aria-checked', () => {
    const on = card([], settingsFixture({ enabled: true, sources: { lexicon: true, reflection: false, gap: true, intake: true } }));
    const checked = [...on.matchAll(/aria-checked="(true|false)"/g)].map((match) => match[1]);
    expect(checked.slice(0, 4)).toEqual(['true', 'true', 'false', 'true']);
  });

  it('gives every switch a name, a description link that resolves and a touch-sized row', () => {
    const html = card();
    expect(danglingReferences(html)).toEqual([]);
    expect(unnamedButtons(html)).toEqual([]);
    expect(unlabelledControls(html)).toEqual([]);
    expect(removedFromTabOrder(html)).toBe(0);
    expect(html).toContain('min-h-10');
  });
});

describe('the fast-model hint', () => {
  it('appears next to fast-model reflection when no fast model is set, and links to its tab', () => {
    const html = card(['no_fast_model']);
    expect(html).toContain('data-capability-hint="no_fast_model"');
    expect(textOf(html)).toContain(en('intelligence.capability.noFastModelHint'));
    expect(textOf(html)).toContain(en('intelligence.capability.noFastModelLink'));
    expect(html.indexOf('no_fast_model')).toBeGreaterThan(
      html.indexOf(en('intelligence.capability.sourceReflection')),
    );
  });

  it('is absent when a fast model exists', () => {
    expect(card()).not.toContain('data-capability-hint');
  });

  it('is rendered by the sources section on its own as a real button', () => {
    const html = renderToStaticMarkup(
      <SourcesSection
        draft={settingsFixture()}
        change={NOOP}
        warnings={['no_fast_model']}
        onGoToFastModel={NOOP}
      />,
    );
    expect(html).toMatch(/<button[^>]*>[^<]*Open the Fast model tab/);
  });
});

describe('the public origin', () => {
  it('shows what was detected and no warning for a clean https address', () => {
    const html = card();
    expect(textOf(html)).toContain(
      en('intelligence.capability.detected', { origin: 'https://router.example.com' }),
    );
    expect(html).not.toContain('data-capability-notice');
  });

  it('says so when nothing could be detected', () => {
    expect(textOf(card([], settingsFixture(), null))).toContain(
      en('intelligence.capability.detectedNone'),
    );
  });

  it('warns about plain http in a status region', () => {
    const html = card(['origin_http']);
    expect(html).toContain('data-capability-notice="origin_http"');
    expect(html).toMatch(/role="status"[^>]*data-capability-notice="origin_http"/);
    expect(textOf(html)).toContain(en('intelligence.capability.warnOriginHttp'));
  });

  it('warns about a loopback address in a status region', () => {
    const html = card(['origin_loopback']);
    expect(html).toContain('data-capability-notice="origin_loopback"');
    expect(textOf(html)).toContain(en('intelligence.capability.warnOriginLoopback'));
  });

  it('flags an address the server would not keep, with an alert wired to the box', () => {
    const html = card([], settingsFixture({ publicOrigin: 'https://router.example.com/api' }));
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('role="alert"');
    expect(textOf(html)).toContain(en('intelligence.capability.originInvalid'));
    expect(danglingReferences(html)).toEqual([]);
  });

  it('describes the origin box by its hint', () => {
    const html = renderToStaticMarkup(
      <OriginSection draft={settingsFixture()} change={NOOP} detectedOrigin={null} warnings={[]} />,
    );
    expect(html).toMatch(/<input[^>]*aria-describedby="[^"]+-hint"/);
    expect(danglingReferences(html)).toEqual([]);
  });
});

describe('exclude and advanced', () => {
  it('lists all six capabilities as named checkboxes, ticking the excluded ones', () => {
    const html = card([], settingsFixture({ exclude: ['tts'] }));
    expect(html.match(/type="checkbox"/g)).toHaveLength(6);
    expect(html).toContain(`aria-label="${en('media.cap.tts')}"`);
    expect(html).toMatch(/<fieldset[^>]*aria-describedby/);
    const ticked = [...html.matchAll(/<input[^>]*type="checkbox"[^>]*>/g)].filter((m) =>
      m[0].includes('checked=""'),
    );
    expect(ticked).toHaveLength(1);
  });

  it('keeps the advanced controls in a collapsed section with a focusable summary', () => {
    const html = card();
    expect(html).toMatch(/<details[^>]*>\s*<summary/);
    expect(html).not.toMatch(/<details[^>]*\sopen/);
    expect(html).toContain('focus-visible:outline-brand');
    for (const key of [
      'intelligence.capability.budgetLabel',
      'intelligence.capability.maxCardsLabel',
      'intelligence.capability.stickyLabel',
      'intelligence.capability.compactLabel',
      'intelligence.capability.pointerLabel',
    ] as const) {
      expect(textOf(html), key).toContain(en(key));
    }
  });

  it('shows the server ranges next to the number boxes', () => {
    const html = renderToStaticMarkup(<AdvancedSection draft={settingsFixture()} change={NOOP} />);
    expect(textOf(html)).toContain(en('intelligence.advanced.rangeHint', { min: 400, max: 4000 }));
    expect(textOf(html)).toContain(en('intelligence.advanced.rangeHint', { min: 1, max: 3 }));
    expect(textOf(html)).toContain(en('intelligence.advanced.rangeHint', { min: 0, max: 8 }));
    expect(textOf(html)).toContain(en('intelligence.advanced.rangeHint', { min: 60, max: 3600 }));
  });
});

describe('the save button', () => {
  it('starts disabled with the revert button, and no unsaved note', () => {
    const html = card();
    const save = html.match(/<button[^>]*>[^<]*(?:<[^>]+>)*\s*Save changes/);
    expect(save?.[0]).toContain('disabled');
    expect(html).not.toContain(en('intelligence.common.unsaved'));
  });

  it('is labelled in Chinese too', () => {
    const html = renderZh(
      <CapabilitySettingsCard
        settings={settingsFixture()}
        snapshot={snapshotFixture({ warnings: ['origin_http'] })}
        onSave={SAVE}
        onSaved={NOOP}
        onGoToFastModel={NOOP}
        hasFastModel
        fastTimeoutMs={8000}
      />,
    );
    expect(html).toContain('保存更改');
    expect(html).toContain('明文 HTTP');
  });
});
