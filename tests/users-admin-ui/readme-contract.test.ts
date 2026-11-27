/**
 * README / index contract: documentation is a deliverable, so every chapter this run
 * promises is asserted here against the code that backs it - the role model and endpoint
 * table (§7), the shell a member really meets (§7.5), the tier matrix (§8), model routing
 * (§9: strategies, cooldown ladder, pool limits, prompt injection, tables, endpoints,
 * protocol boundary), the brand assets (§12), the corrected limits (§13) and
 * `.claude-index/index.md` itself. Numbers are read out of the kernel (`NAV_ITEMS`,
 * `ROUTING_STRATEGIES`, the route validators, `ADDITIVE_COLUMNS`, the handler tree) instead
 * of restated by hand, so prose that stops following the code goes red here.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AuthSnapshot } from '@/components/auth/auth-machine';
import { AuthProvider } from '@/components/auth/AuthProvider';
import { AuthGuard } from '@/components/console/AuthGuard';
import { NAV_ITEMS, resolveShellAccess } from '@/components/console/nav';
import { SettingsPanel } from '@/components/console/SettingsPanel';
import type { UserPublic } from '@/components/console/types';
import { USER_SEARCH_DEBOUNCE_MS } from '@/components/console/users/user-copy';
import { ToastProvider } from '@/components/ui/Toast';
import { ADDITIVE_COLUMNS, SCHEMA_DDL } from '@/lib/db';
import * as modelRoutes from '@/lib/model-routes';
import {
  ROUTE_CATALOG_PROVIDER,
  ROUTE_COOLDOWN_FIRST_MS,
  ROUTE_COOLDOWN_REPEAT_MS,
  ROUTE_COOLDOWN_SECOND_MS,
  ROUTE_DESCRIPTION_MAX_LENGTH,
  ROUTE_DISPLAY_NAME_MAX_LENGTH,
  ROUTE_MAX_ATTEMPTS_MAX,
  ROUTE_MAX_ATTEMPTS_MIN,
  ROUTE_PUBLIC_MODEL_ID_MAX_LENGTH,
  ROUTE_SYSTEM_PROMPT_MAX_LENGTH,
  ROUTE_TARGET_WEIGHT_MAX,
  ROUTE_TARGET_WEIGHT_MIN,
  ROUTE_TARGETS_MAX,
  ROUTE_TARGETS_MIN,
  ROUTING_STRATEGIES,
} from '@/lib/model-routes';
import { classifyUpstreamStatus } from '@/lib/upstream';
import * as consoleClient from '@/components/console/api';
vi.mock('next/navigation', () => ({
  usePathname: () => '/console/settings',
  useRouter: () => ({
    replace: () => undefined,
    refresh: () => undefined,
    push: () => undefined,
  }),
}));

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const README = readFileSync(fileURLToPath(new URL('../../README.md', import.meta.url)), 'utf8');
/** The two index documents phase docs-sync owns; every block below reads this one copy. */
const INDEX = readFileSync(join(REPO_ROOT, '.claude-index/index.md'), 'utf8');
/** `request_logs` columns the migration adds (routing + credential pool; §14 adds egress). */
const LOG_COLUMNS = [
  'route_id', 'route_model', 'upstream_model', 'attempts', 'credential_id', 'credential_attempts',
  'trace_id']; // C-TRACE (spec §6.2)
const MEDIA_LOG_COLUMNS = [
  'capability', 'capability_provider_id', 'job_id', 'asset_id', 'user_id', 'capability_units',
  'agent_applied', 'error_detail']; // Agent layer column, then the media failure sentence
const INDEX_CONFIG = readFileSync(join(REPO_ROOT, '.claude-index/config.md'), 'utf8');

/** The text of one heading block, up to the next heading of the same or a higher level. */
function sectionOf(heading: string): string {
  const start = README.indexOf(heading);
  expect(start, `README is missing ${heading}`).toBeGreaterThanOrEqual(0);
  const rest = README.slice(start + heading.length);
  const end = rest.search(/\n###? /);
  return end === -1 ? rest : rest.slice(0, end);
}

/** One whole level-two chapter: from its heading to the next `## ` (or EOF). */
function chapterOf(heading: string): string {
  const start = README.indexOf(heading);
  expect(start, `README is missing ${heading}`).toBeGreaterThanOrEqual(0);
  const rest = README.slice(start + heading.length);
  const end = rest.search(/\n## /);
  return end === -1 ? rest : rest.slice(0, end);
}

function account(overrides: Partial<UserPublic> = {}): UserPublic {
  return {
    id: 'user-1',
    username: 'member-one',
    displayName: 'Member One',
    role: 'member',
    status: 'active',
    tier: 'basic',
    createdAt: '2025-01-02T03:04:05.000Z',
    updatedAt: '2025-01-02T03:04:05.000Z',
    lastLoginAt: null,
    ...overrides,
  };
}

const MEMBER = account();
const ADMIN = account({ id: 'user-admin', username: 'admin', role: 'admin' });

/** Render the real shell around the real settings page, as a browser receives it. */
function renderSettings(state: Partial<AuthSnapshot>): string {
  const body = createElement(SettingsPanel);
  const shell = createElement(AuthGuard, { children: body });
  const provider = createElement(AuthProvider, { initialState: state, children: shell });
  return renderToStaticMarkup(createElement(ToastProvider, { children: provider }));
}

describe('README documents the user system this package ships (acceptance 7)', () => {
  it('has the user-system chapter with its role model and endpoint table', () => {
    for (const heading of [
      '## 7. 用户系统', '### 7.1 角色模型', '### 7.2 端点表', '### 7.3 验证码策略', '### 7.5 注册开关',
    ]) {
      expect(README, `README is missing ${heading}`).toContain(heading);
    }
    for (const role of ['游客', '`member`', '`admin`']) {
      expect(README, `README does not describe ${role}`).toContain(role);
    }
  });

  it('lists every account endpoint the console calls', () => {
    for (const endpoint of [
      '/api/auth/captcha', '/api/auth/session', '/api/auth/login', '/api/auth/register',
      '/api/auth/logout', '/api/auth/password', '/api/admin/users',
      '/api/admin/users/[id]/password', '/api/admin/settings',
    ]) {
      expect(README, `README has no row for ${endpoint}`).toContain(endpoint);
    }
    for (const fact of ['?limit&cursor&search&role&status', '`limit` 上限 100']) {
      expect(README, `README does not document ${fact}`).toContain(fact);
    }
  });

  it('states the captcha policy and the /api/admin/session exception', () => {
    for (const fact of ['5 分钟', '5 次', '成功即消费', '验证码']) {
      expect(README, `README does not state ${fact}`).toContain(fact);
    }
    expect(README).toContain('### 7.4 `/api/admin/session`');
    expect(README).toContain('自动化');
  });

  it('documents the numbers the panel actually uses', () => {
    expect(README).toContain(`${USER_SEARCH_DEBOUNCE_MS}ms`);
    expect(README).toContain('Load more');
    expect(README).toContain('ConfirmDialog');
    expect(README).toContain('Allow self-registration');
  });
});

/**
 * Regression (rework 3.1 + shell-access): §7.5 used to promise a read-only settings page
 * while `AuthGuard` masked every panel for a member. The sentence was fixed, and
 * `/console/settings` became a member surface, so prose and shell must now agree in both
 * directions - the member really gets the read-only page, the mask stays for the pages that
 * manage the instance.
 */
describe('rework 3.1 + shell-access: §7.5 describes the screen a member really meets', () => {
  const switchSection = sectionOf('### 7.5 注册开关');

  it('documents the read-only settings page the shell really mounts', () => {
    const member = renderSettings({ status: 'authenticated', user: { ...MEMBER } });
    // The page, not the mask: `/console/settings` is a member surface now.
    expect(member).not.toContain('Administrator access required');
    expect(member).toContain('Allow self-registration');
    expect(member).toContain('read-only:');
    // Read-only in the strict sense: a member never gets the administrator control.
    expect(member).not.toContain('role="switch"');

    // The paragraph says the same thing, and names the modules it describes.
    expect(switchSection).toContain('只读');
    expect(switchSection).toContain('AuthGuard');
    expect(switchSection).toContain('SettingsPanel');
    expect(switchSection).toContain('/console/settings');
    // The retired claims must not come back.
    expect(switchSection).not.toContain('只看到当前状态');
    expect(switchSection).not.toContain('非管理员在设置页只看到');
    expect(switchSection).not.toContain('非管理员没有');
    expect(switchSection).not.toContain('不是线上 `member`');
  });

  it('keeps the mask documented, scoped to the pages that manage the instance', () => {
    expect(switchSection).toContain('Administrator access required');
    for (const page of ['/console/users', '/console/keys', '/console/providers']) {
      expect(switchSection, `§7.5 does not name ${page}`).toContain(page);
    }
    // The same read-only branch, rendered without the shell, still degrades the same way.
    const bare = renderToStaticMarkup(
      createElement(ToastProvider, {
        children: createElement(AuthProvider, {
          initialState: { status: 'authenticated', user: { ...MEMBER } },
          children: createElement(SettingsPanel),
        }),
      }),
    );
    expect(bare).toContain('read-only:');
    expect(bare).not.toContain('role="switch"');
  });

  it('points at the files that pin the shell behaviour', () => {
    expect(switchSection).toContain('tests/users-admin-ui/users-shell-access.test.tsx');
    expect(switchSection).toContain('tests/ui/member-shell.test.tsx');
  });

  it('keeps the administrator switch documented and rendered', () => {
    const admin = renderSettings({
      status: 'authenticated',
      user: { ...ADMIN },
      registrationEnabled: true,
    });
    expect(admin).toContain('Allow self-registration');
    expect(admin).toContain('role="switch"');
    expect(switchSection).toContain('Allow self-registration');
    expect(switchSection).toContain('PATCH /api/admin/settings');
  });
});

/**
 * Tier UI acceptance 7: §8 is asserted item by item - the three plans, the default-open
 * rule, the 403 and the list filter, self-service credentials, the system-level key
 * exception and the "a sync never resets a grant" promise - because each is a behaviour a
 * reader relies on at 3am when they tighten a tier.
 */
describe('§8 documents the tier system the console ships (acceptance 7)', () => {
  /** The whole chapter: from its heading to the next level-two heading. */
  function tierChapter(): string {
    const heading = '## 8. 用户档位与模型授权';
    const start = README.indexOf(heading);
    expect(start, `README is missing ${heading}`).toBeGreaterThanOrEqual(0);
    const rest = README.slice(start + heading.length);
    const end = rest.search(/\n## /);
    return end === -1 ? rest : rest.slice(0, end);
  }

  const tierSection = tierChapter();

  it('has the chapter with a subsection per subject', () => {
    for (const heading of [
      '## 8. 用户档位与模型授权', '### 8.1 三档语义', '### 8.2 新增模型默认三档全开', '### 8.3 转发 403 与列表过滤',
      '### 8.4 管理员接口', '### 8.5 普通用户自助凭证', '### 8.6 控制台界面', '### 8.7 curl 示例',
    ]) {
      expect(README, `README is missing ${heading}`).toContain(heading);
    }
  });

  it('explains the three plans and that they are not inherited', () => {
    for (const plan of ['`basic`', '`standard`', '`premium`']) {
      expect(tierSection, `§8 does not name ${plan}`).toContain(plan);
    }
    expect(tierSection).toContain('由低到高');
    expect(tierSection).toContain('只有这三个值');
    // C-TIER: the plan belongs to the account, not to the key.
    expect(tierSection).toContain('不属于 key');
    expect(tierSection).toContain('`admin` 账号本身不受档位限制');
  });

  it('states the default-open rule for both ways a model can arrive', () => {
    expect(tierSection).toContain('三档全开');
    expect(tierSection).toContain('手工添加');
    expect(tierSection).toContain('从上游同步进来的模型同样是全开');
    // The switch defaults the operator sees, named as the matrix renders them.
    expect(tierSection).toContain('`basic`/`standard`/`premium` 三列开关初始都是**开**');
  });

  it('documents the 403, the list filter and the self-service surface', () => {
    expect(tierSection).toContain('403');
    expect(tierSection).toContain('不碰上游');
    expect(tierSection).toContain('按档过滤');
    expect(tierSection).toContain('`enabled = 1`');
    // The system-level key exception and the fail-closed edge.
    expect(tierSection).toContain('系统级 key 例外');
    expect(tierSection).toContain('`owner_user_id IS NULL`');
    expect(tierSection).toContain('fail-closed');
    // Self-service credentials: one plaintext response, no foreign key.
    expect(tierSection).toContain('明文只在这一条响应里');
    expect(tierSection).toContain('只能操作自己的 key');
    expect(tierSection).toContain('不泄露存在性');
  });

  it('promises that a sync never resets a grant or re-enables a model', () => {
    expect(tierSection).toContain('**三档授权与 `enabled` 原样保留**');
    // ... and the same promise for a repeated POST of the same modelId.
    expect(tierSection).toContain('不会重置三档授权');
  });

  it('lists every endpoint the two new screens call', () => {
    for (const endpoint of [
      '`/api/admin/models`', '`/api/admin/models/[id]`', '`/api/admin/models/[id]/grants`',
      '`/api/admin/models/grants`', '`/api/admin/models/sync`', '`/api/me/keys`',
      '`/api/me/keys/[id]`',
    ]) {
      expect(tierSection, `§8 has no row for ${endpoint}`).toContain(endpoint);
    }
    // The guards the console relies on.
    expect(tierSection).toContain('`withAdmin`');
    expect(tierSection).toContain('`withAuth`');
  });

  it('describes the screens and names the tests that cover them', () => {
    expect(tierSection).toContain('/console/models');
    expect(tierSection).toContain('/console/my-keys');
    expect(tierSection).toContain('Administrator access required');
    expect(tierSection).toContain('CopyButton');
    expect(tierSection).toContain('ConfirmDialog');
    expect(tierSection).toContain('`Tier` 列');
    for (const file of [
      'tests/ui/tier-nav.test.ts', 'tests/ui/tier-client.test.ts',
      'tests/ui/tier-ui-render.test.tsx',
    ]) {
      expect(tierSection, `§8.8 does not point at ${file}`).toContain(file);
    }
  });
});

/**
 * docs-sync acceptance: §9 is the model-routing chapter and has to describe the kernel that
 * ships. Every number below is read from the module the chapter describes (cooldown ladder,
 * pool/attempt/prompt limits, the schema, the strategy list, the nav item), so this is a
 * contract instead of a copy of the prose.
 */
describe('§9 documents model routing as the code implements it (acceptance 4)', () => {
  const routing = chapterOf('## 9. 模型路由（虚拟模型 / 聚合模型）');

  it('has the chapter with one subsection per subject', () => {
    for (const heading of [
      '## 9. 模型路由（虚拟模型 / 聚合模型）', '### 9.1 对外模型名 vs 上游真实模型名', '### 9.2 三种策略', '### 9.3 故障切换与冷却',
      '### 9.4 系统提示词注入', '### 9.5 响应里的模型名回写', '### 9.6 协议边界：目标必须同协议', '### 9.7 档位矩阵同样作用于对外模型名',
      '### 9.8 数据模型：四张新表 + `request_logs` 四列', '### 9.9 管理端端点表（`/api/admin/model-routes/**`）',
      '### 9.10 控制台 `/console/routes`', '### 9.11 验收与测试落点',
    ]) {
      expect(README, `README is missing ${heading}`).toContain(heading);
    }
  });

  it('separates the public model name from the upstream model name', () => {
    expect(routing).toContain('`model_routes.public_model_id`');
    expect(routing).toContain('`model_route_targets.upstream_model_id`');
    expect(routing).toContain('对外模型名');
    expect(routing).toContain('上游真实模型名');
  });

  it('names every strategy the kernel accepts', () => {
    for (const strategy of ROUTING_STRATEGIES) {
      expect(routing, `§9 does not document ${strategy}`).toContain(`\`${strategy}\``);
    }
    // The picker order starts with the default, and the chapter says so.
    expect(routing).toContain(`\`${ROUTING_STRATEGIES[0]}\`（默认）`);
  });

  it('states the pool and attempt limits the validators actually enforce', () => {
    expect(routing).toContain(`${ROUTE_TARGETS_MIN}–${ROUTE_TARGETS_MAX} 个`);
    expect(routing).toContain(`${ROUTE_MAX_ATTEMPTS_MIN}–${ROUTE_MAX_ATTEMPTS_MAX}`);
    expect(routing).toContain(`≤ ${ROUTE_SYSTEM_PROMPT_MAX_LENGTH} 字符`);
    // The rest of the §9.1 constraint list, quoted from the validators' own ceilings.
    expect(routing).toContain(`权重 ${ROUTE_TARGET_WEIGHT_MIN}–${ROUTE_TARGET_WEIGHT_MAX}`);
    expect(routing).toContain(`\`description\` ≤ ${ROUTE_DESCRIPTION_MAX_LENGTH}`);
    expect(routing).toContain(`\`displayName\` ≤ ${ROUTE_DISPLAY_NAME_MAX_LENGTH}`);
    expect(routing).toContain(`对外模型名 ≤ ${ROUTE_PUBLIC_MODEL_ID_MAX_LENGTH}`);
  });

  it('states the cooldown ladder the kernel ships', () => {
    expect(routing).toContain('routeCooldownForFailures');
    expect(routing).toContain(`${ROUTE_COOLDOWN_FIRST_MS / 1000} 秒`);
    expect(routing).toContain(`${ROUTE_COOLDOWN_SECOND_MS / 60_000} 分钟`);
    expect(routing).toContain(`${ROUTE_COOLDOWN_REPEAT_MS / 60_000} 分钟`);
    // Reordered, never removed: a cooled-down target is still the last resort.
    expect(routing).toContain('永远不会被摘下');
  });

  it('matches the "upstream answer" table to the classifier that decides failover', () => {
    const verdicts: [number, string][] = [
      [201, 'success'], [204, 'success'], [304, 'success'],
      [408, 'retry'], [429, 'retry'], [503, 'retry'],
      [400, 'final'], [404, 'final'], [422, 'final'],
      // "Response 表达不了的状态码" is a retry, not a client error.
      [100, 'retry'], [600, 'retry'],
    ];
    for (const [status, verdict] of verdicts) {
      expect(classifyUpstreamStatus(status), `§9.3 says ${status} is ${verdict}`).toBe(verdict);
    }
    for (const row of ['2xx', '408 / 429 / 5xx', '非 429 的 4xx']) {
      expect(routing, `§9.3 has no "${row}" row`).toContain(row);
    }
  });

  it('documents the system prompt injection of both protocols', () => {
    expect(routing).toContain('{role:"system"');
    expect(routing).toContain('`system`');
    expect(routing).toContain('不碰请求体');
    expect(routing).toContain('只增不替换');
  });

  it('documents the model-name rewrite of the response', () => {
    expect(routing).toContain('message.model');
    expect(routing).toContain('`data:`');
    expect(routing).toContain('按原字节透传');
  });

  it('documents the protocol boundary instead of implying a translation', () => {
    expect(routing).toContain('不做跨协议互转');
    for (const reason of [
      'target_disabled', 'provider_disabled', 'provider_missing', 'protocol_mismatch',
    ]) {
      expect(routing, `§9 does not document ${reason}`).toContain(reason);
    }
    expect(routing).toContain('has no usable');
  });

  it('documents the four route tables and the four additive log columns', () => {
    for (const table of [
      'model_routes', 'model_route_targets', 'model_route_state', 'model_route_cursor',
    ]) {
      expect(SCHEMA_DDL, `SCHEMA_DDL does not create ${table}`).toContain(
        `CREATE TABLE IF NOT EXISTS ${table} (`,
      );
      expect(routing, `§9 does not document ${table}`).toContain(`\`${table}\``);
    }
    const logColumns = ADDITIVE_COLUMNS.filter((c) => c.table === 'request_logs')
      .filter((c) => !c.column.startsWith('egress_') && !MEDIA_LOG_COLUMNS.includes(c.column));
    expect(logColumns.map((column) => column.column)).toEqual(LOG_COLUMNS);
    for (const column of logColumns) {
      expect(routing, `§9 does not document request_logs.${column.column}`).toContain(
        `\`${column.column}\``,
      );
    }
  });

  it('lists every admin endpoint of the surface, preview query included', () => {
    for (const path of ['model-routes', 'model-routes/[id]', 'model-routes/[id]/preview']) {
      expect(routing, `§9 has no row for /api/admin/${path}`).toContain(`/api/admin/${path}`);
      // A documented endpoint with no handler behind it is the worst kind of table row.
      expect(
        existsSync(join(REPO_ROOT, 'src/app/api/admin', path, 'route.ts')),
        `§9.9 documents /api/admin/${path} but no handler exists`,
      ).toBe(true);
    }
    for (const fn of ['listModelRoutes', 'getModelRoute', 'createModelRoute',
      'updateModelRoute', 'deleteModelRoute', 'previewModelRoute']) {
      expect(routing, `§9.10 does not name ${fn}`).toContain(fn);
      expect(typeof (consoleClient as Record<string, unknown>)[fn], `${fn} is gone`).toBe(
        'function',
      );
    }
    expect(routing).toContain('?protocol=');
    expect(routing).toContain('`withAdmin`');
    expect(routing).toContain('`401 unauthorized`');
    expect(routing).toContain('`403 forbidden`');
    expect(routing).toContain('204');
    expect(routing).toContain('413');
  });

  it('says the tier matrix gates the public model name too', () => {
    // The catalog marker `createRoute` writes, quoted the way the chapter quotes it.
    expect(routing).toContain(`\`provider='${ROUTE_CATALOG_PROVIDER}'\``);
    expect(routing).toContain('model_tier_grants');
    expect(routing).toContain('`/api/me/models`');
    expect(routing).toContain('Route / aggregate');
  });

  it('documents the console screen and that a member is masked there', () => {
    expect(routing).toContain('/console/routes');
    expect(routing).toContain('Administrator access required');
    const routesPage = NAV_ITEMS.find((item) => item.href === '/console/routes');
    expect(routesPage, 'nav.ts has no /console/routes entry').toBeDefined();
    expect(routesPage?.adminOnly).toBe(true);
    expect(routesPage?.requiresAuth).toBeUndefined();
    expect(resolveShellAccess('/console/routes', { isAdmin: false, isAuthenticated: true })).toBe(
      'admin-required',
    );
  });

  it('points at the suites that cover it', () => {
    for (const suite of [
      'tests/unit/routing/**', 'tests/unit/relay-routing/**', 'tests/unit/model-routes-api/**',
    ]) {
      expect(routing, `§9.11 does not point at ${suite}`).toContain(suite);
    }
  });
});

/**
 * docs-sync: the page inventory in the README is the inventory `nav.ts` ships. The role table
 * used to describe a console where a member saw masks everywhere, and the masked-pages list
 * forgot `/console/routes` once it existed. Both directions are checked against `NAV_ITEMS`.
 */
describe('the documented page inventory is nav.ts (member pages + /console/routes)', () => {
  const switchSection = sectionOf('### 7.5 注册开关');
  const memberPages = NAV_ITEMS.filter((item) => item.requiresAuth === true).map(
    (item) => item.href,
  );
  const adminPages = NAV_ITEMS.filter((item) => item.adminOnly === true).map((item) => item.href);

  it('gives a member exactly the pages nav.ts opens for the role', () => {
    expect(memberPages).toContain('/console/models');
    expect(memberPages).toContain('/console/my-keys');
    expect(adminPages).toContain('/console/routes');
    for (const href of memberPages) {
      expect(README, `README does not mention the member page ${href}`).toContain(href);
    }
    // §7.1 itself has to carry them: the role table is where a reader looks first.
    const memberRow = README.split('\n').find((line) => line.startsWith('| `member` |')) ?? '';
    for (const href of [...memberPages, ...adminPages]) expect(memberRow, href).toContain(href);
  });

  it('lists the masked administrator pages in §7.5, /console/routes included', () => {
    for (const href of adminPages) {
      expect(switchSection, `§7.5 does not name ${href}`).toContain(href);
    }
  });

  it('says /console/models shows the member their own models, not the admin matrix', () => {
    expect(README).toContain('我能用的模型');
    expect(sectionOf('### 8.6 控制台界面')).toContain('Route / aggregate');
  });
});

/**
 * docs-sync: §12 documents the shipped `public/brand/` set and points at the pipeline document
 * (`design/README.md`). Every listed file is asserted twice - named by the chapter and present
 * on disk - because a chapter that lists an asset nobody ships is worse than none.
 */
describe('§12 documents the brand assets and their generation channel', () => {
  const brand = chapterOf('## 12. 品牌资源与图标流水线');

  it('lists the shipped files of public/brand/', () => {
    for (const file of [
      'public/brand-mark.png', 'public/brand/brand-mark-256.png',
      'public/brand/brand-mark-1024.png', 'public/brand/brand-mark-64.png',
      'public/brand/brand-mark-on-light.png', 'public/brand/wordmark.svg',
      'public/brand/wordmark-on-light.svg', 'public/brand/lockup.svg', 'src/app/icon.png',
      'src/app/apple-icon.png',
    ]) {
      expect(brand, `§12 does not list ${file}`).toContain(file);
      expect(existsSync(fileURLToPath(new URL(`../../${file}`, import.meta.url))), file).toBe(true);
    }
  });

  it('points at the pipeline document and the commands it documents', () => {
    expect(brand).toContain('design/README.md');
    expect(brand).toContain('build-brand-assets.py');
    expect(brand).toContain('--check-only');
    expect(brand).toContain('geometric');
    // The document §12 delegates to must describe the same channel, or the pointer is empty.
    const pipeline = readFileSync(join(REPO_ROOT, 'design/README.md'), 'utf8');
    for (const fact of ['--check-only', '--channel geometric']) expect(pipeline).toContain(fact);
  });

  it('names the suites that guard the assets', () => {
    expect(brand).toContain('tests/unit/brand-assets.test.ts');
    expect(brand).toContain('tests/unit/brand-wire.test.ts');
  });
});

/**
 * docs-sync: the two claims the previous README got wrong, pinned so they cannot come back.
 * §13 used to list "no model-name mapping / alias" and "API keys are not bound to accounts"
 * among the refusals; both are false now. What must survive is the protocol boundary.
 */
describe('§13 states the limits the code actually has', () => {
  const limits = chapterOf('## 13. 已知限制');

  it('is the chapter the table of contents points at', () => {
    expect(README).toContain('## 12. 品牌资源与图标流水线');
    expect(README).toContain('## 13. 已知限制');
    expect(README).toContain('(#13-已知限制)');
  });

  it('dropped the expired "no model alias" claim', () => {
    expect(limits).not.toContain('没有模型名映射');
    expect(limits).not.toContain('模型名映射/别名');
    // The mapping exists now, and the chapter says so where it used to deny it.
    expect(limits).toContain('对外模型名');
  });

  it('keeps refusing to translate between protocols', () => {
    expect(limits).toContain('不做协议互转');
    expect(limits).toContain('protocol_mismatch');
  });

  it('no longer claims that API keys are unbound from accounts', () => {
    expect(limits).not.toContain('API Key 不与账号绑定');
    expect(limits).toContain('owner_user_id');
  });
});

/**
 * docs-sync acceptance 6: `.claude-index/index.md` is part of the deliverable. Nothing pinned
 * it before this block, which is how it drifted; every assertion reads the truth out of the
 * code (DDL, migration table, handler tree, `NAV_ITEMS`, the two barrels, the registered
 * threshold) and compares it with what the index claims.
 */
describe('the project index describes the repository it lives in (acceptance 6)', () => {
  /** Every `route.ts` under `src/app/api`, spelled the way the index spells it. */
  function routeHandlerPaths(): string[] {
    const root = join(REPO_ROOT, 'src', 'app', 'api');
    const found: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const absolute = join(dir, entry.name);
        if (entry.isDirectory()) walk(absolute);
        else if (entry.name === 'route.ts') {
          found.push(relative(root, absolute).split(sep).join('/'));
        }
      }
    };
    walk(root);
    return found.sort();
  }

  /** Every TypeScript source file under `src/`, with the line count a file really has. */
  function sourceLineCounts(): { path: string; lines: number }[] {
    const found: { path: string; lines: number }[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const absolute = join(dir, entry.name);
        if (entry.isDirectory()) walk(absolute);
        else if (/\.tsx?$/.test(entry.name)) {
          const text = readFileSync(absolute, 'utf8');
          found.push({
            path: relative(REPO_ROOT, absolute).split(sep).join('/'),
            lines: text.split('\n').length - (text.endsWith('\n') ? 1 : 0),
          });
        }
      }
    };
    walk(join(REPO_ROOT, 'src'));
    return found;
  }

  /** Source with comments removed, so structural assertions read code and not prose. */
  function codeOf(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  }

  it('counts the schema tables and names every one of them', () => {
    const tables = [...SCHEMA_DDL.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map(
      (match) => match[1],
    );
    expect(tables.length, 'SCHEMA_DDL creates no table at all').toBeGreaterThan(0);
    expect(INDEX, `the index does not say it has ${tables.length} tables`).toContain(
      `的 ${tables.length} 张表`,
    );
    for (const table of tables) {
      expect(INDEX, `the data model does not document the table ${table}`).toContain(
        `\`${table}\``,
      );
    }
  });

  it('names the additive request_logs columns the migration adds', () => {
    const all = ADDITIVE_COLUMNS.filter((c) => c.table === 'request_logs').map((c) => c.column);
    const columns = all.filter((c) => !c.startsWith('egress') && !MEDIA_LOG_COLUMNS.includes(c));
    expect(columns).toEqual(LOG_COLUMNS);
    for (const column of [...columns, ...MEDIA_LOG_COLUMNS]) {
      expect(INDEX, `index lacks request_logs.${column}`).toContain(`\`${column}\``);
    }
  });

  it('lists every route handler the app ships, and counts them right', () => {
    const handlers = routeHandlerPaths();
    const claimed = INDEX.match(/（(\d+) 个路由处理器）/);
    expect(claimed, 'the index no longer states how many handlers exist').not.toBeNull();
    expect(handlers.length, 'the handler walk found nothing').toBeGreaterThan(0);
    expect(Number(claimed?.[1]), `the index claims ${claimed?.[1]} handlers`).toBe(
      handlers.length,
    );
    for (const handler of handlers) {
      expect(INDEX, `the file index is missing ${handler}`).toContain(handler);
    }
  });
  it('agrees with nav.ts about which pages exist and who may open them', () => {
    for (const item of NAV_ITEMS) {
      expect(INDEX, `the index never mentions the page ${item.href}`).toContain(item.href);
    }
    const lines = INDEX.split('\n');
    const requiresAuth = lines.filter((line) => line.includes('requiresAuth')).join('\n');
    const adminOnly = lines.filter((line) => line.includes('adminOnly')).join('\n');
    for (const item of NAV_ITEMS) {
      const bucket = item.public ? lines.filter((line) => line.includes('public')).join('\n')
        : item.adminOnly ? adminOnly : requiresAuth;
      expect(bucket, `the index files ${item.href} under the wrong marker`).toContain(item.href);
    }
  });

  it('does not send the reader to a file the repository does not have', () => {
    const tokens = [...INDEX.matchAll(/(?:src|tests|scripts|design|public)\/[\w./[\]-]+/g)].map(
      (match) => match[0].replace(/[.,;:)]+$/, ''),
    );
    const files = [...new Set(tokens)].filter((token) =>
      /\.(ts|tsx|md|py|ps1|png|svg|mjs|css|json)$/.test(token),
    );
    expect(files.length, 'the index names no file at all').toBeGreaterThan(20);
    const missing = files.filter((file) => !existsSync(join(REPO_ROOT, file)));
    // `src/app/page.tsx` is named on purpose: it is the file the router does *not* have.
    expect(missing.filter((file) => file !== 'src/app/page.tsx'), missing.join(', ')).toEqual([]);
  });

  it('numbers its chapters the way README does', () => {
    expect(README).toContain('## 9. 模型路由（虚拟模型 / 聚合模型）');
    expect(README).toContain('## 12. 品牌资源与图标流水线');
    expect(README).toContain('## 13. 已知限制');
    for (const chapter of ['§9', '§12', '§13']) {
      expect(INDEX, `the index never points at README ${chapter}`).toContain(chapter);
    }
    const lines = README.split('\n').length - (README.endsWith('\n') ? 1 : 0);
    expect(INDEX, `the index does not record that README.md is ${lines} lines`).toContain(
      `${lines} 行`,
    );
  });

  it('keeps both barrels to re-exports only, as the index promises', () => {
    for (const barrel of [
      'src/lib/model-routes/index.ts', 'src/components/console/api/index.ts',
    ]) {
      const code = codeOf(readFileSync(join(REPO_ROOT, barrel), 'utf8'));
      expect(code, `${barrel} carries logic instead of re-exporting it`).not.toMatch(
        /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class|const|let|var)\s/m,
      );
      expect(code, `${barrel} re-exports nothing`).toMatch(/^\s*export\s/m);
    }
  });

  it('keeps every source file inside the registered file-size threshold', () => {
    expect(INDEX_CONFIG, 'config.md no longer registers MAX_FILE_LINES').toContain(
      'MAX_FILE_LINES: 1000',
    );
    const oversized = sourceLineCounts().filter((file) => file.lines > 1000);
    expect(oversized, JSON.stringify(oversized)).toEqual([]);
  });

  it('records the two equivalent splits and that the single files are gone', () => {
    for (const directory of ['src/lib/model-routes/', 'src/components/console/api/']) {
      expect(INDEX, `the index does not document ${directory}`).toContain(directory);
      expect(existsSync(join(REPO_ROOT, directory, 'index.ts')), directory).toBe(true);
    }
    for (const original of ['src/lib/model-routes.ts', 'src/components/console/api.ts']) {
      expect(existsSync(join(REPO_ROOT, original)), `${original} still exists`).toBe(false);
    }
  });

  it('keeps the console client funnel to one fetch, as the index says', () => {
    const dir = join(REPO_ROOT, 'src/components/console/api');
    const calls = readdirSync(dir)
      .filter((entry) => entry.endsWith('.ts'))
      .map((entry) => ({
        entry,
        count: (readFileSync(join(dir, entry), 'utf8').match(/\bfetch\s*\(/g) ?? []).length,
      }))
      .filter((file) => file.count > 0);
    expect(calls.map((file) => file.entry)).toEqual(['transport.ts']);
    expect(calls[0]?.count).toBe(1);
  });
});

/**
 * rev1: the two index-document drift defects, pinned so neither can come back. (1) `index.md`
 * claimed the console client only depended on `shapes` / `transport` / `types.ts` while
 * `admin.ts` and `me.ts` import `log-query` and `transport.ts` imports the 401 signal from
 * `session-expiry`. (2) `config.md` counted lines two ways. */
const CLIENT_DIR = 'src/components/console/api';
const CLIENT_MODULES = ['capability-types', 'log-query', 'session-expiry', 'types',
  'agent/agent-types', 'intelligence/intelligence-types', 'intelligence/guidance-types',
  'intelligence/capability/capability-types', 'graphs/graph-types',
  'shared/skill-install/types', 'shared/api-docs/install-command'];
const CLIENT_FILES = readdirSync(join(REPO_ROOT, CLIENT_DIR)).filter((e) => e.endsWith('.ts'));

/** The one convention both index documents register: lines of text, i.e. the newline count. */
function linesOf(path: string): number {
  const text = readFileSync(join(REPO_ROOT, path), 'utf8');
  const newlines = text.match(/\n/g)?.length ?? 0;
  return text.length > 0 && !text.endsWith('\n') ? newlines + 1 : newlines;
}

describe('index.md names the console client edges it really has (rev1 finding 1)', () => {
  const clause = INDEX.split('\n').find((line) =>
    line.includes('`src/components/console/api/`（barrel）→'),
  );
  /** `{ 'log-query': ['admin', 'me', 'transport'], ... }`, read out of the client's imports. */
  function externalEdges(): Map<string, string[]> {
    const edges = new Map<string, string[]>();
    for (const entry of CLIENT_FILES) {
      const source = readFileSync(join(REPO_ROOT, CLIENT_DIR, entry), 'utf8');
      for (const match of source.matchAll(/from\s+'([^']+)'/g)) {
        const specifier = match[1] ?? '';
        if (!specifier || specifier.startsWith('.')) continue; // a sibling in the directory
        const isConsole = specifier.startsWith('@/components/console/');
        const shared = ['@/shared/skill-install/types', '@/shared/api-docs/install-command'];
        if (!isConsole) expect(shared).toContain(specifier);
        const module = isConsole ? specifier.replace('@/components/console/', '')
          : specifier.replace('@/', '');
        edges.set(module, [...(edges.get(module) ?? []), entry.replace(/\.ts$/, '')].sort());
      }
    }
    return edges;
  }
  it('keeps a dependency line that names every real edge', () => {
    expect(clause, 'index.md no longer describes the console client dependencies').toBeDefined();
    const edges = externalEdges();
    expect([...edges.keys()].sort()).toEqual([...CLIENT_MODULES].sort());
    for (const module of edges.keys()) {
      expect(clause, `the dependency line never names ${module}`).toContain(module);
    }
  });
  it('attributes the three edges the old clause hid to the files that carry them', () => {
    const edges = externalEdges();
    expect(edges.get('log-query'), 'the hidden edge').toEqual(['admin', 'me', 'transport']);
    expect(edges.get('session-expiry')).toEqual(['transport']);
    for (const [module, importers] of edges) {
      for (const importer of importers) {
        const named = importer === 'index' ? 'barrel' : importer;
        expect(clause, `the line does not tie ${module} to ${named}`).toContain(named);
      }
    }
  });
  it('promises nothing the client breaks: no @/lib kernel, no React component', () => {
    for (const entry of CLIENT_FILES) {
      const source = readFileSync(join(REPO_ROOT, CLIENT_DIR, entry), 'utf8');
      expect(source, `${entry} imports the server kernel`).not.toMatch(/from\s+'@\/lib\//);
      expect(source, `${entry} imports outside the console`).not.toMatch(
        /from\s+'@\/components\/(?!console\/)/,
      );
    }
    expect(clause).toContain('@/lib/**');
    expect(clause).toContain('React');
  });
  it('invents no symbol: every backticked name in the clause exists', () => {
    const haystack = [
      ...CLIENT_FILES.map((entry) => readFileSync(join(REPO_ROOT, CLIENT_DIR, entry), 'utf8')),
      ...CLIENT_MODULES.map((module) =>
        readFileSync(join(REPO_ROOT, module.startsWith('shared/')
          ? 'src' : 'src/components/console', `${module}.ts`), 'utf8'),
      ),
    ].join('\n');
    for (const [, token] of (clause ?? '').matchAll(/`([a-z][A-Za-z0-9]+)`/g)) {
      expect(haystack, `the clause names \`${token}\`, which nothing defines`).toContain(token);
    }
    for (const [, file] of (clause ?? '').matchAll(/`([a-z][a-z-]*)\.ts`/g)) {
      const exists = ['src/components/console', CLIENT_DIR].some((dir) =>
        existsSync(join(REPO_ROOT, dir, `${file}.ts`)),
      );
      expect(exists, `the clause names ${file}.ts, which the repository does not have`).toBe(true);
    }
  });
});
describe('config.md registers line counts with one convention (rev1 finding 2)', () => {
  const DELETED = ['src/lib/model-routes.ts', 'src/components/console/api.ts'];
  const SPLIT_ROW = /`(src\/(?:lib\/model-routes|components\/console\/api))\/`：/;

  /**
   * Every line-count registration in `config.md`, resolved to a repository path: whole rows
   * (`| `path` | 2133 | ...`) plus the per-file cells of the two split rows, each of which
   * also carries a "largest file" cell equal to the largest of those per-file numbers.
   */
  function registered(): { path: string; declared: number; inSplitRow: boolean }[] {
    const found: { path: string; declared: number; inSplitRow: boolean }[] = [];
    for (const line of INDEX_CONFIG.split('\n')) {
      const row = line.match(/^\|\s*`([^`]+)`\s*\|\s*(\d+)\s*\|/);
      if (row) found.push({ path: row[1] ?? '', declared: Number(row[2] ?? 0), inSplitRow: false });
      const dirName = line.match(SPLIT_ROW)?.[1];
      if (!dirName) continue;
      for (const [, file, count] of line.matchAll(/`([\w-]+\.ts)` (\d+)/g)) {
        found.push({ path: `${dirName}/${file}`, declared: Number(count), inSplitRow: true });
      }
      const cell = line.match(/\|\s*(\d+) 行\s*\|\s*$/);
      expect(cell, `the split row of ${dirName} has no "largest file" cell`).not.toBeNull();
      const counted = found
        .filter((entry) => entry.inSplitRow && entry.path.startsWith(`${dirName}/`))
        .map((entry) => entry.declared);
      expect(Number(cell?.[1]), `the largest-file cell of ${dirName}`).toBe(Math.max(...counted));
      const onDisk = readdirSync(join(REPO_ROOT, dirName))
        .filter((entry) => entry.endsWith('.ts'))
        .map((entry) => linesOf(`${dirName}/${entry}`));
      const largest = Math.max(...onDisk);
      expect(largest, `${dirName} grew without a new registration`).toBe(Math.max(...counted));
    }
    return found;
  }

  it('states the convention it counts with', () => {
    expect(INDEX_CONFIG, 'no stated convention').toContain('行数 = **换行符个数**');
    expect(INDEX_CONFIG).toContain('wc -l');
    expect(INDEX_CONFIG).toContain("split('\\n').length - 1");
  });

  it('registers every line count with that one convention', () => {
    const all = registered();
    expect(all.length, 'config.md registers too few line counts').toBeGreaterThanOrEqual(20);
    const wrong = all
      .filter((entry) => !DELETED.includes(entry.path) && linesOf(entry.path) !== entry.declared)
      .map((entry) => `${entry.path}: ${entry.declared} registered vs ${linesOf(entry.path)}`);
    expect(wrong, 'the registry counts lines differently than the file does').toEqual([]);
    for (const original of DELETED) {
      expect(existsSync(join(REPO_ROOT, original)), `${original} is back`).toBe(false);
      expect(all.some((entry) => entry.path === original), `dropped ${original}`).toBe(true);
    }
    const largest = Math.max(...all.filter((entry) => entry.inSplitRow).map((e) => e.declared));
    expect(INDEX_CONFIG, 'the summary does not quote the real largest split file').toContain(
      `拆分后最大单文件 ${largest} 行`,
    );
  });

  it('counts the sizes its prose quotes the same way', () => {
    const quoted = [
      ...INDEX_CONFIG.matchAll(/`([\w./-]+\.(?:ts|tsx|ps1|py|md))`\s*（?\s*(\d+)\s*行/g),
    ];
    expect(quoted.length, 'config.md no longer quotes any file size').toBeGreaterThanOrEqual(4);
    const wrong = quoted
      .filter((match) => linesOf(match[1] ?? '') !== Number(match[2] ?? 0))
      .map((match) => `${match[1]}: quoted ${match[2]}, file has ${linesOf(match[1] ?? '')}`);
    expect(wrong, 'a prose line count uses the other convention').toEqual([]);
  });

  it('prints the same convention in index.md (per-file counts, script sizes)', () => {
    const wrong: string[] = [];
    for (const dir of ['src/lib/model-routes', CLIENT_DIR]) {
      const files = readdirSync(join(REPO_ROOT, dir)).filter((entry) => entry.endsWith('.ts'));
      const labelOf = (entry: string): string =>
        entry.replace(/\.ts$/, '').replace(/^index$/, 'barrel');
      const line = INDEX.split('\n').find(
        (candidate) =>
          files.filter((entry) => candidate.includes(`\`${labelOf(entry)}\`(`)).length >= 2,
      );
      expect(line, `index.md no longer registers the files of ${dir}`).toBeDefined();
      const pairs = [
        ...(line ?? '').matchAll(/`([a-z-]+)`\((\d+)\)/g),
      ].map((match) => [match[1] ?? '', Number(match[2] ?? 0)] as const);
      const claims = new Map(pairs);
      for (const entry of files) {
        const declared = claims.get(labelOf(entry));
        const lines = linesOf(`${dir}/${entry}`);
        if (declared === undefined) wrong.push(`${dir}/${entry}: not registered in index.md`);
        else if (declared !== lines) {
          wrong.push(`${dir}/${entry}: index.md says ${declared}, file has ${lines}`);
        }
      }
    }
    const script = INDEX.match(/dev-common\.ps1[^\n]*?（(\d+) 行/);
    expect(script, 'index.md no longer records the size of dev-common.ps1').not.toBeNull();
    if (Number(script?.[1]) !== linesOf('scripts/lib/dev-common.ps1')) {
      wrong.push(`dev-common.ps1: index.md says ${script?.[1]}`);
    }
    expect(wrong, 'index.md counts lines differently than the file does').toEqual([]);
  });
});

/**
 * WP docs-sync (test side): §9 names kernel symbols and `index.md` repeats the export list
 * and the module graph of the split directory, so both are resolved against
 * `@/lib/model-routes` and its real imports (C-TRIVIAL-EXPORTS, consumer side). Kept short:
 * `tests/ui/users-panel.test.tsx` holds this whole directory under `MAX_FILE_LINES` (1000).
 */
const KERNEL_MODULES = ['crud', 'repository', 'selection', 'state', 'validation'];
const KERNEL_EXPORTS = (
  'listRoutes getRoute findRouteByPublicModelId listEnabledRoutes createRoute updateRoute ' +
  'deleteRoute selectRouteTargets recordRouteOutcome recordRouteSuccess recordRouteFailure ' +
  'listRouteTargetStates resetRouteState previewRoute previewRoutePools ' +
  'normalizePublicModelId normalizeSystemPrompt requireRouteProtocol routeCooldownForFailures ' +
  'ROUTE_TARGETS_MIN ROUTE_TARGETS_MAX ROUTE_MAX_ATTEMPTS_MIN ROUTE_MAX_ATTEMPTS_MAX ' +
  'ROUTE_SYSTEM_PROMPT_MAX_LENGTH ROUTE_COOLDOWN_FIRST_MS ROUTE_COOLDOWN_SECOND_MS ' +
  'ROUTE_COOLDOWN_REPEAT_MS ROUTE_COOLDOWN_STEPS_MS ROUTE_CATALOG_PROVIDER ' +
  'ModelRouteValidationError'
).split(' ');
const kernelName = (n: string): unknown => (modelRoutes as unknown as Record<string, unknown>)[n];
/** The dependents of one kernel module, as its own `import` statements spell them. */
function kernelEdges(module: string): string[] {
  const source = readFileSync(join(REPO_ROOT, 'src/lib/model-routes', `${module}.ts`), 'utf8');
  const specifiers = [...source.matchAll(/from\s+'([^']+)'/g)];
  return [...new Set(specifiers.map((m) => (m[1] ?? '').replace(/^(?:\.\/|@\/)/, '')))].sort();
}

describe('the documentation quotes the exports and the module graph the split keeps', () => {
  it('keeps every kernel name C-TRIVIAL-EXPORTS promises, all on the barrel', () => {
    const missing = KERNEL_EXPORTS.filter((name) => kernelName(name) === undefined);
    expect(missing, 'the split dropped these kernel exports').toEqual([]);
    expect(Object.keys(modelRoutes), 'barrel grew a default').not.toContain('default');
    expect(typeof kernelName('routeCooldownForFailures')).toBe('function');
  });
  it('prints one graph row per module, with exactly the edges each one has', () => {
    const line = INDEX.split('\n').find((row) => row.includes('`lib/model-routes`（barrel）→'));
    expect(line, 'index.md no longer describes the kernel module graph').toBeDefined();
    const rows = [...(line ?? '').matchAll(/`([a-z-]+)`\s*→\s*([^；：]+)/g)].map((match) => ({
      module: match[1] ?? '',
      deps: [...(match[2] ?? '').matchAll(/`([^`]+)`/g)].map((dep) =>
        (dep[1] ?? '').replace(/^\.\//, ''),
      ),
    }));
    expect(rows.length, 'index.md documents no module edge').toBe(KERNEL_MODULES.length);
    for (const { module, deps } of rows) {
      expect([...deps].sort(), `index misstates ${module}.ts`).toEqual(kernelEdges(module));
    }
    // The barrel re-exports the five blocks plus `types`; no module imports it back.
    expect(kernelEdges('index')).toEqual([...KERNEL_MODULES, 'lib/types'].sort());
    for (const module of KERNEL_MODULES) expect(kernelEdges(module)).not.toContain('index');
  });
});
