/**
 * AC-116 / AC-117: the rename is complete, and it did not leak into the skeleton.
 *
 * The earlier draft of this rule looked for the literal string `My Agent`, which misses
 * `en/agent-capability.ts` and `en/intelligence-capability.ts` - both say `my Agent` with a
 * lowercase `m`. A case-insensitive regex is the only version of this check that cannot be
 * beaten by a capital letter, so it is the one that ships.
 *
 * The other half matters as much: `/console/agent`, `AGENT_HREF`, the `agent_*` tables and
 * `/api/me/agent/**` all keep their names. Renaming those would break bookmarks, links in
 * the README and the request header this project publishes.
 */

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { en } from '@/i18n/messages/en';
import { zhCN } from '@/i18n/messages/zh-CN';

const root = process.cwd();

/** The old name, in the two shapes that can appear: a phrase and a Chinese phrase. */
const OLD_NAME = /\bmy\s+agent\b/i;
const OLD_NAME_ZH = /我的\s*Agent/;

const EN_VALUES = Object.entries(en);
const ZH_VALUES = Object.entries(zhCN);

describe('AC-116: no leftover "my Agent" in either dictionary', () => {
  it('has no English value matching /my agent/i', () => {
    expect(EN_VALUES.filter(([, value]) => OLD_NAME.test(value)).map(([key]) => key)).toEqual([]);
  });

  it('has no Chinese value matching /我的 Agent/', () => {
    expect(ZH_VALUES.filter(([, value]) => OLD_NAME_ZH.test(value)).map(([key]) => key)).toEqual([]);
  });

  it('uses the new names in the rail label', () => {
    expect(zhCN['nav.agent.label']).toBe('RSI进化');
    expect(en['nav.agent.label']).toBe('RSI Evolution');
  });

  it('uses the new names on the page title, its failure state and its tab group', () => {
    expect(en['agent.page.title']).toBe('RSI Evolution');
    expect(en['agent.page.loadFailedTitle']).toBe('RSI Evolution could not be loaded');
    expect(en['agent.tabs.label']).toBe('RSI Evolution sections');
    expect(zhCN['agent.page.title']).toBe('RSI进化');
    expect(zhCN['agent.page.loadFailedTitle']).toBe('“RSI进化”加载失败');
    expect(zhCN['agent.tabs.label']).toBe('“RSI进化”分区');
  });

  it('uses the new name where the plan named seven more values', () => {
    expect(en['install.agentLinkText']).toBe('Open RSI Evolution');
    expect(zhCN['install.agentLinkText']).toBe('打开「RSI进化」');
    expect(en['agent.capability.aboutQ']).toContain('RSI Evolution');
    expect(zhCN['agent.capability.aboutQ']).toContain('「RSI进化」');
    expect(en['intelligence.capability.chainTitle']).toContain('RSI Evolution');
    expect(zhCN['intelligence.capability.chainTitle']).toContain('RSI进化');
    expect(en['intelligence.capability.chainReasonMemberHints']).toContain('RSI Evolution');
    expect(zhCN['intelligence.capability.chainReasonMemberHints']).toContain('「RSI进化」');
    expect(en['intelligence.user.revealDescription']).toContain('RSI Evolution, Settings, Privacy');
    expect(zhCN['intelligence.user.revealDescription']).toContain('「RSI进化 → 设置 → 隐私」');
  });

  it('does not churn the rest of the domain word: the Agent mentions stay put', () => {
    // The rename touches eighteen values, not the word. A value like the badge label or the
    // preview skip reasons keeps saying "Agent", so this guard counts how many values still
    // mention it - a wholesale replacement would drop that number to nearly zero.
    const enMentions = EN_VALUES.filter(([, value]) => /Agent/.test(value)).length;
    const zhMentions = ZH_VALUES.filter(([, value]) => /Agent/.test(value)).length;
    expect(enMentions).toBeGreaterThanOrEqual(70);
    expect(zhMentions).toBeGreaterThanOrEqual(70);
  });
});

describe('AC-117: the rename did not reach the skeleton', () => {
  it('keeps the route and its href', () => {
    const nav = fs.readFileSync(path.join(root, 'src/components/console/nav.ts'), 'utf8');
    expect(nav).toContain("href: `${CONSOLE_BASE_PATH}/agent`");
    expect(fs.existsSync(path.join(root, 'src/app/console/agent/page.tsx'))).toBe(true);
  });

  it('keeps the AGENT_HREF constant the rail links from', () => {
    const sidebar = fs.readFileSync(path.join(root, 'src/components/console/Sidebar.tsx'), 'utf8');
    expect(sidebar).toContain("AGENT_HREF = '/console/agent'");
  });

  it('keeps every agent_ table name', () => {
    const schema = fs.readFileSync(path.join(root, 'src/lib/agent/schema.ts'), 'utf8');
    for (const table of [
      'agent_genes',
      'agent_gene_revisions',
      'agent_memories',
      'agent_runs',
      'agent_user_prefs',
      'agent_model_policies',
      'agent_tier_grants',
      'agent_usage_daily',
      'agent_org_guidance',
      'agent_audit',
      'agent_effect_daily',
      'agent_capability_daily',
    ]) {
      expect(schema, table).toContain(`CREATE TABLE IF NOT EXISTS ${table} (`);
    }
    // The log column the response header reports into is a column, not a table rename.
    expect(fs.readFileSync(path.join(root, 'src/lib/db.ts'), 'utf8')).toContain('agent_applied');
  });

  it('keeps the /api/me/agent and x-aragon-agent wire names', () => {
    expect(fs.existsSync(path.join(root, 'src/app/api/me/agent'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'src/app/api/v1/agent/route.ts'))).toBe(true);
    expect(fs.readFileSync(path.join(root, 'src/lib/agent/policy.ts'), 'utf8')).toContain(
      'x-aragon-agent',
    );
  });
});
