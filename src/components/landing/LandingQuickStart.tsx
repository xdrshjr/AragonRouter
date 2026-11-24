import Link from 'next/link';
import { CopyButton } from '@/components/ui/CopyButton';
import { PATHS, QUICKSTART_SNIPPET } from '@/components/landing/landing-content';
import type { Translate } from '@/i18n/types';

/**
 * `#quickstart`: three steps and the smallest working request.
 *
 * The snippet is a string constant, not JSX text (see {@link QUICKSTART_SNIPPET}), and it
 * is rendered inside `<pre>` so the shell line breaks and the quoting survive. Both links
 * go to pages a guest can open - `/console/docs` and `/console/install` are the two
 * `public: true` entries in the rail - so a visitor can read the instructions before
 * creating an account.
 *
 * `CopyButton` is the page's only client component. Its prop is `value`, and its label
 * comes from the dictionary like everything else.
 */
export function LandingQuickStart({ t }: { t: Translate }) {
  const steps = [
    ['step1', 'landing.quickstart.step1.title', 'landing.quickstart.step1.body'],
    ['step2', 'landing.quickstart.step2.title', 'landing.quickstart.step2.body'],
    ['step3', 'landing.quickstart.step3.title', 'landing.quickstart.step3.body'],
  ] as const;

  return (
    <section
      id="quickstart"
      aria-labelledby="quickstart-title"
      className="scroll-mt-28 border-t border-border md:scroll-mt-24"
    >
      <div className="mx-auto w-full max-w-console px-6 py-24 lg:px-8 lg:py-32">
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="h-px w-6 bg-border-strong" />
          <p className="label-caps">{t('landing.quickstart.eyebrow')}</p>
        </div>
        <h2
          id="quickstart-title"
          className="mt-3 text-balance text-3xl font-semibold tracking-tight"
        >
          {t('landing.quickstart.title')}
        </h2>
        <p className="mt-4 max-w-[65ch] text-base leading-[26px] text-muted">
          {t('landing.quickstart.lead')}
        </p>

        <div className="mt-12 grid gap-8 lg:grid-cols-2">
          <ol className="space-y-6">
            {steps.map(([id, titleKey, bodyKey], index) => (
              <li key={id} className="flex gap-4">
                <span
                  aria-hidden="true"
                  className="mono flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border-strong bg-surface-2 text-xs text-muted"
                >
                  {index + 1}
                </span>
                <div>
                  <h3 className="text-base font-medium">{t(titleKey)}</h3>
                  <p className="mt-1 text-sm leading-[22px] text-muted">{t(bodyKey)}</p>
                </div>
              </li>
            ))}
          </ol>

          <div className="overflow-hidden rounded-card border border-border bg-surface-2">
            <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2">
              <span className="label-caps">{t('landing.quickstart.codeLabel')}</span>
              <CopyButton value={QUICKSTART_SNIPPET} label={t('landing.quickstart.codeLabel')} />
            </div>
            <div className="overflow-x-auto px-4 py-4">
              <pre>
                <code className="mono text-xs leading-5 text-text">{QUICKSTART_SNIPPET}</code>
              </pre>
            </div>
          </div>
        </div>

        <div className="mt-10 flex flex-col gap-3 sm:flex-row sm:gap-6">
          <Link
            href={PATHS.docs}
            className="text-sm text-brand transition-colors duration-150 ease-console hover:underline"
          >
            {t('landing.quickstart.docs')}
          </Link>
          <Link
            href={PATHS.install}
            className="text-sm text-brand transition-colors duration-150 ease-console hover:underline"
          >
            {t('landing.quickstart.install')}
          </Link>
        </div>
      </div>
    </section>
  );
}
