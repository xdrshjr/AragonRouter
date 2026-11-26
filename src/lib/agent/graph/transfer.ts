/**
 * Import / export of a graph as one JSON document (spec GW §6.1).
 *
 * The file is validated entry by entry *and* as a whole: a graph is only meaningful when the
 * nodes, the edges and the entry agree with each other, so a per-field check is not enough.
 * The import produces a draft for the same reason adoption does - a file from somebody else is
 * not a reason to start injecting it.
 */
import { graphTooLarge, graphValidationError } from '@/lib/agent/graph/errors';
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';
import { validateGraph } from '@/lib/agent/graph/validate';
import { normalizeTags } from '@/lib/agent/text';
import type { GraphDefinition, GraphWorkflow } from '@/lib/agent/graph/types';

export const GRAPH_EXPORT_VERSION = 1;

export interface GraphExport {
  format: 'aragon-graph';
  version: number;
  name: string;
  description: string;
  definition: GraphDefinition;
  triggers: { kind: string; value: string; weight: number; enabled: boolean }[];
  tags: string[];
  exportedAt: number;
}

/** The document a member downloads: definition, triggers and the text fields, never ids. */
export function exportGraph(
  workflow: GraphWorkflow,
  triggers: readonly { kind: string; value: string; weight: number; enabled: boolean }[],
  now = Date.now(),
): string {
  const doc: GraphExport = {
    format: 'aragon-graph',
    version: GRAPH_EXPORT_VERSION,
    name: workflow.name,
    description: workflow.description,
    definition: workflow.definition,
    triggers: triggers.map((trigger) => ({
      kind: trigger.kind,
      value: trigger.value,
      weight: trigger.weight,
      enabled: trigger.enabled,
    })),
    tags: workflow.tags,
    exportedAt: now,
  };
  return JSON.stringify(doc, null, 2);
}

export interface ImportedGraph {
  name: string;
  description: string;
  definition: GraphDefinition;
  triggers: { kind: string; value: string; weight: number; enabled: boolean }[];
  tags: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parse and validate an uploaded document.
 *
 * Size is checked before parsing (a 100 MB string is not worth a JSON parse), the format marker
 * before anything else (so a random JSON file gets one clear message), and the definition last,
 * because that is the expensive check.
 */
export function parseImport(content: string): ImportedGraph {
  if (Buffer.byteLength(content, 'utf8') > GRAPH_LIMITS.importBytesMax) {
    throw graphTooLarge(`an import is limited to ${GRAPH_LIMITS.importBytesMax} bytes`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw graphValidationError('content', 'the file is not valid JSON');
  }
  if (!isRecord(parsed)) throw graphValidationError('content', 'the file must contain one JSON object');
  if (parsed.format !== undefined && parsed.format !== 'aragon-graph') {
    throw graphValidationError('format', 'the file is not a graph export');
  }
  const name = typeof parsed.name === 'string' ? parsed.name.trim().slice(0, GRAPH_LIMITS.nameMax) : '';
  if (name.length === 0) throw graphValidationError('name', 'the file carries no graph name');
  const description =
    typeof parsed.description === 'string' ? parsed.description.trim().slice(0, GRAPH_LIMITS.descriptionMax) : '';
  const validation = validateGraph(parsed.definition);
  if (!validation.ok) {
    const first = validation.issues[0];
    throw graphValidationError(first?.path ?? 'definition', first?.message ?? 'the definition is not valid');
  }
  return {
    name,
    description,
    definition: parsed.definition as GraphDefinition,
    triggers: readTriggers(parsed.triggers),
    tags: normalizeTags(
      Array.isArray(parsed.tags) ? parsed.tags.filter((tag): tag is string => typeof tag === 'string') : [],
      GRAPH_LIMITS.tagsMax,
      GRAPH_LIMITS.tagMax,
    ),
  };
}

function readTriggers(raw: unknown): ImportedGraph['triggers'] {
  if (!Array.isArray(raw)) return [];
  const out: ImportedGraph['triggers'] = [];
  for (const entry of raw.slice(0, GRAPH_LIMITS.triggerValuesMax)) {
    if (!isRecord(entry)) continue;
    const kind = entry.kind === 'scenario' ? 'scenario' : 'keyword';
    const value = typeof entry.value === 'string' ? entry.value.trim().slice(0, GRAPH_LIMITS.triggerValueMax) : '';
    if (value.length === 0) continue;
    const weight =
      typeof entry.weight === 'number' && Number.isFinite(entry.weight)
        ? Math.min(GRAPH_LIMITS.triggerWeightMax, Math.max(GRAPH_LIMITS.triggerWeightMin, Math.round(entry.weight)))
        : 50;
    out.push({ kind, value, weight, enabled: entry.enabled !== false });
  }
  return out;
}
