'use client';

import type { ReactNode } from 'react';
import { DocCopyAction } from '@/components/console/docs/DocCodeExample';

export interface BaseUrlRowProps {
  /** Row label, already translated by the caller - this file holds no English copy. */
  readonly label: string;
  /** The complete address to show and to copy. */
  readonly value: string;
  /** The environment variable or client field this value belongs in, when shown. */
  readonly targetName?: string;
  /** Visible copy-button text, already translated. */
  readonly copyLabel: string;
  /**
   * Accessible name for the copy button, already translated.
   *
   * It defaults to `copyLabel`, but the card passes a distinguished one: two buttons that
   * both announce "Copy" are indistinguishable in a screen reader's button list, so the
   * name must say *which* address it copies.
   */
  readonly copyAriaLabel?: string;
}

/**
 * One address: label, the value itself, and a copy button.
 *
 * Three deliberate choices:
 *
 *  1. The address is `break-all` and never `truncate`. A base URL is a machine string: an
 *     ellipsis in the middle of it makes it unreadable *and* unverifiable, which defeats
 *     the point of showing it at all. Wrapping is the only correct behaviour on a narrow
 *     viewport.
 *  2. It is `select-all`, so one click (or a keyboard selection) grabs the whole value.
 *  3. Copying reuses `DocCopyAction` rather than a fresh implementation: that component
 *     already falls back to `execCommand('copy')` outside a secure context, shows a toast,
 *     and - when even that fails - drops the value into a read-only `textarea` the user
 *     can select by hand. `min-h-10` is passed here because the button's own sizes are
 *     28px and 36px, and a 40px touch target is the caller's job.
 */
export function BaseUrlRow({
  label, value, targetName, copyLabel, copyAriaLabel,
}: BaseUrlRowProps): ReactNode {
  return <div className="flex flex-col gap-2 border-t border-border py-3 first:border-t-0
    first:pt-0 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
    <div className="min-w-0 flex-1">
      <p className="text-2xs font-medium uppercase text-muted">{label}</p>
      <p className="mono mt-1 select-all break-all whitespace-normal text-sm leading-6 text-text">
        {value}
      </p>
      {targetName ? <p className="mono mt-1 break-all text-xs text-muted">{targetName}</p> : null}
    </div>
    <div className="shrink-0 sm:pt-5">
      <DocCopyAction value={value} label={copyLabel} ariaLabel={copyAriaLabel ?? copyLabel}
        className="min-h-10" />
    </div>
  </div>;
}
