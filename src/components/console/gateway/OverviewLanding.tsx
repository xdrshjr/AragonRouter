'use client';

import type { ReactNode } from 'react';
import { OverviewPanel } from '@/components/console/OverviewPanel';
import { GatewayBaseUrlCard } from './GatewayBaseUrlCard';

export interface OverviewLandingProps {
  /** Origin derived on the server; passed straight through to the card. */
  readonly initialOrigin?: string | null;
}

/**
 * The `/console` page body: the base-URL card first, then the existing overview.
 *
 * The card sits *outside* `OverviewPanel` on purpose. That component opens with an early
 * return that sends a signed-in member to their own dashboard
 * (`MeUsagePanel`), so anything rendered inside it would either miss members or force a
 * rewrite of that branch - which a source-level assertion in the console test suite pins
 * verbatim. Wrapping the panel instead reaches administrators and members alike without
 * touching it, and leaves the panel's own first-paint markup (its exact count of skeleton
 * cards included) completely unchanged.
 */
export function OverviewLanding({ initialOrigin }: OverviewLandingProps): ReactNode {
  return <>
    <GatewayBaseUrlCard initialOrigin={initialOrigin} />
    <OverviewPanel />
  </>;
}
