import type { AgentTier } from '@/components/console/intelligence/intelligence-types';

/**
 * Types of the organization guidance console (spec P3-5). They mirror the wire contract of
 * `/api/admin/agent/guidance/**`; `api/guidance.ts` produces them from untrusted payloads.
 */

/** Hard limits of one entry, as the server enforces them. */
export const GUIDANCE_LIMITS = {
  titleMax: 120,
  bodyMax: 800,
  tagsMax: 8,
  tagMax: 24,
  importMaxItems: 50,
  importMaxBytes: 512 * 1024,
} as const;

export const GUIDANCE_TIERS: readonly AgentTier[] = ['basic', 'standard', 'premium'] as const;

/** `admin` in a dry-run stands for an administrator account (not filtered by tier). */
export type DryRunTier = AgentTier | 'admin';
export const DRY_RUN_TIERS: readonly DryRunTier[] = [
  'basic',
  'standard',
  'premium',
  'admin',
] as const;

export interface GuidanceItem {
  id: string;
  title: string;
  body: string;
  tags: string[];
  /** `null` = every model. */
  models: string[] | null;
  /** `null` = every tier. */
  tiers: AgentTier[] | null;
  always: boolean;
  enabled: boolean;
  servedCount: number;
  revision: number;
  /** Budget units this entry costs when delivered. */
  units: number;
  /** `false`: it can never be delivered at the current budget. */
  fits: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface GuidanceSettings {
  enabled: boolean;
  budgetUnits: number;
  retrieveTopK: number;
}

export interface GuidanceList {
  items: GuidanceItem[];
  cap: number;
  config: GuidanceSettings;
  poolWarning: { sum: number; total: number } | null;
}

/** Body of `POST /guidance` and the editable part of `PATCH /guidance/:id`. */
export interface GuidanceInput {
  title: string;
  body: string;
  tags: string[];
  models: string[] | null;
  tiers: AgentTier[] | null;
  always: boolean;
  enabled: boolean;
}

export type ExcludedReason = 'disabled' | 'model' | 'tier' | 'not_relevant' | 'budget';
export const EXCLUDED_REASONS: readonly ExcludedReason[] = [
  'disabled',
  'model',
  'tier',
  'not_relevant',
  'budget',
] as const;

export interface DryRunRequest {
  model: string;
  tier: DryRunTier;
  message: string;
}

export interface DryRunResult {
  enabled: boolean;
  picks: { id: string; title: string; always: boolean; score: number; units: number }[];
  excluded: { id: string; title: string; reason: ExcludedReason }[];
  block: string | null;
  units: number;
  budgetUnits: number;
}

export type GuidanceImportReason = 'invalid' | 'secret' | 'cap';

export interface GuidanceImportOutcome {
  created: number;
  duplicate: number;
  rejected: { index: number; reason: GuidanceImportReason }[];
}

/** What a member may read: no raw model or tier configuration. */
export interface MemberGuidanceItem {
  id: string;
  title: string;
  body: string;
  always: boolean;
  /** `'all'` when the entry is not scoped to particular models. */
  modelNames: string[] | 'all';
}

export interface MemberGuidance {
  items: MemberGuidanceItem[];
  /** Whether guidance would be delivered to this member right now. */
  applies: boolean;
}
