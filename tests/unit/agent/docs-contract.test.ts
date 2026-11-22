import { describe, expect, it } from 'vitest';
import { headerValue } from '@/lib/agent/pipeline';
import { DOCS_VERSION, getApiDocSections } from '@/shared/api-docs/catalog';
import { renderReferenceMarkdown } from '@/shared/api-docs/markdown';
import { docs as en } from '@/i18n/messages/en/docs';
import { docs as zhCN } from '@/i18n/messages/zh-CN/docs';

const NEW_KEYS = [
  'docs.agentRouter.waiting',
  'docs.agentRouter.remember',
  'docs.agentRouter.troubleshoot',
] as const;

describe('Agent documentation contract (AC-73)', () => {
  it('extends the one existing llm-agent section instead of adding another', () => {
    const sections = getApiDocSections().filter((section) => section.id === 'llm-agent');
    expect(sections).toHaveLength(1);
    for (const key of NEW_KEYS) {
      expect(sections[0]?.paragraphKeys).toContain(key);
    }
  });

  it('has both locales for every new key and the docs version moved to 1.4.0', () => {
    expect(DOCS_VERSION).toBe('1.4.0');
    for (const key of [...NEW_KEYS, 'docs.agentSectionLink']) {
      expect(en[key as keyof typeof en], key).toBeTruthy();
      expect(zhCN[key as keyof typeof zhCN], key).toBeTruthy();
    }
  });

  it('documents a wait= example the implementation really produces', () => {
    expect(headerValue({ review: true, genes: 2, memories: 0, guidance: 0 }, 1840)).toBe('reflection; gene=2; wait=1840');
    expect(en['docs.agentRouter.waiting']).toContain('reflection; gene=2; wait=1840');
  });

  it('shows reflectionMode in the agent-status example', () => {
    const operation = getApiDocSections().flatMap((section) => section.operations)
      .find((entry) => entry.id === 'agent-status');
    const example = JSON.stringify(operation?.examples?.[0]?.responseExample);
    expect(example).toContain('"reflectionMode":"after"');
  });
});

describe('rendered reference', () => {
  it('carries the new version and the new paragraphs', () => {
    const text = renderReferenceMarkdown('en');
    expect(text).toContain('docsVersion: 1.4.0');
    expect(text).toContain('wait=1840');
  });
});
