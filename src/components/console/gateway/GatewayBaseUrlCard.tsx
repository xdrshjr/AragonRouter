'use client';

import type { ReactNode } from 'react';
import { useId } from 'react';
import { ArrowRight, Network } from 'lucide-react';
import { useI18n } from '@/i18n/LocaleProvider';
import { BaseUrlRow } from './BaseUrlRow';
import { useGatewayOrigin } from './use-gateway-origin';
import {
  buildGatewayBaseUrls,
  isPrivateGatewayOrigin,
} from '@/shared/gateway-origin/pure';

export interface GatewayBaseUrlCardProps {
  /** Origin derived on the server; missing means "not resolvable yet". */
  readonly initialOrigin?: string | null;
  /** `compact` for the overview page, `docs` for the reference (endpoints + env names). */
  readonly variant?: 'compact' | 'docs';
  /**
   * The explicitly configured `PUBLIC_BASE_URL`, when the operator set one. Shown only by
   * the `docs` variant, and only when it disagrees with the address in the browser.
   */
  readonly configuredOrigin?: string | null;
}

/**
 * The two base URLs of this deployment, spliced from the address the console is open at.
 *
 * Why two and not one: the Anthropic SDK appends `/v1/messages` after its `baseURL` and the
 * OpenAI SDK appends `/chat/completions`, so the two clients need values that differ by one
 * path segment (`.../api` versus `.../api/v1`). A single origin handed to either one lands
 * on a 404 that the user cannot diagnose from here - which is exactly why this card shows
 * the spliced value rather than the origin and a paragraph of explanation.
 *
 * The card never fetches anything: everything it shows is derived from a string it was
 * given. No request, no quota, no loading state beyond "the address is not known yet".
 */
export function GatewayBaseUrlCard({
  initialOrigin, variant = 'compact', configuredOrigin = null,
}: GatewayBaseUrlCardProps): ReactNode {
  const { t } = useI18n();
  const headingId = useId();
  const origin = useGatewayOrigin(initialOrigin);
  const urls = buildGatewayBaseUrls(origin);

  if (urls === null) {
    return <section aria-labelledby={headingId}
      className="mb-8 min-w-0 rounded-card border border-border bg-surface p-4 shadow-card
        sm:p-5">
      <h2 id={headingId} className="text-sm font-semibold text-text">
        {t('common.baseUrl.title')}
      </h2>
      <p role="status" aria-busy="true" className="mt-2 text-xs leading-6 text-muted">
        {t('docs.originPending')}
      </p>
    </section>;
  }

  const isDocs = variant === 'docs';
  const showConfigured = isDocs && configuredOrigin !== null && configuredOrigin !== urls.origin;
  return <section aria-labelledby={headingId}
    className="mb-8 min-w-0 rounded-card border border-border bg-surface p-4 shadow-card
      sm:p-5">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <h2 id={headingId} className="text-sm font-semibold text-text">
        {t('common.baseUrl.title')}
      </h2>
      <p className="text-xs text-muted">{t('common.baseUrl.derived')}</p>
    </div>
    <div className="mt-3">
      <BaseUrlRow label={t('common.baseUrl.anthropic')} value={urls.anthropic}
        targetName={isDocs ? 'ANTHROPIC_BASE_URL' : undefined}
        copyLabel={t('common.baseUrl.copy')}
        copyAriaLabel={t('common.baseUrl.copyAnthropic')} />
      <BaseUrlRow label={t('common.baseUrl.openai')} value={urls.openai}
        targetName={isDocs ? 'base_url' : undefined}
        copyLabel={t('common.baseUrl.copy')}
        copyAriaLabel={t('common.baseUrl.copyOpenai')} />
    </div>
    {isDocs ? <div className="mt-4 border-t border-border pt-3">
      <p className="text-2xs font-medium uppercase text-muted">{t('common.baseUrl.endpoints')}</p>
      <dl className="mono mt-2 space-y-1 break-all text-xs leading-6 text-muted">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <dt className="text-text">{t('common.baseUrl.messages')}</dt>
          <dd className="select-all">{urls.endpoints.messages}</dd>
        </div>
        <div className="flex flex-wrap items-baseline gap-x-2">
          <dt className="text-text">{t('common.baseUrl.chat')}</dt>
          <dd className="select-all">{urls.endpoints.chatCompletions}</dd>
        </div>
        <div className="flex flex-wrap items-baseline gap-x-2">
          <dt className="text-text">{t('common.baseUrl.models')}</dt>
          <dd className="select-all">{urls.endpoints.models}</dd>
        </div>
      </dl>
    </div> : null}
    {showConfigured ? <p className="mt-3 flex items-start gap-2 border-t border-border pt-3
      text-xs leading-6 text-muted">
      <Network size={13} aria-hidden="true" className="mt-1 shrink-0 text-info" />
      <span>{t('common.baseUrl.differs', { origin: configuredOrigin })}</span>
    </p> : null}
    {isDocs && isPrivateGatewayOrigin(urls.origin) ? <p className="mt-2 flex items-start gap-2
      text-xs leading-6 text-muted">
      <ArrowRight size={13} aria-hidden="true" className="mt-1 shrink-0 text-warning" />
      <span>{t('common.baseUrl.privateHint')}</span>
    </p> : null}
  </section>;
}
