import type * as Net from 'node:net';
import { nodeBuiltin } from './node-builtins';

export interface AddressPolicy {
  /** Also accept loopback / RFC 1918 / CGNAT / ULA: receivers inside your own network. */
  allowPrivate?: boolean;
}

type Quad = [number, number, number, number];
type Eight = [number, number, number, number, number, number, number, number];

function parseIpv4(text: string): Quad | null {
  const parts = text.split('.');
  if (parts.length !== 4) return null;
  const quad = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : NaN));
  return quad.every((value) => value >= 0 && value <= 255) ? (quad as Quad) : null;
}

/** Eight 16-bit groups of an IPv6 text form, or `null` when it is not valid. */
function parseIpv6(text: string): number[] | null {
  let address = text.split('%')[0] as string;
  const tail = address.lastIndexOf(':');
  const embedded = address.includes('.') ? parseIpv4(address.slice(tail + 1)) : null;
  if (address.includes('.')) {
    if (!embedded) return null;
    const high = ((embedded[0] << 8) | embedded[1]).toString(16);
    const low = ((embedded[2] << 8) | embedded[3]).toString(16);
    address = `${address.slice(0, tail + 1)}${high}:${low}`;
  }
  const halves = address.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 && halves[1] ? (halves[1] as string).split(':') : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...rest];
  const values = groups.map((group) =>
    /^[0-9a-f]{1,4}$/i.test(group) ? parseInt(group, 16) : NaN,
  );
  return values.length === 8 && values.every((value) => !Number.isNaN(value)) ? values : null;
}

/** Never reachable through this feature, whatever the policy says. */
function isAlwaysBlockedV4([a, b]: Quad): boolean {
  return a === 0 || (a === 169 && b === 254) || a >= 224;
}

/** Addresses of "your own network": allowed only with `allowPrivate`. */
function isPrivateV4([a, b]: Quad): boolean {
  return (
    a === 127 ||
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

function blockedV4(quad: Quad, policy: AddressPolicy): boolean {
  if (isAlwaysBlockedV4(quad)) return true;
  return !policy.allowPrivate && isPrivateV4(quad);
}

/** The IPv4 address an IPv6 one merely wraps (mapped, NAT64, deprecated compatible). */
function wrappedV4(groups: number[]): Quad | null {
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as Eight;
  const leadingZero = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0;
  const mapped = leadingZero && g4 === 0 && (g5 === 0xffff || g5 === 0);
  const nat64 = g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;
  if (!mapped && !nat64) return null;
  return [g6 >> 8, g6 & 255, g7 >> 8, g7 & 255];
}

function blockedV6(groups: number[], policy: AddressPolicy): boolean {
  const allZero = groups.every((group) => group === 0);
  const loopback = groups.slice(0, 7).every((group) => group === 0) && groups[7] === 1;
  if (allZero) return true;
  if (loopback) return !policy.allowPrivate;
  const wrapped = wrappedV4(groups);
  if (wrapped) return blockedV4(wrapped, policy);
  const first = groups[0] as number;
  if ((first & 0xffc0) === 0xfe80) return true; // link-local, always
  if ((first & 0xff00) === 0xff00) return true; // multicast
  if ((first & 0xfe00) === 0xfc00) return !policy.allowPrivate;
  return false;
}

/**
 * True when `address` must not receive a webhook. Takes a literal address (what a DNS
 * lookup returns, or a normalised URL host); anything that is not an IP is refused, so a
 * caller can never talk its way past the guard with an odd spelling.
 */
export function isBlockedAddress(address: string, policy: AddressPolicy = {}): boolean {
  const text = address.trim().replace(/^\[|\]$/g, '');
  const family = nodeBuiltin<typeof Net>('node:net').isIP(text);
  if (family === 4) {
    const quad = parseIpv4(text);
    return quad === null || blockedV4(quad, policy);
  }
  if (family === 6) {
    const groups = parseIpv6(text);
    return groups === null || blockedV6(groups, policy);
  }
  return true;
}
