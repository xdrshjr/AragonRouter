import { CAPABILITIES } from '@/components/landing/landing-content';
import type { Translate } from '@/i18n/types';

/**
 * `#platform`: six cards, one per capability the gateway actually ships.
 *
 * Each body is written against the current code, including the two awkward truths:
 * the media card says an administrator must configure upstreams and keys first, and the
 * egress card says an empty pool fails instead of silently falling back to the server's
 * own IP (that is `provider_egress.allow_direct_fallback` defaulting to 0). A landing
 * page that only lists happy paths is the fastest way to lose a reader who then reads
 * the source.
 *
 * Hover changes the border colour only - no lift, no scale: a card that moves under the
 * cursor jitters the whole page while it is being scrolled.
 */
export function LandingPlatform({ t }: { t: Translate }) {
  return (
    <section
      id="platform"
      aria-labelledby="platform-title"
      className="scroll-mt-24 border-t border-border"
    >
      <div className="mx-auto w-full max-w-console px-6 py-20 lg:px-8 lg:py-28">
        <p className="label-caps">{t('landing.platform.eyebrow')}</p>
        <h2
          id="platform-title"
          className="mt-3 text-balance text-2xl font-semibold tracking-tight"
        >
          {t('landing.platform.title')}
        </h2>
        <p className="mt-4 max-w-[65ch] text-base leading-[26px] text-muted">
          {t('landing.platform.lead')}
        </p>

        <ul className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {CAPABILITIES.map((capability) => {
            const Icon = capability.icon;
            return (
              <li
                key={capability.id}
                className="group h-full rounded-card border border-border bg-surface p-5 transition-colors duration-150 ease-console hover:border-border-strong"
              >
                <Icon size={18} strokeWidth={1.75} aria-hidden="true" className="text-brand" />
                <h3 className="mt-3 text-base font-medium">{t(capability.titleKey)}</h3>
                <p className="mt-2 text-sm leading-[22px] text-muted">{t(capability.bodyKey)}</p>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
