import { queryAll, queryOne, withTransaction } from '@/lib/db';
import { getAgentLayerMode } from '@/lib/env';
import { listModels } from '@/lib/model-catalog';
import { listRoutes } from '@/lib/model-routes';
import { listProviders } from '@/lib/providers';
import type {
  AdminModelRowDto,
  AdminStatsDto,
  AdminUserDetailDto,
  AdminUserRowDto,
  BreakerDto,
  CompatDto,
  FastModelOptionsDto,
} from '@/lib/agent/dto';
import { loadAgentConfig, type AgentConfig } from '@/lib/agent/config';
import { bookkeeping } from '@/lib/agent/bookkeeping';
import { skipCounters } from '@/lib/agent/counters';
import { listUnknownTags } from '@/lib/agent/digest/unknown-tags';
import { fastBreaker } from '@/lib/agent/fast/breaker';
import { eraseGenes } from '@/lib/agent/gene/repository';
import { eraseMemories } from '@/lib/agent/memory/repository';
import { preflightSummary } from '@/lib/agent/preflight-stats';
import { placementWatch } from '@/lib/agent/placement-watch';
import { decodeOffset, encodeOffset, likePattern } from '@/lib/agent/paging';
import { listModelPolicies, policyKey, type ModelPolicy } from '@/lib/agent/policy-repo';
import { getPrefs } from '@/lib/agent/prefs';
import { countRunsSince, dailyRunSeries, deleteRunsForUser, topModelsSince } from '@/lib/agent/runs';
import { adviceTallySince } from '@/lib/agent/run-feedback';
import { usageSince } from '@/lib/agent/usage';
import type { AgentTier } from '@/lib/agent/types';

export function breakerView(config: AgentConfig = loadAgentConfig()): BreakerDto {
  const snapshot = fastBreaker().snapshot(config.breaker);
  return {
    ...snapshot,
    maxConsecutiveFailures: config.breaker.maxConsecutiveFailures,
    cooldownSec: config.breaker.cooldownSec,
  };
}

export function configView(config: AgentConfig): AgentConfig & { layerOn: boolean; breaker: BreakerDto } {
  return { ...config, layerOn: getAgentLayerMode() === 'on', breaker: breakerView(config) };
}

/* ---- models ------------------------------------------------------------------------ */

export interface ModelFilters {
  q: string;
  state: 'on' | 'off' | 'unset' | null;
  kind: 'model' | 'route' | null;
}

function rowOf(
  modelId: string,
  kind: 'model' | 'route',
  policy: ModelPolicy | undefined,
  config: AgentConfig,
  orphan: boolean,
): AdminModelRowDto {
  return {
    modelId: policy?.modelId ?? modelId,
    kind,
    reflection: policy ? policy.reflection : config.defaults.reflection,
    gene: policy ? policy.gene : config.defaults.gene,
    memory: policy ? policy.memory : config.defaults.memory,
    explicit: policy !== undefined,
    fastOverride: policy?.fastOverride ?? null,
    reflectionEvery: policy?.reflectionEvery ?? null,
    focus: policy?.focus ?? null,
    placement: policy?.placement ?? null,
    note: policy?.note ?? '',
    orphan,
  };
}

function matches(row: AdminModelRowDto, filters: ModelFilters): boolean {
  const anyOn = row.reflection || row.gene || row.memory;
  if (filters.q && !row.modelId.toLowerCase().includes(filters.q.toLowerCase())) return false;
  if (filters.kind && row.kind !== filters.kind) return false;
  if (filters.state === 'unset') return !row.explicit;
  if (filters.state === 'on') return row.explicit && anyOn;
  if (filters.state === 'off') return row.explicit && !anyOn;
  return true;
}

/** Catalog models (route names included) merged with policy rows; a lone policy row is an orphan. */
export function listAdminModels(filters: ModelFilters, config: AgentConfig = loadAgentConfig()): AdminModelRowDto[] {
  const policies = new Map(listModelPolicies().map((policy) => [policy.modelIdLower, policy]));
  const seen = new Set<string>();
  const rows: AdminModelRowDto[] = [];
  for (const model of listModels()) {
    const key = policyKey(model.modelId);
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(rowOf(model.modelId, model.provider === 'route' ? 'route' : 'model', policies.get(key), config, false));
  }
  for (const policy of policies.values()) {
    if (!seen.has(policy.modelIdLower)) rows.push(rowOf(policy.modelId, 'model', policy, config, true));
  }
  return rows.filter((row) => matches(row, filters)).sort((a, b) => a.modelId.localeCompare(b.modelId));
}

/* ---- fast model options ---------------------------------------------------------------- */

export function fastModelOptions(config: AgentConfig = loadAgentConfig()): FastModelOptionsDto {
  const catalog = listModels().filter((model) => model.provider && model.provider !== 'route');
  const providers = listProviders().map((provider) => ({
    id: provider.id,
    name: provider.name,
    protocol: provider.protocol,
    enabled: provider.enabled,
    models: catalog
      .filter((model) => model.provider?.toLowerCase() === provider.name.toLowerCase())
      .map((model) => model.modelId),
  }));
  const routes = listRoutes().map((route) => ({
    publicModelId: route.publicModelId,
    displayName: route.displayName,
    enabled: route.enabled,
    targets: route.targets.length,
  }));
  return { providers, routes, current: config.fast.target };
}

/* ---- stats ------------------------------------------------------------------------------ */

function compatView(since: number): CompatDto {
  const suspects = placementWatch()
    .snapshot()
    .filter((row) => row.suspect)
    .map(({ modelId, accepted, rejected }) => ({ modelId, accepted, rejected }));
  return { suspects, unknownTags: listUnknownTags(), since };
}

export function adminStats(days: number, now: number = Date.now()): AdminStatsDto {
  const since = now - days * 86_400_000;
  const counts = countRunsSince(since);
  const enabledModels = listModelPolicies()
    .filter((policy) => policy.reflection || policy.gene || policy.memory)
    .map((policy) => ({
      modelId: policy.modelId,
      reflection: policy.reflection,
      gene: policy.gene,
      memory: policy.memory,
    }));
  return {
    series: dailyRunSeries(since),
    totals: {
      injected: counts.injected,
      reviews: counts.reviews,
      advice: counts.advice,
      learned: counts.learned,
      failures: counts.failures,
    },
    tokens: { input: counts.inputTokens, output: counts.outputTokens },
    byModel: topModelsSince(since),
    bySkip: skipCounters().snapshot(),
    bySkipSince: skipCounters().since,
    droppedBookkeeping: bookkeeping().droppedCount,
    preflight: preflightSummary(since),
    advice: adviceTallySince(since),
    enabledModels,
    compat: compatView(skipCounters().since),
  };
}

/* ---- users ------------------------------------------------------------------------------ */

interface UserAggRow {
  id: string;
  username: string;
  display_name: string | null;
  tier: AgentTier;
  genes: number;
  memories: number;
  inbox: number;
  last_run_at: number | null;
  enabled: number | null;
  disabled_by_admin: number | null;
}

const USER_SELECT = `
  SELECT u.id, u.username, u.display_name, u.tier,
    (SELECT COUNT(*) FROM agent_genes g WHERE g.user_id = u.id AND g.status = 'published') AS genes,
    (SELECT COUNT(*) FROM agent_memories m WHERE m.user_id = u.id AND m.status = 'active') AS memories,
    (SELECT COUNT(*) FROM agent_genes g WHERE g.user_id = u.id AND g.status = 'candidate')
      + (SELECT COUNT(*) FROM agent_memories m WHERE m.user_id = u.id AND m.status = 'pending') AS inbox,
    (SELECT MAX(r.created_at) FROM agent_runs r WHERE r.user_id = u.id) AS last_run_at,
    p.enabled AS enabled, p.disabled_by_admin AS disabled_by_admin
  FROM users u LEFT JOIN agent_user_prefs p ON p.user_id = u.id`;

function toUserRow(row: UserAggRow): AdminUserRowDto {
  return {
    userId: row.id,
    username: row.username,
    displayName: row.display_name,
    tier: row.tier,
    genes: Number(row.genes),
    memories: Number(row.memories),
    inbox: Number(row.inbox),
    lastRunAt: row.last_run_at === null ? null : Number(row.last_run_at),
    enabled: row.enabled === null ? true : Number(row.enabled) === 1,
    disabledByAdmin: row.disabled_by_admin !== null && Number(row.disabled_by_admin) === 1,
  };
}

const SORTS = { genes: 'genes DESC', memories: 'memories DESC', activity: 'last_run_at DESC' } as const;

export interface UserListQuery {
  q: string;
  sort: keyof typeof SORTS;
  limit: number;
  cursor: string | null;
}

export function listAdminUsers(query: UserListQuery): { rows: AdminUserRowDto[]; nextCursor: string | null } {
  const offset = decodeOffset(query.cursor);
  const where = query.q ? "WHERE u.username_lower LIKE ? ESCAPE '\\'" : '';
  const params = query.q ? [likePattern(query.q.toLowerCase())] : [];
  const rows = queryAll<UserAggRow>(
    `${USER_SELECT} ${where} ORDER BY ${SORTS[query.sort]}, u.username_lower LIMIT ? OFFSET ?`,
    [...params, query.limit + 1, offset],
  ).map(toUserRow);
  const hasMore = rows.length > query.limit;
  return {
    rows: hasMore ? rows.slice(0, query.limit) : rows,
    nextCursor: hasMore ? encodeOffset(offset + query.limit) : null,
  };
}

export function getAdminUser(userId: string): AdminUserDetailDto | null {
  const row = queryOne<UserAggRow>(`${USER_SELECT} WHERE u.id = ?`, [userId]);
  if (!row) return null;
  const prefs = getPrefs(userId);
  const config = loadAgentConfig();
  return {
    ...toUserRow(row),
    disabledReason: prefs.disabledReason,
    prefs: {
      enabled: prefs.enabled,
      reflection: prefs.reflection,
      geneUse: prefs.geneUse,
      memoryUse: prefs.memoryUse,
      geneLearning: prefs.geneLearning,
      memoryLearning: prefs.memoryLearning,
      explicitCommands: prefs.explicitCommands,
      capabilityHints: prefs.capabilityHints,
      skillUse: prefs.skillUse,
      graphUse: prefs.graphUse,
      onboarded: prefs.onboardedAt !== null,
      disabledByAdmin: prefs.disabledByAdmin,
      disabledReason: prefs.disabledReason,
      effective: {
        geneLearning: prefs.geneLearning ?? config.userDefaults.geneLearning,
        memoryLearning: prefs.memoryLearning ?? config.userDefaults.memoryLearning,
      },
    },
    usage: usageSince(userId, 30),
    advice: adviceTallySince(Date.now() - 30 * 86_400_000, userId),
  };
}

/**
 * Remove a user's content: genes, memories and activity. Prefs and daily usage stay on purpose,
 * so an erase can neither lift an administrator's pause nor reset the daily quota.
 */
export function eraseUserAgentData(userId: string, scope: 'all' | 'genes' | 'memories' | 'runs' = 'all'): void {
  withTransaction(() => {
    if (scope === 'all' || scope === 'genes') eraseGenes(userId);
    if (scope === 'all' || scope === 'memories') eraseMemories(userId);
    if (scope === 'all' || scope === 'runs') deleteRunsForUser(userId);
  });
}
