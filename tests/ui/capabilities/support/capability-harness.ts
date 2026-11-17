/// <reference types="vite/client" />
/**
 * A `fetch` that drives the REAL `/api/admin/**` route handlers of the media plane.
 *
 * The console client uses relative URLs, so installing this on `globalThis.fetch` is all a
 * contract test needs: the request leaves the typed client, enters the real handler (guard,
 * validation, `view.ts` mapping, SQLite) and the answer comes back through the real transport.
 * Routes are discovered from the file tree, so a route added later is reachable without
 * touching this file. Every other URL goes to `setUpstream`'s stub (the provider's own API).
 */

import { vi } from 'vitest';
import { SESSION_COOKIE } from '@/lib/sessions';
import { adminHeaders, bootstrapAdmin, prepareTestEnv } from '../../../unit/test-helpers';

type Handler = (request: Request, context?: { params: Promise<Record<string, string>> }) => Response | Promise<Response>;
type RouteModule = Partial<Record<string, Handler>>;

const ROUTE_LOADERS = import.meta.glob<RouteModule>('../../../../src/app/api/admin/**/route.ts', {
  eager: true,
});

interface MountedRoute {
  /** `/capability-providers/[id]/test`, relative to `/api/admin`. */
  pattern: string;
  module: RouteModule;
}

const ROUTES: MountedRoute[] = Object.entries(ROUTE_LOADERS).map(([file, module]) => ({
  pattern: file.split('/src/app/api/admin')[1]?.replace(/\/route\.ts$/, '') ?? '',
  module,
}));

const BASE_URL = 'http://console.test';

function specificity(route: MountedRoute): number {
  return route.pattern.split('/').filter((segment) => !segment.startsWith('[')).length;
}

function paramsOf(route: MountedRoute, path: string): Record<string, string> | null {
  const wanted = route.pattern.split('/');
  const given = path.split('/');
  if (wanted.length !== given.length) return null;
  const params: Record<string, string> = {};
  for (let index = 0; index < wanted.length; index += 1) {
    const segment = wanted[index] ?? '';
    const value = given[index] ?? '';
    if (segment.startsWith('[')) params[segment.slice(1, -1)] = decodeURIComponent(value);
    else if (segment !== value) return null;
  }
  return params;
}

function resolve(path: string, method: string): { route: MountedRoute; params: Record<string, string> } {
  const matches = ROUTES.filter((route) => route.module[method] !== undefined)
    .map((route) => ({ route, params: paramsOf(route, path) }))
    .filter((entry): entry is { route: MountedRoute; params: Record<string, string> } => entry.params !== null)
    .sort((left, right) => specificity(right.route) - specificity(left.route));
  const best = matches[0];
  if (!best) throw new Error(`capability-harness: no ${method} handler for /api/admin${path}`);
  return best;
}

export type UpstreamHandler = (request: Request) => Response | Promise<Response>;

export interface CapabilityHarness {
  /** Every admin request the client sent, in order. */
  calls: Array<{ method: string; path: string; body: unknown }>;
  /** Answer the provider-side requests (probes, live tests); unset means "no network". */
  setUpstream: (handler: UpstreamHandler | null) => void;
  /** Send a request exactly like the client does and read the parsed answer. */
  raw: (method: string, path: string, body?: unknown) => Promise<{ status: number; json: unknown }>;
  /** The id of the signed-in administrator. */
  adminId: string;
}

/** Start from an empty in-memory database with an administrator session, and install `fetch`. */
export function installCapabilityHarness(): CapabilityHarness {
  prepareTestEnv();
  const admin = bootstrapAdmin();
  const headers = adminHeaders();
  const cookie = headers.cookie ?? `${SESSION_COOKIE}=`;
  let upstream: UpstreamHandler | null = null;
  const calls: CapabilityHarness['calls'] = [];

  const harnessFetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, BASE_URL);
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' ? init.body : undefined;
    if (!url.pathname.startsWith('/api/admin')) {
      if (!upstream) throw new Error(`capability-harness: unexpected request to ${url.href}`);
      return upstream(new Request(url, { method, headers: init?.headers as HeadersInit, body }));
    }
    const path = url.pathname.slice('/api/admin'.length);
    calls.push({ method, path: `${path}${url.search}`, body: body === undefined ? undefined : JSON.parse(body) });
    const { route, params } = resolve(path, method);
    const request = new Request(url, {
      method,
      headers: { 'content-type': 'application/json', cookie },
      body,
    });
    const handler = route.module[method] as Handler;
    return handler(request, { params: Promise.resolve(params) });
  }) as typeof fetch;

  vi.stubGlobal('fetch', harnessFetch);

  return {
    calls,
    setUpstream: (handler) => {
      upstream = handler;
    },
    raw: async (method, path, body) => {
      const response = await harnessFetch(`/api/admin${path}`, {
        method,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      return { status: response.status, json: text ? (JSON.parse(text) as unknown) : null };
    },
    adminId: admin.id,
  };
}
