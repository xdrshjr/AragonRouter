'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BrandMark } from '@/components/brand/BrandMark';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/components/ui/cn';
import { useAuth } from '@/components/auth/auth-context';
import { visibleNavItems, isActivePath } from '@/components/console/nav';

export interface SidebarProps {
  /** Rendered inside the mobile drawer: selecting a link must close it. */
  onNavigate?: () => void;
}

/**
 * Fixed navigation rail (Supabase-style: product mark on top, one flat list of
 * sections, muted labels, brand-tinted active row).
 *
 * Which entries exist is decided by `visibleNavItems({isAdmin, isAuthenticated})` from
 * the auth context (C-AUTH-CONTEXT), never by a fetch of its own: a guest and a `member`
 * cannot use `adminOnly` sections, so those links are absent instead of dead, and
 * `requiresAuth` entries (the account's own credentials) stay hidden from a guest. An
 * admin sees the administrator entries with a small "Admin" marker so the scope of the
 * page is obvious before clicking it.
 */
export function Sidebar({ onNavigate }: SidebarProps): React.ReactNode {
  const pathname = usePathname();
  const auth = useAuth();
  const items = visibleNavItems({
    isAdmin: auth.isAdmin,
    isAuthenticated: auth.user !== null,
  });

  return (
    <nav aria-label="Console sections" className="flex h-full flex-col gap-6 px-3 py-4">
      <Link
        href="/console"
        onClick={onNavigate}
        className="flex items-center gap-2 rounded-md px-2 py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
      >
        {/* Product mark + wordmark stacked over the subtitle.
            `pl-9` (36px) = 28px mark + 8px BrandMark gap-2: keep it in sync with the
            `size={28}` below, otherwise the subtitle silently drifts out of alignment. */}
        <span className="min-w-0">
          <BrandMark size={28} withWordmark />
          <span className="mt-0.5 block truncate pl-9 text-[11px] leading-4 text-muted">
            Relay console
          </span>
        </span>
      </Link>

      <div className="flex-1 space-y-6">
        <div>
          <p className="label-caps px-2 pb-1.5">Platform</p>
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
                    <span className="truncate">{item.label}</span>
                    {item.adminOnly ? (
                      <Badge tone="neutral" className="ml-auto">
                        Admin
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
        <p className="label-caps">Relay</p>
        <p className="mt-1 text-[11px] leading-4 text-muted">
          Client traffic is served from <span className="mono text-text">/api/v1</span>.
        </p>
      </div>
    </nav>
  );
}
