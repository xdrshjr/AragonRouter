/**
 * Trigger conditions of a graph (spec GW §5, §6.1): keyword and scenario rows.
 *
 * They are a separate table rather than a JSON column because "which graphs mention 发布"
 * has to be answerable, and because the per-graph cap (`GRAPH_LIMITS.triggerValuesMax`) is
 * enforced by the row count, not by trusting a client to trim a list.
 */
import { execute, queryAll } from '@/lib/db';
import { graphValidationError } from '@/lib/agent/graph/errors';
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';
import { singleLine } from '@/lib/agent/text';
import {
  GRAPH_TRIGGER_KINDS,
  newGraphTriggerId,
  type GraphTrigger,
  type GraphTriggerKind,
} from '@/lib/agent/graph/types';

interface TriggerRow {
  id: string;
  workflow_id: string;
  kind: GraphTriggerKind;
  value: string;
  weight: number;
  enabled: number;
  position: number;
  created_at: number;
}

function toTrigger(row: TriggerRow): GraphTrigger {
  return {
    id: row.id,
    workflowId: row.workflow_id,
    kind: row.kind,
    value: row.value,
    weight: Number(row.weight),
    enabled: Number(row.enabled) === 1,
    position: Number(row.position),
    createdAt: Number(row.created_at),
  };
}

export function listTriggers(workflowId: string): GraphTrigger[] {
  const rows = queryAll<TriggerRow>(
    `SELECT id, workflow_id, kind, value, weight, enabled, position, created_at
       FROM graph_triggers WHERE workflow_id = ? ORDER BY position, id`,
    [workflowId],
  );
  return rows.map(toTrigger);
}

export interface TriggerInput {
  kind?: unknown;
  value?: unknown;
  weight?: unknown;
  enabled?: unknown;
}

/**
 * Read one entry of the `PUT` payload. The value is normalised hard: it is compared against a
 * member's conversation, so a newline or a control character in it is a bug, not a nuance.
 */
function readTrigger(raw: unknown, position: number): { kind: GraphTriggerKind; value: string; weight: number; enabled: boolean; position: number } {
  if (typeof raw !== 'object' || raw === null) {
    throw graphValidationError(`triggers[${position}]`, 'a trigger must be an object');
  }
  const input = raw as TriggerInput;
  const kind = typeof input.kind === 'string' && (GRAPH_TRIGGER_KINDS as readonly string[]).includes(input.kind)
    ? (input.kind as GraphTriggerKind)
    : null;
  if (!kind) {
    throw graphValidationError(`triggers[${position}].kind`, `kind must be one of ${GRAPH_TRIGGER_KINDS.join(', ')}`);
  }
  if (typeof input.value !== 'string') {
    throw graphValidationError(`triggers[${position}].value`, 'value must be text');
  }
  const value = singleLine(input.value).slice(0, GRAPH_LIMITS.triggerValueMax);
  if (value.length === 0) {
    throw graphValidationError(`triggers[${position}].value`, 'value must not be empty');
  }
  const weight =
    typeof input.weight === 'number' && Number.isFinite(input.weight)
      ? Math.min(
          GRAPH_LIMITS.triggerWeightMax,
          Math.max(GRAPH_LIMITS.triggerWeightMin, Math.round(input.weight)),
        )
      : 50;
  return { kind, value, weight, enabled: input.enabled !== false, position };
}

/**
 * Replace the whole trigger set (spec GW §6.1: `GET/PUT`). A whole-set replace is what the
 * console edits; a per-row verb would need ids for rows the client may not have yet.
 */
export function replaceTriggers(workflowId: string, input: unknown, now: number): GraphTrigger[] {
  if (!Array.isArray(input)) {
    throw graphValidationError('triggers', 'triggers must be a list');
  }
  if (input.length > GRAPH_LIMITS.triggerValuesMax) {
    throw graphValidationError('triggers', `a graph may carry at most ${GRAPH_LIMITS.triggerValuesMax} triggers`);
  }
  const rows = input.map((raw, index) => readTrigger(raw, index));
  const seen = new Set<string>();
  for (const row of rows) {
    const key = `${row.kind}:${row.value.toLowerCase()}`;
    if (seen.has(key)) {
      throw graphValidationError('triggers', `duplicate trigger "${row.value}"`);
    }
    seen.add(key);
  }
  execute('DELETE FROM graph_triggers WHERE workflow_id = ?', [workflowId]);
  for (const row of rows) {
    execute(
      `INSERT INTO graph_triggers (id, workflow_id, kind, value, weight, enabled, position, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [newGraphTriggerId(), workflowId, row.kind, row.value, row.weight, row.enabled ? 1 : 0, row.position, now],
    );
  }
  return listTriggers(workflowId);
}

/** The trigger set as the revision snapshot stores it. */
export function snapshotTriggers(workflowId: string): {
  kind: string;
  value: string;
  weight: number;
  enabled: boolean;
  position: number;
}[] {
  return listTriggers(workflowId).map((row) => ({
    kind: row.kind,
    value: row.value,
    weight: row.weight,
    enabled: row.enabled,
    position: row.position,
  }));
}

/** Active values of one graph, joined into the text the selector embeds and tokenises. */
export function triggerTextOf(workflowId: string): string {
  return listTriggers(workflowId)
    .filter((row) => row.enabled)
    .map((row) => row.value)
    .join(' ');
}

/** Every enabled trigger of every candidate in one query: one read per request, not one per graph. */
export function triggerTextByWorkflow(workflowIds: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  if (workflowIds.length === 0) return out;
  const placeholders = workflowIds.map(() => '?').join(', ');
  const rows = queryAll<{ workflow_id: string; value: string }>(
    `SELECT workflow_id, value FROM graph_triggers
      WHERE enabled = 1 AND workflow_id IN (${placeholders})
      ORDER BY workflow_id, position`,
    [...workflowIds],
  );
  for (const row of rows) {
    out.set(row.workflow_id, `${out.get(row.workflow_id) ?? ''} ${row.value}`.trim());
  }
  return out;
}
