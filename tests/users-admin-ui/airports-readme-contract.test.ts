/**
 * README §14 contract (C-EGRESS): the airport egress chapter is a deliverable, so the three
 * things a reader acts on are asserted against the code that backs them - the 18 environment
 * variables (§14.3), the endpoint table (§14.4) and the four `request_logs` columns (§14.1).
 *
 * The lists are read out of `src/lib/env.ts`, `.env.example` and the README itself, so prose
 * that stops following the code goes red here rather than in production. `readme-contract.test.ts`
 * covers §7-§13; this file is the §14 half of the same contract.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ADDITIVE_COLUMNS, SCHEMA_DDL } from '@/lib/db';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

function read(relative: string): string {
  return readFileSync(join(REPO_ROOT, relative), 'utf8');
}

const README = read('README.md');
const ENV_EXAMPLE = read('.env.example');
const ENV_SOURCE = read('src/lib/env.ts');

/** Every `AIRPORT_*` name in a text; `DEFAULT_AIRPORT_CORE_DIR_NAME` is not a variable. */
function airportNames(text: string): string[] {
  const names = text.match(/AIRPORT_[A-Z0-9_]+/g) ?? [];
  return [...new Set(names)].filter((name) => !name.startsWith('DEFAULT_')).sort();
}

/** The §14 chapter, cut at the next `## ` heading. */
function chapter14(): string {
  const start = README.indexOf('## 14.');
  expect(start, 'README has no chapter 14').toBeGreaterThanOrEqual(0);
  const rest = README.slice(start + 1);
  const end = rest.indexOf('\n## ');
  return end < 0 ? rest : rest.slice(0, end);
}

/** The §14.3 environment table, between its heading and the next `### `. */
function envTable(): string {
  const chapter = chapter14();
  const start = chapter.indexOf('### 14.3');
  expect(start, '§14 has no 14.3 environment table').toBeGreaterThanOrEqual(0);
  const rest = chapter.slice(start);
  // The heading itself is `###`, so the next sibling heading starts after its first newline.
  const end = rest.indexOf('\n### ', 1);
  return end < 0 ? rest : rest.slice(0, end);
}

describe('the §14 environment table is the same list as the code', () => {
  it('documents exactly the 18 variables .env.example ships', () => {
    const documented = airportNames(envTable());
    const shipped = airportNames(ENV_EXAMPLE);
    // The table itself claims the count; a quiet addition would make that claim wrong.
    expect(envTable()).toContain('### 14.3 环境变量（18 条）');
    expect(documented).toHaveLength(18);
    expect(documented).toEqual(shipped);
  });

  it('reads every one of them through a lazy accessor in src/lib/env.ts', () => {
    const source = airportNames(ENV_SOURCE);
    for (const name of airportNames(ENV_EXAMPLE)) {
      expect(source, `env.ts never names ${name}`).toContain(name);
    }
    // Nothing outside `env.ts` may read `process.env.AIRPORT_*` directly: that is how a
    // default and a clamp drift away from the documented one.
    const offenders: string[] = [];
    const walk = (directory: string): void => {
      for (const entry of readdirSync(join(REPO_ROOT, directory), { withFileTypes: true })) {
        const relative = `${directory}/${entry.name}`;
        if (entry.isDirectory()) {
          if (entry.name !== 'node_modules') walk(relative);
          continue;
        }
        if (!entry.name.endsWith('.ts') && !entry.name.endsWith('.tsx')) continue;
        if (relative === 'src/lib/env.ts') continue;
        if (/process\.env\.AIRPORT_/.test(read(relative))) offenders.push(relative);
      }
    };
    walk('src');
    expect(offenders).toEqual([]);
  });
});

describe('the §14 endpoint table matches the handlers on disk', () => {
  it('documents 14 endpoints, each with a route.ts behind it', () => {
    const documented = (chapter14().match(/`\/(?:api\/)?admin\/[a-z0-9/[\]-]+/gi) ?? []).map(
      (match) => match.replace(/`/g, ''),
    );
    expect(new Set(documented).size).toBeGreaterThanOrEqual(14);
    for (const path of [
      'airports',
      'airports/[id]',
      'airports/[id]/sync',
      'airports/[id]/nodes',
      'airports/[id]/test',
      'airports/[id]/runs',
      'airports/[id]/egress-preview',
      'nodes/[nodeId]',
      'nodes/[nodeId]/test',
      'nodes/bulk',
      'nodes/ids',
      'egress/status',
      'egress/restart',
      'providers/[id]/egress',
    ]) {
      expect(chapter14(), `§14 has no row for /api/admin/${path}`).toContain(`/api/admin/${path}`);
      expect(
        existsSync(join(REPO_ROOT, 'src/app/api/admin', path, 'route.ts')),
        `§14 documents /api/admin/${path} but no handler exists`,
      ).toBe(true);
    }
  });

  it('counts the route tree the same way the design does', () => {
    const routes: string[] = [];
    const walk = (directory: string): void => {
      for (const entry of readdirSync(join(REPO_ROOT, directory), { withFileTypes: true })) {
        const relative = `${directory}/${entry.name}`;
        if (entry.isDirectory()) walk(relative);
        else if (entry.name === 'route.ts') routes.push(relative);
      }
    };
    walk('src/app/api');
    // 66 from the egress work package, plus the key pool restore endpoint (67), plus the 33
    // routes of the AI media capability plane, plus the 28 routes of the Agent layer (1 client,
    // 16 member, 11 administrator), plus the 23 of subscription & billing, plus the 3 of
    // capability awareness (the capability guide and
    // two administrator routes) on top of the later agent iterations' routes, plus the 4 of the
    // skill efficacy round (three feedback routes and `me/skills/from-gene`).
    // …plus the 26 handlers of the graph workflow plane (spec GW §6: 16 member, 4 client,
    // 6 administrator).
    expect(routes).toHaveLength(232);
  });
});

describe('the §14 data model is the schema', () => {
  it('declares the four egress log columns in the DDL and in the additive list', () => {
    const additive = ADDITIVE_COLUMNS.filter((column) => column.table === 'request_logs')
      .map((column) => column.column);
    for (const column of ['egress_airport_id', 'egress_node_id', 'egress_node_name',
      'egress_attempts']) {
      expect(additive, `ADDITIVE_COLUMNS has no request_logs.${column}`).toContain(column);
      // A fresh database never runs the ALTER, so the column must also be in CREATE TABLE.
      expect(SCHEMA_DDL, `SCHEMA_DDL does not create request_logs.${column}`).toContain(column);
      expect(chapter14(), `§14 does not document request_logs.${column}`).toContain(column);
    }
  });

  it('documents the six airport tables it creates', () => {
    for (const table of [
      'airports', 'airport_nodes', 'airport_sync_runs', 'airport_cursor', 'provider_egress',
      'provider_egress_airports',
    ]) {
      expect(SCHEMA_DDL, `SCHEMA_DDL does not create ${table}`).toContain(
        `CREATE TABLE IF NOT EXISTS ${table} (`,
      );
      expect(chapter14(), `§14 does not name ${table}`).toContain(table);
    }
  });
});

describe('the anti-claims of §14 are honoured', () => {
  it('says the server IP is never the silent fallback', () => {
    // The one promise a reader will rely on: a bound pool that is empty fails the request.
    expect(chapter14()).toContain('回落');
    expect(chapter14()).toMatch(/503|不会回落/);
  });

  it('says what the core engine still needs from the operator', () => {
    expect(chapter14(), '§14 must say the core is optional').toMatch(/mihomo|core/);
    expect(chapter14()).toMatch(/unsupported/);
  });

  it('never prints a subscription token or a node credential', () => {
    // `<token>`/`<uuid>` placeholders are fine; a 32-hex or uuid-shaped literal is not, and
    // neither is a `token=` followed by something that is not a placeholder.
    expect(chapter14()).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
    expect(chapter14()).not.toMatch(/token=(?![<`\s]|\\$|\{)/);
  });
});
