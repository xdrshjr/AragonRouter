/**
 * The README contract of the user system (WP users-admin-ui, acceptance 7).
 *
 * The documentation is part of the deliverable: the role model, the endpoint table, the
 * captcha policy and the `/api/admin/session` automation exception are asserted here,
 * so the chapter cannot silently drift away from the code.
 *
 * Rework 3.1 added the second half of this file: §7.5 used to promise that a
 * non-administrator would find the registration switch "read-only" on the settings
 * page, while the shipped shell replaces *every* panel with the "administrator access
 * required" mask for a member. The prose is now asserted against the real shell, so the
 * sentence cannot drift back into a promise the product does not keep.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AuthSnapshot } from '@/components/auth/auth-machine';
import { AuthProvider } from '@/components/auth/AuthProvider';
import { ADMIN_REQUIRED_TITLE } from '@/components/auth/messages';
import { AuthGuard } from '@/components/console/AuthGuard';
import { SettingsPanel } from '@/components/console/SettingsPanel';
import type { UserPublic } from '@/components/console/types';
import { USER_SEARCH_DEBOUNCE_MS } from '@/components/console/users/user-copy';
import { ToastProvider } from '@/components/ui/Toast';

vi.mock('next/navigation', () => ({
  usePathname: () => '/console/settings',
  useRouter: () => ({
    replace: () => undefined,
    refresh: () => undefined,
    push: () => undefined,
  }),
}));

const README = readFileSync(fileURLToPath(new URL('../../README.md', import.meta.url)), 'utf8');

/** The text of one heading block, up to the next heading of the same or a higher level. */
function sectionOf(heading: string): string {
  const start = README.indexOf(heading);
  expect(start, `README is missing ${heading}`).toBeGreaterThanOrEqual(0);
  const rest = README.slice(start + heading.length);
  const end = rest.search(/\n###? /);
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
      '## 7. 用户系统',
      '### 7.1 角色模型',
      '### 7.2 端点表',
      '### 7.3 验证码策略',
      '### 7.5 注册开关',
    ]) {
      expect(README, `README is missing ${heading}`).toContain(heading);
    }
    for (const role of ['游客', '`member`', '`admin`']) {
      expect(README, `README does not describe ${role}`).toContain(role);
    }
  });

  it('lists every account endpoint the console calls', () => {
    for (const endpoint of [
      '/api/auth/captcha',
      '/api/auth/session',
      '/api/auth/login',
      '/api/auth/register',
      '/api/auth/logout',
      '/api/auth/password',
      '/api/admin/users',
      '/api/admin/users/[id]/password',
      '/api/admin/settings',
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
 * Rework 3.1 (regression): the shipped screen and the documented screen are the same.
 *
 * The defect was a documentation one - §7.5 promised "非管理员在设置页只看到当前状态（只读）"
 * while `AuthGuard`'s `ConsoleBody` masks every non-administrator, so a member never sees
 * that read-only branch. Nothing about the code was wrong (the mask is the stricter
 * behaviour and product decision #2), so the fix is the sentence, and this block keeps
 * prose and shell from parting again: the paragraph has to name the mask copy that the
 * real shell actually renders.
 */
describe('rework 3.1: §7.5 describes the screen a member really meets', () => {
  const switchSection = sectionOf('### 7.5 注册开关');

  it('names the mask instead of promising a read-only settings page', () => {
    const member = renderSettings({ status: 'authenticated', user: { ...MEMBER } });
    expect(member).toContain(ADMIN_REQUIRED_TITLE);
    expect(member).not.toContain('Allow self-registration');
    expect(member).not.toContain('read-only:');

    // The paragraph quotes the copy the shell rendered one line above.
    expect(switchSection).toContain(ADMIN_REQUIRED_TITLE);
    expect(switchSection).toContain('AuthGuard');
    // ... and it no longer makes the claim the shipped shell cannot keep.
    expect(switchSection).not.toContain('只看到当前状态');
    expect(switchSection).not.toContain('非管理员在设置页只看到');
  });

  it('still explains the read-only branch as defence in depth, not as the screen', () => {
    expect(switchSection).toContain('只读');
    expect(switchSection).toContain('SettingsPanel');
    // The panel itself still degrades read-only when it is mounted outside the shell,
    // which is exactly what the paragraph says - so the words are not merely softened.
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
 * WP tier-ui acceptance 7: §8 of the README is part of the deliverable.
 *
 * The chapter is asserted item by item - the three plans, the default-open rule, the 403
 * and the list filter, self-service credentials, the system-level key exception and the
 * "a sync never resets a grant" promise - because each of them is a behaviour a reader
 * will rely on when they tighten a tier at 3am.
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
      '## 8. 用户档位与模型授权',
      '### 8.1 三档语义',
      '### 8.2 新增模型默认三档全开',
      '### 8.3 转发 403 与列表过滤',
      '### 8.4 管理员接口',
      '### 8.5 普通用户自助凭证',
      '### 8.6 控制台界面',
      '### 8.7 curl 示例',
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
      '`/api/admin/models`',
      '`/api/admin/models/[id]`',
      '`/api/admin/models/[id]/grants`',
      '`/api/admin/models/grants`',
      '`/api/admin/models/sync`',
      '`/api/me/keys`',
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
    expect(tierSection).toContain(ADMIN_REQUIRED_TITLE);
    expect(tierSection).toContain('CopyButton');
    expect(tierSection).toContain('ConfirmDialog');
    expect(tierSection).toContain('`Tier` 列');
    for (const file of [
      'tests/ui/tier-nav.test.ts',
      'tests/ui/tier-client.test.ts',
      'tests/ui/tier-ui-render.test.tsx',
    ]) {
      expect(tierSection, `§8.8 does not point at ${file}`).toContain(file);
    }
  });
});
