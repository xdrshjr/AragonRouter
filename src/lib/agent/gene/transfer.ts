import { queryAll } from '@/lib/db';
import { AgentError, validationError } from '@/lib/agent/errors';
import { countGenes, createGene } from '@/lib/agent/gene/repository';
import type { GeneInput } from '@/lib/agent/gene/validate';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import type { GeneType } from '@/lib/agent/types';

export const GENE_PACK_FORMAT = 'aragon-genes';
export const GENE_PACK_VERSION = 1;
const IMPORT_WHY = 'Imported from a gene pack';

/** One portable gene: no id, no owner, no scope key, no statistics, no history. */
export interface GenePackEntry {
  type: GeneType;
  name: string;
  purpose: string;
  trigger: string;
  body: string;
  tags: string[];
}

export interface GenePack {
  format: typeof GENE_PACK_FORMAT;
  version: typeof GENE_PACK_VERSION;
  exportedAt: number;
  count: number;
  genes: GenePackEntry[];
}

export type GeneImportRejection = 'invalid' | 'secret' | 'inbox_full';

export interface GeneImportResult {
  created: number;
  duplicate: number;
  rejected: { index: number; reason: GeneImportRejection }[];
}

interface ExportRow {
  type: GeneType;
  name: string;
  purpose: string;
  trigger_text: string;
  body: string;
  tags_json: string;
}

function readTags(json: string): string[] {
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((tag): tag is string => typeof tag === 'string') : [];
  } catch {
    return [];
  }
}

/** The member's published genes (the ones they confirmed), in creation order. */
export function exportGenePack(userId: string, now: number = Date.now()): GenePack {
  const rows = queryAll<ExportRow>(
    `SELECT type, name, purpose, trigger_text, body, tags_json FROM agent_genes
      WHERE user_id = ? AND status = 'published' ORDER BY created_at, id`,
    [userId],
  );
  const genes = rows.map((row) => ({
    type: row.type,
    name: row.name,
    purpose: row.purpose,
    trigger: row.trigger_text,
    body: row.body,
    tags: readTags(row.tags_json),
  }));
  return {
    format: GENE_PACK_FORMAT,
    version: GENE_PACK_VERSION,
    exportedAt: now,
    count: genes.length,
    genes,
  };
}

/** Pack-level checks: the wrapper must be ours; entries are judged one by one. */
export function readGenePackEntries(pack: unknown): unknown[] {
  const record = typeof pack === 'object' && pack !== null ? (pack as Record<string, unknown>) : null;
  if (!record || record.format !== GENE_PACK_FORMAT || record.version !== GENE_PACK_VERSION) {
    const expected = `a ${GENE_PACK_FORMAT} pack, version ${GENE_PACK_VERSION}`;
    throw validationError('format', `expected ${expected}`);
  }
  if (!Array.isArray(record.genes)) throw validationError('genes', 'genes must be an array');
  if (record.genes.length > AGENT_LIMITS.geneImportMaxGenes) {
    const limit = AGENT_LIMITS.geneImportMaxGenes;
    throw validationError('genes', `at most ${limit} genes per import`);
  }
  return record.genes;
}

/** Allow-list read: nothing but these six fields of an entry ever reaches the repository. */
function toInput(raw: unknown): GeneInput | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const entry = raw as Record<string, unknown>;
  if (entry.type !== 'knowledge' && entry.type !== 'skill') return null;
  return {
    type: entry.type,
    name: entry.name as string,
    purpose: typeof entry.purpose === 'string' ? entry.purpose : undefined,
    trigger: typeof entry.trigger === 'string' ? entry.trigger : undefined,
    body: entry.body as string,
    tags: Array.isArray(entry.tags) ? (entry.tags as string[]) : undefined,
    scope: { kind: 'user' },
    why: IMPORT_WHY,
    signal: 'import',
  };
}

type Outcome = 'created' | 'duplicate' | GeneImportRejection;

function importOne(userId: string, raw: unknown, genePerUserCap: number, now?: number): Outcome {
  const input = toInput(raw);
  if (!input) return 'invalid';
  if (countGenes(userId, 'candidate') >= AGENT_LIMITS.candidateGeneCap) return 'inbox_full';
  try {
    createGene(userId, input, {
      limits: { perUserCap: genePerUserCap },
      actor: 'user',
      status: 'candidate',
      trust: 'agent',
      now,
    });
    return 'created';
  } catch (error) {
    if (!(error instanceof AgentError)) throw error;
    if (error.code === 'AGENT_CONFLICT') return 'duplicate';
    if (error.code === 'AGENT_SECRET_DETECTED') return 'secret';
    if (error.code === 'AGENT_VALIDATION') return 'invalid';
    throw error;
  }
}

export interface GeneImportContext {
  genePerUserCap: number;
  now?: number;
}

/**
 * Import a pack into the member's inbox (spec P2-13, I2-INV-6): every gene becomes a
 * `candidate`, never `published`, because a pack is outside content. A bad entry is reported
 * by index and reason (never echoed) and the rest still import.
 */
export function importGenePack(
  userId: string,
  pack: unknown,
  ctx: GeneImportContext,
): GeneImportResult {
  const entries = readGenePackEntries(pack);
  const result: GeneImportResult = { created: 0, duplicate: 0, rejected: [] };
  entries.forEach((raw, index) => {
    const outcome = importOne(userId, raw, ctx.genePerUserCap, ctx.now);
    if (outcome === 'created') result.created += 1;
    else if (outcome === 'duplicate') result.duplicate += 1;
    else result.rejected.push({ index, reason: outcome });
  });
  return result;
}
