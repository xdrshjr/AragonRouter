import type { AgentTier } from '@/lib/agent/types';

export interface GuidanceRow {
  id: string;
  title: string;
  body: string;
  tags_json: string;
  models_json: string | null;
  tiers_json: string | null;
  always: number;
  enabled: number;
  fingerprint: string;
  vec: string | null;
  revision: number;
  served_count: number;
  created_by: string;
  created_at: number;
  updated_at: number;
}

/** A guidance entry as the rest of the layer sees it. */
export interface Guidance {
  id: string;
  title: string;
  body: string;
  tags: string[];
  models: string[] | null;
  tiers: AgentTier[] | null;
  always: boolean;
  enabled: boolean;
  revision: number;
  servedCount: number;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
}

function parseList<T extends string>(raw: string | null): T[] | null {
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed.filter((item) => typeof item === 'string') as T[]) : null;
  } catch {
    return null;
  }
}

export function toGuidance(row: GuidanceRow): Guidance {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    tags: parseList<string>(row.tags_json) ?? [],
    models: parseList<string>(row.models_json),
    tiers: parseList<AgentTier>(row.tiers_json),
    always: Number(row.always) === 1,
    enabled: Number(row.enabled) === 1,
    revision: Number(row.revision),
    servedCount: Number(row.served_count),
    createdBy: row.created_by,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}
