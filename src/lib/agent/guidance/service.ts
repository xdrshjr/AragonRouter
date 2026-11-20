import { loadAgentConfig, type AgentConfig } from '@/lib/agent/config';
import { writeAudit } from '@/lib/agent/audit';
import {
  poolWarningOf,
  toGuidanceDto,
  type GuidanceDto,
  type GuidanceListDto,
  type MemberGuidanceDto,
} from '@/lib/agent/guidance/dto';
import {
  createGuidance,
  deleteGuidance,
  listGuidance,
  updateGuidance,
  type Guidance,
} from '@/lib/agent/guidance/repository';
import type { GuidanceInput } from '@/lib/agent/guidance/validate';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import { enabledModelsFor, visibleModels } from '@/lib/agent/member-service';
import { policyKey } from '@/lib/agent/policy-repo';
import { sha256Hex } from '@/lib/agent/text';
import { getUserById } from '@/lib/users';

/** Audit detail: the title and a hash of the body, never the body itself (spec P3-5.2). */
function auditDetail(entry: Guidance): string {
  return `${entry.title.slice(0, 120)} #${sha256Hex(entry.body).slice(0, 12)}`;
}

export function guidanceListView(config: AgentConfig = loadAgentConfig()): GuidanceListDto {
  return {
    items: listGuidance().map((entry) => toGuidanceDto(entry, config)),
    cap: AGENT_LIMITS.guidanceCap,
    config: config.guidance,
    poolWarning: poolWarningOf(config),
  };
}

export function createGuidanceAs(adminId: string, input: GuidanceInput): GuidanceDto {
  const created = createGuidance(input, adminId);
  writeAudit(adminId, 'guidance_create', null, auditDetail(created));
  return toGuidanceDto(created, loadAgentConfig());
}

export function updateGuidanceAs(adminId: string, id: string, patch: GuidanceInput): GuidanceDto {
  const updated = updateGuidance(id, patch);
  writeAudit(adminId, 'guidance_update', null, auditDetail(updated));
  return toGuidanceDto(updated, loadAgentConfig());
}

export function deleteGuidanceAs(adminId: string, id: string): void {
  const removed = deleteGuidance(id);
  writeAudit(adminId, 'guidance_delete', null, auditDetail(removed));
}

/** The model names an entry reaches for this member, or `'all'` when it is not model-scoped. */
function modelNamesFor(entry: Guidance, models: readonly string[]): string[] | 'all' {
  if (entry.models === null) return 'all';
  const wanted = new Set(entry.models);
  return models.filter((model) => wanted.has(policyKey(model)));
}

/**
 * The read-only list a member sees (spec P3-5.6): entries that apply to their tier and reach at
 * least one model they can use. Raw `models` / `tiers` JSON is deliberately not exposed.
 */
export function memberGuidanceView(userId: string): MemberGuidanceDto {
  const user = getUserById(userId);
  const config = loadAgentConfig();
  if (!user) return { items: [], applies: false };
  const models = visibleModels(userId);
  const items = listGuidance()
    .filter((entry) => entry.enabled)
    .filter((entry) => user.role === 'admin' || entry.tiers === null || entry.tiers.includes(user.tier))
    .map((entry) => ({ entry, modelNames: modelNamesFor(entry, models) }))
    .filter(({ modelNames }) => modelNames === 'all' || modelNames.length > 0)
    .map(({ entry, modelNames }) => ({
      id: entry.id,
      title: entry.title,
      body: entry.body,
      always: entry.always,
      modelNames,
    }));
  const applies = config.guidance.enabled && enabledModelsFor(userId).length > 0;
  return { items, applies };
}
