'use client';

import { useI18n } from '@/i18n/LocaleProvider';
import { renderDocSectionMarkdown } from '@/shared/api-docs/markdown';
import { DOC_ERRORS, DOC_JOB_ERRORS } from '@/shared/api-docs/error-guide';
import { DocCopyAction } from './DocCodeExample';
import { DocOperationView } from './DocOperationView';
import type { DocSection, SnippetLanguage } from '@/shared/api-docs/types';

/** Keep every section in the document so searching the directory preserves reading context. */
export function DocSectionView({ section, language, onLanguageChange, origin }: {
  section: DocSection; language: SnippetLanguage;
  onLanguageChange: (language: SnippetLanguage) => void; origin: string | null;
}) {
  const { t, locale } = useI18n();
  return <section id={section.id} aria-labelledby={`${section.id}-title`}
    className="min-w-0 scroll-mt-24 border-b border-border pb-12 pt-10 first:pt-0">
    <p className="label-caps mb-3 text-brand">{t(section.groupKey)}</p>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <h2 id={`${section.id}-title`} tabIndex={-1}
        className="text-xl font-semibold tracking-tight text-text focus:outline-none">
        <a href={`#${section.id}`}>{t(section.titleKey)}</a>
      </h2>
      <DocCopyAction value={renderDocSectionMarkdown(section, locale)}
        label={t('docs.copySection')} />
    </div>
    <p className="mt-4 text-sm leading-7 text-muted">{t(section.summaryKey)}</p>
    {section.paragraphKeys.map((key) => <p key={key}
      className="mt-3 whitespace-pre-line text-sm leading-7 text-muted">{t(key)}</p>)}
    {section.id === 'quotas-errors' ? <dl className="mt-5 divide-y divide-border text-xs">
      {[...DOC_ERRORS, ...DOC_JOB_ERRORS].map((error, index) => <div
        key={`${error.code}-${index}`} className="grid gap-2 py-3 sm:grid-cols-[14rem_1fr]">
        <dt className="mono break-all font-medium text-text">
          {'status' in error ? `${error.status} · ` : 'job · '}{error.code}
        </dt>
        <dd className="leading-6 text-muted">{t(error.descriptionKey)}</dd>
      </div>)}
    </dl> : null}
    {section.relatedOperationIds?.length ? <p className="mt-4 text-xs text-muted">
      {t('docs.relatedOperations')}: {section.relatedOperationIds.map((id) =>
        <a key={id} href={`#operation-${id}`} className="mr-3 text-brand underline
          decoration-brand/30 underline-offset-4">{id}</a>)}
    </p> : null}
    {section.operations.map((operation) => <div id={`operation-${operation.id}`}
      key={operation.id} className="scroll-mt-24">
      <DocOperationView operation={operation} language={language}
        onLanguageChange={onLanguageChange} origin={origin} />
    </div>)}
  </section>;
}
