'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { LogIn, LogOut, Menu } from 'lucide-react';
import { BrandMark } from '@/components/brand/BrandMark';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';
import { ThemeToggle } from '@/components/console/ThemeToggle';
import { LocaleToggle } from '@/components/console/LocaleToggle';
import { PlanChip } from '@/components/console/billing/PlanChip';
import {
  HEADER_ACTION_COMPACT_CLASS,
  HEADER_ACTION_ICON_SIZE,
  HEADER_ACTION_LABEL_CLASS,
  HEADER_ACTION_SIZE,
  HEADER_ACTION_VARIANT,
  HEADER_DIVIDER_CLASS,
} from '@/components/console/header-actions';
import { useToast } from '@/components/ui/Toast';
import { useAuth } from '@/components/auth/auth-context';
import { CONSOLE_BASE_PATH, findNavItem, isActivePath } from '@/components/console/nav';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

/** Sticky header bar; solid so the account area stays legible over the content. */
const HEADER_CLASS =
  'sticky top-0 z-30 border-b border-border bg-bg';

/**
 * The role badge shows the dictionary's word for the role, never the wire enum.
 *
 * `admin` / `member` are values of the session protocol; a badge is copy. Mapping through
 * a `Record` also means a new role is a compile error here instead of a raw enum leaking
 * into the UI.
 */
const ROLE_LABEL_KEYS: Record<'admin' | 'member', MessageKey> = {
  admin: 'shell.role.admin',
  member: 'shell.role.member',
};

export interface TopbarProps {
  pathname: string | null;
  /** Opens the mobile navigation drawer. */
  onOpenNav: () => void;
}

/**
 * Sticky page header: mobile nav trigger, current section title, the device preferences
 * (theme, language) and the account area.
 *
 * Order is deliberate and fixed: theme -> language -> hairline -> identity -> sign out.
 * The two switches describe "how this device looks", the identity group describes "who you
 * are"; the 1px rule states that difference without a second container. Sign out stays at
 * the far right, where destructive/terminal actions are expected.
 *
 * The account area is the shell's identity readout (C-AUTH-CONTEXT): a guest gets a single
 * "Sign in" button that opens the dialog, a signed-in account gets its display name, role
 * badge and the sign-out action. It owns no data fetching - `useAuth()` is the single
 * source, so signing in refreshes the header without a second session request.
 *
 * The title also states the scope of the page when the route is `adminOnly` and the
 * visitor is not an administrator: the rail can hide those entries (C-SHELL), but a
 * member who typed the URL by hand should still read the same reason here.
 */
export function Topbar({ pathname, onOpenNav }: TopbarProps): React.ReactNode {
  const item = findNavItem(pathname);
  const isOverview = isActivePath(pathname, CONSOLE_BASE_PATH, true);
  const auth = useAuth();
  const toast = useToast();
  const { t } = useI18n();
  const [signingOut, setSigningOut] = useState(false);
  /** True on a page this signed-in account may not use; derived from context only. */
  const isRestricted = item.adminOnly === true && !auth.isAdmin;

  const handleSignOut = useCallback(() => {
    setSigningOut(true);
    void auth
      .signOut()
      .catch(() => {
        // `signOut` already swallows transport failures; this only guards the toast.
      })
      .finally(() => {
        setSigningOut(false);
        toast.push({ title: t('shell.signedOutToast'), tone: 'success' });
      });
  }, [auth, t, toast]);

  return (
    <header className={HEADER_CLASS}>
      <div className="flex h-14 items-center justify-between gap-3 px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            onClick={onOpenNav}
            aria-label={t('shell.nav.open')}
          >
            <Menu size={18} aria-hidden="true" />
          </Button>
          {/* Product mark at the far left of the header. The rail repeats it on
              desktop, but the identity has to survive the collapsed layout too.
              `BrandMark` owns the per-theme plate swap (dark plate vs
              `/brand/brand-mark-on-light.png`), so the light surface never shows a
              near-black square here; `shrink-0` keeps the square from squashing
              while the title truncates.

              It is a link to the marketing root, and the hit area is 36x36 while the
              box that occupies layout stays 20x20: `p-2 -m-2` grows the target and
              cancels the padding back out, so `tests/ui/header-actions.test.tsx`
              (which budgets the title's width from `BRAND_MARK = 20`) keeps holding.
              `prefetch={false}` because leaving the console is not the likely next
              step, and this tree is per-request dynamic anyway. */}
          <Link
            href="/"
            aria-label={t('shell.brand.home')}
            title={t('shell.brand.home')}
            prefetch={false}
            className="-m-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-md p-2
              transition-colors duration-150 ease-console hover:bg-surface-2
              focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2
              focus-visible:outline-brand"
          >
            <BrandMark size={20} />
          </Link>
          <div className="min-w-0">
            <h1
              className="flex min-w-0 items-center gap-1.5 text-sm font-semibold leading-5 text-text"
            >
              <span className="truncate">{t(item.labelKey)}</span>
              {isRestricted ? <Badge tone="warning">{t('shell.badge.adminOnly')}</Badge> : null}
            </h1>
            <p className={cn('hidden truncate text-[11px] leading-4 text-muted',
              isOverview ? 'lg:block' : 'sm:block')}>
              {t(item.hintKey)}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <ThemeToggle />
          <LocaleToggle />
          <span aria-hidden="true" className={HEADER_DIVIDER_CLASS} />
          {auth.status === 'loading' ? (
            <span className="flex items-center gap-1.5 text-xs leading-5 text-muted">
              <Spinner size={12} label={null} />
              <span className="sr-only">{t('shell.session.checking')}</span>
            </span>
          ) : auth.status === 'authenticated' && auth.user ? (
            <>
              <div className="hidden min-w-0 items-center gap-2 sm:flex">
                <span className="max-w-[8rem] truncate text-xs font-medium leading-5 text-text lg:max-w-[12rem]">
                  {auth.user.displayName ?? auth.user.username}
                </span>
                <Badge tone={auth.user.role === 'admin' ? 'brand' : 'neutral'}>
                  {t(ROLE_LABEL_KEYS[auth.user.role])}
                </Badge>
                <PlanChip />
              </div>
              <SignOutButton isBusy={signingOut} onSignOut={handleSignOut} />
            </>
          ) : (
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                auth.openLogin('login');
              }}
              leftIcon={<LogIn size={14} aria-hidden="true" />}
            >
              {t('shell.signIn')}
            </Button>
          )}
        </div>
      </div>
      {isOverview ? (
        <p className="hidden px-6 pb-2 text-xs leading-4 text-muted sm:block lg:hidden">
          {t('shell.product.definition')}
        </p>
      ) : null}
    </header>
  );
}

interface SignOutButtonProps {
  isBusy: boolean;
  onSignOut: () => void;
}

/**
 * Sign out. Below `sm` it is the icon alone (`HEADER_ACTION_LABEL_CLASS`), so the account area
 * leaves the page title its width; `aria-label` and `title` carry the name the hidden word no
 * longer provides, and follow the request while it runs.
 */
function SignOutButton({ isBusy, onSignOut }: SignOutButtonProps): React.ReactNode {
  const { t } = useI18n();
  const name = isBusy ? t('shell.signingOut') : t('shell.signOut');
  return (
    <Button
      variant={HEADER_ACTION_VARIANT}
      size={HEADER_ACTION_SIZE}
      className={HEADER_ACTION_COMPACT_CLASS}
      onClick={onSignOut}
      loading={isBusy}
      loadingLabel={t('shell.signingOut')}
      aria-label={name}
      title={name}
      leftIcon={<LogOut size={HEADER_ACTION_ICON_SIZE} aria-hidden="true" />}
    >
      <span className={HEADER_ACTION_LABEL_CLASS}>{t('shell.signOut')}</span>
    </Button>
  );
}
