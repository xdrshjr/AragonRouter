import {
  EXCLUDED_REASONS,
  type DryRunRequest,
  type DryRunResult,
  type GuidanceImportOutcome,
  type GuidanceImportReason,
  type GuidanceInput,
  type GuidanceItem,
  type GuidanceList,
  type GuidanceSettings,
  type MemberGuidance,
} from '@/components/console/intelligence/guidance-types';
import {
  AGENT_TIERS,
  type AgentTier,
} from '@/components/console/intelligence/intelligence-types';
import { bool, num, oneOf, readData, rec, text } from './intelligence-shapes';
import { readCount, readIdentifier } from './shapes';
import {
  adminRequest,
  meRequest,
  requestBlob,
  unwrapData,
  type BlobResponse,
} from './transport';

/**
 * The console's client of organization guidance: `/api/admin/agent/guidance/**` for the
 * administrator and `/api/me/agent/guidance` for the member. Every answer is read through the
 * shape guards below, so a drifted payload blanks one cell instead of the page.
 */

const BASE = '/agent/guidance';

function strings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === 'string');
}

function tiersOrNull(value: unknown): AgentTier[] | null {
  if (!Array.isArray(value)) return null;
  const tiers = value.filter((tier): tier is AgentTier => AGENT_TIERS.includes(tier as AgentTier));
  return tiers.length > 0 ? tiers : null;
}

export function normalizeGuidanceItem(raw: unknown): GuidanceItem {
  const r = rec(raw);
  return {
    id: readIdentifier(r.id, 'guidance entry'),
    title: text(r.title),
    body: text(r.body),
    tags: strings(r.tags),
    models: Array.isArray(r.models) ? strings(r.models) : null,
    tiers: tiersOrNull(r.tiers),
    always: bool(r.always, false),
    enabled: bool(r.enabled, true),
    servedCount: readCount(r.servedCount),
    revision: Math.max(1, readCount(r.revision)),
    units: readCount(r.units),
    fits: bool(r.fits, true),
    createdAt: num(r.createdAt, 0),
    updatedAt: num(r.updatedAt, 0),
  };
}

function normalizeSettings(raw: unknown): GuidanceSettings {
  const r = rec(raw);
  return {
    enabled: bool(r.enabled, false),
    budgetUnits: num(r.budgetUnits, 800),
    retrieveTopK: num(r.retrieveTopK, 2),
  };
}

export function normalizeGuidanceList(raw: unknown): GuidanceList {
  const r = rec(raw);
  const warning = rec(r.poolWarning);
  return {
    items: (Array.isArray(r.items) ? r.items : []).map(normalizeGuidanceItem),
    cap: num(r.cap, 100),
    config: normalizeSettings(r.config),
    poolWarning:
      typeof warning.sum === 'number' && typeof warning.total === 'number'
        ? { sum: warning.sum, total: warning.total }
        : null,
  };
}

export function normalizeDryRun(raw: unknown): DryRunResult {
  const r = rec(raw);
  return {
    enabled: bool(r.enabled, false),
    picks: (Array.isArray(r.picks) ? r.picks : []).map((entry) => {
      const item = rec(entry);
      return {
        id: text(item.id),
        title: text(item.title),
        always: bool(item.always, false),
        score: num(item.score, 0),
        units: readCount(item.units),
      };
    }),
    excluded: (Array.isArray(r.excluded) ? r.excluded : []).map((entry) => {
      const item = rec(entry);
      return {
        id: text(item.id),
        title: text(item.title),
        reason: oneOf(item.reason, EXCLUDED_REASONS, 'not_relevant'),
      };
    }),
    block: typeof r.block === 'string' && r.block.length > 0 ? r.block : null,
    units: readCount(r.units),
    budgetUnits: readCount(r.budgetUnits),
  };
}

const IMPORT_REASONS: readonly GuidanceImportReason[] = ['invalid', 'secret', 'cap'];

export function normalizeImport(raw: unknown): GuidanceImportOutcome {
  const r = rec(raw);
  return {
    created: readCount(r.created),
    duplicate: readCount(r.duplicate),
    rejected: (Array.isArray(r.rejected) ? r.rejected : []).map((entry) => {
      const item = rec(entry);
      return {
        index: readCount(item.index),
        reason: oneOf(item.reason, IMPORT_REASONS, 'invalid'),
      };
    }),
  };
}

export function normalizeMemberGuidance(raw: unknown): MemberGuidance {
  const r = rec(raw);
  return {
    applies: bool(r.applies, false),
    items: (Array.isArray(r.items) ? r.items : []).map((entry) => {
      const item = rec(entry);
      return {
        id: readIdentifier(item.id, 'guidance entry'),
        title: text(item.title),
        body: text(item.body),
        always: bool(item.always, false),
        modelNames: item.modelNames === 'all' ? ('all' as const) : strings(item.modelNames),
      };
    }),
  };
}

/* ---- administrator --------------------------------------------------------------- */

export async function getGuidanceList(signal?: AbortSignal): Promise<GuidanceList> {
  return normalizeGuidanceList(readData(await adminRequest(BASE, { signal }), 'guidance list'));
}

export async function createGuidance(
  input: GuidanceInput,
  signal?: AbortSignal,
): Promise<GuidanceItem> {
  const payload = await adminRequest(BASE, { method: 'POST', body: input, signal });
  return normalizeGuidanceItem(rec(readData(payload, 'guidance entry')).item);
}

/** Partial update; the revision only moves when the text changes. */
export async function updateGuidance(
  id: string,
  patch: Partial<GuidanceInput>,
  signal?: AbortSignal,
): Promise<GuidanceItem> {
  const path = `${BASE}/${encodeURIComponent(id)}`;
  const payload = await adminRequest(path, { method: 'PATCH', body: patch, signal });
  return normalizeGuidanceItem(rec(readData(payload, 'guidance entry')).item);
}

export async function deleteGuidance(id: string, signal?: AbortSignal): Promise<void> {
  await adminRequest(`${BASE}/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    body: { confirm: true },
    signal,
  });
}

/** Read-only dry-run: what a model and plan tier would receive for a message. */
export async function dryRunGuidance(
  request: DryRunRequest,
  signal?: AbortSignal,
): Promise<DryRunResult> {
  const payload = await adminRequest(`${BASE}/preview`, { method: 'POST', body: request, signal });
  return normalizeDryRun(readData(payload, 'guidance dry-run'));
}

export async function exportGuidance(signal?: AbortSignal): Promise<BlobResponse> {
  return requestBlob(`${BASE}/export`, { signal });
}

/** A parsed pack; every entry is created as a disabled draft. */
export async function importGuidance(
  pack: unknown,
  signal?: AbortSignal,
): Promise<GuidanceImportOutcome> {
  const payload = await adminRequest(`${BASE}/import`, { method: 'POST', body: pack, signal });
  return normalizeImport(readData(payload, 'guidance import'));
}

/* ---- member ---------------------------------------------------------------------- */

export async function getMemberGuidance(signal?: AbortSignal): Promise<MemberGuidance> {
  const payload = await meRequest(BASE, { signal });
  return normalizeMemberGuidance(unwrapData<unknown>(payload));
}
