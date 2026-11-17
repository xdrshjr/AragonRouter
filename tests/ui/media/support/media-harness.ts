/**
 * A `fetch` that drives the REAL client-side media route handlers.
 *
 * The Studio client speaks `/api/v1/**` and `/api/me/media/**` with the session cookie; this
 * stub resolves every such URL to the route module that serves it, adds the cookie a browser
 * would send, and hands every other request (the upstreams and their CDNs) to the unit suite's
 * scripted `UpstreamStub`. The result is a contract test between the Studio's client and the
 * handlers that were written independently of it (lesson L-2).
 */

import * as capabilitiesRoute from '@/app/api/v1/capabilities/route';
import * as speechRoute from '@/app/api/v1/media/audio/speech/route';
import * as assetRoute from '@/app/api/v1/media/assets/[id]/route';
import * as imagesRoute from '@/app/api/v1/media/images/generations/route';
import * as ingestRoute from '@/app/api/v1/media/ingest/route';
import * as cancelRoute from '@/app/api/v1/media/jobs/[id]/cancel/route';
import * as jobRoute from '@/app/api/v1/media/jobs/[id]/route';
import * as searchImagesRoute from '@/app/api/v1/media/search/images/route';
import * as searchSoundsRoute from '@/app/api/v1/media/search/sounds/route';
import * as searchVideosRoute from '@/app/api/v1/media/search/videos/route';
import * as videosRoute from '@/app/api/v1/media/videos/generations/route';
import * as adminLogsRoute from '@/app/api/admin/logs/route';
import * as adminStatsRoute from '@/app/api/admin/stats/route';
import * as meAssetsRoute from '@/app/api/me/media/assets/route';
import * as meJobsRoute from '@/app/api/me/media/jobs/route';
import * as meLogsRoute from '@/app/api/me/logs/route';
import type { MediaApiWorld } from '../../../unit/media/api/fixtures';

const CONSOLE_ORIGIN = 'http://console.test';

type Handler = (
  request: Request,
  context?: { params: Promise<Record<string, string>> },
) => Promise<Response> | Response;
type RouteModule = Record<string, Handler | undefined>;

interface Resolved {
  module: RouteModule;
  params?: Record<string, string>;
}

const STATIC_ROUTES: ReadonlyArray<readonly [string, RouteModule]> = [
  ['/api/v1/capabilities', capabilitiesRoute as unknown as RouteModule],
  ['/api/v1/media/images/generations', imagesRoute as unknown as RouteModule],
  ['/api/v1/media/videos/generations', videosRoute as unknown as RouteModule],
  ['/api/v1/media/audio/speech', speechRoute as unknown as RouteModule],
  ['/api/v1/media/search/images', searchImagesRoute as unknown as RouteModule],
  ['/api/v1/media/search/videos', searchVideosRoute as unknown as RouteModule],
  ['/api/v1/media/search/sounds', searchSoundsRoute as unknown as RouteModule],
  ['/api/v1/media/ingest', ingestRoute as unknown as RouteModule],
  ['/api/me/media/assets', meAssetsRoute as unknown as RouteModule],
  ['/api/me/media/jobs', meJobsRoute as unknown as RouteModule],
  ['/api/me/logs', meLogsRoute as unknown as RouteModule],
  ['/api/admin/logs', adminLogsRoute as unknown as RouteModule],
  ['/api/admin/stats', adminStatsRoute as unknown as RouteModule],
];

function resolve(pathname: string): Resolved {
  for (const [path, module] of STATIC_ROUTES) {
    if (pathname === path) return { module };
  }
  const cancel = /^\/api\/v1\/media\/jobs\/([^/]+)\/cancel$/.exec(pathname);
  if (cancel?.[1]) {
    return { module: cancelRoute as unknown as RouteModule, params: { id: decodeURIComponent(cancel[1]) } };
  }
  const job = /^\/api\/v1\/media\/jobs\/([^/]+)$/.exec(pathname);
  if (job?.[1]) {
    return { module: jobRoute as unknown as RouteModule, params: { id: decodeURIComponent(job[1]) } };
  }
  const asset = /^\/api\/v1\/media\/assets\/([^/]+)$/.exec(pathname);
  if (asset?.[1]) {
    return { module: assetRoute as unknown as RouteModule, params: { id: decodeURIComponent(asset[1]) } };
  }
  throw new Error(`media-harness: unmapped route ${pathname}`);
}

export interface ConsoleCall {
  method: string;
  path: string;
}

export interface MediaHarness {
  fetch: typeof fetch;
  /** Every request the console made to this origin, in order. */
  calls: ConsoleCall[];
  /** Sign the browser out (or in as somebody else). */
  setCookie: (cookie: string | null) => void;
}

/** Build the stub; install it with `vi.stubGlobal('fetch', harness.fetch)`. */
export function createMediaHarness(world: MediaApiWorld, initialCookie: string | null): MediaHarness {
  let cookie = initialCookie;
  const calls: ConsoleCall[] = [];
  const harnessFetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, CONSOLE_ORIGIN);
    if (url.origin !== CONSOLE_ORIGIN) return world.stub.fetch(input, init);
    const method = (init?.method ?? 'GET').toUpperCase();
    calls.push({ method, path: url.pathname });
    const headers = new Headers(init?.headers);
    if (cookie !== null) headers.set('cookie', cookie);
    const request = new Request(url, {
      method,
      headers,
      body: typeof init?.body === 'string' ? init.body : undefined,
    });
    const { module, params } = resolve(url.pathname);
    const handler = module[method];
    if (!handler) return new Response(null, { status: 405 });
    return handler(request, params === undefined ? undefined : { params: Promise.resolve(params) });
  }) as typeof fetch;
  return {
    fetch: harnessFetch,
    calls,
    setCookie: (next) => {
      cookie = next;
    },
  };
}
