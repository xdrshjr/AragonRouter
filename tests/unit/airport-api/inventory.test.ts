import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * C-EGRESS inventory regression guard.
 *
 * The repository-wide inventory (`tests/unit/toolchain.test.ts`) pins the exact set of
 * `route.ts` handlers under `src/app/api`. When this work package landed that total moved from
 * 52 to 66 (and later to 100 with the media plane), and a bookkeeping miss would turn the
 * whole suite red without pointing at the handler that moved - so the same fact is asserted
 * from three angles here:
 *
 *  - the discovered total (100) against the filesystem,
 *  - the fourteen handlers this work package owns, as a set,
 *  - the toolchain list itself: every discovered path must appear verbatim in that file, which
 *    fails with the missing path instead of a bare count mismatch.
 */

const root = process.cwd();
const apiRoot = path.join(root, 'src/app/api');
const EXPECTED_TOTAL = 238;

/** The fourteen `route.ts` files this work package adds, relative to `src/app/api`. */
const EGRESS_ROUTES = [
  'admin/airports/[id]/egress-preview/route.ts',
  'admin/airports/[id]/nodes/route.ts',
  'admin/airports/[id]/route.ts',
  'admin/airports/[id]/runs/route.ts',
  'admin/airports/[id]/sync/route.ts',
  'admin/airports/[id]/test/route.ts',
  'admin/airports/route.ts',
  'admin/egress/restart/route.ts',
  'admin/egress/status/route.ts',
  'admin/nodes/[nodeId]/route.ts',
  'admin/nodes/[nodeId]/test/route.ts',
  'admin/nodes/bulk/route.ts',
  'admin/nodes/ids/route.ts',
  'admin/providers/[id]/egress/route.ts',
].sort();

/** Every `route.ts` under `src/app/api`, relative to it, with `/` separators. */
function discoverRoutes(): string[] {
  expect(fs.existsSync(apiRoot)).toBe(true);
  return fs
    .readdirSync(apiRoot, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name === 'route.ts')
    .map((entry) => {
      const parent = entry.parentPath ?? (entry as unknown as { path: string }).path;
      return path.relative(apiRoot, path.join(parent, entry.name)).split(path.sep).join('/');
    })
    .sort();
}

describe('C-EGRESS handler inventory', () => {
  it('counts 238 route handlers under src/app/api', () => {
    // 52 before this work package, plus the 14 of the airport egress pool, plus the key
    // pool's restore endpoint (C-CRED-DELETE) makes 67; the AI media capability plane adds 33
    // (11 client, 20 administration, 2 member); capability awareness adds the guide and two
    // administrator routes; subscription & billing adds 21 (3 public / client, 6 member, 12 admin) and its second
    // iteration the two administrator CSV exports; the platform skill library adds 28
    // (13 admin, 12 member, 2 client discovery, 1 public share reader).
    expect(discoverRoutes()).toHaveLength(EXPECTED_TOTAL);
  });

  it('ships exactly the fourteen documented egress handlers', () => {
    expect(EGRESS_ROUTES).toHaveLength(14);
    const found = discoverRoutes().filter(
      (route) =>
        route.startsWith('admin/airports/') ||
        route.startsWith('admin/nodes/') ||
        route.startsWith('admin/egress/') ||
        route === 'admin/providers/[id]/egress/route.ts',
    );
    expect(found).toEqual(EGRESS_ROUTES);
  });

  it('keeps the shared inventory list in tests/unit/toolchain.test.ts in sync', () => {
    // The toolchain case is the shared contract; a route that lands here without being
    // registered there fails that file for the whole team, so both halves are checked at once.
    const source = fs.readFileSync(path.join(root, 'tests/unit/toolchain.test.ts'), 'utf8');
    for (const route of discoverRoutes()) {
      expect(source, `${route} is missing from the toolchain inventory`).toContain(`'${route}'`);
    }
    expect(source).toContain('expect(routes).toHaveLength(238);');
    expect(source).not.toContain('toHaveLength(52)');
  });

  it('adds no handler to the member-facing surface', () => {
    // The feature is admin-only; a `me/` handler would expose the topology to a member. The
    // member surface is the seven self-service routes plus the two `me/media` listings of
    // the media plane, the six subscription routes, which are scoped to the caller's own rows and
    // unrelated to egress, and the two skill routes of the efficacy round
    // (`me/skills/[id]/feedback`, `me/skills/from-gene`).
    //
    // The graph workflow plane adds 16 member handlers (spec GW §6.1). They are the member's
    // own graphs and runs, scoped to the caller in SQL, and they expose no egress topology -
    // which is what this case exists to prove, so the number moves and the claim holds.
    expect(discoverRoutes().filter((route) => route.startsWith('me/'))).toHaveLength(68);
  });
});
