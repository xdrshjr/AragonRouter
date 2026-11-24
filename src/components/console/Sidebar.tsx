'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BrandMark } from '@/components/brand/BrandMark';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/components/ui/cn';
import { useAuth } from '@/components/auth/auth-context';
import { NavCountBadge } from '@/components/console/NavCountBadge';
import { useAgentInboxCount } from '@/components/console/me/use-agent-inbox-count';
import { visibleNavItems, isActivePath, type NavItem } from '@/components/console/nav';
import { useI18n } from '@/i18n/LocaleProvider';

export interface SidebarProps {
  onNavigate?: () => void;
}

const AGENT_HREF = '/console/agent';

function NavLink({ item, onNavigate, count = 0 }: {
  item: NavItem;
  onNavigate?: () => void;
  count?: number;
}) {
  const pathname = usePathname();
  const { t } = useI18n();
  const active = isActivePath(pathname, item.href, item.exact);
  const Icon = item.icon;
  return <li>
    <Link href={item.href} onClick={onNavigate} aria-current={active ? 'page' : undefined}
      className={cn(
        'group flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm',
        'transition-colors duration-150 ease-console focus-visible:outline',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
        active ? 'bg-surface-2 font-medium text-text'
          : 'text-muted hover:bg-surface-2/60 hover:text-text',
      )}>
      <Icon size={15} aria-hidden="true"
        className={cn('shrink-0', active ? 'text-brand' : 'text-muted group-hover:text-text')} />
      <span className="truncate">{t(item.labelKey)}</span>
      {item.adminOnly ? <Badge tone="neutral" className="ml-auto">
        {t('shell.badge.admin')}
      </Badge> : null}
      {item.href === AGENT_HREF ? <NavCountBadge count={count} /> : null}
    </Link>
  </li>;
}

/** Keep auxiliary destinations reachable while the main navigation scrolls. */
export function Sidebar({ onNavigate }: SidebarProps): React.ReactNode {
  const auth = useAuth();
  const { t } = useI18n();
  const inboxCount = useAgentInboxCount(auth.user !== null);
  const items = visibleNavItems({ isAdmin: auth.isAdmin, isAuthenticated: auth.user !== null });
  const main = items.filter((item) => item.placement !== 'bottom');
  const bottom = items.filter((item) => item.placement === 'bottom');
  return <nav aria-label={t('shell.sections.label')}
    className="flex h-full min-h-0 flex-col gap-5 px-3 py-4">
    <div className="flex min-w-0 shrink-0 flex-col gap-0.5 px-2 py-1">
      <Link href="/" onClick={onNavigate} aria-label={t('shell.brand.home')} prefetch={false}
        className="flex min-w-0 items-center overflow-hidden rounded-md
          focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand">
        <BrandMark size={28} withWordmark />
      </Link>
      <p className="text-xs leading-4 text-muted">{t('shell.product.definition')}</p>
    </div>
    <div className="min-h-0 flex-1 overflow-y-auto">
      <p className="label-caps px-2 pb-1.5">{t('shell.rail.platform')}</p>
      {main.length === 0 ? <p className="px-2 text-[11px] leading-4 text-muted">
        {t('shell.rail.guestHint')}
      </p> : null}
      <ul className="space-y-0.5">
        {main.map((item) => <NavLink key={item.href} item={item} onNavigate={onNavigate}
          count={inboxCount} />)}
      </ul>
    </div>
    <div className="shrink-0 rounded-md border border-border bg-surface-2/60 px-2.5 py-2">
      <p className="label-caps">{t('shell.rail.relayLabel')}</p>
      <p className="mt-1 text-[11px] leading-4 text-muted">
        {t('shell.rail.relayPrefix')} <span className="mono text-text">/api/v1</span>
        {t('shell.rail.relaySuffix')}
      </p>
    </div>
    <ul data-nav-placement="bottom"
      className="mt-auto shrink-0 space-y-0.5 border-t border-border pt-3">
      {bottom.map((item) => <NavLink key={item.href} item={item} onNavigate={onNavigate} />)}
    </ul>
  </nav>;
}
