import { ApiError } from '@/components/console/api';
import {
  GUIDANCE_LIMITS,
  GUIDANCE_TIERS,
  type GuidanceInput,
  type GuidanceItem,
} from '@/components/console/intelligence/guidance-types';
import type { AgentTier } from '@/components/console/intelligence/intelligence-types';

/** Pure helpers of the organization guidance tab: counters, drafts, filters and import. */

/** Budget units of a string: ASCII costs 1, every other character 2 (same rule as the server). */
export function guidanceUnits(text: string): number {
  let total = 0;
  for (let index = 0; index < text.length; index += 1) {
    total += text.charCodeAt(index) < 128 ? 1 : 2;
  }
  return total;
}

/** What one entry costs when delivered: its title plus its body. */
export function entryUnits(title: string, body: string): number {
  return guidanceUnits(title.trim()) + guidanceUnits(body.trim());
}

/** An entry that costs more than the whole sub-pool can never be delivered. */
export function neverDelivered(units: number, budgetUnits: number): boolean {
  return units > budgetUnits;
}

/* ---- draft of the drawer ---- */

export interface GuidanceDraft {
  title: string;
  body: string;
  tagsText: string;
  /** Empty = every model. */
  models: string[];
  /** Empty = every tier. */
  tiers: AgentTier[];
  always: boolean;
  enabled: boolean;
}

export function emptyDraft(): GuidanceDraft {
  return {
    title: '',
    body: '',
    tagsText: '',
    models: [],
    tiers: [],
    always: false,
    enabled: false,
  };
}

export function draftOfItem(item: GuidanceItem | null): GuidanceDraft {
  if (!item) return emptyDraft();
  return {
    title: item.title,
    body: item.body,
    tagsText: item.tags.join(', '),
    models: item.models ?? [],
    tiers: item.tiers ?? [],
    always: item.always,
    enabled: item.enabled,
  };
}

function tagsOf(text: string): string[] {
  return text
    .split(/[,\n]/)
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0)
    .slice(0, GUIDANCE_LIMITS.tagsMax);
}

/** The request body of a draft: empty scopes are explicit `null` (= everyone). */
export function inputOfDraft(draft: GuidanceDraft): GuidanceInput {
  const allTiers = GUIDANCE_TIERS.every((tier) => draft.tiers.includes(tier));
  return {
    title: draft.title.trim(),
    body: draft.body.trim(),
    tags: tagsOf(draft.tagsText),
    models: draft.models.length === 0 ? null : draft.models,
    tiers: draft.tiers.length === 0 || allTiers ? null : draft.tiers,
    always: draft.always,
    enabled: draft.enabled,
  };
}

/** True when the draft can be sent: both texts are present and within the character limits. */
export function isDraftComplete(draft: GuidanceDraft): boolean {
  const title = draft.title.trim();
  const body = draft.body.trim();
  return (
    title.length > 0 &&
    title.length <= GUIDANCE_LIMITS.titleMax &&
    body.length > 0 &&
    body.length <= GUIDANCE_LIMITS.bodyMax
  );
}

export function toggleValue<T>(values: readonly T[], value: T): T[] {
  return values.includes(value) ? values.filter((entry) => entry !== value) : [...values, value];
}

/** Model ids that match `query` (case-insensitive); the selected ones always stay listed. */
export function filterModelIds(
  ids: readonly string[],
  selected: readonly string[],
  query: string,
): string[] {
  const needle = query.trim().toLowerCase();
  const known = new Set(ids.map((id) => id.toLowerCase()));
  const extra = selected.filter((id) => !known.has(id.toLowerCase()));
  return [...extra, ...ids].filter((id) => needle === '' || id.toLowerCase().includes(needle));
}

export function isModelSelected(selected: readonly string[], id: string): boolean {
  return selected.some((entry) => entry.toLowerCase() === id.toLowerCase());
}

export function toggleModel(selected: readonly string[], id: string): string[] {
  return isModelSelected(selected, id)
    ? selected.filter((entry) => entry.toLowerCase() !== id.toLowerCase())
    : [...selected, id];
}

/* ---- list filter ---- */

export type GuidanceFilter = 'all' | 'drafts';

export function filterGuidance(
  items: readonly GuidanceItem[],
  filter: GuidanceFilter,
): GuidanceItem[] {
  return filter === 'drafts' ? items.filter((item) => !item.enabled) : [...items];
}

/** The chips of a scope: `null` means "everyone", which the caller words itself. */
export function scopeChips(
  values: readonly string[] | null,
  limit = 2,
): { shown: string[]; more: number } | null {
  if (values === null || values.length === 0) return null;
  return { shown: values.slice(0, limit), more: Math.max(0, values.length - limit) };
}

/* ---- server errors ---- */

export interface FieldError {
  kind: 'secret' | 'validation' | 'other';
  /** The form field the server named; never the offending text itself. */
  field: string | null;
}

/** Read which field a refused write was about (`error.details.path`). */
export function fieldErrorOf(error: unknown): FieldError {
  if (!(error instanceof ApiError)) return { kind: 'other', field: null };
  const path = error.details?.path;
  const field = typeof path === 'string' ? path : null;
  if (error.code === 'AGENT_SECRET_DETECTED') return { kind: 'secret', field };
  if (error.code === 'AGENT_VALIDATION') return { kind: 'validation', field };
  return { kind: 'other', field };
}

/* ---- import ---- */

export const GUIDANCE_PACK_FORMAT = 'aragon-guidance';

export type PackProblem = 'empty' | 'not_json' | 'not_pack' | 'too_many' | 'too_large';

export type PackPreview =
  | { ok: true; count: number; pack: unknown }
  | { ok: false; problem: PackProblem };

/** Read what the administrator is about to import, without sending anything. */
export function previewGuidancePack(content: string): PackPreview {
  if (content.trim().length === 0) return { ok: false, problem: 'empty' };
  if (new Blob([content]).size > GUIDANCE_LIMITS.importMaxBytes) {
    return { ok: false, problem: 'too_large' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return { ok: false, problem: 'not_json' };
  }
  const isObject = typeof parsed === 'object' && parsed !== null;
  const record = isObject ? (parsed as Record<string, unknown>) : null;
  if (!record || record.format !== GUIDANCE_PACK_FORMAT || !Array.isArray(record.items)) {
    return { ok: false, problem: 'not_pack' };
  }
  if (record.items.length > GUIDANCE_LIMITS.importMaxItems) {
    return { ok: false, problem: 'too_many' };
  }
  return { ok: true, count: record.items.length, pack: parsed };
}
