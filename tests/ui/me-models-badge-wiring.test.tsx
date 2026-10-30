/**
 * WP member-badge, boundary half: the marker is driven by what the wire publishes.
 *
 * The sibling suite (`me-models-kind-badge.test.tsx`) pins the badge itself. This one pins
 * the seam that decides *whether* there is a badge to draw, because that decision is not
 * made in the panel:
 *
 *   - `GET /api/me/models` marks a route row (`toMyModel`), and the console client
 *     (`normalizeMyModel`) lifts `provider: 'route'` into `kind: 'route'` for a server that
 *     predates the field - so a legacy payload must still produce the marker;
 *   - a plain row must keep exactly its four documented fields (no `kind` key at all), so it
 *     renders the markup it had before routing existed;
 *   - the marker stays inside the row it describes, appears once per route row, keeps the
 *     legend to a single instance, and never displaces `displayName` or the plan badge;
 *   - a route whose pool an administrator switched off is still a route by name, so its row
 *     keeps the marker.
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
} from '@/components/console/me/MeModelsPanel';
import type { MyModelPublic, UserTier } from '@/components/console/types';
import { ToastProvider } from '@/components/ui/Toast';
import { upsertModel } from '@/lib/model-catalog';
import { createRoute, updateRoute } from '@/lib/model-routes';
import { createProvider } from '@/lib/providers';
import { createSession } from '@/lib/sessions';
import { createUser, ensureBootstrapAdmin } from '@/lib/users';
import { SESSION_COOKIE_NAME, prepareGatewayEnv } from './support/admin-harness';

const BASE = 'http://console.test';

const VIEW_PROPS = {
  loading: false,
  fetching: false,
  error: null,
  tier: 'standard' as UserTier,
  onRefresh: () => undefined,
};

/** A route-backed row, as the API publishes it. */
const ROUTE_ROW: MyModelPublic = {
  modelId: 'route-alpha',
  displayName: 'Alpha route',
  provider: 'route',
  note: 'Served by two upstreams',
  kind: 'route',
};

/** A second route, to prove the marker and the legend do not multiply per row. */
const SECOND_ROUTE_ROW: MyModelPublic = {
  modelId: 'route-beta',
  displayName: 'Beta route',
  provider: 'route',
  note: null,
  kind: 'route',
};

/** A plain catalog row. */
const UPSTREAM_ROW: MyModelPublic = {
  modelId: 'gpt-4o',
  displayName: null,
  provider: 'openai',
  note: null,
  kind: 'upstream',
};

function renderView(models: readonly MyModelPublic[], tier: UserTier = 'standard'): string {
  const node: ReactElement = <MeModelsView {...VIEW_PROPS} models={models} tier={tier} />;
  return renderToStaticMarkup(<ToastProvider>{node}</ToastProvider>);
}

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

/** The markup of one table row, selected by the model id it renders. */
function rowMarkup(markup: string, modelId: string): string {
  const row = markup
    .split('<tr')
    .slice(1)
    .map((chunk) => chunk.split('</tr>')[0] ?? chunk)
    .find((chunk) => chunk.includes(`>${modelId}<`));
  if (row === undefined) throw new Error(`row ${modelId} was not rendered`);
  return row;
}

/** Answer `/api/me/models` with a hand-built page, the way a legacy server would. */
function stubModelsPayload(data: readonly unknown[]): { calls: string[] } {
  const calls: string[] = [];
  const fake = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push(`${(init?.method ?? 'GET').toUpperCase()} ${new URL(raw, BASE).pathname}`);
    return new Response(JSON.stringify({ data }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  vi.stubGlobal('fetch', fake);
  return { calls };
}

const UPSTREAM_KEY = 'sk-ant-wiring-secret-value';
const UPSTREAM_BASE = 'https://wiring-canary.invalid/v1';

/** Resolve `/api/me/models` to the real handler with a member session attached. */
function installRealHandler(token: string): { calls: string[] } {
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

function memberToken(username: string): string {
  ensureBootstrapAdmin();
  const member = createUser({ username, password: 'Zx9-Quiet-Vale', role: 'member' });
  return createSession(member.id, { userAgent: 'vitest-me-models-wiring' }).token;
}

function seedRouteInDb(): string {
  const provider = createProvider({
    name: 'Wiring Primary',
    protocol: 'anthropic',
    baseUrl: UPSTREAM_BASE,
    apiKey: UPSTREAM_KEY,
  });
  const route = createRoute({
    publicModelId: 'route-alpha',
    displayName: 'Alpha route',
    description: 'Served by two upstreams',
    targets: [
      { providerId: provider.id, upstreamModelId: 'claude-sonnet-4' },
      { providerId: provider.id, upstreamModelId: 'claude-haiku' },
    ],
  });
  upsertModel({ modelId: 'gpt-4o', provider: 'openai', note: null });
  return route.id;
}

beforeEach(() => {
  prepareGatewayEnv();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the wire decides the marker: a legacy payload still gets one', () => {
  it('lifts provider "route" into kind "route" even when the server sends no kind', async () => {
    const { calls } = stubModelsPayload([
      { modelId: 'legacy-route', displayName: 'Legacy route', provider: 'route', note: null },
      { modelId: 'plain-model', displayName: null, provider: 'openai', note: null },
    ]);
    const models = await getMyModels();

    expect(calls).toEqual(['GET /api/me/models']);
    // The panel only ever reads `kind`; the lift has to happen in the client.
    expect(models.find((model) => model.modelId === 'legacy-route')?.kind).toBe('route');
    expect(models.find((model) => model.modelId === 'plain-model')?.kind).toBeUndefined();

    const markup = renderView(models);
    expect(countOccurrences(markup, ROUTE_KIND_BADGE_TITLE)).toBe(1);
    expect(rowMarkup(markup, 'legacy-route')).toContain(ROUTE_KIND_BADGE_TITLE);
    expect(rowMarkup(markup, 'plain-model')).not.toContain(ROUTE_KIND_BADGE_TITLE);
    expect(markup).toContain(ME_MODELS_ROUTE_LEGEND);
  });

  it('adds no field to a plain row, so an explicit upstream kind renders as before', async () => {
    stubModelsPayload([
      { modelId: 'gpt-4o', displayName: null, provider: 'openai', note: 'chat', kind: 'upstream' },
      { modelId: 'claude', displayName: 'Claude', provider: 'anthropic', note: null },
    ]);
    const models = await getMyModels();

    for (const model of models) expect(Object.keys(model)).not.toContain('kind');
    const markup = renderView(models);
    expect(countOccurrences(markup, ROUTE_KIND_BADGE_TITLE)).toBe(0);
    expect(markup).not.toContain(ROUTE_KIND_BADGE_LABEL);
    expect(markup).not.toContain(ME_MODELS_ROUTE_LEGEND);
    // The rows themselves are intact.
    expect(markup).toContain('Claude');
    expect(markup).toContain('openai');
    expect(markup).toContain('chat');
  });

  it('keeps the marker on a route whose pool was switched off', async () => {
    const routeId = seedRouteInDb();
    // An administrator turns the pool off: the catalog row stays, so the member still sees
    // the name - and it is still an aggregated name.
    updateRoute(routeId, { enabled: false });
    const { calls } = installRealHandler(memberToken('wiring-disabled'));
    const models = await getMyModels();

    expect(calls).toEqual(['GET /api/me/models']);
    expect(models.find((model) => model.modelId === 'route-alpha')?.kind).toBe('route');

    const markup = renderView(models);
    expect(rowMarkup(markup, 'route-alpha')).toContain(ROUTE_KIND_BADGE_TITLE);
    expect(markup).toContain('Alpha route');
    // Nothing about the upstream leaks through the new marker either.
    expect(markup).not.toContain(UPSTREAM_KEY);
    expect(markup).not.toContain('wiring-canary.invalid');
  });
});

describe('the marker stays inside its own row', () => {
  it('sits after the display name and only on the route rows', () => {
    const markup = renderView([ROUTE_ROW, UPSTREAM_ROW, SECOND_ROUTE_ROW]);
    const alpha = rowMarkup(markup, 'route-alpha');
    const beta = rowMarkup(markup, 'route-beta');
    const plain = rowMarkup(markup, 'gpt-4o');

    expect(alpha).toContain(ROUTE_KIND_BADGE_TITLE);
    expect(beta).toContain(ROUTE_KIND_BADGE_TITLE);
    expect(plain).not.toContain(ROUTE_KIND_BADGE_TITLE);
    // `displayName` first: the label, then the marker, never the other way round.
    expect(alpha.indexOf('Alpha route')).toBeLessThan(alpha.indexOf(ROUTE_KIND_BADGE_TITLE));
    expect(beta.indexOf('Beta route')).toBeLessThan(beta.indexOf(ROUTE_KIND_BADGE_TITLE));
  });

  it('draws one marker per route row and one legend for the whole list', () => {
    const markup = renderView([ROUTE_ROW, SECOND_ROUTE_ROW, UPSTREAM_ROW]);
    expect(countOccurrences(markup, ROUTE_KIND_BADGE_TITLE)).toBe(2);
    expect(countOccurrences(markup, ME_MODELS_ROUTE_LEGEND)).toBe(1);
  });

  it('labels a route row without a display name with its id, marker included', () => {
    const nameless: MyModelPublic = {
      modelId: 'route-nameless',
      displayName: null,
      provider: 'route',
      note: null,
      kind: 'route',
    };
    const row = rowMarkup(renderView([nameless]), 'route-nameless');
    expect(row).toContain('route-nameless');
    expect(row).toContain(ROUTE_KIND_BADGE_TITLE);
  });

  it('adds no tab stop and no control to the row', () => {
    const row = rowMarkup(renderView([ROUTE_ROW]), 'route-alpha');
    expect(row).not.toContain('<button');
    expect(row).not.toContain('tabindex');
    expect(row).not.toContain('role="button"');
    // The screen-reader half of the tooltip is plain inline text.
    expect(row).toContain(ROUTE_KIND_BADGE_SR_TEXT);
  });

  it('keeps the plan badge of every tier next to the route marker', () => {
    const tiers: Array<{ tier: UserTier; label: string }> = [
      { tier: 'basic', label: 'Basic' },
      { tier: 'standard', label: 'Standard' },
      { tier: 'premium', label: 'Premium' },
    ];
    for (const { tier, label } of tiers) {
      const markup = renderView([ROUTE_ROW, UPSTREAM_ROW], tier);
      // The header states the plan in full, each row carries its own access badge.
      expect(markup).toContain(`${label} plan`);
      const route = rowMarkup(markup, 'route-alpha');
      expect(route).toContain(`>${label}<`);
      expect(route).toContain(ROUTE_KIND_BADGE_TITLE);
      expect(rowMarkup(markup, 'gpt-4o')).toContain(`>${label}<`);
    }
  });
});
