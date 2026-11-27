import fs from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import nextConfig from '../../next.config';
import {
  NODE_SQLITE_HINT,
  SqliteUnavailableError,
  closeDb,
  getDb,
  loadSqliteModule,
  queryOne,
  resolveDatabaseFile,
  type SqliteValue,
} from '@/lib/db';
import { prepareTestEnv } from './test-helpers';

/**
 * WP1 · toolchain skeleton acceptance.
 *
 * The rest of the suite exercises behaviour; these cases pin the *deliverables*
 * that the spec names explicitly (package.json scripts/deps, tsconfig strict +
 * `@/*` paths, vitest node environment, the landing page at `/`, the
 * .gitignore coverage) so a silent regression in the skeleton fails the build
 * instead of surfacing weeks later.
 */

const root = process.cwd();

/**
 * The `data/` directory is a documented *runtime* artifact, not a build output:
 * `.env.example` / C12 default `DATABASE_PATH` to `./data/aragon.db`, and
 * `scripts/start-dev.ps1` / `scripts/test-api.ps1` create it on a normal run. A
 * developer (or CI job) that has already exercised the product therefore has
 * `data/` on disk, and the unit suite must stay green in that state.
 *
 * So the offline guarantee is pinned the way a behaviour is pinned: snapshot the
 * workspace *before* the run and compare it afterwards. A `data/` that already
 * existed must not fail the suite; a `data/` (or a database file inside it) that
 * this run created must — that is the signal a test opened the real database
 * instead of the `:memory:` one.
 */
const dataDirAtImport = fs.existsSync(path.join(root, 'data'));

function dataArtifactSnapshot(): string[] {
  const dir = path.join(root, 'data');
  if (!fs.existsSync(dir)) return [];
  const entries = fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const parent = entry.parentPath ?? (entry as unknown as { path: string }).path;
      return path.relative(dir, path.join(parent, entry.name)).split(path.sep).join('/');
    })
    .sort();
  return entries;
}

const dataArtifactsAtImport = dataArtifactSnapshot();

/** Read a repository file as JSON (the local half of the toolchain checks). */
function readJsonFile(relative: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(root, relative), 'utf8')) as Record<string, unknown>;
}

/**
 * "After" half of the snapshot: once every case in this file has run, the runtime
 * artifacts under `data/` must look exactly like they did at import time. This
 * runs before any other file's teardown, so it pins *this* file's behaviour; the
 * per-case assertion inside the offline block covers the same invariant while it
 * is actionable (a failing case points at the test that broke it).
 */
afterAll(() => {
  expect(fs.existsSync(path.join(root, 'data'))).toBe(dataDirAtImport);
  expect(dataArtifactSnapshot()).toEqual(dataArtifactsAtImport);
});

describe('toolchain: package.json (spec item 1)', () => {
  const pkg = readJsonFile('package.json');
  const scripts = pkg.scripts as Record<string, string>;
  const deps = pkg.dependencies as Record<string, string>;
  const devDeps = pkg.devDependencies as Record<string, string>;

  it('exposes the four documented scripts', () => {
    expect(scripts.dev).toBe('next dev');
    expect(scripts.build).toBe('next build');
    expect(scripts.typecheck).toBe('tsc --noEmit');
    expect(scripts.test).toBe('vitest run');
  });

  it('pins the runtime dependencies required by the spec', () => {
    expect(deps.next).toMatch(/^\^?15\./);
    expect(deps.react).toMatch(/^\^?19\./);
    expect(deps['react-dom']).toMatch(/^\^?19\./);
    for (const name of ['lucide-react', 'clsx', 'tailwind-merge']) {
      expect(deps[name], name).toBeTruthy();
    }
  });

  it('pins the build-time dependencies required by the spec', () => {
    expect(devDeps.typescript).toBeTruthy();
    expect(devDeps['@types/node']).toMatch(/^\^?22\./);
    expect(devDeps['@types/react']).toBeTruthy();
    expect(devDeps['@types/react-dom']).toBeTruthy();
    expect(devDeps.tailwindcss).toMatch(/^\^?3\.4/);
    expect(devDeps.postcss).toBeTruthy();
    expect(devDeps.autoprefixer).toBeTruthy();
    expect(devDeps.vitest).toBeTruthy();
  });

  it('does not depend on next/font (C10 requires the system font stack)', () => {
    // Scan the modules Next actually compiles. Only a real `import`/`require` of
    // the module counts: a comment that *mentions* next/font (documenting that the
    // system font stack is used instead) must not fail the check, otherwise the
    // assertion punishes the very documentation C10 asks for.
    const nextFontUse = /(?:from|import|require)\s*\(?\s*['"]next\/font(?:\/[a-z]+)?['"]/;
    const appSources: string[] = [];
    for (const dir of ['src/app', 'src/components']) {
      const absolute = path.join(root, dir);
      if (!fs.existsSync(absolute)) continue;
      for (const entry of fs.readdirSync(absolute, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile() || !/\.(tsx?|css|mjs)$/.test(entry.name)) continue;
        const parent = entry.parentPath ?? (entry as unknown as { path: string }).path;
        appSources.push(path.join(parent, entry.name));
      }
    }
    for (const file of appSources) {
      const source = fs.readFileSync(file, 'utf8');
      expect(nextFontUse.test(source), file).toBe(false);
    }
  });
});

describe('toolchain: tsconfig.json / vitest.config.ts', () => {
  it('enables strict mode and maps @/* to src/*', () => {
    const tsconfig = readJsonFile('tsconfig.json');
    const options = tsconfig.compilerOptions as Record<string, unknown>;
    expect(options.strict).toBe(true);
    expect(options.noEmit).toBe(true);
    expect(options.paths).toMatchObject({ '@/*': ['./src/*'] });
    const include = tsconfig.include as string[];
    expect(include).toEqual(expect.arrayContaining(['**/*.ts', '**/*.tsx']));
    expect(tsconfig.exclude as string[]).toEqual(expect.arrayContaining(['node_modules', '.next']));
  });

  it('runs vitest in the node environment against tests/unit with the @ alias', () => {
    const config = fs.readFileSync(path.join(root, 'vitest.config.ts'), 'utf8');
    expect(config).toContain("environment: 'node'");
    expect(config).toContain("include: ['tests/unit/**/*.test.ts']");
    expect(config).toContain("'@': srcDir");
  });

  it('serves / as the landing page and hardens response headers (next.config.ts)', async () => {
    // The site root used to 307 to /console; it is a real page now, served by
    // `src/app/page.tsx`. Both halves are pinned: no `/` redirect survives, and the
    // page file the config no longer replaces is on disk.
    const redirects = (await nextConfig.redirects?.()) ?? [];
    expect(redirects.filter((entry) => entry.source === '/')).toEqual([]);
    expect(fs.existsSync(path.join(root, 'src/app/page.tsx'))).toBe(true);
    const headers = await nextConfig.headers?.();
    const flat = (headers ?? []).flatMap((entry) =>
      entry.headers.map((header) => `${header.key}: ${header.value}`),
    );
    expect(flat.join('\n')).toMatch(/X-Content-Type-Options: nosniff/);
    expect(flat.join('\n')).toMatch(/X-Frame-Options: DENY/);
    expect(nextConfig.poweredByHeader).toBe(false);
  });
});

describe('toolchain: API route surface (C-ROUTE-INVENTORY: 238 routes under src/app/api)', () => {
  /**
   * C-ROUTE-INVENTORY: every documented handler, relative to `src/app/api`, with `/`
   * separators. The list is the contract `auth-api` publishes and `admin-users-api`
   * consumes, so it is asserted as an exact set: a missing route breaks the console,
   * and a stray `route.ts` is an undocumented endpoint that nobody reviews.
   *
   * C-MODELS-WIRE / C-ME-KEYS-WIRE added the seven tier routes (5 catalog + 2
   * self-service key routes) to the original 22. C-ME-API added the five member
   * self-service routes (usage / logs / models / own sessions) and C-ADMIN-ROUTE-API
   * the three route-pool routes (collection, member by id, dry-run preview), which is
   * the 37 of that release. C-CRED-POOL then added the six credential-pool routes
   * under `admin/providers/[id]/credentials`, which is the 43 of that release.
   * C-CRED-OPS added six more: the pool and per-key timelines, usage, CSV export, the
   * id-scope lookup and "run patrol now", which is the 49 of that release. C-CRED-TRUST
   * then added three: the pool event CSV export and the alert webhook (config + test
   * send), which is the 52 of that release. C-EGRESS added fourteen more - the airport
   * collection/item/sync/nodes/test/runs plus the egress preview, the node item/test/bulk/ids
   * handlers, the engine status/restart pair and the per-provider egress binding - which is
   * the 66 asserted below (67 with the key pool restore endpoint). The AI media capability
   * plane then adds 33 (spec 6.3, 15.2): 11 client routes under `v1/` (capabilities + ten under
   * `v1/media`), 20 administration routes (`admin/capabilities*`, `admin/capability-*`,
   * `admin/media-assets*`, the capability-level activity feed included) and the 2 member routes
   * under `me/media`, which is the 100. Subscription & billing then adds 21 (spec 6.2): 3 public /
   * client routes (`billing/plans`, `billing/zpay/notify`, `v1/plan`), 6 member routes and 12
   * administration routes under `admin/billing`, which is the 172 of that release; the second billing
   * iteration adds the two administrator CSV exports (`admin/billing/orders/export`,
   * `admin/billing/subscriptions/export`), which is the 174 of that release. The platform
   * skill library then adds 28 (spec SK 8.5): 13 under `admin/skills`, 12 under
   * `me/skills`, the 2 client discovery routes under `v1/skills` and the public share
   * reader under `skills/share`, which is the 202 of that release. The efficacy round adds
   * 4 (spec E 5.3): the three feedback routes (`admin/skills/[id]/feedback`,
   * `me/skills/[id]/feedback`, `v1/skills/[slug]/feedback`) and `me/skills/from-gene`,
   * which is the 206 asserted below.
   */
  const EXPECTED_ROUTES = [
    'admin/agent/breaker/route.ts',
    'admin/agent/capability/dry-run/route.ts',
    'admin/agent/capability/route.ts',
    'admin/agent/config/route.ts',
    'admin/agent/effect/route.ts',
    'admin/agent/fast-model/route.ts',
    'admin/agent/fast-model/test/route.ts',
    'admin/agent/guidance/[id]/route.ts',
    'admin/agent/guidance/export/route.ts',
    'admin/agent/guidance/import/route.ts',
    'admin/agent/guidance/preview/route.ts',
    'admin/agent/guidance/route.ts',
    'admin/agent/models/route.ts',
    'admin/agent/probe/route.ts',
    'admin/agent/runs/route.ts',
    'admin/agent/stats/route.ts',
    'admin/agent/tiers/route.ts',
    'admin/agent/users/[id]/content/route.ts',
    'admin/agent/users/[id]/route.ts',
    'admin/agent/users/route.ts',
    'admin/airports/[id]/egress-preview/route.ts',
    'admin/airports/[id]/nodes/route.ts',
    'admin/airports/[id]/route.ts',
    'admin/airports/[id]/runs/route.ts',
    'admin/airports/[id]/sync/route.ts',
    'admin/airports/[id]/test/route.ts',
    'admin/airports/route.ts',
    'admin/alerts/webhook/route.ts',
    'admin/alerts/webhook/test/route.ts',
    'admin/billing/config/route.ts',
    'admin/billing/config/test/route.ts',
    'admin/billing/events/route.ts',
    'admin/billing/orders/[id]/mark-refunded/route.ts',
    'admin/billing/orders/[id]/requery/route.ts',
    'admin/billing/orders/[id]/route.ts',
    'admin/billing/orders/export/route.ts',
    'admin/billing/orders/route.ts',
    'admin/billing/overview/route.ts',
    'admin/billing/plans/[id]/route.ts',
    'admin/billing/plans/route.ts',
    'admin/billing/subscriptions/[userId]/route.ts',
    'admin/billing/subscriptions/export/route.ts',
    'admin/billing/subscriptions/route.ts',
    'admin/capabilities/[id]/events/route.ts',
    'admin/capabilities/[id]/grants/route.ts',
    'admin/capabilities/[id]/route.ts',
    'admin/capabilities/route.ts',
    'admin/capability-jobs/[id]/cancel/route.ts',
    'admin/capability-jobs/route.ts',
    'admin/capability-presets/route.ts',
    'admin/capability-providers/[id]/credentials/[credentialId]/route.ts',
    'admin/capability-providers/[id]/credentials/[credentialId]/test/route.ts',
    'admin/capability-providers/[id]/credentials/bulk/route.ts',
    'admin/capability-providers/[id]/credentials/route.ts',
    'admin/capability-providers/[id]/egress/route.ts',
    'admin/capability-providers/[id]/events/route.ts',
    'admin/capability-providers/[id]/route.ts',
    'admin/capability-providers/[id]/test/route.ts',
    'admin/capability-providers/route.ts',
    'admin/capability-quotas/route.ts',
    'admin/egress/restart/route.ts',
    'admin/egress/status/route.ts',
    'admin/keys/[id]/route.ts',
    'admin/keys/route.ts',
    'admin/logs/[id]/trace/route.ts',
    'admin/logs/route.ts',
    'admin/media-assets/[id]/route.ts',
    'admin/media-assets/purge/route.ts',
    'admin/media-assets/route.ts',
    'admin/model-routes/[id]/preview/route.ts',
    'admin/model-routes/[id]/route.ts',
    'admin/model-routes/route.ts',
    'admin/models/[id]/grants/route.ts',
    'admin/models/[id]/route.ts',
    'admin/models/grants/route.ts',
    'admin/models/route.ts',
    'admin/models/sync/route.ts',
    'admin/nodes/[nodeId]/route.ts',
    'admin/nodes/[nodeId]/test/route.ts',
    'admin/nodes/bulk/route.ts',
    'admin/nodes/ids/route.ts',
    'admin/providers/[id]/credentials/[credentialId]/events/route.ts',
    'admin/providers/[id]/credentials/[credentialId]/route.ts',
    'admin/providers/[id]/credentials/[credentialId]/test/route.ts',
    'admin/providers/[id]/credentials/bulk/route.ts',
    'admin/providers/[id]/credentials/events/export/route.ts',
    'admin/providers/[id]/credentials/events/route.ts',
    'admin/providers/[id]/credentials/export/route.ts',
    'admin/providers/[id]/credentials/ids/route.ts',
    'admin/providers/[id]/credentials/import/route.ts',
    'admin/providers/[id]/credentials/restore/route.ts',
    'admin/providers/[id]/credentials/route.ts',
    'admin/providers/[id]/credentials/test/route.ts',
    'admin/providers/[id]/credentials/usage/route.ts',
    'admin/providers/[id]/egress/route.ts',
    'admin/providers/[id]/patrol/run/route.ts',
    'admin/providers/[id]/route.ts',
    'admin/providers/[id]/test/route.ts',
    'admin/providers/route.ts',
    'admin/session/route.ts',
    'admin/settings/route.ts',
    'admin/skills/[id]/feedback/route.ts',
    'admin/skills/[id]/files/route.ts',
    'admin/skills/[id]/revisions/route.ts',
    'admin/skills/[id]/route.ts',
    'admin/skills/[id]/shares/route.ts',
    'admin/skills/[id]/state/route.ts',
    'admin/skills/dry-run/route.ts',
    'admin/skills/export/route.ts',
    'admin/skills/import/route.ts',
    'admin/skills/offers/[id]/route.ts',
    'admin/skills/offers/route.ts',
    'admin/skills/route.ts',
    'admin/skills/settings/route.ts',
    'admin/skills/stats/route.ts',
    'admin/stats/route.ts',
    'admin/traces/[traceId]/bodies/route.ts',
    'admin/traces/[traceId]/reveal/route.ts',
    'admin/traces/[traceId]/route.ts',
    'admin/traces/route.ts',
    'admin/traces/stats/route.ts',
    'admin/users/[id]/password/route.ts',
    'admin/users/[id]/route.ts',
    'admin/users/[id]/sessions/[sessionId]/route.ts',
    'admin/users/route.ts',
    'auth/captcha/route.ts',
    'auth/login/route.ts',
    'auth/logout/route.ts',
    'auth/password/route.ts',
    'auth/register/route.ts',
    'auth/session/route.ts',
    'billing/plans/route.ts',
    'billing/zpay/notify/route.ts',
    'docs/manifest/route.ts',
    'docs/reference/route.ts',
    'docs/runtime/route.ts',
    'docs/skill/route.ts',
    'me/agent/data/route.ts',
    'me/agent/genes/[id]/feedback/route.ts',
    'me/agent/genes/[id]/revisions/route.ts',
    'me/agent/genes/[id]/route.ts',
    'me/agent/genes/[id]/status/route.ts',
    'me/agent/genes/export/route.ts',
    'me/agent/genes/import/route.ts',
    'me/agent/genes/route.ts',
    'me/agent/guidance/route.ts',
    'me/agent/inbox/[kind]/[id]/route.ts',
    'me/agent/inbox/count/route.ts',
    'me/agent/inbox/route.ts',
    'me/agent/memories/[id]/route.ts',
    'me/agent/memories/export/route.ts',
    'me/agent/memories/import/route.ts',
    'me/agent/memories/route.ts',
    'me/agent/overview/route.ts',
    'me/agent/prefs/route.ts',
    'me/agent/preview/route.ts',
    'me/agent/runs/[id]/feedback/route.ts',
    'me/agent/runs/route.ts',
    'me/keys/[id]/route.ts',
    'me/keys/route.ts',
    'me/logs/route.ts',
    'me/media/assets/route.ts',
    'me/media/jobs/route.ts',
    'me/models/route.ts',
    'me/orders/[id]/mock-pay/route.ts',
    'me/orders/[id]/route.ts',
    'me/orders/route.ts',
    'me/sessions/[id]/route.ts',
    'me/sessions/route.ts',
    'me/skill-installs/[id]/route.ts',
    'me/skill-installs/route.ts',
    'me/skills/[id]/feedback/route.ts',
    'me/skills/[id]/files/route.ts',
    'me/skills/[id]/revisions/route.ts',
    'me/skills/[id]/route.ts',
    'me/skills/[id]/shares/route.ts',
    'me/skills/[id]/state/route.ts',
    'me/skills/export/route.ts',
    'me/skills/from-gene/route.ts',
    'me/skills/import/route.ts',
    'me/skills/imports/[id]/apply/route.ts',
    'me/skills/imports/[id]/route.ts',
    'me/skills/imports/route.ts',
    'me/skills/route.ts',
    'me/skills/upload/route.ts',
    'me/subscription/cancel/route.ts',
    'me/subscription/quote/route.ts',
    'me/subscription/route.ts',
    'me/usage/route.ts',
    'skill/install/complete/route.ts',
    'skill/install/redeem/route.ts',
    'skills/share/[token]/route.ts',
    'admin/graphs/[id]/route.ts',
    'admin/graphs/[id]/state/route.ts',
    'admin/graphs/route.ts',
    'admin/graphs/runs/route.ts',
    'admin/graphs/settings/route.ts',
    'admin/graphs/stats/route.ts',
    'me/graphs/[id]/export/route.ts',
    'me/graphs/[id]/revisions/route.ts',
    'me/graphs/[id]/route.ts',
    'me/graphs/[id]/runs/route.ts',
    'me/graphs/[id]/simulate/route.ts',
    'me/graphs/[id]/state/route.ts',
    'me/graphs/[id]/triggers/route.ts',
    'me/graphs/[id]/validate/route.ts',
    'me/graphs/import/route.ts',
    'me/graphs/plan/[jobId]/apply/route.ts',
    'me/graphs/plan/[jobId]/route.ts',
    'me/graphs/plan/route.ts',
    'me/graphs/route.ts',
    'me/graphs/runs/[runId]/route.ts',
    'me/graphs/templates/[id]/adopt/route.ts',
    'me/graphs/templates/route.ts',
    'v1/graphs/route.ts',
    'v1/graphs/runs/[runId]/abandon/route.ts',
    'v1/graphs/runs/[runId]/events/route.ts',
    'v1/graphs/runs/[runId]/route.ts',
    'v1/agent/route.ts',
    'v1/capabilities/[id]/guide/route.ts',
    'v1/capabilities/route.ts',
    'v1/chat/completions/route.ts',
    'v1/media/assets/[id]/route.ts',
    'v1/media/audio/speech/route.ts',
    'v1/media/images/generations/route.ts',
    'v1/media/ingest/route.ts',
    'v1/media/jobs/[id]/cancel/route.ts',
    'v1/media/jobs/[id]/route.ts',
    'v1/media/search/images/route.ts',
    'v1/media/search/sounds/route.ts',
    'v1/media/search/videos/route.ts',
    'v1/media/videos/generations/route.ts',
    'v1/messages/route.ts',
    'v1/models/route.ts',
    'v1/plan/route.ts',
    'v1/skills/[slug]/feedback/route.ts',
    'v1/skills/[slug]/route.ts',
    'v1/skills/route.ts',
  ].sort();

  function discoverRoutes(): string[] {
    const apiRoot = path.join(root, 'src/app/api');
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

  it('keeps exactly the 238 documented route handlers in place', () => {
    const routes = discoverRoutes();
    // A deleted route (or a stray one) must fail the build, not the console.
    expect(routes).toEqual(EXPECTED_ROUTES);
    expect(routes).toHaveLength(238);
  });

  it('inventories the five catalog routes and the nine member routes', () => {
    // C-MODELS-WIRE: the admin catalog surface (+ upstream sync) and the two-tier grant
    // matrix live under `admin/models`; C-ME-KEYS-WIRE adds exactly the two member
    // facing key routes and C-ME-API the five member self-service routes; the media plane
    // adds the two `me/media` listings. Pinned as a set so neither half can drift silently.
    const routes = discoverRoutes();
    expect(routes.filter((route) => route.startsWith('admin/models/'))).toEqual([
      'admin/models/[id]/grants/route.ts',
      'admin/models/[id]/route.ts',
      'admin/models/grants/route.ts',
      'admin/models/route.ts',
      'admin/models/sync/route.ts',
    ]);
    expect(routes.filter((route) => route.startsWith('me/'))).toEqual([
      'me/agent/data/route.ts',
      'me/agent/genes/[id]/feedback/route.ts',
      'me/agent/genes/[id]/revisions/route.ts',
      'me/agent/genes/[id]/route.ts',
      'me/agent/genes/[id]/status/route.ts',
      'me/agent/genes/export/route.ts',
      'me/agent/genes/import/route.ts',
      'me/agent/genes/route.ts',
      'me/agent/guidance/route.ts',
      'me/agent/inbox/[kind]/[id]/route.ts',
      'me/agent/inbox/count/route.ts',
      'me/agent/inbox/route.ts',
      'me/agent/memories/[id]/route.ts',
      'me/agent/memories/export/route.ts',
      'me/agent/memories/import/route.ts',
      'me/agent/memories/route.ts',
      'me/agent/overview/route.ts',
      'me/agent/prefs/route.ts',
      'me/agent/preview/route.ts',
      'me/agent/runs/[id]/feedback/route.ts',
      'me/agent/runs/route.ts',
      'me/graphs/[id]/export/route.ts',
      'me/graphs/[id]/revisions/route.ts',
      'me/graphs/[id]/route.ts',
      'me/graphs/[id]/runs/route.ts',
      'me/graphs/[id]/simulate/route.ts',
      'me/graphs/[id]/state/route.ts',
      'me/graphs/[id]/triggers/route.ts',
      'me/graphs/[id]/validate/route.ts',
      'me/graphs/import/route.ts',
      'me/graphs/plan/[jobId]/apply/route.ts',
      'me/graphs/plan/[jobId]/route.ts',
      'me/graphs/plan/route.ts',
      'me/graphs/route.ts',
      'me/graphs/runs/[runId]/route.ts',
      'me/graphs/templates/[id]/adopt/route.ts',
      'me/graphs/templates/route.ts',
      'me/keys/[id]/route.ts',
      'me/keys/route.ts',
      'me/logs/route.ts',
      'me/media/assets/route.ts',
      'me/media/jobs/route.ts',
      'me/models/route.ts',
      'me/orders/[id]/mock-pay/route.ts',
      'me/orders/[id]/route.ts',
      'me/orders/route.ts',
      'me/sessions/[id]/route.ts',
      'me/sessions/route.ts',
      'me/skill-installs/[id]/route.ts',
      'me/skill-installs/route.ts',
      'me/skills/[id]/feedback/route.ts',
      'me/skills/[id]/files/route.ts',
      'me/skills/[id]/revisions/route.ts',
      'me/skills/[id]/route.ts',
      'me/skills/[id]/shares/route.ts',
      'me/skills/[id]/state/route.ts',
      'me/skills/export/route.ts',
      'me/skills/from-gene/route.ts',
      'me/skills/import/route.ts',
      'me/skills/imports/[id]/apply/route.ts',
      'me/skills/imports/[id]/route.ts',
      'me/skills/imports/route.ts',
      'me/skills/route.ts',
      'me/skills/upload/route.ts',
      'me/subscription/cancel/route.ts',
      'me/subscription/quote/route.ts',
      'me/subscription/route.ts',
      'me/usage/route.ts',
    ]);
  });

  /**
   * Regression guard for C-ADMIN-ROUTE-API: adding the route-pool surface raised the
   * inventory from 34 to 37 handlers, and the total above is only a number - a future
   * route that lands under `admin/model-routes/` (or a handler that is silently deleted)
   * must fail *here*, with the offending path, instead of only as an anonymous count
   * mismatch. `admin/model-routes` is therefore pinned as its own set.
   */
  it('inventories the three model-route administration routes', () => {
    const routes = discoverRoutes();
    expect(routes.filter((route) => route.startsWith('admin/model-routes/'))).toEqual([
      'admin/model-routes/[id]/preview/route.ts',
      'admin/model-routes/[id]/route.ts',
      'admin/model-routes/route.ts',
    ]);
    // The prefix must not swallow the catalog surface: `admin/models` is still five.
    expect(routes.filter((route) => route.startsWith('admin/models/'))).toHaveLength(5);
  });

  it('inventories the six account routes and the five admin user-management routes', () => {
    const routes = discoverRoutes();
    expect(routes.filter((route) => route.startsWith('auth/'))).toEqual([
      'auth/captcha/route.ts',
      'auth/login/route.ts',
      'auth/logout/route.ts',
      'auth/password/route.ts',
      'auth/register/route.ts',
      'auth/session/route.ts',
    ]);
    expect(
      routes.filter(
        (route) => route.startsWith('admin/users') || route === 'admin/settings/route.ts',
      ),
    ).toEqual([
        'admin/settings/route.ts',
        'admin/users/[id]/password/route.ts',
        'admin/users/[id]/route.ts',
        'admin/users/[id]/sessions/[sessionId]/route.ts',
        'admin/users/route.ts',
      ]);
  });

  it('keeps the automation entry point at /api/admin/session (no captcha added there)', () => {
    // `scripts/test-api.ps1` and the CI smoke tests post `{password}` there; requiring a
    // captcha would break every automated client silently, so its absence is pinned.
    const source = fs.readFileSync(
      path.join(root, 'src/app/api/admin/session/route.ts'),
      'utf8',
    );
    expect(source).toMatch(/export async function POST/);
    expect(source).not.toMatch(/captcha/i);
  });

  it('declares the shared runtime/segment config on every account route', () => {
    for (const route of [
      'auth/captcha/route.ts',
      'auth/login/route.ts',
      'auth/logout/route.ts',
      'auth/password/route.ts',
      'auth/register/route.ts',
      'auth/session/route.ts',
    ]) {
      const source = fs.readFileSync(path.join(root, 'src/app/api', route), 'utf8');
      // `nodejs` because the store is `node:sqlite`; `force-dynamic` because a cached
      // session answer would show a signed-out user to a signed-in one.
      expect(source, route).toContain("export const runtime = 'nodejs'");
      expect(source, route).toContain("export const dynamic = 'force-dynamic'");
    }
  });

  /**
   * RV-28: the 33 routes of the AI media capability plane (11 client, 20 administration,
   * 2 member). They use `node:fs` / `node:crypto` / `node:dns`, and an answer must never be
   * statically rendered or cached (a cached quota or job state is a wrong one), so every one
   * of them carries both segment-config lines. Found through the directory listing, so a
   * route added later is covered without touching this list.
   */
  const MEDIA_ROUTE_PREFIXES = [
    'v1/capabilities/',
    'v1/media/',
    'admin/capabilities/',
    'admin/capability-',
    'admin/media-assets/',
    'me/media/',
  ];

  function mediaRoutes(): string[] {
    return discoverRoutes().filter((route) =>
      MEDIA_ROUTE_PREFIXES.some((prefix) => route.startsWith(prefix)),
    );
  }

  it('finds the 34 media routes: 12 client, 20 administration and 2 member', () => {
    // The 12th client route is the capability guide of the capability-awareness layer.
    const routes = mediaRoutes();
    expect(routes).toHaveLength(34);
    expect(routes.filter((route) => route.startsWith('v1/'))).toHaveLength(12);
    expect(routes.filter((route) => route.startsWith('admin/'))).toHaveLength(20);
    expect(routes.filter((route) => route.startsWith('me/'))).toHaveLength(2);
  });

  it('declares the shared runtime/segment config on every media route', () => {
    for (const route of mediaRoutes()) {
      const source = fs.readFileSync(path.join(root, 'src/app/api', route), 'utf8');
      expect(source, route).toContain("export const runtime = 'nodejs';");
      expect(source, route).toContain("export const dynamic = 'force-dynamic';");
    }
  });
});

describe('toolchain: offline unit tests', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  it('runs the whole suite against an in-memory database', () => {
    // vitest.config / prepareTestEnv() point every suite at `:memory:`; nothing the
    // suite does may reach the real `./data/aragon.db` (C12 default).
    expect(process.env.DATABASE_PATH).toBe(':memory:');
    expect(resolveDatabaseFile()).toBe(':memory:');
  });

  it('never leaves a real database file behind', () => {
    // Behavioural half: ask the live handle where it lives. A memory-backed
    // database reports an empty file for its `main` schema, so this fails loudly if
    // a future refactor ever silently opens the on-disk default instead.
    const handle = getDb();
    const schema = queryOne<{ name: string; file: string }>(
      'PRAGMA database_list',
      [],
      handle,
    ) as { name?: SqliteValue; file?: SqliteValue } | undefined;
    expect(schema?.name).toBe('main');
    expect(String(schema?.file ?? '')).toBe('');
  });

  it('creates no new runtime artifacts under data/ (workspace snapshot)', () => {
    // Opening the configured database must be a no-op on disk: `getDb()` already ran
    // in the case above, and `ensureDirectory()` is skipped for `:memory:`.
    expect(() => getDb()).not.toThrow();
    // A `data/` left behind by `scripts/start-dev.ps1` / `scripts/test-api.ps1` (or a
    // previous local run) is a documented runtime artifact and must not fail the
    // suite; a `data/` this run created must.
    expect(fs.existsSync(path.join(root, 'data'))).toBe(dataDirAtImport);
    expect(dataArtifactSnapshot()).toEqual(dataArtifactsAtImport);
  });

  it('never performs a live network call from the unit suite', () => {
    const files = fs
      .readdirSync(path.join(root, 'tests/unit'))
      .filter((name) => name.endsWith('.test.ts'));
    expect(files.length).toBeGreaterThan(0);
    for (const name of files) {
      const source = fs.readFileSync(path.join(root, 'tests/unit', name), 'utf8');
      // A hard-coded public host in a test would only work with live traffic.
      expect(source, name).not.toMatch(/fetch\(\s*['"`]https:\/\/(?!api\.(anthropic|openai)\.com)/);
    }
  });
});

describe('db: node:sqlite guard is reachable through getDb (acceptance)', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    closeDb();
  });

  it('throws the actionable Node >= 22.5 error instead of crashing the process', () => {
    closeDb();
    const runtime = process as NodeJS.Process & { getBuiltinModule?: (id: string) => unknown };
    const original = runtime.getBuiltinModule;
    const ownRequire = Object.getOwnPropertyDescriptor(globalThis, 'require');
    Object.defineProperty(globalThis, 'require', { value: undefined, configurable: true });
    runtime.getBuiltinModule = () => undefined;
    try {
      let caught: unknown;
      try {
        getDb(':memory:');
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(SqliteUnavailableError);
      expect((caught as Error).message).toContain('Node >= 22.5');
      expect((caught as Error).message).toContain('node:sqlite');
      expect((caught as Error).message).toContain('node --version');
      expect(NODE_SQLITE_HINT).toBe((caught as Error).message);
    } finally {
      runtime.getBuiltinModule = original;
      if (ownRequire) Object.defineProperty(globalThis, 'require', ownRequire);
      else Reflect.deleteProperty(globalThis, 'require');
    }

    // The guard is not sticky: the next call works again.
    expect(typeof loadSqliteModule().DatabaseSync).toBe('function');
    expect(() => getDb(':memory:')).not.toThrow();
  });
});
