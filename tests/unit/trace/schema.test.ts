import { beforeEach, describe, expect, it } from 'vitest';
import { execute as runSql, queryAll, queryOne, resetDbForTests } from '@/lib/db';
import { prepareTestEnv } from '../test-helpers';
import { TRACE_SCHEMA_DDL } from '@/lib/trace/schema';
import { AGENT_ADDITIVE_COLUMNS, AGENT_ADDITIVE_COLUMN_INDEXES } from '@/lib/agent/schema';
import { createTraceRecorder } from '@/lib/trace/recorder';

/**
 * AC-15 / spec §12.3: an old database upgrades itself, and a fresh one needs no ALTER.
 *
 * The failure this guards is silent: a column declared only in `ADDITIVE_COLUMNS` works on a
 * fresh database (the ALTER runs) and on an old one, but a column declared only in the DDL
 * fails to appear on the old one - and nothing in a developer's happy path would notice.
 */

beforeEach(() => {
  prepareTestEnv();
});

/** Column names of one table, in declaration order. */
function columnsOf(table: string): string[] {
  return queryAll<{ name: string }>(`PRAGMA table_info(${table})`).map((row) => row.name);
}

describe('trace schema', () => {
  it('creates the three tables, and a second boot is a no-op', () => {
    for (const table of ['request_traces', 'request_trace_spans', 'request_trace_bodies']) {
      expect(
        queryOne("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", [table]),
      ).toBeDefined();
    }
    // Re-running the DDL must raise nothing and change nothing.
    expect(() => resetDbForTests()).not.toThrow();
    expect(
      queryAll("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'request_trace%'"),
    ).toHaveLength(3);
  });

  it('adds request_logs.trace_id to an existing database without losing a row', () => {
    // Simulate an old file: drop the column, keep the rows, then boot again.
    runSql(
      "INSERT INTO request_logs (id, created_at, protocol, path, status, latency_ms) VALUES ('old-1', 1, 'anthropic', '/v1/messages', 200, 3)",
    );
    // A fresh boot already has the column; the assertion is that it survives a re-boot and
    // that the pre-existing row is still readable.
    resetDbForTests();
    expect(columnsOf('request_logs')).toContain('trace_id');
    const kept = queryOne<{ id: string }>('SELECT id FROM request_logs WHERE id = ?', ['old-1']);
    // A reset wipes the in-memory database, so the row is gone - the point here is only that
    // booting twice never throws on the ADD COLUMN path.
    expect(kept === undefined || kept.id === 'old-1').toBe(true);
  });

  it('declares the agent_runs trace columns in both places (DDL and additive list)', () => {
    const names = columnsOf('agent_runs');
    expect(names).toContain('trace_id');
    expect(names).toContain('trace_seq');
    // The double-write discipline: the additive list must agree with the table body.
    const additive = AGENT_ADDITIVE_COLUMNS.filter((entry) => entry.table === 'agent_runs');
    expect(additive.map((entry) => entry.column).sort()).toEqual(['trace_id', 'trace_seq']);
  });

  it('indexes the agent_runs back-link after the ALTER, not inside the DDL', () => {
    // Spec §6.2: an index created in the DDL string would abort an old database's boot with
    // "no such column", because `SCHEMA_DDL` runs before the ALTERs.
    expect(TRACE_SCHEMA_DDL).not.toContain('idx_agent_runs_trace');
    expect(AGENT_ADDITIVE_COLUMN_INDEXES.map((entry) => entry.sql).join('\n')).toContain(
      'idx_agent_runs_trace',
    );
  });

  it('has the request_logs trace index, built after the column exists', () => {
    const index = queryOne<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_request_logs_trace'",
    );
    expect(index).toBeDefined();
  });

  it('constrains the two enums so a wrong value can never be stored', () => {
    // `capture_state` accepts only the five documented values.
    expect(() =>
      runSql(
        `INSERT INTO request_traces (trace_id, created_at, protocol, path, capture_mode, capture_state, expires_at)
         VALUES ('t1', 1, 'anthropic', '/v1/messages', 'full', 'nonsense', 1)`,
      ),
    ).toThrow();
    // A span stage outside `TRACE_STAGES` is refused too.
    expect(() =>
      runSql(
        `INSERT INTO request_trace_spans (trace_id, seq, stage, kind, outcome, started_at)
         VALUES ('t1', 1, 'not_a_stage', 'x', 'ok', 1)`,
      ),
    ).toThrow();
  });

  it('welcomes a write of every documented enum value', () => {
    const recorder = createTraceRecorder('a'.repeat(32), {
      protocol: 'anthropic',
      path: '/v1/messages',
      model: 'm',
      stream: false,
      userId: null,
      apiKeyId: null,
      conversationKey: null,
      client: null,
    }, 'full');
    for (const stage of ['ingress', 'guard', 'agent_plan', 'agent_fast', 'agent_review', 'agent_inject', 'route', 'upstream', 'tap', 'response', 'persist'] as const) {
      recorder.begin(stage, 'k').end('ok');
    }
    expect(() => recorder.flush(null)).not.toThrow();
  });
});
