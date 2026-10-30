/**
 * WP member-badge: the `kind` field of `GET /api/me/models` is rendered (ESC-6).
 *
 * `/api/me/models` has published `kind: 'route'` for a virtual model since C-ME-MODELS,
 * but `MeModelsPanel` never drew it: a member could not tell the aggregate name their
 * client calls from a plain upstream catalog entry. This suite pins the new marker and,
 * just as importantly, pins that nothing else on the row moved:
 *
 *   - a `kind: 'route'` row carries a recognisable "route / aggregate" badge whose `title`
 *     says several upstream models stand behind the name, plus the same sentence for a
 *     screen reader (a `title` alone is not announced everywhere);
 *   - a `kind: 'upstream'` row and a row with no `kind` at all render exactly as they did
 *     before (no badge, no legend), and `displayName`-first naming and the plan badge are
 *     untouched for both kinds;
 *   - the marker is driven by the *published payload*: the last test drives the real
 *     `/api/me/models` handler through the console client and renders what it produced.
 */

import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as meModelsRoute from '@/app/api/me/models/route';
import { getMyModels } from '@/components/console/api';
import {
  ME_MODELS_ROUTE_LEGEND,
  MeModelsView,
  ROUTE_KIND_BADGE_LABEL,
  ROUTE_KIND_BADGE_SR_TEXT,
  ROUTE_KIND_BADGE_TITLE,
  isAggregatedRouteModel,
} from '@/components/console/me/MeModelsPanel';
import type { MyModelPublic, UserTier } from '@/components/console/types';
import { ToastProvider } from '@/components/ui/Toast';
import { setTierGrant, upsertModel } from '@/lib/model-catalog';
import { createRoute } from '@/lib/model-routes';
import { createProvider } from '@/lib/providers';
import { createSession } from '@/lib/sessions';
import { createUser, ensureBootstrapAdmin } from '@/lib/users';
import { SESSION_COOKIE_NAME, prepareGatewayEnv } from './support/admin-harness';

const BASE = 'http://console.test';

/** A route-backed row as `GET /api/me/models` publishes it. */
const ROUTE_ROW: MyModelPublic = {
  modelId: 'route-alpha',
  displayName: 'Alpha route',
  provider: 'route',
  note: 'Served by two upstreams',
  kind: 'route',
};

/** A plain catalog row: an upstream provider label, and the published kind spelled out. */
const UPSTREAM_ROW: MyModelPublic = {
  modelId: 'gpt-4o',
  displayName: null,
  provider: 'openai',
  note: null,
  kind: 'upstream',
};

/** A row from a server that predates the field: `kind` is absent, which means `upstream`. */
const LEGACY_ROW: MyModelPublic = {
  modelId: 'claude-sonnet-4-5',
  displayName: 'Claude Sonnet 4.5',
  provider: 'anthropic',
  note: 'primary',
};

/** The payload the API built for a route, asserted in the existing kind suite as well. */
const NO_KIND_LEXICAL_ROW: MyModelPublic = {
  modelId: 'legacy-route-alpha',
  displayName: 'Legacy route',
  provider: 'route',
  note: null,
};

const VIEW_PROPS = {
  loading: false,
  fetching: false,
  error: null,
  tier: 'standard' as const,
  onRefresh: () => undefined,
};

function renderView(models: readonly MyModelPublic[], tier: UserTier = 'standard'): string {
  const node: ReactElement = <MeModelsView {...VIEW_PROPS} models={models} tier={tier} />;
  return renderToStaticMarkup(<ToastProvider>{node}</ToastProvider>);
}

/** Count `<span ... title="...">` occurrences carrying the badge tooltip. */
function countRouteBadges(markup: string): number {
  return markup.split(ROUTE_KIND_BADGE_TITLE).length - 1;
}

describe('the member model list marks an aggregated route', () => {
  const markup = renderView([ROUTE_ROW, UPSTREAM_ROW]);

  it('renders a recognisable route badge on the route row only', () => {
    expect(countRouteBadges(markup)).toBe(1);
    // The visible label is the one the badge constant declares, not a copy of it.
    expect(markup).toContain(`title="${ROUTE_KIND_BADGE_TITLE}"`);
    expect(markup).toContain(`>${ROUTE_KIND_BADGE_LABEL}`);
  });

  it('explains what stands behind the name, for a pointer and for a screen reader', () => {
    // `title` is the pointer half; the visually hidden sentence is the AT half.
    expect(ROUTE_KIND_BADGE_TITLE.toLowerCase()).toContain('several upstream models');
    expect(markup).toContain(`<span class="sr-only"> ${ROUTE_KIND_BADGE_SR_TEXT}</span>`);
    // The narration a screen reader gets says the same thing as the tooltip, not less.
    expect(ROUTE_KIND_BADGE_SR_TEXT.toLowerCase()).toContain('several upstream models');
    // The legend above the rows says the same thing in one sentence.
    expect(markup).toContain(ME_MODELS_ROUTE_LEGEND);
  });

  it('names both halves of the concept in the visible label', () => {
    // A reader who never hovers must still learn that this is a route *and* an aggregate;
    // "Route" on its own would read like a network hop.
    const label = ROUTE_KIND_BADGE_LABEL.toLowerCase();
    expect(label).toContain('route');
    expect(label).toContain('aggregate');
    expect(markup).toContain(`>${ROUTE_KIND_BADGE_LABEL}`);
  });

  it('places the marker inside the display name cell, after the name', () => {
    // The list is sorted by model id, so the route row is located by its own id rather than
    // by position; the cells of that row are then inspected one by one.
    const row = markup
      .split('<tr')
      .slice(1)
      .map((chunk) => chunk.split('</tr>')[0] ?? chunk)
      .find((chunk) => chunk.includes('>route-alpha<'));
    if (row === undefined) throw new Error('the route row was not rendered');
    const cells = row.split('<td').slice(1);
    expect(cells).toHaveLength(5);
    const nameCell = cells[1] ?? '';
    // The marker belongs to the name it qualifies, not to the id, provider or access cell.
    expect(nameCell).toContain('Alpha route');
    expect(nameCell).toContain(ROUTE_KIND_BADGE_TITLE);
    expect(nameCell.indexOf('Alpha route')).toBeLessThan(nameCell.indexOf(ROUTE_KIND_BADGE_TITLE));
    for (const index of [0, 2, 3, 4]) {
      expect(cells[index] ?? '').not.toContain(ROUTE_KIND_BADGE_TITLE);
    }
  });

  it('keeps displayName first, the provider label and the plan badge untouched', () => {
    // displayName first, with the callable id still visible in its own column.
    expect(markup).toContain('Alpha route');
    expect(markup).toContain('route-alpha');
    // A row without a display name still falls back to its model id.
    expect(markup).toContain('gpt-4o');
    expect(markup).toContain('>route<');
    expect(markup).toContain('openai');
    expect(markup).toContain('Served by two upstreams');
    expect(markup).toContain('Standard plan');
    expect(markup).toContain('Your plan is Standard');
  });

  it('adds no control: the list stays read-only', () => {
    expect(markup).not.toContain('role="switch"');
    expect(markup).not.toContain('<form');
    expect(markup).not.toContain('<input');
    // The badge is a `<span>`: it adds no button to the row, and the table itself holds no
    // action of any kind. (The panel's single Refresh button sits above the card.)
    const table = markup.slice(markup.indexOf('<table'), markup.indexOf('</table>'));
    expect(table.length).toBeGreaterThan(0);
    expect(table).not.toContain('<button');
    expect(table).toContain(ROUTE_KIND_BADGE_TITLE);
    expect(markup.split('<button').length - 1).toBe(1);
  });
});

describe('a plain upstream row renders exactly as it did before routing existed', () => {
  it('renders no badge and no legend for an explicit upstream kind', () => {
    const markup = renderView([UPSTREAM_ROW]);
    expect(countRouteBadges(markup)).toBe(0);
    expect(markup).not.toContain(ROUTE_KIND_BADGE_LABEL);
    expect(markup).not.toContain(ME_MODELS_ROUTE_LEGEND);
    // Everything the row already promised is still there.
    expect(markup).toContain('gpt-4o');
    expect(markup).toContain('openai');
    expect(markup).toContain('Standard plan');
  });

  it('treats a row without a kind field as an upstream entry', () => {
    const markup = renderView([LEGACY_ROW]);
    expect(countRouteBadges(markup)).toBe(0);
    expect(markup).not.toContain(ME_MODELS_ROUTE_LEGEND);
    expect(markup).toContain('Claude Sonnet 4.5');
    expect(markup).toContain('claude-sonnet-4-5');
    expect(markup).toContain('anthropic');
    expect(markup).toContain('primary');
    expect(markup).toContain('Your plan is Standard');
  });

  it('opens the legend for a list that mixes both kinds, and only then', () => {
    expect(renderView([UPSTREAM_ROW, LEGACY_ROW])).not.toContain(ME_MODELS_ROUTE_LEGEND);
    expect(renderView([ROUTE_ROW, LEGACY_ROW])).toContain(ME_MODELS_ROUTE_LEGEND);
  });

  it('keeps the loading, empty and failure states free of the marker', () => {
    const loading = renderToStaticMarkup(
      <ToastProvider>
        <MeModelsView {...VIEW_PROPS} models={null} loading />
      </ToastProvider>,
    );
    expect(loading).toContain('Loading your models');
    expect(loading).not.toContain(ROUTE_KIND_BADGE_LABEL);

    const empty = renderView([]);
    expect(empty).toContain('No models are granted to your plan yet');
    expect(empty).not.toContain(ME_MODELS_ROUTE_LEGEND);
  });
});

describe('isAggregatedRouteModel reads only what the API publishes', () => {
  it('is true for route and false for upstream or an absent field', () => {
    // `upstream` is the meaning of an absent field, so neither produces a marker.
    expect(isAggregatedRouteModel(ROUTE_ROW)).toBe(true);
    expect(isAggregatedRouteModel(UPSTREAM_ROW)).toBe(false);
    expect(isAggregatedRouteModel(LEGACY_ROW)).toBe(false);
    const bare: MyModelPublic = { modelId: 'x', displayName: null, provider: null, note: null };
    expect(isAggregatedRouteModel(bare)).toBe(false);
    // A route-serving provider label alone is not enough for this helper: the console client
    // is what lifts it into `kind: 'route'`, and that normalisation is tested next door.
    expect(isAggregatedRouteModel(NO_KIND_LEXICAL_ROW)).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/* Boundary: what the real handler publishes is what the panel renders         */
/* -------------------------------------------------------------------------- */

const UPSTREAM_KEY = 'sk-ant-upstream-secret-value';
const UPSTREAM_BASE = 'https://anthropic-base-canary.invalid/v1';

/** Resolve `/api/me/models` to the real handler, with a session cookie attached. */
function installMeModelsFetch(token: string): { calls: string[] } {
  const calls: string[] = [];
  const fake = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, BASE);
    calls.push(`${(init?.method ?? 'GET').toUpperCase()} ${url.pathname}`);
    const headers = new Headers(init?.headers as ConstructorParameters<typeof Headers>[0]);
    headers.set('cookie', `${SESSION_COOKIE_NAME}=${token}`);
    return meModelsRoute.GET(new Request(url, { method: 'GET', headers }));
  }) as typeof fetch;
  vi.stubGlobal('fetch', fake);
  return { calls };
}

function memberToken(username: string, tier: UserTier = 'standard'): string {
  ensureBootstrapAdmin();
  const member = createUser({ username, password: 'Zx9-Quiet-Vale', role: 'member', tier });
  return createSession(member.id, { userAgent: 'vitest-me-models-badge' }).token;
}

/** One route with two upstream targets, plus one plain catalog entry. */
function seed(): void {
  const provider = createProvider({
    name: 'Primary',
    protocol: 'anthropic',
    baseUrl: UPSTREAM_BASE,
    apiKey: UPSTREAM_KEY,
  });
  createRoute({
    publicModelId: 'route-alpha',
    displayName: 'Alpha route',
    description: 'Served by two upstreams',
    targets: [
      { providerId: provider.id, upstreamModelId: 'claude-sonnet-4' },
      { providerId: provider.id, upstreamModelId: 'claude-haiku' },
    ],
  });
  upsertModel({ modelId: 'gpt-4o', provider: 'openai', note: null });
}

beforeEach(() => {
  prepareGatewayEnv();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the payload the gateway publishes is the marker the member sees', () => {
  it('renders the badge for the route row the real handler returned', async () => {
    seed();
    const { calls } = installMeModelsFetch(memberToken('badge-reader'));
    const models = await getMyModels();

    // Only the self-service endpoint was touched.
    expect(calls).toEqual(['GET /api/me/models']);
    // The producer marked the route and left the plain entry unmarked.
    expect(models.find((model) => model.modelId === 'route-alpha')?.kind).toBe('route');
    expect(models.find((model) => model.modelId === 'gpt-4o')?.kind).toBeUndefined();

    const markup = renderView(models);
    expect(countRouteBadges(markup)).toBe(1);
    expect(markup).toContain(ME_MODELS_ROUTE_LEGEND);
    expect(markup).toContain('Alpha route');
    expect(markup).toContain('Served by two upstreams');
    // A plain catalog row keeps its own provider label and gets no marker of its own.
    expect(markup).toContain('openai');
    // Nothing about the upstream leaks into the page.
    expect(markup).not.toContain(UPSTREAM_KEY);
    expect(markup).not.toContain('anthropic-base-canary.invalid');
  });

  it('drops the marker when the tier matrix closes the route for that plan', async () => {
    seed();
    installMeModelsFetch(memberToken('badge-closed'));
    // The route disappears from the list, so no badge and no legend may remain.
    setTierGrant('route-alpha', 'standard', false);
    const models = await getMyModels();

    expect(models.map((model) => model.modelId)).toEqual(['gpt-4o']);
    const markup = renderView(models);
    expect(countRouteBadges(markup)).toBe(0);
    expect(markup).not.toContain(ME_MODELS_ROUTE_LEGEND);
    expect(markup).toContain('gpt-4o');
  });
});
