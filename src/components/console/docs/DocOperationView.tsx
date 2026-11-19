'use client';

import { useI18n } from '@/i18n/LocaleProvider';
import { DocCodeExample } from './DocCodeExample';
import type { DocOperation, SnippetLanguage } from '@/shared/api-docs/types';

interface DocOperationViewProps {
  operation: DocOperation;
  language: SnippetLanguage;
  onLanguageChange: (language: SnippetLanguage) => void;
  origin: string | null;
}

/** Render protocol metadata as semantic HTML without executing documentation. */
export function DocOperationView(props: DocOperationViewProps) {
  const { operation, language, onLanguageChange, origin } = props;
  const { t } = useI18n();
  return <div className="mt-6 min-w-0" data-operation-id={operation.id}>
    <h3 className="flex min-w-0 items-start gap-3 rounded-md border border-border bg-surface p-3">
      <span className="mono shrink-0 rounded bg-brand/10 px-2 py-0.5 text-xs font-semibold
        text-brand">{operation.method}</span>
      <code className="mono min-w-0 break-all text-xs leading-6 text-text">{operation.path}</code>
    </h3>
    <p className="my-3 text-xs text-muted">
      {t('docs.authentication')}: <code>{operation.auth}</code>
      <span className="mx-2" aria-hidden="true">·</span>
      {t('docs.successStatus')}: {operation.successStatuses.join(' / ')}
    </p>
    {operation.fields.length ? <div className="overflow-x-auto">
      <table className="w-full text-left text-xs leading-5">
        <caption className="mb-2 text-left text-xs font-medium text-text">
          {t('docs.parameters')}
        </caption>
        <thead className="border-b border-border text-muted">
          <tr><th scope="col" className="py-2 pr-3">{t('docs.field')}</th>
            <th scope="col" className="py-2 pr-3">{t('docs.type')}</th>
            <th scope="col" className="py-2">{t('docs.description')}</th></tr>
        </thead>
        <tbody>{operation.fields.map((field) => <tr key={field.name}
          className="border-b border-border/60 align-top">
          <th scope="row" className="mono py-3 pr-3 font-normal text-text">{field.name}
            <span className="mt-1 block font-sans text-[10px] text-muted">
              {field.required ? t('docs.required') : t('docs.optional')}
            </span>
          </th>
          <td className="mono py-3 pr-3 text-muted">{field.type}</td>
          <td className="min-w-[12rem] py-3 text-muted">{t(field.descriptionKey)}
            {field.defaultValue ? <code className="mono ml-2">{field.defaultValue}</code> : null}
            {field.discoveryPath ? <code className="mono mt-1 block break-all text-[10px]">
              {field.discoveryPath}
            </code> : null}
          </td>
        </tr>)}</tbody>
      </table>
    </div> : null}
    {operation.examples.map((example) => <div key={example.id}>
      <h4 className="mt-5 text-xs font-medium text-text">{t(example.titleKey)}</h4>
      <DocCodeExample example={example} language={language}
        onLanguageChange={onLanguageChange} origin={origin} />
      <details className="mb-6 rounded-md border border-border px-4 py-3">
        <summary className="cursor-pointer text-xs font-medium text-muted">
          {t('docs.response')} · {operation.responseType}
        </summary>
        <pre className="mono mt-3 overflow-x-auto whitespace-pre text-[11px] leading-5 text-muted">
          <code>{example.responseKind === 'empty' ? t('docs.example.empty')
            : example.responseKind === 'binary'
              ? `${t('docs.example.binary')} · ${example.responseContentTypes?.join(' / ')}`
              : example.responseText ?? JSON.stringify(example.responseExample, null, 2)}</code>
        </pre>
      </details>
    </div>)}
  </div>;
}
