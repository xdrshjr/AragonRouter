/**
 * W3-6 c / AC-47: `ProviderEgressDialog` speaks both languages.
 *
 * The dialog sits behind a portal and reads its data through `useAdminQuery`, neither of
 * which the static renderer can drive, so the two seams are replaced - the portal renders in
 * place and the query answers synchronously. Effects do not run in a static render, which
 * means the form shows its initial (direct) mode; the airport picker, the part with the most
 * copy, lives in its own file and is rendered on its own. The airport-mode fields have no
 * static seam, so the keys they use are pinned at source level (last block).
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AirportPicker } from '@/components/console/airports/AirportPicker';
import {
  ProviderEgressDialog,
  describeEgressFailure,
} from '@/components/console/airports/ProviderEgressDialog';
import { ApiError } from '@/components/console/api';
import type { AirportPublic, ProviderEgressPublic } from '@/components/console/types';
import { en as enDictionary } from '@/i18n/messages/en';
import { en, enTranslator, renderZh, zh, zhTranslator } from './support/i18n';

const query = vi.hoisted(() => ({
  calls: 0,
  binding: null as unknown,
  airports: null as unknown,
  isLoading: false,
  error: null as unknown,
}));

vi.mock('react-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-dom')>();
  return { ...actual, createPortal: (node: unknown) => node };
});

/** The dialog asks for its binding first and the airport list second, on every render. */
vi.mock('@/components/console/use-admin-query', () => ({
  useAdminQuery: () => {
    const isBinding = query.calls % 2 === 0;
    query.calls += 1;
    return {
      data: isBinding ? query.binding : query.airports,
      loading: isBinding && query.isLoading,
      fetching: false,
      error: isBinding ? query.error : null,
      refresh: () => undefined,
    };
  },
}));

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const NOOP = (): void => undefined;

const BINDING: ProviderEgressPublic = {
  providerId: 'p1',
  mode: 'direct',
  strategy: 'failover',
  airports: [],
  pinnedNodeId: null,
  pinnedNodeName: null,
  allowDirectFallback: false,
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function airport(overrides: Partial<AirportPublic>): AirportPublic {
  return {
    id: 'airport-1',
    name: 'HK-Premium',
    enabled: true,
    autoSync: true,
    syncIntervalMin: 360,
    subscriptionUrlHint: 'https://example.test/sub?token=[redacted]',
    lastSyncAt: null,
    lastSyncStatus: null,
    lastSyncError: null,
    traffic: null,
    expiresAt: null,
    nodeCount: 48,
    summary: { nodes: 48, healthy: 41, degraded: 2, failing: 1, unsupported: 4, cooling: 0 },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

const AIRPORTS = [
  airport({ id: 'a1', name: 'HK-Premium' }),
  airport({
    id: 'a2',
    name: 'Fresh',
    nodeCount: 0,
    summary: { nodes: 0, healthy: 0, degraded: 0, failing: 0, unsupported: 0, cooling: 0 },
  }),
];

function dialog(subjectName?: string): ReactElement {
  return (
    <ProviderEgressDialog
      provider={{ id: 'p1', name: 'Seedream main' }}
      subjectName={subjectName}
      onClose={NOOP}
      onSaved={NOOP}
    />
  );
}

/** Static markup escapes the apostrophe of a sentence; compare against the plain text. */
const plain = (html: string): string => html.replace(/&#x27;/g, "'");

beforeAll(() => {
  vi.stubGlobal('document', {});
});

afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  query.calls = 0;
  query.binding = BINDING;
  query.airports = AIRPORTS;
  query.isLoading = false;
  query.error = null;
});

describe('the dialog frame', () => {
  it('keeps its English wording', () => {
    const html = plain(renderToStaticMarkup(dialog()));
    expect(html).toContain('Egress of Seedream main');
    expect(html).toContain("Which network position this provider's calls leave from.");
    expect(html).toContain('Cancel');
    expect(html).toContain('Save binding');
    expect(html).toContain('Mode');
    expect(html).toContain('Direct (server IP)');
    expect(html).toContain(
      'Requests leave from the server IP, exactly as before this feature existed.',
    );
    expect(html).toContain(
      'The provider keeps leaving from the server IP; no airport is used and no node is dialled.',
    );
  });

  it('titles the dialog with the subject the caller names', () => {
    expect(renderToStaticMarkup(dialog('Volcano TTS'))).toContain('Egress of Volcano TTS');
  });

  it('is written in Chinese from the first frame', () => {
    const html = plain(renderZh(dialog()));
    for (const text of [
      zh('egress.title', { name: 'Seedream main' }),
      zh('egress.description'),
      zh('common.actions.cancel'),
      zh('egress.save'),
      zh('egress.mode.label'),
      zh('egress.mode.direct'),
      zh('egress.mode.directHint'),
      zh('egress.directNote'),
    ]) {
      expect(html).toContain(text);
    }
    for (const english of ['Save binding', 'Direct (server IP)', 'Which network position']) {
      expect(html).not.toContain(english);
    }
  });

  it('translates the loading label and the transport notice of a refused request', () => {
    query.isLoading = true;
    expect(renderZh(dialog())).toContain(zh('egress.loading'));
    query.isLoading = false;
    query.error = new ApiError('forbidden', 403);
    expect(renderZh(dialog())).toContain(zh('api.adminRequired'));
    expect(renderToStaticMarkup(dialog())).toContain(en('api.adminRequired'));
  });
});

/** The save button's tag, to read whether it is disabled. */
function saveButton(html: string): string {
  const match = /<button[^>]*>(?:(?!<\/button>).)*Save binding<\/button>/.exec(html);
  if (!match) throw new Error('the save button is not in the markup');
  return match[0];
}

describe('saving a binding', () => {
  it('is possible once the binding and the airports have loaded', () => {
    expect(saveButton(renderToStaticMarkup(dialog()))).not.toContain('disabled=""');
  });

  it('is refused while the stored binding could not be read', () => {
    // A failed read leaves the draft at its defaults; saving it would replace the real binding.
    query.error = new ApiError('boom', 500);
    expect(saveButton(renderToStaticMarkup(dialog()))).toContain('disabled=""');
  });

  it('is refused while the binding is still loading', () => {
    query.isLoading = true;
    expect(saveButton(renderToStaticMarkup(dialog()))).toContain('disabled=""');
  });
});

describe('the words of a failed request', () => {
  it('keeps what the server said', () => {
    const cause = new ApiError('airport pool is empty', 400);
    expect(describeEgressFailure(enTranslator.t, cause, 'egress.error.save')).toBe(
      'airport pool is empty',
    );
  });

  it('says a failure without a message in the operators language', () => {
    expect(describeEgressFailure(zhTranslator.t, 'refused', 'egress.error.save')).toBe(
      zh('egress.error.save'),
    );
    expect(describeEgressFailure(enTranslator.t, new Error('  '), 'egress.error.load')).toBe(
      en('egress.error.load'),
    );
  });

  it('translates the two transport notices', () => {
    const cause = new ApiError('forbidden', 403);
    expect(describeEgressFailure(zhTranslator.t, cause, 'egress.error.save')).toBe(
      zh('api.adminRequired'),
    );
  });
});

describe('the airport picker', () => {
  const picker = (airports: readonly AirportPublic[], selected: string[]): ReactElement => (
    <AirportPicker
      airports={airports}
      selected={selected}
      disabled={false}
      onToggle={NOOP}
      onMove={NOOP}
    />
  );

  it('keeps its English wording', () => {
    const html = renderToStaticMarkup(picker(AIRPORTS, ['a1']));
    for (const text of [
      'Airports (order = failover priority)',
      'Bind HK-Premium',
      '41/48 healthy',
      'no nodes yet',
      'Move HK-Premium up',
      'Move HK-Premium down',
      '#1',
      '1. HK-Premium',
    ]) {
      expect(html).toContain(text);
    }
  });

  it('is written in Chinese, count and sentence included', () => {
    const html = renderZh(picker(AIRPORTS, ['a1']));
    for (const text of [
      zh('egress.airports.heading'),
      zh('egress.airports.bind', { name: 'HK-Premium' }),
      zh('egress.airports.summaryHealthy', { healthy: 41, total: 48 }),
      zh('egress.airports.summaryNoNodes'),
      zh('egress.airports.moveUp', { name: 'HK-Premium' }),
      zh('egress.airports.moveDown', { name: 'HK-Premium' }),
      zh('egress.airports.up'),
      zh('egress.airports.down'),
    ]) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain('healthy');
    expect(html).not.toContain('Bind');
  });

  it('tells the operator what to do when there is no airport yet', () => {
    expect(renderToStaticMarkup(picker([], []))).toContain(
      'There is no airport yet. Add one on the Airports page first.',
    );
    expect(renderZh(picker([], []))).toContain(zh('egress.airports.empty'));
  });
});

describe('where the copy lives', () => {
  const source = ['ProviderEgressDialog.tsx', 'EgressFields.tsx', 'AirportPicker.tsx']
    .map((name) => readFileSync(join(SRC, 'components/console/airports', name), 'utf8'))
    .join('\n');

  it('reads every egress key from the dialog and its parts', () => {
    const keys = Object.keys(enDictionary).filter((key) => key.startsWith('egress.'));
    expect(keys.length).toBeGreaterThan(20);
    for (const key of keys) expect(source, key).toContain(`'${key}'`);
  });

  it('no longer words a sentence through the English airport summary', () => {
    expect(source).not.toContain('describeAirportSummary');
  });
});
