'use client';

import { BrandMark } from '@/components/brand/BrandMark';
import { useI18n } from '@/i18n/LocaleProvider';

/** Keep the overview introduction readable while the session is being resolved. */
export function ProductIntro(): React.ReactNode {
  const { t } = useI18n();
  return (
    <section className="mb-6 border-b border-border pb-6">
      <div className="mb-4 lg:hidden">
        <BrandMark size={24} withWordmark />
        <p className="mt-0.5 text-xs leading-4 text-muted sm:hidden">
          {t('shell.product.definition')}
        </p>
      </div>
      <h2 className="text-xl font-semibold tracking-tight text-text lg:text-2xl">
        {t('shell.product.tagline')}
      </h2>
      <p className="mt-2 max-w-[65ch] text-sm leading-[22px] text-muted">
        {t('shell.product.intro')}
      </p>
    </section>
  );
}
