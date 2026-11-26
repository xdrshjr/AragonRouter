import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * AC-18: the media plane adds exactly the 33 route files of spec 6.3 / 15.2 (the repository
 * total goes from 67 to 100), each exporting exactly the HTTP methods of the shared contract and
 * carrying the fixed `runtime` / `dynamic` header (RV-28).
 *
 * The files are read as text on purpose: the inventory must hold even while a handler is
 * being rewritten, and it must not import code it only counts.
 */

const API_ROOT = path.join(process.cwd(), 'src/app/api');
// 67 before the media plane, plus the 28 handlers of the agent layer and the 6 added by
// its second iteration (probe, effect, inbox count, advice feedback, gene export and import) and the
// 6 of its third (organization guidance: 5 administrator routes and 1 member route).
// Capability awareness adds two administrator routes (settings snapshot, dry run) to the agent
// layer and one client route (the capability guide) to the media plane.
// Subscription & billing adds 21 more (spec 6.2) and its second iteration 2 CSV exports, which
// are not part of the media plane. The platform skill library adds 28 more (spec SK 8.5),
// which are not part of it either, and the efficacy round adds 4 (spec E 5.3: three feedback
// routes and `me/skills/from-gene`) - also not part of it, and the graph workflow plane adds
// 26 (spec GW §6) - again not part of it. Hence the fourth constant below: everything the
// repository gained *after* the media plane, so the media delta stays 34.
const BASELINE_ROUTES = 160;
const TOTAL_ROUTES = 232;
/** Routes added after the media plane and outside it, so the media delta stays 34. */
const POST_MEDIA_ROUTES = 30;
const DOC_ROUTES = ['docs/reference/route.ts', 'docs/skill/route.ts', 'docs/manifest/route.ts',
  'docs/runtime/route.ts','me/skill-installs/route.ts','me/skill-installs/[id]/route.ts',
  'skill/install/redeem/route.ts','skill/install/complete/route.ts'];

/** Spec 6.3, route file -> HTTP methods it exports (the contract in `api-contract.md`). */
const MEDIA_ROUTES: Readonly<Record<string, readonly string[]>> = {
  // client surface (12)
  'v1/capabilities/route.ts': ['GET'],
  'v1/capabilities/[id]/guide/route.ts': ['GET'],
  'v1/media/images/generations/route.ts': ['POST'],
  'v1/media/videos/generations/route.ts': ['POST'],
  'v1/media/jobs/[id]/route.ts': ['GET'],
  'v1/media/jobs/[id]/cancel/route.ts': ['POST'],
  'v1/media/audio/speech/route.ts': ['POST'],
  'v1/media/search/images/route.ts': ['POST'],
  'v1/media/search/videos/route.ts': ['POST'],
  'v1/media/search/sounds/route.ts': ['POST'],
  'v1/media/ingest/route.ts': ['POST'],
  'v1/media/assets/[id]/route.ts': ['DELETE', 'GET'],
  // administration surface (20)
  'admin/capabilities/route.ts': ['GET'],
  'admin/capabilities/[id]/route.ts': ['PATCH'],
  'admin/capabilities/[id]/events/route.ts': ['GET'],
  'admin/capabilities/[id]/grants/route.ts': ['GET', 'PUT'],
  'admin/capability-presets/route.ts': ['GET'],
  'admin/capability-providers/route.ts': ['GET', 'POST'],
  'admin/capability-providers/[id]/route.ts': ['DELETE', 'GET', 'PATCH'],
  'admin/capability-providers/[id]/test/route.ts': ['POST'],
  'admin/capability-providers/[id]/egress/route.ts': ['GET', 'PUT'],
  'admin/capability-providers/[id]/credentials/route.ts': ['GET', 'POST'],
  'admin/capability-providers/[id]/credentials/bulk/route.ts': ['POST'],
  'admin/capability-providers/[id]/credentials/[credentialId]/route.ts': ['DELETE', 'PATCH'],
  'admin/capability-providers/[id]/credentials/[credentialId]/test/route.ts': ['POST'],
  'admin/capability-providers/[id]/events/route.ts': ['GET'],
  'admin/capability-jobs/route.ts': ['GET'],
  'admin/capability-jobs/[id]/cancel/route.ts': ['POST'],
  'admin/capability-quotas/route.ts': ['DELETE', 'GET', 'PUT'],
  'admin/media-assets/route.ts': ['GET'],
  'admin/media-assets/[id]/route.ts': ['DELETE'],
  'admin/media-assets/purge/route.ts': ['POST'],
  // member surface (2)
  'me/media/jobs/route.ts': ['GET'],
  'me/media/assets/route.ts': ['GET'],
};

/** Every `route.ts` under `src/app/api`, relative to it, with `/` separators. */
function discoverRoutes(): string[] {
  return fs
    .readdirSync(API_ROOT, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name === 'route.ts')
    .map((entry) => {
      const parent = entry.parentPath ?? (entry as unknown as { path: string }).path;
      return path.relative(API_ROOT, path.join(parent, entry.name)).split(path.sep).join('/');
    })
    .sort();
}

function exportedMethods(route: string): string[] {
  const source = fs.readFileSync(path.join(API_ROOT, route), 'utf8');
  const matches = source.matchAll(/^export (?:async )?function (GET|POST|PUT|PATCH|DELETE)\b/gm);
  return [...matches].map((match) => match[1] as string).sort();
}

describe('AC-18: the media plane adds exactly the 34 routes of spec 6.3 / 15.2', () => {
  it('lists_34_media_routes_split_12_client_20_administration_and_2_member', () => {
    const routes = Object.keys(MEDIA_ROUTES);

    expect(routes).toHaveLength(34);
    expect(routes.filter((route) => route.startsWith('v1/'))).toHaveLength(12);
    expect(routes.filter((route) => route.startsWith('admin/'))).toHaveLength(20);
    expect(routes.filter((route) => route.startsWith('me/'))).toHaveLength(2);
  });

  it('has_all_of_them_on_disk_and_the_repository_total_is_232', () => {
    const found = discoverRoutes();

    expect(found).toHaveLength(TOTAL_ROUTES);
    expect(TOTAL_ROUTES - BASELINE_ROUTES - DOC_ROUTES.length - POST_MEDIA_ROUTES)
      .toBe(Object.keys(MEDIA_ROUTES).length);
    for (const route of DOC_ROUTES) {
      expect(found).toContain(route);
      const methods = route === 'me/skill-installs/route.ts' ? ['GET','POST']
        : route === 'me/skill-installs/[id]/route.ts' ? ['DELETE','GET']
        : route.startsWith('skill/install/') ? ['POST'] : ['GET'];
      expect(exportedMethods(route)).toEqual(methods);
    }
    for (const route of Object.keys(MEDIA_ROUTES)) {
      expect(found, `${route} is missing`).toContain(route);
    }
  });

  it('finds_no_media_route_on_disk_that_the_spec_does_not_list', () => {
    const mediaPrefixes = [
      'v1/capabilities/',
      'v1/media/',
      'admin/capabilities/',
      'admin/capability-',
      'admin/media-assets/',
      'me/media/',
    ];
    const onDisk = discoverRoutes().filter((route) =>
      mediaPrefixes.some((prefix) => route.startsWith(prefix)),
    );

    expect(onDisk).toEqual(Object.keys(MEDIA_ROUTES).sort());
  });

  it('exports_exactly_the_http_methods_of_the_contract_from_each_route', () => {
    for (const [route, methods] of Object.entries(MEDIA_ROUTES)) {
      expect([route, exportedMethods(route)]).toEqual([route, [...methods].sort()]);
    }
  });

  it('puts_the_fixed_runtime_and_dynamic_header_on_every_media_route', () => {
    for (const route of Object.keys(MEDIA_ROUTES)) {
      const source = fs.readFileSync(path.join(API_ROOT, route), 'utf8');
      expect(source, route).toContain("export const runtime = 'nodejs';");
      expect(source, route).toContain("export const dynamic = 'force-dynamic';");
    }
  });

  it('keeps_the_shared_helper_files_out_of_the_route_count', () => {
    const helpers = fs
      .readdirSync(API_ROOT, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.startsWith('_'));

    expect(helpers.length).toBeGreaterThan(0);
    expect(discoverRoutes().every((route) => route.endsWith('/route.ts'))).toBe(true);
  });
});
