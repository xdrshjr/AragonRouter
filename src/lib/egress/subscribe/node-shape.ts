import type { AirportProtocol } from '@/lib/egress/types';

/**
 * The shape of one parsed subscription line, plus the two naming rules.
 *
 * It lives in its own module because both `parse.ts` (share links) and `clash.ts` (proxies)
 * produce it: keeping it in `parse.ts` made the two files import each other, and the project
 * forbids cycles in the source graph.
 */

export interface ParsedNode {
  name: string;
  protocol: AirportProtocol;
  server: string;
  port: number;
  /** UUID or password; `null` when the line carries none (socks5 without auth). */
  credential: string | null;
  transport: string | null;
  security: string | null;
  sni: string | null;
  /** Whitelisted query parameters, credentials excluded by construction. */
  params: Record<string, string>;
  /** The name looks like a plan/expiry banner rather than a node. */
  informational: boolean;
}

/** A name matching this is plan information, not a node. */
const INFORMATIONAL_PATTERN =
  /剩余流量|套餐|到期|重置|官网|距离下次|流量|expire|traffic|remaining/i;

export const NODE_NAME_MAX_LENGTH = 120;

/** True when the label describes the plan instead of a machine. */
export function isInformationalName(name: string): boolean {
  return INFORMATIONAL_PATTERN.test(name);
}

/** Percent-decode, falling back to the raw text: a broken escape must not lose the name. */
export function decodeUrlText(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Decode a name, clip it, and fall back to `<protocol>-<host>:<port>` when it is empty. */
export function normalizeNodeName(
  raw: string | null | undefined,
  protocol: string,
  server: string,
  port: number,
): string {
  const text = (raw ?? '').trim();
  const decoded = text.length > 0 ? decodeUrlText(text) : '';
  const usable = decoded.trim();
  const name = usable.length > 0 ? usable : `${protocol}-${server}:${port}`;
  return name.length > NODE_NAME_MAX_LENGTH ? name.slice(0, NODE_NAME_MAX_LENGTH) : name;
}
