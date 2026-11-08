'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BrandMark } from '@/components/brand/BrandMark';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/components/ui/cn';
import { useAuth } from '@/components/auth/auth-context';
import { visibleNavItems, isActivePath } from '@/components/console/nav';
import { useI18n } from '@/i18n/LocaleProvider';

export interface SidebarProps {
  /** Rendered inside the mobile drawer: selecting a link must close it. */
  onNavigate?: () => void;
}

/**
 * Fixed navigation rail (Supabase-style: product mark on top, one flat list of
 * sections, muted labels, brand-tinted active row).
 *
 * Which entries exist is decided by `visibleNavItems({isAdmin, isAuthenticated})` from
 * the auth context (C-AUTH-CONTEXT), never by a fetch of its own: an `adminOnly` section
 * manages the whole instance and is absent for everybody else, while a `requiresAuth`
 * section (the pages scoped to the account itself) is present for any signed-in visitor
 * and hidden from a guest. An admin sees the administrator entries with a small "Admin"
 * marker so the scope of the page is obvious before clicking it.
 *
 * Labels are resolved here, at render time, from `item.labelKey`: the nav table stores keys
 * rather than strings because `AccessMasks` reads `visibleNavItems(...)` at module scope,
 * where a resolved string would freeze the language that happened to be active on import.
 *
 * A guest therefore gets no section links at all - every entry is gated by one of the
 * two markers - and the rail says so instead of rendering an empty list.
 */
export function Sidebar({ onNavigate }: SidebarProps): React.ReactNode {
  const pathname = usePathname();
  const auth = useAuth();
  const { t } = useI18n();
  const items = visibleNavItems({
    isAdmin: auth.isAdmin,
    isAuthenticated: auth.user !== null,
  });

  return (
    <nav aria-label={t('shell.sections.label')} className="flex h-full flex-col gap-6 px-3 py-4">
      <Link
        href="/console"
        onClick={onNavigate}
        className="flex min-w-0 items-center gap-2 rounded-md px-2 py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
      >
        {/*
          Brand lockup + subtitle.

          Narrow-width policy: the desktop rail is 224px and the mobile drawer is
          256px, so the row itself must never grow past its container. `min-w-0`
          lets the flex item shrink below its content width, and `overflow-hidden`
          turns that shrink into a hard clip: `BrandMark` clips the wordmark at its
          right edge (C-BRANDMARK-PROPS) and the subtitle truncates with an
          ellipsis. Without both, a long wordmark would push the nav links out of
          the drawer instead of being cut.

          `pl-9` (36px) = 28px mark + 8px BrandMark gap-2: keep it in sync with the
          `size={28}` below, otherwise the subtitle silently drifts out of alignment.
        */}
        <span className="block min-w-0 overflow-hidden">
          <BrandMark size={28} withWordmark />
          <span className="mt-0.5 block truncate pl-9 text-[11px] leading-4 text-muted">
            {t('shell.rail.subtitle')}
          </span>
        </span>
      </Link>

      <div className="flex-1 space-y-6">
        <div>
          <p className="label-caps px-2 pb-1.5">{t('shell.rail.platform')}</p>
          {items.length === 0 ? (
            // Every section is gated (C-SHELL), so a guest has nothing to click. Saying
            // so is more honest than an empty list under a "Platform" heading.
            <p className="px-2 text-[11px] leading-4 text-muted">{t('shell.rail.guestHint')}</p>
          ) : null}
          <ul className="space-y-0.5">
            {items.map((item) => {
              const active = isActivePath(pathname, item.href, item.exact);
              const Icon = item.icon;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'group flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm transition-colors duration-150 ease-console',
                      'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
                      active
                        ? 'bg-surface-2 font-medium text-text'
                        : 'text-muted hover:bg-surface-2/60 hover:text-text',
                    )}
                  >
                    <Icon
                      size={15}
                      aria-hidden="true"
                      className={cn('shrink-0', active ? 'text-brand' : 'text-muted group-hover:text-text')}
                    />
                    <span className="truncate">{t(item.labelKey)}</span>
                    {item.adminOnly ? (
                      <Badge tone="neutral" className="ml-auto">
                        {t('shell.badge.admin')}
                      </Badge>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      </div>

      <div className="rounded-md border border-border bg-surface-2/60 px-2.5 py-2">
        <p className="label-caps">{t('shell.rail.relayLabel')}</p>
        <p className="mt-1 text-[11px] leading-4 text-muted">
          {t('shell.rail.relayPrefix')} <span className="mono text-text">/api/v1</span>
          {t('shell.rail.relaySuffix')}
        </p>
      </div>
    </nav>
  );
}
