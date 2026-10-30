'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Plus, RefreshCw, Route as RouteIcon } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardTitle } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/EmptyState';
import { ConfirmDialog } from '@/components/ui/Modal';
import { LoadingBlock } from '@/components/ui/Spinner';
import { useToast } from '@/components/ui/Toast';
import { useAuth } from '@/components/auth/auth-context';
import { useAdminQuery, useAsyncAction } from '@/components/console/use-admin-query';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import {
  deleteModelRoute,
  isAbortError,
  isUnauthorized,
  listModelRoutes,
  listProviders,
  updateModelRoute,
} from '@/components/console/api';
import type { ModelRoutePublic } from '@/components/console/types';
import { RoutesAccessNotice } from '@/components/console/routes/RoutesAccessNotice';
import { RouteEditorDialog } from '@/components/console/routes/RouteEditorDialog';
import { RouteListTable } from '@/components/console/routes/RouteListTable';
import { RoutePreviewDialog } from '@/components/console/routes/RoutePreviewDialog';
import {
  ROUTES_FAILURE_TITLE,
  ROUTES_INTRO,
  describeDeleteConfirmation,
  describeDeletedRoute,
  describeRouteFailure,
  describeSavedRoute,
  toRouteError,
} from '@/components/console/routes/route-copy';
import type { RouteFormMode } from '@/components/console/routes/route-form';

/** Subtitle of the list card: what a row *is*, in one sentence. */
const LIST_DESCRIPTION =
  'One row per model name a client can send; the pool behind it stays internal.';

/**
 * `/console/routes` - the model-route console (C-ADMIN-ROUTE-API).
 *
 * Identity comes from `useAuth()` only, and it is checked *before* any querying component
 * exists: a guest is asked to sign in, a `member` is told an administrator is required, and
 * neither of them ever issues a request to `/api/admin/**`. The shell already masks this
 * page for a member (the nav entry is `adminOnly`), so this is the panel's own guarantee,
 * not a second guess at the role.
 */
export function RoutesPanel(): ReactNode {
  const auth = useAuth();

  if (auth.status === 'loading') {
    return <LoadingBlock label="Checking your access" />;
  }
  if (!auth.isAdmin) {
    return (
      <RoutesAccessNotice
        isGuest={auth.isGuest}
        onSignIn={() => {
          auth.openLogin('login');
        }}
      />
    );
  }
  return <RoutesAdminPanel />;
}

/** The editor's open state: which form, for which route. */
interface EditorTarget {
  mode: RouteFormMode;
  route: ModelRoutePublic | null;
}

function withPending(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(set);
  next.add(id);
  return next;
}

function withoutPending(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  if (!set.has(id)) return set;
  const next = new Set(set);
  next.delete(id);
  return next;
}

/**
 * The administrator view: the route list plus the three dialogs behind it.
 *
 * Every write goes through the typed client and is confirmed by the server before the panel
 * treats it as done; the list is re-read afterwards so the table shows what is stored rather
 * than what this tab hoped for. A rejected write is rolled back and reported in a toast,
 * which keeps the enable switch from lying about the routing state.
 */
function RoutesAdminPanel(): ReactNode {
  const toast = useToast();
  const routes = useAdminQuery(listModelRoutes, []);
  const providers = useAdminQuery(listProviders, []);
  const remove = useAsyncAction();
  const [enabledOverrides, setEnabledOverrides] = useState<Record<string, boolean | undefined>>({});
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(new Set());
  const [editor, setEditor] = useState<EditorTarget | null>(null);
  const [previewed, setPreviewed] = useState<ModelRoutePublic | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ModelRoutePublic | null>(null);

  useSessionExpiryRedirect(routes.error);
  useSessionExpiryRedirect(providers.error);
  useSessionExpiryRedirect(remove.error);

  // A fresh list is the authority: drop the confirmed-write overlay so a change made
  // elsewhere (another administrator, a script) is never shadowed by this tab.
  useEffect(() => {
    setEnabledOverrides({});
  }, [routes.data]);

  const refresh = useCallback(() => {
    routes.refresh();
  }, [routes]);

  const toggleEnabled = useCallback(
    async (route: ModelRoutePublic, enabled: boolean) => {
      setPendingIds((current) => withPending(current, route.id));
      try {
        const saved = await updateModelRoute(route.id, { enabled });
        setEnabledOverrides((current) => ({ ...current, [saved.id]: saved.enabled }));
        toast.push({
          title: saved.enabled ? 'Route enabled' : 'Route disabled',
          description: saved.enabled
            ? `${saved.publicModelId} is matched again and its pool will be used.`
            : `${saved.publicModelId} is invisible to the relay; requests fall back to ` +
              'the plain upstream path.',
          tone: 'success',
        });
        refresh();
      } catch (cause) {
        if (isAbortError(cause)) return;
        setEnabledOverrides((current) => {
          const next = { ...current };
          delete next[route.id];
          return next;
        });
        toast.push({
          title: 'Route not updated',
          description: describeRouteFailure(toRouteError(cause, 'The route could not be updated.')),
          tone: 'danger',
        });
      } finally {
        setPendingIds((current) => withoutPending(current, route.id));
      }
    },
    [refresh, toast],
  );

  const handleSaved = useCallback(
    (saved: ModelRoutePublic, created: boolean) => {
      setEditor(null);
      refresh();
      const report = describeSavedRoute(created);
      toast.push({ title: report.title, description: report.description, tone: 'success' });
      // A brand-new route is worth previewing straight away: the operator gets to see which
      // target the relay would actually pick before any client uses the name.
      if (created) setPreviewed(saved);
    },
    [refresh, toast],
  );

  const confirmDelete = useCallback(async () => {
    if (deleteTarget === null) return;
    const target = deleteTarget;
    // `run` answers `null` for a failure and the action's own value for a success, so the
    // toast only fires after the server has actually deleted the route. `void` has no
    // value to report, hence the explicit `true`.
    const deleted = await remove.run(async () => {
      await deleteModelRoute(target.id);
      return true;
    });
    if (deleted === null) return;
    setDeleteTarget(null);
    remove.reset();
    refresh();
    const report = describeDeletedRoute(target);
    toast.push({ title: report.title, description: report.description, tone: 'success' });
  }, [deleteTarget, refresh, remove, toast]);

  const routesFailure =
    routes.error !== null && !isUnauthorized(routes.error) ? toRouteError(routes.error) : null;
  const rows = routes.data ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="label-caps">Routes</p>
          <h2 className="mt-1 text-xl font-semibold leading-7 text-text">Model routing</h2>
          <p className="mt-1 max-w-3xl text-xs leading-5 text-muted">{ROUTES_INTRO}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="neutral" mono>
            {rows.length} routes
          </Badge>
          <Button
            variant="secondary"
            size="sm"
            onClick={refresh}
            loading={routes.fetching}
            loadingLabel="Refreshing"
            leftIcon={<RefreshCw size={13} aria-hidden="true" />}
          >
            Refresh
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              setEditor({ mode: 'create', route: null });
            }}
            leftIcon={<Plus size={14} aria-hidden="true" />}
          >
            Add route
          </Button>
        </div>
      </div>

      <Card flush className="overflow-hidden">
        <div
          className={
            'flex flex-wrap items-center justify-between gap-2 border-b border-border p-4'
          }
        >
          <CardTitle
            eyebrow="Client-visible models"
            description={LIST_DESCRIPTION}
          >
            Model routes
          </CardTitle>
          <span className="flex items-center gap-1.5 text-[11px] leading-4 text-muted">
            <RouteIcon size={12} aria-hidden="true" />
            Ordered by last edit
          </span>
        </div>

        {routes.loading ? (
          <LoadingBlock label="Loading the model routes" />
        ) : routesFailure !== null ? (
          <div className="p-4">
            <ErrorState
              title={ROUTES_FAILURE_TITLE}
              message={describeRouteFailure(routesFailure)}
              action={
                <Button size="sm" variant="secondary" onClick={refresh}>
                  Try again
                </Button>
              }
            />
          </div>
        ) : (
          <RouteListTable
            routes={rows}
            pendingIds={pendingIds}
            enabledOverrides={enabledOverrides}
            onToggleEnabled={(route, enabled) => {
              void toggleEnabled(route, enabled);
            }}
            onEdit={(route) => {
              setEditor({ mode: 'edit', route });
            }}
            onPreview={(route) => {
              setPreviewed(route);
            }}
            onDelete={(route) => {
              remove.reset();
              setDeleteTarget(route);
            }}
            onAddRoute={() => {
              setEditor({ mode: 'create', route: null });
            }}
          />
        )}
      </Card>

      <p className="text-[11px] leading-4 text-muted">
        A route is matched on the exact model name a client sends. When no enabled route matches,
        the request is forwarded exactly as before (first enabled upstream of the same protocol);
        when one matches, the pool is tried in the strategy's order and the client-visible model
        name is written
        back into the response. Tier grants still gate the name: closing a tier for it in{' '}
        <span className="mono text-text">/console/models</span> answers 403 before any upstream is
        contacted.
      </p>

      <RouteEditorDialog
        open={editor !== null}
        mode={editor?.mode ?? 'create'}
        route={editor?.route ?? null}
        providers={providers.data ?? []}
        providersError={
          providers.error !== null && !isUnauthorized(providers.error)
            ? describeRouteFailure(providers.error)
            : null
        }
        onClose={() => {
          setEditor(null);
        }}
        onSaved={handleSaved}
      />

      {previewed !== null ? (
        <RoutePreviewDialog
          route={previewed}
          onClose={() => {
            setPreviewed(null);
          }}
        />
      ) : null}

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete this route?"
        description={deleteTarget ? describeDeleteConfirmation(deleteTarget) : ''}
        confirmLabel="Delete route"
        destructive
        busy={remove.pending}
        error={remove.error ? describeRouteFailure(remove.error) : null}
        onConfirm={() => {
          void confirmDelete();
        }}
        onCancel={() => {
          remove.reset();
          setDeleteTarget(null);
        }}
      />
    </div>
  );
}
