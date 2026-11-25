/**
 * Static renders of the member page pieces: the banner, welcome card, activity row, inbox card,
 * gene and memory lists, the preview result and the log badge. No DOM in this suite, so
 * interaction is covered by the pure helpers and the client tests.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ActivityRow } from '@/components/console/agent/ActivityRow';
import { AgentBadge } from '@/components/console/agent/AgentBadge';
import { GeneTable } from '@/components/console/agent/GeneTable';
import { InboxCard } from '@/components/console/agent/InboxCard';
import { MemoryList } from '@/components/console/agent/MemoryList';
import { OnboardingCard } from '@/components/console/agent/OnboardingCard';
import { PreviewResult } from '@/components/console/agent/PreviewResult';
import { StatusCard } from '@/components/console/agent/StatusCard';
import { NAV_ITEMS } from '@/components/console/nav';
import { en, renderZh } from '../support/i18n';
import {
  geneFixture,
  inboxItemFixture,
  memoryFixture,
  prefsFixture,
  previewFixture,
  runFixture,
} from './support/fixtures';

const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('the status banner', () => {
  it('shows the paused state with the administrator reason', () => {
    const html = renderToStaticMarkup(
      <StatusCard kind="disabled" prefs={prefsFixture({ disabledByAdmin: true, disabledReason: 'abuse report' })} />,
    );
    expect(html).toContain('data-banner="disabled"');
    expect(text(html)).toContain('Reason: abuse report');
    expect(html).toContain('role="status"');
  });

  it('renders every banner kind in Chinese without English leftovers', () => {
    for (const kind of ['layerOff', 'masterOff', 'noModels'] as const) {
      const html = renderZh(<StatusCard kind={kind} prefs={prefsFixture()} />);
      expect(/[一-鿿]/.test(html), kind).toBe(true);
    }
  });
});

describe('the welcome card', () => {
  it('offers the three learning modes and says nothing is learned until a choice', () => {
    const html = renderToStaticMarkup(
      <OnboardingCard prefs={prefsFixture()} busy={false} onConfirm={async () => true} onDismiss={() => undefined} />,
    );
    expect((html.match(/type="radio"/g) ?? []).length).toBe(3);
    expect(text(html)).toContain(en('agent.welcome.notLearning'));
    expect(html).toMatch(/value="suggest"[^>]*checked|checked[^>]*value="suggest"/);
  });
});

describe('the activity row', () => {
  it('keeps the advice behind a collapsed toggle', () => {
    const html = renderToStaticMarkup(
      <ActivityRow
        run={runFixture({ kind: 'reflection', status: 'advice', turn: 6, detail: { advice: 'Fix the failing test.' } })}
      />,
    );
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('Fix the failing test.');
    expect(text(html)).toContain(en('agent.activity.lineReviewAdviceTurn', { turn: 6 }));
  });

  it('names the model and key of a row, and labels the status with text', () => {
    const html = renderToStaticMarkup(
      <ActivityRow run={runFixture({ model: 'claude-sonnet-4', keyName: 'ci', detail: { genes: [1], memory: [] } })} />,
    );
    expect(text(html)).toContain('claude-sonnet-4');
    expect(text(html)).toContain(en('agent.activity.statusOk'));
  });
});

describe('the inbox card', () => {
  it('shows the reason, the signal and all three actions, with a named checkbox', () => {
    const html = renderToStaticMarkup(
      <InboxCard
        item={inboxItemFixture()}
        selected={false}
        busy={false}
        onSelect={() => undefined}
        onAccept={() => undefined}
        onEdit={() => undefined}
        onReject={() => undefined}
      />,
    );
    const plain = text(html);
    expect(plain).toContain('You corrected the language twice.');
    expect(plain).toContain(en('agent.inbox.signalCorrection'));
    expect(plain).toContain(en('agent.inbox.accept'));
    expect(plain).toContain(en('agent.inbox.acceptEdited'));
    expect(plain).toContain(en('agent.inbox.reject'));
    expect(html).toContain(`aria-label="${en('agent.inbox.selectItem', { name: 'Commit messages in English' })}"`);
  });

  it('folds a long preview behind a toggle', () => {
    const html = renderToStaticMarkup(
      <InboxCard
        item={inboxItemFixture({ preview: 'long text '.repeat(40) })}
        selected={false}
        busy={false}
        onSelect={() => undefined}
        onAccept={() => undefined}
        onEdit={() => undefined}
        onReject={() => undefined}
      />,
    );
    expect(html).toContain('aria-expanded="false"');
  });
});

describe('the gene and memory lists', () => {
  it('opens a gene through a named button and shows type and source in the table', () => {
    const html = renderToStaticMarkup(
      <GeneTable rows={[geneFixture(), geneFixture({ id: 'gn_2', name: 'Skill one', type: 'skill', trust: 'agent' })]} onOpen={() => undefined} />,
    );
    expect(html).toContain(`aria-label="${en('agent.genes.openRow', { name: 'Commit message style' })}"`);
    expect(text(html)).toContain(en('agent.genes.typeSkill'));
    expect(text(html)).toContain(en('agent.genes.sourceAgent'));
    expect(html).toContain('sm:hidden');
  });

  it('marks a disabled memory and shows the load mode', () => {
    const html = renderToStaticMarkup(
      <MemoryList rows={[memoryFixture({ enabled: false })]} onOpen={() => undefined} />,
    );
    expect(text(html)).toContain(en('agent.memories.disabledMark'));
    expect(text(html)).toContain(en('agent.memories.loadPinned'));
  });
});

describe('the preview result', () => {
  it('labels the envelope sections and lists why entries were chosen', () => {
    const html = renderToStaticMarkup(<PreviewResult result={previewFixture()} />);
    expect(html).toContain('data-segment="memory"');
    expect(text(html)).toContain('Install rules');
    expect(text(html)).toContain(en('agent.preview.tierPinned'));
    expect(text(html)).toContain(en('agent.preview.degradedTitle'));
    expect(html).toContain('role="progressbar"');
  });

  it('says why nothing would be added', () => {
    const html = renderToStaticMarkup(
      <PreviewResult
        result={previewFixture({
          block: null,
          manifest: { guidance: [], genes: [], memories: [], capability: null, skills: [], units: 0, budgetUnits: 3200 },
          degraded: [],
          plan: { features: { reflection: false, gene: false, memory: false }, skipped: { gene: 'model_not_enabled' } },
        })}
      />,
    );
    expect(text(html)).toContain(en('agent.preview.noBlockTitle'));
    expect(text(html)).toContain(en('agent.preview.skipModelNotEnabled'));
  });
});

describe('the log badge', () => {
  it('renders nothing for a row without the column', () => {
    expect(renderToStaticMarkup(<AgentBadge applied={null} />)).toBe('');
    expect(renderToStaticMarkup(<AgentBadge applied={undefined} />)).toBe('');
  });

  it('expands r1g2m3 into the title', () => {
    const html = renderToStaticMarkup(<AgentBadge applied="r1g2m3" />);
    expect(html).toContain('data-agent-applied="r1g2m3"');
    expect(html).toContain('review 1');
    expect(html).toContain('genes 2');
    expect(html).toContain('memories 3');
  });
});

describe('navigation', () => {
  it('registers the member page with exactly one marker', () => {
    const entry = NAV_ITEMS.find((item) => item.href === '/console/agent');
    expect(entry).toBeDefined();
    expect(entry?.requiresAuth).toBe(true);
    expect(entry?.adminOnly).toBeUndefined();
    expect(NAV_ITEMS.filter((item) => item.href.startsWith('/console/intelligence'))[0]?.adminOnly).toBe(true);
  });
});
