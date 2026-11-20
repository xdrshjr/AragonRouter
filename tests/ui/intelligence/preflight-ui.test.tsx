/**
 * Static renders of the preflight pieces: the cost note beside the mode switch, the overview
 * chip and the member preview line (AC-64: preflight is unlocked and explained honestly).
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PreviewTab } from '@/components/console/agent/PreviewTab';
import { PreflightNote } from '@/components/console/intelligence/FastModelTab';
import { PreflightChip } from '@/components/console/intelligence/PreflightChip';
import type { AgentStats } from '@/components/console/intelligence/intelligence-types';
import { intelligence as enIntelligence } from '@/i18n/messages/en/intelligence';
import { intelligence as zhIntelligence } from '@/i18n/messages/zh-CN/intelligence';
import { en, zh } from '../support/i18n';

function statsWith(preflight: AgentStats['preflight']): AgentStats {
  return {
    series: [],
    totals: { injected: 0, reviews: 0, advice: 0, learned: 0, failures: 0 },
    tokens: { input: 0, output: 0 },
    byModel: [],
    bySkip: [],
    bySkipSince: null,
    droppedBookkeeping: 0,
    advice: { helpful: 0, noise: 0, unrated: 0 },
    preflight,
    compat: { suspects: [], unknownTags: [], since: null },
    enabledModels: [],
  } as unknown as AgentStats;
}

describe('preflight note', () => {
  it('states the cost in the limit the administrator chose, as a neutral warning', () => {
    const html = renderToStaticMarkup(<PreflightNote seconds={2.5} limitMs={2500} testedMs={900} />);
    expect(html).toContain(en('intelligence.review.preflightNote', { seconds: 2.5 }));
    expect(html).toContain('role="note"');
    expect(html).not.toContain(en('intelligence.review.preflightSlow', { latency: '900 ms', seconds: 2.5 }));
  });

  it('turns red and names the measured latency when the last test was slower than the limit', () => {
    const html = renderToStaticMarkup(<PreflightNote seconds={2.5} limitMs={2500} testedMs={3200} />);
    expect(html).toContain('3.20 s');
    expect(html).toContain('--danger-soft');
  });

  it('has no "coming soon" copy left in either language', () => {
    expect(Object.keys(enIntelligence)).not.toContain('intelligence.review.modePreflightSoon');
    expect(Object.keys(zhIntelligence)).not.toContain('intelligence.review.modePreflightSoon');
    expect(zh('intelligence.review.preflightNote', { seconds: 3 })).toContain('3');
  });
});

describe('preflight chip', () => {
  it('stays hidden until preflight is on or has been used', () => {
    const empty = statsWith({ count: 0, timeouts: 0, p50Ms: null, p95Ms: null });
    expect(renderToStaticMarkup(<PreflightChip stats={empty} isActive={false} />)).toBe('');
    expect(renderToStaticMarkup(<PreflightChip stats={null} isActive />)).toBe('');
    expect(renderToStaticMarkup(<PreflightChip stats={empty} isActive />)).toContain(
      en('intelligence.overview.preflightNone'),
    );
  });

  it('shows p50 / p95 and the timeout count', () => {
    const stats = statsWith({ count: 42, timeouts: 3, p50Ms: 640, p95Ms: 2100 });
    const html = renderToStaticMarkup(<PreflightChip stats={stats} isActive />);
    expect(html).toContain('640 ms');
    expect(html).toContain('2.10 s');
    expect(html).toContain('42 waits, 3 timed out');
  });
});

describe('member preview', () => {
  it('says preflight cannot be previewed only when the administrator chose it', () => {
    const on = renderToStaticMarkup(<PreviewTab models={['m']} reflectionMode="preflight" />);
    const off = renderToStaticMarkup(<PreviewTab models={['m']} reflectionMode="after" />);
    expect(on).toContain('data-testid="preview-preflight-note"');
    expect(off).not.toContain('preview-preflight-note');
  });
});
