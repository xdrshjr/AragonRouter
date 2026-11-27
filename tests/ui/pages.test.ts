/**
 * Page-level acceptance checks for the console.
 *
 * The work package may not add a test-only dependency (no jsdom, no
 * testing-library: the spec forbids expanding the dependency set), so the pages are
 * verified two ways:
 *   - their *behaviour* through the extracted pure modules (`api.ts`, `chart.ts`,
 *     `format.ts`, `log-query.ts`, `theme.ts`, `validation.ts`, `session-gate.ts`),
 *     which is where every decision actually lives;
 *   - their *structure* here, by reading the sources: which endpoint each page
 *     calls, that the overview really renders four KPI cards plus an inline SVG,
 *     that the settings page only reads, and that the console never imports
 *     `src/lib` or hard-codes Chinese copy.
 *
 * This is static evidence on purpose - it is stated as such in the traceability
 * rows, never as a rendered-DOM assertion.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readConsoleClientSource } from './support/console-client-source';
import { prepareGatewayEnv } from './support/admin-harness';
import {
  ROUTE_CATALOG_PROVIDER,
  ROUTE_COOLDOWN_FIRST_MS,
  ROUTE_COOLDOWN_REPEAT_MS,
  ROUTE_COOLDOWN_SECOND_MS,
  ROUTE_COOLDOWN_STEPS_MS,
  ModelRouteValidationError,
  createRoute,
  deleteRoute,
  findRouteByPublicModelId,
  getRoute,
  listEnabledRoutes,
  listRouteTargetStates,
  listRoutes,
  normalizePublicModelId,
  normalizeSystemPrompt,
  previewRoute,
  previewRoutePools,
  recordRouteFailure,
  recordRouteSuccess,
  requireRouteProtocol,
  resetRouteState,
  routeCooldownForFailures,
  selectRouteTargets,
  updateRoute,
} from '@/lib/model-routes';
import type {
  ListRoutesOptions,
  ModelRouteInput,
  ModelRoutePublic,
  RouteExclusionReason,
  RouteOutcome,
  RouteOutcomeInput,
  RoutePreview,
  RouteSelection,
  RouteSelectionOptions,
  RouteTargetExclusion,
  RouteTargetInput,
  RouteTargetPublic,
  RouteTargetState,
  RoutingStrategy,
} from '@/lib/model-routes';
import { findModelByModelId, modelsForTier, setTierGrant } from '@/lib/model-catalog';
import { createProvider } from '@/lib/providers';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

function read(relative: string): string {
  return readFileSync(join(SRC, relative), 'utf8');
}

/** Read a file by its path from the repository root (the debt register lives there). */
function readFromRoot(relative: string): string {
  return readFileSync(join(REPO_ROOT, relative), 'utf8');
}

/** Every `.ts`/`.tsx` file under a console-owned source directory. */
function sourceFiles(relativeDir: string): string[] {
  const root = join(SRC, relativeDir);
  const files: string[] = [];
  for (const entry of readdirSync(root)) {
    const full = join(root, entry);
    if (statSync(full).isDirectory()) {
      files.push(...sourceFiles(join(relativeDir, entry).replace(/\\/g, '/')));
    } else if (/\.tsx?$/.test(entry)) {
      files.push(join(relativeDir, entry).replace(/\\/g, '/'));
    }
  }
  return files;
}

const COMPONENT_FILES = [...sourceFiles('components')];
const PAGE_FILES = [
  'app/layout.tsx',
  'app/page.tsx',
  ...sourceFiles('app/login'),
  ...sourceFiles('app/console'),
];

describe('console file inventory', () => {
  it('has a page for every route in the specification', () => {
    for (const page of [
      'app/page.tsx',
      'app/login/page.tsx',
      'app/login/LoginForm.tsx',
      'app/layout.tsx',
      'app/globals.css',
      'app/console/layout.tsx',
      'app/console/page.tsx',
      'app/console/keys/page.tsx',
      'app/console/providers/page.tsx',
      'app/console/logs/page.tsx',
      'app/console/settings/page.tsx',
    ]) {
      expect(() => read(page)).not.toThrow();
    }
  });

  it('ships the full UI kit required by the work package', () => {
    for (const primitive of [
      'Button',
      'Card',
      'Input',
      'Label',
      'Select',
      'Switch',
      'Badge',
      'Table',
      'Modal',
      'Toast',
      'Tabs',
      'EmptyState',
      'Spinner',
    ]) {
      const source = read(`components/ui/${primitive}.tsx`);
      expect(source.length).toBeGreaterThan(200);
    }
    const barrel = read('components/ui/index.ts');
    for (const name of [
      'Button',
      'Card',
      'Input',
      'Label',
      'Select',
      'Switch',
      'Badge',
      'Table',
      'Modal',
      'ToastProvider',
      'Tabs',
      'EmptyState',
      'Spinner',
    ]) {
      expect(barrel).toMatch(new RegExp(`\\b${name}\\b`));
    }
  });

  it('keeps its own copy of the API contract types', () => {
    const types = read('components/console/types.ts');
    for (const shape of [
      'ApiKeyPublic',
      'ProviderPublic',
      'StatsPayload',
      'RequestLogPublic',
      'ProviderTestResult',
      'LogFilters',
    ]) {
      expect(types).toMatch(new RegExp(`export interface ${shape}\\b`));
    }
    // C7 errorRate is a rounded fraction; C8 rows carry `stream` and `error`.
    expect(types).toContain('errorRate: number');
    expect(types).toContain('nextCursor');
  });
});

describe('module boundaries', () => {
  it('never imports src/lib from a console component or page', () => {
    const offenders = [...COMPONENT_FILES, ...PAGE_FILES].filter((file) => {
      const source = read(file);
      return /from\s+['"](@\/lib|\.\.\/.*lib|src\/lib)/.test(source);
    });
    expect(offenders).toEqual([]);
  });

  it('reaches the backend only through /api/admin/**', () => {
    const api = readConsoleClientSource();
    expect(api).toContain("ADMIN_API_BASE = '/api/admin'");
    const fetchers = [...COMPONENT_FILES, ...PAGE_FILES].filter((file) => /\bfetch\(/.test(read(file)));
    // One fetch call site for the whole console: the typed client's transport.
    expect(fetchers).toEqual(['components/console/api/transport.ts']);
  });

  it('keeps every admin call same-origin, uncached and cookie-bearing', () => {
    const api = readConsoleClientSource();
    expect(api).toContain("credentials: 'same-origin'");
    expect(api).toContain("cache: 'no-store'");
  });

  it('uses no chart library (inline SVG only)', () => {
    for (const file of COMPONENT_FILES) {
      const source = read(file);
      expect(source).not.toMatch(/from\s+['"](recharts|chart\.js|react-chartjs-2|d3|victory|@visx|apexcharts)/);
    }
  });

  it('has no hard-coded Chinese copy, and no locale-dependent formatting', () => {
    const offenders: string[] = [];
    for (const file of [...COMPONENT_FILES, ...PAGE_FILES, 'app/globals.css']) {
      const source = read(file);
      if (/[\u4e00-\u9fff]/.test(source)) offenders.push(`${file}: CJK text`);
      // `toLocaleString` would render differently per machine and break hydration.
      // (A bare mention in a comment has no leading dot, so it does not match.)
      if (/\.toLocale(String|DateString|TimeString)\(/.test(source)) {
        offenders.push(`${file}: locale call`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('/login', () => {
  const page = read('app/login/page.tsx');
  const form = read('app/login/LoginForm.tsx');

  it('sanitises ?next= on the server before it reaches the client', () => {
    expect(page).toContain('sanitizeNextPath');
    expect(page).toMatch(/<LoginForm nextPath=\{nextPath\}/);
  });

  it('renders the same form component the console dialog uses', () => {
    expect(form).toContain('<AuthForm');
    expect(read('components/auth/LoginModal.tsx')).toContain('<AuthForm');
    // The credentials go through the C-AUTH-WIRE client, captcha included.
    expect(read('components/auth/auth-submit.ts')).toContain("from '@/components/console/api'");
  });

  it('sends the account to the sanitised target after a successful sign-in', () => {
    expect(form).toContain('router.replace(nextPath)');
    expect(form).toContain('router.refresh()');
    // No C3-only password POST survives: the page signs in with username+password.
    expect(form).not.toContain('signIn(');
  });

  it('shows failures inline instead of an alert dialog', () => {
    expect(form).not.toMatch(/\bwindow\.alert\b/);
    expect(read('components/auth/AuthForm.tsx')).toMatch(/role="alert"/);
    // Every control is bound to its message through the kit's `Field`.
    expect(read('components/auth/AuthForm.tsx')).toContain('aria-describedby={describedBy}');
  });

  it('never echoes the typed password back into a message', () => {
    const auth = read('components/auth/AuthForm.tsx');
    expect(auth).not.toMatch(/setErrors?\([^)]*password\b/);
    expect(auth).toContain("password: ''");
    const submit = read('components/auth/auth-submit.ts');
    // Only the policy/a field message is surfaced - never the value itself.
    expect(submit).not.toContain('input.password');
  });

  it('explains an expired session instead of pretending the visitor is new', () => {
    expect(page).toContain('hasSessionCookieShape');
    expect(page).toContain('sessionExpiredHint');
  });

  it('is guest first: the console shell no longer redirects anywhere', () => {
    const layout = read('app/console/layout.tsx');
    expect(layout).toContain('<AuthProvider>');
    expect(layout).toContain('<AuthGuard>');
    expect(layout).not.toContain('requireSession');
    expect(layout).not.toContain('redirect(');

    const guard = read('components/console/AuthGuard.tsx');
    expect(guard).toContain('useAuth()');
    expect(guard).toContain('<GuestMask');
    expect(guard).toContain('<AdminRequiredMask');
    expect(guard).not.toContain('getSession(');
    expect(guard).not.toContain("router.replace(");
    // A guest never mounts the panels: the mask is returned before `children`.
    expect(guard).toMatch(/if \(isGuest\) \{[\s\S]*?<GuestMask[\s\S]*?\n  \}/);
  });
});

describe('/console overview', () => {
  const panel = read('components/console/OverviewPanel.tsx');
  const chart = read('components/console/UsageChart.tsx');

  it('renders exactly four KPI cards', () => {
    const cards = panel.match(/<StatCard\b/g) ?? [];
    expect(cards).toHaveLength(4);
    for (const label of ['Requests', 'Error rate', 'Avg latency', 'Tokens']) {
      expect(panel).toContain(`label="${label}"`);
    }
  });

  it('loads C7 statistics and C8 recent requests', () => {
    expect(panel).toContain('getStats(');
    expect(panel).toContain('listLogs(');
    expect(panel).toContain('<LogTable');
    expect(panel).toContain('STATS_RANGES');
  });

  it('draws the usage chart as inline SVG, not an image or a canvas', () => {
    expect(chart).toContain('<svg');
    expect(chart).toContain('role="img"');
    expect(chart).toContain('buildSeriesGeometry');
    expect(chart).not.toContain('<canvas');
    expect(chart).not.toContain('<img');
  });

  it('never stretches an SVG that carries text, because that squashes the glyphs', () => {
    // `preserveAspectRatio="none"` scales x and y by different factors, and SVG has no
    // "non-scaling-text" to opt out - so an axis label inside such a viewBox is distorted
    // by however far the box has moved away from the design ratio. `<textarea>` matches
    // `<text` too, hence the word boundary.
    const offenders = COMPONENT_FILES.filter((file) => {
      const source = read(file);
      return /<text[\s>]/.test(source) && source.includes('preserveAspectRatio="none"');
    });
    expect(offenders).toEqual([]);
  });

  it('measures the usage chart box so the viewBox matches the rendered pixels', () => {
    // The measurement only stays stable while both box dimensions come from CSS, so this
    // asserts the invariant instead of the current spelling: `w-full` follows the card and
    // a fixed `h-<n>` pins the height. An `auto` or percentage height would feed the
    // viewBox back into the measurement and oscillate.
    expect(chart).toContain('useElementSize(');
    const svgClassName = /<svg[\s\S]*?className="([^"]*)"/.exec(chart)?.[1] ?? '';
    expect(svgClassName).toContain('w-full');
    expect(svgClassName).toMatch(/\bh-\d+\b/);
    expect(svgClassName).not.toMatch(/\bh-(?:auto|full|screen)\b/);
    expect(chart).not.toContain('preserveAspectRatio');
  });
});

describe('/console/keys', () => {
  const panel = read('components/console/KeysPanel.tsx');

  it('creates, lists and revokes through C5', () => {
    expect(panel).toContain('createKey(');
    expect(panel).toContain('listKeys');
    expect(panel).toContain('revokeKey(');
  });

  it('reveals the plaintext once in a copy dialog and never in the list', () => {
    expect(panel).toContain('<CopyButton');
    expect(panel).toContain('created.key');
    expect(panel).toContain('This is the only time the full key is displayed');
    // The list renders the prefix with an ellipsis; `row.key` must not exist.
    expect(panel).toContain('{row.keyPrefix}…');
    expect(panel).not.toMatch(/row\.key\b/);
  });

  it('asks for confirmation before revoking', () => {
    expect(panel).toContain('<ConfirmDialog');
    expect(panel).toContain('destructive');
  });
});

describe('/console/providers', () => {
  const panel = read('components/console/ProvidersPanel.tsx');
  const api = readConsoleClientSource();

  it('supports create, update and delete through C6', () => {
    expect(panel).toContain('createProvider(');
    expect(panel).toContain('updateProvider(');
    expect(panel).toContain('deleteProvider(');
  });

  it('toggles enabled with a switch bound to PATCH', () => {
    expect(panel).toContain('<Switch');
    expect(panel).toContain('updateProvider(provider.id, { enabled })');
    expect(panel).toContain('onCheckedChange');
  });

  it('tests connectivity against /api/admin/providers/[id]/test', () => {
    expect(panel).toContain('testProvider(');
    expect(api).toContain('`/providers/${encodeURIComponent(id)}/test`');
    expect(api).toContain("method: 'POST'");
  });

  it('shows the masked key only and lets an edit keep the stored one', () => {
    // The form moved to its own component when the key pool arrived (an edit keeps the
    // stored key by omission, and hides the field entirely once the pool holds a key).
    const dialog = read('components/console/providers/ProviderFormDialog.tsx');
    expect(panel).toContain('provider.maskedKey');
    expect(dialog).toContain('Leave the API key blank');
    expect(panel).not.toMatch(/provider\.apiKey\b/);
    expect(dialog).not.toMatch(/provider\.apiKey\b/);
  });
});

describe('/console/logs', () => {
  const panel = read('components/console/LogsPanel.tsx');
  const api = readConsoleClientSource();

  it('filters by status and model', () => {
    expect(panel).toContain('STATUS_FILTER_OPTIONS');
    expect(panel).toContain('setStatus');
    expect(panel).toContain('normalizeModelFilter');
    expect(panel).toContain('modelInput');
  });

  it('loads more with the cursor the previous page returned', () => {
    expect(panel).toContain('nextCursor');
    expect(panel).toContain('Load more');
    expect(panel).toContain('mergeLogPages');
    expect(api).toContain('buildLogsQuery(input)');
  });

  it('debounces the model filter instead of firing per keystroke', () => {
    expect(panel).toMatch(/MODEL_DEBOUNCE_MS\s*=\s*\d+/);
    expect(panel).toContain('setTimeout');
  });
});

describe('/console/settings', () => {
  const panel = read('components/console/SettingsPanel.tsx');

  it('is read-only: it lists keys and providers and mutates nothing', () => {
    expect(panel).toContain('listKeys');
    expect(panel).toContain('listProviders');
    for (const mutation of ['createKey', 'revokeKey', 'createProvider', 'updateProvider', 'deleteProvider']) {
      expect(panel).not.toContain(`${mutation}(`);
    }
    expect(panel).not.toContain('useAsyncAction');
    expect(panel).toContain('Read-only');
  });

  it('documents C1 variable names without exposing a single value', () => {
    for (const name of ['ADMIN_PASSWORD', 'SESSION_SECRET', 'ENCRYPTION_KEY', 'DATABASE_PATH']) {
      expect(panel).toContain(name);
    }
    expect(panel).toContain("display: 'hidden'");
  });

  it('never renders a secret read from the environment', () => {
    expect(panel).not.toContain('process.env');
  });
});

/* -------------------------------------------------------------------------- */
/* WP refactor-split - the two module paths and their export surface          */
/* -------------------------------------------------------------------------- */

/**
 * The split had one job: turn two files that were over `MAX_FILE_LINES` into directories
 * without moving a single name out of either module's public surface.
 *
 * These checks live next to the console's other "module boundaries" evidence because that
 * is what they are: a static map of which file may import which, plus a frozen list of the
 * names callers are allowed to see. The behavioural half of the same acceptance criterion -
 * five blocks that must still act as one module - is the second block, and it touches the
 * gateway only through `@/lib/model-routes`.
 */

const MODEL_ROUTES_DIR = 'lib/model-routes';
const CONSOLE_API_DIR = 'components/console/api';

/** Directory listing that follows the sources, so a new sibling module is never invisible. */
function directoryFiles(relativeDir: string): string[] {
  return readdirSync(join(SRC, relativeDir))
    .filter((entry) => entry.endsWith('.ts'))
    .sort()
    .map((entry) => `${relativeDir}/${entry}`);
}

/** Lines as an editor counts them: a trailing newline does not open another line. */
function lineCount(relative: string): number {
  return read(relative).replace(/\r?\n$/, '').split(/\r?\n/).length;
}

/** The file with comments and every `export … from '…'` statement removed. */
function withoutReExports(relative: string): string {
  return read(relative)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '')
    .replace(/export\s+type\s*\{[^}]*\}\s*from\s*['"][^'"]+['"];?/g, '')
    .replace(/export\s*\{[^}]*\}\s*from\s*['"][^'"]+['"];?/g, '')
    .replace(/export\s*\*\s*from\s*['"][^'"]+['"];?/g, '')
    .trim();
}

/** Top-level names a module declares, i.e. what a barrel could re-export from it. */
function declaredNames(relative: string): string[] {
  const pattern = /^export (?:async function|function|const|class|interface|type|enum) ([\w$]+)/gm;
  return [...read(relative).matchAll(pattern)].map((match) => match[1] as string);
}

/** Every source file the app ships; the import graph is built from these and nothing else. */
const SOURCE_GRAPH_FILES = [
  ...sourceFiles('shared'),
  ...sourceFiles('lib'),
  ...sourceFiles('components'),
  ...sourceFiles('app'),
  // The i18n tree is part of the shipped source: without it the "no caller reaches a
  // block file" rule and the acyclic-graph rule would silently skip every new file here.
  ...sourceFiles('i18n'),
].map((file) => file.replace(/\\/g, '/'));

const SOURCE_FILE_SET = new Set(SOURCE_GRAPH_FILES);

/** Import specifiers of one file: `from '…'` covers both value and type imports. */
function specifiersOf(relative: string): string[] {
  const pattern = /(?:from|import)\s+['"]([^'"]+)['"]/g;
  return [...read(relative).matchAll(pattern)].map((match) => match[1] as string);
}

function tryFile(relative: string): string | null {
  for (const candidate of [
    relative,
    `${relative}.ts`,
    `${relative}.tsx`,
    `${relative}/index.ts`,
    `${relative}/index.tsx`,
  ]) {
    if (SOURCE_FILE_SET.has(candidate)) return candidate;
  }
  return null;
}

/** Resolve one specifier to a file of the graph; `null` for a package or a miss. */
function resolveSpecifier(from: string, specifier: string): string | null {
  if (specifier.startsWith('@/')) return tryFile(specifier.slice(2));
  if (!specifier.startsWith('.')) return null;
  const base = from.slice(0, from.lastIndexOf('/'));
  const stack: string[] = [];
  for (const segment of `${base}/${specifier}`.split('/')) {
    if (segment === '..') stack.pop();
    else if (segment !== '.' && segment !== '') stack.push(segment);
  }
  return tryFile(stack.join('/'));
}

function importEdges(): Map<string, string[]> {
  const edges = new Map<string, string[]>();
  for (const file of SOURCE_GRAPH_FILES) {
    const targets: string[] = [];
    for (const specifier of specifiersOf(file)) {
      const target = resolveSpecifier(file, specifier);
      if (target !== null) targets.push(target);
    }
    edges.set(file, targets);
  }
  return edges;
}

/** Every import cycle in the graph, reported as `a -> b -> a`. */
function importCycles(edges: Map<string, string[]>): string[][] {
  const cycles: string[][] = [];
  const state = new Map<string, 'visiting' | 'done'>();
  const stack: string[] = [];
  const visit = (file: string): void => {
    state.set(file, 'visiting');
    stack.push(file);
    for (const next of edges.get(file) ?? []) {
      if (state.get(next) === 'visiting') cycles.push([...stack.slice(stack.indexOf(next)), next]);
      else if (state.get(next) === undefined) visit(next);
    }
    stack.pop();
    state.set(file, 'done');
  };
  for (const file of edges.keys()) if (state.get(file) === undefined) visit(file);
  return cycles;
}

/**
 * C-TRIVIAL-EXPORTS, runtime half: every value a caller could import from
 * `@/lib/model-routes` before the split (`listRoutes` … `routeCooldownForFailures`, the
 * constants and the two `ROUTING_STRATEGIES` helpers). Types are erased at runtime; they are
 * pinned by {@link CONTRACT_TYPES} plus `npm run typecheck`, which compiles every existing
 * call site of both modules.
 */
const MODEL_ROUTE_VALUES = [
  'ModelRouteValidationError',
  'ROUTE_PUBLIC_MODEL_ID_MAX_LENGTH',
  'ROUTE_DISPLAY_NAME_MAX_LENGTH',
  'ROUTE_DESCRIPTION_MAX_LENGTH',
  'ROUTE_SYSTEM_PROMPT_MAX_LENGTH',
  'ROUTE_UPSTREAM_MODEL_ID_MAX_LENGTH',
  'ROUTE_TARGETS_MIN',
  'ROUTE_TARGETS_MAX',
  'ROUTE_TARGET_WEIGHT_MIN',
  'ROUTE_TARGET_WEIGHT_MAX',
  'DEFAULT_ROUTE_TARGET_WEIGHT',
  'ROUTE_MAX_ATTEMPTS_MIN',
  'ROUTE_MAX_ATTEMPTS_MAX',
  'DEFAULT_ROUTE_MAX_ATTEMPTS',
  'normalizePublicModelId',
  'normalizeSystemPrompt',
  'requireRouteProtocol',
  'ROUTE_CATALOG_PROVIDER',
  'createRoute',
  'updateRoute',
  'deleteRoute',
  'ROUTE_COOLDOWN_FIRST_MS',
  'ROUTE_COOLDOWN_SECOND_MS',
  'ROUTE_COOLDOWN_REPEAT_MS',
  'ROUTE_COOLDOWN_STEPS_MS',
  'routeCooldownForFailures',
  'recordRouteOutcome',
  'recordRouteSuccess',
  'recordRouteFailure',
  'listRouteTargetStates',
  'resetRouteState',
  'listRoutes',
  'listEnabledRoutes',
  'getRoute',
  'findRouteByPublicModelId',
  'selectRouteTargets',
  'previewRoute',
  'previewRoutePools',
  'ROUTING_STRATEGIES',
  'isRoutingStrategy',
] as const;

/** The types the contract promises from `@/lib/model-routes`. */
const MODEL_ROUTE_TYPES = [
  'ModelRouteInput',
  'ModelRoutePublic',
  'RouteTargetInput',
  'RouteTargetPublic',
  'RoutingStrategy',
  'ListRoutesOptions',
  'RouteExclusionReason',
  'RouteTargetExclusion',
  'RouteSelection',
  'RouteSelectionOptions',
  'RoutePreview',
  'RouteTargetState',
  'RouteOutcome',
  'RouteOutcomeInput',
] as const;

/**
 * Every value `@/components/console/api` published before the split (admin / auth / me
 * scopes of that day). The 11 names after it are the additive scopes two later work
 * packages added - the split itself introduced no name of its own.
 */
const CONSOLE_API_VALUES = [
  'ADMIN_API_BASE',
  'AUTH_API_BASE',
  'ME_API_BASE',
  'SESSION_COOKIE_NAME',
  'SESSION_EXPIRED_MESSAGE',
  'ADMIN_REQUIRED_MESSAGE',
  'ApiError',
  'isUnauthorized',
  'isForbidden',
  'describeApiFailure',
  'isAbortError',
  'readErrorMessage',
  'parseJsonBody',
  'unwrapData',
  'unwrapList',
  'getSession',
  'signIn',
  'signOut',
  'listKeys',
  'createKey',
  'revokeKey',
  'listProviders',
  'createProvider',
  'updateProvider',
  'deleteProvider',
  'testProvider',
  'getStats',
  'listLogs',
  'listModels',
  'createModel',
  'updateModel',
  'setModelGrant',
  'syncModels',
  'getModelGrants',
  'listMyKeys',
  'createMyKey',
  'revokeMyKey',
  'fetchAuthState',
  'fetchCaptcha',
  'login',
  'register',
  'logout',
  'changePassword',
  'buildUsersQuery',
  'listUsers',
  'createUser',
  'getUser',
  'updateUser',
  'deleteUser',
  'resetUserPassword',
  'revokeUserSession',
  'getSettings',
  'updateSettings',
] as const;

const CONSOLE_API_ADDED_LATER = [
  // Request forensics (`/api/admin/traces/**`, `/api/admin/logs/{id}/trace`),
  // src/components/console/api/trace.ts. Spec C-TRACE §7.
  'eraseTrace',
  'getLogTrace',
  'getTrace',
  'getTraceBodies',
  'getTraceStats',
  'listTraces',
  'revealTraceBody',
  // Graph workflows (`/api/me/graphs/**`, `/api/admin/graphs/**`,
  // src/components/console/api/graph.ts). Spec GW §6.
  'adoptTemplate',
  'applyPlanJob',
  'createMyGraph',
  'deleteMyGraph',
  'exportMyGraph',
  'getGraphSettings',
  'getGraphStats',
  'getMyGraph',
  'getPlanJob',
  'getRunTimeline',
  'importMyGraph',
  'listAdminGraphs',
  'listMyGraphs',
  'listMyRevisions',
  'listMyRuns',
  'listMyTriggers',
  'listTemplates',
  'planMyGraph',
  'revertMyGraph',
  'saveGraphSettings',
  'saveMyTriggers',
  'setAdminGraphState',
  'setMyGraphState',
  'simulateMyGraph',
  'updateMyGraph',
  'validateMyGraph',
  // Platform skill library (`/api/me/skills/**`, `/api/admin/skills/**`,
  // src/components/console/api/skills.ts).
  'applySkillImport',
  'cancelSkillImport',
  'clearAdminSkillFlag',
  'clearMySkillFlag',
  'createAdminSkill',
  'createMySkill',
  'createSkillImport',
  'deleteAdminSkill',
  'deleteAdminSkillFile',
  'deleteMySkill',
  'deleteMySkillFile',
  'dryRunSkillSelection',
  'exportAdminSkills',
  'exportMySkills',
  'getAdminSkill',
  'getMySkill',
  'getSkillImport',
  'getSkillSettings',
  'getSkillStats',
  'importAdminSkills',
  'importMySkills',
  'listAdminSkillRevisions',
  'listAdminSkillShares',
  'listAdminSkills',
  'listMySkillImports',
  'listMySkillRevisions',
  'listMySkillShares',
  'listMySkills',
  'listSkillOffers',
  'mintAdminSkillShare',
  'mintMySkillShare',
  'offerMySkill',
  'promoteGeneToSkill',
  'putAdminSkillFile',
  'putMySkillFile',
  'putSkillSettings',
  'rateAdminSkill',
  'rateMySkill',
  'resolveSkillOffer',
  'restoreAdminSkillRevision',
  'restoreMySkillRevision',
  'revokeAdminSkillShare',
  'SKILL_FEEDBACK_VERDICTS',
  'revokeMySkillShare',
  'setAdminSkillEnabled',
  'setAdminSkillPinned',
  'setAdminSkillState',
  'setMySkillEnabled',
  'setMySkillPinned',
  'setMySkillState',
  'updateAdminSkill',
  'updateMySkill',
  'uploadSkillFile',
  // Member "RSI Evolution" console (`/api/me/agent/**`, src/components/console/api/agent.ts).
  'createAgentGene',
  'createAgentMemory',
  'deleteAgentGene',
  'deleteAgentMemory',
  'eraseAgentData',
  'exportAgentData',
  'exportAgentGenes',
  'exportAgentMemories',
  'getAgentGene',
  'getAgentInbox',
  'getAgentInboxCount',
  'getAgentMemory',
  'getAgentOverview',
  'getAgentPrefs',
  'importAgentGenes',
  'importAgentMemories',
  'listAgentGenes',
  'listAgentMemories',
  'listAgentRuns',
  'listGeneRevisions',
  'patchAgentPrefs',
  'previewAgentInjection',
  'rateAgentAdvice',
  'resolveInboxItem',
  'restoreGeneRevision',
  'sendGeneFeedback',
  'setAgentGeneStatus',
  'updateAgentGene',
  'updateAgentMemory',
  // Intelligence console (`/api/admin/agent/**`).
  'getAgentConfig',
  'getAgentEffect',
  'getAgentStats',
  'getAgentTiers',
  'getAgentUser',
  'getBreaker',
  'listAgentProbes',
  'getFastModelOptions',
  'listAdminAgentRuns',
  'listAgentModels',
  'listAgentUsers',
  'patchAgentConfig',
  'patchAgentModels',
  'purgeAgentUser',
  'putAgentModel',
  'putAgentTier',
  'resetBreaker',
  'runAgentProbe',
  'revealAgentUserContent',
  'setAgentUserDisabled',
  'testFastModel',
  // Organization guidance (`/api/admin/agent/guidance/**`, `/api/me/agent/guidance`).
  'createGuidance',
  'deleteGuidance',
  'dryRunGuidance',
  'exportGuidance',
  'getGuidanceList',
  'getMemberGuidance',
  'importGuidance',
  'updateGuidance',
  // Capability awareness (`/api/admin/agent/capability/**`).
  'fetchCapabilitySnapshot',
  'runCapabilityChain',
  'runCapabilityDryRun',
  'listSkillInstallations',
  'createSkillInstallation',
  'getSkillInstallation',
  'revokeSkillInstallation',
  'listModelRoutes',
  'getModelRoute',
  'createModelRoute',
  'updateModelRoute',
  'deleteModelRoute',
  'previewModelRoute',
  'getMyUsage',
  'getMyLogs',
  'getMyModels',
  'listMySessions',
  'revokeMySession',
  // Provider key pool (src/components/console/api/credentials.ts).
  'buildCredentialsQuery',
  'listCredentials',
  'getCredential',
  'createCredential',
  'updateCredential',
  'deleteCredential',
  'restoreCredentials',
  'testCredential',
  'bulkCredentials',
  'importCredentials',
  // Pool operations (api/credential-ops.ts) and the file / keepalive transport.
  'exportCredentialsCsv',
  'getCredentialUsage',
  'isScopeChanged',
  'listCredentialEvents',
  'listCredentialIds',
  'normalizeUsage',
  'parseContentDispositionFilename',
  'requestBlob',
  'runPatrol',
  // Alerting (api/alerts.ts): the webhook config and its test send.
  'deleteWebhook',
  'exportCredentialEventsCsv',
  'getWebhook',
  'putWebhook',
  'testWebhook',
  // Airport egress (src/components/console/api/airports.ts, C-EGRESS).
  'buildAirportsQuery',
  'buildNodesQuery',
  'listAirports',
  'getAirport',
  'createAirport',
  'updateAirport',
  'deleteAirport',
  'syncAirport',
  'listSyncRuns',
  'listAirportNodes',
  'listAirportNodeIds',
  'getAirportNode',
  'createAirportNode',
  'updateAirportNode',
  'deleteAirportNode',
  'testAirportNode',
  'testAirport',
  'bulkAirportNodes',
  'getEgressStatus',
  'restartEgressCore',
  'getProviderEgress',
  'putProviderEgress',
  'previewEgress',
  // Media plane, client scope (`/api/v1`) and the member Studio (api/media.ts).
  'CAPABILITY_API_BASE',
  'cancelMediaJob',
  'deleteMyMediaAsset',
  'generateMediaImages',
  'getMediaJob',
  'ingestMediaAsset',
  'listMediaCapabilities',
  'listMyMediaAssets',
  'listMyMediaJobs',
  'searchMedia',
  'submitMediaVideo',
  'synthesizeMediaSpeech',
  // Media plane, admin scope (api/capability.ts and api/capability-media.ts): the capability
  // console's typed client.
  'addCapabilityCredentials',
  'bulkCapabilityCredentials',
  'cancelCapabilityJob',
  'createCapabilityProvider',
  'deleteAdminMediaAsset',
  'deleteCapabilityCredential',
  'deleteCapabilityProvider',
  'deleteCapabilityQuota',
  'getCapabilityGrants',
  'getCapabilityProvider',
  'getCapabilityProviderEgress',
  'listAdminMediaAssets',
  'listCapabilities',
  'listCapabilityActivity',
  'listCapabilityCredentials',
  'listCapabilityEvents',
  'listCapabilityJobs',
  'listCapabilityPresets',
  'listCapabilityProviders',
  'listCapabilityQuotas',
  'liveTestCapabilityProvider',
  'mediaAssetUrl',
  'probeCapabilityProvider',
  'purgeAdminMediaAssets',
  'putCapabilityGrants',
  'putCapabilityProviderEgress',
  'putCapabilityQuota',
  'testCapabilityCredential',
  'updateCapability',
  'updateCapabilityCredential',
  'updateCapabilityProvider',
  // Subscription and billing (api/billing*.ts): member client, administrator client, vocabularies.
  'ADMIN_BILLING_MAX_LIMIT',
  'ADMIN_BILLING_PAGE_SIZE',
  'BILLING_EVENT_KINDS',
  'ORDER_DELIVERIES',
  'adminOrdersExportUrl',
  'adminSubscriptionsExportUrl',
  'MODEL_TIERS',
  'MY_ORDERS_PAGE_SIZE',
  'ORDER_STATUSES',
  'PAY_TYPES',
  'PLAN_IDS',
  'TERMINAL_ORDER_STATUSES',
  'buildAdminEventsQuery',
  'buildAdminOrdersQuery',
  'buildAdminSubscriptionsQuery',
  'buildMyOrdersQuery',
  'buildQuoteQuery',
  'cancelMyOrder',
  'cancelMySubscription',
  'createMyOrder',
  'getAdminOrder',
  'getAdminSubscription',
  'getBillingConfig',
  'getBillingOverview',
  'getMyOrder',
  'getMySubscription',
  'getSubscriptionQuote',
  'grantSubscription',
  'listAdminOrders',
  'listAdminPlans',
  'listAdminSubscriptions',
  'listBillingEvents',
  'listMyOrders',
  'listPlanCards',
  'markAdminOrderRefunded',
  'mockPayOrder',
  'requeryAdminOrder',
  'revokeAdminSubscription',
  'testBillingConnection',
  'updateAdminPlan',
  'updateAdminSubscription',
  'updateBillingConfig',
] as const;

/** The types the contract promises from `@/components/console/api`. */
const CONSOLE_API_TYPES = ['ApiErrorKind', 'ParsedBody', 'AdminRequestOptions', 'MyLogsQuery'];

/**
 * Compile-time probe: every name below must still be importable *as a type* from the module
 * path. `npm run typecheck` proves it; the assertions in the test only keep the names live.
 */
type ContractTypes = {
  input: ModelRouteInput;
  route: ModelRoutePublic;
  targetInput: RouteTargetInput;
  target: RouteTargetPublic;
  strategy: RoutingStrategy;
  listOptions: ListRoutesOptions;
  reason: RouteExclusionReason;
  exclusion: RouteTargetExclusion;
  selection: RouteSelection;
  selectionOptions: RouteSelectionOptions;
  preview: RoutePreview;
  state: RouteTargetState;
  outcome: RouteOutcome;
  outcomeInput: RouteOutcomeInput;
};
type ContractKeys = keyof ContractTypes;

const CONTRACT_TYPES: readonly ContractKeys[] = [
  'input',
  'route',
  'targetInput',
  'target',
  'strategy',
  'listOptions',
  'reason',
  'exclusion',
  'selection',
  'selectionOptions',
  'preview',
  'state',
  'outcome',
  'outcomeInput',
];

describe('refactor-split: both files became directories behind the same module path', () => {
  it('removes the two over-long files and puts a barrel at each module path', () => {
    expect(existsSync(join(SRC, 'lib/model-routes.ts'))).toBe(false);
    expect(existsSync(join(SRC, 'components/console/api.ts'))).toBe(false);
    expect(directoryFiles(MODEL_ROUTES_DIR)).toContain(`${MODEL_ROUTES_DIR}/index.ts`);
    expect(directoryFiles(CONSOLE_API_DIR)).toContain(`${CONSOLE_API_DIR}/index.ts`);
  });

  it('keeps the block split the specification asked for, one file per responsibility', () => {
    // Model routes: CRUD, validation/normalisation, selection strategy, cooldown state.
    for (const block of ['crud', 'repository', 'selection', 'state', 'validation']) {
      expect(directoryFiles(MODEL_ROUTES_DIR)).toContain(`${MODEL_ROUTES_DIR}/${block}.ts`);
    }
    // Console client: the four scopes, plus the one transport every scope shares.
    for (const scope of ['admin', 'auth', 'me', 'routes', 'credentials']) {
      expect(directoryFiles(CONSOLE_API_DIR)).toContain(`${CONSOLE_API_DIR}/${scope}.ts`);
    }
    expect(directoryFiles(CONSOLE_API_DIR)).toContain(`${CONSOLE_API_DIR}/transport.ts`);
  });

  it('keeps every new file under the hard ceiling and registers the one above the target', () => {
    const counts = [...directoryFiles(MODEL_ROUTES_DIR), ...directoryFiles(CONSOLE_API_DIR)].map(
      (file) => ({ file, lines: lineCount(file) }),
    );
    // MAX_FILE_LINES = 1000, the rule the split exists for: nothing may break it.
    expect(counts.filter((entry) => entry.lines > 1000).map((entry) => entry.file)).toEqual([]);
    // The advisory target is 400 lines. A file above it is only acceptable while the debt
    // register names it, so code and register cannot drift apart.
    const register = readFromRoot('.claude-index/config.md');
    for (const entry of counts.filter((item) => item.lines > 400)) {
      const base = entry.file.slice(entry.file.lastIndexOf('/') + 1);
      expect(register).toContain(`\`${base}\``);
    }
  });

  it('registers both disposed files and the threshold conclusion in the index config', () => {
    const register = readFromRoot('.claude-index/config.md');
    expect(register).toContain('MAX_FILE_LINES: 1000');
    expect(register).toContain('src/lib/model-routes.ts');
    expect(register).toContain('src/components/console/api.ts');
    expect(register).toMatch(/处置|拆分/);
    // The threshold itself was not widened as a shortcut.
    expect(register).toMatch(/不调整|未调整/);
    expect(register).toContain('src/lib/model-routes/');
    expect(register).toContain('src/components/console/api/');
  });

  it('leaves both barrels as pure re-exports, so they carry no logic', () => {
    for (const barrel of [`${MODEL_ROUTES_DIR}/index.ts`, `${CONSOLE_API_DIR}/index.ts`]) {
      // Strip the re-export statements: nothing but comments may remain.
      expect(withoutReExports(barrel)).toBe('');
      expect(read(barrel)).not.toMatch(/^\s*import\b/m);
      expect(read(barrel)).not.toContain('fetch(');
    }
  });

  it('still resolves both module paths with every value the contract names', async () => {
    const routes = (await import('@/lib/model-routes')) as Record<string, unknown>;
    for (const name of MODEL_ROUTE_VALUES) expect(routes[name]).not.toBeUndefined();
    const api = (await import('@/components/console/api')) as Record<string, unknown>;
    for (const name of [...CONSOLE_API_VALUES, ...CONSOLE_API_ADDED_LATER]) {
      expect(api[name]).not.toBeUndefined();
    }
    // Every function is still a function, not a stub someone forgot to re-export.
    for (const name of ['listRoutes', 'selectRouteTargets', 'previewRoutePools', 'createRoute']) {
      expect(typeof routes[name]).toBe('function');
    }
    for (const name of ['getSession', 'listModelRoutes', 'getMyModels', 'unwrapData']) {
      expect(typeof api[name]).toBe('function');
    }
  });

  it('publishes exactly that surface: nothing was lost, nothing was invented', async () => {
    const routes = (await import('@/lib/model-routes')) as Record<string, unknown>;
    expect(Object.keys(routes).sort()).toEqual([...MODEL_ROUTE_VALUES].sort());
    const api = (await import('@/components/console/api')) as Record<string, unknown>;
    const expected = [...CONSOLE_API_VALUES, ...CONSOLE_API_ADDED_LATER].sort();
    expect(Object.keys(api).sort()).toEqual(expected);
  });

  it('keeps the published constants at their documented values', async () => {
    const routes = (await import('@/lib/model-routes')) as Record<string, unknown>;
    const api = (await import('@/components/console/api')) as Record<string, unknown>;
    expect(routes.ROUTE_CATALOG_PROVIDER).toBe('route');
    expect(routes.ROUTE_TARGETS_MIN).toBe(1);
    expect(routes.ROUTE_TARGETS_MAX).toBe(16);
    expect(routes.ROUTE_MAX_ATTEMPTS_MIN).toBe(1);
    expect(routes.ROUTE_MAX_ATTEMPTS_MAX).toBe(5);
    expect(routes.DEFAULT_ROUTE_MAX_ATTEMPTS).toBe(2);
    expect(routes.ROUTE_COOLDOWN_FIRST_MS).toBe(30_000);
    expect(routes.ROUTE_COOLDOWN_SECOND_MS).toBe(120_000);
    expect(routes.ROUTE_COOLDOWN_REPEAT_MS).toBe(300_000);
    expect(routes.ROUTE_COOLDOWN_STEPS_MS).toEqual([30_000, 120_000, 300_000]);
    expect([...(routes.ROUTING_STRATEGIES as readonly string[])]).toEqual([
      'failover',
      'round-robin',
      'weighted',
    ]);
    expect(api.ADMIN_API_BASE).toBe('/api/admin');
    expect(api.AUTH_API_BASE).toBe('/api/auth');
    expect(api.ME_API_BASE).toBe('/api/me');
    expect(api.SESSION_COOKIE_NAME).toBe('aragon_session');
    expect(api.SESSION_EXPIRED_MESSAGE).toBe('Your session has expired. Sign in again.');
  });

  it('still publishes every DTO the contract names', () => {
    expect(CONTRACT_TYPES.length).toBe(14);
    const routesBarrel = read(`${MODEL_ROUTES_DIR}/index.ts`);
    for (const name of MODEL_ROUTE_TYPES) expect(routesBarrel).toContain(name);
    const apiBarrel = read(`${CONSOLE_API_DIR}/index.ts`);
    for (const name of CONSOLE_API_TYPES) expect(apiBarrel).toContain(name);
  });

  it('re-exports only names a block module or the shared DTO module declares', () => {
    const routeNames = new Set([
      ...directoryFiles(MODEL_ROUTES_DIR)
        .filter((file) => !file.endsWith('/index.ts'))
        .flatMap(declaredNames),
      ...declaredNames('lib/types.ts'),
    ]);
    for (const name of MODEL_ROUTE_VALUES) expect(routeNames.has(name)).toBe(true);
    const apiNames = new Set([
      ...directoryFiles(CONSOLE_API_DIR)
        .filter((file) => !file.endsWith('/index.ts'))
        .flatMap(declaredNames),
      ...declaredNames('components/console/types.ts'),
    ]);
    for (const name of [...CONSOLE_API_VALUES, ...CONSOLE_API_ADDED_LATER]) {
      expect(apiNames.has(name)).toBe(true);
    }
  });

  it('keeps the module paths the only way in: no caller reaches a block file', () => {
    const offenders: string[] = [];
    for (const file of SOURCE_GRAPH_FILES) {
      for (const specifier of specifiersOf(file)) {
        if (specifier.startsWith('@/')) {
          if (specifier.startsWith('@/lib/model-routes/')) offenders.push(`${file} -> ${specifier}`);
          if (specifier.startsWith('@/components/console/api/')) {
            offenders.push(`${file} -> ${specifier}`);
          }
          continue;
        }
        if (!specifier.startsWith('.')) continue;
        const target = resolveSpecifier(file, specifier);
        if (target === null) continue;
        const reachesBlock =
          target.startsWith(`${MODEL_ROUTES_DIR}/`) || target.startsWith(`${CONSOLE_API_DIR}/`);
        const ownsBlock =
          file.startsWith(`${MODEL_ROUTES_DIR}/`) || file.startsWith(`${CONSOLE_API_DIR}/`);
        if (reachesBlock && !ownsBlock) offenders.push(`${file} -> ${target}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('leaves the whole source graph acyclic', () => {
    expect(importCycles(importEdges())).toEqual([]);
  });
});

/* -------------------------------------------------------------------------- */
/* WP refactor-split - the blocks still act as one module                     */
/* -------------------------------------------------------------------------- */

/**
 * Equivalence evidence for the split that static checks cannot give: the routing kernel is
 * driven end to end through the barrel only, so a block that lost a behaviour, a constant or
 * a hand-off fails here even though each file compiles on its own.
 *
 * Every case crosses at least two of the five blocks (validation -> crud -> repository ->
 * state -> selection) and two of them also cross into `model-catalog`, which is the module
 * the CRUD block hands routes to.
 */
describe('refactor-split: the five blocks still behave as one module', () => {
  const ANTHROPIC_PROVIDER = {
    name: 'Kernel Anthropic',
    protocol: 'anthropic' as const,
    baseUrl: 'https://kernel-anthropic.invalid/v1',
    apiKey: 'sk-ant-kernel-000000000000',
  };
  const OPENAI_PROVIDER = {
    name: 'Kernel OpenAI',
    protocol: 'openai' as const,
    baseUrl: 'https://kernel-openai.invalid/v1',
    apiKey: 'sk-oai-kernel-000000000000',
  };

  beforeEach(() => {
    prepareGatewayEnv();
  });

  /** One route with two Anthropic targets and one OpenAI target. */
  function seedPool(strategy: RoutingStrategy = 'failover'): ModelRoutePublic {
    const anthropic = createProvider(ANTHROPIC_PROVIDER);
    const openai = createProvider(OPENAI_PROVIDER);
    return createRoute({
      publicModelId: 'virtual-alpha',
      displayName: 'Virtual Alpha',
      description: 'one name, two upstream models',
      strategy,
      targets: [
        { providerId: anthropic.id, upstreamModelId: 'claude-sonnet-4' },
        { providerId: anthropic.id, upstreamModelId: 'claude-haiku' },
        { providerId: openai.id, upstreamModelId: 'gpt-4o' },
      ],
    });
  }

  it('reads a stored pool back through every lookup the contract names', () => {
    const route = seedPool();

    expect(listRoutes().map((entry) => entry.id)).toContain(route.id);
    expect(listEnabledRoutes().map((entry) => entry.id)).toContain(route.id);
    // Row id, public name and the case-insensitive lookup all land on the same route.
    expect(getRoute(route.id)?.publicModelId).toBe('virtual-alpha');
    expect(getRoute('virtual-alpha')?.id).toBe(route.id);
    expect(findRouteByPublicModelId('virtual-alpha')?.id).toBe(route.id);
    // The relay passes the client's name verbatim, so matching is exact and case-sensitive.
    expect(findRouteByPublicModelId('VIRTUAL-ALPHA')).toBeNull();
    expect(findRouteByPublicModelId('missing-route')).toBeNull();
    expect(getRoute(route.id)?.targets.map((target) => target.upstreamModelId)).toEqual([
      'claude-sonnet-4',
      'claude-haiku',
      'gpt-4o',
    ]);
    expect(getRoute(route.id)?.maxAttempts).toBe(2);

    // The edge is normalised once, by `validation`, before `crud` persists it.
    expect(normalizePublicModelId('  Virtual-Alpha  ')).toBe('Virtual-Alpha');
    expect(normalizeSystemPrompt('   ')).toBeNull();
    expect(requireRouteProtocol('openai')).toBe('openai');
    expect(() => requireRouteProtocol('ftp')).toThrow(ModelRouteValidationError);
    expect(() => createRoute({ publicModelId: 'virtual-alpha', targets: [] })).toThrow(
      ModelRouteValidationError,
    );
    expect(() =>
      createRoute({
        publicModelId: 'virtual-alpha',
        targets: [{ providerId: route.targets[0]!.providerId, upstreamModelId: 'x' }],
      }),
    ).toThrow(/already in use/);

    // A switched-off route behaves like one that never existed for the relay, while the
    // console keeps seeing it.
    updateRoute(route.id, { enabled: false });
    expect(findRouteByPublicModelId('virtual-alpha')).toBeNull();
    expect(findRouteByPublicModelId('virtual-alpha', { includeDisabled: true })?.id).toBe(route.id);
    expect(getRoute(route.id)?.enabled).toBe(false);
    expect(listEnabledRoutes().map((entry) => entry.id)).not.toContain(route.id);
  });

  it('keeps an edit that survives a save, and its failure history with it', () => {
    const route = seedPool();
    const now = Date.now();
    const first = route.targets[0]!;
    recordRouteFailure(route.id, first.id, now);

    const updated = updateRoute(route.id, {
      displayName: 'Virtual Alpha v2',
      systemPrompt: 'Answer in the member language.',
    });
    expect(updated?.displayName).toBe('Virtual Alpha v2');
    expect(updated?.systemPrompt).toBe('Answer in the member language.');
    // Same `(provider, upstream model)` pair, therefore the same target row and state.
    expect(updated?.targets[0]?.id).toBe(first.id);
    expect(listRouteTargetStates(route.id, now)[0]?.consecutiveFailures).toBe(1);
  });

  it('hands the route to the tier matrix exactly like the catalog does', () => {
    const route = seedPool();

    const entry = findModelByModelId('virtual-alpha');
    expect(entry?.provider).toBe(ROUTE_CATALOG_PROVIDER);
    expect(entry?.enabled).toBe(true);
    expect(modelsForTier('basic').map((model) => model.modelId)).toContain('virtual-alpha');

    setTierGrant('virtual-alpha', 'basic', false);
    expect(modelsForTier('basic').map((model) => model.modelId)).not.toContain('virtual-alpha');
    expect(modelsForTier('standard').map((model) => model.modelId)).toContain('virtual-alpha');

    // Deleting a route disables its catalog row instead of dropping the grants with it.
    expect(deleteRoute(route.id)).toBe(true);
    expect(deleteRoute(route.id)).toBe(false);
    expect(findModelByModelId('virtual-alpha')?.enabled).toBe(false);

    // A route created again comes back, and the closed grant stays closed.
    seedPool();
    expect(findModelByModelId('virtual-alpha')?.enabled).toBe(true);
    expect(modelsForTier('basic').map((model) => model.modelId)).not.toContain('virtual-alpha');
  });

  it('splits a pool by protocol and reports every mismatched target', () => {
    const route = seedPool();

    const anthropic = selectRouteTargets(route, 'anthropic', { now: Date.now() });
    expect(anthropic.candidates.map((target) => target.upstreamModelId)).toEqual([
      'claude-sonnet-4',
      'claude-haiku',
    ]);
    expect(anthropic.excluded.map((entry) => entry.reason)).toEqual(['protocol_mismatch']);
    expect(anthropic.excluded[0]?.upstreamModelId).toBe('gpt-4o');
    expect(anthropic.strategy).toBe('failover');
    // `states` is documented to be in `candidates` order.
    expect(anthropic.states.map((state) => state.targetId)).toEqual(
      anthropic.candidates.map((target) => target.id),
    );

    const openai = selectRouteTargets(route, 'openai', { now: Date.now() });
    expect(openai.candidates.map((target) => target.upstreamModelId)).toEqual(['gpt-4o']);
    expect(openai.excluded.map((entry) => entry.reason)).toEqual([
      'protocol_mismatch',
      'protocol_mismatch',
    ]);
  });

  it('counts failures, escalates the cooldown and moves the target to the tail', () => {
    const route = seedPool();
    const now = Date.now();
    const first = selectRouteTargets(route, 'anthropic', { now }).candidates[0]!;
    expect(first.upstreamModelId).toBe('claude-sonnet-4');

    const failure = recordRouteFailure(route.id, first.id, now);
    expect(failure?.consecutiveFailures).toBe(1);
    expect(failure?.cooldownUntil).toBe(now + ROUTE_COOLDOWN_FIRST_MS);
    expect(failure?.coolingDown).toBe(true);

    const after = selectRouteTargets(route, 'anthropic', { now: now + 1_000, advanceCursor: false });
    expect(after.candidates[0]?.upstreamModelId).toBe('claude-haiku');
    expect(after.candidates.at(-1)?.id).toBe(first.id);
    expect(after.states.at(-1)?.coolingDown).toBe(true);

    // The pure step table and the stateful one must agree.
    const secondFailure = recordRouteFailure(route.id, first.id, now + 1_000);
    expect(secondFailure?.consecutiveFailures).toBe(2);
    expect(secondFailure?.cooldownUntil).toBe(now + 1_000 + ROUTE_COOLDOWN_SECOND_MS);
    expect(routeCooldownForFailures(2)).toBe(ROUTE_COOLDOWN_SECOND_MS);
    const thirdFailure = recordRouteFailure(route.id, first.id, now + 2_000);
    expect(thirdFailure?.consecutiveFailures).toBe(3);
    expect(thirdFailure?.cooldownUntil).toBe(now + 2_000 + ROUTE_COOLDOWN_REPEAT_MS);
    expect(routeCooldownForFailures(3)).toBe(ROUTE_COOLDOWN_REPEAT_MS);
    expect(routeCooldownForFailures(0)).toBe(0);

    // A success clears both halves of the state.
    const recovered = recordRouteSuccess(route.id, first.id, now + 3_000);
    expect(recovered?.consecutiveFailures).toBe(0);
    expect(recovered?.cooldownUntil).toBeNull();
    expect(recovered?.coolingDown).toBe(false);
    expect(selectRouteTargets(route, 'anthropic', { now: now + 3_000 }).candidates[0]?.id).toBe(
      first.id,
    );
  });

  it('rotates a cursor when selecting and holds it still when previewing', () => {
    const route = seedPool('round-robin');
    const now = Date.now();

    const first = selectRouteTargets(route, 'anthropic', { now }).candidates[0]!;
    const second = selectRouteTargets(route, 'anthropic', { now }).candidates[0]!;
    expect(second.id).not.toBe(first.id);

    // A preview must not consume a turn: two previews in a row answer the same order.
    const previewOnce = previewRoute('virtual-alpha', 'anthropic', { now });
    const previewTwice = previewRoute('virtual-alpha', 'anthropic', { now });
    expect(previewOnce?.candidates.map((target) => target.id)).toEqual(
      previewTwice?.candidates.map((target) => target.id),
    );
    expect(previewOnce?.publicModelId).toBe('virtual-alpha');
    expect(previewRoute('missing-route', 'anthropic')).toBeNull();

    const pools = previewRoutePools('virtual-alpha', now);
    expect(pools?.route.id).toBe(route.id);
    expect(pools?.anthropic.candidates).toHaveLength(2);
    expect(pools?.openai.candidates).toHaveLength(1);
    expect(previewRoutePools('missing-route', now)).toBeNull();
  });

  it('resets the state a route accumulated, and nothing else', () => {
    const route = seedPool('round-robin');
    const now = Date.now();
    selectRouteTargets(route, 'anthropic', { now });
    recordRouteFailure(route.id, route.targets[0]!.id, now);
    expect(listRouteTargetStates(route.id, now)[0]?.consecutiveFailures).toBe(1);

    // One state row plus one cursor row.
    expect(resetRouteState('virtual-alpha')).toBe(2);
    const reset = listRouteTargetStates(route.id, now);
    expect(reset.every((state) => state.consecutiveFailures === 0)).toBe(true);
    expect(reset.every((state) => state.cooldownUntil === null)).toBe(true);
    // The route itself is untouched.
    expect(getRoute(route.id)?.targets).toHaveLength(3);
    expect(resetRouteState('missing-route')).toBe(0);

    // A corrupt/missing cursor starts a fresh deterministic cycle instead of throwing.
    expect(selectRouteTargets(route, 'anthropic', { now }).candidates).toHaveLength(2);
  });
});

/* -------------------------------------------------------------------------- */
/* WP refactor-split - the barrels hand out the bindings their blocks declare  */
/* -------------------------------------------------------------------------- */

/**
 * The one property a file-to-directory refactor can quietly lose: `index.ts` must
 * *re-export* what its blocks declare, never re-create it. A copy compiles and behaves the
 * same until somebody patches a block and wonders why the barrel disagrees.
 *
 * These loaders take the deep path on purpose - comparing binding to binding is the only way
 * to tell a re-export from a re-implementation. No shipped file may do it, which the
 * `keeps the module paths the only way in` case above proves for `src/**`.
 */
const MODEL_ROUTE_BLOCK_LOADERS: ReadonlyArray<readonly [string, () => Promise<unknown>]> = [
  ['validation', () => import('@/lib/model-routes/validation')],
  ['repository', () => import('@/lib/model-routes/repository')],
  ['crud', () => import('@/lib/model-routes/crud')],
  ['state', () => import('@/lib/model-routes/state')],
  ['selection', () => import('@/lib/model-routes/selection')],
];

const CONSOLE_API_BLOCK_LOADERS: ReadonlyArray<readonly [string, () => Promise<unknown>]> = [
  ['skill-install', () => import('@/components/console/api/skill-install')],
  // C-TRACE: the request-forensics client (spec §7).
  ['trace', () => import('@/components/console/api/trace')],
  ['transport', () => import('@/components/console/api/transport')],
  ['shapes', () => import('@/components/console/api/shapes')],
  ['admin', () => import('@/components/console/api/admin')],
  ['routes', () => import('@/components/console/api/routes')],
  ['credentials', () => import('@/components/console/api/credentials')],
  ['credential-ops', () => import('@/components/console/api/credential-ops')],
  ['alerts', () => import('@/components/console/api/alerts')],
  ['auth', () => import('@/components/console/api/auth')],
  ['me', () => import('@/components/console/api/me')],
  ['airports', () => import('@/components/console/api/airports')],
  ['media', () => import('@/components/console/api/media')],
  ['capability', () => import('@/components/console/api/capability')],
  ['capability-media', () => import('@/components/console/api/capability-media')],
  ['intelligence', () => import('@/components/console/api/intelligence')],
  ['guidance', () => import('@/components/console/api/guidance')],
  ['agent', () => import('@/components/console/api/agent')],
  ['intelligence-probe', () => import('@/components/console/api/intelligence-probe')],
  ['intelligence-effect', () => import('@/components/console/api/intelligence-effect')],
  ['agent-feedback', () => import('@/components/console/api/agent-feedback')],
  ['intelligence-capability', () => import('@/components/console/api/intelligence-capability')],
  ['billing', () => import('@/components/console/api/billing')],
  ['billing-admin', () => import('@/components/console/api/billing-admin')],
  ['billing-shapes', () => import('@/components/console/api/billing-shapes')],
  ['billing-admin-shapes', () => import('@/components/console/api/billing-admin-shapes')],
  ['skills', () => import('@/components/console/api/skills')],
  ['skills-shapes', () => import('@/components/console/api/skills-shapes')],
  // Graph workflows (spec GW §6): the barrel must publish these bindings unchanged, exactly
  // like every other scope - a copy here would be a second implementation.
  ['graph', () => import('@/components/console/api/graph')],
  ['graph-shapes', () => import('@/components/console/api/graph-shapes')],
];

/** A module namespace seen as a plain map of its runtime bindings. */
type ValueModule = Record<string, unknown>;

/** The runtime bindings of every block, keyed by the name the block declares. */
async function declaredByBlocks(
  loaders: ReadonlyArray<readonly [string, () => Promise<unknown>]>,
): Promise<Map<string, unknown>> {
  const bindings = new Map<string, unknown>();
  for (const [, load] of loaders) {
    for (const [name, value] of Object.entries((await load()) as ValueModule)) {
      bindings.set(name, value);
    }
  }
  return bindings;
}

describe('refactor-split: the barrels re-export the bindings, they never copy them', () => {
  it('hands out the identical model-routes binding each block declares', async () => {
    const barrel = (await import('@/lib/model-routes')) as ValueModule;
    const bindings = await declaredByBlocks(MODEL_ROUTE_BLOCK_LOADERS);

    let published = 0;
    for (const [block, load] of MODEL_ROUTE_BLOCK_LOADERS) {
      for (const [name, value] of Object.entries((await load()) as ValueModule)) {
        bindings.set(name, value);
        if (!(name in barrel)) continue; // an internal helper, only reachable inside the split
        published += 1;
        expect(
          barrel[name],
          `${block} exports ${name}, but the barrel publishes a different binding`,
        ).toBe(value);
      }
    }

    // Everything the barrel publishes comes from a block, except the two names it takes from
    // the shared DTO module - the module graph stays a DAG precisely because of that split.
    const fromBlock = MODEL_ROUTE_VALUES.filter((name) => bindings.has(name));
    expect(MODEL_ROUTE_VALUES.filter((name) => !bindings.has(name))).toEqual([
      'ROUTING_STRATEGIES',
      'isRoutingStrategy',
    ]);
    expect(published).toBe(fromBlock.length);
    const types = (await import('@/lib/types')) as ValueModule;
    for (const name of ['ROUTING_STRATEGIES', 'isRoutingStrategy']) {
      expect(barrel[name]).toBe(types[name]);
    }
    // A barrel that grew a default export would break `import * as` consumers.
    expect(Object.keys(barrel)).not.toContain('default');
  });

  it('hands out the identical console-client binding each scope declares', async () => {
    const barrel = (await import('@/components/console/api')) as ValueModule;
    const published = new Set<string>([...CONSOLE_API_VALUES, ...CONSOLE_API_ADDED_LATER]);

    let matched = 0;
    for (const [scope, load] of CONSOLE_API_BLOCK_LOADERS) {
      for (const [name, value] of Object.entries((await load()) as ValueModule)) {
        if (!published.has(name) || !(name in barrel)) continue;
        matched += 1;
        expect(
          barrel[name],
          `${scope} exports ${name}, but the barrel publishes a different binding`,
        ).toBe(value);
      }
    }

    // Every published name was matched against exactly one scope binding.
    expect(matched).toBe(published.size);
    expect(Object.keys(barrel)).not.toContain('default');
  });
});

/* -------------------------------------------------------------------------- */
/* WP refactor-split - the one edited line keeps its pre-split 401 policy      */
/* -------------------------------------------------------------------------- */

/**
 * The split touched exactly one source-level behaviour: the 401 exemption of the console
 * transport, which went from `!(path === '/session' && method === 'POST')` to
 * `scope === 'admin' && path === '/session' && method === 'POST'` (registered in
 * `.claude-index/config.md` as RS-1, attempt 2).
 *
 * The claim made for that edit is that it changes nothing for any endpoint that exists: the
 * member scope has no sign-in endpoint, so the three scopes answer a 401 exactly as they did.
 * That claim is only worth anything if it is executed, so this case drives one 401 through
 * each scope and counts the shell signal.
 */
describe('refactor-split: the scoped 401 policy answers like the single file did', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** Answer every request with the 401 a dead session (or a wrong password) produces. */
  function respondUnauthorized(): void {
    vi.stubGlobal('fetch', async () =>
      new Response(JSON.stringify({ error: { message: 'invalid username or password' } }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      }),
    );
  }

  it('exempts the administrator sign-in alone, and raises the signal on every other scope', async () => {
    const api = await import('@/components/console/api');
    const expiry = await import('@/components/console/session-expiry');
    expiry.resetSessionExpiredListeners();
    const expired = vi.fn();
    expiry.subscribeSessionExpired(expired);
    respondUnauthorized();

    // C3 sign-in: a wrong password answers 401 too, and the form must show it inline instead of
    // the shell tearing the page down.
    await expect(api.signIn('wrong-password')).rejects.toMatchObject({ status: 401 });
    expect(expired).not.toHaveBeenCalled();

    // `/api/auth/**`: a credential answer, never an expiry - same branch as before the split.
    await expect(api.fetchAuthState()).rejects.toMatchObject({ status: 401 });
    expect(expired).not.toHaveBeenCalled();

    // `/api/me/**`: there is no `POST /api/me/session`, so every member call that answers 401
    // really is a dead session and must still announce it.
    await expect(api.getMyModels()).rejects.toMatchObject({ status: 401 });
    expect(expired).toHaveBeenCalledTimes(1);

    // `/api/admin/**`: unchanged, and the reason the exemption is keyed on the scope at all.
    await expect(api.listKeys()).rejects.toMatchObject({ status: 401 });
    expect(expired).toHaveBeenCalledTimes(2);
    expiry.resetSessionExpiredListeners();
  });
});
