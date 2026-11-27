import { describe, expect, it } from 'vitest';
import { composeInjection, type ComposeInput } from '@/lib/agent/inject/compose';
import { renderEnvelope } from '@/lib/agent/inject/blocks';
import { renderInjection } from '@/lib/trace/render';
import { shouldSample, resolveCaptureMode } from '@/lib/trace/limits';

/**
 * AC-4 / AC-10 (spec §5.4, §12.2): the injection panel and the real injection are the same
 * text, by construction.
 *
 * The point of these cases is the `null` side and the byte-identical side - the review called
 * out that a "looks the same" implementation would pass a careless test. Nothing here compares
 * two renderers: `renderInjection()` reads `renderEnvelopeLines()`, and `renderEnvelope()`
 * joins the same lines, so a divergence would mean a bug in one of three structural
 * invariants asserted below.
 */

/** A minimal but realistic budget: enough room for one gene body and one pinned memory. */
const LIMITS = {
  totalUnits: 2000,
  reviewMaxChars: 240,
  memoryUnits: 500,
  geneUnits: 700,
  bodyTopK: 3,
  guidanceUnits: 300,
  capabilityUnits: 0,
  skillUnits: 300,
  skillBodyUnits: 220,
  graphUnits: 0,
};

function baseInput(overrides: Partial<ComposeInput> = {}): ComposeInput {
  return {
    review: null,
    capability: null,
    guidance: [],
    pinned: [],
    related: [],
    genes: [],
    skills: [],
    graph: null,
    notice: null,
    limits: LIMITS,
    ...overrides,
  };
}

describe('renderInjection', () => {
  it('returns null on both sides when there is nothing to inject', () => {
    const composition = composeInjection(baseInput());
    const rendered = renderInjection(composition);
    // The most common branch, and the one the v1 design forgot: no envelope is ever sent.
    expect(composition.text).toBeNull();
    expect(rendered.text).toBeNull();
    expect(rendered.segments).toEqual([]);
  });

  it('is byte-identical to the real envelope, gene body included', () => {
    const composition = composeInjection(
      baseInput({
        genes: [
          {
            id: 'g_1',
            type: 'knowledge',
            name: 'PowerShell 下用 curl.exe',
            trigger: 'when the shell is cmd.exe',
            body: 'Use curl.exe so the quotes survive.\nSecond line of the body.',
            score: 0.82,
          },
        ],
      }),
    );
    const rendered = renderInjection(composition);
    expect(rendered.text).not.toBeNull();
    expect(rendered.text).toBe(composition.text);
    // And the envelope itself is what `renderEnvelope()` would print for the same content.
    expect(rendered.text).toBe(renderEnvelope(composition.content!));
  });

  it('keeps segments and the full text consistent, with abutting ranges', () => {
    const composition = composeInjection(
      baseInput({
        pinned: [{ id: 'm_1', title: '用户偏好中文回复', body: 'Always answer in Chinese.', score: 1 }],
        genes: [
          { id: 'g_1', type: 'skill', name: 'Deploy', trigger: 'deploy', body: 'run the script', score: 0.5 },
          { id: 'g_2', type: 'knowledge', name: 'Preview only', trigger: 'preview', body: '', score: 0.4 },
        ],
        notice: 'a notice',
      }),
    );
    const rendered = renderInjection(composition);
    expect(rendered.text).not.toBeNull();

    // Invariant 2: joining the segments reproduces the text exactly.
    expect(rendered.segments.map((segment) => segment.text).join('\n')).toBe(rendered.text);

    // Invariant 3: the ranges abut, ascend, and cover every character exactly once.
    let cursor = 0;
    for (const segment of rendered.segments) {
      expect(segment.range.start).toBe(cursor);
      expect(segment.range.end).toBe(cursor + segment.text.length);
      cursor = segment.range.end + 1;
    }
    expect(cursor - 1).toBe(rendered.text!.length);
  });

  it('charges the budget units of each placed entity from the same plan', () => {
    const composition = composeInjection(
      baseInput({
        pinned: [{ id: 'm_1', title: 'Title', body: 'Body', score: 1 }],
        genes: [{ id: 'g_1', type: 'skill', name: 'N', trigger: 'T', body: 'B', score: 0.5 }],
      }),
    );
    const rendered = renderInjection(composition);
    const geneSegments = rendered.segments.filter((segment) => segment.kind === 'gene' && segment.refId);
    const planned = composition.plan.genes.find((entry) => entry.id === 'g_1');
    expect(planned).toBeDefined();
    // The gene's units land once - on its head line - so the panel and the activity stream agree.
    const charged = geneSegments.reduce((sum, segment) => sum + segment.units, 0);
    expect(charged).toBe(planned!.units);
  });

  it('reports the placement it was given', () => {
    const composition = composeInjection(baseInput({ notice: 'x' }));
    expect(renderInjection(composition, 'system').placement).toBe('system');
    expect(renderInjection(composition).placement).toBe('tail');
  });

  it('reports "not injected" for a composition that never recorded its content', () => {
    // An older caller / the preview endpoint: no `content`, so there is nothing honest to show.
    const composition = composeInjection(baseInput({ notice: 'x' }));
    const rendered = renderInjection({ text: composition.text, plan: composition.plan });
    expect(rendered.text).toBeNull();
    expect(rendered.segments).toEqual([]);
  });
});

describe('capture sampling (spec RV-10)', () => {
  it('honours the 0 and 100 boundaries without touching the id', () => {
    expect(shouldSample('ff000000000000000000000000000000', 0)).toBe(false);
    expect(shouldSample('ff000000000000000000000000000000', 100)).toBe(true);
    expect(shouldSample('00000000000000000000000000000000', 1)).toBe(true);
  });

  it('samples on the first two hex digits, not on wall-clock time', () => {
    // Bucket 0x00 -> 0 is always kept below 100%, bucket 0xff -> 255 only at (near) 100%.
    expect(shouldSample('00aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 50)).toBe(true);
    expect(shouldSample('ffaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 50)).toBe(false);
    // The idle case for the old `% 100` formula: 255 % 100 = 55, so it used to keep 255 at 60%.
    // Scaling the bucket onto the percentage instead keeps the rate honest.
    expect(shouldSample('ffaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 60)).toBe(false);
    expect(shouldSample('ffaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 100)).toBe(true);
  });

  it('keeps the requested fraction of the id space, so 50% means 50%', () => {
    // The bug this guards: `bucket % 100` over a 0-255 bucket keeps 56 values three times and
    // 44 twice, so "50%" really captured ~66% of requests. Count the whole space instead.
    const keep = (percent: number): number => {
      let kept = 0;
      for (let byte = 0; byte < 256; byte += 1) {
        const id = byte.toString(16).padStart(2, '0').padEnd(32, 'a');
        if (shouldSample(id, percent)) kept += 1;
      }
      return kept;
    };
    expect(keep(50)).toBe(128);
    expect(keep(25)).toBe(64);
    expect(keep(100)).toBe(256);
    expect(keep(0)).toBe(0);
  });

  it('is stable for the same id, which is what makes it reproducible', () => {
    const id = '9f2c4b1d7a8e4f30b6c1d2e3a4b5c6d7';
    const first = shouldSample(id, 37);
    for (let attempt = 0; attempt < 20; attempt += 1) expect(shouldSample(id, 37)).toBe(first);
  });

  it('lets a per-model override win over the global mode', () => {
    expect(resolveCaptureMode('off', 'full')).toBe('off');
    expect(resolveCaptureMode('meta', 'full')).toBe('meta');
    expect(resolveCaptureMode('full', 'meta')).toBe('full');
    // `inherit` and a missing policy both fall through to the global mode.
    expect(resolveCaptureMode('inherit', 'meta')).toBe('meta');
    expect(resolveCaptureMode(null, 'full')).toBe('full');
  });
});
