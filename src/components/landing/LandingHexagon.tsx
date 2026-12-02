import type { ReactNode } from 'react';
import {
  HEXAGON_AXES,
  SECTION_LEAD,
  SECTION_TITLE,
  WARRIOR_STAGES,
  type HexagonAxis,
} from '@/components/landing/landing-content';
import { LandingHexagonChart } from '@/components/landing/LandingHexagonChart';
import { LandingReveal } from '@/components/landing/LandingReveal';
import { ThemedImage } from '@/components/landing/ThemedImage';
import type { Translate } from '@/i18n/types';

/**
 * `#hexagon`: what a bare model has, and what the gateway adds on every call.
 *
 * Three beats, in this order. The rendered triptych says it in one glance - one lit seam, then a
 * machine being charged, then all six seams lit and armoured. The radar says it as a shape: the
 * stock model is a single spike (generation only), the evolved one is the whole hexagon. The list
 * then names each edge and ties it to a mechanism this repository ships; an edge the gateway does
 * not provide would be the one unforgivable thing to draw here.
 *
 * The captions under the triptych are HTML, not part of the bitmap: they can be translated, read
 * by a screen reader and checked by a test, and the image stays free of lettering. They are
 * rendered from {@link WARRIOR_STAGES} rather than written out three times, so the stagger, the
 * emphasis and the order are one fact instead of three that can drift.
 */

function Triptych({ t }: { t: Translate }): ReactNode {
  return (
    <figure className="mx-auto mt-12 max-w-[1100px]">
      {/* An alpha plate on `--bg`: no frame, no shadow, no backdrop. See `ThemedImage`. */}
      <ThemedImage
        src="/landing/rsi-forge.png"
        width={1600}
        height={800}
        loading="lazy"
        alt={t('landing.hexagon.illustration.alt')}
        className="w-full"
      />
      <figcaption>
        <ul className="mt-4 grid grid-cols-3 gap-3 text-center text-xs leading-[18px]">
          {WARRIOR_STAGES.map((beat) => (
            <li
              key={beat.stage}
              // Staggered by 140ms so the eye finishes one caption before the next lights up. The
              // delay is an inline style, not `[animation-delay:...]`: Tailwind reads class names
              // out of source text, so an interpolated arbitrary value emits no CSS at all.
              style={{ animationDelay: `${beat.delayMs}ms` }}
              className={`animate-ignite text-muted${
                beat.emphasis === 'end' ? ' font-medium text-text' : ''
              }`}
            >
              {t(beat.labelKey)}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-center text-xs text-muted">{t('landing.hexagon.seams')}</p>
      </figcaption>
    </figure>
  );
}

function CoverageCard({ t }: { t: Translate }): ReactNode {
  return (
    <div className="rounded-card border border-border bg-surface p-6">
      <LandingHexagonChart
        axes={HEXAGON_AXES.map((axis) => ({
          id: axis.id,
          name: t(axis.nameKey),
          base: axis.base,
          boosted: axis.boosted,
        }))}
        labels={{
          chart: t('landing.hexagon.chart.label'),
          base: t('landing.benchmarks.legend.base'),
          boosted: t('landing.benchmarks.legend.ours'),
        }}
      />
      <p className="mt-4 text-xs leading-[18px] text-muted">{t('landing.hexagon.chart.caption')}</p>
    </div>
  );
}

function EdgeCell({ axis, t }: { axis: HexagonAxis; t: Translate }): ReactNode {
  const Icon = axis.icon;
  return (
    <li className="bg-surface transition-colors duration-150 ease-console hover:bg-surface-2">
      <div className="h-full p-5">
        <Icon size={18} strokeWidth={1.75} aria-hidden="true" className="text-brand" />
        <h3 className="mt-3 text-base font-medium">{t(axis.nameKey)}</h3>
        <p className="mt-1 text-sm leading-[22px] text-muted">{t(axis.factKey)}</p>
      </div>
    </li>
  );
}

export function LandingHexagon({ t }: { t: Translate }): ReactNode {
  return (
    <section
      id="hexagon"
      aria-labelledby="hexagon-title"
      className="scroll-mt-28 border-t border-border xl:scroll-mt-24"
    >
      <div className="mx-auto w-full max-w-console px-6 py-24 lg:px-8 lg:py-32">
        <LandingReveal>
          <h2 id="hexagon-title" className={SECTION_TITLE}>
            {t('landing.hexagon.title')}
          </h2>
          <p className={SECTION_LEAD}>{t('landing.hexagon.lead')}</p>
        </LandingReveal>

        <LandingReveal delay={90}>
          <Triptych t={t} />
        </LandingReveal>

        <div
          className="mt-12 grid gap-6
            lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:items-start"
        >
          <LandingReveal>
            <CoverageCard t={t} />
          </LandingReveal>
          <LandingReveal delay={90}>
            {/* One reveal for the whole list: hairlines are painted by the grid's own background,
                so staggering the cells would show six empty outlines before their content. */}
            <ul
              className="grid gap-px overflow-hidden rounded-card border border-border bg-border
                sm:grid-cols-2"
            >
              {HEXAGON_AXES.map((axis) => (
                <EdgeCell key={axis.id} axis={axis} t={t} />
              ))}
            </ul>
          </LandingReveal>
        </div>
      </div>
    </section>
  );
}
