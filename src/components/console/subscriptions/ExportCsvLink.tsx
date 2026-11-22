'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Download } from 'lucide-react';
import { useI18n } from '@/i18n/LocaleProvider';

/** How long the "download started" confirmation stays announced. */
export const EXPORT_HINT_MS = 3_000;

export interface ExportCsvLinkProps {
  /** Same-origin URL of the CSV for the filters currently on screen. */
  href: string;
}

/**
 * "Export CSV" as a plain download link: a same-origin GET carries the session cookie, so no
 * fetch or Blob is needed and the browser's own download UI takes over. Styled like the
 * secondary button; a polite live region confirms that the download began.
 */
export function ExportCsvLink({ href }: ExportCsvLinkProps): ReactNode {
  const { t } = useI18n();
  const [started, setStarted] = useState(false);
  useEffect(() => {
    if (!started) return undefined;
    const timer = setTimeout(() => {
      setStarted(false);
    }, EXPORT_HINT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [started]);
  return (
    <span className="inline-flex items-center gap-2">
      <a
        href={href}
        download
        onClick={() => {
          setStarted(true);
        }}
        className={
          'inline-flex h-8 select-none items-center justify-center gap-1.5 whitespace-nowrap ' +
          'rounded-md border border-border-strong bg-surface-2 px-3 text-xs font-medium text-text ' +
          'transition-colors duration-150 ease-console hover:border-text-muted hover:bg-surface ' +
          'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ' +
          'focus-visible:outline-brand'
        }
      >
        <Download size={13} aria-hidden="true" />
        {t('billing.export.button')}
      </a>
      <span role="status" aria-live="polite" className="text-[11px] text-muted">
        {started ? t('billing.export.started') : ''}
      </span>
    </span>
  );
}
