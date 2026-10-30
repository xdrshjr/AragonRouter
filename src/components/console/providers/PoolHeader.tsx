'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Switch } from '@/components/ui/Switch';
import { POOL_INTRO } from '@/components/console/credential-copy';
import type { ProviderPublic } from '@/components/console/types';

export interface PoolHeaderProps {
  provider: ProviderPublic;
  togglePending: boolean;
  onToggleEnabled: (enabled: boolean) => void;
}

/** Breadcrumb, provider identity and its on/off switch. */
export function PoolHeader(props: PoolHeaderProps): ReactNode {
  const { provider, togglePending, onToggleEnabled } = props;
  return (
    <header className="space-y-2">
      <nav aria-label="Breadcrumb">
        <ol className="flex items-center gap-1 text-xs leading-5 text-muted">
          <li>
            <Link href="/console/providers" className="hover:text-text hover:underline">
              Providers
            </Link>
          </li>
          <li aria-hidden="true">
            <ChevronRight size={12} />
          </li>
          <li aria-current="page" className="min-w-0 truncate text-text">
            {provider.name}
          </li>
        </ol>
      </nav>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="label-caps">Keys</p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <h2 className="truncate text-xl font-semibold leading-7 text-text">{provider.name}</h2>
            <Badge tone={provider.protocol === 'anthropic' ? 'brand' : 'info'}>
              {provider.protocol}
            </Badge>
          </div>
          <p className="mono mt-1 truncate text-xs text-muted" title={provider.baseUrl}>
            {provider.baseUrl}
          </p>
          <p className="mt-1 max-w-3xl text-xs leading-5 text-muted">{POOL_INTRO}</p>
        </div>
        <Switch
          checked={provider.enabled}
          onCheckedChange={onToggleEnabled}
          label={`${provider.enabled ? 'Disable' : 'Enable'} ${provider.name}`}
          description={provider.enabled ? 'Provider enabled' : 'Provider disabled'}
          pending={togglePending}
        />
      </div>
    </header>
  );
}
