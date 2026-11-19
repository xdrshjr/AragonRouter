import { createTranslator } from '@/i18n/translate';
import type { Locale, Translate } from '@/i18n/types';
import type { DocExample, DocOperation, DocSection } from './types';
import { DOCS_VERSION, getApiDocSections } from './catalog';
import { DOC_ERRORS, DOC_JOB_ERRORS } from './error-guide';
import { buildDocSnippet, SNIPPET_LANGUAGES } from './snippets';

function escapeCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

function renderFields(operation: DocOperation, t: Translate): string {
  if (!operation.fields.length) return '';
  return [
    `#### ${t('docs.parameters')}`, '',
    `| ${t('docs.field')} | ${t('docs.type')} | ${t('docs.required')} | ${t('docs.description')} |`,
    '| --- | --- | --- | --- |',
    ...operation.fields.map((field) => [
      `| \`${escapeCell(field.name)}\``, `\`${escapeCell(field.type)}\``,
      t(field.required ? 'docs.required' : 'docs.optional'),
      escapeCell(t(field.descriptionKey)) +
        (field.defaultValue === undefined ? '' : ` (default: \`${field.defaultValue}\`)`) +
        (field.discoveryPath ? ` — \`${field.discoveryPath}\`` : ''),
    ].join(' | ') + ' |'), '',
  ].join('\n');
}

function renderExample(example: DocExample, t: Translate): string {
  const blocks = [`#### ${t(example.titleKey)}`, '', ...example.noteKeys.map((key) => t(key)), ''];
  for (const language of SNIPPET_LANGUAGES) {
    const fence = { curl: 'sh', powershell: 'powershell', python: 'python', node: 'javascript' };
    blocks.push(`##### ${language}`, '', '```' + fence[language],
      buildDocSnippet(example, language, null), '```', '');
  }
  blocks.push(`**${t('docs.response')}** (${example.successStatuses.join(' / ')})`, '');
  if (example.responseExample) blocks.push('```json',
    JSON.stringify(example.responseExample, null, 2), '```', '');
  else if (example.responseText) blocks.push('```text', example.responseText.trimEnd(), '```', '');
  else blocks.push(`\`${example.responseKind}\``, '');
  return blocks.join('\n');
}

function renderOperation(operation: DocOperation, t: Translate): string {
  return [
    `### ${operation.method} ${operation.path}`, '',
    `**${t('docs.authentication')}**: \`Authorization: Bearer $ARAGON_API_KEY\``, '',
    `**${t('docs.successStatus')}**: ${operation.successStatuses.join(' / ')}`, '',
    `**${t('docs.response')}**: \`${operation.responseType}\``, '',
    renderFields(operation, t), ...operation.examples.map((example) => renderExample(example, t)),
  ].join('\n');
}

function renderErrors(t: Translate): string {
  return [
    `| HTTP | code | ${t('docs.description')} |`, '| --- | --- | --- |',
    ...DOC_ERRORS.map((entry) => `| ${entry.status} | \`${entry.code}\` | ` +
      `${escapeCell(t(entry.descriptionKey))} |`), '',
    `| job.error.code | ${t('docs.description')} |`, '| --- | --- |',
    ...DOC_JOB_ERRORS.map((entry) => `| \`${entry.code}\` | ` +
      `${escapeCell(t(entry.descriptionKey))} |`), '',
  ].join('\n');
}

/** One portable section; it is byte-for-byte the same section used in the full reference. */
export function renderDocSectionMarkdown(section: DocSection, locale: Locale): string {
  const { t } = createTranslator(locale);
  const references = section.relatedOperationIds?.map((id) => {
    const owner = getApiDocSections().find((candidate) =>
      candidate.operations.some((operation) => operation.id === id));
    return owner ? `[${t(owner.titleKey)}](#${owner.id})` : '';
  }).filter(Boolean) ?? [];
  return [
    `<a id="${section.id}"></a>`, `## ${t(section.titleKey)}`, '',
    t(section.summaryKey), '', ...section.paragraphKeys.flatMap((key) => [t(key), '']),
    ...section.operations.map((operation) => renderOperation(operation, t)),
    ...(section.id === 'quotas-errors' ? [renderErrors(t)] : []),
    ...(references.length ? [`${t('docs.relatedOperations')}: ${references.join(', ')}`, ''] : []),
  ].join('\n').trimEnd() + '\n';
}

/** Deterministic, credential-free UTF-8 reference; URLs come from the calling runtime. */
export function renderReferenceMarkdown(locale: Locale): string {
  const { t } = createTranslator(locale);
  const sections = getApiDocSections();
  return [
    `# AragonRouter — ${t('docs.title')}`, '', `docsVersion: ${DOCS_VERSION}`, '',
    t('docs.subtitle'), '',
    ...sections.map((section) => `- [${t(section.titleKey)}](#${section.id})`), '',
    ...sections.map((section) => renderDocSectionMarkdown(section, locale)),
  ].join('\n').trimEnd() + '\n';
}
