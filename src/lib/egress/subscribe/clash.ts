import type { AirportProtocol } from '@/lib/egress/types';
import { isInformationalName, normalizeNodeName, type ParsedNode } from './node-shape';

/**
 * Clash / mihomo `proxies:` parsing, line by line.
 *
 * A full YAML parser is not worth a dependency here: a subscription's `proxies:` section is
 * a flat list of flat maps, and the console only needs the fields in the mapping table
 * below. Anything this reader cannot make sense of becomes one `skipped` entry with a
 * reason - never a silent empty list, which would look like "the subscription has no nodes".
 */

type Mapping = Record<string, unknown>;

const MAX_PROXY_ITEMS = 5_000;

/** Split `a: 1, b: "x,y", c: {d: 1}` on the commas that are not inside quotes or braces. */
function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let current = '';
  for (const char of text) {
    if (quote) {
      current += char;
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      current += char;
      continue;
    }
    if (char === '{' || char === '[') depth += 1;
    if (char === '}' || char === ']') depth -= 1;
    if (char === ',' && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  if (current.trim().length > 0) parts.push(current);
  return parts;
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

function coerce(value: string): unknown {
  const text = unquote(value);
  if (text === 'true') return true;
  if (text === 'false') return false;
  if (/^-?\d+$/.test(text)) return Number.parseInt(text, 10);
  return text;
}

/** `{a: 1, b: x}` -> mapping; a non-map value is returned as a plain string. */
function parseInlineMap(text: string): Mapping {
  const trimmed = text.trim();
  const map: Mapping = {};
  if (!trimmed.startsWith('{')) {
    map.value = unquote(trimmed);
    return map;
  }
  const inner = trimmed.slice(1, trimmed.endsWith('}') ? -1 : undefined);
  for (const entry of splitTopLevel(inner)) {
    const separator = entry.indexOf(':');
    if (separator <= 0) continue;
    map[unquote(entry.slice(0, separator))] = coerce(entry.slice(separator + 1));
  }
  return map;
}

/** Split `key: value` at the first colon that is followed by a space or the end. */
export function splitKeyValue(line: string): { key: string; value: string } | null {
  const trimmed = line.trim();
  const separator = trimmed.indexOf(':');
  if (separator <= 0) return null;
  return {
    key: unquote(trimmed.slice(0, separator)),
    value: trimmed.slice(separator + 1).trim(),
  };
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

/** One `- …` item plus the deeper lines that belong to it. */
function readItem(lines: string[], start: number, indent: number): { item: Mapping; next: number } {
  const first = (lines[start] ?? '').slice(indent + 1).trim();
  const item: Mapping = first.startsWith('{') ? parseInlineMap(first) : {};
  let index = start + 1;
  if (first.length > 0 && !first.startsWith('{')) {
    const pair = splitKeyValue(first);
    if (pair) item[pair.key] = coerce(pair.value);
  }
  let blockKey: string | null = null;
  let blockIndent = -1;
  while (index < lines.length) {
    const line = lines[index] ?? '';
    if (line.trim().length === 0) {
      index += 1;
      continue;
    }
    const lineIndent = indentOf(line);
    if (lineIndent < indent || (lineIndent === indent && line.trimStart().startsWith('- '))) break;
    index += 1;
    const pair = splitKeyValue(line);
    if (!pair) continue;
    if (lineIndent > blockIndent) blockIndent = lineIndent;
    if (blockKey && lineIndent > indent && pair.value.length === 0) {
      item[pair.key] = {};
      blockKey = null;
      continue;
    }
    blockKey = pair.value.length === 0 ? pair.key : null;
    item[pair.key] = pair.value.length === 0 ? {} : coerce(pair.value);
  }
  return { item, next: index };
}

/**
 * The `proxies:` list of a Clash configuration.
 *
 * @returns `error` set (and `proxies` empty) when there is no usable `proxies:` block.
 */
export function parseClashProxies(body: string): { proxies: Mapping[]; error: string | null } {
  const lines = body.split(/\r?\n/);
  const start = lines.findIndex((line) => /^proxies\s*:/.test(line));
  if (start < 0) return { proxies: [], error: 'clash body has no proxies block' };
  const header = splitKeyValue(lines[start] ?? '');
  if (header && header.value.startsWith('[') && header.value !== '[ ]') {
    // Flow style `proxies: [{...}, {...}]`.
    const inner = header.value.replace(/^\[/, '').replace(/\]$/, '');
    const proxies = splitTopLevel(inner)
      .map((entry) => parseInlineMap(entry))
      .filter((entry) => Object.keys(entry).length > 0);
    return proxies.length > 0
      ? { proxies, error: null }
      : { proxies: [], error: 'clash proxies block is empty' };
  }
  const proxies: Mapping[] = [];
  let index = start + 1;
  while (index < lines.length) {
    const line = lines[index] ?? '';
    if (line.trim().length === 0) {
      index += 1;
      continue;
    }
    const indent = indentOf(line);
    if (indent === 0 && !line.trimStart().startsWith('-')) break;
    if (!line.trimStart().startsWith('-')) {
      index += 1;
      continue;
    }
    const { item, next } = readItem(lines, index, indent);
    if (Object.keys(item).length > 0) proxies.push(item);
    if (proxies.length > MAX_PROXY_ITEMS) return { proxies, error: 'clash proxies block is too large' };
    index = next;
  }
  if (proxies.length === 0) return { proxies: [], error: 'clash proxies block is empty' };
  return { proxies, error: null };
}

function text(record: Mapping, keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim().length > 0) return value.trim();
    if (typeof value === 'number') return String(value);
  }
  return null;
}

function bool(record: Mapping, keys: readonly string[]): boolean {
  for (const key of keys) {
    const value = record[key];
    if (value === true || value === 'true') return true;
    if (value === 1 || value === '1') return true;
  }
  return false;
}

function nested(record: Mapping, key: string): Mapping {
  const value = record[key];
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return value as Mapping;
  }
  if (typeof value === 'string' && value.trim().startsWith('{')) return parseInlineMap(value);
  return {};
}

function port(record: Mapping): number | null {
  const raw = record.port;
  const value = typeof raw === 'number' ? raw : Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(value) || value <= 0 || value > 65535) return null;
  return Math.trunc(value);
}

/** Which Clash `type` maps onto which airport protocol. */
export const CLASH_TYPES: Readonly<Record<string, AirportProtocol>> = {
  vless: 'vless',
  vmess: 'vmess',
  trojan: 'trojan',
  ss: 'ss',
  hysteria2: 'hysteria2',
  tuic: 'tuic',
  socks5: 'socks5',
  http: 'http',
};

/** Map one Clash proxy onto the internal node shape, or explain why it cannot. */
export function clashProxyToNode(proxy: Mapping): { node: ParsedNode } | { reason: string } {
  const type = text(proxy, ['type'])?.toLowerCase();
  const protocol = type ? CLASH_TYPES[type] : undefined;
  if (!type || !protocol) return { reason: `unsupported clash proxy type "${type ?? ''}"` };
  const server = text(proxy, ['server']);
  const targetPort = port(proxy);
  if (!server || !targetPort) return { reason: 'clash proxy has no server or port' };
  const credential = credentialOf(protocol, proxy);
  const params = paramsOf(protocol, proxy);
  const name = normalizeNodeName(text(proxy, ['name']), protocol, server, targetPort);
  return {
    node: {
      name,
      protocol,
      server,
      port: targetPort,
      credential,
      transport: text(proxy, ['network', 'net']),
      security: securityOf(proxy),
      sni: text(proxy, ['servername', 'sni']),
      params,
      informational: isInformationalName(name),
    },
  };
}

function credentialOf(protocol: AirportProtocol, proxy: Mapping): string | null {
  if (protocol === 'ss') return text(proxy, ['password']);
  if (protocol === 'socks5' || protocol === 'http') {
    const user = text(proxy, ['username']);
    if (!user) return null;
    return `${user}:${text(proxy, ['password']) ?? ''}`;
  }
  if (protocol === 'tuic') {
    const uuid = text(proxy, ['uuid']);
    return uuid ? `${uuid}:${text(proxy, ['password']) ?? ''}` : text(proxy, ['password']);
  }
  if (protocol === 'vmess' || protocol === 'vless') return text(proxy, ['uuid']);
  return text(proxy, ['password']);
}

function securityOf(proxy: Mapping): string | null {
  if (proxy['reality-opts'] !== undefined) return 'reality';
  const tls = proxy.tls;
  if (tls === true || tls === 'true') return 'tls';
  if (typeof tls === 'string' && tls.length > 0) return tls;
  return null;
}

/** Flatten the fields the core generator needs into the whitelisted param map. */
function paramsOf(protocol: AirportProtocol, proxy: Mapping): Record<string, string> {
  const params: Record<string, string> = {};
  const put = (key: string, value: string | null): void => {
    if (value !== null && value.length > 0) params[key] = value;
  };
  put('type', text(proxy, ['network', 'net']));
  put('scy', text(proxy, ['cipher']));
  put('aid', text(proxy, ['alterId', 'alter-id']));
  put('fp', text(proxy, ['client-fingerprint']));
  put('flow', text(proxy, ['flow']));
  if (protocol === 'ss') put('method', text(proxy, ['cipher']));
  const reality = nested(proxy, 'reality-opts');
  put('pbk', text(reality, ['public-key']));
  put('sid', text(reality, ['short-id']));
  const ws = nested(proxy, 'ws-opts');
  put('path', text(ws, ['path']));
  put('host', text(ws, ['host']) ?? text(ws, ['Host']));
  if (bool(proxy, ['skip-cert-verify'])) params.insecure = '1';
  return params;
}
