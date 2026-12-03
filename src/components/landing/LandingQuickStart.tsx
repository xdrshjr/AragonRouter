import Link from 'next/link';
import { CopyButton } from '@/components/ui/CopyButton';
import {
  PATHS,
  QUICKSTART_SNIPPET,
  SECTION_LEAD,
  SECTION_TITLE,
} from '@/components/landing/landing-content';
import { LandingReveal } from '@/components/landing/LandingReveal';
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
 * The three steps are a real sequence, so they are numbered; the numbered disc is `aria-hidden`
 * because the `<ol>` already announces "1 of 3". `CopyButton` is the page's one pre-existing
 * client component - the three motion islands of this redesign were added around it, not in
 * place of it. Its prop is `value`, and its label comes from the dictionary like everything else.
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
      className="scroll-mt-28 border-t border-border xl:scroll-mt-24"
    >
      <div className="mx-auto w-full max-w-console px-6 py-24 lg:px-8 lg:py-32">
        <LandingReveal>
          <h2 id="quickstart-title" className={SECTION_TITLE}>
            {t('landing.quickstart.title')}
          </h2>
          <p className={SECTION_LEAD}>{t('landing.quickstart.lead')}</p>
        </LandingReveal>

        <div className="mt-12 grid gap-8 lg:grid-cols-2">
          <LandingReveal className="min-w-0">
            <ol className="space-y-6">
              {steps.map(([id, titleKey, bodyKey], index) => (
                <li key={id} className="flex gap-4">
                  <span
                    aria-hidden="true"
                    className="mono flex h-7 w-7 shrink-0 items-center justify-center rounded-full
                      border border-border-strong bg-surface-2 text-xs text-muted"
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
          </LandingReveal>

          {/* `min-w-0` is load-bearing: a grid item defaults to `min-width: auto`, so the
              `curl` snippet's widest line would stretch this cell to its own width (404px at a
              320px viewport, measured in verify/walkthrough.md) and the page would scroll
              sideways. With the floor at zero the cell stays in the viewport and the snippet
              scrolls inside its own `overflow-x-auto` frame instead. */}
          <LandingReveal delay={90} className="min-w-0">
            <div className="overflow-hidden rounded-card border border-border bg-surface-2">
              <div
                className="flex items-center justify-between gap-3 border-b border-border px-4 py-2"
              >
                <span className="label-caps">{t('landing.quickstart.codeLabel')}</span>
                <CopyButton value={QUICKSTART_SNIPPET} label={t('landing.quickstart.codeLabel')} />
              </div>
              <div className="overflow-x-auto px-4 py-4">
                <pre>
                  <code className="mono text-xs leading-5 text-text">{QUICKSTART_SNIPPET}</code>
                </pre>
              </div>
            </div>
          </LandingReveal>
        </div>

        <div className="mt-10 flex flex-col gap-3 sm:flex-row sm:gap-6">
          <Link
            href={PATHS.docs}
            className="text-sm text-brand transition-colors duration-150 ease-console
              hover:underline"
          >
            {t('landing.quickstart.docs')}
          </Link>
          <Link
            href={PATHS.rsi}
            className="text-sm text-brand transition-colors duration-150 ease-console hover:underline"
          >
            {t('landing.rsi.cta')}
          </Link>
          <Link
            href={PATHS.install}
            className="text-sm text-brand transition-colors duration-150 ease-console
              hover:underline"
          >
            {t('landing.quickstart.install')}
          </Link>
        </div>
      </div>
    </section>
  );
}
