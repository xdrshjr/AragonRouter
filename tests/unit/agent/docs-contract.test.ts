import { describe, expect, it } from 'vitest';
import { headerValue } from '@/lib/agent/pipeline';
import { DOCS_VERSION, getApiDocSections } from '@/shared/api-docs/catalog';
import { DOC_ERRORS } from '@/shared/api-docs/error-guide';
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

  it('has both locales for every new key and the docs version moved past 1.7.0', () => {
    expect(DOCS_VERSION).toBe('1.11.0');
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
    expect(text).toContain('docsVersion: 1.11.0');
    expect(text).toContain('wait=1840');
  });
});

describe('capability hints round 2 (AC-CA2-26)', () => {
  const KEYS = ['docs.capabilityHints.triage', 'docs.capabilityHints.shell'] as const;

  it('adds the triage and shell paragraphs to the one capability-hints section', () => {
    const sections = getApiDocSections().filter((section) => section.id === 'capability-hints');
    expect(sections).toHaveLength(1);
    for (const key of KEYS) {
      expect(sections[0]?.paragraphKeys).toContain(key);
      expect(en[key], key).toBeTruthy();
      expect(zhCN[key], key).toBeTruthy();
    }
  });

  it('documents the triage header segment and its five words in both locales', () => {
    for (const text of [en['docs.capabilityHints.triage'], zhCN['docs.capabilityHints.triage']]) {
      expect(text).toContain('triage=<');
      for (const word of ['hit', 'none', 'timeout', 'late', 'detached']) {
        expect(text).toContain(word);
      }
    }
  });

  it('names the PowerShell advice and that x-aragon-capabilities: off still disables everything', () => {
    for (const text of [en['docs.capabilityHints.shell'], zhCN['docs.capabilityHints.shell']]) {
      expect(text).toContain('curl.exe');
      expect(text).toContain('Invoke-RestMethod');
      expect(text).toContain('x-aragon-capabilities: off');
    }
  });

  it('renders the triage paragraph into the English reference', () => {
    expect(renderReferenceMarkdown('en')).toContain('triage=<outcome>');
  });
});

describe('capability call closure round 4 (spec CG 4.7)', () => {
  it('documents the shell query parameter on the guide operation', () => {
    const operation = getApiDocSections().flatMap((section) => section.operations)
      .find((entry) => entry.id === 'capability-guide');
    const shell = operation?.fields.find((field) => field.name === 'shell');
    expect(shell?.defaultValue).toBe('posix');
    expect(en['docs.field.shell']).toContain('powershell');
    expect(zhCN['docs.field.shell']).toContain('powershell');
    expect(renderReferenceMarkdown('en')).toContain('posix or powershell');
  });

  it('names the retryable verdict in the public error reference as well', () => {
    // The guide explains it in prose; the reference is what a client reads for the shape of
    // an error body, and it is the one place both carriers of the field are listed.
    for (const code of ['upstream_unavailable', 'egress_unavailable']) {
      const row = DOC_ERRORS.find((entry) => entry.code === code);
      expect(row, code).toBeDefined();
      const key = row?.descriptionKey as keyof typeof en;
      expect(en[key], code).toContain('retryable: true');
      expect(zhCN[key], code).toContain('retryable: true');
    }
  });

  it('names retryable and the task-level codes in the closure paragraph', () => {
    for (const text of [en['docs.capabilityHints.closure'], zhCN['docs.capabilityHints.closure']]) {
      expect(text).toContain('retryable: true');
      expect(text).toContain('submission_unknown');
    }
    expect(en['docs.capabilityHints.closure']).toContain('it was free');
  });
});

describe('capability call closure round 3 (AC-CG-15)', () => {
  const KEYS = ['docs.capabilityHints.menu', 'docs.capabilityHints.closure'] as const;

  it('adds the menu and closure paragraphs to the one capability-hints section', () => {
    const sections = getApiDocSections().filter((section) => section.id === 'capability-hints');
    expect(sections).toHaveLength(1);
    for (const key of KEYS) {
      expect(sections[0]?.paragraphKeys).toContain(key);
      expect(en[key], key).toBeTruthy();
      expect(zhCN[key], key).toBeTruthy();
    }
  });

  it('says the menu is deterministic, once per task and carries no pass', () => {
    for (const text of [en['docs.capabilityHints.menu'], zhCN['docs.capabilityHints.menu']]) {
      expect(text).toContain('320');
      expect(text).toContain('GET /api/v1/capabilities');
    }
    expect(en['docs.capabilityHints.menu']).toContain('no fast model');
    expect(en['docs.capabilityHints.menu']).toContain('no capability pass');
  });

  it('renders both paragraphs into the English reference', () => {
    const text = renderReferenceMarkdown('en');
    expect(text).toContain('under 320 characters');
    expect(text).toContain('the request fields once per task');
  });
});
