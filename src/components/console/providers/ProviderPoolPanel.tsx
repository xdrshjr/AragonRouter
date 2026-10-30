'use client';

import { useCallback, type ReactNode } from 'react';
import Link from 'next/link';
import { ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/EmptyState';
import { LoadingBlock } from '@/components/ui/Spinner';
import { useToast } from '@/components/ui/Toast';
import { useAuth } from '@/components/auth/auth-context';
import {
  ADMIN_REQUIRED_DESCRIPTION,
  ADMIN_REQUIRED_TITLE,
} from '@/components/auth/messages';
import { useAdminQuery, useAsyncAction } from '@/components/console/use-admin-query';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import { isUnauthorized, listProviders, updateProvider } from '@/components/console/api';
import {
  PROVIDER_MISSING_DESCRIPTION,
  PROVIDER_MISSING_TITLE,
} from '@/components/console/credential-copy';
import { readPoolSummary } from '@/components/console/credential-view';
import { PoolDialogs } from '@/components/console/providers/PoolDialogs';
import { PoolHeader } from '@/components/console/providers/PoolHeader';
import { PoolListCard } from '@/components/console/providers/PoolListCard';
import {
  PoolSettingsCard,
  type PoolSettings,
} from '@/components/console/providers/PoolSettingsCard';
import { PoolSummaryTiles } from '@/components/console/providers/PoolSummaryTiles';
import { usePoolController } from '@/components/console/providers/use-pool-controller';
import {
  DEFAULT_KEY_STRATEGY,
  type ProviderPublic,
} from '@/components/console/types';

export interface ProviderPoolPanelProps {
  providerId: string;
}

/**
 * `/console/providers/[id]` - the key pool workbench of one provider.
 *
 * Identity is checked before any querying component exists, exactly like the route
 * console: a guest is asked to sign in and a member is told an administrator is needed,
 * and neither issues a request to `/api/admin/**`.
 */
export function ProviderPoolPanel({ providerId }: ProviderPoolPanelProps): ReactNode {
  const auth = useAuth();
  if (auth.status === 'loading') return <LoadingBlock label="Checking your access" />;
  if (!auth.isAdmin) {
    return (
      <PoolAccessNotice
        isGuest={auth.isGuest}
        onSignIn={() => {
          auth.openLogin('login');
        }}
      />
    );
  }
  return <ProviderLoader providerId={providerId} />;
}

function PoolAccessNotice({
  isGuest,
  onSignIn,
}: {
  isGuest: boolean;
  onSignIn: () => void;
}): ReactNode {
  return (
    <Card className="px-6 py-10 text-center">
      <span
        className={
          'mx-auto flex h-11 w-11 items-center justify-center rounded-full ' +
          'border border-warning/40 bg-[color:var(--warning-soft)] text-warning'
        }
      >
        <ShieldAlert size={18} aria-hidden="true" />
      </span>
      <h2 className="mt-3 text-lg font-semibold leading-6 text-text">{ADMIN_REQUIRED_TITLE}</h2>
      <p role="alert" className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted">
        {isGuest
          ? 'Sign in with an administrator account to manage provider keys.'
          : ADMIN_REQUIRED_DESCRIPTION}
      </p>
      <div className="mt-5 flex justify-center">
        <Button variant="primary" onClick={onSignIn}>
          {isGuest ? 'Sign in' : 'Sign in with another account'}
        </Button>
      </div>
    </Card>
  );
}

/** Finds the provider in the list (there is no single-provider endpoint) and hands it on. */
function ProviderLoader({ providerId }: ProviderPoolPanelProps): ReactNode {
  const providers = useAdminQuery(listProviders, []);
  useSessionExpiryRedirect(providers.error);
  const provider = providers.data?.find((row) => row.id === providerId) ?? null;

  if (providers.loading) return <LoadingBlock label="Loading provider" />;
  if (providers.error && !isUnauthorized(providers.error)) {
    return (
      <ErrorState
        title="Providers are unavailable"
        message={providers.error.message}
        action={
          <Button size="sm" variant="secondary" onClick={providers.refresh}>
            Try again
          </Button>
        }
      />
    );
  }
  if (provider === null) {
    return (
      <ErrorState
        title={PROVIDER_MISSING_TITLE}
        message={PROVIDER_MISSING_DESCRIPTION}
        action={
          <Link
            href="/console/providers"
            className="text-xs font-medium text-brand hover:underline"
          >
            Back to providers
          </Link>
        }
      />
    );
  }
  return (
    <PoolWorkbench key={provider.id} provider={provider} onProviderChanged={providers.refresh} />
  );
}

interface ProviderSettingsApi {
  saving: boolean;
  togglePending: boolean;
  error: string | null;
  save: (settings: PoolSettings) => void;
  toggleEnabled: (enabled: boolean) => void;
}

/** Writes to the provider row itself: rotation settings and the on/off switch. */
function useProviderSettings(
  provider: ProviderPublic,
  onChanged: () => void,
): ProviderSettingsApi {
  const toast = useToast();
  const settings = useAsyncAction();
  const toggle = useAsyncAction();
  useSessionExpiryRedirect(settings.error);
  useSessionExpiryRedirect(toggle.error);
  const { run: runSettings } = settings;
  const { run: runToggle } = toggle;

  const save = useCallback(
    (next: PoolSettings) => {
      void runSettings(() => updateProvider(provider.id, next)).then((saved) => {
        if (saved === null) return;
        onChanged();
        toast.push({ title: 'Pool settings saved', description: saved.name, tone: 'success' });
      });
    },
    [provider.id, onChanged, runSettings, toast],
  );

  const toggleEnabled = useCallback(
    (enabled: boolean) => {
      void runToggle(() => updateProvider(provider.id, { enabled })).then((saved) => {
        if (saved === null) return;
        onChanged();
        toast.push({
          title: enabled ? 'Provider enabled' : 'Provider disabled',
          description: provider.name,
          tone: enabled ? 'success' : 'warning',
        });
      });
    },
    [provider.id, provider.name, onChanged, runToggle, toast],
  );

  return {
    saving: settings.pending,
    togglePending: toggle.pending,
    error: settings.error?.message ?? toggle.error?.message ?? null,
    save,
    toggleEnabled,
  };
}

interface PoolWorkbenchProps {
  provider: ProviderPublic;
  onProviderChanged: () => void;
}

function PoolWorkbench({ provider, onProviderChanged }: PoolWorkbenchProps): ReactNode {
  const controller = usePoolController(provider.id);
  const api = useProviderSettings(provider, onProviderChanged);
  const { pool } = controller;
  const { errorStatus } = pool.state;
  useSessionExpiryRedirect(errorStatus === null ? null : { status: errorStatus });
  // The list response carries fresher counters than the provider row fetched earlier.
  const summary =
    pool.state.phase === 'loading' ? readPoolSummary(provider) : pool.state.summary;

  return (
    <div className="space-y-4">
      <PoolHeader
        provider={provider}
        togglePending={api.togglePending}
        onToggleEnabled={api.toggleEnabled}
      />
      <PoolSummaryTiles
        summary={summary}
        activeFilter={pool.filters.status}
        onSelectFilter={pool.setStatus}
        loading={pool.state.phase === 'loading'}
      />
      <PoolSettingsCard
        provider={provider}
        saving={api.saving}
        error={api.error}
        onSave={api.save}
      />
      <PoolListCard
        controller={controller}
        strategy={provider.keyStrategy ?? DEFAULT_KEY_STRATEGY}
      />
      <PoolDialogs
        providerId={provider.id}
        pool={pool}
        actions={controller.actions}
        runner={controller.runner}
        formTarget={controller.formTarget}
        onFormClose={controller.closeForm}
        importOpen={controller.importOpen}
        onImportClose={controller.closeImport}
        confirm={controller.confirm}
        onConfirmClose={controller.closeConfirm}
      />
    </div>
  );
}
