/**
 * Capability hints on the member page (AC-CA-21): the switch row and the reasons that grey it
 * out, the preview's "simulate tools" control and its request body, the highlighted
 * `<aragon_capabilities>` section with the placeholder-pass note, and the two activity labels.
 * Also the readers of the new wire fields, fed with malformed input.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { normalizePrefs, normalizePreview, previewCapability } from '@/components/console/api/agent-shapes';
import { ActivityRow } from '@/components/console/agent/ActivityRow';
import { CapabilityHintsRow } from '@/components/console/agent/CapabilityHintsRow';
import { PreviewResult } from '@/components/console/agent/PreviewResult';
import { PreviewTab } from '@/components/console/agent/PreviewTab';
import { SettingsTab } from '@/components/console/agent/SettingsTab';
import {
  applyPrefsPatch,
  buildPreviewRequest,
  capabilityHintsBlock,
  runCapabilityHint,
  runCapabilityNeeds,
  splitPreviewBlock,
} from '@/components/console/agent/agent-view';
import type { PrefsController } from '@/components/console/agent/use-agent-query';
import { en, renderZh } from '../support/i18n';
import { danglingReferences, textOf } from '../intelligence/support/markup';
import { prefsFixture, previewFixture, runFixture } from './support/fixtures';

const NOOP = (): void => undefined;

const CAPABILITY_BLOCK = [
  '<aragon_agent v="v1">',
  '<aragon_capabilities v="cap-v1" mode="card">',
  'image generation: POST https://router.example.com/api/v1/images/generations',
  'Auth: Authorization: Bearer arp1.preview',
  '</aragon_capabilities>',
  '</aragon_agent>',
].join('\n');

function row(prefs = prefsFixture(), pending = false): string {
  return renderToStaticMarkup(<CapabilityHintsRow prefs={prefs} pending={pending} onChange={NOOP} />);
}

describe('the capability hints row', () => {
  it('is an enabled, named switch with an explanation when nothing stands in the way', () => {
    const html = row();
    expect(html).toContain('data-capability-hints="available"');
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
    expect(html).not.toContain('disabled=""');
    expect(textOf(html)).toContain(en('agent.capability.title'));
    expect(textOf(html)).toContain(en('agent.capability.hint'));
    expect(danglingReferences(html)).toEqual([]);
  });

  it('shows the stored value, off included', () => {
    expect(row(prefsFixture({ capabilityHints: false }))).toContain('aria-checked="false"');
  });

  it.each([
    ['the master switch is off', { masterOn: false }, 'agent.capability.blockedMaster'],
    ['the whole layer is off', { layerOn: false }, 'agent.capability.blockedMaster'],
    ['the member turned their Agent off', { enabled: false }, 'agent.capability.blockedMember'],
    ['the member turned reviews off', { reflection: false }, 'agent.capability.blockedReflection'],
  ] as const)('is greyed out and says why when %s', (_name, patch, key) => {
    const html = row(prefsFixture(patch));
    expect(html).toContain('data-capability-hints="blocked"');
    expect(html).toContain('disabled=""');
    expect(textOf(html)).toContain(en(key));
    const describedBy = html.match(/aria-describedby="([^"]+)"/)?.[1] ?? '';
    expect(describedBy.split(' ')).toHaveLength(2);
    expect(danglingReferences(html)).toEqual([]);
  });

  it('names "needs reviews" as the reason when reflection is the only thing off', () => {
    expect(en('agent.capability.blockedReflection')).toContain('Reviews');
    expect(capabilityHintsBlock(prefsFixture({ reflection: false }))).toBe('reflection');
    expect(capabilityHintsBlock(prefsFixture({ reflection: false, masterOn: false }))).toBe('master');
    expect(capabilityHintsBlock(prefsFixture())).toBeNull();
  });

  it('shows a pending switch as disabled while the write is in flight', () => {
    expect(row(prefsFixture(), true)).toContain('disabled=""');
  });

  it('is rendered inside the settings tab, under the use switches', () => {
    const controller: PrefsController = {
      prefs: prefsFixture({ reflection: false }),
      loading: false,
      error: null,
      pending: new Set(),
      reload: NOOP,
      update: async () => true,
    };
    const html = renderToStaticMarkup(<SettingsTab controller={controller} onErased={NOOP} />);
    expect(html).toContain('data-capability-hints="blocked"');
    expect(html.indexOf('data-capability-hints')).toBeGreaterThan(html.indexOf(en('agent.settings.useMemory')));
    expect(html.indexOf('data-capability-hints')).toBeLessThan(html.indexOf(en('agent.settings.learningTitle')));
  });

  it('is written in Chinese on a Chinese screen', () => {
    const html = renderZh(
      <CapabilityHintsRow prefs={prefsFixture({ reflection: false })} pending={false} onChange={NOOP} />,
    );
    expect(html).toContain('能力提示');
    expect(html).toContain('需要先开启');
  });
});

describe('the prefs readers', () => {
  it('reads the switch, defaulting to on for a server that does not send it', () => {
    expect(normalizePrefs({ capabilityHints: false }).capabilityHints).toBe(false);
    expect(normalizePrefs({}).capabilityHints).toBe(true);
    expect(normalizePrefs({ capabilityHints: 'no' }).capabilityHints).toBe(true);
    expect(normalizePrefs(null).capabilityHints).toBe(true);
  });

  it('applies the switch optimistically without touching the rest', () => {
    const before = prefsFixture();
    const after = applyPrefsPatch(before, { capabilityHints: false });
    expect(after.capabilityHints).toBe(false);
    expect({ ...after, capabilityHints: true }).toEqual(before);
    expect(applyPrefsPatch(before, { reflection: false }).capabilityHints).toBe(true);
  });
});

describe('the preview request', () => {
  const base = { model: 'claude-sonnet-4', message: 'draw a cat', conversation: [], hasShell: false };

  it('sends toolNames ["Bash"] when the simulated client has a shell tool, and none otherwise', () => {
    expect(buildPreviewRequest({ ...base, hasShell: true }).toolNames).toEqual(['Bash']);
    expect(buildPreviewRequest(base)).toEqual({ model: 'claude-sonnet-4', message: 'draw a cat' });
    expect('toolNames' in buildPreviewRequest(base)).toBe(false);
  });

  it('keeps the earlier messages the box already sent, dropping empty ones', () => {
    const request = buildPreviewRequest({
      ...base,
      hasShell: true,
      conversation: [
        { role: 'user', text: 'hello' },
        { role: 'assistant', text: '   ' },
      ],
    });
    expect(request).toEqual({
      model: 'claude-sonnet-4',
      message: 'draw a cat',
      conversation: [{ role: 'user', text: 'hello' }],
      toolNames: ['Bash'],
    });
  });
});

describe('the preview tab', () => {
  it('offers a "has a shell tool" checkbox, unticked, with its explanation', () => {
    const html = renderToStaticMarkup(<PreviewTab models={['claude-sonnet-4']} />);
    expect(html).toContain('<legend');
    expect(textOf(html)).toContain(en('agent.capability.simulateTitle'));
    expect(html).toContain(`aria-label="${en('agent.capability.simulateShell')}"`);
    expect(html).toMatch(/type="checkbox"[^>]*aria-describedby="[^"]+-hint"/);
    expect(html).not.toMatch(/type="checkbox"[^>]*checked=""/);
    expect(textOf(html)).toContain(en('agent.capability.simulateHint'));
    expect(danglingReferences(html)).toEqual([]);
  });
});

describe('the preview result', () => {
  const withCapability = previewFixture({
    block: CAPABILITY_BLOCK,
    manifest: {
      guidance: [],
      genes: [],
      memories: [],
      capability: { ids: ['ai_image', 'tts'], mode: 'card', units: 412 },
      skills: [],
      units: 412,
      budgetUnits: 3200,
    },
    degraded: [{ id: 'video_search', kind: 'capability', reason: 'budget' }],
  });

  it('finds the capability section in the envelope', () => {
    const kinds = splitPreviewBlock(CAPABILITY_BLOCK).map((segment) => segment.kind);
    expect(kinds).toContain('capability');
  });

  it('highlights it, labels it and says the pass is a placeholder', () => {
    const html = renderToStaticMarkup(<PreviewResult result={withCapability} />);
    const segment = html.match(/data-segment="capability"[\s\S]*?<\/div>/)?.[0] ?? '';
    expect(segment).toContain('border-brand bg-');
    expect(segment).toContain('data-capability-pass-note="true"');
    expect(textOf(segment)).toContain(en('agent.capability.segment'));
    expect(textOf(segment)).toContain(en('agent.capability.passPlaceholder'));
    expect(en('agent.capability.passPlaceholder')).toContain('placeholder');
    expect(segment).toContain('Bearer arp1.preview');
  });

  it('does not highlight or annotate any other section', () => {
    const html = renderToStaticMarkup(<PreviewResult result={previewFixture()} />);
    expect(html).not.toContain('data-capability-pass-note');
    expect(html).not.toContain('data-preview-capability');
  });

  it('summarises what was placed: names, form and units', () => {
    const html = renderToStaticMarkup(<PreviewResult result={withCapability} />);
    expect(textOf(html)).toContain(
      en('agent.capability.manifestLine', {
        names: `${en('media.cap.aiImage')}, ${en('media.cap.tts')}`,
        mode: en('agent.capability.modeCard'),
        units: 412,
      }),
    );
  });

  it('names a degraded capability entry like the other kinds', () => {
    const html = renderToStaticMarkup(<PreviewResult result={withCapability} />);
    expect(textOf(html)).toContain(en('agent.capability.kind'));
  });
});

describe('the preview readers', () => {
  it('reads the manifest entry, and "nothing" for anything malformed', () => {
    expect(previewCapability({ ids: ['ai_image', 4], mode: 'pointer', units: 90 })).toEqual({
      ids: ['ai_image'],
      mode: 'pointer',
      units: 90,
    });
    for (const raw of [undefined, null, 'card', [], {}, { mode: 'banner', ids: [] }]) {
      expect(previewCapability(raw)).toBeNull();
    }
  });

  it('carries the capability manifest and a capability degraded entry through the preview reader', () => {
    const preview = normalizePreview({
      manifest: { capability: { ids: ['tts'], mode: 'continue', units: 30 } },
      degraded: [{ id: 'x', kind: 'capability', reason: 'budget' }, { id: 'y', kind: 'nope', reason: 'budget' }],
    });
    expect(preview.manifest.capability).toEqual({ ids: ['tts'], mode: 'continue', units: 30 });
    expect(preview.degraded.map((entry) => entry.kind)).toEqual(['capability', 'gene']);
    expect(normalizePreview({}).manifest.capability).toBeNull();
  });
});

describe('the activity labels', () => {
  const inject = runFixture({
    detail: { genes: [], memory: [], capability: { ids: ['ai_image'], sources: ['lexicon'], mode: 'card', units: 400 } },
  });
  const reflection = runFixture({
    kind: 'reflection',
    status: 'ok',
    detail: { needs: ['ai_image', 'tts'], invalidNeeds: 1 },
  });
  const renderRow = (run = inject): string => renderToStaticMarkup(<ul><ActivityRow run={run} /></ul>);

  it('labels an inject row with the capability and where the hint came from', () => {
    const html = renderRow();
    expect(html).toContain('data-capability-hint="true"');
    expect(textOf(html)).toContain(
      en('agent.capability.runHint', { names: en('media.cap.aiImage'), sources: en('agent.capability.sourceLexicon') }),
    );
  });

  it('joins several capabilities and lists each source once', () => {
    const run = runFixture({
      detail: { capability: { ids: ['ai_image', 'tts'], sources: ['lexicon', 'lexicon', 'reflection'] } },
    });
    expect(textOf(renderRow(run))).toContain(
      en('agent.capability.runHint', {
        names: `${en('media.cap.aiImage')}, ${en('media.cap.tts')}`,
        sources: `${en('agent.capability.sourceLexicon')}, ${en('agent.capability.sourceReflection')}`,
      }),
    );
  });

  it('shows a need chip per capability id on a reflection row, with the id in monospace', () => {
    const html = renderRow(reflection);
    expect(html).toContain('data-capability-needs="true"');
    expect(textOf(html)).toContain(en('agent.capability.needChip', { id: 'ai_image' }));
    expect(textOf(html)).toContain(en('agent.capability.needChip', { id: 'tts' }));
    expect(html).toContain('mono');
  });

  it('shows nothing extra on rows that carry no capability detail, or detail of the wrong shape', () => {
    for (const run of [
      runFixture(),
      runFixture({ detail: { capability: 'x' } }),
      runFixture({ detail: { capability: { ids: [] } } }),
      runFixture({ kind: 'learn', detail: { needs: ['tts'] } }),
      runFixture({ kind: 'reflection', detail: { needs: 'tts' } }),
    ]) {
      const html = renderRow(run);
      expect(html).not.toContain('data-capability-hint');
      expect(html).not.toContain('data-capability-needs');
    }
    expect(runCapabilityHint(runFixture({ detail: { capability: { ids: ['tts'] } } }))).toEqual({
      ids: ['tts'],
      sources: [],
    });
    expect(runCapabilityNeeds(reflection)).toEqual(['ai_image', 'tts']);
  });
});
