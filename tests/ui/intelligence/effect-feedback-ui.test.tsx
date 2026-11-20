/**
 * Effect measurement and advice feedback on the console side (AC-74..77): the clients' wire
 * shapes, the readers that tolerate drift, and static renders of the card, the verdict
 * sentences, the rating buttons and the member disclosure.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActivityRow } from '@/components/console/agent/ActivityRow';
import { AdviceRating } from '@/components/console/agent/AdviceRating';
import { OverviewTab as MemberOverview } from '@/components/console/agent/OverviewTab';
import { getAgentEffect, rateAgentAdvice } from '@/components/console/api';
import { normalizeEffect } from '@/components/console/api/intelligence-effect';
import { EffectCard, EffectResult, formatPoints } from '@/components/console/intelligence/EffectCard';
import { helpfulPercent } from '@/components/console/intelligence/intelligence-view';
import { en, renderZh } from '../support/i18n';
import { overviewFixture, runFixture } from '../agent/support/fixtures';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface Seen {
  url: string;
  method: string;
  body: unknown;
}

function stubFetch(body: unknown = { data: {} }): Seen[] {
  const seen: Seen[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const raw = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
      seen.push({ url, method: init?.method ?? 'GET', body: raw });
      return json(body);
    }),
  );
  return seen;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const ARM = { requests: 50, conversations: 40, toolResults: 400, toolErrors: 20, repeatCalls: 5 };
const NOOP = (): undefined => undefined;

function wire(verdict: string): unknown {
  return {
    days: 14,
    model: 'claude-x',
    fastTokens: 40_000,
    tokensPerAvoidedFailure: verdict === 'better' ? 800 : null,
    holdoutPercent: 10,
    comparison: {
      treated: ARM,
      holdout: { ...ARM, toolErrors: 40 },
      errorRate: {
        treated: 0.05,
        holdout: 0.1,
        diff: verdict === 'worse' ? -0.05 : 0.05,
        low: 0.02,
        high: 0.08,
      },
      repeatRate: { treated: 0.1, holdout: 0.2, diff: 0.1, low: null, high: null },
      verdict,
    },
  };
}

function resultOf(verdict: string): string {
  return renderToStaticMarkup(<EffectResult view={normalizeEffect(wire(verdict))} onGoTab={NOOP} />);
}

describe('effect client', () => {
  it('asks for the window and the model, and reads the comparison', async () => {
    const seen = stubFetch({ data: wire('better') });
    const view = await getAgentEffect(14, 'claude-x');
    expect(seen[0]?.url).toBe('/api/admin/agent/effect?days=14&model=claude-x');
    expect(view.verdict).toBe('better');
    expect(view.errorRate.diff).toBeCloseTo(0.05);
    expect(view.tokensPerAvoidedFailure).toBe(800);
    await getAgentEffect(7, null);
    expect(seen[1]?.url).toBe('/api/admin/agent/effect?days=7');
  });

  it('falls back to insufficient and empty arms when the payload drifted', () => {
    const view = normalizeEffect({ comparison: { verdict: 'amazing', errorRate: { diff: 'x' } } });
    expect(view.verdict).toBe('insufficient');
    expect(view.treated.toolResults).toBe(0);
    expect(view.errorRate.diff).toBeNull();
    expect(view.holdoutPercent).toBe(0);
  });
});

describe('advice rating client', () => {
  it('posts the verdict (null withdraws) and returns the updated row', async () => {
    const row = { id: 'r 1', kind: 'reflection', status: 'advice', feedback: 'noise' };
    const seen = stubFetch({ data: { run: row } });
    const run = await rateAgentAdvice('r 1', 'noise');
    expect(seen[0]).toMatchObject({ url: '/api/me/agent/runs/r%201/feedback', method: 'POST' });
    expect(seen[0]?.body).toEqual({ verdict: 'noise' });
    expect(run.feedback).toBe('noise');
    await rateAgentAdvice('r 1', null);
    expect(seen[1]?.body).toEqual({ verdict: null });
  });
});

describe('the rating buttons', () => {
  it('are a labelled toggle pair whose pressed state follows the rating', () => {
    const run = runFixture({ kind: 'reflection', status: 'advice', feedback: 'helpful' });
    const html = renderToStaticMarkup(<AdviceRating run={run} />);
    expect(html).toContain(`aria-label="${en('agent.activity.rateHelpful')}"`);
    expect(html).toContain(`aria-label="${en('agent.activity.rateNoise')}"`);
    expect(html).toMatch(/aria-pressed="true"[^>]*aria-label="This advice was helpful"/);
    expect(html).toMatch(/aria-pressed="false"[^>]*aria-label="This advice was noise"/);
    expect(html).toContain('h-10 w-10');
    expect(html).toContain('role="group"');
  });

  it('appear only on a reflection row that produced advice', () => {
    const advice = runFixture({
      kind: 'reflection',
      status: 'advice',
      detail: { advice: 'run the failing test again' },
    });
    expect(renderToStaticMarkup(<ActivityRow run={advice} />)).toContain('aria-pressed');
    const plain = runFixture({ kind: 'inject', status: 'ok' });
    expect(renderToStaticMarkup(<ActivityRow run={plain} />)).not.toContain('aria-pressed');
    const empty = runFixture({ kind: 'reflection', status: 'empty' });
    expect(renderToStaticMarkup(<ActivityRow run={empty} />)).not.toContain('aria-pressed');
  });

  it('speak Chinese', () => {
    const html = renderZh(<AdviceRating run={runFixture({ kind: 'reflection', status: 'advice' })} />);
    expect(html).toContain('这条建议有帮助');
    expect(html).toContain('这条建议是噪音');
  });
});

describe('the effect card', () => {
  it('only explains and offers the switch while the control group is off', () => {
    const html = renderToStaticMarkup(<EffectCard holdoutPercent={0} models={['m']} onGoTab={NOOP} />);
    expect(html).toContain(en('intelligence.effect.off'));
    expect(html).not.toContain('<select');
  });

  it('shows the filters once a control group exists', () => {
    const html = renderToStaticMarkup(<EffectCard holdoutPercent={10} models={['m']} onGoTab={NOOP} />);
    expect(html).toContain(`aria-label="${en('intelligence.effect.model')}"`);
    expect(html).toContain(en('intelligence.effect.days', { days: 7 }));
    expect(html).toContain(en('intelligence.effect.days', { days: 30 }));
  });

  it('words each verdict, with the cost line only when it helped', () => {
    const better = resultOf('better');
    expect(better).toContain('5.0 points lower');
    expect(better).toContain('800');
    expect(better).toContain('aria-live="polite"');
    const worse = resultOf('worse');
    expect(worse).toContain('5.0 points higher');
    expect(worse).not.toContain('per tool failure avoided');
    expect(resultOf('no_difference')).toContain('No clear difference');
  });

  it('shows collection progress while there is too little data', () => {
    const html = resultOf('insufficient');
    expect(html).toContain(en('intelligence.effect.insufficient'));
    expect(html).toContain('of 300 tool results');
    expect(html).toContain('role="progressbar"');
  });

  it('renders the verdict in Chinese', () => {
    const html = renderZh(<EffectResult view={normalizeEffect(wire('better'))} onGoTab={NOOP} />);
    expect(html).toContain('开启反思的会话工具失败率低');
  });

  it('formats points without a sign', () => {
    expect(formatPoints(-0.0512)).toBe('5.1');
    expect(formatPoints(null)).toBe('—');
  });
});

describe('helpful share', () => {
  it('stays unknown below ten ratings and rounds above', () => {
    expect(helpfulPercent({ helpful: 5, noise: 4, unrated: 90 })).toBeNull();
    expect(helpfulPercent({ helpful: 7, noise: 3, unrated: 0 })).toBe(70);
    expect(helpfulPercent({ helpful: 2, noise: 9, unrated: 0 })).toBe(18);
  });
});

describe('the member disclosure', () => {
  const overview = (control: boolean) => ({
    data: overviewFixture({ reflectionControlGroup: control }),
    loading: false,
    fetching: false,
    error: null,
    refresh: NOOP,
  });

  it('is shown only while a control group exists', () => {
    const on = renderToStaticMarkup(<MemberOverview overview={overview(true)} onOpenTab={NOOP} />);
    expect(on).toContain(en('agent.overview.controlGroup'));
    const off = renderToStaticMarkup(<MemberOverview overview={overview(false)} onOpenTab={NOOP} />);
    expect(off).not.toContain(en('agent.overview.controlGroup'));
  });
});
