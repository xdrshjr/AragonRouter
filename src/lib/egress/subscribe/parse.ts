import type { AirportProtocol } from '@/lib/egress/types';
import { clashProxyToNode, parseClashProxies } from './clash';
import {
  decodeUrlText,
  isInformationalName,
  normalizeNodeName,
  type ParsedNode,
} from './node-shape';

export type { ParsedNode } from './node-shape';
export { isInformationalName, normalizeNodeName } from './node-shape';

/**
 * Subscription parsing: three body shapes, six link protocols, and the two rules the real
 * sample subscription forced on this code (see the design's §0.2):
 *
 *  1. informational pseudo-nodes are *marked*, so the caller can drop them;
 *  2. the query string is whitelisted, so a credential can never end up in `params_json`.
 *
 * Nothing here throws on bad input: a line that cannot be read becomes one `skipped` entry
 * with its reason, because a subscription that half-parses is still worth importing.
 */

export interface ParseReport {
  nodes: ParsedNode[];
  skipped: Array<{ line: string; reason: string }>;
  format: 'base64-links' | 'links' | 'clash-yaml' | 'clash-yaml-unsupported';
}

/** Query keys that are allowed to reach `params_json`; anything else is dropped. */
export const AIRPORT_PARAM_KEYS: readonly string[] = [
  'type',
  'mode',
  'security',
  'encryption',
  'flow',
  'pbk',
  'sid',
  'spx',
  'fp',
  'sni',
  'servername',
  'host',
  'path',
  'scy',
  'aid',
  'method',
  'insecure',
  'alpn',
  'allowInsecure',
  'obfs',
  'obfs-password',
  'plugin',
  'congestion-controller',
  'udp-relay-mode',
  'reduce-rtt',
];

const LINE_PREVIEW_LENGTH = 120;
const BASE64_PATTERN = /^[A-Za-z0-9+/=_-]+$/;

/** Keep only whitelisted keys; reports whether anything was dropped. */
export function filterParams(search: URLSearchParams): {
  params: Record<string, string>;
  dropped: number;
} {
  const params: Record<string, string> = {};
  let dropped = 0;
  search.forEach((value, key) => {
    if (!AIRPORT_PARAM_KEYS.includes(key)) {
      dropped += 1;
      return;
    }
    params[key] = value;
  });
  return { params, dropped };
}

/** Loose base64 (URL-safe alphabet, missing padding) -> text, or `null` if unreadable. */
export function decodeBase64Loose(value: string): string | null {
  const compact = value.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (compact.length === 0) return null;
  const padded = compact + '='.repeat((4 - (compact.length % 4)) % 4);
  try {
    const decoded = Buffer.from(padded, 'base64').toString('utf8');
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
}

interface LinkFailure {
  reason: string;
}

function parsePort(raw: string | number): number | null {
  const port = typeof raw === 'number' ? raw : Number.parseInt(raw, 10);
  if (!Number.isFinite(port) || port <= 0 || port > 65535) return null;
  return Math.trunc(port);
}

/** `host:port`, `[v6]:port` -> parts; `null` when there is no usable port. */
export function splitHostPort(value: string): { server: string; port: number } | null {
  const trimmed = value.trim();
  if (trimmed.startsWith('[')) {
    const close = trimmed.indexOf(']');
    if (close < 0) return null;
    const server = trimmed.slice(1, close);
    const port = parsePort(trimmed.slice(close + 1).replace(/^:/, ''));
    return server && port ? { server, port } : null;
  }
  const colon = trimmed.lastIndexOf(':');
  if (colon <= 0) return null;
  const server = trimmed.slice(0, colon);
  const port = parsePort(trimmed.slice(colon + 1));
  return server && port ? { server, port } : null;
}

/** Everything a URL-shaped share link contributes. */
function fromUrl(line: string, protocol: AirportProtocol): ParsedNode | LinkFailure {
  let url: URL;
  try {
    url = new URL(line);
  } catch {
    return { reason: `unreadable ${protocol} link` };
  }
  const port = parsePort(url.port);
  if (!port || !url.hostname) return { reason: `${protocol} link has no usable host:port` };
  const username = decodeUrlText(url.username);
  const password = decodeUrlText(url.password);
  const { params } = filterParams(url.searchParams);
  const credential = buildCredential(protocol, username, password);
  if (credential === null && protocol !== 'socks5' && protocol !== 'http') {
    return { reason: `${protocol} link carries no credential` };
  }
  return {
    name: '',
    protocol,
    server: url.hostname,
    port,
    credential,
    transport: params.type ?? null,
    security: params.security ?? null,
    sni: params.sni ?? params.servername ?? null,
    params,
    informational: false,
  } satisfies ParsedNode;
}

/** Which userinfo layouts each protocol uses (uuid, `uuid:password`, `user:pass`). */
function buildCredential(
  protocol: AirportProtocol,
  username: string,
  password: string,
): string | null {
  if (protocol === 'tuic') return username ? `${username}:${password}` : null;
  if (protocol === 'socks5' || protocol === 'http') {
    if (!username) return null;
    return `${username}:${password}`;
  }
  if (protocol === 'hysteria2') return username ? `${username}${password ? `:${password}` : ''}` : null;
  return username.length > 0 ? username : null;
}

/** `vmess://<base64 json>` */
function parseVmess(line: string): ParsedNode | LinkFailure {
  const payload = line.slice('vmess://'.length).split('#')[0] ?? '';
  const json = decodeBase64Loose(payload);
  if (!json) return { reason: 'vmess link payload is not base64' };
  let record: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(json);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { reason: 'vmess payload is not a JSON object' };
    }
    record = parsed as Record<string, unknown>;
  } catch {
    return { reason: 'vmess payload is not valid JSON' };
  }
  const port = parsePort(String(record.port ?? ''));
  const server = typeof record.add === 'string' ? record.add.trim() : '';
  const id = typeof record.id === 'string' ? record.id.trim() : '';
  if (!server || !port || !id) return { reason: 'vmess payload has no address, port or id' };
  const params: Record<string, string> = {};
  const put = (key: string, value: unknown): void => {
    if (typeof value === 'string' && value.length > 0) params[key] = value;
    else if (typeof value === 'number') params[key] = String(value);
  };
  put('scy', record.scy);
  put('aid', record.aid);
  put('path', record.path);
  put('host', record.host);
  put('alpn', record.alpn);
  put('fp', record.fp);
  const transport = typeof record.net === 'string' ? record.net : null;
  const tls = typeof record.tls === 'string' ? record.tls : '';
  // A vmess link keeps its label in the JSON payload, not in a `#fragment`.
  const name = normalizeNodeName(
    typeof record.ps === 'string' ? record.ps : null,
    'vmess',
    server,
    port,
  );
  return {
    name,
    protocol: 'vmess',
    server,
    port,
    credential: id,
    transport,
    security: tls.length > 0 ? tls : 'none',
    sni: typeof record.sni === 'string' && record.sni ? record.sni : null,
    params,
    informational: isInformationalName(name),
  };
}

/** `ss://<base64(method:password)>@host:port`, or the whole-payload SIP002 variant. */
function parseShadowsocks(line: string): ParsedNode | LinkFailure {
  const rest = line.slice('ss://'.length);
  const hashAt = rest.indexOf('#');
  const body = hashAt >= 0 ? rest.slice(0, hashAt) : rest;
  const at = body.lastIndexOf('@');
  let method = '';
  let password = '';
  let endpoint = '';
  if (at > 0) {
    const userinfo = decodeBase64Loose(body.slice(0, at)) ?? body.slice(0, at);
    const separator = userinfo.indexOf(':');
    if (separator <= 0) return { reason: 'ss userinfo is not method:password' };
    method = userinfo.slice(0, separator);
    password = userinfo.slice(separator + 1);
    endpoint = body.slice(at + 1);
  } else {
    const decoded = decodeBase64Loose(body);
    if (!decoded) return { reason: 'ss payload is not base64' };
    const parts = splitHostPort(decoded.slice(decoded.lastIndexOf('@') + 1));
    const userinfo = decoded.slice(0, Math.max(0, decoded.lastIndexOf('@')));
    const separator = userinfo.indexOf(':');
    if (!parts || separator <= 0) return { reason: 'ss payload is not a share link' };
    method = userinfo.slice(0, separator);
    password = userinfo.slice(separator + 1);
    endpoint = `${parts.server}:${parts.port}`;
  }
  const host = splitHostPort(endpoint);
  if (!host) return { reason: 'ss link has no usable host:port' };
  return {
    name: '',
    protocol: 'ss',
    server: host.server,
    port: host.port,
    credential: password,
    transport: null,
    security: null,
    sni: null,
    params: method ? { method } : {},
    informational: false,
  };
}

const URL_PROTOCOLS: Readonly<Record<string, AirportProtocol>> = {
  'vless://': 'vless',
  'trojan://': 'trojan',
  'hysteria2://': 'hysteria2',
  'hy2://': 'hysteria2',
  'tuic://': 'tuic',
  'socks5://': 'socks5',
  'socks://': 'socks5',
  'http://': 'http',
  'https://': 'http',
};

/** One share link -> one node, or the reason it was skipped. */
export function parseShareLink(line: string): ParsedNode | LinkFailure {
  const text = line.trim();
  if (text.length === 0) return { reason: 'empty line' };
  if (text.startsWith('vmess://')) return parseVmess(text);
  if (text.startsWith('ss://')) return parseShadowsocks(text);
  for (const [prefix, protocol] of Object.entries(URL_PROTOCOLS)) {
    if (!text.startsWith(prefix)) continue;
    const parsed = fromUrl(text, protocol);
    if ('reason' in parsed) return parsed;
    return { ...parsed, name: normalizeNodeName(nameFromLink(text), protocol, parsed.server, parsed.port) };
  }
  return { reason: 'unsupported link scheme' };
}

/** The `#fragment` of a share link, still percent-encoded. */
function nameFromLink(line: string): string | null {
  const hashAt = line.indexOf('#');
  return hashAt >= 0 ? line.slice(hashAt + 1) : null;
}

function withName(node: ParsedNode, raw: string | null): ParsedNode {
  const name = normalizeNodeName(raw, node.protocol, node.server, node.port);
  return { ...node, name, informational: isInformationalName(name) };
}

function preview(line: string): string {
  return line.length > LINE_PREVIEW_LENGTH ? line.slice(0, LINE_PREVIEW_LENGTH) : line;
}

function parseLines(text: string): ParseReport {
  const nodes: ParsedNode[] = [];
  const skipped: Array<{ line: string; reason: string }> = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith('#')) continue;
    const parsed = parseShareLink(line);
    if ('reason' in parsed) {
      skipped.push({ line: preview(line), reason: parsed.reason });
      continue;
    }
    nodes.push(withName(parsed, nameFromLink(line)));
  }
  return { nodes, skipped, format: 'links' };
}

function tryBase64Body(text: string): string | null {
  // Whitespace is irrelevant to the encoding, and a body wrapped at 76 columns (which is a
  // perfectly normal subscription) would otherwise fail the pattern and be reported as
  // "unrecognized format" even though it decodes cleanly.
  const compact = text.replace(/\s+/g, '');
  if (compact.length === 0 || !BASE64_PATTERN.test(compact)) return null;
  const decoded = decodeBase64Loose(compact);
  if (!decoded || !decoded.includes('://')) return null;
  return decoded;
}

/**
 * Parse a subscription body.
 *
 * The probe order is fixed by the shapes seen in the wild: Clash YAML first (it has a
 * top-level `proxies:` key), then a fully base64 body, then a plain link list.
 */
export function parseSubscription(body: string): ParseReport {
  const text = body.replace(/^\uFEFF/, '').trim();
  if (text.length === 0) {
    return {
      nodes: [],
      skipped: [{ line: '', reason: 'subscription body is empty' }],
      format: 'links',
    };
  }
  if (/^proxies\s*:/m.test(text)) {
    const clash = parseClashProxies(text);
    if (clash.error) {
      return {
        nodes: [],
        skipped: [{ line: preview(text), reason: clash.error }],
        format: 'clash-yaml-unsupported',
      };
    }
    const nodes: ParsedNode[] = [];
    const skipped: Array<{ line: string; reason: string }> = [];
    for (const proxy of clash.proxies) {
      const mapped = clashProxyToNode(proxy);
      if ('reason' in mapped) {
        skipped.push({ line: preview(JSON.stringify(proxy)), reason: mapped.reason });
        continue;
      }
      nodes.push(mapped.node);
    }
    return { nodes, skipped, format: 'clash-yaml' };
  }
  const decoded = tryBase64Body(text);
  if (decoded) {
    const report = parseLines(decoded);
    return { ...report, format: 'base64-links' };
  }
  const report = parseLines(text);
  if (report.nodes.length === 0) {
    return {
      nodes: [],
      skipped: [{ line: preview(text), reason: 'unrecognized subscription format' }],
      format: 'links',
    };
  }
  return report;
}
