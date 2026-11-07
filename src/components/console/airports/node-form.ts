/**
 * The editable model of one egress node, and the mirror of the server's paste rules.
 *
 * Two jobs, both DOM-free:
 *
 *  1. **form ↔ payload** - a manual node is `name`, `protocol`, `server`, `port`, an
 *     optional credential and a handful of transport fields; the builders below turn the
 *     form into `POST /api/admin/airports/[id]/nodes` and the detail dialog into
 *     `PATCH /api/admin/nodes/[nodeId]`.
 *  2. **`scheme://` parsing** - an operator pastes a share link instead of typing seven
 *     fields. The parser deliberately accepts *nothing the server would reject*: the same
 *     eight protocols, the same 1..65535 port range, the same name fallback. It is a
 *     convenience for the form, never a second definition of what a node is.
 *
 * Field-level messages live next to the rule that produces them (like `routes/route-form.ts`);
 * the wording of the surrounding form - labels, hints, dialog titles - lives in
 * `airport-copy.ts`, so the two layers cannot drift into two vocabularies.
 */

import {
  AIRPORT_PROTOCOLS,
  isAirportProtocol,
  type AirportNodePublic,
  type AirportProtocol,
  type CreateNodePayload,
  type UpdateNodePayload,
} from '@/components/console/types';

/** The port range the server accepts, mirrored so a typo is refused locally. */
export const NODE_PORT_MIN = 1;
export const NODE_PORT_MAX = 65535;

/** Longest node name the console offers to send. */
export const NODE_NAME_MAX_LENGTH = 200;

/** The protocol a hand-added node starts on. */
export const DEFAULT_NODE_PROTOCOL: AirportProtocol = 'vless';

/**
 * Transport parameters the console will carry over from a pasted link.
 *
 * Everything outside this list is dropped: the server stores a whitelist (the kernel never
 * persists an unknown key), and echoing an unknown key back would suggest the gateway kept
 * something it did not.
 */
export const PARAM_WHITELIST: readonly string[] = [
  'pbk', 'sid', 'spx', 'fp', 'flow', 'sni', 'alpn', 'host', 'path', 'type', 'mode',
  'serviceName', 'obfs', 'obfs-password', 'security', 'allowInsecure',
];

/* -------------------------------------------------------------------------- */
/* Values                                                                      */
/* -------------------------------------------------------------------------- */

/** One editable node. The port stays text: an `<input>` cannot hold a number safely. */
export interface NodeFormValues {
  name: string;
  protocol: AirportProtocol;
  server: string;
  port: string;
  credential: string;
  sni: string;
  transport: string;
  security: string;
  params: Record<string, string>;
  enabled: boolean;
}

/** Per-field messages; `null` means "this field is fine". */
export interface NodeFormErrors {
  name: string | null;
  server: string | null;
  port: string | null;
}

/** A blank create form. */
export function emptyNodeForm(): NodeFormValues {
  return {
    name: '',
    protocol: DEFAULT_NODE_PROTOCOL,
    server: '',
    port: '443',
    credential: '',
    sni: '',
    transport: '',
    security: '',
    params: {},
    enabled: true,
  };
}

/** No messages. */
export function emptyNodeFormErrors(): NodeFormErrors {
  return { name: null, server: null, port: null };
}

/** True when at least one message is set (the save must be refused locally). */
export function hasNodeFormErrors(errors: NodeFormErrors): boolean {
  return errors.name !== null || errors.server !== null || errors.port !== null;
}

/** Patch one field and clear its message. */
export function patchNodeForm(
  values: NodeFormValues,
  patch: Partial<NodeFormValues>,
): NodeFormValues {
  return { ...values, ...patch };
}

/* -------------------------------------------------------------------------- */
/* host / port                                                                 */
/* -------------------------------------------------------------------------- */

/** True for a port the server accepts. */
export function isPortInRange(port: number): boolean {
  return Number.isInteger(port) && port >= NODE_PORT_MIN && port <= NODE_PORT_MAX;
}

/**
 * `host:port` -> `{ host, port }`, or `null`.
 *
 * Bracketed IPv6 (`[::1]:443`) is accepted; a bare IPv6 without brackets is refused, which
 * is the same reading the server's own parser has (`:` becomes ambiguous otherwise).
 */
export function parseHostPort(raw: string): { host: string; port: number } | null {
  const text = raw.trim();
  if (text.length === 0) return null;
  const bracketed = /^\[([0-9a-fA-F:.]+)\]:(\d{1,5})$/.exec(text);
  if (bracketed?.[1] !== undefined) {
    const port = Number(bracketed[2]);
    return isPortInRange(port) ? { host: bracketed[1], port } : null;
  }
  const plain = /^([^\s:/?#[\]@]+):(\d{1,5})$/.exec(text);
  if (plain?.[1] === undefined) return null;
  const port = Number(plain[2]);
  return isPortInRange(port) ? { host: plain[1], port } : null;
}

/** Why a host is not usable, or `null` when it is. */
export function validateHost(value: string): string | null {
  const host = value.trim();
  if (host.length === 0) return 'Enter the host or IP address.';
  if (host.length > 253) return 'The host must be at most 253 characters.';
  if (/[\s:/?#@[\]\\]/.test(host)) return 'The host must not contain spaces, a slash or a port.';
  return null;
}

/** Why a port is not usable, or `null` when it is. */
export function validatePort(value: string): string | null {
  const text = value.trim();
  if (!/^\d{1,5}$/.test(text)) return 'The port must be a whole number.';
  if (!isPortInRange(Number(text))) {
    return `The port must be between ${NODE_PORT_MIN} and ${NODE_PORT_MAX}.`;
  }
  return null;
}

/** `host:port` as one field, validated as one field. */
export function validateHostPort(value: string): string | null {
  if (value.trim().length === 0) return 'Enter host:port, for example 1.2.3.4:443.';
  return parseHostPort(value) === null ? 'Enter host:port with a port between 1 and 65535.' : null;
}

/** The endpoint a manually typed node would get. */
export function endpointOf(values: NodeFormValues): string {
  return values.server.trim().length > 0 ? `${values.server.trim()}:${values.port.trim()}` : '';
}

/* -------------------------------------------------------------------------- */
/* Validation and payloads                                                     */
/* -------------------------------------------------------------------------- */

/** The whole form, validated once. A credential is optional (SOCKS5/HTTP may have none). */
export function validateNodeForm(values: NodeFormValues): NodeFormErrors {
  const name = values.name.trim();
  return {
    name:
      name.length === 0
        ? 'Enter a name for this node.'
        : name.length > NODE_NAME_MAX_LENGTH
          ? `The name must be at most ${NODE_NAME_MAX_LENGTH} characters.`
          : null,
    server: validateHost(values.server),
    port: validatePort(values.port),
  };
}

/** Only the whitelisted, non-empty parameters survive a save. */
export function whitelistedParams(params: Record<string, string>): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const [key, value] of Object.entries(params)) {
    if (PARAM_WHITELIST.includes(key) && typeof value === 'string' && value.length > 0) {
      kept[key] = value;
    }
  }
  return kept;
}

/** `POST /api/admin/airports/[id]/nodes` body. Blank optional fields are omitted. */
export function buildCreateNodeInput(values: NodeFormValues): CreateNodePayload {
  const params = whitelistedParams(values.params);
  const credential = values.credential.trim();
  const sni = values.sni.trim().length > 0 ? values.sni.trim() : null;
  const transport = values.transport.trim().length > 0 ? values.transport.trim() : null;
  const security = values.security.trim().length > 0 ? values.security.trim() : null;
  return {
    name: values.name.trim(),
    protocol: values.protocol,
    server: values.server.trim(),
    port: Number(values.port.trim()),
    ...(credential.length > 0 ? { credential } : {}),
    ...(Object.keys(params).length > 0 ? { params } : {}),
    transport,
    security,
    sni,
    enabled: values.enabled,
  };
}

/** The editable half of a node, as the detail dialog holds it. */
export interface NodeEditValues {
  name: string;
  enabled: boolean;
  note: string;
}

/** The detail dialog's values for one stored node. */
export function nodeToEditValues(node: AirportNodePublic): NodeEditValues {
  return { name: node.name, enabled: node.enabled, note: '' };
}

/** True when the edit dialog would actually write something. */
export function hasNodeEditChanges(values: NodeEditValues, node: AirportNodePublic): boolean {
  return (
    values.name.trim() !== node.name ||
    values.enabled !== node.enabled ||
    values.note.trim().length > 0
  );
}

/** `PATCH /api/admin/nodes/[nodeId]` body; only what changed (the note only when typed). */
export function buildUpdateNodeInput(
  values: NodeEditValues,
  node: AirportNodePublic,
): UpdateNodePayload {
  const patch: UpdateNodePayload = {};
  const name = values.name.trim();
  if (name.length > 0 && name !== node.name) patch.name = name;
  if (values.enabled !== node.enabled) patch.enabled = values.enabled;
  const note = values.note.trim();
  if (note.length > 0) patch.note = note;
  return patch;
}

/* -------------------------------------------------------------------------- */
/* Paste parsing (mirror of the server's rules)                                */
/* -------------------------------------------------------------------------- */

/** The name a node gets when its link carries no `#fragment`. */
export function nameFallback(protocol: string, server: string, port: number): string {
  return `${protocol} ${server}:${port}`;
}

/** One parsed share link, ready to be poured into {@link NodeFormValues}. */
export interface ParsedNode {
  name: string;
  protocol: AirportProtocol;
  server: string;
  port: number;
  credential: string;
  sni: string;
  transport: string;
  security: string;
  params: Record<string, string>;
}

/**
 * The result of a paste: the node, or one sentence saying what is wrong with the link.
 *
 * A discriminated union rather than a thrown error, because "the operator pasted something
 * else" is a normal path through the dialog, not an exception.
 */
export type ParseNodeResult = { ok: true; node: ParsedNode } | { ok: false; error: string };

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function decodeBase64(value: string): string | null {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  try {
    const decoded = atob(normalized);
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
}

/** Split `key=value&…` into the whitelisted parameter map (unknown keys are dropped). */
export function readLinkParams(query: string): Record<string, string> {
  const params: Record<string, string> = {};
  for (const pair of query.split('&')) {
    const index = pair.indexOf('=');
    if (index <= 0) continue;
    const key = safeDecode(pair.slice(0, index));
    const value = safeDecode(pair.slice(index + 1));
    if (PARAM_WHITELIST.includes(key) && value.length > 0) params[key] = value;
  }
  return params;
}

/** A `vmess://<base64 JSON>` share link, as the form understands it. */
function parseVmessPayload(payload: string): ParseNodeResult {
  const json = decodeBase64(payload);
  if (json === null) return { ok: false, error: 'The vmess link carries no readable payload.' };
  let record: Record<string, unknown>;
  try {
    record = JSON.parse(json) as Record<string, unknown>;
  } catch {
    return { ok: false, error: 'The vmess payload is not valid JSON.' };
  }
  const server = typeof record.add === 'string' ? record.add.trim() : '';
  const port = Number(record.port);
  if (server.length === 0 || !isPortInRange(port)) {
    return { ok: false, error: 'The vmess payload has no usable address or port.' };
  }
  const params: Record<string, string> = {};
  for (const key of ['path', 'host', 'serviceName']) {
    const value = record[key];
    if (typeof value === 'string' && value.length > 0) params[key] = value;
  }
  if (typeof record.sni === 'string' && record.sni.length > 0) params.sni = record.sni;
  return {
    ok: true,
    node: {
      name: typeof record.ps === 'string' && record.ps.trim().length > 0
        ? record.ps.trim()
        : nameFallback('vmess', server, port),
      protocol: 'vmess',
      server,
      port,
      credential: typeof record.id === 'string' ? record.id : '',
      sni: typeof record.sni === 'string' ? record.sni : '',
      transport: typeof record.net === 'string' ? record.net : '',
      security: typeof record.tls === 'string' ? record.tls : '',
      params,
    },
  };
}

/** The credential of a `ss://` link may be a base64 `method:password` blob. */
function readCredential(userinfo: string): string {
  if (userinfo.includes(':')) return userinfo;
  const decoded = decodeBase64(userinfo);
  return decoded !== null && decoded.includes(':') ? decoded : userinfo;
}

/**
 * Parse one `scheme://` share link.
 *
 * Accepted: `vless`, `vmess` (base64 JSON), `trojan`, `ss`, `hysteria2`, `tuic`, `socks5`,
 * `http` - exactly the eight protocols the kernel publishes, no aliases, so a link this
 * parser accepts is a link the server accepts too.
 */
export function parseNodeUri(raw: string): ParseNodeResult {
  const text = raw.trim();
  if (text.length === 0) return { ok: false, error: 'Paste a share link first.' };
  const match = /^([A-Za-z0-9+.-]+):\/\/(.*)$/.exec(text);
  if (match === null) return { ok: false, error: 'A share link starts with protocol://.' };
  const scheme = (match[1] ?? '').toLowerCase();
  if (!isAirportProtocol(scheme)) {
    return {
      ok: false,
      error: `"${scheme}" is not one of the supported protocols (${AIRPORT_PROTOCOLS.join(', ')}).`,
    };
  }
  const rest = match[2] ?? '';
  if (scheme === 'vmess' && !rest.includes('@')) return parseVmessPayload(rest.split('#')[0] ?? '');
  const hashIndex = rest.indexOf('#');
  const fragment = hashIndex >= 0 ? safeDecode(rest.slice(hashIndex + 1)) : '';
  const beforeHash = hashIndex >= 0 ? rest.slice(0, hashIndex) : rest;
  const queryIndex = beforeHash.indexOf('?');
  const query = queryIndex >= 0 ? beforeHash.slice(queryIndex + 1) : '';
  const body = queryIndex >= 0 ? beforeHash.slice(0, queryIndex) : beforeHash;
  const atIndex = body.lastIndexOf('@');
  const userinfo = atIndex >= 0 ? body.slice(0, atIndex) : '';
  const authority = (atIndex >= 0 ? body.slice(atIndex + 1) : body).split('/')[0] ?? '';
  const hostPort = parseHostPort(authority);
  if (hostPort === null) {
    return { ok: false, error: 'The link has no usable host:port (ports run 1..65535).' };
  }
  const params = readLinkParams(query);
  return {
    ok: true,
    node: {
      name: fragment.trim().length > 0
        ? fragment.trim()
        : nameFallback(scheme, hostPort.host, hostPort.port),
      protocol: scheme,
      server: hostPort.host,
      port: hostPort.port,
      credential: scheme === 'ss' ? readCredential(userinfo) : safeDecode(userinfo),
      sni: params.sni ?? '',
      transport: params.type ?? '',
      security: params.security ?? '',
      params,
    },
  };
}

/** Pour a parsed link into the node form (the paste path of the create dialog). */
export function nodeFormFromPaste(values: NodeFormValues, node: ParsedNode): NodeFormValues {
  return {
    ...values,
    name: node.name,
    protocol: node.protocol,
    server: node.server,
    port: String(node.port),
    credential: node.credential,
    sni: node.sni,
    transport: node.transport,
    security: node.security,
    params: node.params,
  };
}
