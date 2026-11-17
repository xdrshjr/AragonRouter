/**
 * AC-26 / lesson L-14: nothing is "written but not wired".
 *
 *  1. every `/api/admin/capability*`, `/api/admin/media-assets*` and `/api/me/media/*` route
 *     (and every HTTP method it exports) is called by at least one console API function;
 *  2. every request the console client can make to those prefixes lands on a route that
 *     exists (no function pointing at a path nobody serves);
 *  3. every exported function of the admin client is used by at least one component.
 *
 * (1) and (2) are measured, not read: each exported client function is *called* against a
 * recording `fetch`, so a path assembled from pieces is judged by the request it really sends.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '@/components/console/api';
import * as capabilityClient from '@/components/console/api/capability';
import * as capabilityMediaClient from '@/components/console/api/capability-media';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const SRC = join(REPO, 'src');
const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

interface RouteFile {
  /** `/api/admin/capability-providers/[id]/test` */
  path: string;
  methods: string[];
}

function walk(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, found);
    else found.push(full);
  }
  return found;
}

function isMediaRoute(path: string): boolean {
  return (
    path.startsWith('/api/admin/capabilit') ||
    path.startsWith('/api/admin/capability-') ||
    path.startsWith('/api/admin/media-assets') ||
    path.startsWith('/api/me/media/')
  );
}

function listMediaRoutes(): RouteFile[] {
  const apiDir = join(SRC, 'app', 'api');
  return walk(apiDir)
    .filter((file) => file.endsWith(`${sep}route.ts`))
    .map((file) => ({
      path: `/${relative(join(SRC, 'app'), file).split(sep).slice(0, -1).join('/')}`,
      source: readFileSync(file, 'utf8'),
    }))
    .filter((route) => isMediaRoute(route.path))
    .map((route) => ({
      path: route.path,
      methods: HTTP_METHODS.filter((method) =>
        new RegExp(`export\\s+(async\\s+)?function\\s+${method}\\b`).test(route.source),
      ),
    }));
}

/** Literal segments count more than `[param]` ones: `credentials/bulk` beats `credentials/[id]`. */
function specificity(route: RouteFile): number {
  return route.path.split('/').filter((segment) => !segment.startsWith('[')).length;
}

function matches(route: RouteFile, requestPath: string): boolean {
  const pattern = route.path
    .split('/')
    .map((segment) => (segment.startsWith('[') ? '[^/]+' : segment.replace(/[.*+?^${}()|\\]/g, '\\$&')))
    .join('/');
  return new RegExp(`^${pattern}$`).test(requestPath);
}

function routeFor(routes: readonly RouteFile[], method: string, requestPath: string): RouteFile | null {
  const candidates = routes.filter(
    (route) => route.methods.includes(method) && matches(route, requestPath),
  );
  candidates.sort((left, right) => specificity(right) - specificity(left));
  return candidates[0] ?? null;
}

interface Recorded {
  method: string;
  path: string;
}

let recorded: Recorded[] = [];

beforeEach(() => {
  recorded = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, 'http://console.test');
      recorded.push({ method: (init?.method ?? 'GET').toUpperCase(), path: url.pathname });
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Call every function the client barrel exports with placeholder arguments; ignore the answers. */
async function exerciseClient(): Promise<void> {
  const exported: Record<string, unknown> = { ...api };
  const functions = Object.values(exported).filter(
    (value): value is (...args: unknown[]) => unknown => typeof value === 'function',
  );
  await Promise.allSettled(
    functions.map(async (fn) => {
      try {
        await fn('id', { action: 'test', ids: [], dryRun: true, scopeType: 'user' }, {});
      } catch {
        // Placeholder arguments and an empty answer make most normalisers throw; only the
        // request each function sent matters here.
      }
    }),
  );
}

describe('every media route is wired to the console client', () => {
  const routes = listMediaRoutes();

  it('finds the routes this test is about (a vacuous pass would prove nothing)', () => {
    const paths = routes.map((route) => route.path);
    expect(routes.length).toBeGreaterThanOrEqual(21);
    expect(paths).toContain('/api/admin/capabilities');
    expect(paths).toContain('/api/admin/capability-providers/[id]/credentials/bulk');
    expect(paths).toContain('/api/admin/media-assets/purge');
    expect(paths).toContain('/api/me/media/jobs');
    expect(routes.every((route) => route.methods.length > 0)).toBe(true);
  });

  it('is called by at least one client function for every route and every method', async () => {
    await exerciseClient();
    const hit = new Set<string>();
    for (const request of recorded) {
      const route = routeFor(routes, request.method, request.path);
      if (route) hit.add(`${request.method} ${route.path}`);
    }
    const missing = routes
      .flatMap((route) => route.methods.map((method) => `${method} ${route.path}`))
      .filter((key) => !hit.has(key));
    expect(missing, `routes no console API function calls:\n${missing.join('\n')}`).toEqual([]);
  });

  it('sends no request to a media path that has no route', async () => {
    await exerciseClient();
    const stray = recorded
      .filter((request) => isMediaRoute(request.path))
      .filter((request) => routeFor(routes, request.method, request.path) === null)
      .map((request) => `${request.method} ${request.path}`);
    expect([...new Set(stray)]).toEqual([]);
  });
});

describe('every exported client function is used by a component', () => {
  /** Component sources with comments removed, so a mention in prose is not a use. */
  function componentSource(): string {
    const dir = join(SRC, 'components', 'console');
    return walk(dir)
      .filter((file) => /\.tsx?$/.test(file) && !file.includes(`${sep}api${sep}`))
      .map((file) => readFileSync(file, 'utf8'))
      .join('\n')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1');
  }

  it('references each function of the two capability client files from a component', () => {
    const source = componentSource();
    const names = Object.entries({ ...capabilityClient, ...capabilityMediaClient })
      .filter(([, value]) => typeof value === 'function')
      .map(([name]) => name);
    expect(names.length).toBeGreaterThanOrEqual(28);
    const unused = names.filter((name) => !new RegExp(`\\b${name}\\b`).test(source));
    expect(unused, `exported but never used by a component: ${unused.join(', ')}`).toEqual([]);
  });

  it('exposes every capability client function through the api barrel and nothing else', () => {
    const files = { ...capabilityClient, ...capabilityMediaClient };
    const fromBarrel = Object.keys(api).filter((name) => name in files).sort();
    const fromFile = Object.keys(files).sort();
    expect(fromBarrel).toEqual(fromFile);
  });
});
