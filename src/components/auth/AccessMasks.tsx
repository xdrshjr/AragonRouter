'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { Lock, LogIn, ShieldAlert, UserPlus } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { cn } from '@/components/ui/cn';
import {
  ADMIN_REQUIRED_DESCRIPTION_KEY,
  ADMIN_REQUIRED_SELF_SERVICE_LABEL_KEY,
  ADMIN_REQUIRED_TITLE_KEY,
  GUEST_MASK_ACTION_KEY,
  GUEST_MASK_DESCRIPTION_KEY,
  GUEST_MASK_REGISTER_ACTION_KEY,
  GUEST_MASK_TITLE_KEY,
} from '@/components/auth/messages';
import { visibleNavItems } from '@/components/console/nav';
import type { UserPublic } from '@/components/console/types';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

/**
 * The pages a signed-in `member` may open, taken from the same marker the rail reads
 * (C-SHELL). Deriving them keeps the mask from advertising a page the shell would mask
 * again: the list *is* the `requiresAuth` set of `NAV_ITEMS`.
 *
 * The entries carry keys, not copy, so this module-scope evaluation cannot freeze the
 * language that happened to be active when the file was first imported.
 */
const SELF_SERVICE_ITEMS = visibleNavItems({ isAdmin: false, isAuthenticated: true });

/** Role badge in the mask footer: the wire enum is never shown verbatim. */
const ROLE_LABEL_KEYS: Record<'admin' | 'member', MessageKey> = {
  admin: 'shell.role.admin',
  member: 'shell.role.member',
};

/** The brand glow both masks share (same radial the /login page paints). */
const GLOW_CLASS =
  'pointer-events-none absolute inset-x-0 top-0 bg-[radial-gradient(60%_120%_at_50%_0%,' +
  'var(--brand-soft),transparent_70%)]';
/** Round icon badge above a mask headline. */
const BADGE_CLASS =
  'mx-auto flex h-11 w-11 items-center justify-center rounded-full border';

export interface GuestMaskProps {
  /** Opens the sign-in dialog. */
  onSignIn: () => void;
  /** Opens the dialog on the register tab (omitted while sign-ups are closed). */
  onRegister?: () => void;
  registrationEnabled?: boolean;
  /**
   * `/login?next=<current path>` - the deep-link fallback for visitors who want a
   * full page instead of the dialog (or who will bookmark the sign-in page).
   */
  loginHref?: string;
}

/**
 * What a guest sees where the panel content would be.
 *
 * The shell around it (sidebar, top bar, footer) stays mounted and navigable: the
 * product decision is "guests may look around the console, panel data needs an
 * account". Clicking the card opens the dialog, and the card also carries a real
 * button so the same action is reachable with the keyboard; `children` are never
 * mounted for a guest, so no panel ever fires an admin request.
 */
export function GuestMask({
  onSignIn,
  onRegister,
  registrationEnabled = false,
  loginHref,
}: GuestMaskProps): ReactNode {
  const { t } = useI18n();
  return (
    <div className="relative">
      <div
        aria-hidden="true"
        className={cn(GLOW_CLASS, 'h-40')}
      />
      <Card
        interactive
        onClick={onSignIn}
        className="relative cursor-pointer px-6 py-10 text-center"
      >
        <span
          className={cn(BADGE_CLASS, 'border-brand/40 bg-[color:var(--brand-soft)] text-brand')}
        >
          <Lock size={18} aria-hidden="true" />
        </span>
        <h2 className="mt-3 text-lg font-semibold leading-6 text-text">
          {t(GUEST_MASK_TITLE_KEY)}
        </h2>
        <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted">
          {t(GUEST_MASK_DESCRIPTION_KEY)}
        </p>

        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          <Button
            variant="primary"
            size="lg"
            onClick={(event) => {
              event.stopPropagation();
              onSignIn();
            }}
            leftIcon={<LogIn size={14} aria-hidden="true" />}
          >
            {t(GUEST_MASK_ACTION_KEY)}
          </Button>
          {registrationEnabled && onRegister ? (
            <Button
              variant="secondary"
              size="lg"
              onClick={(event) => {
                event.stopPropagation();
                onRegister();
              }}
              leftIcon={<UserPlus size={14} aria-hidden="true" />}
            >
              {t(GUEST_MASK_REGISTER_ACTION_KEY)}
            </Button>
          ) : null}
        </div>

        <p className="mt-5 text-[11px] leading-4 text-muted">
          {t('shell.guestMask.footNote')}
          {loginHref ? (
            <>
              {' '}
              <a href={loginHref} className="text-brand underline-offset-2 hover:underline">
                {t('shell.guestMask.openLoginPage')}
              </a>
            </>
          ) : null}
        </p>
      </Card>
    </div>
  );
}

export interface AdminRequiredMaskProps {
  /** The signed-in member account (null only in a detached render). */
  user: UserPublic | null;
  onSignOut: () => void;
  signingOut?: boolean;
}

/**
 * What a signed-in `member` sees on an administrator-only page (or an unknown path).
 *
 * The page behind the mask manages the whole instance (`withAdmin` answers 403), so
 * mounting it for a member would render a broken screen and a pile of refusals. The
 * shell stays, the person is told why *this* page is closed and what is open instead,
 * and the ways forward (the member's own pages, or a promotion and a refresh) are all
 * available without leaving the console.
 */
export function AdminRequiredMask({
  user,
  onSignOut,
  signingOut = false,
}: AdminRequiredMaskProps): ReactNode {
  const { t } = useI18n();
  return (
    <Card className="px-6 py-10 text-center">
      <span
        className={cn(BADGE_CLASS, 'border-warning/40 bg-[color:var(--warning-soft)] text-warning')}
      >
        <ShieldAlert size={18} aria-hidden="true" />
      </span>
      <h2 className="mt-3 text-lg font-semibold leading-6 text-text">
        {t(ADMIN_REQUIRED_TITLE_KEY)}
      </h2>
      <p role="alert" className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted">
        {t(ADMIN_REQUIRED_DESCRIPTION_KEY)}
      </p>
      {SELF_SERVICE_ITEMS.length > 0 ? (
        <nav aria-label={t(ADMIN_REQUIRED_SELF_SERVICE_LABEL_KEY)} className="mt-4">
          <p className="label-caps">{t(ADMIN_REQUIRED_SELF_SERVICE_LABEL_KEY)}</p>
          <ul className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
            {SELF_SERVICE_ITEMS.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className={cn(
                    'inline-flex items-center rounded-md border border-border px-2.5 py-1',
                    'text-xs leading-5 text-text transition-colors duration-150 ease-console',
                    'hover:border-brand/40 hover:text-brand',
                    'focus-visible:outline focus-visible:outline-2',
                    'focus-visible:outline-offset-2 focus-visible:outline-brand',
                  )}
                >
                  {t(item.labelKey)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
      {user ? (
        <p className="mt-3 flex items-center justify-center gap-2 text-xs leading-5 text-muted">
          <span className="mono">{user.username}</span>
          <Badge tone="neutral">{t(ROLE_LABEL_KEYS[user.role])}</Badge>
        </p>
      ) : null}
      <div className="mt-5 flex justify-center">
        <Button
          variant="secondary"
          onClick={onSignOut}
          loading={signingOut}
          loadingLabel={t('shell.signingOut')}
        >
          {t('shell.signOut')}
        </Button>
      </div>
    </Card>
  );
}
