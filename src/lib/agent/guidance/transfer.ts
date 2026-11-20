import { withTransaction } from '@/lib/db';
import { writeAudit } from '@/lib/agent/audit';
import { AgentError, validationError } from '@/lib/agent/errors';
import { insertCleanGuidance, listGuidance } from '@/lib/agent/guidance/repository';
import { validateGuidanceInput, type GuidanceInput } from '@/lib/agent/guidance/validate';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import type { AgentTier } from '@/lib/agent/types';

export const GUIDANCE_PACK_FORMAT = 'aragon-guidance';
export const GUIDANCE_PACK_VERSION = 1;

/** One portable entry: no id, no statistics, no author and no enabled flag. */
export interface GuidancePackEntry {
  title: string;
  body: string;
  tags: string[];
  models: string[] | null;
  tiers: AgentTier[] | null;
  always: boolean;
}

export interface GuidancePack {
  format: typeof GUIDANCE_PACK_FORMAT;
  version: typeof GUIDANCE_PACK_VERSION;
  exportedAt: number;
  count: number;
  items: GuidancePackEntry[];
}

export type GuidanceImportRejection = 'invalid' | 'secret' | 'cap';

export interface GuidanceImportResult {
  created: number;
  duplicate: number;
  rejected: { index: number; reason: GuidanceImportRejection }[];
}

/** Every entry, enabled or not, in creation order. Exporting never implies being enabled. */
export function exportGuidancePack(now: number = Date.now()): GuidancePack {
  const items = listGuidance().map((entry) => ({
    title: entry.title,
    body: entry.body,
    tags: entry.tags,
    models: entry.models,
    tiers: entry.tiers,
    always: entry.always,
  }));
  return {
    format: GUIDANCE_PACK_FORMAT,
    version: GUIDANCE_PACK_VERSION,
    exportedAt: now,
    count: items.length,
    items,
  };
}

/** Pack-level checks: the wrapper must be ours; entries are judged one by one. */
export function readGuidancePackEntries(pack: unknown): unknown[] {
  const record = typeof pack === 'object' && pack !== null ? (pack as Record<string, unknown>) : null;
  if (!record || record.format !== GUIDANCE_PACK_FORMAT || record.version !== GUIDANCE_PACK_VERSION) {
    throw validationError('format', `expected an ${GUIDANCE_PACK_FORMAT} pack, version ${GUIDANCE_PACK_VERSION}`);
  }
  if (!Array.isArray(record.items)) throw validationError('items', 'items must be an array');
  if (record.items.length > AGENT_LIMITS.guidanceImportMaxItems) {
    throw validationError('items', `at most ${AGENT_LIMITS.guidanceImportMaxItems} entries per import`);
  }
  return record.items;
}

/** Allow-list read: only these fields reach validation, and `enabled` is never one of them. */
function toInput(raw: unknown): GuidanceInput | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const entry = raw as Record<string, unknown>;
  return {
    title: entry.title,
    body: entry.body,
    tags: entry.tags,
    models: entry.models,
    tiers: entry.tiers,
    always: entry.always,
    enabled: false,
  };
}

type Outcome = 'created' | 'duplicate' | GuidanceImportRejection;

const REJECTION_BY_CODE: Partial<Record<string, Outcome>> = {
  AGENT_CONFLICT: 'duplicate',
  AGENT_SECRET_DETECTED: 'secret',
  AGENT_VALIDATION: 'invalid',
  AGENT_LIMIT_REACHED: 'cap',
};

function importOne(raw: unknown, adminId: string, now: number): Outcome {
  const input = toInput(raw);
  if (!input) return 'invalid';
  try {
    withTransaction(() => insertCleanGuidance(validateGuidanceInput(input, false), adminId, now));
    return 'created';
  } catch (error) {
    const outcome = error instanceof AgentError ? REJECTION_BY_CODE[error.code] : undefined;
    if (!outcome) throw error;
    return outcome;
  }
}

/**
 * Import a pack as drafts (spec P3-7): whatever the file says, every entry is created disabled,
 * because this text goes to everyone and nothing outside may switch it on. A bad entry is
 * reported by index and reason (never echoed) and the rest still import; one audit row records
 * the counts.
 */
export function importGuidancePack(
  adminId: string,
  pack: unknown,
  now: number = Date.now(),
): GuidanceImportResult {
  const entries = readGuidancePackEntries(pack);
  const result: GuidanceImportResult = { created: 0, duplicate: 0, rejected: [] };
  entries.forEach((raw, index) => {
    const outcome = importOne(raw, adminId, now);
    if (outcome === 'created') result.created += 1;
    else if (outcome === 'duplicate') result.duplicate += 1;
    else result.rejected.push({ index, reason: outcome });
  });
  writeAudit(
    adminId,
    'guidance_import',
    null,
    `created=${result.created} duplicate=${result.duplicate} rejected=${result.rejected.length}`,
  );
  return result;
}
