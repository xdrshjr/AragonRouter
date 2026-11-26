/**
 * Gateway origin derivation, shared by the server and the console.
 *
 * This module has **zero imports** on purpose: `tests/unit/api-docs/catalog.test.ts`
 * holds every `src/shared/**` module to "no Node builtins, no `next/headers`, no
 * `@/lib`", and a console component imports it directly. Everything here is a pure
 * function over its arguments, so the same value is computed identically on the
 * server frame and in the browser.
 *
 * The interesting part is not "print `window.location.origin`" but the *splicing*:
 * the two protocol entrances do not share a prefix, and the official SDKs append a
 * different suffix after `baseURL`, so one deployment has two correct values.
 */

/** The two SDK clients. Direct HTTP has no base URL of its own, hence not a kind. */
export type GatewayClientKind = 'anthropic' | 'openai';

/** Display order. A constant rather than a function: there is no parameter to vary. */
export const GATEWAY_CLIENT_KINDS: readonly GatewayClientKind[] = ['anthropic', 'openai'];

/**
 * What each SDK's `baseURL` must end with, given that the SDK itself appends the rest.
 *
 * The Anthropic SDK appends `/v1/messages`, the OpenAI SDK appends
 * `/chat/completions` - so the two base URLs differ by one path segment. Getting this
 * wrong sends every request of a correctly-configured client to a 404 that is very
 * hard to self-diagnose, which is why the table lives here and a test pins both values.
 */
export const GATEWAY_CLIENT_PATHS: Readonly<Record<GatewayClientKind, string>> = {
  anthropic: '/api',
  openai: '/api/v1',
};

/** Every endpoint hangs off this one prefix, so the splicing rule is stated once. */
const API_PREFIX = '/api/v1';

export interface GatewayEndpoints {
  /** `POST {origin}/api/v1/messages` - the Anthropic protocol entrance. */
  readonly messages: string;
  /** `POST {origin}/api/v1/chat/completions` - the OpenAI-compatible entrance. */
  readonly chatCompletions: string;
  /** `GET {origin}/api/v1/models` - model discovery for both protocols. */
  readonly models: string;
}

export interface GatewayBaseUrls {
  /** The origin the user is actually browsing, e.g. `https://router.example.com`. */
  readonly origin: string;
  /** Anthropic SDK / Claude Code `ANTHROPIC_BASE_URL`, pointing at `.../api`. */
  readonly anthropic: string;
  /** OpenAI-compatible SDK `base_url`, pointing at `.../api/v1`. */
  readonly openai: string;
  /** The three complete endpoints, for curl, model discovery and hand-written clients. */
  readonly endpoints: GatewayEndpoints;
}

/**
 * Same shape as `ORIGIN` in `src/shared/api-docs/snippets.ts`, IPv6 brackets included,
 * plus one tolerated trailing slash: `PUBLIC_BASE_URL=https://router.example.com/` is the
 * single most likely operator typo, and normalizing it beats discarding a correct host.
 */
/** A host: a registered name, or a bracketed IPv6 literal. */
const HOST = '(?:[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?|\\[[0-9A-Fa-f:.]+\\])';

/** An optional `:port`, 1-5 digits. */
const PORT = '(?::\\d{1,5})?';

/**
 * Same shape as `ORIGIN` in `src/shared/api-docs/snippets.ts`, IPv6 brackets included,
 * plus one tolerated trailing slash: `PUBLIC_BASE_URL=https://router.example.com/` is the
 * single most likely operator typo, and normalizing it beats discarding a correct host.
 */
const ORIGIN = new RegExp(`^https?://${HOST}${PORT}/?$`);

/** A `Host` / `X-Forwarded-Host` value: the authority of the regex above, nothing else. */
const AUTHORITY = new RegExp(`^${HOST}${PORT}$`);

/** Anything that could break out of a URL, a shell snippet or an HTTP header. */
const UNSAFE = /[\s\\?#@\u0000-\u001F\u007F]/;

/** Longest origin we will echo back. A real one is far shorter; a longer one is a payload. */
const MAX_ORIGIN_LENGTH = 512;

/**
 * Validate and normalize one origin.
 *
 * The contract matches `validateDocOrigin` (`src/shared/api-docs/snippets.ts`) and
 * `normalizeDocOrigin` (`src/shared/api-docs/install-command.ts`) - http(s) only, a
 * host, an optional port, no credentials, no path, no query, no fragment - but returns
 * `null` instead of throwing. That difference is deliberate: this value is derived
 * during render on the server, and a throw there would blank the whole page over a
 * typo in an optional environment variable.
 *
 * @param value Candidate origin of any type; non-strings are rejected.
 * @returns The normalized origin (lowercased scheme/host, no default port), or `null`.
 */
export function normalizeGatewayOrigin(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (value.length === 0 || value.length > MAX_ORIGIN_LENGTH) return null;
  if (UNSAFE.test(value) || !ORIGIN.test(value)) return null;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  // `new URL` tolerates shapes the regex above already refused; re-checking the parsed
  // form keeps this function honest if the regex is ever widened.
  if (parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== '') return null;
  if (!parsed.hostname) return null;
  return parsed.origin;
}

/** The first element of a comma-separated header, or `null` when there is nothing left. */
function firstHeaderValue(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const first = value.split(',')[0];
  const trimmed = first ? first.trim() : '';
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Derive the origin from raw request headers.
 *
 * `X-Forwarded-Host` is optional in practice: the project's own nginx vhost
 * (`deploy/ha/nginx-dev02-domain.conf`) sets `Host` and `X-Forwarded-Proto` but not
 * `X-Forwarded-Host`, so falling back to `Host` is the normal path, not a corner case.
 * A missing proto means plain HTTP, which is what a direct `next start` connection is.
 *
 * @param input The three headers as read from the request.
 * @returns The normalized origin, or `null` when no usable authority is present.
 */
export function resolveGatewayOriginFromHeaders(input: {
  readonly forwardedProto?: string | null;
  readonly forwardedHost?: string | null;
  readonly host?: string | null;
}): string | null {
  const proto = (firstHeaderValue(input.forwardedProto) ?? 'http').toLowerCase();
  if (proto !== 'http' && proto !== 'https') return null;
  const authority = firstHeaderValue(input.forwardedHost) ?? firstHeaderValue(input.host);
  if (authority === null || !AUTHORITY.test(authority)) return null;
  return normalizeGatewayOrigin(`${proto}://${authority}`);
}

/**
 * Splice the complete base URLs out of one origin.
 *
 * @param origin A candidate origin; it is normalized first, so callers may pass an
 *   unvalidated `window.location.origin` or an environment variable verbatim.
 * @returns The four derived values, or `null` when `origin` is not a valid origin.
 */
export function buildGatewayBaseUrls(origin: string | null): GatewayBaseUrls | null {
  const normalized = normalizeGatewayOrigin(origin);
  if (normalized === null) return null;
  return {
    origin: normalized,
    anthropic: normalized + GATEWAY_CLIENT_PATHS.anthropic,
    openai: normalized + GATEWAY_CLIENT_PATHS.openai,
    endpoints: {
      messages: normalized + API_PREFIX + '/messages',
      chatCompletions: normalized + API_PREFIX + '/chat/completions',
      models: normalized + API_PREFIX + '/models',
    },
  };
}

/** `a.b.c.d` as four numbers, or `null` when the text is not one. */
function parseIpv4(host: string): number[] | null {
  const parts = host.split('.');
  if (parts.length !== 4) return null;
  return parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
    ? parts.map(Number)
    : null;
}

/** Loopback, RFC 1918 and the two IPv6 loopback spellings. */
function isPrivateAddress(host: string): boolean {
  if (host === 'localhost' || host.endsWith('.local')) return true;
  if (host.startsWith('[')) {
    const bare = host.slice(1, -1).toLowerCase();
    return bare === '::1' || bare === '0:0:0:0:0:0:0:1';
  }
  const quad = parseIpv4(host);
  if (quad === null) return false;
  const [a, b] = quad as [number, number, number, number];
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

/**
 * Whether this origin can only be reached from inside a private network.
 *
 * The docs page uses it to add one gentle sentence when the address it is about to
 * publish cannot be used by anyone outside: an internal `192.168.x` or `localhost`
 * base URL copied into a colleague's agent config would simply never connect.
 *
 * @param origin Any candidate origin; an unparsable value answers `false`.
 */
export function isPrivateGatewayOrigin(origin: string): boolean {
  const normalized = normalizeGatewayOrigin(origin);
  if (normalized === null) return false;
  return isPrivateAddress(new URL(normalized).hostname);
}
