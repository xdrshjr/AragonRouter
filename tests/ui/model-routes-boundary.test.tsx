/**
 * WP route-console-ui: the seam between the editor, the typed client and the *real*
 * administrator handlers.
 *
 * `model-routes-form.test.ts` proves the form rules in isolation and
 * `model-routes-wire.test.ts` proves the client speaks the published shapes. Neither
 * shows that the two agree with the kernel end to end, which is where a console
 * usually breaks: a payload the form considers legal but the server refuses, a pool
 * order the editor shows one way and the kernel reads another, or an "unavailable"
 * column that disagrees with the preview.
 *
 * Every case below therefore drives the shipped path - `route-form` builds the body,
 * `api.ts` sends it, the actual Next handler stores it, `model-routes.ts` selects the
 * pool - and then renders the result through the real copy layer and components:
 *
 *   - acceptance 3: the editor's fields (display name, description, strategy,
 *     maxAttempts, enabled, prompt, pool order/weight/switch) reach storage unchanged,
 *     and `publicModelId` cannot be changed;
 *   - acceptance 2: the list columns are computed from what was stored;
 *   - acceptance 4: the preview reports the attempt order, the effective prompt and the
 *     reason of every excluded candidate for the stored pool;
 *   - acceptance 5: deleting a route takes its public model name out of `/api/me/models`.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

import * as collectionRoute from '@/app/api/admin/model-routes/route';
import * as itemRoute from '@/app/api/admin/model-routes/[id]/route';
import * as previewRoute from '@/app/api/admin/model-routes/[id]/preview/route';
import * as meModelsRoute from '@/app/api/me/models/route';
import { createProvider } from '@/lib/providers';
import { createSession } from '@/lib/sessions';
import { createUser, ensureBootstrapAdmin } from '@/lib/users';
import {
  ApiError,
  createModelRoute,
  deleteModelRoute,
  describeApiFailure,
  getMyModels,
  listModelRoutes,
  previewModelRoute,
  updateModelRoute,
} from '@/components/console/api';
import type {
  CreateModelRoutePayload,
  ModelRoutePublic,
  MyModelPublic,
  ProviderPublic,
} from '@/components/console/types';
import { PreviewBody } from '@/components/console/routes/RoutePreviewDialog';
import { RouteListTable } from '@/components/console/routes/RouteListTable';
import {
  NO_SYSTEM_PROMPT_LABEL,
  describeAttemptSequence,
  describeDeleteConfirmation,
  describeEffectivePrompt,
  describeExcludedCandidate,
  describePreviewDisabledRoute,
  describeRouteFailure,
  describeRouteUpdatedAt,
  describeTargetSummary,
} from '@/components/console/routes/route-copy';
import {
  addTargetRow,
  buildCreateRouteInput,
  buildUpdateRouteInput,
  createEmptyRouteForm,
  hasRouteFormErrors,
  moveTargetRow,
  patchRouteForm,
  patchTargetRow,
  routeToFormValues,
  validateRouteForm,
  type RouteFormValues,
} from '@/components/console/routes/route-form';
import { SESSION_COOKIE_NAME, prepareGatewayEnv } from './support/admin-harness';

const BASE = 'http://console.test';
const UPSTREAM_KEY = 'sk-ant-upstream-secret-value';
const ANTHROPIC_BASE = 'https://anthropic-base-canary.invalid/v1';
const OPENAI_BASE = 'https://openai-base-canary.invalid/v1';

type Handler = (
  request: Request,
  context?: { params: Promise<Record<string, string>> },
) => Promise<Response> | Response;

interface RecordedCall {
  method: string;
  path: string;
  body: string | null;
}

/**
 * Install a `fetch` stub that resolves every console call to the real handler.
 *
 * `/api/me/models` is mapped too, because acceptance 5 is a statement about *two*
 * surfaces: the name a route exposes to an administrator and the name a member sees in
 * their own model list.
 */
function installGateway(token: string | null): { calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fake = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, BASE);
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' ? init.body : null;
    calls.push({ method, path: `${url.pathname}${url.search}`, body });

    const headers = new Headers(init?.headers as ConstructorParameters<typeof Headers>[0]);
    if (token !== null) headers.set('cookie', `${SESSION_COOKIE_NAME}=${token}`);
    const request = new Request(url, { method, headers, body: body ?? undefined });

    if (url.pathname === '/api/me/models') return meModelsRoute.GET(request);
    const handler = resolveAdminHandler(url.pathname, method);
    return handler(request, paramsFor(url.pathname));
  }) as typeof fetch;
  vi.stubGlobal('fetch', fake);
  return { calls };
}

/** `/api/admin/model-routes/**` - the three modules of C-ADMIN-ROUTE-API. */
function resolveAdminHandler(pathname: string, method: string): Handler {
  if (pathname === '/api/admin/model-routes') {
    const handler = method === 'GET' ? collectionRoute.GET : collectionRoute.POST;
    return handler as Handler;
  }
  if (/^\/api\/admin\/model-routes\/[^/]+\/preview$/.test(pathname)) {
    return previewRoute.POST as Handler;
  }
  if (/^\/api\/admin\/model-routes\/[^/]+$/.test(pathname)) {
    if (method === 'GET') return itemRoute.GET as Handler;
    if (method === 'PATCH') return itemRoute.PATCH as Handler;
    if (method === 'DELETE') return itemRoute.DELETE as Handler;
  }
  throw new Error(`route console boundary: unmapped ${method} ${pathname}`);
}

function paramsFor(pathname: string): { params: Promise<Record<string, string>> } | undefined {
  const match = /^\/api\/admin\/model-routes\/([^/]+)(?:\/preview)?$/.exec(pathname);
  if (!match?.[1]) return undefined;
  return { params: Promise.resolve({ id: decodeURIComponent(match[1]) }) };
}

function makeProvider(protocol: 'anthropic' | 'openai', name: string): ProviderPublic {
  return createProvider({
    name,
    protocol,
    baseUrl: protocol === 'anthropic' ? ANTHROPIC_BASE : OPENAI_BASE,
    apiKey: UPSTREAM_KEY,
  });
}

function adminToken(): string {
  const admin = ensureBootstrapAdmin();
  return createSession(admin.id, { userAgent: 'vitest-routes-boundary' }).token;
}

/** The form a browser would hold after opening the "add route" dialog. */
function editorForm(
  providerId: string,
  fields: Partial<RouteFormValues> = {},
): RouteFormValues {
  const base = createEmptyRouteForm(providerId);
  const [row] = base.targets;
  if (!row) throw new Error('the empty form must start with one target row');
  const form = patchRouteForm(base, {
    publicModelId: 'aragon-fast',
    displayName: 'Fast chat',
    description: 'Short answers',
    systemPrompt: 'Be brief.',
    strategy: 'failover',
    maxAttempts: '2',
    ...fields,
  });
  return patchTargetRow(form, row.key, {
    upstreamModelId: 'claude-sonnet-4',
    weight: '3',
  });
}

function first<T>(items: readonly T[], what: string): T {
  const [head] = items;
  if (head === undefined) throw new Error(`expected at least one ${what}`);
  return head;
}

/** Render the list with the real callbacks stubbed out (this file tests rendering only). */
function renderList(routes: readonly ModelRoutePublic[]): string {
  return renderToStaticMarkup(
    <RouteListTable
      routes={routes}
      pendingIds={new Set()}
      enabledOverrides={{}}
      onToggleEnabled={() => undefined}
      onEdit={() => undefined}
      onPreview={() => undefined}
      onDelete={() => undefined}
      onAddRoute={() => undefined}
    />,
  );
}

function renderNode(node: ReactNode): string {
  return renderToStaticMarkup(<>{node}</>);
}

beforeEach(() => {
  prepareGatewayEnv();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the editor form drives the real admin API', () => {
  it('stores exactly what the form describes and lists it back', async () => {
    const provider = makeProvider('anthropic', 'Primary');
    const { calls } = installGateway(adminToken());

    const form = editorForm(provider.id, { strategy: 'weighted', maxAttempts: '3' });
    // The editor refuses nothing about its own valid form...
    expect(hasRouteFormErrors(validateRouteForm(form, 'create'))).toBe(false);
    const payload: CreateModelRoutePayload = buildCreateRouteInput(form);
    const created = await createModelRoute(payload);

    // ...and the published POST body is the one the kernel accepts.
    expect(Object.keys(payload).sort()).toEqual([
      'description',
      'displayName',
      'enabled',
      'maxAttempts',
      'publicModelId',
      'strategy',
      'systemPrompt',
      'targets',
    ]);
    const post = calls.find((call) => call.method === 'POST');
    expect(post?.path).toBe('/api/admin/model-routes');
    expect(created.publicModelId).toBe('aragon-fast');
    expect(created.displayName).toBe('Fast chat');
    expect(created.description).toBe('Short answers');
    expect(created.systemPrompt).toBe('Be brief.');
    expect(created.strategy).toBe('weighted');
    expect(created.maxAttempts).toBe(3);
    expect(created.enabled).toBe(true);
    expect(created.targets[0]).toMatchObject({
      providerId: provider.id,
      upstreamModelId: 'claude-sonnet-4',
      weight: 3,
      enabled: true,
      position: 0,
    });

    // Pulling the stored row back into the editor is a lossless round trip.
    const stored = first(await listModelRoutes(), 'route');
    const reloaded = routeToFormValues(stored);
    expect(reloaded.publicModelId).toBe('aragon-fast');
    expect(reloaded.displayName).toBe('Fast chat');
    expect(reloaded.description).toBe('Short answers');
    expect(reloaded.systemPrompt).toBe('Be brief.');
    expect(reloaded.strategy).toBe('weighted');
    expect(reloaded.maxAttempts).toBe('3');
    expect(reloaded.targets.map((row) => row.upstreamModelId)).toEqual(['claude-sonnet-4']);
    expect(reloaded.targets.map((row) => row.weight)).toEqual(['3']);

    // Acceptance 2: the list columns come from what was stored.
    const markup = renderList(await listModelRoutes());
    expect(markup).toContain('aragon-fast');
    expect(markup).toContain('Fast chat');
    expect(markup).toContain('Weighted');
    expect(markup).toContain('3 attempts');
    expect(markup).toContain(describeTargetSummary(stored));
    expect(markup).toContain('system prompt');
    expect(markup).toContain(describeRouteUpdatedAt(stored));
    expect(markup).toMatch(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/);
    expect(markup).toContain('aria-checked="true"');
    // No credential or base_url of the pool ever reaches the table.
    expect(markup).not.toContain(UPSTREAM_KEY);
    expect(markup).not.toContain('anthropic-base-canary.invalid');
  });

  it('refuses a form the kernel would refuse, and sends nothing', async () => {
    const provider = makeProvider('anthropic', 'Primary');
    const { calls } = installGateway(adminToken());

    // Local rules first: a blank public model name and an empty upstream id.
    const form = editorForm(provider.id);
    const [row] = form.targets;
    if (!row) throw new Error('unreachable');
    const blankName = editorForm(provider.id, { publicModelId: '   ' });
    expect(validateRouteForm(blankName, 'create').publicModelId).toContain('required');
    const blankTarget = patchTargetRow(form, row.key, {
      upstreamModelId: '  ',
    });
    expect(validateRouteForm(blankTarget, 'create').targets[row.key]?.upstreamModelId).toContain(
      'required',
    );
    expect(calls).toEqual([]);

    // The server stays the authority for the rule the console cannot see locally: the
    // name must be unique. Its own sentence is what the operator reads.
    await createModelRoute(buildCreateRouteInput(editorForm(provider.id)));
    const duplicate = await createModelRoute(
      buildCreateRouteInput(editorForm(provider.id, { publicModelId: 'ARAGON-FAST' })),
    ).catch((error: unknown) => error);
    expect(duplicate).toBeInstanceOf(ApiError);
    expect((duplicate as ApiError).status).toBe(400);
    expect(describeRouteFailure(duplicate)).toContain('already in use');
  });

  it('never sends the immutable public model name on update', async () => {
    const provider = makeProvider('anthropic', 'Primary');
    const { calls } = installGateway(adminToken());
    const created = await createModelRoute(buildCreateRouteInput(editorForm(provider.id)));

    const stored = first(await listModelRoutes(), 'route');
    const form = routeToFormValues(stored);
    expect(form.publicModelId).toBe('aragon-fast');
    // The editor's edit form validates nothing about the (read-only) name...
    expect(validateRouteForm(form, 'edit').publicModelId).toBeNull();
    // ...and the payload has no field for it.
    const saved = await updateModelRoute(
      created.id,
      buildUpdateRouteInput(patchRouteForm(form, { displayName: 'Faster chat' })),
    );
    expect(saved.displayName).toBe('Faster chat');
    expect(saved.publicModelId).toBe('aragon-fast');

    const patch = calls.find((call) => call.method === 'PATCH');
    expect(patch?.path).toBe(`/api/admin/model-routes/${created.id}`);
    expect(patch?.body ?? '').not.toContain('publicModelId');
  });

  it('reordering the pool changes the attempt order the preview reports', async () => {
    const provider = makeProvider('anthropic', 'Primary');
    installGateway(adminToken());
    const created = await createModelRoute(buildCreateRouteInput(editorForm(provider.id)));

    // Load the stored route into the editor and append a second target, the way the
    // pool editor does when an operator clicks "Add target".
    const stored = first(await listModelRoutes(), 'route');
    const form = routeToFormValues(stored);
    const added = addTargetRow(form, provider.id);
    const secondRow = added.targets[1];
    if (!secondRow) throw new Error('expected the appended row');
    const twoTargets = patchTargetRow(added, secondRow.key, {
      upstreamModelId: 'claude-haiku',
    });
    await updateModelRoute(created.id, buildUpdateRouteInput(twoTargets));

    const before = await previewModelRoute(created.id, 'anthropic');
    expect(describeAttemptSequence(before)).toEqual([
      '1. Primary · claude-sonnet-4',
      '2. Primary · claude-haiku',
    ]);

    // The operator moves the second row up: that *is* the failover priority edit.
    const moved = moveTargetRow(twoTargets, secondRow.key, -1);
    expect(moved.targets[0]?.upstreamModelId).toBe('claude-haiku');
    const saved = await updateModelRoute(created.id, buildUpdateRouteInput(moved));
    expect(saved.targets.map((target) => target.upstreamModelId)).toEqual([
      'claude-haiku',
      'claude-sonnet-4',
    ]);
    expect(saved.targets.map((target) => target.position)).toEqual([0, 1]);

    const after = await previewModelRoute(created.id, 'anthropic');
    expect(describeAttemptSequence(after)).toEqual([
      '1. Primary · claude-haiku',
      '2. Primary · claude-sonnet-4',
    ]);
    const markup = renderNode(<PreviewBody preview={after} />);
    expect(markup).toContain('claude-haiku');
    expect(markup).toContain('first attempt');
    expect(markup).toContain('attempt 2');
  });

  it('switching a target off shows up as unavailable in the list and as a reason in the preview', async () => {
    const provider = makeProvider('anthropic', 'Primary');
    installGateway(adminToken());
    await createModelRoute(buildCreateRouteInput(editorForm(provider.id)));

    const stored = first(await listModelRoutes(), 'route');
    const form = routeToFormValues(stored);
    const added = addTargetRow(form, provider.id);
    const newRow = added.targets[1];
    if (!newRow) throw new Error('expected the appended row');
    const withSecond = patchTargetRow(added, newRow.key, {
      upstreamModelId: 'claude-haiku',
      enabled: false,
    });
    await updateModelRoute(stored.id, buildUpdateRouteInput(withSecond));

    const [after] = await listModelRoutes();
    if (!after) throw new Error('the route must still be listed');
    expect(after.targets.map((target) => target.enabled)).toEqual([true, false]);
    expect(describeTargetSummary(after)).toBe('2 targets · 1 unavailable');
    const markup = renderList([after]);
    expect(markup).toContain('2 targets · 1 unavailable');
    expect(markup).toContain('1 target switched off');

    const preview = await previewModelRoute(after.id, 'anthropic');
    expect(preview.selected.map((target) => target.upstreamModelId)).toEqual(['claude-sonnet-4']);
    const excluded = first(
      preview.candidates.filter((candidate) => !candidate.eligible),
      'excluded candidate',
    );
    expect(excluded.reason).toBe('target_disabled');
    expect(preview.candidates).toHaveLength(2);
    const rendered = renderNode(<PreviewBody preview={preview} />);
    expect(rendered).toContain(describeExcludedCandidate(excluded).label);
    expect(rendered).toContain('target is switched off');
    expect(rendered).toContain('excluded');
  });

  it('clearing the prompt stops the injection the preview reports', async () => {
    const provider = makeProvider('anthropic', 'Primary');
    installGateway(adminToken());
    await createModelRoute(buildCreateRouteInput(editorForm(provider.id)));

    const stored = first(await listModelRoutes(), 'route');
    const form = routeToFormValues(stored);
    const cleared = patchRouteForm(form, { systemPrompt: '   ' });
    // A blank prompt is legal: it means "forward the body untouched".
    expect(hasRouteFormErrors(validateRouteForm(cleared, 'edit'))).toBe(false);
    const payload = buildUpdateRouteInput(cleared);
    expect(payload.systemPrompt).toBeNull();
    await updateModelRoute(stored.id, payload);

    const preview = await previewModelRoute(stored.id, 'anthropic');
    expect(preview.effectiveSystemPrompt).toBeNull();
    expect(describeEffectivePrompt(preview)).toEqual({
      injects: false,
      body: NO_SYSTEM_PROMPT_LABEL,
    });
    expect(renderNode(<PreviewBody preview={preview} />)).toContain(NO_SYSTEM_PROMPT_LABEL);

    // Setting it again is the other direction of the same contract.
    const restored = await updateModelRoute(stored.id, {
      systemPrompt: 'Answer in French.',
    });
    expect(restored.systemPrompt).toBe('Answer in French.');
    const second = await previewModelRoute(stored.id, 'anthropic');
    expect(describeEffectivePrompt(second)).toEqual({
      injects: true,
      body: 'Answer in French.',
    });
    expect(describeTargetSummary(stored)).toBe('1 target');
  });

  it('a route switched off in the editor is not matched by the relay', async () => {
    const provider = makeProvider('anthropic', 'Primary');
    installGateway(adminToken());
    await createModelRoute(buildCreateRouteInput(editorForm(provider.id)));

    const stored = first(await listModelRoutes(), 'route');
    const form = routeToFormValues(stored);
    // The list's enable switch patches one field, exactly like the editor's toggle.
    const saved = await updateModelRoute(stored.id, {
      enabled: !form.enabled,
    });
    expect(saved.enabled).toBe(false);

    const preview = await previewModelRoute(stored.id, 'anthropic');
    expect(preview.enabled).toBe(false);
    expect(describePreviewDisabledRoute(preview)).toContain('switched off');
    expect(renderNode(<PreviewBody preview={preview} />)).toContain('switched off');

    const markup = renderList(await listModelRoutes());
    expect(markup).toContain('aria-checked="false"');
    expect(markup).toContain('Off');
  });

  it('deleting a route removes its public model name from the member model list', async () => {
    const provider = makeProvider('anthropic', 'Primary');
    installGateway(adminToken());
    const created = await createModelRoute(buildCreateRouteInput(editorForm(provider.id)));

    const beforeDelete: MyModelPublic[] = await getMyModels();
    expect(beforeDelete.map((model) => model.modelId)).toContain('aragon-fast');
    expect(first(beforeDelete, 'member model').kind).toBe('route');

    // The confirmation an operator reads is built from the stored row, not from the
    // values the table happened to render.
    const stored = first(await listModelRoutes(), 'route');
    const confirmation = describeDeleteConfirmation(stored);
    expect(confirmation).toContain(stored.publicModelId);
    expect(confirmation).toContain(describeTargetSummary(stored));
    expect(confirmation).toContain('disabled rather than removed');

    await deleteModelRoute(created.id);
    expect(await listModelRoutes()).toEqual([]);
    const afterDelete = await getMyModels();
    expect(afterDelete.map((model) => model.modelId)).not.toContain('aragon-fast');
  });
});

describe('the editor mirrors the kernel limits (C-ROUTE-CORE)', () => {
  it('publishes exactly the numbers and vocabulary the kernel enforces', async () => {
    const [consoleTypes, kernel] = await Promise.all([
      import('@/components/console/types'),
      import('@/lib/model-routes'),
    ]);
    // A drifted mirror would let the editor refuse a legal value (or promise one the
    // server rejects), so every published limit is pinned against the kernel's own export.
    const pairs: [string, number, number][] = [
      ['publicModelId', consoleTypes.ROUTE_PUBLIC_MODEL_ID_MAX_LENGTH, kernel.ROUTE_PUBLIC_MODEL_ID_MAX_LENGTH],
      ['displayName', consoleTypes.ROUTE_DISPLAY_NAME_MAX_LENGTH, kernel.ROUTE_DISPLAY_NAME_MAX_LENGTH],
      ['description', consoleTypes.ROUTE_DESCRIPTION_MAX_LENGTH, kernel.ROUTE_DESCRIPTION_MAX_LENGTH],
      ['systemPrompt', consoleTypes.ROUTE_SYSTEM_PROMPT_MAX_LENGTH, kernel.ROUTE_SYSTEM_PROMPT_MAX_LENGTH],
      ['upstreamModelId', consoleTypes.ROUTE_UPSTREAM_MODEL_ID_MAX_LENGTH, kernel.ROUTE_UPSTREAM_MODEL_ID_MAX_LENGTH],
      ['targets min', consoleTypes.ROUTE_TARGETS_MIN, kernel.ROUTE_TARGETS_MIN],
      ['targets max', consoleTypes.ROUTE_TARGETS_MAX, kernel.ROUTE_TARGETS_MAX],
      ['weight min', consoleTypes.ROUTE_TARGET_WEIGHT_MIN, kernel.ROUTE_TARGET_WEIGHT_MIN],
      ['weight max', consoleTypes.ROUTE_TARGET_WEIGHT_MAX, kernel.ROUTE_TARGET_WEIGHT_MAX],
      ['default weight', consoleTypes.DEFAULT_ROUTE_TARGET_WEIGHT, kernel.DEFAULT_ROUTE_TARGET_WEIGHT],
      ['attempts min', consoleTypes.ROUTE_MAX_ATTEMPTS_MIN, kernel.ROUTE_MAX_ATTEMPTS_MIN],
      ['attempts max', consoleTypes.ROUTE_MAX_ATTEMPTS_MAX, kernel.ROUTE_MAX_ATTEMPTS_MAX],
      ['default attempts', consoleTypes.DEFAULT_ROUTE_MAX_ATTEMPTS, kernel.DEFAULT_ROUTE_MAX_ATTEMPTS],
    ];
    for (const [label, published, enforced] of pairs) {
      expect(published, `${label} drifted from the kernel`).toBe(enforced);
    }
    expect(consoleTypes.ROUTING_STRATEGIES).toEqual(kernel.ROUTING_STRATEGIES);
    expect(consoleTypes.ROUTE_CATALOG_PROVIDER).toBe(kernel.ROUTE_CATALOG_PROVIDER);
    expect(consoleTypes.isRoutingStrategy('weighted')).toBe(true);
    expect(consoleTypes.isRoutingStrategy('nonsense')).toBe(false);

    // The defaults are not exported by the kernel, so they are pinned to the behaviour:
    // a create without `strategy`/`maxAttempts` must land on the values the console shows.
    const provider = makeProvider('anthropic', 'Primary');
    installGateway(adminToken());
    const created = await createModelRoute({
      publicModelId: 'aragon-defaults',
      targets: [{ providerId: provider.id, upstreamModelId: 'claude-sonnet-4' }],
    });
    expect(created.strategy).toBe(consoleTypes.DEFAULT_ROUTING_STRATEGY);
    expect(created.maxAttempts).toBe(consoleTypes.DEFAULT_ROUTE_MAX_ATTEMPTS);
    expect(created.targets[0]?.weight).toBe(consoleTypes.DEFAULT_ROUTE_TARGET_WEIGHT);
    expect(created.targets[0]?.enabled).toBe(true);
  });

  it('counts the prompt the way the kernel stores it, and the kernel agrees at the edge', async () => {
    const kernel = await import('@/lib/model-routes');
    const provider = makeProvider('anthropic', 'Primary');
    installGateway(adminToken());

    const base = editorForm(provider.id);
    const atLimit = patchRouteForm(base, {
      systemPrompt: 'p'.repeat(kernel.ROUTE_SYSTEM_PROMPT_MAX_LENGTH),
    });
    expect(validateRouteForm(atLimit, 'create').systemPrompt).toBeNull();
    const created = await createModelRoute(buildCreateRouteInput(atLimit));
    expect(created.systemPrompt?.length).toBe(kernel.ROUTE_SYSTEM_PROMPT_MAX_LENGTH);

    // One character more: the editor refuses locally…
    const overLimit = patchRouteForm(base, {
      publicModelId: 'aragon-over-limit',
      systemPrompt: 'p'.repeat(kernel.ROUTE_SYSTEM_PROMPT_MAX_LENGTH + 1),
    });
    expect(validateRouteForm(overLimit, 'create').systemPrompt).toContain(
      String(kernel.ROUTE_SYSTEM_PROMPT_MAX_LENGTH),
    );
    // …and the server, which is the authority, refuses the same value with its own rule.
    const refused = await createModelRoute({
      publicModelId: 'aragon-over-limit',
      systemPrompt: 'p'.repeat(kernel.ROUTE_SYSTEM_PROMPT_MAX_LENGTH + 1),
      targets: [{ providerId: provider.id, upstreamModelId: 'claude-sonnet-4' }],
    }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ApiError);
    expect((refused as ApiError).status).toBe(400);
    expect(describeRouteFailure(refused)).toContain(
      `at most ${kernel.ROUTE_SYSTEM_PROMPT_MAX_LENGTH} characters`,
    );
  });

  it('refuses an over-long display name on both sides of the boundary', async () => {
    const kernel = await import('@/lib/model-routes');
    const provider = makeProvider('anthropic', 'Primary');
    installGateway(adminToken());

    const long = 'd'.repeat(kernel.ROUTE_DISPLAY_NAME_MAX_LENGTH + 1);
    const form = editorForm(provider.id, { displayName: long });
    expect(validateRouteForm(form, 'create').displayName).toContain(
      String(kernel.ROUTE_DISPLAY_NAME_MAX_LENGTH),
    );

    const refused = await createModelRoute({
      publicModelId: 'aragon-long-name',
      displayName: long,
      targets: [{ providerId: provider.id, upstreamModelId: 'claude-sonnet-4' }],
    }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ApiError);
    expect((refused as ApiError).status).toBe(400);
    expect(describeRouteFailure(refused)).toContain(
      `at most ${kernel.ROUTE_DISPLAY_NAME_MAX_LENGTH} characters`,
    );
  });
});

describe('failure hygiene of the route surface', () => {
  /** Answer every console request with one hand-written response. */
  function stubResponse(status: number, body: string): void {
    vi.stubGlobal(
      'fetch',
      (async () =>
        new Response(body, {
          status,
          headers: { 'content-type': 'text/html' },
        })) as typeof fetch,
    );
  }

  it('never echoes the raw body of an unexpected server error', async () => {
    const canary = 'sk-live-canary-9f8e7d6c';
    stubResponse(500, `<html><body>upstream exploded ${canary}</body></html>`);
    const failure = await listModelRoutes().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    const message = describeRouteFailure(failure);
    expect((failure as ApiError).status).toBe(500);
    // A canned, readable sentence - not the payload, not a stack, not the canary.
    expect(message).toBe('The server reported an internal error. Check the server output.');
    expect(message).not.toContain(canary);
    expect(JSON.stringify(failure)).not.toContain(canary);
  });

  it('keeps the published envelope message and drops everything else', async () => {
    stubResponse(400, JSON.stringify({ error: { message: 'displayName must be at most 120 characters', detail: 'x' } }));
    const failure = await createModelRoute({ publicModelId: 'x', targets: [] }).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(ApiError);
    expect(describeRouteFailure(failure)).toBe('displayName must be at most 120 characters');
    expect(describeApiFailure(failure)).not.toContain('detail');
  });

  it('reports a malformed success body as a protocol fault instead of rendering it', async () => {
    stubResponse(200, '<html>not json</html>');
    const failure = await listModelRoutes().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).kind).toBe('protocol');
    expect(describeRouteFailure(failure)).toBe('The server returned an empty or malformed response.');
    expect(describeRouteFailure(failure)).not.toContain('<html>');
  });

  it('translates the real 404 and the real 403 into readable copy', async () => {
    const provider = makeProvider('anthropic', 'Primary');
    installGateway(adminToken());
    await createModelRoute(buildCreateRouteInput(editorForm(provider.id)));

    const missing = await previewModelRoute('route-that-does-not-exist', 'anthropic').catch(
      (error: unknown) => error,
    );
    expect(missing).toBeInstanceOf(ApiError);
    expect((missing as ApiError).status).toBe(404);
    expect(describeRouteFailure(missing)).toContain('not found');

    // The same surface for a member: the API answers 403 and the console says why.
    ensureBootstrapAdmin();
    const member = createUser({
      username: 'route-reader',
      password: 'Zx9-Quiet-Vale',
      role: 'member',
    });
    installGateway(createSession(member.id, { userAgent: 'vitest-routes-boundary' }).token);
    const refused = await previewModelRoute('anything', 'anthropic').catch(
      (error: unknown) => error,
    );
    expect(refused).toBeInstanceOf(ApiError);
    expect((refused as ApiError).status).toBe(403);
    expect(describeRouteFailure(refused)).toBe(
      'Administrator access required. Ask an administrator to grant your account the admin role.',
    );
  });
});
