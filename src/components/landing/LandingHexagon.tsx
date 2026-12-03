import type { ReactNode } from 'react';
import {
  ROBOT_MODULES,
  SECTION_LEAD,
  SECTION_TITLE,
  type RobotModule,
} from '@/components/landing/landing-content';
import { LandingReveal } from '@/components/landing/LandingReveal';
import { ThemedImage } from '@/components/landing/ThemedImage';
import type { Translate } from '@/i18n/types';

function RobotDiagram({ t }: { t: Translate }): ReactNode {
  return (
    <figure className="relative mx-auto aspect-[400/360] w-full max-w-[18rem] lg:col-start-2 lg:row-start-1 lg:max-w-none">
      {/* Frame the fully connected robot in the original theme-matched triptych. The
          image and the port coordinates below scale together in a 400 by 360 view. */}
      <div className="absolute inset-y-0 left-[22.5%] w-[56%] overflow-hidden">
        <ThemedImage
          src="/landing/rsi-forge.png"
          width={1600}
          height={800}
          alt={t('landing.hexagon.illustration.alt')}
          loading="lazy"
          className="absolute left-[-243.75%] top-[-8.3333%] h-auto w-[387.5%] max-w-none"
        />
      </div>
      <svg aria-hidden="true" viewBox="0 0 400 360" className="absolute inset-0 hidden w-full lg:block">
        {ROBOT_MODULES.map(({ id, wire, port }) => (
          <g key={id} strokeLinejoin="round">
            <path d={wire} className="fill-none stroke-bg" strokeWidth="3.5" />
            <path d={wire} className="fill-none stroke-brand" strokeWidth="1.5" />
            <circle cx={port[0]} cy={port[1]} r="3.5" className="fill-brand stroke-bg" />
          </g>
        ))}
      </svg>
      <figcaption className="absolute inset-x-0 bottom-0 text-center text-sm font-semibold text-text">
        {t('landing.hexagon.core')}
      </figcaption>
    </figure>
  );
}

function ModuleList({ modules, side, t }: {
  modules: readonly RobotModule[];
  side: 'left' | 'right';
  t: Translate;
}): ReactNode {
  const left = side === 'left';
  return (
    <ul className={`grid lg:row-start-1 lg:h-[360px] lg:grid-rows-3 ${left ? 'lg:col-start-1' : 'lg:col-start-3'}`}>
      {modules.map(({ id, icon: Icon, nameKey, factKey }) => (
        <li key={id} className={`flex items-center gap-4 border-t border-border py-4 lg:border-0 lg:py-2 ${left ? 'lg:flex-row-reverse lg:text-right' : ''}`}>
          <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-border bg-surface text-brand">
            <Icon aria-hidden="true" size={20} strokeWidth={1.75} />
          </span>
          <div>
            <h3 className="text-lg font-semibold leading-tight">{t(nameKey)}</h3>
            <p className="mt-1 text-sm leading-relaxed text-muted">{t(factKey)}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function LandingHexagon({ t }: { t: Translate }): ReactNode {
  return (
    <section id="hexagon" aria-labelledby="hexagon-title" className="scroll-mt-28 border-t border-border xl:scroll-mt-24">
      <div className="mx-auto w-full max-w-console px-6 py-24 lg:px-8 lg:py-32">
        <LandingReveal>
          <h2 id="hexagon-title" className={SECTION_TITLE}>{t('landing.hexagon.title')}</h2>
          <p className={SECTION_LEAD}>{t('landing.hexagon.lead')}</p>
        </LandingReveal>
        <LandingReveal delay={90}>
          <div className="mx-auto mt-6 grid max-w-xl lg:mt-12 lg:max-w-none lg:grid-cols-[1fr_400px_1fr] lg:items-center">
            <RobotDiagram t={t} />
            <ModuleList modules={ROBOT_MODULES.slice(0, 3)} side="left" t={t} />
            <ModuleList modules={ROBOT_MODULES.slice(3)} side="right" t={t} />
          </div>
        </LandingReveal>
      </div>
    </section>
  );
}
