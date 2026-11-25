/**
 * Member side of iteration 3 (AC-94, AC-95, AC-104, AC-105): the read-only guidance card, the
 * `o` segment of the log badge, the preview's `org` source, and the three delivery states of a
 * reflection advice.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ApiError } from '@/components/console/api';
import { normalizePreview, normalizeRun } from '@/components/console/api/agent-shapes';
import { normalizeMemberGuidance } from '@/components/console/api/guidance';
import { ActivityRow } from '@/components/console/agent/ActivityRow';
import { AdviceRating, DeliveryNote, refusedDelivery } from '@/components/console/agent/AdviceRating';
import { AgentBadge } from '@/components/console/agent/AgentBadge';
import { OrgGuidanceView } from '@/components/console/agent/OrgGuidanceCard';
import { PreviewResult } from '@/components/console/agent/PreviewResult';
import {
  guidanceBlockReason,
  guidanceTitlesOf,
  splitPreviewBlock,
} from '@/components/console/agent/agent-view';
import { agent as enAgent } from '@/i18n/messages/en/agent';
import { en } from '../support/i18n';
import { previewFixture, runFixture } from './support/fixtures';

const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('the read-only guidance card', () => {
  const data = normalizeMemberGuidance({
    applies: true,
    items: [
      { id: 'og_1', title: 'Commit style', body: 'Use the imperative mood.', always: true, modelNames: 'all' },
      { id: 'og_2', title: 'Terms', body: 'Glossary.', always: false, modelNames: ['claude-test'] },
    ],
  });

  it('lists the entries with the "you cannot edit it" sentence and no write control', () => {
    const html = renderToStaticMarkup(<OrgGuidanceView data={data} reason="off" />);
    expect(text(html)).toContain(en('agent.org.description'));
    expect(text(html)).toContain('Commit style');
    expect(text(html)).toContain(en('agent.org.summary', { count: 2 }));
    expect(text(html)).toContain(en('agent.org.models', { models: en('agent.org.allModels') }));
    expect(text(html)).toContain(en('agent.org.models', { models: 'claude-test' }));
    expect(html).not.toContain('<textarea');
    expect(html).not.toContain('<input');
    expect(html).not.toContain('data-org-blocked');
  });

  it('explains why nothing reaches the member when it does not apply', () => {
    const html = renderToStaticMarkup(<OrgGuidanceView data={{ ...data, applies: false }} reason="noModels" />);
    expect(html).toContain('data-org-blocked="noModels"');
    expect(text(html)).toContain(en('agent.org.notApplied'));
    expect(text(html)).toContain(en('agent.org.reasonNoModels'));
  });

  it('says so when no entry applies', () => {
    const html = renderToStaticMarkup(<OrgGuidanceView data={{ items: [], applies: false }} reason="off" />);
    expect(text(html)).toContain(en('agent.org.empty'));
  });

  it('picks the reason from what the overview knows, most basic first', () => {
    expect(guidanceBlockReason({ layerOn: false, masterOn: false, enabledModels: [] })).toBe('layer');
    expect(guidanceBlockReason({ layerOn: true, masterOn: false, enabledModels: [] })).toBe('master');
    expect(guidanceBlockReason({ layerOn: true, masterOn: true, enabledModels: [] })).toBe('noModels');
    expect(guidanceBlockReason({ layerOn: true, masterOn: true, enabledModels: ['m'] })).toBe('off');
    expect(guidanceBlockReason(null)).toBe('off');
  });
});

describe('the log badge (AC-105)', () => {
  it('shows a badge for a request that carried only guidance', () => {
    const html = renderToStaticMarkup(<AgentBadge applied="o2" />);
    expect(html).toContain('data-agent-applied="o2"');
    expect(html).toContain(en('agent.log.badge'));
    expect(html).toContain(en('agent.log.partGuidance', { count: 2 }));
    expect(html).toContain(`title="${en('agent.log.badgeTitle', { summary: en('agent.log.partGuidance', { count: 2 }) })}"`);
  });

  it('keeps counting the other parts in a mixed and in a legacy value', () => {
    const mixed = renderToStaticMarkup(<AgentBadge applied="r1o2g3m1" />);
    for (const part of [
      en('agent.log.partReflection', { count: 1 }),
      en('agent.log.partGuidance', { count: 2 }),
      en('agent.log.partGene', { count: 3 }),
      en('agent.log.partMemory', { count: 1 }),
    ]) {
      expect(mixed).toContain(part);
    }
    const legacy = renderToStaticMarkup(<AgentBadge applied="r1g2m3" />);
    expect(legacy).not.toContain(en('agent.log.partGuidance', { count: 0 }));
    expect(legacy).toContain(en('agent.log.partGene', { count: 2 }));
  });
});

describe('the preview envelope (AC-104)', () => {
  const ORG = [
    '<aragon_agent v="v1-2026-11+org">',
    'The gateway attached the notes. The <org_guidance> notes were published by the administrator.',
    '<org_guidance>',
    '- [og_1] Rule: Do this',
    '</org_guidance>',
    '<memory>',
    '- [mem_1] Mine: a note',
    '</memory>',
    '</aragon_agent>',
  ].join('\n');

  it('marks the guidance section as org, not as other', () => {
    const kinds = splitPreviewBlock(ORG).map((segment) => segment.kind);
    expect(kinds).toContain('org');
    expect(splitPreviewBlock(ORG).find((segment) => segment.kind === 'org')?.text).toBe('- [og_1] Rule: Do this');
    expect(kinds.indexOf('org')).toBeLessThan(kinds.indexOf('memory'));
  });

  it('does not start a segment at a mention of the tag inside the rules line', () => {
    const rules = splitPreviewBlock(ORG).find((segment) => segment.kind === 'other');
    expect(rules?.text).toContain('The <org_guidance> notes were published');
    expect(splitPreviewBlock(ORG).filter((segment) => segment.kind === 'org')).toHaveLength(1);
  });

  it('renders the org label, the guidance source row and a degraded guidance line', () => {
    const result = previewFixture({
      block: ORG,
      manifest: {
        guidance: [{ id: 'og_1', title: 'Commit style', always: true }, { id: 'og_2', title: 'Terms', always: false }],
        genes: [],
        memories: [],
        capability: null,
        skills: [],
        units: 80,
        budgetUnits: 3200,
      },
      degraded: [{ id: 'og_3', kind: 'guidance', reason: 'budget' }],
    });
    const html = renderToStaticMarkup(<PreviewResult result={result} />);
    expect(html).toContain('data-segment="org"');
    expect(text(html)).toContain(en('agent.preview.segmentOrg'));
    expect(text(html)).toContain('Commit style');
    expect(text(html)).toContain(en('agent.preview.kindOrg'));
    expect(text(html)).toContain(en('agent.preview.tierAlways'));
    expect(text(html)).toContain(en('agent.preview.tierRelevant'));
    expect(text(html)).toContain(
      en('agent.preview.degradedLine', { kind: en('agent.preview.kindOrg'), id: 'og_3', reason: en('agent.preview.reasonBudget') }),
    );
  });

  it('reads the guidance manifest and a guidance degraded kind from the wire', () => {
    const preview = normalizePreview({
      manifest: { guidance: [{ id: 'og_1', title: 'T', always: true }], genes: [], memories: [] },
      degraded: [{ id: 'og_2', kind: 'guidance', reason: 'budget' }, { id: 'g', kind: 'other', reason: 'x' }],
    });
    expect(preview.manifest.guidance).toEqual([{ id: 'og_1', title: 'T', always: true }]);
    expect(preview.degraded.map((entry) => entry.kind)).toEqual(['guidance', 'gene']);
    expect(normalizePreview({}).manifest.guidance).toEqual([]);
  });
});

describe('the activity of an injection', () => {
  it('lists the guidance titles the request carried and tolerates rows without them', () => {
    const withTitles = runFixture({
      kind: 'inject',
      detail: { guidance: [{ id: 'og_1', title: 'Commit style', always: true }, { id: 'og_2', title: 'Terms' }], genes: [] },
    });
    expect(guidanceTitlesOf(withTitles)).toEqual(['Commit style', 'Terms']);
    const html = renderToStaticMarkup(<ul><ActivityRow run={withTitles} /></ul>);
    expect(html).toContain('data-guidance-titles="true"');
    expect(text(html)).toContain(en('agent.activity.guidanceUsed', { titles: 'Commit style, Terms' }));
    const old = runFixture({ kind: 'inject', detail: { genes: [] } });
    expect(guidanceTitlesOf(old)).toEqual([]);
    expect(renderToStaticMarkup(<ul><ActivityRow run={old} /></ul>)).not.toContain('data-guidance-titles');
    expect(guidanceTitlesOf(runFixture({ kind: 'learn', detail: { guidance: [{ title: 'x' }] } }))).toEqual([]);
  });
});

describe('advice delivery states (AC-95)', () => {
  const advice = (delivery: ReturnType<typeof runFixture>['delivery']) =>
    runFixture({ kind: 'reflection', status: 'advice', detail: { advice: 'Read the error first.' }, delivery });

  it('offers the thumbs for a delivered advice and for a row from before the flag', () => {
    for (const delivery of ['delivered', 'legacy', null] as const) {
      const html = renderToStaticMarkup(<AdviceRating run={advice(delivery)} />);
      expect(html).toContain(`aria-label="${en('agent.activity.rateHelpful')}"`);
      expect(html).toContain(`aria-label="${en('agent.activity.rateNoise')}"`);
    }
  });

  it('shows a neutral "waiting" label, without thumbs, while the advice is on its way', () => {
    const html = renderToStaticMarkup(<AdviceRating run={advice('waiting')} />);
    expect(html).toContain('data-advice-delivery="waiting"');
    expect(text(html)).toContain(en('agent.activity.deliveryWaiting'));
    expect(html).not.toContain('<button');
    expect(html).toContain(en('agent.activity.deliveryWaitingHint'));
  });

  it('shows a grey "not delivered" label, without thumbs, once the advice can no longer arrive', () => {
    const html = renderToStaticMarkup(<AdviceRating run={advice('undelivered')} />);
    expect(html).toContain('data-advice-delivery="undelivered"');
    expect(text(html)).toContain(en('agent.activity.deliveryNone'));
    expect(html).not.toContain('<button');
    expect(renderToStaticMarkup(<DeliveryNote delivery="waiting" />)).not.toContain(en('agent.activity.deliveryNone'));
  });

  it('shows the state inside an expanded activity row too', () => {
    const html = renderToStaticMarkup(<ul><ActivityRow run={advice('waiting')} /></ul>);
    expect(html).toContain('data-advice-delivery="waiting"');
  });

  it('reads the state from the wire and the refusal reasons of a 409', () => {
    expect(normalizeRun({ id: 'run_1', delivery: 'waiting' }).delivery).toBe('waiting');
    expect(normalizeRun({ id: 'run_1', delivery: 'sideways' }).delivery).toBeNull();
    expect(normalizeRun({ id: 'run_1' }).delivery).toBeNull();
    const conflict = (reason: string) =>
      new ApiError('conflict', 409, 'http', { code: 'AGENT_CONFLICT', details: { reason } });
    expect(refusedDelivery(conflict('awaiting_delivery'))).toBe('waiting');
    expect(refusedDelivery(conflict('not_delivered'))).toBe('undelivered');
    expect(refusedDelivery(conflict('something_else'))).toBeNull();
    expect(refusedDelivery(new ApiError('nope', 500))).toBeNull();
    expect(refusedDelivery(new Error('x'))).toBeNull();
  });
});

describe('copy (AC-98)', () => {
  it('keeps Han characters out of every new English member string', () => {
    const keys = Object.keys(enAgent).filter(
      (key) =>
        key.startsWith('agent.org.') ||
        key === 'agent.log.partGuidance' ||
        key.startsWith('agent.about.org.') ||
        key.startsWith('agent.activity.delivery') ||
        key === 'agent.activity.guidanceUsed' ||
        key === 'agent.activity.rateNotDelivered' ||
        key === 'agent.preview.segmentOrg' ||
        key === 'agent.preview.kindOrg' ||
        key === 'agent.preview.tierAlways' ||
        key === 'agent.preview.tierRelevant',
    );
    expect(keys.length).toBeGreaterThanOrEqual(20);
    for (const key of keys) {
      expect(/[一-鿿]/.test(enAgent[key as keyof typeof enAgent]), key).toBe(false);
    }
  });
});
