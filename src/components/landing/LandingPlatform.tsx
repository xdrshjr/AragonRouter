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
 * The card order is the array's own: `01`..`06` printed above each title is the index the
 * map already hands over, so the numbering cannot drift away from the order the six bodies
 * were written in. It is `aria-hidden`: the `<ul>` already says how many items there are, and
 * a reader who hears "zero one" before every card has been given nothing.
 *
 * Hover changes the border and the surface tone only - no lift, no scale: a card that moves
 * under the cursor jitters the whole page while it is being scrolled.
 */
export function LandingPlatform({ t }: { t: Translate }) {
  return (
    <section
      id="platform"
      aria-labelledby="platform-title"
      className="scroll-mt-28 border-t border-border md:scroll-mt-24"
    >
      <div className="mx-auto w-full max-w-console px-6 py-24 lg:px-8 lg:py-32">
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="h-px w-6 bg-border-strong" />
          <p className="label-caps">{t('landing.platform.eyebrow')}</p>
        </div>
        <h2
          id="platform-title"
          className="mt-3 text-balance text-3xl font-semibold tracking-tight"
        >
          {t('landing.platform.title')}
        </h2>
        <p className="mt-4 max-w-[65ch] text-base leading-[26px] text-muted">
          {t('landing.platform.lead')}
        </p>

        <ul className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {CAPABILITIES.map((capability, index) => {
            const Icon = capability.icon;
            return (
              <li
                key={capability.id}
                className="group h-full rounded-card border border-border bg-surface p-6
                  transition-colors duration-150 ease-console
                  hover:border-border-strong hover:bg-surface-2"
              >
                <div className="flex items-start justify-between gap-3">
                  <span aria-hidden="true" className="mono text-2xs text-muted">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <Icon size={18} strokeWidth={1.75} aria-hidden="true" className="text-brand" />
                </div>
                <h3 className="mt-4 text-lg font-medium">{t(capability.titleKey)}</h3>
                <p className="mt-2 text-sm leading-[22px] text-muted">{t(capability.bodyKey)}</p>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
