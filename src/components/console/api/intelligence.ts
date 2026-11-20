import type {
  AdminContent,
  AdminRun,
  AdminUserDetail,
  AdminUserRow,
  AgentConfigPatch,
  AgentConfigView,
  AgentFeature,
  AgentStats,
  AgentTier,
  BreakerInfo,
  FastModelOptions,
  FastModelTestResult,
  FastTarget,
  ModelPolicyInput,
  ModelRow,
  Page,
  RunKind,
  RunStatus,
  TierMatrix,
} from '@/components/console/intelligence/intelligence-types';
import { dataOf } from './airports-shapes';
import {
  normalizeBreaker,
  normalizeConfig,
  normalizeFastOptions,
  normalizeFastTest,
  normalizeStats,
  normalizeTierMatrix,
  readData,
  readList,
  readModelRows,
} from './intelligence-shapes';
import {
  normalizeContent,
  normalizeRun,
  normalizeUserDetail,
  normalizeUserRow,
} from './intelligence-user-shapes';
import { adminRequest } from './transport';

/**
 * The console's only HTTP client for `/api/admin/agent/**` (spec 7.4). Every answer goes
 * through `./intelligence-shapes`, so server drift fails a contract test instead of blanking
 * the page.
 */

const BASE = '/agent';

function enc(value: string): string {
  return encodeURIComponent(value);
}

function query(params: Record<string, string | number | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === '') continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text.length > 0 ? `?${text}` : '';
}

/* ---- configuration ---- */

export async function getAgentConfig(signal?: AbortSignal): Promise<AgentConfigView> {
  return normalizeConfig(readData(await adminRequest(`${BASE}/config`, { signal }), 'agent config'));
}

/** Deep-merged on the server and clamped as a whole; the answer is the stored configuration. */
export async function patchAgentConfig(
  patch: AgentConfigPatch,
  signal?: AbortSignal,
): Promise<AgentConfigView> {
  const payload = await adminRequest(`${BASE}/config`, { method: 'PATCH', body: patch, signal });
  return normalizeConfig(readData(payload, 'agent config'));
}

/* ---- per-model policy ---- */

export async function listAgentModels(signal?: AbortSignal): Promise<ModelRow[]> {
  return readModelRows(await adminRequest(`${BASE}/models`, { signal }));
}

/** Upsert one policy row; `inherit: true` deletes it. */
export async function putAgentModel(
  input: ModelPolicyInput,
  signal?: AbortSignal,
): Promise<void> {
  await adminRequest(`${BASE}/models`, { method: 'PUT', body: input, signal });
}

/** Set the three switches on many models at once; resolves to the affected count. */
export async function patchAgentModels(
  modelIds: readonly string[],
  switches: Partial<Record<AgentFeature, boolean>>,
  signal?: AbortSignal,
): Promise<number> {
  const body = { modelIds, ...switches };
  const payload = await adminRequest(`${BASE}/models`, { method: 'PATCH', body, signal });
  const data = dataOf(payload, 'agent models');
  const record = data !== null && typeof data === 'object' ? (data as Record<string, unknown>) : {};
  const count = record.updated ?? record.count ?? record.affected;
  return typeof count === 'number' && Number.isFinite(count) ? count : modelIds.length;
}

/* ---- fast model ---- */

export async function getFastModelOptions(signal?: AbortSignal): Promise<FastModelOptions> {
  const payload = await adminRequest(`${BASE}/fast-model`, { signal });
  return normalizeFastOptions(readData(payload, 'fast model options'));
}

/** One real call; without `target` the stored configuration is tested. */
export async function testFastModel(
  target?: FastTarget | null,
  signal?: AbortSignal,
): Promise<FastModelTestResult> {
  const body = target ? { target } : {};
  const payload = await adminRequest(`${BASE}/fast-model/test`, { method: 'POST', body, signal });
  return normalizeFastTest(readData(payload, 'fast model test'));
}

export async function getBreaker(signal?: AbortSignal): Promise<BreakerInfo> {
  return normalizeBreaker(readData(await adminRequest(`${BASE}/breaker`, { signal }), 'breaker'));
}

export async function resetBreaker(signal?: AbortSignal): Promise<BreakerInfo> {
  const payload = await adminRequest(`${BASE}/breaker`, {
    method: 'POST',
    body: { action: 'reset' },
    signal,
  });
  return normalizeBreaker(readData(payload, 'breaker'));
}

/* ---- statistics, tiers, activity ---- */

export async function getAgentStats(days = 7, signal?: AbortSignal): Promise<AgentStats> {
  const payload = await adminRequest(`${BASE}/stats${query({ days })}`, { signal });
  return normalizeStats(readData(payload, 'agent stats'));
}

export async function getAgentTiers(signal?: AbortSignal): Promise<TierMatrix> {
  return normalizeTierMatrix(readData(await adminRequest(`${BASE}/tiers`, { signal }), 'tier matrix'));
}

export async function putAgentTier(
  feature: AgentFeature,
  tier: AgentTier,
  allowed: boolean,
  signal?: AbortSignal,
): Promise<TierMatrix> {
  const payload = await adminRequest(`${BASE}/tiers`, {
    method: 'PUT',
    body: { feature, tier, allowed },
    signal,
  });
  return normalizeTierMatrix(readData(payload, 'tier matrix'));
}

export interface AgentRunQuery {
  userId?: string | null;
  kind?: RunKind | null;
  status?: RunStatus | null;
  limit?: number;
  cursor?: string | null;
}

export async function listAdminAgentRuns(
  options: AgentRunQuery = {},
  signal?: AbortSignal,
): Promise<Page<AdminRun>> {
  const path = `${BASE}/runs${query({
    userId: options.userId,
    kind: options.kind,
    status: options.status,
    limit: options.limit ?? 50,
    cursor: options.cursor,
  })}`;
  return readList(await adminRequest(path, { signal }), 'agent runs', normalizeRun);
}

/* ---- users ---- */

export interface AgentUserQuery {
  q?: string;
  sort?: 'genes' | 'memories' | 'activity';
  limit?: number;
  cursor?: string | null;
}

export async function listAgentUsers(
  options: AgentUserQuery = {},
  signal?: AbortSignal,
): Promise<Page<AdminUserRow>> {
  const path = `${BASE}/users${query({
    q: options.q?.trim(),
    sort: options.sort,
    limit: options.limit ?? 50,
    cursor: options.cursor,
  })}`;
  return readList(await adminRequest(path, { signal }), 'agent users', normalizeUserRow);
}

export async function getAgentUser(userId: string, signal?: AbortSignal): Promise<AdminUserDetail> {
  const payload = await adminRequest(`${BASE}/users/${enc(userId)}`, { signal });
  return normalizeUserDetail(readData(payload, 'agent user'));
}

/** Pause or resume the augmentation of one user (audited on the server). */
export async function setAgentUserDisabled(
  userId: string,
  disabled: boolean,
  reason?: string,
  signal?: AbortSignal,
): Promise<void> {
  const body = reason && reason.trim().length > 0 ? { disabled, reason: reason.trim() } : { disabled };
  await adminRequest(`${BASE}/users/${enc(userId)}`, { method: 'PATCH', body, signal });
}

/** Erase everything the user saved (audited on the server). */
export async function purgeAgentUser(userId: string, signal?: AbortSignal): Promise<void> {
  await adminRequest(`${BASE}/users/${enc(userId)}`, {
    method: 'DELETE',
    body: { confirm: true },
    signal,
  });
}

/** Read the user's saved content. Every call is audited; the header is the confirmation. */
export async function revealAgentUserContent(
  userId: string,
  kind: 'genes' | 'memories',
  signal?: AbortSignal,
): Promise<AdminContent> {
  const payload = await adminRequest(`${BASE}/users/${enc(userId)}/content${query({ kind, limit: 100 })}`, {
    headers: { 'x-aragon-reveal': 'confirm' },
    signal,
  });
  return normalizeContent(readData(payload, 'agent content'));
}
