/**
 * The SSRF guard (spec §5.8.1): every URL the gateway is asked to contact but did not build
 * itself passes through here - an artifact an upstream returned, a source to ingest, a
 * client's reference image, an administrator's `base_url`, an `ingest.downloadLocation`.
 *
 * The text-only rules live in `url-rules.ts` and are re-exported so callers have one import.
 * This file adds the two parts that touch the outside world: the DNS check and the guarded
 * fetch. Both receive their I/O (the resolver, `fetch`) by injection and neither reads the
 * environment: the caller decides `allowPrivate` from `isMediaPrivateUpstreamAllowed()`.
 */

import { isBlockedAddress } from '@/lib/alerts/ip-guard';
import { nodeBuiltin } from '@/lib/alerts/node-builtins';
import { upstreamFetch } from '@/lib/egress';
import type { EgressAttempt, EgressPlan } from '@/lib/egress';
import { sendThroughPlan } from '@/lib/egress/attempts';
import { RemoteUrlRejectedError } from '../errors';
import type { UrlSource } from '../errors';
import { validateRemoteUrl } from './url-rules';
import type * as DnsPromises from 'node:dns/promises';

export {
  assertDownloadLocationAllowed,
  hostMatchesSuffixes,
  validateBaseUrl,
  validateRemoteUrl,
} from './url-rules';
export type { RemoteUrlOptions } from './url-rules';

export type DnsLookup = typeof DnsPromises.lookup;

const DEFAULT_MAX_REDIRECTS = 3;
const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

export interface AssertResolvesPublicOptions {
  allowPrivate: boolean;
  /** Test seam; production uses the system resolver. */
  lookup?: DnsLookup;
  source?: UrlSource;
  field?: string;
}

/**
 * Refuse a host when ANY address it resolves to is private, loopback or link-local.
 * Through an egress node the real resolution happens node-side, so this local answer is
 * the first gate rather than the only one (residual DNS-rebinding window: risk R-9).
 *
 * @throws RemoteUrlRejectedError when an address is not allowed
 */
export async function assertResolvesPublic(
  host: string,
  options: AssertResolvesPublicOptions,
): Promise<void> {
  const lookup = options.lookup ?? nodeBuiltin<typeof DnsPromises>('node:dns/promises').lookup;
  const bare = host.replace(/^\[|\]$/g, '');
  const addresses = await lookup(bare, { all: true });
  const policy = { allowPrivate: options.allowPrivate };
  const isForbidden =
    addresses.length === 0 || addresses.some((entry) => isBlockedAddress(entry.address, policy));
  if (!isForbidden) return;
  const label = options.field ?? 'url';
  throw new RemoteUrlRejectedError(
    `${label} resolves to a private or loopback address`,
    options.source ?? 'client',
    options.field,
  );
}

export interface GuardedFetchOptions {
  plan: EgressPlan;
  /** Which attempt of the plan the first send uses (defaults to 0). */
  callIndex?: number;
  allowPrivate: boolean;
  source: UrlSource;
  field?: string;
  /** Sent to the URL given and to nothing else: the caller guarantees it is same-origin. */
  headers?: Record<string, string>;
  /** The caller's cancellation; it keeps applying while the body is read. */
  signal?: AbortSignal;
  /** Bounds the wait for response headers of each hop, not the reading of the body. */
  timeoutMs: number;
  /** Same-host redirects to follow (default 3). `0` never follows and returns the 3xx. */
  maxRedirects?: number;
  fetchImpl?: typeof fetch;
  lookup?: DnsLookup;
}

export interface GuardedFetchResult {
  response: Response;
  attempt: EgressAttempt;
  nodeAttempts: number;
}

interface HeaderTimeout {
  signal: AbortSignal;
  clear: () => void;
}

/** A signal that fires on the caller's abort or after `timeoutMs`, until `clear()` is called. */
function startHeaderTimeout(caller: AbortSignal | undefined, timeoutMs: number): HeaderTimeout {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException('timed out waiting for response headers', 'TimeoutError'));
  }, timeoutMs);
  const signal = caller ? AbortSignal.any([caller, controller.signal]) : controller.signal;
  return { signal, clear: () => clearTimeout(timer) };
}

async function sendHop(target: URL, options: GuardedFetchOptions): Promise<GuardedFetchResult> {
  await assertResolvesPublic(target.hostname, {
    allowPrivate: options.allowPrivate,
    lookup: options.lookup,
    source: options.source,
    field: options.field,
  });
  const timeout = startHeaderTimeout(options.signal, options.timeoutMs);
  try {
    return await sendThroughPlan({
      plan: options.plan,
      callIndex: options.callIndex ?? 0,
      sendOnce: (attempt) =>
        upstreamFetch(
          target.href,
          { method: 'GET', headers: options.headers, redirect: 'manual' },
          {
            fetchImpl: options.fetchImpl,
            egress: attempt,
            signal: timeout.signal,
            timeoutMs: options.timeoutMs,
          },
        ),
    });
  } finally {
    timeout.clear();
  }
}

function rejectRedirect(reason: string, options: GuardedFetchOptions): RemoteUrlRejectedError {
  const label = options.field ?? 'url';
  return new RemoteUrlRejectedError(`${label} ${reason}`, options.source, options.field);
}

function resolveLocation(location: string, base: URL): string | null {
  try {
    return new URL(location, base).href;
  } catch {
    // A Location header that cannot be resolved is refused, not repaired.
    return null;
  }
}

/** The next hop: same host, no https -> http downgrade, and every URL rule applied again. */
function nextHop(current: URL, response: Response, options: GuardedFetchOptions): URL {
  const location = response.headers.get('location');
  const resolved = location === null ? null : resolveLocation(location, current);
  if (resolved === null) throw rejectRedirect('was redirected without a usable Location', options);
  const target = validateRemoteUrl(resolved, {
    allowPrivate: options.allowPrivate,
    source: options.source,
    field: options.field,
  });
  if (target.host !== current.host) throw rejectRedirect('was redirected to another host', options);
  if (current.protocol === 'https:' && target.protocol === 'http:') {
    throw rejectRedirect('was redirected from https to http', options);
  }
  return target;
}

async function discardBody(response: Response): Promise<void> {
  // Best effort: the redirect body is of no interest and a failed cancel changes nothing.
  await response.body?.cancel().catch(() => undefined);
}

/**
 * GET a URL through the upstream's egress plan, refusing anything the guard forbids.
 *
 * The URL is validated, its host resolved and vetted, and the request sent with
 * `redirect: 'manual'`. A redirect is followed only to the same host, at most
 * `maxRedirects` times, with every check run again on each hop. The first answer that is
 * not a redirect is returned (the 3xx itself when `maxRedirects` is 0).
 *
 * @throws RemoteUrlRejectedError when the URL, a resolved address or a redirect is refused
 * @throws EgressError when no egress attempt of the plan could carry the request
 */
export async function fetchWithGuard(
  url: string,
  options: GuardedFetchOptions,
): Promise<GuardedFetchResult> {
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  let current = validateRemoteUrl(url, {
    allowPrivate: options.allowPrivate,
    source: options.source,
    field: options.field,
  });
  for (let hop = 0; ; hop += 1) {
    const sent = await sendHop(current, options);
    if (!REDIRECT_STATUSES.has(sent.response.status) || maxRedirects === 0) return sent;
    if (hop >= maxRedirects) {
      await discardBody(sent.response);
      throw rejectRedirect('was redirected too many times', options);
    }
    try {
      current = nextHop(current, sent.response, options);
    } finally {
      await discardBody(sent.response);
    }
  }
}
