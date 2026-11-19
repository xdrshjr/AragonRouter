import { createTranslator } from '@/i18n/translate';
import type { Locale } from '@/i18n/types';
import { DOCS_VERSION } from './catalog';

/** A small portable Agent Skill entry point; it never contains instance credentials. */
export function renderSkillMarkdown(locale: Locale): string {
  const { t } = createTranslator(locale);
  return [
    '---', 'name: aragon-router-api',
    `description: ${JSON.stringify(t('docs.skill.description'))}`,
    'metadata:', `  version: "${DOCS_VERSION}"`, '---', '',
    '# AragonRouter API', '', t('docs.skill.steps'), '',
    '```text',
    'node <skill-directory>/scripts/aragon.mjs doctor',
    'node <skill-directory>/scripts/aragon.mjs request --method GET --path /api/v1/models',
    'node <skill-directory>/scripts/aragon.mjs request --method POST '
      + '--path /api/v1/chat/completions --json-file request.json',
    '```', '',
    `- [${t('docs.quickstart.title')}](references/api-reference.md#quickstart)`,
    `- [${t('docs.discovery.title')}](references/api-reference.md#discovery)`,
    `- [${t('docs.errors.title')}](references/api-reference.md#quotas-errors)`,
    `- [${t('docs.agent.title')}](references/api-reference.md#agent-skill)`, '',
    t('docs.agent.connection'), '', t('docs.errors.retry'), '',
  ].join('\n');
}
