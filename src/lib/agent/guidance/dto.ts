import type { AgentConfig } from '@/lib/agent/config';
import type { Guidance } from '@/lib/agent/guidance/rows';
import type { AgentTier } from '@/lib/agent/types';
import { unitsOf } from '@/lib/agent/text';

/** Administrator view of one entry (spec P3-5.6). */
export interface GuidanceDto {
  id: string;
  title: string;
  body: string;
  tags: string[];
  models: string[] | null;
  tiers: AgentTier[] | null;
  always: boolean;
  enabled: boolean;
  servedCount: number;
  revision: number;
  /** Budget units this entry costs when delivered (`title` + `body`). */
  units: number;
  /** `false` means it can never be delivered at the current budget. */
  fits: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface GuidanceListDto {
  items: GuidanceDto[];
  cap: number;
  config: AgentConfig['guidance'];
  /** Set when the three sub-pools add up to more than the total budget (only while enabled). */
  poolWarning: { sum: number; total: number } | null;
}

/** What a member may read: no raw `models` / `tiers` configuration. */
export interface MemberGuidanceItemDto {
  id: string;
  title: string;
  body: string;
  always: boolean;
  modelNames: string[] | 'all';
}

export interface MemberGuidanceDto {
  items: MemberGuidanceItemDto[];
  /** Whether guidance would be delivered to this member right now. */
  applies: boolean;
}

export function toGuidanceDto(entry: Guidance, config: AgentConfig): GuidanceDto {
  const units = unitsOf(entry.title) + unitsOf(entry.body);
  return {
    id: entry.id,
    title: entry.title,
    body: entry.body,
    tags: entry.tags,
    models: entry.models,
    tiers: entry.tiers,
    always: entry.always,
    enabled: entry.enabled,
    servedCount: entry.servedCount,
    revision: entry.revision,
    units,
    fits: units <= config.guidance.budgetUnits,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  };
}

export function poolWarningOf(config: AgentConfig): GuidanceListDto['poolWarning'] {
  if (!config.guidance.enabled) return null;
  const sum = config.memory.contextBudgetUnits + config.gene.contextBudgetUnits + config.guidance.budgetUnits;
  const total = config.inject.totalBudgetUnits;
  return sum > total ? { sum, total } : null;
}
