/**
 * Generation of the mihomo `config.yaml` that backs the optional core engine.
 *
 * The whole core engine rests on one idea: every lane is a `select` group plus a `mixed`
 * listener on its own port, so pointing a lane at a node is a single `PUT /proxies/...` call
 * and never depends on mihomo's ability to re-bind a listener. This file is pure (no IO) so
 * the protocol mapping can be compared field by field with a test - a wrong field name makes
 * mihomo reject the *entire* configuration, taking every core node down at once.
 */

/** The six protocols the core can dial; the built-in dialer handles `socks5`/`http`. */
export const CORE_PROXY_PROTOCOLS: readonly string[] = [
  'vless',
  'vmess',
  'trojan',
  'ss',
  'hysteria2',
  'tuic',
] as const;

/**
 * One node as the generator needs it: the stored columns plus the already decrypted
 * credential (decryption happens in `process.ts`, so this module never touches crypto).
 */
export interface CoreNodeRow {
  core_name: string | null;
  protocol: string;
  server: string;
  port: number;
  params: Record<string, string> | null;
  transport: string | null;
  security: string | null;
  sni: string | null;
  /** Plaintext credential (uuid, password or `uuid:password`); `null` when there is none. */
  credential?: string | null;
}

/** One lane as it appears in the generated YAML. */
export interface CoreLaneSpec {
  index: number;
  port: number;
  group: string;
}

export interface CoreConfigInput {
  apiPort: number;
  /** Clash API secret; an empty string omits the `secret` key (loopback only either way). */
  apiSecret: string;
  /** Requested lane count; the emitted count is capped by the number of usable proxies. */
  lanes: number;
  rows: readonly CoreNodeRow[];
}

export interface CoreConfigResult {
  yaml: string;
  /** Proxy names, in YAML order. */
  proxies: string[];
  lanes: CoreLaneSpec[];
  /** One line per row left out of the configuration, with the reason. */
  skipped: string[];
}

/** A node mapped to a Clash proxy, or the reason it cannot be represented. */
export type CoreProxyResult = { name: string; entry: Record<string, unknown> } | { reason: string };

/** Lane `index` listens on `apiPort + 1 + index` (README §14: the lane ports follow the API). */
export function lanePort(apiPort: number, index: number): number {
  return apiPort + 1 + index;
}

/** The `select` group and listener name of lane `index`. */
export function groupName(index: number): string {
  return `aragon-lane-${index}`;
}

function isCoreProtocol(protocol: string): boolean {
  return CORE_PROXY_PROTOCOLS.includes(protocol);
}

/** First non-empty value among `keys`, trimmed. */
function text(params: Record<string, string>, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = params[key];
    if (typeof value === 'string' && value.trim().length > 0) return value.trim();
  }
  return null;
}

/** `insecure`/`allowInsecure` style flags: `1`, `true` or `yes` all mean "skip the check". */
function isEnabledFlag(params: Record<string, string>, ...keys: string[]): boolean {
  const value = text(params, ...keys)?.toLowerCase();
  return value === '1' || value === 'true' || value === 'yes';
}

/**
 * Transport of a vless/vmess proxy. Subscriptions put it in `params.type` for links and in
 * `transport` for Clash YAML, so both are read; `tcp` is what mihomo assumes anyway.
 */
function transportOf(row: CoreNodeRow, params: Record<string, string>): string {
  return text(params, 'type') ?? row.transport ?? 'tcp';
}

/** `reality` turns TLS on even when the row's `security` column says nothing. */
function usesTls(row: CoreNodeRow, params: Record<string, string>): boolean {
  const security = (text(params, 'security') ?? row.security ?? '').toLowerCase();
  return security === 'tls' || security === 'reality' || security === 'xtls';
}

/** `sni` is spelled three ways across clients; all of them mean the same field. */
function sniOf(row: CoreNodeRow, params: Record<string, string>): string | null {
  return text(params, 'sni', 'servername') ?? row.sni;
}

function vlessEntry(row: CoreNodeRow, params: Record<string, string>, credential: string | null) {
  if (!credential) return { reason: 'vless node has no uuid' };
  const entry: Record<string, unknown> = {
    type: 'vless',
    uuid: credential,
    network: transportOf(row, params),
    udp: false,
  };
  if (usesTls(row, params)) entry.tls = true;
  const servername = sniOf(row, params);
  if (servername) entry.servername = servername;
  const publicKey = text(params, 'pbk');
  if (publicKey) {
    const reality: Record<string, unknown> = { 'public-key': publicKey };
    const shortId = text(params, 'sid');
    if (shortId) reality['short-id'] = shortId;
    entry['reality-opts'] = reality;
  }
  const flow = text(params, 'flow');
  if (flow) entry.flow = flow;
  entry['client-fingerprint'] = text(params, 'fp') ?? 'chrome';
  return { entry };
}

function vmessEntry(row: CoreNodeRow, params: Record<string, string>, credential: string | null) {
  if (!credential) return { reason: 'vmess node has no uuid' };
  const entry: Record<string, unknown> = {
    type: 'vmess',
    uuid: credential,
    alterId: Number.parseInt(text(params, 'aid') ?? '0', 10) || 0,
    cipher: text(params, 'scy') ?? 'auto',
    network: transportOf(row, params),
    udp: false,
  };
  const path = text(params, 'path');
  if (path) {
    const ws: Record<string, unknown> = { path };
    const host = text(params, 'host');
    if (host) ws.headers = { Host: host };
    entry['ws-opts'] = ws;
  }
  if (usesTls(row, params)) {
    entry.tls = true;
    const servername = sniOf(row, params);
    if (servername) entry.servername = servername;
  }
  return { entry };
}

function trojanEntry(row: CoreNodeRow, params: Record<string, string>, credential: string | null) {
  if (!credential) return { reason: 'trojan node has no password' };
  const entry: Record<string, unknown> = { type: 'trojan', password: credential, udp: false };
  const sni = sniOf(row, params);
  if (sni) entry.sni = sni;
  entry['skip-cert-verify'] = isEnabledFlag(params, 'insecure', 'allowInsecure');
  return { entry };
}

function ssEntry(row: CoreNodeRow, params: Record<string, string>, credential: string | null) {
  const cipher = text(params, 'method');
  if (!cipher) return { reason: 'ss node has no cipher' };
  if (!credential) return { reason: 'ss node has no password' };
  return { entry: { type: 'ss', cipher, password: credential, udp: false } };
}

function hysteria2Entry(
  row: CoreNodeRow,
  params: Record<string, string>,
  credential: string | null,
) {
  if (!credential) return { reason: 'hysteria2 node has no password' };
  const entry: Record<string, unknown> = { type: 'hysteria2', password: credential };
  const sni = sniOf(row, params);
  if (sni) entry.sni = sni;
  entry['skip-cert-verify'] = isEnabledFlag(params, 'insecure', 'allowInsecure');
  return { entry };
}

/** TUIC carries both halves of its credential in the colon-joined form. */
function tuicEntry(row: CoreNodeRow, params: Record<string, string>, credential: string | null) {
  if (!credential) return { reason: 'tuic node has no credential' };
  const separator = credential.indexOf(':');
  const uuid = separator > 0 ? credential.slice(0, separator) : credential;
  const password = separator > 0 ? credential.slice(separator + 1) : '';
  if (!password) return { reason: 'tuic credential is not uuid:password' };
  const entry: Record<string, unknown> = { type: 'tuic', uuid, password };
  const sni = sniOf(row, params);
  if (sni) entry.sni = sni;
  return { entry };
}

/** Protocol -> core field mapping, mirroring the table in spec §3.6.3. */
const ENTRY_BUILDERS: Record<
  string,
  (row: CoreNodeRow, params: Record<string, string>, credential: string | null) =>
    | { entry: Record<string, unknown> }
    | { reason: string }
> = {
  vless: vlessEntry,
  vmess: vmessEntry,
  trojan: trojanEntry,
  ss: ssEntry,
  hysteria2: hysteria2Entry,
  tuic: tuicEntry,
};

/**
 * Map one stored node to a Clash proxy entry.
 *
 * @throws never - an unmappable node returns `{reason}` so the caller can report it instead
 * of failing the whole configuration (one bad subscription row must not stop the core).
 */
export function coreProxyFromRow(row: CoreNodeRow): CoreProxyResult {
  const name = (row.core_name ?? '').trim();
  if (name.length === 0) return { reason: 'the node has no core name' };
  if (!isCoreProtocol(row.protocol)) {
    return { reason: `protocol ${row.protocol} is not supported by the egress core` };
  }
  if (!row.server || !Number.isFinite(row.port) || row.port <= 0) {
    return { reason: 'the node has no server or port' };
  }
  const params = row.params ?? {};
  const builder = ENTRY_BUILDERS[row.protocol];
  if (!builder) return { reason: `protocol ${row.protocol} is not supported by the egress core` };
  const built = builder(row, params, row.credential ?? null);
  if ('reason' in built) return built;
  return { name, entry: { name, server: row.server, port: row.port, ...built.entry } };
}

/** YAML scalar rendering: JSON double quotes are valid YAML and escape everything unsafe. */
function renderValue(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return `[${value.map(renderValue).join(', ')}]`;
  if (value !== null && typeof value === 'object') {
    return renderMapping(value as Record<string, unknown>);
  }
  return 'null';
}

function renderMapping(entry: Record<string, unknown>): string {
  const pairs = Object.entries(entry).map(([key, value]) => `${key}: ${renderValue(value)}`);
  return `{ ${pairs.join(', ')} }`;
}

function collectProxies(
  rows: readonly CoreNodeRow[],
): { names: string[]; lines: string[]; skipped: string[] } {
  const names: string[] = [];
  const lines: string[] = [];
  const skipped: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const mapped = coreProxyFromRow(row);
    const label = row.core_name ?? `${row.protocol} ${row.server}:${row.port}`;
    if ('reason' in mapped) {
      skipped.push(`${label}: ${mapped.reason}`);
      continue;
    }
    // mihomo refuses a whole configuration when two proxies share a name, so a duplicate
    // costs one node instead of every lane.
    if (seen.has(mapped.name)) {
      skipped.push(`${label}: duplicate core name`);
      continue;
    }
    seen.add(mapped.name);
    names.push(mapped.name);
    lines.push(`  - ${renderMapping(mapped.entry)}`);
  }
  return { names, lines, skipped };
}

function buildLanes(apiPort: number, requested: number, proxyCount: number): CoreLaneSpec[] {
  if (proxyCount === 0) return [];
  const count = Math.max(0, Math.min(Math.trunc(requested), 8, proxyCount));
  const lanes: CoreLaneSpec[] = [];
  for (let index = 0; index < count; index += 1) {
    lanes.push({ index, port: lanePort(apiPort, index), group: groupName(index) });
  }
  return lanes;
}

function groupLines(names: string[], lanes: CoreLaneSpec[]): string[] {
  if (lanes.length === 0) return ['proxy-groups: []'];
  const lines = ['proxy-groups:'];
  for (const lane of lanes) {
    const proxies = renderValue(names);
    lines.push(`  - { name: ${renderValue(lane.group)}, type: select, proxies: ${proxies} }`);
  }
  return lines;
}

function listenerLines(lanes: CoreLaneSpec[]): string[] {
  if (lanes.length === 0) return ['listeners: []'];
  const lines = ['listeners:'];
  for (const lane of lanes) {
    lines.push(
      `  - { name: ${renderValue(lane.group)}, type: mixed, port: ${lane.port}, ` +
        `listen: 127.0.0.1, proxy: ${renderValue(lane.group)} }`,
    );
  }
  return lines;
}

/**
 * Build the complete `config.yaml` for the core.
 *
 * `mixed-port: 0` is deliberate: clients only ever use the per-lane listeners, so a second
 * shared entry point would be an unaudited way out of the gateway. With no usable proxy the
 * file still has to be valid, hence the `MATCH,DIRECT` fallback and zero lanes.
 */
export function generateCoreConfig(input: CoreConfigInput): CoreConfigResult {
  const apiPort = Math.trunc(input.apiPort);
  const { names, lines, skipped } = collectProxies(input.rows);
  const lanes = buildLanes(apiPort, input.lanes, names.length);
  const yaml: string[] = [
    'mixed-port: 0',
    'allow-lan: false',
    'mode: rule',
    'log-level: warning',
    `external-controller: 127.0.0.1:${apiPort}`,
  ];
  if (input.apiSecret.length > 0) yaml.push(`secret: ${renderValue(input.apiSecret)}`);
  yaml.push('proxies:' + (lines.length === 0 ? ' []' : ''), ...lines);
  yaml.push(...groupLines(names, lanes));
  yaml.push(...listenerLines(lanes));
  yaml.push('rules:');
  const fallbackGroup = lanes[0]?.group ?? 'DIRECT';
  yaml.push(`  - MATCH,${fallbackGroup}`);
  return { yaml: `${yaml.join('\n')}\n`, proxies: names, lanes, skipped };
}
