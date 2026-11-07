import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as airportsCollection from '@/app/api/admin/airports/route';
import * as airportItem from '@/app/api/admin/airports/[id]/route';
import * as airportSync from '@/app/api/admin/airports/[id]/sync/route';
import * as airportNodes from '@/app/api/admin/airports/[id]/nodes/route';
import * as airportTest from '@/app/api/admin/airports/[id]/test/route';
import * as airportRuns from '@/app/api/admin/airports/[id]/runs/route';
import * as airportEgressPreview from '@/app/api/admin/airports/[id]/egress-preview/route';
import * as nodeItem from '@/app/api/admin/nodes/[nodeId]/route';
import * as nodeTest from '@/app/api/admin/nodes/[nodeId]/test/route';
import * as nodeBulk from '@/app/api/admin/nodes/bulk/route';
import * as nodeIds from '@/app/api/admin/nodes/ids/route';
import * as egressStatus from '@/app/api/admin/egress/status/route';
import * as egressRestart from '@/app/api/admin/egress/restart/route';
import * as providerEgress from '@/app/api/admin/providers/[id]/egress/route';
import * as shared from '@/app/api/admin/airports/_shared';

/**
 * C-EGRESS wire inventory: the 14 handlers of the feature really exist at the documented
 * paths, export exactly the documented HTTP methods, and pin the node runtime.
 *
 * The `import * as` statements are the compile-time half of the guard: renaming a handler or
 * dropping an export breaks this file before any assertion runs. The runtime half pins what a
 * `route.ts` may export - an accidentally exported `PATCH` on a collection becomes a reachable
 * endpoint that no contract describes, and `toolchain.test.ts` only counts files.
 */

const root = process.cwd();
const apiRoot = path.join(root, 'src/app/api');

interface Endpoint {
  /** Path relative to `src/app/api`. */
  file: string;
  module: Record<string, unknown>;
  /** The documented verbs, sorted. */
  verbs: string[];
}

const ENDPOINTS: Endpoint[] = [
  { file: 'admin/airports/route.ts', module: airportsCollection, verbs: ['GET', 'POST'] },
  { file: 'admin/airports/[id]/route.ts', module: airportItem, verbs: ['DELETE', 'GET', 'PATCH'] },
  { file: 'admin/airports/[id]/sync/route.ts', module: airportSync, verbs: ['POST'] },
  { file: 'admin/airports/[id]/nodes/route.ts', module: airportNodes, verbs: ['GET', 'POST'] },
  { file: 'admin/airports/[id]/test/route.ts', module: airportTest, verbs: ['POST'] },
  { file: 'admin/airports/[id]/runs/route.ts', module: airportRuns, verbs: ['GET'] },
  {
    file: 'admin/airports/[id]/egress-preview/route.ts',
    module: airportEgressPreview,
    verbs: ['GET'],
  },
  { file: 'admin/nodes/[nodeId]/route.ts', module: nodeItem, verbs: ['DELETE', 'GET', 'PATCH'] },
  { file: 'admin/nodes/[nodeId]/test/route.ts', module: nodeTest, verbs: ['POST'] },
  { file: 'admin/nodes/bulk/route.ts', module: nodeBulk, verbs: ['POST'] },
  { file: 'admin/nodes/ids/route.ts', module: nodeIds, verbs: ['GET'] },
  { file: 'admin/egress/status/route.ts', module: egressStatus, verbs: ['GET'] },
  { file: 'admin/egress/restart/route.ts', module: egressRestart, verbs: ['POST'] },
  {
    file: 'admin/providers/[id]/egress/route.ts',
    module: providerEgress,
    verbs: ['GET', 'PUT'],
  },
];

/** Every `route.ts` under one folder of the feature, relative to `src/app/api`. */
function discover(relativeFolder: string): string[] {
  const folder = path.join(apiRoot, ...relativeFolder.split('/'));
  if (!fs.existsSync(folder)) return [];
  return fs
    .readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name === 'route.ts')
    .map((entry) => {
      const parent = entry.parentPath ?? (entry as unknown as { path: string }).path;
      return path.relative(apiRoot, path.join(parent, entry.name)).split(path.sep).join('/');
    })
    .sort();
}

describe('C-EGRESS wire: handler modules', () => {
  it('ships a handler module at every documented path', () => {
    for (const endpoint of ENDPOINTS) {
      const absolute = path.join(apiRoot, ...endpoint.file.split('/'));
      expect(fs.existsSync(absolute), `${endpoint.file} is missing`).toBe(true);
    }
  });

  it('exports exactly the documented methods per endpoint and nothing else', () => {
    for (const endpoint of ENDPOINTS) {
      const exported = Object.keys(endpoint.module).sort();
      expect(exported, endpoint.file).toEqual([...endpoint.verbs, 'dynamic', 'runtime'].sort());
      for (const verb of endpoint.verbs) {
        expect(typeof endpoint.module[verb], `${endpoint.file} ${verb}`).toBe('function');
      }
    }
  });

  it('pins the node runtime and forbids caching on every handler', () => {
    // `node:sqlite` and the core's child process are only reachable from the Node runtime, and
    // a cached admin answer would show a node table that no longer exists.
    for (const endpoint of ENDPOINTS) {
      expect(endpoint.module.runtime, endpoint.file).toBe('nodejs');
      expect(endpoint.module.dynamic, endpoint.file).toBe('force-dynamic');
    }
  });

  it('declares the runtime config in the source of every file', () => {
    // The export check above cannot catch a file that re-exports the constants; the source can.
    for (const endpoint of ENDPOINTS) {
      const source = fs.readFileSync(path.join(apiRoot, ...endpoint.file.split('/')), 'utf8');
      expect(source, endpoint.file).toContain("export const runtime = 'nodejs'");
      expect(source, endpoint.file).toContain("export const dynamic = 'force-dynamic'");
    }
  });

  it('keeps the shared pipeline in a private segment, outside the routable surface', () => {
    const sharedFile = path.join(apiRoot, 'admin/airports/_shared.ts');
    expect(fs.existsSync(sharedFile)).toBe(true);
    expect(typeof shared.guardAirports).toBe('function');
    expect(typeof shared.actionContext).toBe('function');
    expect(typeof shared.requireAirportOr404).toBe('function');
    // A `route.ts` inside a `_`-prefixed segment would be collected by Next.js and by the
    // shared inventory while being undocumented by the design.
    for (const folder of ['admin/airports', 'admin/nodes', 'admin/egress']) {
      for (const file of discover(folder)) {
        expect(file.split('/').some((segment) => segment.startsWith('_')), file).toBe(false);
      }
    }
  });

  it('exposes no egress endpoint under the member-facing /api/me surface', () => {
    // The whole feature is admin-only; a member route here would be a privilege hole that the
    // guard matrix could not cover.
    for (const name of ['airports', 'nodes', 'egress']) {
      expect(fs.existsSync(path.join(apiRoot, 'me', name)), name).toBe(false);
    }
  });
});
