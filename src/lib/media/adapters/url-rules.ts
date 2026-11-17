/**
 * The pure half of the SSRF guard (spec §5.8.1): everything that can be decided from the
 * text of a URL alone, with no DNS, no network and no clock. `url-guard.ts` re-exports it
 * and adds the two parts that do I/O, so adapters can validate a reference image without
 * pulling the egress stack into their import graph.
 */

import { isBlockedAddress } from '@/lib/alerts/ip-guard';
import { MediaValidationError, ProviderValidationError, RemoteUrlRejectedError } from '../errors';
import type { UrlSource } from '../errors';

const MAX_URL_LENGTH = 2048;
const MAX_DOWNLOAD_LOCATION_QUERY = 512;
/** Whitespace, ASCII controls and backslashes: all of them survive parsing in odd ways. */
const FORBIDDEN_CHARACTERS = /[\s\\]|[\u0000-\u001f\u007f]/;
const IPV4_DOTTED_QUAD = /^\d{1,3}(?:\.\d{1,3}){3}$/;
/** Scheme, optional userinfo, then the host exactly as it was typed (brackets kept). */
const RAW_HOST = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#@]*@)?(\[[^\]]*\]|[^/?#:]*)/i;
const PRIVATE_ADDRESS_PROBLEM = 'must not point to a private or loopback address';

export interface RemoteUrlOptions {
  /** Let loopback / RFC 1918 hosts and plain `localhost` through (operator-only switch). */
  allowPrivate: boolean;
  source?: UrlSource;
  /** The request field the URL came from; names it in the error. */
  field?: string;
}

type UrlVerdict = { ok: true; url: URL } | { ok: false; problem: string };

function reject(problem: string): UrlVerdict {
  return { ok: false, problem };
}

function parseUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    // A malformed URL is the expected failure of this function, not an error to propagate.
    return null;
  }
}

function isLocalhostName(host: string): boolean {
  return host === 'localhost' || host.endsWith('.localhost');
}

function findAddressProblem(address: string, allowPrivate: boolean): string | null {
  return isBlockedAddress(address, { allowPrivate }) ? PRIVATE_ADDRESS_PROBLEM : null;
}

/**
 * `0x7f.1`, `2130706433` and `127.1` all parse to 127.0.0.1; only the canonical spelling is
 * accepted, so the blocklist never has to guess what a host "really" is.
 */
function findIpv4Problem(raw: string, host: string, allowPrivate: boolean): string | null {
  const typedHost = RAW_HOST.exec(raw)?.[1]?.toLowerCase();
  if (typedHost !== host) return 'must spell an IP address in dotted decimal form';
  return findAddressProblem(host, allowPrivate);
}

function findHostProblem(raw: string, url: URL, allowPrivate: boolean): string | null {
  const host = url.hostname.replace(/\.$/, '');
  if (host.length === 0) return 'has no host';
  if (host.startsWith('[')) return findAddressProblem(host, allowPrivate);
  if (IPV4_DOTTED_QUAD.test(host)) return findIpv4Problem(raw, host, allowPrivate);
  if (isLocalhostName(host) && !allowPrivate) return 'must not point to localhost';
  return null;
}

function findTextProblem(raw: string): string | null {
  if (raw.length === 0) return 'must be a non-empty URL';
  if (raw.length > MAX_URL_LENGTH) return 'is too long';
  if (FORBIDDEN_CHARACTERS.test(raw)) {
    return 'must not contain whitespace, control characters or backslashes';
  }
  return null;
}

function findPartsProblem(url: URL): string | null {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'must use http or https';
  if (url.username !== '' || url.password !== '') return 'must not carry credentials';
  if (url.port === '0') return 'has an invalid port';
  return null;
}

function inspectUrl(raw: unknown, allowPrivate: boolean): UrlVerdict {
  if (typeof raw !== 'string') return reject('must be a non-empty URL');
  const textProblem = findTextProblem(raw);
  if (textProblem !== null) return reject(textProblem);
  const url = parseUrl(raw);
  if (url === null) return reject('is not a valid URL');
  const problem = findPartsProblem(url) ?? findHostProblem(raw, url, allowPrivate);
  return problem === null ? { ok: true, url } : reject(problem);
}

/**
 * Validate a URL the gateway is about to contact (a reference image, an artifact an
 * upstream returned, a source to ingest).
 *
 * @throws RemoteUrlRejectedError (a 400 for a client or admin URL, a 502 for an upstream's)
 */
export function validateRemoteUrl(raw: string, options: RemoteUrlOptions): URL {
  const verdict = inspectUrl(raw, options.allowPrivate);
  if (verdict.ok) return verdict.url;
  const label = options.field ?? 'url';
  const source = options.source ?? 'client';
  throw new RemoteUrlRejectedError(`${label} ${verdict.problem}`, source, options.field);
}

function rejectBaseUrl(problem: string): ProviderValidationError {
  return new ProviderValidationError(`baseUrl ${problem}`, 'baseUrl');
}

function findBaseUrlProblem(
  raw: string,
  url: URL,
  options: { allowPrivate: boolean },
): string | null {
  if (!options.allowPrivate && url.protocol !== 'https:') return 'must use https';
  if (url.search !== '' || url.hash !== '' || raw.includes('?') || raw.includes('#')) {
    return 'must not contain a query or fragment';
  }
  return null;
}

/**
 * Validate an administrator's upstream `base_url` and return it without a trailing slash.
 * `https` is required, and a private host rejected, unless `allowPrivate` is set.
 *
 * @throws ProviderValidationError (`field: 'baseUrl'`)
 */
export function validateBaseUrl(raw: string, options: { allowPrivate: boolean }): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  const verdict = inspectUrl(trimmed, options.allowPrivate);
  if (!verdict.ok) throw rejectBaseUrl(verdict.problem);
  const problem = findBaseUrlProblem(trimmed, verdict.url, options);
  if (problem !== null) throw rejectBaseUrl(problem);
  const { url } = verdict;
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`;
}

function normalizeHostName(host: string): string | null {
  if (host.length === 0 || /[\s/\\@?#:[\]]/.test(host)) return null;
  const url = parseUrl(`http://${host}`);
  return url === null ? null : url.hostname.replace(/\.$/, '');
}

/**
 * Whether `host` is one of `suffixes` or a subdomain of one. The comparison is on whole
 * labels after lower-casing and IDNA normalisation: a bare `endsWith` would let
 * `evilimages.unsplash.com` and `images.unsplash.com.attacker.net` through (RV-22).
 */
export function hostMatchesSuffixes(host: string, suffixes: readonly string[]): boolean {
  const normalized = normalizeHostName(host);
  if (normalized === null) return false;
  return suffixes.some((entry) => {
    const suffix = normalizeHostName(entry);
    return suffix !== null && (normalized === suffix || normalized.endsWith(`.${suffix}`));
  });
}

function rejectDownloadLocation(problem: string): MediaValidationError {
  const message = `downloadLocation ${problem}`;
  return new MediaValidationError(message, 'invalid_request', 'downloadLocation');
}

function findDownloadLocationProblem(
  url: URL,
  expectedOrigin: string,
  pathPattern: string,
): string | null {
  if (url.username !== '' || url.password !== '') return 'must not carry credentials';
  if (url.origin !== expectedOrigin) return 'must belong to the upstream';
  if (!new RegExp(pathPattern).test(url.pathname)) return 'does not have the expected path';
  // `search` still carries its leading question mark.
  if (url.search.length > MAX_DOWNLOAD_LOCATION_QUERY + 1) {
    return 'has a query string that is too long';
  }
  return null;
}

/**
 * Check an `ingest.downloadLocation` before any credential goes near it (RV-1, P0).
 * The URL comes from the client but the request will carry the administrator's key, so it
 * must be the preset's own origin, match the preset's path shape and stay short.
 *
 * @throws MediaValidationError (`invalid_request`, field `downloadLocation`)
 */
export function assertDownloadLocationAllowed(
  raw: string,
  options: { baseUrl: string; pathPattern: string },
): URL {
  if (typeof raw !== 'string') throw rejectDownloadLocation('must be a URL');
  const textProblem = findTextProblem(raw);
  if (textProblem !== null) throw rejectDownloadLocation(textProblem);
  const url = parseUrl(raw);
  const expectedOrigin = parseUrl(options.baseUrl)?.origin;
  if (url === null || expectedOrigin === undefined) {
    throw rejectDownloadLocation('is not a valid URL');
  }
  const problem = findDownloadLocationProblem(url, expectedOrigin, options.pathPattern);
  if (problem !== null) throw rejectDownloadLocation(problem);
  return url;
}
