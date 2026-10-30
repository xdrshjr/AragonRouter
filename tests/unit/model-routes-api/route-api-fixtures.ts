import * as collectionRoute from '@/app/api/admin/model-routes/route';
import * as itemRoute from '@/app/api/admin/model-routes/[id]/route';
import * as previewRouteHandler from '@/app/api/admin/model-routes/[id]/preview/route';
import { createRoute } from '@/lib/model-routes';
import { createProvider } from '@/lib/providers';
import type { ModelRouteInput, ModelRoutePublic, Protocol, ProviderPublic } from '@/lib/types';
import {
  UPSTREAM_ANTHROPIC_KEY,
  UPSTREAM_OPENAI_KEY,
  jsonRequest,
  routeContext,
} from '../test-helpers';

/**
 * Fixtures for the C-ADMIN-ROUTE-API suite.
 *
 * Every case drives the **real** handlers against a `:memory:` database: no handler is
 * mocked, sessions are real `user_sessions` rows, and provider credentials are the shared
 * unit-test values. The base URLs are unroutable `.invalid` canaries, so a leak test can
 * look for them by name and nothing can accidentally reach a real upstream.
 */

export const BASE = 'http://localhost';
export const ANTHROPIC_BASE_CANARY = 'https://anthropic-base-canary.invalid/v1';
export const OPENAI_BASE_CANARY = 'https://openai-base-canary.invalid/v1';
/** Fixed clock for fixtures created through the kernel (2023-11-14T22:13:20Z). */
export const ROUTE_NOW = 1_700_000_000_000;

/** A real provider row, with a canary base URL and the shared upstream test key. */
export function makeProvider(protocol: Protocol, name: string): ProviderPublic {
  return createProvider({
    name,
    protocol,
    baseUrl: protocol === 'anthropic' ? ANTHROPIC_BASE_CANARY : OPENAI_BASE_CANARY,
    apiKey: protocol === 'anthropic' ? UPSTREAM_ANTHROPIC_KEY : UPSTREAM_OPENAI_KEY,
  });
}

/** A route created through the kernel, with a pinned clock so ordering is reproducible. */
export function makeRoute(input: ModelRouteInput, now: number = ROUTE_NOW): ModelRoutePublic {
  return createRoute(input, now);
}

/**
 * Read one item with a hard failure instead of `undefined`.
 *
 * The unit tsconfig enables `noUncheckedIndexedAccess`, so `rows[0]` is `T | undefined`.
 * In a test that has already asserted the length, indexing should read as the assertion it
 * is rather than spreading `?.` and `!` through every expectation.
 */
export function at<T>(items: readonly T[], index: number): T {
  const value = items[index];
  if (value === undefined) {
    throw new Error(`expected an item at index ${index}, received ${items.length}`);
  }
  return value;
}

/** The smallest valid create payload for one provider. */
export function routeBody(
  provider: ProviderPublic,
  publicModelId = 'route-alpha',
  overrides: Partial<ModelRouteInput> = {},
): ModelRouteInput {
  return {
    publicModelId,
    targets: [{ providerId: provider.id, upstreamModelId: 'claude-3-5-sonnet' }],
    ...overrides,
  };
}

export function callList(headers: Record<string, string> = {}): Promise<Response> {
  return collectionRoute.GET(
    jsonRequest(`${BASE}/api/admin/model-routes`, { method: 'GET', headers }),
  );
}

/** `body` may be any JSON value, or a raw string to exercise the JSON parser. */
export function callCreate(body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return collectionRoute.POST(jsonRequest(`${BASE}/api/admin/model-routes`, { body, headers }));
}

export function callGet(id: string, headers: Record<string, string> = {}): Promise<Response> {
  return itemRoute.GET(
    jsonRequest(`${BASE}/api/admin/model-routes/${id}`, { method: 'GET', headers }),
    routeContext({ id }),
  );
}

export function callPatch(
  id: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return itemRoute.PATCH(
    jsonRequest(`${BASE}/api/admin/model-routes/${id}`, { method: 'PATCH', body, headers }),
    routeContext({ id }),
  );
}

export function callDelete(id: string, headers: Record<string, string> = {}): Promise<Response> {
  return itemRoute.DELETE(
    jsonRequest(`${BASE}/api/admin/model-routes/${id}`, { method: 'DELETE', headers }),
    routeContext({ id }),
  );
}

/** `query` is the raw query string (`'?protocol=openai'`) of the preview endpoint. */
export function callPreview(
  id: string,
  headers: Record<string, string> = {},
  query = '',
): Promise<Response> {
  return previewRouteHandler.POST(
    jsonRequest(`${BASE}/api/admin/model-routes/${id}/preview${query}`, { headers }),
    routeContext({ id }),
  );
}
