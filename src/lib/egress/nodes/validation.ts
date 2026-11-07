import { createHash } from 'node:crypto';
import { getEgressCoreMode } from '@/lib/env';
import {
  AIRPORT_PROTOCOLS,
  BUILTIN_PROTOCOLS,
  type AirportProtocol,
  type EgressEngine,
} from '@/lib/egress/types';
import { AIRPORT_PARAM_KEYS } from '@/lib/egress/subscribe/parse';

/**
 * Validation and normalisation of manual nodes, plus the two naming rules the whole feature
 * depends on: the masked credential hint and the globally unique `core_name`.
 *
 * Pure functions only - no IO - so the console's mirror implementation and the server can be
 * compared field by field in a test.
 */

export class AirportValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AirportValidationError';
  }
}

export const NODE_NAME_MAX = 120;
export const NODE_NOTE_MAX = 200;
export const NODE_SERVER_MAX = 253;
export const AIRPORT_NAME_MAX = 80;
export const SYNC_INTERVAL_MIN = 15;
export const SYNC_INTERVAL_MAX = 10_080;

export interface NodeDraft {
  name: string;
  protocol: AirportProtocol;
  server: string;
  port: number;
  credential: string | null;
  transport: string | null;
  security: string | null;
  sni: string | null;
  params: Record<string, string> | null;
  note: string | null;
  enabled: boolean;
}

/**
 * Which engine can dial a protocol *right now*.
 *
 * `unsupported` is an honest answer, not an error: `vless` and `hysteria2` need the optional
 * mihomo core, and a gateway without it must say so instead of marking a perfectly good node
 * as broken.
 */
export function engineForProtocol(protocol: string): EgressEngine | 'unsupported' {
  if ((BUILTIN_PROTOCOLS as readonly string[]).includes(protocol)) return 'builtin';
  if (!(AIRPORT_PROTOCOLS as readonly string[]).includes(protocol)) return 'unsupported';
  return getEgressCoreMode() === 'mihomo' ? 'core' : 'unsupported';
}

/** `••••` + the last four characters, or `null` when the node has no credential. */
export function maskCredential(credential: string | null | undefined): string | null {
  if (typeof credential !== 'string' || credential.length === 0) return null;
  const tail = credential.slice(-4);
  return `••••${tail}`;
}

/** Lower-case ASCII slug; non-ASCII names keep a hash-only suffix instead of guessing. */
export function slugify(value: string): string {
  const ascii = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return ascii.length > 0 ? ascii.slice(0, 24) : 'node';
}

/**
 * The name a node carries inside the core configuration.
 *
 * `ar-<airport8>-<slug>-<hash4>`: unique enough that two nodes called "HK 01" in two
 * airports cannot collide, and stable so a rename does not orphan the core's own state.
 * Uniqueness is still enforced twice (repository suffixing + a UNIQUE index) because a
 * duplicate makes mihomo reject the entire configuration at once.
 */
export function coreNameFor(airportId: string, name: string, server: string, port: number): string {
  const airport = airportId.slice(0, 8);
  const digest = createHash('sha256')
    .update(`${name}|${server}|${port}`)
    .digest('hex')
    .slice(0, 4);
  return `ar-${airport}-${slugify(name)}-${digest}`;
}

/** Keep only whitelisted parameters; a credential can therefore never be stored here. */
export function filterNodeParams(params: unknown): Record<string, string> | null {
  if (params === null || params === undefined) return null;
  if (typeof params !== 'object' || Array.isArray(params)) {
    throw new AirportValidationError('params must be an object');
  }
  const kept: Record<string, string> = {};
  for (const [key, value] of Object.entries(params as Record<string, unknown>)) {
    if (!AIRPORT_PARAM_KEYS.includes(key)) continue;
    if (typeof value === 'string') kept[key] = value;
    else if (typeof value === 'number' || typeof value === 'boolean') kept[key] = String(value);
  }
  return Object.keys(kept).length > 0 ? kept : null;
}

export function normalizeAirportName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : '';
  if (name.length === 0) throw new AirportValidationError('airport name is required');
  if (name.length > AIRPORT_NAME_MAX) {
    throw new AirportValidationError(`airport name must be at most ${AIRPORT_NAME_MAX} characters`);
  }
  return name;
}

export function normalizeSyncInterval(value: unknown): number {
  if (value === undefined || value === null) return 360;
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value), 10);
  if (!Number.isFinite(parsed)) throw new AirportValidationError('syncIntervalMin must be a number');
  const rounded = Math.trunc(parsed);
  if (rounded < SYNC_INTERVAL_MIN || rounded > SYNC_INTERVAL_MAX) {
    throw new AirportValidationError(
      `syncIntervalMin must be between ${SYNC_INTERVAL_MIN} and ${SYNC_INTERVAL_MAX}`,
    );
  }
  return rounded;
}

function optionalText(value: unknown, limit: number, label: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new AirportValidationError(`${label} must be a string`);
  const text = value.trim();
  if (text.length === 0) return null;
  if (text.length > limit) {
    throw new AirportValidationError(`${label} must be at most ${limit} characters`);
  }
  return text;
}

function normalizeProtocol(value: unknown): AirportProtocol {
  if (typeof value === 'string' && (AIRPORT_PROTOCOLS as readonly string[]).includes(value)) {
    return value as AirportProtocol;
  }
  throw new AirportValidationError(
    `protocol must be one of ${AIRPORT_PROTOCOLS.join(', ')}`,
  );
}

function normalizePort(value: unknown): number {
  const port = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(port) || port < 1 || port > 65535) {
    throw new AirportValidationError('port must be an integer between 1 and 65535');
  }
  return Math.trunc(port);
}

function normalizeServer(value: unknown): string {
  const server = typeof value === 'string' ? value.trim() : '';
  if (server.length === 0) throw new AirportValidationError('server is required');
  if (server.length > NODE_SERVER_MAX) {
    throw new AirportValidationError(`server must be at most ${NODE_SERVER_MAX} characters`);
  }
  if (/\s/.test(server)) throw new AirportValidationError('server must not contain whitespace');
  return server;
}

/** Validate a manual node payload; every field is checked at the boundary, once. */
export function normalizeNodeDraft(raw: Record<string, unknown>): NodeDraft {
  const server = normalizeServer(raw.server);
  const port = normalizePort(raw.port);
  const protocol = normalizeProtocol(raw.protocol);
  const name =
    optionalText(raw.name, NODE_NAME_MAX, 'name') ?? `${protocol}-${server}:${port}`;
  return {
    name,
    protocol,
    server,
    port,
    credential: optionalText(raw.credential, 4096, 'credential'),
    transport: optionalText(raw.transport, 32, 'transport'),
    security: optionalText(raw.security, 32, 'security'),
    sni: optionalText(raw.sni, NODE_SERVER_MAX, 'sni'),
    params: filterNodeParams(raw.params),
    note: optionalText(raw.note, NODE_NOTE_MAX, 'note'),
    enabled: raw.enabled === undefined ? true : raw.enabled === true,
  };
}

export interface NodePatch {
  name?: string;
  enabled?: boolean;
  note?: string | null;
  position?: number;
}

/** The PATCH surface: only the four fields an operator may edit by hand. */
export function normalizeNodePatch(raw: Record<string, unknown>): NodePatch {
  const patch: NodePatch = {};
  if (raw.name !== undefined) {
    const name = optionalText(raw.name, NODE_NAME_MAX, 'name');
    if (!name) throw new AirportValidationError('name must not be empty');
    patch.name = name;
  }
  if (raw.enabled !== undefined) {
    if (typeof raw.enabled !== 'boolean') throw new AirportValidationError('enabled must be a boolean');
    patch.enabled = raw.enabled;
  }
  if (raw.note !== undefined) patch.note = optionalText(raw.note, NODE_NOTE_MAX, 'note');
  if (raw.position !== undefined) {
    const position = Number(raw.position);
    if (!Number.isFinite(position) || position < 0) {
      throw new AirportValidationError('position must be a non-negative number');
    }
    patch.position = Math.trunc(position);
  }
  return patch;
}
