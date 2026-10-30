import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as collectionRoute from '@/app/api/admin/model-routes/route';
import * as itemRoute from '@/app/api/admin/model-routes/[id]/route';
import * as previewRoute from '@/app/api/admin/model-routes/[id]/preview/route';

/**
 * C-ADMIN-ROUTE-API inventory regression guard.
 *
 * The repository-wide inventory (`tests/unit/toolchain.test.ts`, C-ROUTE-INVENTORY) pins
 * the total number of `route.ts` handlers under `src/app/api`. When this work package
 * landed, that total moved from 34 to 37 and the shared assertion went red while every
 * behaviour test of this folder stayed green - a pure bookkeeping failure that blocked the
 * whole suite.
 *
 * The cases below pin the half of that contract this work package actually owns, so a
 * future edit reports *which* handler moved instead of a bare count mismatch:
 *  - exactly three handlers exist under `admin/model-routes/` (no stray `route.ts`),
 *  - each one exports exactly the methods C-ADMIN-ROUTE-API documents,
 *  - the folder keeps its route-segment shape (`[id]`, `[id]/preview`, no `_shared`
 *    leaking into a routable segment).
 *
 * The `* as` imports above are also the compile-time half of the guard: if a handler is
 * renamed or its export disappears, this file stops type-checking before any assertion runs.
 */

const apiRoot = path.join(process.cwd(), 'src/app/api');
const routeFolder = 'admin/model-routes';

/** Every `route.ts` under this work package's folder, relative to `src/app/api`. */
function discoverRouteFiles(): string[] {
  const folder = path.join(apiRoot, ...routeFolder.split('/'));
  expect(fs.existsSync(folder), `${routeFolder} must exist`).toBe(true);
  return fs
    .readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name === 'route.ts')
    .map((entry) => {
      const parent = entry.parentPath ?? (entry as unknown as { path: string }).path;
      return path.relative(apiRoot, path.join(parent, entry.name)).split(path.sep).join('/');
    })
    .sort();
}

describe('C-ADMIN-ROUTE-API handler inventory', () => {
  it('keeps exactly the three documented route handlers under admin/model-routes', () => {
    // Three is the number the shared C-ROUTE-INVENTORY count moved by (34 -> 37).
    expect(discoverRouteFiles()).toEqual([
      'admin/model-routes/[id]/preview/route.ts',
      'admin/model-routes/[id]/route.ts',
      'admin/model-routes/route.ts',
    ]);
  });

  it('exports the documented methods and nothing else on the collection route', () => {
    const exported = Object.keys(collectionRoute).sort();
    expect(exported).toEqual(['GET', 'POST', 'dynamic', 'runtime']);
    expect(typeof collectionRoute.GET).toBe('function');
    expect(typeof collectionRoute.POST).toBe('function');
  });

  it('exports the documented methods and nothing else on the member route', () => {
    const exported = Object.keys(itemRoute).sort();
    expect(exported).toEqual(['DELETE', 'GET', 'PATCH', 'dynamic', 'runtime']);
    for (const handler of [itemRoute.GET, itemRoute.PATCH, itemRoute.DELETE]) {
      expect(typeof handler).toBe('function');
    }
  });

  it('exposes the dry run as POST only', () => {
    const exported = Object.keys(previewRoute).sort();
    expect(exported).toEqual(['POST', 'dynamic', 'runtime']);
    expect(typeof previewRoute.POST).toBe('function');
  });

  it('pins the node runtime and forbids caching on every handler', () => {
    // `node:sqlite` is only reachable from the Node runtime, and a cached admin answer
    // would show a stale routing table (Next.js applies these per route module).
    for (const routeModule of [collectionRoute, itemRoute, previewRoute]) {
      expect(routeModule.runtime).toBe('nodejs');
      expect(routeModule.dynamic).toBe('force-dynamic');
    }
  });

  it('keeps no route handler inside a private segment', () => {
    // `_shared.ts` is the only non-route module of the folder; a `route.ts` beside it, or
    // inside any `_`-prefixed folder, would be collected by Next.js and by the shared
    // inventory while being undocumented by C-ADMIN-ROUTE-API.
    for (const file of discoverRouteFiles()) {
      const segments = file.split('/');
      expect(segments.some((segment) => segment.startsWith('_')), file).toBe(false);
    }
  });
});
