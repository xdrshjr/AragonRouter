/**
 * The compatibility pieces of the Intelligence console (spec P2-6, AC-67..69): the wire
 * readers, the pure helpers, and static renders of the probe panel, the compat card, the batch
 * bar and the placement badges. There is no DOM here, so interactions are covered by the
 * server-side probe tests; these pin what is shown and how it is named.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { listAgentProbes, putAgentModel, runAgentProbe } from '@/components/console/api';
import {
  normalizeModelRow,
  normalizeProbeReport,
  normalizeStats,
} from '@/components/console/api/intelligence-shapes';
import { BatchProbeBar } from '@/components/console/intelligence/BatchProbeBar';
import { CompatCard } from '@/components/console/intelligence/CompatCard';
import { ModelPolicyTable } from '@/components/console/intelligence/ModelPolicyTable';
import { ProbePanel } from '@/components/console/intelligence/ProbePanel';
import type {
  AgentStats,
  ModelRow,
  ProbeReport,
} from '@/components/console/intelligence/intelligence-types';
import {
  BATCH_PROBE_LIMIT,
  applicablePlacement,
  batchCandidates,
  hasRefusal,
  reportsByModel,
} from '@/components/console/intelligence/probe-view';
import { en, renderZh, zh } from '../support/i18n';

const NOOP = (): void => undefined;

function shape(verdict: 'accepted' | 'rejected' | 'inconclusive', status: number | null, excerpt = '') {
  return { verdict, status, excerpt, latencyMs: 12 };
}

function report(patch: Partial<ProbeReport> = {}): ProbeReport {
  return {
    modelId: 'claude-x',
    at: Date.now() - 60_000,
    skipped: 0,
    recommendation: 'system',
    targets: [
      {
        label: 'main-anthropic',
        protocol: 'anthropic',
        shapes: {
          tail_after_tool: shape('rejected', 400, 'messages: roles must alternate'),
          system: shape('accepted', 200),
        },
        recommendation: 'system',
      },
    ],
    ...patch,
  };
}

function row(modelId: string, patch: Partial<ModelRow> = {}): ModelRow {
  return {
    modelId,
    kind: 'model',
    reflection: false,
    gene: false,
    memory: false,
    explicit: false,
    fastOverride: null,
    reflectionEvery: null,
    focus: null,
    placement: null,
    note: '',
    orphan: false,
    ...patch,
  };
}

function panel(value: ProbeReport | null): string {
  return renderToStaticMarkup(
    <ProbePanel modelId="claude-x" report={value} onReport={NOOP} onApply={async () => true} />,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('probe helpers', () => {
  it('applies only a concrete placement, never "none" or an unclear answer', () => {
    expect(applicablePlacement('tail')).toBe('tail');
    expect(applicablePlacement('system')).toBe('system');
    expect(applicablePlacement('none')).toBeNull();
    expect(applicablePlacement(null)).toBeNull();
  });

  it('warns on a refused default shape only', () => {
    expect(hasRefusal(report())).toBe(true);
    const clean = report({
      targets: [{ ...report().targets[0]!, shapes: { tail_after_tool: shape('accepted', 200), system: null } }],
    });
    expect(hasRefusal(clean)).toBe(false);
    expect(hasRefusal(undefined)).toBe(false);
  });

  it('keeps the newest report per model, case-insensitively', () => {
    const map = reportsByModel([report({ modelId: 'GPT-X', at: 5 }), report({ modelId: 'gpt-x', at: 9 })]);
    expect(map.size).toBe(1);
    expect(map.get('gpt-x')?.at).toBe(9);
  });

  it('checks only enabled, non-orphan models, at most twenty', () => {
    const many = Array.from({ length: 30 }, (_, index) => row(`m-${index}`, { gene: true }));
    expect(batchCandidates(many)).toHaveLength(BATCH_PROBE_LIMIT);
    expect(batchCandidates([row('off'), row('gone', { gene: true, orphan: true }), row('on', { memory: true })])).toEqual(['on']);
  });
});

describe('wire readers', () => {
  it('reads a placement and ignores junk', () => {
    expect(normalizeModelRow({ modelId: 'm', placement: 'system' }).placement).toBe('system');
    expect(normalizeModelRow({ modelId: 'm', placement: 'sideways' }).placement).toBeNull();
    expect(normalizeModelRow({ modelId: 'm' }).placement).toBeNull();
  });

  it('reads a probe report with a missing second shape and an unknown verdict', () => {
    const read = normalizeProbeReport({
      modelId: 'm',
      at: 5,
      recommendation: 'none',
      targets: [{ label: 'p', protocol: 'openai', shapes: { tail_after_tool: { verdict: 'weird', status: 400 } } }],
    });
    expect(read.recommendation).toBe('none');
    expect(read.targets[0]?.shapes.tail_after_tool.verdict).toBe('inconclusive');
    expect(read.targets[0]?.shapes.system).toBeNull();
    expect(read.targets[0]?.protocol).toBe('openai');
    expect(() => normalizeProbeReport({ at: 1 })).toThrow();
  });

  it('reads the compat block of the stats and drops rows without a name', () => {
    const stats = normalizeStats({
      compat: {
        suspects: [{ modelId: 'a', accepted: 1, rejected: 7 }, { accepted: 1 }],
        unknownTags: [{ tag: 'foo', count: 4 }, { count: 1 }],
        since: 99,
      },
    });
    expect(stats.compat).toEqual({
      suspects: [{ modelId: 'a', accepted: 1, rejected: 7 }],
      unknownTags: [{ tag: 'foo', count: 4 }],
      since: 99,
    });
    expect(normalizeStats({}).compat).toEqual({ suspects: [], unknownTags: [], since: null });
  });

  it('keeps the inject_rejected skip reason in the stats', () => {
    const stats = normalizeStats({ bySkip: [{ reason: 'inject_rejected', count: 3 }, { reason: 'nope', count: 1 }] });
    expect(stats.bySkip).toEqual([{ reason: 'inject_rejected', count: 3 }]);
  });
});

describe('client calls', () => {
  it('POSTs the model to the probe route and reads the report', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return new Response(JSON.stringify({ data: { report: report() } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }),
    );
    const read = await runAgentProbe('claude-x');
    expect(calls[0]?.url).toContain('/agent/probe');
    expect(calls[0]?.init.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ modelId: 'claude-x' });
    expect(read.recommendation).toBe('system');
  });

  it('lists the stored reports and sends placement through the model PUT', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        const body = init.method === 'PUT' ? { data: {} } : { data: { results: [report()], watch: [] } };
        return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
      }),
    );
    expect((await listAgentProbes()).results).toHaveLength(1);
    await putAgentModel({ modelId: 'claude-x', placement: 'system' });
    expect(JSON.parse(String(calls[1]?.init.body))).toEqual({ modelId: 'claude-x', placement: 'system' });
  });
});

describe('probe panel', () => {
  it('shows each upstream with two shape badges, the refusal text and the apply button', () => {
    const html = panel(report());
    expect(html).toContain('main-anthropic');
    expect(html).toContain(`${en('intelligence.probe.shapeTail')}: ${en('intelligence.probe.verdictRejected')} · 400`);
    expect(html).toContain(`${en('intelligence.probe.shapeSystem')}: ${en('intelligence.probe.verdictAccepted')} · 200`);
    expect(html).toContain('messages: roles must alternate');
    expect(html).toContain(en('intelligence.probe.apply', { placement: en('intelligence.placement.system') }));
    expect(html).toContain('aria-live="polite"');
  });

  it('offers no apply button for "none" or an unclear answer, but does for a concrete placement', () => {
    for (const recommendation of ['none', null] as const) {
      expect(panel(report({ recommendation }))).not.toContain('Use “');
    }
    expect(panel(report({ recommendation: 'tail' }))).toContain(
      en('intelligence.probe.apply', { placement: en('intelligence.placement.tail') }),
    );
    expect(panel(report({ recommendation: 'none' }))).toContain(en('intelligence.probe.recNone'));
    expect(panel(report({ recommendation: null }))).toContain(en('intelligence.probe.recUnknown'));
  });

  it('renders only the run button before any report, and notes providers left out', () => {
    const empty = panel(null);
    expect(empty).toContain(en('intelligence.probe.run'));
    expect(empty).not.toContain(en('intelligence.probe.checkedAt', { when: '' }).slice(0, 8));
    expect(panel(report({ skipped: 2 }))).toContain(en('intelligence.probe.skipped', { count: 2 }));
  });

  it('is fully translated', () => {
    const html = renderZh(
      <ProbePanel modelId="m" report={report()} onReport={NOOP} onApply={async () => true} />,
    );
    expect(html).toContain(zh('intelligence.probe.title'));
    expect(html).toContain(zh('intelligence.probe.recSystem'));
  });
});

function statsWith(compat: AgentStats['compat']): AgentStats {
  return normalizeStats({ compat });
}

describe('compat card', () => {
  it('says so when nothing was refused', () => {
    const html = renderToStaticMarkup(<CompatCard stats={statsWith({ suspects: [], unknownTags: [], since: 1 })} onGoTab={NOOP} />);
    expect(html).toContain(en('intelligence.compat.none'));
    expect(html).not.toContain(en('intelligence.compat.tagsTitle'));
  });

  it('lists suspect models with their counts and the caveat, and unknown tags with counts', () => {
    const html = renderToStaticMarkup(
      <CompatCard
        stats={statsWith({
          suspects: [{ modelId: 'gpt-x', accepted: 4, rejected: 9 }],
          unknownTags: [{ tag: 'wrapped-input', count: 5 }],
          since: 1,
        })}
        onGoTab={NOOP}
      />,
    );
    expect(html).toContain('gpt-x');
    expect(html).toContain(en('intelligence.compat.counts', { rejected: 9, accepted: 4 }));
    expect(html).toContain(en('intelligence.compat.suspectNote'));
    expect(html).toContain('&lt;wrapped-input&gt; 5');
    expect(html).toContain(en('intelligence.compat.check'));
  });

  it('renders without stats (still loading) as the empty state', () => {
    expect(renderToStaticMarkup(<CompatCard stats={null} onGoTab={NOOP} />)).toContain(
      en('intelligence.compat.none'),
    );
  });
});

describe('batch bar', () => {
  const idle = { progress: null, start: NOOP, cancel: NOOP };

  it('offers the run, disabled when no model is enabled', () => {
    expect(renderToStaticMarkup(<BatchProbeBar candidates={['a']} batch={idle} />)).toContain(
      en('intelligence.probe.batchRun'),
    );
    expect(renderToStaticMarkup(<BatchProbeBar candidates={[]} batch={idle} />)).toContain('disabled');
  });

  it('shows named progress and a stop button while running', () => {
    const html = renderToStaticMarkup(
      <BatchProbeBar
        candidates={['a', 'b', 'c']}
        batch={{ ...idle, progress: { total: 3, done: 1, current: 'b' } }}
      />,
    );
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="1"');
    expect(html).toContain('aria-valuemax="3"');
    expect(html).toContain(en('intelligence.probe.batchProgress', { done: 1, total: 3, model: 'b' }));
    expect(html).toContain(en('intelligence.probe.batchCancel'));
  });
});

describe('model table placement markers', () => {
  function table(rows: ModelRow[], refused: string[]): string {
    return renderToStaticMarkup(
      <ModelPolicyTable
        rows={rows}
        selected={new Set()}
        pending={new Set()}
        hasFastModel
        fastOptions={null}
        narrow={false}
        onToggleRow={NOOP}
        onToggleAll={NOOP}
        onSwitch={NOOP}
        onOpen={NOOP}
        onCleanup={NOOP}
        onGoToFastModel={NOOP}
        refused={new Set(refused)}
      />,
    );
  }

  it('marks an overridden placement and a model whose upstream refused the default', () => {
    const html = table(
      [row('Claude-X', { explicit: true, gene: true, placement: 'system' }), row('plain')],
      ['claude-x'],
    );
    expect(html).toContain(
      en('intelligence.models.placementBadge', { placement: en('intelligence.placement.system') }),
    );
    expect(html.split(en('intelligence.probe.rowRefused')).length - 1).toBe(1);
  });

  it('adds no marker to a table that was never probed', () => {
    const html = table([row('plain')], []);
    expect(html).not.toContain(en('intelligence.probe.rowRefused'));
    expect(html).not.toContain('Placement:');
  });
});
