import { LandingReveal } from '@/components/landing/LandingReveal';
import {
  CAPABILITIES,
  SECTION_LEAD,
  SECTION_TITLE,
} from '@/components/landing/landing-content';
import type { Translate } from '@/i18n/types';

/**
 * `#platform`: six cards, one per capability the gateway actually ships.
 *
 * Each body is written against the current code, including the two awkward truths:
 * the media card says an administrator must configure upstreams and keys first, and the
 * egress card says an empty pool fails instead of silently falling back to the server's
 * own IP (that is `provider_egress.allow_direct_fallback` defaulting to 0). A landing
 * page that only lists happy paths is the fastest way to lose a reader who then reads the
 * source.
 *
 * The cards carry no `01`..`06` any more. They are a set, not a sequence - there is no step
 * two to reach after step one - and a number in front of each was decoration that read as
 * order. The RSI steps and the quick-start steps are sequences and keep their numbering.
 *
 * Each card is lifted in as a whole by its own `LandingReveal`, 60ms apart, the first time the
 * grid scrolls into view; the delay is the array index, so it cannot drift from the card order.
 *
 * Hover changes the border and the surface tone only - no lift, no scale: a card that moves
 * under the cursor jitters the whole page while it is being scrolled.
 */
export function LandingPlatform({ t }: { t: Translate }) {
  return (
    <section
      id="platform"
      aria-labelledby="platform-title"
      className="scroll-mt-28 border-t border-border xl:scroll-mt-24"
    >
      <div className="mx-auto w-full max-w-console px-6 py-24 lg:px-8 lg:py-32">
        <LandingReveal>
          <h2 id="platform-title" className={SECTION_TITLE}>
            {t('landing.platform.title')}
          </h2>
          <p className={SECTION_LEAD}>{t('landing.platform.lead')}</p>
        </LandingReveal>

        <ul className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {CAPABILITIES.map((capability, index) => {
            const Icon = capability.icon;
            return (
              <li key={capability.id} className="h-full">
                <LandingReveal delay={index * 60} className="h-full">
                  <div
                    className="h-full rounded-card border border-border bg-surface p-6
                      transition-colors duration-150 ease-console
                      hover:border-border-strong hover:bg-surface-2"
                  >
                    <Icon size={18} strokeWidth={1.75} aria-hidden="true" className="text-brand" />
                    <h3 className="mt-4 text-lg font-medium">{t(capability.titleKey)}</h3>
                    <p className="mt-2 text-sm leading-[22px] text-muted">
                      {t(capability.bodyKey)}
                    </p>
                  </div>
                </LandingReveal>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
