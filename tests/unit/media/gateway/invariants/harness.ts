import { vi } from 'vitest';
import { execute } from '@/lib/db';
import { createAirport } from '@/lib/egress/airports/crud';
import { putProviderEgress } from '@/lib/egress/binding';
import { resetNodeAgents } from '@/lib/egress/dialer/agent';
import { createNode } from '@/lib/egress/nodes/crud';
import { setCapabilityDefaultLimit, setCapabilityGrant } from '@/lib/media/catalog';
import { quotaScopeOf } from '@/lib/media/quota';
import type { CapabilityId, MediaCaller } from '@/lib/media/types';
import { seedJob } from '../../caller-fixtures';
import { pngOfLength } from '../../assets/fixtures';
import {
  beginMediaApiTest,
  issueKey,
  makeAdministrator,
  makeMember,
  resolveCaller,
  storeTestAsset,
  type MediaApiWorld,
} from '../../api/fixtures';
import { addCredential, keyFor } from '../../pool-fixtures';
import { createProviderAt } from '../gateway-fixtures';
import { observe, slotMaps, takeBefore, type Observation, type Subject } from './observe';
import { CAPABILITY_ID, PRESET, ROUTE, buildRequest } from './requests';
import { scenarioFor, type Held, type Scenario } from './scenario';
import type { CaseSpec } from './spec';
import { Script, installDirectWire, type AnswerContext, type NodeWire, type Role } from './wire';

export type { CaseSpec } from './spec';
export { nameOf } from './spec';
export type { Observation } from './observe';

const STORAGE_LIMIT_BYTES = 1024 * 1024;
const ROOM_LEFT_BYTES = 64;
const DAY_MS = 86_400_000;
const OPERATOR_TOKENS = [
  'quota_exhausted',
  'invalid_credentials',
  'not_entitled',
  'upstream_misconfigured',
];

interface CaseWorld extends Subject {
  media: MediaApiWorld;
  headers: Record<string, string>;
  sourceUrl: string;
  controller: AbortController;
}

function seedHeldSlots(caller: MediaCaller, held: Held): void {
  const maps = slotMaps();
  if (!maps) throw new Error('the concurrency counters have not been created yet');
  if (held.inflight > 0) maps.inflight.set(caller.key, held.inflight);
  if (held.submitting > 0) maps.submitting.set(caller.key, held.submitting);
}

function spendTheDay(caller: MediaCaller, capabilityId: CapabilityId): void {
  const scope = quotaScopeOf(caller);
  const dayStart = Math.floor(Date.now() / DAY_MS) * DAY_MS;
  execute(
    `INSERT INTO capability_quotas
       (scope_type, scope_id, capability_id, used_today, window_started_at, updated_at)
     VALUES (?, ?, ?, 1, ?, ?)`,
    [scope.scopeType, scope.scopeId, capabilityId, dayStart, Date.now()],
  );
  setCapabilityDefaultLimit(capabilityId, 1, 'invariants');
}

async function fillStorage(caller: MediaCaller, mode: 'room' | 'full'): Promise<void> {
  const bytes = mode === 'full' ? STORAGE_LIMIT_BYTES : STORAGE_LIMIT_BYTES - ROOM_LEFT_BYTES;
  await storeTestAsset({
    bytes: pngOfLength(bytes, 99),
    owner: { userId: caller.userId, apiKeyId: caller.apiKeyId },
  });
}

function bindNodes(nodeWire: NodeWire, nodeCount: number): { id: string } {
  const airport = createAirport({
    name: 'Invariants',
    subscriptionUrl: 'https://sub.example.invalid/l?t=1',
  });
  nodeWire.proxies.slice(0, nodeCount).forEach((proxy, index) => {
    const raw = { name: `node-${index}`, protocol: 'http', server: '127.0.0.1', port: proxy.port };
    createNode({ airportId: airport.id, raw });
  });
  return airport;
}

interface Upstreams {
  providerIds: string[];
  /** Plaintext keys, which a client must never see. */
  secrets: string[];
  /** Ids of providers and credentials, which a client must never see either. */
  ids: string[];
}

/** Two upstream instances of the capability, two keys each, reached directly or via nodes. */
function createUpstreams(spec: CaseSpec, nodeWire: NodeWire | null): Upstreams {
  const capabilityId = CAPABILITY_ID[spec.capability];
  const airport = nodeWire ? bindNodes(nodeWire, spec.egress === 'node2' ? 2 : 1) : null;
  const found: Upstreams = { providerIds: [], secrets: [], ids: [] };
  (['primary', 'secondary'] as const).forEach((role, index) => {
    const baseUrl = nodeWire ? `http://127.0.0.1:${nodeWire.ports[role]}` : `http://p${index}.stub`;
    const provider = createProviderAt(capabilityId, PRESET[capabilityId], baseUrl, {
      name: `${role} upstream`,
      keyMaxAttempts: 2,
    });
    if (airport) {
      putProviderEgress(
        { kind: 'capability', id: provider.id },
        { mode: 'airport', airportIds: [airport.id], allowDirectFallback: false },
      );
    }
    found.providerIds.push(provider.id);
    found.ids.push(provider.id);
    for (const tag of ['a', 'b']) {
      found.ids.push(addCredential(provider.id, `${role}-${tag}`).id);
      found.secrets.push(keyFor(`${role}-${tag}`));
    }
  });
  return found;
}

function openCaller(
  spec: CaseSpec,
  scenario: Scenario,
): { caller: MediaCaller; headers: Record<string, string> } {
  let owner = null;
  if (spec.isAdmin) owner = makeAdministrator().user;
  if (scenario.isTierDenied) {
    owner = makeMember('invariant-member', { tier: 'basic' }).user;
    setCapabilityGrant(CAPABILITY_ID[spec.capability], 'basic', false, 'invariants');
  }
  const key = issueKey(owner);
  return { caller: resolveCaller(key.headers), headers: key.headers };
}

function describeWire(spec: CaseSpec, nodeWire: NodeWire | null) {
  const originOf = (role: Role): string => {
    if (nodeWire) return `http://127.0.0.1:${nodeWire.ports[role]}`;
    return `http://${role === 'primary' ? 'p0' : 'p1'}.stub`;
  };
  const cdnPort = nodeWire ? `:${nodeWire.ports.cdn}` : '';
  const context: Omit<AnswerContext, 'secrets'> = {
    capability: spec.capability,
    artifactBase: `http://cdn.stub${cdnPort}`,
    origin: originOf,
    sequence: { value: 0 },
  };
  return { context, sourceUrl: `http://images.unsplash.com${cdnPort}/photo-1.png` };
}

async function arrange(world: CaseWorld, upstreams: Upstreams): Promise<void> {
  const { scenario, caller, capabilityId } = world;
  if (scenario.isQuotaSpent) spendTheDay(caller, capabilityId);
  if (scenario.held) seedHeldSlots(caller, scenario.held);
  if (scenario.hasLiveJob) {
    seedJob(upstreams.providerIds[0] as string, { apiKeyId: caller.apiKeyId });
  }
  if (scenario.storage) await fillStorage(caller, scenario.storage);
}

async function openCase(spec: CaseSpec, nodeWire: NodeWire | null): Promise<CaseWorld> {
  const scenario = scenarioFor(spec.capability, spec.failure);
  const media = beginMediaApiTest(scenario.env);
  const upstreams = createUpstreams(spec, nodeWire);
  const { caller, headers } = openCaller(spec, scenario);
  const wire = describeWire(spec, nodeWire);
  const script = new Script(scenario.steps);
  const context: AnswerContext = { ...wire.context, secrets: upstreams.secrets };
  if (nodeWire) nodeWire.arm(script, context);
  else installDirectWire(script, context);
  const controller = new AbortController();
  const world: CaseWorld = {
    spec,
    scenario,
    script,
    caller,
    media,
    headers,
    controller,
    capabilityId: CAPABILITY_ID[spec.capability],
    assetsRoot: media.assetsRoot,
    needles: [
      ...upstreams.secrets,
      ...upstreams.ids,
      'p0.stub',
      'p1.stub',
      'cdn.stub',
      '127.0.0.1',
      'primary upstream',
      'secondary upstream',
      'authorization',
      'bearer',
      ...OPERATOR_TOKENS,
    ],
    hooks: { abort: () => controller.abort() },
    isTimed: spec.capability === 'stream' && spec.egress === 'direct',
    sourceUrl: wire.sourceUrl,
  };
  await arrange(world, upstreams);
  return world;
}

async function callRoute(world: CaseWorld): Promise<Response> {
  const request = buildRequest({
    capability: world.spec.capability,
    isUnplannable: world.scenario.isUnplannable === true,
    sourceUrl: world.sourceUrl,
    headers: world.headers,
    signal: world.controller.signal,
  });
  const pending = ROUTE[world.spec.capability].handler(request);
  const after = world.scenario.abortAfter;
  if (!after) return pending;
  const settled = pending.then(
    () => 'done' as const,
    () => 'done' as const,
  );
  const reached = world.script
    .whenDelivered(after.role, after.count)
    .then(() => 'reached' as const);
  if ((await Promise.race([settled, reached])) === 'reached') world.controller.abort();
  return pending;
}

/**
 * Stage one cell of the matrix, make the real call through the real route handler, and report
 * everything the six invariants look at.
 */
export async function runCase(spec: CaseSpec, nodeWire: NodeWire | null): Promise<Observation> {
  const world = await openCase(spec, nodeWire);
  try {
    if (world.isTimed) vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const before = takeBefore(world);
    const response = await callRoute(world);
    return await observe(world, before, response);
  } finally {
    vi.useRealTimers();
    world.media.dispose();
    resetNodeAgents();
  }
}
