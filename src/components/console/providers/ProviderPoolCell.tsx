'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { KeyRound } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/components/ui/cn';
import {
  describePoolAvailability,
  keysPageHref,
  describePoolSegments,
  poolSegments,
  type PoolBadgeView,
  type PoolSegmentKey,
} from '@/components/console/credential-view';
import type { CredentialSummary } from '@/components/console/types';

const SEGMENT_FILL: Record<PoolSegmentKey, string> = {
  available: 'bg-brand',
  cooling: 'bg-warning',
  attention: 'bg-danger',
  disabled: 'bg-border-strong',
};

export interface ProviderPoolCellProps {
  summary: CredentialSummary;
  /** Masked hint of the first key; shown as a tooltip only. */
  maskedKey: string;
  /** "Pool low" / "Pool depleted" for an enabled provider whose keys are running out. */
  badge?: PoolBadgeView | null;
  /** Keys that can serve right now; when known it replaces the coarser "available" count. */
  usable?: number;
}

/**
 * The "Key pool" cell: `9 / 12 available` over a four-slice bar.
 *
 * The slices are decorative (`aria-hidden`); the same facts are in the visible text and in
 * a `sr-only` sentence, so colour is never the only carrier. A provider without keys gets
 * a warning badge instead, because it cannot serve anything.
 */
export function ProviderPoolCell({
  summary,
  maskedKey,
  badge = null,
  usable,
}: ProviderPoolCellProps): ReactNode {
  if (summary.total === 0) {
    return (
      <Badge tone="warning" dot title="Add a key on the Keys page before this provider can serve">
        No keys
      </Badge>
    );
  }
  const segments = poolSegments(summary).filter((segment) => segment.count > 0);
  const weight = segments.reduce((sum, segment) => sum + segment.count, 0);
  return (
    <div className="min-w-[8rem]" title={maskedKey ? `First key ${maskedKey}` : undefined}>
      <span className="tabular block text-xs font-medium text-text">
        {describePoolAvailability(summary, usable)}
      </span>
      <span
        aria-hidden="true"
        className="mt-1 flex h-1.5 w-full gap-px overflow-hidden rounded-full bg-surface-2"
      >
        {segments.map((segment) => (
          <span
            key={segment.key}
            className={cn('h-full', SEGMENT_FILL[segment.key])}
            style={{ width: `${(segment.count / weight) * 100}%` }}
          />
        ))}
      </span>
      <span className="sr-only">{describePoolSegments(summary)}</span>
      {badge ? (
        <Badge
          tone={badge.tone === 'danger' ? 'danger' : 'warning'}
          dot
          className="mt-1"
          title="Open the keys page to add or repair keys"
        >
          {badge.label}
        </Badge>
      ) : null}
    </div>
  );
}

const KEYS_LINK_CLASS = cn(
  'inline-flex h-8 select-none items-center justify-center gap-1.5 whitespace-nowrap',
  'rounded-md px-3',
  'border border-border-strong bg-surface-2 text-xs font-medium text-text',
  'transition-colors duration-150 ease-console hover:border-text-muted hover:bg-surface',
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
  'focus-visible:outline-brand',
);

export interface KeysLinkProps {
  providerId: string;
  providerName: string;
}

/** "Keys" button: a real link (middle-click, copy address) styled like a small button. */
export function KeysLink({ providerId, providerName }: KeysLinkProps): ReactNode {
  return (
    <Link
      href={keysPageHref(providerId)}
      aria-label={`Manage keys of ${providerName}`}
      className={KEYS_LINK_CLASS}
    >
      <KeyRound size={13} aria-hidden="true" />
      Keys
    </Link>
  );
}
