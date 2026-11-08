'use client';

import { Suspense, useCallback, useRef, type ReactNode } from 'react';
import Link from 'next/link';
import { ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/EmptyState';
import { LoadingBlock } from '@/components/ui/Spinner';
import { useToast } from '@/components/ui/Toast';
import { useAuth } from '@/components/auth/auth-context';
import { useI18n } from '@/i18n/LocaleProvider';
import {
  ADMIN_REQUIRED_DESCRIPTION_KEY,
  ADMIN_REQUIRED_TITLE_KEY,
} from '@/components/auth/messages';
import { useAdminQuery, useAsyncAction } from '@/components/console/use-admin-query';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import {
  getCredentialUsage,
  isUnauthorized,
  listProviders,
  updateProvider,
} from '@/components/console/api';
import {
  PROVIDER_MISSING_DESCRIPTION,
  PROVIDER_MISSING_TITLE,
} from '@/components/console/credential-copy';
import { readPoolHealth, readPoolSummary } from '@/components/console/credential-view';
import { CredentialDrawer } from '@/components/console/providers/CredentialDrawer';
import { PatrolSettingsCard } from '@/components/console/providers/PatrolSettingsCard';
import { PoolDialogs } from '@/components/console/providers/PoolDialogs';
import { PoolHeader } from '@/components/console/providers/PoolHeader';
import { PoolListCard } from '@/components/console/providers/PoolListCard';
import {
  PoolSettingsCard,
  type PoolSettings,
} from '@/components/console/providers/PoolSettingsCard';
import { PoolSummaryTiles } from '@/components/console/providers/PoolSummaryTiles';
import { ShortcutHelp } from '@/components/console/providers/ShortcutHelp';
import { usePoolController } from '@/components/console/providers/use-pool-controller';
import { usePoolShortcuts } from '@/components/console/providers/use-pool-shortcuts';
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
  const { t } = useI18n();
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
      <h2 className="mt-3 text-lg font-semibold leading-6 text-text">
        {t(ADMIN_REQUIRED_TITLE_KEY)}
      </h2>
      <p role="alert" className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted">
        {isGuest
          ? 'Sign in with an administrator account to manage provider keys.'
          : t(ADMIN_REQUIRED_DESCRIPTION_KEY)}
      </p>
      <div className="mt-5 flex justify-center">
        <Button variant="primary" onClick={onSignIn}>
          {isGuest ? t('shell.signIn') : t('shell.signInOther')}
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
    // `useSearchParams` (the view in the address) needs a Suspense boundary in Next 15.
    <Suspense fallback={<LoadingBlock label="Loading keys" />}>
      <PoolWorkbench key={provider.id} provider={provider} onProviderChanged={providers.refresh} />
    </Suspense>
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

/** Pool usage of the last 24 h for the failover tile; a failure only hides the tile. */
function usePoolUsage(providerId: string) {
  const loader = useCallback(
    (signal: AbortSignal) => getCredentialUsage(providerId, { window: '24h' }, signal),
    [providerId],
  );
  return useAdminQuery(loader, [providerId]);
}

function PoolWorkbench({ provider, onProviderChanged }: PoolWorkbenchProps): ReactNode {
  const controller = usePoolController(provider.id);
  const api = useProviderSettings(provider, onProviderChanged);
  const usage = usePoolUsage(provider.id);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const { pool } = controller;
  const shortcuts = usePoolShortcuts(
    rootRef,
    {
      onFocusSearch: () => searchRef.current?.focus(),
      onClearSelection: pool.clearSelection,
    },
    pool.selected.size > 0,
  );
  const { errorStatus } = pool.state;
  useSessionExpiryRedirect(errorStatus === null ? null : { status: errorStatus });
  // The list response carries fresher counters than the provider row fetched earlier.
  const summary =
    pool.state.phase === 'loading' ? readPoolSummary(provider) : pool.state.summary;

  return (
    <div ref={rootRef} className="space-y-4">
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
        pool={readPoolHealth(provider)}
        usage={usage.data}
      />
      <PoolSettingsCard
        provider={provider}
        saving={api.saving}
        error={api.error}
        onSave={api.save}
      />
      <PatrolSettingsCard provider={provider} onChanged={onProviderChanged} now={controller.now} />
      <PoolListCard
        controller={controller}
        strategy={provider.keyStrategy ?? DEFAULT_KEY_STRATEGY}
        searchRef={searchRef}
        onShowShortcuts={shortcuts.openHelp}
      />
      <CredentialDrawer
        providerId={provider.id}
        credential={controller.detail}
        now={controller.now}
        onClose={controller.closeDetails}
        onUpdated={(credential) => {
          pool.patch([credential]);
          void pool.refreshSummary();
        }}
        onTest={(credential) => {
          void controller.runner.testOne(credential);
        }}
      />
      <ShortcutHelp
        open={shortcuts.helpOpen}
        enabled={shortcuts.enabled}
        onEnabledChange={shortcuts.setEnabled}
        onClose={shortcuts.closeHelp}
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
        expiryOpen={controller.expiryOpen}
        onExpiryClose={controller.closeExpiry}
        confirm={controller.confirm}
        onConfirmClose={controller.closeConfirm}
      />
    </div>
  );
}
