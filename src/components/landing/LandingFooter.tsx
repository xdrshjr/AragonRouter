import Link from 'next/link';
import { BrandMark } from '@/components/brand/BrandMark';
import { FOOTER_LINKS } from '@/components/landing/landing-content';
import { switchLandingLocale } from '@/i18n/locale-action';
import type { Locale, Translate } from '@/i18n/types';

/**
 * The footer: who this is, where to go, what it does with your data, and the language.
 *
 * Three columns on `md`, one below. Two deliberate omissions: no `© 2026 <company>` line
 * and no privacy-policy or terms links. This project has no legal entity and no such
 * documents, so inventing them would be the one kind of copy a reader can catch you in.
 *
 * The security note is its own key rather than a reuse of `shell.footer.note`: that one
 * speaks to a signed-in console user ("this console never echoes a credential"), which is
 * not true of a page a visitor has not signed in to see.
 *
 * The link group is a `<nav>` of its own, and it is labelled differently from the header's
 * ("Footer navigation" vs "Landing navigation"): two landmarks sharing one accessible name
 * is announced as one indistinguishable "navigation" region, which is the one thing the
 * label exists to prevent.
 *
 * The language switch lives here and not in the header: at 320px the header is already
 * competing with the call to action for width, and this row has space to spare. It is a plain
 * `<form>` posting to a Server Action rather than the console's `LocaleToggle`, so it works
 * before hydration and with JavaScript switched off; the two words are mutually exclusive
 * toggle buttons, so `aria-pressed` is the correct state (not `aria-current`, which means
 * "this is the current page").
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
          <p className="text-2xs text-muted">{t('landing.footer.builtWith')}</p>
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
