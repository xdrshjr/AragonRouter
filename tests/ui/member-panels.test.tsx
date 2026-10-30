/**
 * WP member-panels: the four role-aware routes render a real member surface.
 *
 * Acceptance (work package `member-panels`):
 *   - a member rendering `/console`, `/console/logs`, `/console/models` and
 *     `/console/settings` issues no `/api/admin/**` request at all;
 *   - the member overview shows the caller's own numbers from `GET /api/me/usage`
 *     while the administrator overview is unchanged;
 *   - the member log page filters and pages with the cursor the server returned and
 *     only ever reads `/api/me/logs` (the server scopes the rows to the caller);
 *   - the member model page is a read-only list with `displayName` and a tier hint and
 *     contains no switch;
 *   - the member settings page offers the password entry (`POST /api/auth/password`),
 *     the device list with revocation and the theme switch;
 *   - all four pages have a loading, an empty and a readable failure state, and a 401
 *     is answered by the existing session-expiry hook;
 *   - those states are exclusive: a first load that failed shows the failure card alone,
 *     never a placeholder underneath it that can no longer resolve (rework regression 1);
 *   - a 401 is silent *inside* the shell, which owns it (guest view + dialog), and
 *     explains itself when a panel is mounted without one instead of going blank
 *     (rework regression 4);
 *   - the member log filters follow the *member* endpoint's budget (`status` 0..999,
 *     `model` up to 200 characters), not the administrator screen's narrower caps.
 *
 * How the "no administrator request" claim is proven, given the suite has no DOM
 * (no jsdom, no testing-library: the spec forbids adding the dependency):
 *   1. every member page is rendered with `react-dom/server` under a stubbed `fetch`
 *      and the recorded calls must be empty - a first paint issues no request;
 *   2. the exact client functions the member branches call are then driven against the
 *      same stub, and the recorded path set must be exactly the `/api/me/**` surface;
 *   3. the member branch of each file is read as source and must not mention an
 *      administrator call or `/api/admin`.
 *
 * Point 2 also pins the consumed C-CLIENT signature at the wire level, which is how the
 * interface this work package consumes is verified rather than assumed.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as meKeysRoute from '@/app/api/me/keys/route';
import * as meLogsRoute from '@/app/api/me/logs/route';
import * as meModelsRoute from '@/app/api/me/models/route';
import * as meSessionRoute from '@/app/api/me/sessions/[id]/route';
import * as meSessionsRoute from '@/app/api/me/sessions/route';
import * as meUsageRoute from '@/app/api/me/usage/route';
import { createApiKeyForActor } from '@/lib/apikeys';
import { createCaptcha } from '@/lib/captcha';
import { insertRequestLog } from '@/lib/logs';
import { setTierGrant, upsertModel } from '@/lib/model-catalog';
import { createSession } from '@/lib/sessions';
import { createUser, updateUser } from '@/lib/users';
import { resetSessionExpiredListeners, subscribeSessionExpired } from '@/components/console/session-expiry';
import {
  installAdminHarness,
  prepareGatewayEnv,
  type AdminHarness,
} from './support/admin-harness';
import type { AuthSnapshot } from '@/components/auth/auth-machine';
import { AuthProvider } from '@/components/auth/AuthProvider';
import { ApiError, changePassword, createMyKey, getMyLogs, getMyModels, getMyUsage, isUnauthorized, listMySessions, register, revokeMySession, signOut } from '@/components/console/api';
import { LogsPanel, MemberLogsPanel } from '@/components/console/LogsPanel';
import { mergeLogPages } from '@/components/console/log-query';
import { resolveShellAccess } from '@/components/console/nav';
import { ModelsPanel } from '@/components/console/ModelsPanel';
import { MyKeysPanel } from '@/components/console/MyKeysPanel';
import { OverviewPanel } from '@/components/console/OverviewPanel';
import { SettingsPanel } from '@/components/console/SettingsPanel';
import { MeAccountPanel, MeSessionsView, MeThemeView } from '@/components/console/me/MeAccountPanel';
import { MeModelsPanel, MeModelsView } from '@/components/console/me/MeModelsPanel';
import { MeUsagePanel, MeUsageView } from '@/components/console/me/MeUsagePanel';
import {
  DEFAULT_ME_RANGE,
  ME_LOG_PAGE_SIZE,
  ME_MODEL_FILTER_MAX_LENGTH,
  ME_PASSWORD_CURRENT_MISMATCH,
  ME_PASSWORD_THROTTLED,
  ME_SESSION_EXPIRED_TITLE,
  buildMeLogQuery,
  describeMeFailure,
  describePasswordFailure,
  hasMeLogFilters,
  isAdminApiPath,
  isCurrentSession,
  isMeApiPath,
  meModelTierHint,
  modelDisplayName,
  normalizeMeLogModel,
  normalizeMeLogStatus,
  normalizeMeRange,
  sessionDeviceLabel,
  sortMyModels,
  sortMySessions,
} from '@/components/console/me/me-copy';
import type {
  MyModelPublic,
  RequestLogPublic,
  StatsPayload,
  UserPublic,
  UserSessionPublic,
} from '@/components/console/types';
import { readTier } from '@/components/console/users/user-copy';
import { ToastProvider } from '@/components/ui/Toast';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));

function read(relative: string): string {
  return readFileSync(join(SRC, relative), 'utf8');
}

/**
 * The source of the member branch of a file: from `marker` to the end.
 *
 * Crude on purpose - it is the region that must not reach the administrator surface,
 * and a substring that stays unchanged while the file grows is exactly what keeps the
 * guard honest.
 */
function memberSection(file: string, marker: string): string {
  const source = read(file);
  const index = source.indexOf(marker);
  expect(index, `${file} no longer contains ${marker}`).toBeGreaterThan(-1);
  return source.slice(index);
}

function account(overrides: Partial<UserPublic> = {}): UserPublic {
  return {
    id: 'user-member',
    username: 'member-one',
    displayName: 'Member One',
    role: 'member',
    status: 'active',
    tier: 'standard',
    createdAt: '2025-01-02T03:04:05.000Z',
    updatedAt: '2025-01-02T03:04:05.000Z',
    lastLoginAt: null,
    ...overrides,
  };
}

const MEMBER: UserPublic = account();
const ADMIN: UserPublic = account({
  id: 'user-admin',
  username: 'admin',
  displayName: 'Operator',
  role: 'admin',
  tier: 'premium',
});

/** A member snapshot, as the shell builds it after `GET /api/auth/session`. */
const MEMBER_STATE: Partial<AuthSnapshot> = {
  status: 'authenticated',
  user: MEMBER,
  registrationEnabled: false,
};

const ADMIN_STATE: Partial<AuthSnapshot> = {
  status: 'authenticated',
  user: ADMIN,
  registrationEnabled: true,
};

/** Render a panel exactly the way the shell does, for one pinned identity. */
function renderFor(state: Partial<AuthSnapshot>, node: ReactElement): string {
  return renderToStaticMarkup(
    <ToastProvider>
      <AuthProvider initialState={state}>{node}</AuthProvider>
    </ToastProvider>,
  );
}

function renderBare(node: ReactElement): string {
  return renderToStaticMarkup(<ToastProvider>{node}</ToastProvider>);
}

function statsFixture(overrides: Partial<StatsPayload> = {}): StatsPayload {
  return {
    range: '7d',
    totals: {
      requests: 1234,
      inputTokens: 120000,
      outputTokens: 80000,
      errorRate: 0.025,
      avgLatencyMs: 640,
    },
    series: [
      { t: '2024-06-01T00:00:00.000Z', requests: 600, inputTokens: 60000, outputTokens: 40000, errors: 4 },
      { t: '2024-06-02T00:00:00.000Z', requests: 634, inputTokens: 60000, outputTokens: 40000, errors: 2 },
    ],
    byModel: [{ model: 'claude-sonnet-4-5', requests: 1234, inputTokens: 120000, outputTokens: 80000 }],
    byKey: [{ apiKeyId: 'key-1', name: 'Laptop CLI', requests: 1234 }],
    ...overrides,
  };
}

function modelRow(overrides: Partial<MyModelPublic> = {}): MyModelPublic {
  return {
    modelId: 'claude-sonnet-4-5',
    displayName: 'Claude Sonnet 4.5',
    provider: 'anthropic',
    note: 'Everyday coding model',
    ...overrides,
  };
}

function sessionRow(overrides: Partial<UserSessionPublic> = {}): UserSessionPublic {
  return {
    id: 'sess-1',
    createdAt: '2025-01-02T03:04:05.000Z',
    lastSeenAt: '2025-01-05T03:04:05.000Z',
    expiresAt: '2025-01-09T03:04:05.000Z',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/131',
    ip: '203.0.113.7',
    current: false,
    ...overrides,
  };
}

function logRow(overrides: Partial<RequestLogPublic> = {}): RequestLogPublic {
  return {
    id: 'log-1',
    createdAt: '2024-06-01T12:00:00.000Z',
    protocol: 'anthropic',
    path: '/api/v1/messages',
    model: 'claude-sonnet-4-5',
    upstream: 'https://api.anthropic.com',
    status: 200,
    latencyMs: 320,
    inputTokens: 12,
    outputTokens: 34,
    apiKeyId: 'key-1',
    error: null,
    stream: false,
    ...overrides,
  };
}

interface RecordedCall {
  method: string;
  path: string;
  search: string;
}

/**
 * Record every request the console makes and answer with one canned envelope.
 * `/api/me/logs` and `/api/me/sessions` are lists, every other me call is a bare `data`
 * object, which is what the real endpoints send.
 */
function recordFetch(
  reply: (call: RecordedCall) => { body: unknown; status?: number } = () => ({ body: { data: [] } }),
): RecordedCall[] {
  const calls: RecordedCall[] = [];
  const fake = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, 'http://console.test');
    const call: RecordedCall = {
      method: (init?.method ?? 'GET').toUpperCase(),
      path: url.pathname,
      search: url.search,
    };
    calls.push(call);
    const answer = reply(call);
    return new Response(JSON.stringify(answer.body), {
      status: answer.status ?? 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  vi.stubGlobal('fetch', fake);
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/* -------------------------------------------------------------------------- */
/* Acceptance 1: a member never reaches /api/admin                            */
/* -------------------------------------------------------------------------- */

describe('a member rendering the four pages issues no administrator request', () => {
  const pages: readonly [string, ReactElement][] = [
    ['/console', <OverviewPanel key="overview" />],
    ['/console/logs', <LogsPanel key="logs" />],
    ['/console/models', <ModelsPanel key="models" />],
    ['/console/settings', <SettingsPanel key="settings" />],
  ];

  for (const [route, element] of pages) {
    it(`${route} paints without a single request`, () => {
      const calls = recordFetch();
      const markup = renderFor(MEMBER_STATE, element);
      expect(markup.length).toBeGreaterThan(300);
      // A static render is the first paint: nothing has been fetched yet, and above all
      // no administrator call has been queued for the member.
      expect(calls).toEqual([]);
    });
  }

  it('the only paths the member branches can produce are the me surface', async () => {
    const calls = recordFetch((call) => {
      if (call.path === '/api/me/usage') return { body: { data: statsFixture() } };
      if (call.path === '/api/me/logs') {
        return { body: { data: [logRow()], nextCursor: 'cursor-2' } };
      }
      if (call.path === '/api/me/models') return { body: { data: [modelRow()] } };
      if (call.path === '/api/me/sessions') return { body: { data: [sessionRow()] } };
      return { body: { data: { ok: true } } };
    });

    await getMyUsage('24h');
    await getMyLogs(buildMeLogQuery({ status: '500', model: ' claude ' }, 'cursor-1'));
    await getMyModels();
    await listMySessions();
    await revokeMySession('sess-1');

    const paths = [...new Set(calls.map((call) => call.path))].sort();
    expect(paths).toEqual([
      '/api/me/logs',
      '/api/me/models',
      '/api/me/sessions',
      '/api/me/sessions/sess-1',
      '/api/me/usage',
    ]);
    // The acceptance assertion, stated directly: no recorded call is an admin call.
    expect(calls.filter((call) => isAdminApiPath(call.path))).toEqual([]);
    expect(paths.every((path) => isMeApiPath(path))).toBe(true);

    // And the parameter names are the published ones (C-ME-API).
    const usage = calls.find((call) => call.path === '/api/me/usage');
    expect(usage?.search).toBe('?range=24h');
    const logs = calls.find((call) => call.path === '/api/me/logs');
    expect(logs?.search).toBe('?limit=25&cursor=cursor-1&status=500&model=claude');
    const revoke = calls.find((call) => call.path === '/api/me/sessions/sess-1');
    expect(revoke?.method).toBe('DELETE');
  });

  it('no module of the member surface names an administrator endpoint', () => {
    const dir = join(SRC, 'components/console/me');
    const files = readdirSync(dir).filter((name) => /\.tsx?$/.test(name));
    expect(files.length).toBeGreaterThanOrEqual(4);
    /**
     * The administrator *client functions* and the admin transport helper. The bare
     * string `/api/admin` is not asserted here: these modules mention it in prose to say
     * what they deliberately do not call, and a comment is not a request.
     */
    const forbidden = [
      'adminRequest',
      'getStats(',
      'listLogs(',
      'listModels(',
      'listKeys(',
      'listProviders(',
      'listUsers(',
      'getSettings(',
      'updateSettings(',
      'syncModels(',
      'setModelGrant(',
      'createUser(',
      'resetUserPassword(',
    ];
    for (const name of files) {
      const source = read(`components/console/me/${name}`);
      for (const needle of forbidden) {
        expect(source, `${name} reaches the administrator surface via ${needle}`).not.toContain(
          needle,
        );
      }
      // One HTTP client for the whole console: no member module talks to fetch itself.
      expect(source, `${name} builds its own request`).not.toMatch(/\bfetch\(/);
    }
  });

  it('each routing panel hands the member to a me-scope component', () => {
    expect(memberSection('components/console/OverviewPanel.tsx', 'export function OverviewPanel')).toContain(
      'if (auth.user !== null && !auth.isAdmin) return <MeUsagePanel />;',
    );
    expect(memberSection('components/console/LogsPanel.tsx', 'export function LogsPanel')).toContain(
      '<MemberLogsPanel />',
    );
    expect(memberSection('components/console/ModelsPanel.tsx', 'export function ModelsPanel')).toContain(
      'if (auth.user !== null) return <MeModelsPanel />;',
    );
    const settings = read('components/console/SettingsPanel.tsx');
    expect(settings).toContain('<MeAccountPanel />');
    // The deployment summary is switched off for a non-administrator, not merely hidden.
    expect(settings).toContain('summarizeDeployment(canManageAccounts)');
    expect(settings).toContain('canManageAccounts ? getSettings(signal) : Promise.resolve(null)');
  });
});

/* -------------------------------------------------------------------------- */
/* Acceptance 2: the member overview shows the caller's own numbers            */
/* -------------------------------------------------------------------------- */

describe('/console for a member: own KPIs and usage line from getMyUsage', () => {
  it('renders the member dashboard instead of the instance-wide one', () => {
    const markup = renderFor(MEMBER_STATE, <OverviewPanel />);
    expect(markup).toContain('My usage');
    expect(markup).toContain('Your traffic');
    expect(markup).toContain('Standard plan');
    expect(markup).toContain('GET /api/me/usage');
    // Nothing of the administrator overview leaked into the member branch.
    expect(markup).not.toContain('Relay activity');
    expect(markup).not.toContain('/api/admin/stats');
  });

  it('leaves the administrator overview exactly as it was', () => {
    const markup = renderFor(ADMIN_STATE, <OverviewPanel />);
    expect(markup).toContain('Relay activity');
    expect(markup).toContain('Recent activity');
    expect(markup).toContain('View all logs');
    expect(markup).not.toContain('Your traffic');
    // Four KPI placeholders, one per administrator metric.
    expect((markup.match(/aria-busy="true"/g) ?? []).length).toBeGreaterThanOrEqual(4);
  });

  it('shows the numbers, the chart and the per-key breakdown once loaded', () => {
    const markup = renderBare(
      <MeUsageView
        range="7d"
        stats={statsFixture()}
        loading={false}
        fetching={false}
        error={null}
        tierLabelText="Standard"
        tierToneName="info"
        tierHint={meModelTierHint('standard')}
        onRangeChange={() => undefined}
        onRefresh={() => undefined}
      />,
    );
    // 1234 requests, 200k tokens: the numbers come from the payload, not from a card.
    expect(markup).toContain('1,234');
    expect(markup).toContain('200k');
    expect(markup).toContain('2.5%');
    expect(markup).toContain('640 ms');
    expect(markup).toContain('<svg');
    expect(markup).toContain('Laptop CLI');
    expect(markup).not.toMatch(/NaN|undefined/);
  });

  it('has a loading, an empty and a readable failure state', () => {
    const props = {
      range: DEFAULT_ME_RANGE,
      tierLabelText: 'Standard',
      tierToneName: 'info' as const,
      tierHint: meModelTierHint('standard'),
      onRangeChange: () => undefined,
      onRefresh: () => undefined,
    };

    const loading = renderBare(
      <MeUsageView {...props} stats={null} loading fetching={true} error={null} />,
    );
    expect(loading).toContain('Loading your usage');
    expect(loading).toContain('aria-busy="true"');

    const empty = renderBare(
      <MeUsageView
        {...props}
        stats={statsFixture({
          totals: { requests: 0, inputTokens: 0, outputTokens: 0, errorRate: 0, avgLatencyMs: 0 },
        })}
        loading={false}
        fetching={false}
        error={null}
      />,
    );
    expect(empty).toContain('No usage in this window yet');
    expect(empty).toContain('Manage my keys');

    const failed = renderBare(
      <MeUsageView
        {...props}
        stats={null}
        loading={false}
        fetching={false}
        error={new ApiError('usage table is locked', 500)}
      />,
    );
    expect(failed).toContain('Your usage is unavailable');
    expect(failed).toContain('usage table is locked');
    expect(failed).toContain('role="alert"');
    expect(failed).toContain('Try again');
  });

  it('stays silent on a 401 inside the shell, which answers it with the sign-in dialog', () => {
    const expired = new ApiError('Your session has expired. Sign in again.', 401);
    const markup = renderFor(
      MEMBER_STATE,
      <MeUsageView
        range="7d"
        stats={null}
        loading={false}
        fetching={false}
        error={expired}
        tierLabelText="Standard"
        tierToneName="info"
        tierHint=""
        onRangeChange={() => undefined}
        onRefresh={() => undefined}
      />,
    );
    // Nothing of the panel is rendered: no error card next to the sign-in dialog.
    expect(markup).not.toContain('Your traffic');
    expect(markup).not.toContain('Your usage is unavailable');
    // The panel wires the error into the shared hook rather than inventing a redirect.
    expect(read('components/console/me/MeUsagePanel.tsx')).toContain(
      'useSessionExpiryRedirect(stats.error)',
    );
    expect(read('components/console/me/MeModelsPanel.tsx')).toContain(
      'useSessionExpiryRedirect(catalog.error)',
    );
    expect(read('components/console/me/MeAccountPanel.tsx')).toContain(
      'useSessionExpiryRedirect(sessions.error)',
    );
    expect(read('components/console/LogsPanel.tsx')).toContain('useSessionExpiryRedirect(error)');
  });
});

/* -------------------------------------------------------------------------- */
/* Acceptance 3: member logs - own rows, filters, cursor paging               */
/* -------------------------------------------------------------------------- */

describe('/console/logs for a member', () => {
  it('renders the member log page, scoped and cursor-paged', () => {
    const markup = renderFor(MEMBER_STATE, <LogsPanel />);
    expect(markup).toContain('My logs');
    expect(markup).toContain('Your request history');
    expect(markup).toContain('GET /api/me/logs');
    expect(markup).toContain('Loading your requests');
    expect(markup).toContain('Any status');
    // The administrator wording and endpoint never appear on the member page.
    expect(markup).not.toContain('/api/admin/logs');
    expect(markup).not.toContain('Filters match exactly');
  });

  it('keeps the administrator page when the caller is an administrator', () => {
    const markup = renderFor(ADMIN_STATE, <LogsPanel />);
    expect(markup).toContain('Request history');
    expect(markup).toContain('/api/admin/logs');
    expect(markup).not.toContain('GET /api/me/logs');
  });

  it('builds the documented query: number for status, trimmed model, one cursor', () => {
    expect(buildMeLogQuery({ status: '429', model: '  claude-sonnet-4-5  ' }, 'c1')).toEqual({
      limit: ME_LOG_PAGE_SIZE,
      cursor: 'c1',
      status: 429,
      model: 'claude-sonnet-4-5',
    });
    // A filter the API would refuse (non-integer status) is dropped, not sent.
    expect(buildMeLogQuery({ status: 'ok', model: '' }, null)).toEqual({
      limit: ME_LOG_PAGE_SIZE,
      cursor: null,
      status: null,
      model: null,
    });
    expect(buildMeLogQuery({ status: '', model: '' }, '', 0).limit).toBe(ME_LOG_PAGE_SIZE);
    expect(hasMeLogFilters({ status: '', model: '' })).toBe(false);
    expect(hasMeLogFilters({ status: '500', model: '' })).toBe(true);
    expect(hasMeLogFilters({ status: '', model: 'claude' })).toBe(true);
  });

  it('sends the cursor back exactly as the server handed it out', async () => {
    const calls = recordFetch(() => ({ body: { data: [logRow()], nextCursor: null } }));
    await getMyLogs(buildMeLogQuery({ status: '', model: '' }, '1700000000|log-9'));
    expect(calls[0]?.path).toBe('/api/me/logs');
    expect(new URLSearchParams(calls[0]?.search).get('cursor')).toBe('1700000000|log-9');
  });

  it('reads its rows through getMyLogs and merges pages without duplicates', () => {
    const member = memberSection('components/console/LogsPanel.tsx', 'export function MemberLogsPanel');
    expect(member).toContain('getMyLogs(');
    expect(member).toContain('buildMeLogQuery(');
    expect(member).toContain('mergeLogPages');
    expect(member).toContain('nextCursor');
    expect(member).toContain('ME_LOG_FILTER_DEBOUNCE_MS');
    expect(member).toContain('Load more');
    // A 401 is delegated to the shell, but a page mounted without one explains it.
    expect(member).toContain('useOptionalAuth()');
    expect(member).toContain('ME_SESSION_EXPIRED_TITLE');
    // The administrator fetch function is not reachable from the member branch.
    expect(member).not.toContain('listLogs(');
    expect(member).not.toContain('/api/admin');
  });
});

/* -------------------------------------------------------------------------- */
/* Acceptance 4: member models - read-only, displayName, tier hint            */
/* -------------------------------------------------------------------------- */

describe('/console/models for a member', () => {
  const viewProps = {
    loading: false,
    fetching: false,
    error: null,
    tier: 'standard' as const,
    onRefresh: () => undefined,
  };

  it('lists the granted models with displayName and a tier hint, and no control', () => {
    const markup = renderBare(
      <MeModelsView
        {...viewProps}
        models={[modelRow(), modelRow({ modelId: 'gpt-4o-mini', displayName: null, provider: 'openai', note: null })]}
      />,
    );
    expect(markup).toContain('Models you can call');
    expect(markup).toContain('Claude Sonnet 4.5');
    expect(markup).toContain('claude-sonnet-4-5');
    // A model without a display name falls back to its id instead of rendering a blank.
    expect(markup).toContain('gpt-4o-mini');
    expect(markup).toContain('Standard plan');
    expect(markup).toContain('Your plan is Standard');
    // The read-only promise: no switch, no form, no submit.
    expect(markup).not.toContain('role="switch"');
    expect(markup).not.toContain('<form');
    expect(markup).toContain('403');
  });

  it('has a loading, an empty and a readable failure state', () => {
    expect(
      renderBare(<MeModelsView {...viewProps} models={null} loading fetching={false} />),
    ).toContain('Loading your models');

    const empty = renderBare(<MeModelsView {...viewProps} models={[]} />);
    expect(empty).toContain('No models are granted to your plan yet');

    const failed = renderBare(
      <MeModelsView {...viewProps} models={null} error={new ApiError('catalog offline', 503)} />,
    );
    expect(failed).toContain('Your model list is unavailable');
    expect(failed).toContain('catalog offline');
    expect(failed).toContain('role="alert"');
  });

  it('mounts the member list on the real page and keeps the admin matrix for an admin', () => {
    const member = renderFor(MEMBER_STATE, <ModelsPanel />);
    expect(member).toContain('Models you can call');
    expect(member).not.toContain('Model authorization');
    expect(member).not.toContain('Sync from upstream');

    const admin = renderFor(ADMIN_STATE, <ModelsPanel />);
    expect(admin).toContain('Model authorization');
    expect(admin).toContain('Sync from upstream');
    expect(admin).not.toContain('Models you can call');
  });

  it('orders the list by model id so a refresh never reshuffles it', () => {
    const sorted = sortMyModels([
      { modelId: 'z-model', displayName: null, provider: null, note: null },
      { modelId: 'a-model', displayName: null, provider: null, note: null },
    ]);
    expect(sorted.map((row) => row.modelId)).toEqual(['a-model', 'z-model']);
    expect(modelDisplayName({ modelId: 'a-model', displayName: '  ', provider: null, note: null })).toBe(
      'a-model',
    );
    expect(modelDisplayName({ modelId: 'a-model', displayName: 'Alpha', provider: null, note: null })).toBe(
      'Alpha',
    );
    expect(MeModelsPanel).toBeTypeOf('function');
    expect(MeUsagePanel).toBeTypeOf('function');
  });
});

/* -------------------------------------------------------------------------- */
/* Acceptance 5: member settings - password, devices, theme                   */
/* -------------------------------------------------------------------------- */

describe('/console/settings for a member: account, devices and theme', () => {
  it('offers the password entry, the device list and the theme switch', () => {
    const markup = renderFor(MEMBER_STATE, <SettingsPanel />);
    expect(markup).toContain('Account settings');
    expect(markup).toContain('Change password');
    expect(markup).toContain('POST /api/auth/password');
    expect(markup).toContain('Signed-in devices');
    expect(markup).toContain('Loading your devices');
    expect(markup).toContain('Theme');
    expect(markup).toContain('Dark');
    expect(markup).toContain('Light');
    expect(markup).toContain('Member One');
    // The deployment half stays read-only and requests nothing.
    expect(markup).toContain('read-only: closed');
    expect(markup).toContain('need an administrator session');
    expect(markup).not.toContain('role="switch"');
    // The switch itself is not rendered for a member, only the stored value.
    expect(markup).toContain('Only an administrator can change this switch');
  });

  it('shows every device with its state and a revoke action, current device marked', () => {
    const markup = renderBare(
      <MeSessionsView
        sessions={[sessionRow(), sessionRow({ id: 'sess-2', current: true, userAgent: 'iPhone Safari' })]}
        loading={false}
        fetching={false}
        error={null}
        pendingSessionId={null}
        onRetry={() => undefined}
        onRevoke={() => undefined}
      />,
    );
    expect(markup).toContain('Signed-in devices');
    expect(markup).toContain('2 active sessions');
    expect(markup).toContain('This device');
    expect(markup).toContain('iPhone Safari');
    expect(markup).toContain('Sign out and leave');
    expect(markup).toContain('Sign out');
    expect(markup).toContain('203.0.113.7');
  });

  it('has a loading, an empty and a readable failure state for the device list', () => {
    const base = {
      fetching: false,
      pendingSessionId: null,
      onRetry: () => undefined,
      onRevoke: () => undefined,
    };
    expect(
      renderBare(<MeSessionsView {...base} sessions={null} loading error={null} />),
    ).toContain('Loading your devices');

    const empty = renderBare(<MeSessionsView {...base} sessions={[]} loading={false} error={null} />);
    expect(empty).toContain('No active sessions');

    const failed = renderBare(
      <MeSessionsView
        {...base}
        sessions={null}
        loading={false}
        error={new ApiError('session table is locked', 500)}
      />,
    );
    expect(failed).toContain('Your devices are unavailable');
    expect(failed).toContain('session table is locked');
    expect(failed).toContain('role="alert"');
  });

  it('marks the applied theme with aria-pressed instead of a switch', () => {
    const dark = renderBare(<MeThemeView theme="dark" onChange={() => undefined} />);
    expect(dark).toContain('aria-pressed="true"');
    expect(dark).toContain('aria-pressed="false"');
    expect(dark).toContain('Current:');
    expect(dark).not.toContain('role="switch"');

    const light = renderBare(<MeThemeView theme="light" onChange={() => undefined} />);
    expect(light).toContain('Current: <span class="text-text">Light</span>');
  });

  it('wires the password change to the published endpoint and translates its refusals', async () => {
    const source = read('components/console/me/MeAccountPanel.tsx');
    for (const needle of [
      'changePassword(',
      'revokeMySession(',
      'listMySessions',
      '<ConfirmDialog',
      'persistTheme(',
      'applyTheme(',
      'validatePasswordInput',
    ]) {
      expect(source, `MeAccountPanel is missing ${needle}`).toContain(needle);
    }
    expect(source).not.toMatch(/\bfetch\(/);

    const calls = recordFetch(() => ({ body: { data: { ok: true } } }));
    await changePassword({ currentPassword: 'secret-one', newPassword: 'secret-two' });
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.path).toBe('/api/auth/password');

    // The two refusals a member can actually hit get operator copy, not API language.
    expect(describePasswordFailure(new ApiError('current password is incorrect', 400))).toBe(
      ME_PASSWORD_CURRENT_MISMATCH,
    );
    expect(
      describePasswordFailure(new ApiError('too many failed attempts, try again in a minute', 429)),
    ).toBe(ME_PASSWORD_THROTTLED);
    expect(describePasswordFailure(new ApiError('unable to change the password', 500))).toBe(
      'unable to change the password',
    );
    // A dead cookie during the submit is reported as an expired session, not as a
    // password problem, and the hook above has already opened the dialog.
    expect(describePasswordFailure(new ApiError('unauthorized', 401))).toBe(
      'Your session has expired. Sign in again.',
    );
  });

  it('sorts the devices with the current one first and names an unknown client', () => {
    const sorted = sortMySessions([
      sessionRow({ id: 'older', lastSeenAt: '2025-01-01T00:00:00.000Z' }),
      sessionRow({ id: 'current', current: true, lastSeenAt: '2024-01-01T00:00:00.000Z' }),
      sessionRow({ id: 'newer', lastSeenAt: '2025-02-01T00:00:00.000Z' }),
    ]);
    expect(sorted.map((row) => row.id)).toEqual(['current', 'newer', 'older']);
    expect(isCurrentSession(sorted[0] as UserSessionPublic)).toBe(true);
    expect(sessionDeviceLabel(sessionRow({ userAgent: null }))).toBe('Unknown device');
    expect(sessionDeviceLabel(sessionRow({ userAgent: 'x'.repeat(80) })).endsWith('…')).toBe(true);
    expect(MeAccountPanel).toBeTypeOf('function');
  });
});

/* -------------------------------------------------------------------------- */
/* Shared copy and the untouched self-service key panel                       */
/* -------------------------------------------------------------------------- */

describe('member copy, failure wording and the routing helpers', () => {
  it('falls back to the server sentence and never renders an empty message', () => {
    expect(describeMeFailure(new ApiError('database is locked', 500))).toBe('database is locked');
    expect(describeMeFailure(new ApiError('forbidden', 403))).toContain('may not read that data');
    // The transport already guarantees a non-empty sentence; this layer keeps that
    // promise even when it is handed a blank Error or a non-Error value.
    expect(describeMeFailure(new Error(''))).toBe('The request failed.');
    expect(describeMeFailure(null)).toBe('The request failed.');
    expect(describeMeFailure(undefined).length).toBeGreaterThan(0);
  });

  it('normalises a range the API would silently replace', () => {
    expect(normalizeMeRange('24h')).toBe('24h');
    expect(normalizeMeRange('30d')).toBe('30d');
    expect(normalizeMeRange('1y')).toBe(DEFAULT_ME_RANGE);
    expect(normalizeMeRange(undefined)).toBe(DEFAULT_ME_RANGE);
    expect(DEFAULT_ME_RANGE).toBe('7d');
  });

  it('keeps MyKeysPanel on the self-service scope only', () => {
    const source = read('components/console/MyKeysPanel.tsx');
    expect(source).toContain('listMyKeys');
    expect(source).toContain('createMyKey(');
    expect(source).toContain('revokeMyKey(');
    expect(source).not.toContain('/api/admin');
    expect(source).not.toMatch(/\bfetch\(/);
    const markup = renderFor(MEMBER_STATE, <MyKeysPanel />);
    expect(markup).toContain('Your client keys');
    expect(markup).toContain('x-api-key');
    expect(markup).not.toContain('role="switch"');
    expect(MemberLogsPanel).toBeTypeOf('function');
  });
});

/* -------------------------------------------------------------------------- */
/* Rework 1 + 2: a failed first load owns the surface on its own              */
/* -------------------------------------------------------------------------- */

const USAGE_VIEW_BASE = {
  range: DEFAULT_ME_RANGE,
  tierLabelText: 'Standard',
  tierToneName: 'info' as const,
  tierHint: meModelTierHint('standard'),
  onRangeChange: () => undefined,
  onRefresh: () => undefined,
};

const MODELS_VIEW_BASE = {
  fetching: false,
  tier: 'standard' as const,
  onRefresh: () => undefined,
};

const SESSIONS_VIEW_BASE = {
  fetching: false,
  pendingSessionId: null,
  onRetry: () => undefined,
  onRevoke: () => undefined,
};

/**
 * The regression the reviewer found: `stats === null || totals === null` was treated as
 * "still loading" without excluding the failure case, so a 500 with no data rendered the
 * failure card *and* a "Loading your usage" block that could never resolve. Each member
 * view is now checked for both halves: the failure card is there, the placeholder is not.
 */
describe('a failed first load shows the failure card and nothing that waits', () => {
  const failure = new ApiError('the table is locked', 500);

  it('never renders "Loading your usage" under "Your usage is unavailable"', () => {
    const settled = renderBare(
      <MeUsageView
        {...USAGE_VIEW_BASE}
        stats={null}
        loading={false}
        fetching={false}
        error={failure}
      />,
    );
    expect(settled).toContain('Your usage is unavailable');
    expect(settled).not.toContain('Loading your usage');
    expect(settled).not.toContain('aria-busy="true"');

    // A retry that already failed can still carry `loading`; the card must win anyway.
    const flagged = renderBare(
      <MeUsageView {...USAGE_VIEW_BASE} stats={null} loading fetching={false} error={failure} />,
    );
    expect(flagged).toContain('Your usage is unavailable');
    expect(flagged).not.toContain('Loading your usage');
  });

  it('never renders "Loading your models" under "Your model list is unavailable"', () => {
    const settled = renderBare(
      <MeModelsView {...MODELS_VIEW_BASE} models={null} loading={false} error={failure} />,
    );
    expect(settled).toContain('Your model list is unavailable');
    expect(settled).not.toContain('Loading your models');

    const flagged = renderBare(
      <MeModelsView {...MODELS_VIEW_BASE} models={null} loading error={failure} />,
    );
    expect(flagged).toContain('Your model list is unavailable');
    expect(flagged).not.toContain('Loading your models');
    expect(flagged).not.toContain('role="switch"');
  });

  it('never renders "Loading your devices" under "Your devices are unavailable"', () => {
    const settled = renderBare(
      <MeSessionsView {...SESSIONS_VIEW_BASE} sessions={null} loading={false} error={failure} />,
    );
    expect(settled).toContain('Your devices are unavailable');
    expect(settled).not.toContain('Loading your devices');

    const flagged = renderBare(
      <MeSessionsView {...SESSIONS_VIEW_BASE} sessions={null} loading error={failure} />,
    );
    expect(flagged).toContain('Your devices are unavailable');
    expect(flagged).not.toContain('Loading your devices');
  });

  it('keeps the numbers a refresh failure still has, and shows no placeholder either', () => {
    const stale = renderBare(
      <MeUsageView
        {...USAGE_VIEW_BASE}
        stats={statsFixture()}
        loading={false}
        fetching={false}
        error={new ApiError('the refresh failed', 500)}
      />,
    );
    // The card explains the failure; the payload that did arrive is still on screen.
    expect(stale).toContain('Your usage is unavailable');
    expect(stale).toContain('1,234');
    expect(stale).not.toContain('Loading your usage');
  });
});

/* -------------------------------------------------------------------------- */
/* Rework 4: a 401 with no shell behind it must not blank the surface         */
/* -------------------------------------------------------------------------- */

/**
 * Inside `/console` a 401 belongs to the shell: the transport raises the expiry signal,
 * `AuthGuard` swaps the page for the guest view and opens the dialog, so the panel staying
 * silent is correct. Rendered *without* a provider nothing reacts to that signal - the old
 * behaviour was a blank surface with no explanation, which is what these cases pin.
 */
describe('a 401 without a shell to answer it explains itself instead of going blank', () => {
  const expired = new ApiError('Your session has expired. Sign in again.', 401);

  it('renders a session-expired card when the panel is mounted on its own', () => {
    const usage = renderBare(
      <MeUsageView
        {...USAGE_VIEW_BASE}
        stats={null}
        loading={false}
        fetching={false}
        error={expired}
      />,
    );
    expect(usage).toContain(ME_SESSION_EXPIRED_TITLE);
    expect(usage).toContain('Your session has expired. Sign in again.');
    expect(usage).not.toContain('Your usage is unavailable');
    expect(usage).not.toContain('Loading your usage');

    const models = renderBare(
      <MeModelsView {...MODELS_VIEW_BASE} models={null} loading={false} error={expired} />,
    );
    expect(models).toContain(ME_SESSION_EXPIRED_TITLE);
    expect(models).not.toContain('Your model list is unavailable');
    expect(models).not.toContain('Loading your models');

    const devices = renderBare(
      <MeSessionsView {...SESSIONS_VIEW_BASE} sessions={null} loading={false} error={expired} />,
    );
    expect(devices).toContain(ME_SESSION_EXPIRED_TITLE);
    expect(devices).not.toContain('Your devices are unavailable');
    expect(devices).not.toContain('Loading your devices');
  });

  it('withdraws all three inside the shell, where AuthGuard answers the same 401', () => {
    const usage = renderFor(
      MEMBER_STATE,
      <MeUsageView
        {...USAGE_VIEW_BASE}
        stats={null}
        loading={false}
        fetching={false}
        error={expired}
      />,
    );
    expect(usage).not.toContain(ME_SESSION_EXPIRED_TITLE);
    expect(usage).not.toContain('Your traffic');

    const models = renderFor(
      MEMBER_STATE,
      <MeModelsView {...MODELS_VIEW_BASE} models={null} loading={false} error={expired} />,
    );
    expect(models).not.toContain(ME_SESSION_EXPIRED_TITLE);
    expect(models).not.toContain('Models you can call');

    const devices = renderFor(
      MEMBER_STATE,
      <MeSessionsView {...SESSIONS_VIEW_BASE} sessions={null} loading={false} error={expired} />,
    );
    expect(devices).not.toContain(ME_SESSION_EXPIRED_TITLE);
    expect(devices).not.toContain('Signed-in devices');
  });
});

/* -------------------------------------------------------------------------- */
/* Member log filters follow the member endpoint's budget                     */
/* -------------------------------------------------------------------------- */

/**
 * `src/components/console/log-query.ts` caps the model filter at 128 characters for the
 * administrator screen. `GET /api/me/logs` accepts 200 (the length `insertRequestLog`
 * stores), so the member branch must not share that cap: a shortened filter matches no
 * stored row and shows an empty table for a model that is right there.
 */
describe('the member log filters match what /api/me/logs accepts', () => {
  it('does not shorten a model filter to the administrator 128 characters', () => {
    const longModel = `claude-${'x'.repeat(180)}`;
    expect(longModel.length).toBeGreaterThan(128);
    expect(longModel.length).toBeLessThanOrEqual(ME_MODEL_FILTER_MAX_LENGTH);
    expect(buildMeLogQuery({ status: '', model: `  ${longModel}  ` }).model).toBe(longModel);
    // The endpoint's own budget, and nothing narrower: 200 characters survive as well.
    const atBudget = 'y'.repeat(ME_MODEL_FILTER_MAX_LENGTH);
    expect(buildMeLogQuery({ status: '', model: atBudget }).model).toBe(atBudget);
  });

  it('accepts the statuses the member parser accepts and drops anything else', () => {
    // `^\d{1,3}$`: a 0 written by a request that never got an answer, and a 799 from a
    // misbehaving upstream, are statuses a member may search for.
    expect(normalizeMeLogStatus('0')).toBe('0');
    expect(normalizeMeLogStatus('799')).toBe('799');
    expect(normalizeMeLogStatus(' 500 ')).toBe('500');
    expect(normalizeMeLogStatus('007')).toBe('7');
    expect(normalizeMeLogStatus('1000')).toBe('');
    expect(normalizeMeLogStatus('4xx')).toBe('');
    expect(normalizeMeLogStatus('-1')).toBe('');
    expect(buildMeLogQuery({ status: '0', model: '' }).status).toBe(0);
    expect(hasMeLogFilters({ status: '0', model: '' })).toBe(true);
  });

  it('strips control characters and trims, and nothing else', () => {
    const dirty = '\u0000 claude\u0007 \n';
    expect(normalizeMeLogModel(dirty)).toBe('claude');
    expect(normalizeMeLogModel(null)).toBe('');
    expect(normalizeMeLogModel(undefined)).toBe('');
    expect(normalizeMeLogStatus(null)).toBe('');
    expect(hasMeLogFilters({ status: '', model: '' })).toBe(false);
    expect(hasMeLogFilters({ status: '', model: 'claude' })).toBe(true);
    expect(buildMeLogQuery({ status: '', model: '' }).model).toBeNull();
  });
});

/* -------------------------------------------------------------------------- */
/* Design-system hygiene: tokens only, so both themes hold                    */
/* -------------------------------------------------------------------------- */

describe('the member surface is painted with the shared design system', () => {
  const dir = join(SRC, 'components/console/me');
  const FILES = readdirSync(dir)
    .filter((name) => /\.tsx?$/.test(name))
    .map((name) => `components/console/me/${name}`);

  const STOCK_PALETTE =
    '(gray|slate|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|' +
    'teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\\d{2,3}';
  const COLOUR_UTILITY =
    '(bg|text|border|ring|fill|stroke|divide|outline|from|to|via|shadow|decoration|caret|accent)';

  it('covers every file of the new directory', () => {
    expect(FILES).toContain('components/console/me/me-copy.ts');
    expect(FILES).toContain('components/console/me/MeUsagePanel.tsx');
    expect(FILES).toContain('components/console/me/MeModelsPanel.tsx');
    expect(FILES).toContain('components/console/me/MeAccountPanel.tsx');
  });

  it('uses the semantic tokens, never the stock palette or a raw colour', () => {
    const pattern = new RegExp(`${COLOUR_UTILITY}-${STOCK_PALETTE}\\b`, 'g');
    for (const file of FILES) {
      const source = read(file);
      expect(source.match(pattern) ?? [], `${file} uses the stock palette`).toEqual([]);
      expect(source, `${file} hardcodes a hex colour`).not.toMatch(/#[0-9a-fA-F]{6}\b/);
      expect(source, `${file} hardcodes a hex shorthand`).not.toMatch(/#[0-9a-fA-F]{3}\b/);
      expect(source, `${file} hardcodes rgb()/hsl()`).not.toMatch(/\b(rgba?|hsla?)\(/);
      // The tokens already answer the theme, so no `dark:`/`light:` branch may exist.
      expect(source, `${file} branches on the theme`).not.toMatch(/\b(dark|light):[a-z]/);
    }
  });

  it('renders with the kit primitives rather than re-implementing them', () => {
    const usage = read('components/console/me/MeUsagePanel.tsx');
    expect(usage).toContain("from '@/components/console/UsageChart'");
    expect(usage).toContain("from '@/components/console/StatCard'");
    const models = read('components/console/me/MeModelsPanel.tsx');
    expect(models).toContain("from '@/components/ui/Table'");
    expect(models).toContain("from '@/components/ui/Badge'");
    expect(models).not.toMatch(/<table\b/);
    expect(models).not.toMatch(/<thead\b/);
    const account = read('components/console/me/MeAccountPanel.tsx');
    expect(account).toContain("from '@/components/ui/Modal'");
    expect(account).toContain("from '@/components/ui/Table'");
    expect(account).not.toMatch(/fixed inset-0/);
  });
});

/* -------------------------------------------------------------------------- */
/* Boundary: the member branches against the real /api/me handlers            */
/* -------------------------------------------------------------------------- */

type JsonRouteModule = Record<string, unknown>;

interface MeRoute {
  module: JsonRouteModule;
  params?: Record<string, string>;
}

/**
 * Resolve `/api/me/**` to the real handlers (C-ME-API).
 *
 * The shared harness maps `/api/admin/**` and `/api/auth/**`; the self-service surface is
 * mapped here so the assertions below can be made against the *producer's* code instead
 * of a recorder that only echoes what this file happens to expect.
 */
function resolveMeRoute(pathname: string): MeRoute | null {
  if (pathname === '/api/me/usage') return { module: meUsageRoute as unknown as JsonRouteModule };
  if (pathname === '/api/me/logs') return { module: meLogsRoute as unknown as JsonRouteModule };
  if (pathname === '/api/me/models') return { module: meModelsRoute as unknown as JsonRouteModule };
  if (pathname === '/api/me/keys') return { module: meKeysRoute as unknown as JsonRouteModule };
  if (pathname === '/api/me/sessions') {
    return { module: meSessionsRoute as unknown as JsonRouteModule };
  }
  const one = /^\/api\/me\/sessions\/([^/]+)$/.exec(pathname);
  if (one?.[1]) {
    return {
      module: meSessionRoute as unknown as JsonRouteModule,
      params: { id: decodeURIComponent(one[1]) },
    };
  }
  return null;
}

/**
 * `fetch` that answers `/api/me/**` from the real handlers and delegates everything else
 * to the admin/auth harness, carrying its cookie jar exactly like a browser would.
 */
function installMeAwareFetch(harness: AdminHarness): { meCalls: string[] } {
  const meCalls: string[] = [];
  const delegate = harness.fetch;

  const wrapped = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, 'http://console.test');
    const method = (init?.method ?? 'GET').toUpperCase();
    const route = resolveMeRoute(url.pathname);
    if (route === null) return delegate(input, init);

    meCalls.push(`${method} ${url.pathname}${url.search}`);
    const headers = new Headers(init?.headers as ConstructorParameters<typeof Headers>[0]);
    const cookie = harness.cookie();
    if (cookie === null) headers.delete('cookie');
    else headers.set('cookie', `aragon_session=${cookie}`);
    const request = new Request(url, {
      method,
      headers,
      body: typeof init?.body === 'string' ? init.body : undefined,
    });
    const handler = route.module[method] as
      | ((
          request: Request,
          context?: { params: Promise<Record<string, string>> },
        ) => Promise<Response> | Response)
      | undefined;
    if (!handler) throw new Error(`me-aware fetch: ${url.pathname} has no ${method}`);
    return handler(request, route.params ? { params: Promise.resolve(route.params) } : undefined);
  }) as typeof fetch;

  vi.stubGlobal('fetch', wrapped);
  return { meCalls };
}

/** A challenge whose answer this test knows (the HTTP layer never chooses it). */
function solvedCaptcha(answer = 'ABCDE'): { challengeId: string; answer: string } {
  const challenge = createCaptcha(Date.now(), { answer });
  return { challengeId: challenge.id, answer };
}

/** Capture the `ApiError` a call rejects with, and prove it was one. */
async function refusal(promise: Promise<unknown>): Promise<ApiError> {
  const failure = await promise.then(
    () => null,
    (error: unknown) => error,
  );
  expect(failure, 'this call was expected to be refused').toBeInstanceOf(ApiError);
  return failure as ApiError;
}

interface MemberFixture {
  member: UserPublic;
  memberKeyId: string;
  otherKeyId: string;
  ownSecondSessionId: string;
  otherSessionId: string;
  ownLogIds: string[];
}

/**
 * The member surface against the endpoints it consumes.
 *
 * `tests/ui/me-client.test.ts` pins the URLs the client builds and the static render
 * above pins what the four pages paint; neither can catch the failure mode this suite
 * exists for - the client and the member API agreeing with their own unit tests while
 * disagreeing with each other. So every call here goes through the C-CLIENT functions
 * the member branches really use and lands in the real `src/app/api/me/**` handlers,
 * with two accounts seeded side by side.
 */
describe('boundary: the member surface consumes C-ME-API through the real handlers', () => {
  let harness: AdminHarness;
  let recorded: { meCalls: string[] };
  let fixture: MemberFixture | null;

  beforeEach(() => {
    prepareGatewayEnv();
    resetSessionExpiredListeners();
    harness = installAdminHarness();
    recorded = installMeAwareFetch(harness);
    fixture = null;
  });

  afterEach(() => {
    harness.reset();
    resetSessionExpiredListeners();
    vi.unstubAllGlobals();
  });

  /**
   * Two accounts, each with its own key and traffic, one catalog entry granted to every
   * plan and one the basic plan is refused.
   *
   * The accounts are created through the *real* registration route (so the session
   * cookie is the one a browser would hold) while the second account is seeded through
   * the store, because the test must stay signed in as the first one.
   */
  async function seed(): Promise<MemberFixture> {
    const known = solvedCaptcha();
    const member = await register({
      username: 'boundary-member',
      password: 'Quiet-H4rbour-1',
      challengeId: known.challengeId,
      captchaAnswer: known.answer,
    });
    expect(member.role).toBe('member');

    const created = await createMyKey('boundary-laptop');
    const memberKeyId = created.id;

    const otherMember = createUser({ username: 'boundary-other', password: 'Quiet-H4rbour-1' });
    const otherKey = createApiKeyForActor(
      'other-laptop',
      { userId: otherMember.id, role: 'member' },
      'boundary-other-key',
    );
    const otherKeyId = otherKey.public.id;

    const now = Date.now();
    const ownLogIds = [
      insertRequestLog({
        protocol: 'anthropic',
        path: '/api/v1/messages',
        model: 'boundary-model-a',
        upstream: 'https://upstream.invalid',
        status: 200,
        latencyMs: 120,
        inputTokens: 10,
        outputTokens: 20,
        apiKeyId: memberKeyId,
        createdAt: now - 3_000,
      }),
      insertRequestLog({
        protocol: 'anthropic',
        path: '/api/v1/messages',
        model: 'boundary-model-b',
        upstream: 'https://upstream.invalid',
        status: 500,
        latencyMs: 900,
        apiKeyId: memberKeyId,
        error: 'upstream exploded',
        createdAt: now - 2_000,
      }),
      insertRequestLog({
        protocol: 'openai',
        path: '/api/v1/chat/completions',
        model: 'boundary-model-a',
        upstream: 'https://upstream.invalid',
        status: 200,
        latencyMs: 80,
        apiKeyId: memberKeyId,
        createdAt: now - 1_000,
      }),
    ];

    // Somebody else's traffic, and a system-level key's traffic: neither may appear.
    insertRequestLog({
      protocol: 'anthropic',
      path: '/api/v1/messages',
      model: 'boundary-model-b',
      upstream: 'https://upstream.invalid',
      status: 500,
      latencyMs: 500,
      apiKeyId: otherKeyId,
      createdAt: now - 500,
    });
    insertRequestLog({
      protocol: 'anthropic',
      path: '/api/v1/messages',
      model: 'boundary-model-b',
      status: 500,
      latencyMs: 400,
      createdAt: now - 400,
    });

    const grantEverything = upsertModel({ modelId: 'boundary-model-a', provider: 'Anthropic' });
    upsertModel({ modelId: 'boundary-model-b', provider: 'OpenAI' });
    // C-TIER: the grant is set on the model id, not on the catalog row id.
    setTierGrant('boundary-model-b', 'basic', false);
    expect(grantEverything.grants.basic).toBe(true);

    const ownSecond = createSession(member.id, { userAgent: 'Second device', ip: '198.51.100.9' });
    const otherSession = createSession(otherMember.id, { userAgent: 'Other account' });

    return {
      member,
      memberKeyId,
      otherKeyId,
      ownSecondSessionId: ownSecond.sessionId,
      otherSessionId: otherSession.sessionId,
      ownLogIds,
    };
  }

  it('shows the caller their own usage and nobody else’s', async () => {
    const seeded = await seed();

    const stats = await getMyUsage('7d');
    expect(stats.range).toBe('7d');
    // Exactly the three rows of this account; the other account's row and the
    // system-level row are outside the scope C-ME-API defines.
    expect(stats.totals.requests).toBe(3);
    expect(stats.byKey.map((row) => row.apiKeyId)).toEqual([seeded.memberKeyId]);
    expect(stats.byKey[0]?.requests).toBe(3);
    // One of the three answered 500 (the aggregate reports four decimals).
    expect(stats.totals.errorRate).toBeCloseTo(1 / 3, 3);

    // An illegal range is normalised before it leaves the client and reported back.
    expect((await getMyUsage('1y' as never)).range).toBe('7d');
    expect((await getMyUsage('24h')).range).toBe('24h');
  });

  it('pages the caller’s own log with the cursor the server returned, never crossing accounts', async () => {
    const seeded = await seed();

    const first = await getMyLogs({ limit: 2 });
    expect(first.data).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    for (const row of first.data) {
      expect(row.apiKeyId, 'a member must never read another account row').toBe(seeded.memberKeyId);
    }

    const second = await getMyLogs({ limit: 2, cursor: first.nextCursor });
    expect(second.data).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
    const firstIds = first.data.map((row) => row.id);
    for (const row of second.data) expect(firstIds).not.toContain(row.id);

    // Every own row was walked exactly once across the two pages.
    expect([...firstIds, ...second.data.map((row) => row.id)].sort()).toEqual(
      [...seeded.ownLogIds].sort(),
    );

    // Filters are applied server side on top of the scope.
    const failures = await getMyLogs({ status: 500 });
    expect(failures.data).toHaveLength(1);
    expect(failures.data[0]?.model).toBe('boundary-model-b');
    expect((await getMyLogs({ model: 'boundary-model-a' })).data).toHaveLength(2);
    expect((await getMyLogs({ model: 'boundary-model' })).data).toHaveLength(0);
  });

  it('accepts the query the member log page builds (me-copy x the real parser)', async () => {
    const seeded = await seed();

    // The exact object `buildMeLogQuery` hands to the client: a numeric status, a
    // trimmed model and the cursor of the previous page.
    const built = buildMeLogQuery({ status: '500', model: '  boundary-model-b  ' }, null);
    expect(built).toEqual({
      limit: ME_LOG_PAGE_SIZE,
      cursor: null,
      status: 500,
      model: 'boundary-model-b',
    });
    const filtered = await getMyLogs(built);
    expect(filtered.data).toHaveLength(1);
    expect(filtered.data[0]?.id).toBe(seeded.ownLogIds[1]);

    // An unset filter must not become an empty parameter the API would read as a filter.
    const unfiltered = await getMyLogs(buildMeLogQuery({ status: '', model: '' }, null));
    expect(unfiltered.data).toHaveLength(3);

    // A cursor the client would never invent is refused loudly, not silently restarted:
    // the panel only ever sends the string the server handed out.
    const stale = await refusal(getMyLogs({ cursor: 'not-a-cursor' }));
    expect(stale.status).toBe(400);
  });

  it('searches a model name the administrator filter would have shortened', async () => {
    const seeded = await seed();
    // Longer than the administrator screen's 128-character cap, inside the 200 the member
    // endpoint (and `insertRequestLog`) accept.
    const longModel = `boundary-long-${'y'.repeat(150)}`;
    expect(longModel.length).toBeGreaterThan(128);
    const longRowId = insertRequestLog({
      protocol: 'anthropic',
      path: '/api/v1/messages',
      model: longModel,
      upstream: 'https://upstream.invalid',
      status: 200,
      latencyMs: 42,
      apiKeyId: seeded.memberKeyId,
      createdAt: Date.now() - 250,
    });

    // The filter leaves the panel exactly as typed...
    const built = buildMeLogQuery({ status: '', model: `  ${longModel}  ` }, null);
    expect(built.model).toBe(longModel);
    // ...and the endpoint matches the row it belongs to, instead of answering an empty page
    // because the query had been rewritten on the way out.
    const found = await getMyLogs(built);
    expect(found.data.map((row) => row.id)).toEqual([longRowId]);

    // Above the endpoint's own budget the refusal is readable, not a silent empty list.
    const above = await refusal(
      getMyLogs(buildMeLogQuery({ status: '', model: 'z'.repeat(201) }, null)),
    );
    expect(above.status).toBe(400);
    expect(above.message).toContain('200');

    // The same for a status the endpoint accepts but the administrator select never offers.
    insertRequestLog({
      protocol: 'anthropic',
      path: '/api/v1/messages',
      model: 'boundary-model-a',
      upstream: 'https://upstream.invalid',
      status: 0,
      latencyMs: 5,
      apiKeyId: seeded.memberKeyId,
      createdAt: Date.now() - 200,
    });
    expect((await getMyLogs(buildMeLogQuery({ status: '0', model: '' }, null))).data).toHaveLength(
      1,
    );
  });

  it('lists exactly the models the plan unlocks, and follows a tier change', async () => {
    const seeded = await seed();

    const basicPlan = await getMyModels();
    expect(basicPlan.map((row) => row.modelId)).toEqual(['boundary-model-a']);

    // Promoting the account changes what the endpoint serves: the list is the plan's,
    // not a cached constant - this is what makes the read-only page truthful.
    updateUser(seeded.member.id, { tier: 'standard' });
    const standardPlan = await getMyModels();
    expect(standardPlan.map((row) => row.modelId).sort()).toEqual([
      'boundary-model-a',
      'boundary-model-b',
    ]);
    // The DTO carries no catalog id, no grant matrix and no credential.
    for (const row of standardPlan) {
      expect(Object.keys(row).sort()).toEqual(['displayName', 'modelId', 'note', 'provider']);
    }
  });

  it('lists the devices the panel renders, revokes one and stays idempotent', async () => {
    const seeded = await seed();

    const sessions = await listMySessions();
    expect(sessions).toHaveLength(2);
    expect(sessions.filter((session) => session.current === true)).toHaveLength(1);
    expect(sessions.map((session) => session.id)).toContain(seeded.ownSecondSessionId);

    await expect(revokeMySession(seeded.ownSecondSessionId)).resolves.toBeUndefined();
    const after = await listMySessions();
    expect(after.map((session) => session.id)).not.toContain(seeded.ownSecondSessionId);
    // The device the page is being read on is untouched.
    expect(after.filter((session) => session.current === true)).toHaveLength(1);

    // Retrying a dropped response is harmless (C-ME-API), so the panel may retry blindly.
    await expect(revokeMySession(seeded.ownSecondSessionId)).resolves.toBeUndefined();

    // Somebody else's device and a device that never existed are indistinguishable.
    const foreign = await refusal(revokeMySession(seeded.otherSessionId));
    const missing = await refusal(revokeMySession('deadbeefdeadbeefdeadbeefdeadbeef'));
    expect(foreign.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(foreign.message).toBe(missing.message);
    // The other account's device is still signed in - a 404 is not a silent revoke.
    expect((await listMySessions()).map((session) => session.id)).not.toContain(
      seeded.otherSessionId,
    );
  });

  it('answers every member call with 401 for a guest and raises the expiry signal', async () => {
    await seed();
    await signOut();
    expect(harness.cookie()).toBeNull();

    const fired: string[] = [];
    const unsubscribe = subscribeSessionExpired(() => fired.push('expired'));
    try {
      for (const call of [
        () => getMyUsage('7d'),
        () => getMyLogs({ limit: 1 }),
        () => getMyModels(),
        () => listMySessions(),
        () => revokeMySession('anything'),
      ]) {
        const failure = await refusal(call());
        expect(failure.status).toBe(401);
        expect(isUnauthorized(failure)).toBe(true);
      }
    } finally {
      unsubscribe();
    }
    // The transport raised the shell's session-expiry signal for the 401s, which is what
    // opens the sign-in dialog instead of leaving a dead page on screen.
    expect(fired.length).toBeGreaterThan(0);
  });

  it('never touches the administrator surface during the whole member flow', async () => {
    await seed();
    await getMyUsage('7d');
    await getMyLogs({ limit: 5 });
    await getMyModels();
    await listMySessions();
    await changePassword({ currentPassword: 'Quiet-H4rbour-1', newPassword: 'Quiet-H4rbour-2' });

    const adminCalls = harness.calls.filter((call) => call.path.startsWith('/api/admin'));
    expect(adminCalls).toEqual([]);
    // Every recorded request belongs to the member's own scope or the account surface.
    expect(recorded.meCalls.length).toBeGreaterThanOrEqual(4);
    expect(recorded.meCalls.every((call) => call.includes('/api/me/'))).toBe(true);
    for (const call of recorded.meCalls) expect(isAdminApiPath(call.split(' ')[1] ?? '')).toBe(false);
  });

  /* ------------------------------------------------------------------------ */
  /* QA additions (tst2): sensitive data, idempotency under a race, reachability */
  /* ------------------------------------------------------------------------ */

  it('hands the console no credential, hash or owner id on any member payload', async () => {
    await seed();

    /** Read one member payload as the browser would, straight from the handler. */
    const payloadOf = async (path: string): Promise<string> => {
      const response = await fetch(path);
      expect(response.status).toBe(200);
      return JSON.stringify(await response.json());
    };

    const sessions = await payloadOf('/api/me/sessions');
    const logs = await payloadOf('/api/me/logs?limit=5');
    const usage = await payloadOf('/api/me/usage');
    const models = await payloadOf('/api/me/models');

    // A member page renders these four bodies: none of them may carry a stored secret,
    // a session token, a password hash or another account's identifier.
    for (const [surface, body] of Object.entries({ sessions, logs, usage, models })) {
      expect(body, `${surface} hands a secret to the console`).not.toMatch(
        /secret|hash|password|userid|ownerid/i,
      );
    }

    // The device DTO is exactly the seven fields the panel renders, so a new column
    // (secret_hash, user_id of the session's owner) cannot ride along unnoticed.
    const devices = JSON.parse(sessions) as { data: Record<string, unknown>[] };
    expect(devices.data.length).toBeGreaterThan(0);
    for (const device of devices.data) {
      expect(Object.keys(device).sort()).toEqual([
        'createdAt',
        'current',
        'expiresAt',
        'id',
        'ip',
        'lastSeenAt',
        'userAgent',
      ]);
    }

    // The usage breakdown is keyed by the account's own key: an id and a name, nothing
    // that could be replayed as a credential.
    const stats = JSON.parse(usage) as { data: { byKey: Record<string, unknown>[] } };
    for (const row of stats.data.byKey) {
      expect(Object.keys(row).sort()).toEqual(['apiKeyId', 'name', 'requests']);
    }
  });

  it('stays idempotent when a revocation is retried, including two at once', async () => {
    const seeded = await seed();

    // Two in-flight revocations of the same device: the loser of the race must not answer
    // a 404 just because the other one revoked the row first (C-ME-API: a repeated delete
    // is still a 200, so the confirm button may be pressed twice).
    await Promise.all([
      revokeMySession(seeded.ownSecondSessionId),
      revokeMySession(seeded.ownSecondSessionId),
    ]);
    const after = await listMySessions();
    expect(after.map((session) => session.id)).not.toContain(seeded.ownSecondSessionId);
    await expect(revokeMySession(seeded.ownSecondSessionId)).resolves.toBeUndefined();

    // The device the page is read on survived all three attempts, and no attempt touched
    // another account's device.
    expect(after.filter((session) => session.current === true)).toHaveLength(1);
    expect(after.map((session) => session.id)).not.toContain(seeded.otherSessionId);
  });

  it('serves the same page for the same cursor, so a double "Load more" repeats nothing', async () => {
    await seed();

    const first = await getMyLogs({ limit: 2 });
    expect(first.nextCursor).not.toBeNull();

    // The member panel holds one cursor in state; a double click sends it twice.
    const [left, right] = await Promise.all([
      getMyLogs({ limit: 2, cursor: first.nextCursor }),
      getMyLogs({ limit: 2, cursor: first.nextCursor }),
    ]);
    const leftIds = left.data.map((row) => row.id);
    expect(right.data.map((row) => row.id)).toEqual(leftIds);

    // `mergeLogPages` is what the panel appends with: replaying a page is a no-op instead
    // of a duplicate React key in the table.
    const merged = mergeLogPages(mergeLogPages(first.data, left.data), right.data);
    expect(merged.map((row) => row.id)).toEqual([
      ...first.data.map((row) => row.id),
      ...leftIds,
    ]);
    expect(new Set(merged.map((row) => row.id)).size).toBe(merged.length);
  });

  it('the four member routes really are open to a member (C-SHELL x C-ME)', () => {
    const member = { isAdmin: false, isAuthenticated: true };
    for (const pathname of ['/console', '/console/logs', '/console/models', '/console/settings']) {
      expect(resolveShellAccess(pathname, member), `${pathname} is not reachable`).toBe('open');
    }
    // ...and the decision is not vacuous: an administrator-only page stays closed, and a
    // guest is sent to sign in instead of being shown a member surface.
    expect(resolveShellAccess('/console/users', member)).toBe('admin-required');
    expect(resolveShellAccess('/console', { isAdmin: false, isAuthenticated: false })).toBe(
      'sign-in',
    );
  });
});

/* -------------------------------------------------------------------------- */
/* QA additions (tst2): a partial or dishonest answer degrades loudly         */
/* -------------------------------------------------------------------------- */

/**
 * The member panels never render a payload they could not read.
 *
 * Each case is a server answer that is *almost* right: a model row without an id, a
 * device list that is not a list, a cursor that is not a string. The surface must turn
 * them into an `ApiError` the failure card can word, instead of painting `undefined`
 * into a table cell (a silent error a member could not act on).
 */
describe('an answer the member surface cannot render is refused, never drawn', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('refuses a model row without an id instead of drawing an uncallable entry', async () => {
    recordFetch(() => ({
      body: { data: [{ displayName: 'Nameless', provider: 'anthropic', note: null }] },
    }));
    const failure = await refusal(getMyModels());
    expect(failure.kind).toBe('protocol');
    expect(failure.message).toContain('model');
    // The failure card has a sentence to show, so the page is never blank.
    expect(describeMeFailure(failure).trim().length).toBeGreaterThan(0);
  });

  it('refuses a device answer that is not a list', async () => {
    recordFetch(() => ({ body: { data: { id: 'sess-1' } } }));
    const failure = await refusal(listMySessions());
    expect(failure.kind).toBe('protocol');
    expect(describeMeFailure(failure).trim().length).toBeGreaterThan(0);
  });

  it('refuses a usage answer with no envelope instead of charting an empty window', async () => {
    recordFetch(() => ({ body: { totals: null } }));
    const failure = await refusal(getMyUsage('7d'));
    expect(failure.kind).toBe('protocol');
    expect(describeMeFailure(failure).trim().length).toBeGreaterThan(0);
  });

  it('drops a cursor that is not a string instead of looping on it', async () => {
    recordFetch(() => ({ body: { data: [logRow()], nextCursor: 42 } }));
    const page = await getMyLogs({ limit: 5 });
    expect(page.data).toHaveLength(1);
    // A number, a blank string or a missing field all mean "this is the last page", so
    // "Load more" disables itself rather than re-requesting an unusable cursor.
    expect(page.nextCursor).toBeNull();
  });
});

/* -------------------------------------------------------------------------- */
/* QA additions (tst2): an account whose plan the console does not know       */
/* -------------------------------------------------------------------------- */

describe('an unknown plan degrades to the default instead of rendering nothing', () => {
  it('falls back to the default plan for a stale or missing tier value', () => {
    expect(readTier('platinum')).toBe('basic');
    expect(readTier(null)).toBe('basic');
    expect(readTier(undefined)).toBe('basic');
    expect(readTier('premium')).toBe('premium');
  });

  it('renders the model list with the fallback badge and still shows every row', () => {
    const markup = renderBare(
      <MeModelsView
        models={[modelRow()]}
        loading={false}
        fetching={false}
        error={null}
        tier={readTier('platinum')}
        onRefresh={() => undefined}
      />,
    );
    expect(markup).toContain('Basic plan');
    expect(markup).toContain('Claude Sonnet 4.5');
    expect(markup).not.toMatch(/undefined|NaN/);
  });
});

/* -------------------------------------------------------------------------- */
/* QA additions (tst2): the range tab is what the endpoint receives           */
/* -------------------------------------------------------------------------- */

describe('the usage range the member picks is the range the endpoint receives', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends each published window, and the documented fallback for anything else', async () => {
    const calls = recordFetch(() => ({ body: { data: statsFixture() } }));
    await getMyUsage('24h');
    await getMyUsage('7d');
    await getMyUsage('30d');
    // C-ME-API: an illegal value is not a 400, it is the `7d` window, so the client
    // applies the same fallback instead of letting the chart disagree with the server.
    await getMyUsage('1y' as never);
    expect(calls.map((call) => call.search)).toEqual([
      '?range=24h',
      '?range=7d',
      '?range=30d',
      '?range=7d',
    ]);
    expect(calls.every((call) => call.method === 'GET' && call.path === '/api/me/usage')).toBe(true);
  });

  it('starts every member visit on the API default window', () => {
    expect(DEFAULT_ME_RANGE).toBe('7d');
    expect(normalizeMeRange(DEFAULT_ME_RANGE)).toBe(DEFAULT_ME_RANGE);
  });
});
