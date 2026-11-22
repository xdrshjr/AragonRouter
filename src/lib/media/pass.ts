/**
 * Capability pass (spec CA 5.9): a short-lived, stateless credential the gateway hands to an
 * Agent that cannot read its own API key, valid only for a few media endpoints.
 *
 *   arp1.<payload base64url>.<tag base64url>
 *   payload = {"v":1,"k":"<apiKeyId>","c":["ai_image"],"e":<unix seconds>}
 *   tag     = HMAC-SHA256(passKey, "arp1." + payload)
 *   passKey = HMAC-SHA256(ENCRYPTION_KEY, "aragon/capability-pass/v1")   (domain separation)
 *
 * This module is pure: it never touches the database and never imports `lib/agent/**`
 * (CA-INV-7). Whether the named key and its owner are still valid is decided by
 * `authorizeMediaCaller`, which owns the account rules (RV-3).
 */

import { hmacSha256Hex, timingSafeEqualString } from '@/lib/crypto';
import { getEncryptionKeyHex } from '@/lib/env';
import { isCapabilityId, type CapabilityId } from './types';

export const PASS_PREFIX = 'arp1.';
export const PASS_MAX_LENGTH = 400;
export const PASS_TTL_MIN_SEC = 300;
export const PASS_TTL_MAX_SEC = 3600;
/** Clock skew tolerated when checking expiry, and slack on the lifetime ceiling. */
const SKEW_SEC = 5;
const LIFETIME_SLACK_SEC = 60;
const KEY_ID_MAX = 64;
const DOMAIN = 'aragon/capability-pass/v1';

export interface PassClaims {
  keyId: string;
  caps: CapabilityId[];
  expiresAtSec: number;
}

export interface MintInput {
  keyId: string;
  capabilities: readonly CapabilityId[];
  ttlSec: number;
  /** Epoch milliseconds. */
  now: number;
}

function passKey(): string {
  return hmacSha256Hex(getEncryptionKeyHex(), DOMAIN);
}

function tagOf(payload: string): string {
  return Buffer.from(hmacSha256Hex(passKey(), `${PASS_PREFIX}${payload}`), 'hex').toString('base64url');
}

/** True when the credential has the shape of a pass, whatever its content. */
export function isPassCredential(value: string): boolean {
  return value.startsWith(PASS_PREFIX);
}

/**
 * Mint a pass. `ttlSec` is clamped to [300, 3600]; `capabilities` are deduplicated and must be
 * non-empty.
 *
 * @throws Error when `keyId` or `capabilities` is unusable (a mint bug, never user input).
 */
export function mintCapabilityPass(input: MintInput): string {
  const caps = [...new Set(input.capabilities)].filter(isCapabilityId);
  if (caps.length === 0) throw new Error('capability pass needs at least one capability');
  if (input.keyId.length === 0 || input.keyId.length > KEY_ID_MAX) {
    throw new Error('capability pass needs a key id');
  }
  const ttl = Math.min(PASS_TTL_MAX_SEC, Math.max(PASS_TTL_MIN_SEC, Math.round(input.ttlSec)));
  const expiresAtSec = Math.floor(input.now / 1000) + ttl;
  const json = JSON.stringify({ v: 1, k: input.keyId, c: caps, e: expiresAtSec });
  const payload = Buffer.from(json, 'utf8').toString('base64url');
  return `${PASS_PREFIX}${payload}.${tagOf(payload)}`;
}

function parseClaims(payload: string): PassClaims | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const keys = Object.keys(record).sort().join(',');
  if (keys !== 'c,e,k,v' || record.v !== 1) return null;
  const { k, c, e } = record;
  const isKey = typeof k === 'string' && k.length > 0 && k.length <= KEY_ID_MAX;
  const isCaps =
    Array.isArray(c) && c.length > 0 && c.length <= 6 && c.every((entry) => isCapabilityId(entry));
  const isExpiry = typeof e === 'number' && Number.isInteger(e);
  if (!isKey || !isCaps || !isExpiry) return null;
  return { keyId: k, caps: c as CapabilityId[], expiresAtSec: e };
}

/**
 * Check shape, signature, claims and lifetime. Returns `null` for every failure alike: the
 * caller must answer all of them with the same 401 so none is an oracle.
 */
export function verifyCapabilityPass(raw: string, now: number): PassClaims | null {
  if (!raw.startsWith(PASS_PREFIX) || raw.length > PASS_MAX_LENGTH) return null;
  const parts = raw.slice(PASS_PREFIX.length).split('.');
  if (parts.length !== 2) return null;
  const [payload, tag] = parts as [string, string];
  if (payload.length === 0 || tag.length === 0) return null;
  if (!timingSafeEqualString(tag, tagOf(payload))) return null;
  const claims = parseClaims(payload);
  if (!claims) return null;
  const nowSec = Math.floor(now / 1000);
  if (claims.expiresAtSec <= nowSec - SKEW_SEC) return null;
  if (claims.expiresAtSec > nowSec + PASS_TTL_MAX_SEC + LIFETIME_SLACK_SEC) return null;
  return claims;
}
