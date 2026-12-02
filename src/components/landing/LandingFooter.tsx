import Link from 'next/link';
import { BrandMark } from '@/components/brand/BrandMark';
import { COMPANY, FOOTER_LINKS } from '@/components/landing/landing-content';
import { switchLandingLocale } from '@/i18n/locale-action';
import type { Locale, Translate } from '@/i18n/types';

/**
 * The footer: who this is, where to go, what it does with your data, and the language.
 *
 * Three columns on `md`, one below, then a signature strip. The signature is the one thing a
 * reader should be able to find without scrolling twice: the company name and where it is.
 * `COMPANY.name` is a proper noun and lives in `landing-content.ts` rather than the dictionary
 * (both languages spell it the same, and `tests/ui/i18n-dictionary.test.ts` rejects a value
 * that does not differ); the sentence around it is `landing.footer.hq`, which is translatable.
 *
 * There is no `© <year>`: a hard-coded year goes stale and `new Date()` would either break the
 * server component's caching assumptions or disagree between server and client, which this
 * project does not do. The name and the headquarters are the signature.
 *
 * The stack line that used to sit here (the framework, language and storage names) is
 * gone by request. What it claimed is still on the page where it belongs: `#proof` counts the
 * process in `FACTS`, which a test compares against the code. Only the footer's self-description
 * was removed.
 *
 * The security note is its own key rather than a reuse of `shell.footer.note`: that one speaks
 * to a signed-in console user ("this console never echoes a credential"), which is not true of
 * a page a visitor has not signed in to see.
 *
 * The link group is a `<nav>` of its own, labelled differently from the header's ("Footer
 * navigation" vs "Landing navigation"): two landmarks sharing one accessible name are announced
 * as one indistinguishable "navigation" region, which is the one thing the label prevents. The
 * signature strip is text, not a landmark - it stays out of the tab order.
 *
 * The language switch lives here and not in the header: at 320px the header is already competing
 * with the call to action for width, and this row has space to spare. It is a plain `<form>`
 * posting to a Server Action rather than the console's `LocaleToggle`, so it works before
 * hydration and with JavaScript switched off; the two words are mutually exclusive toggle
 * buttons, so `aria-pressed` is the correct state (not `aria-current`, which means "this is the
 * current page").
 */
export function LandingFooter({ t, locale }: { t: Translate; locale: Locale }) {
  return (
    <footer className="border-t border-border bg-surface">
      <div className="mx-auto grid w-full max-w-console gap-8 px-6 py-12 md:grid-cols-[1.5fr_1fr_1fr] lg:px-8">
        <div>
          <BrandMark size={24} withWordmark />
          <p className="mt-3 max-w-[42ch] text-sm leading-[22px] text-muted">
            {t('shell.product.definition')}
          </p>
        </div>

        <nav aria-label={t('landing.footer.navLabel')}>
          <ul className="space-y-2">
            {FOOTER_LINKS.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  className="text-sm text-muted transition-colors duration-150 ease-console hover:text-text"
                >
                  {t(link.labelKey)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <p className="text-sm leading-[22px] text-muted">{t('landing.footer.security')}</p>
      </div>
      <div className="border-t border-border">
        <div className="mx-auto flex w-full max-w-console flex-col gap-3 px-6 py-4 sm:flex-row sm:items-center lg:px-8">
          <span aria-hidden="true" className="h-1 w-1 rounded-full bg-brand" />
          <p className="text-2xs text-muted">
            <span className="text-text">{COMPANY.name}</span>
            <span aria-hidden="true" className="mx-2 text-border-strong">
              ·
            </span>
            {t('landing.footer.hq')}
          </p>
          <form
            action={switchLandingLocale}
            className="mono flex items-center gap-2 text-2xs sm:ml-auto"
          >
            <span className="sr-only">{t('landing.footer.localeLabel')}</span>
            <input type="hidden" name="next" value="/" />
            <button
              type="submit"
              name="locale"
              value="zh-CN"
              aria-pressed={locale === 'zh-CN'}
              className={
                locale === 'zh-CN'
                  ? 'text-text underline underline-offset-2'
                  : 'text-muted transition-colors duration-150 ease-console hover:text-text'
              }
            >
              {t('landing.footer.localeZh')}
            </button>
            <span aria-hidden="true" className="text-border-strong">
              /
            </span>
            <button
              type="submit"
              name="locale"
              value="en"
              aria-pressed={locale === 'en'}
              className={
                locale === 'en'
                  ? 'text-text underline underline-offset-2'
                  : 'text-muted transition-colors duration-150 ease-console hover:text-text'
              }
            >
              {t('landing.footer.localeEn')}
            </button>
          </form>
        </div>
      </div>
    </footer>
  );
}
