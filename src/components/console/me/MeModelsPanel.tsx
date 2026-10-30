'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { Boxes, Info, Layers, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardTitle } from '@/components/ui/Card';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { LoadingBlock } from '@/components/ui/Spinner';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableMessage,
  TableRow,
} from '@/components/ui/Table';
import { useAuth, useOptionalAuth } from '@/components/auth/auth-context';
import { useAdminQuery } from '@/components/console/use-admin-query';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import { getMyModels, isUnauthorized, type ApiError } from '@/components/console/api';
import { readTier } from '@/components/console/users/user-copy';
import type { MyModelPublic, UserTier } from '@/components/console/types';
import {
  ME_MODELS_EMPTY_DESCRIPTION,
  ME_MODELS_EMPTY_TITLE,
  ME_MODELS_FAILURE_TITLE,
  ME_MODELS_READ_ONLY_NOTE,
  ME_SESSION_EXPIRED_TITLE,
  describeMeFailure,
  meModelTierHint,
  meTierBadge,
  modelDisplayName,
  sortMyModels,
} from '@/components/console/me/me-copy';

/**
 * Visible text of the row marker that says "this name is an aggregate".
 *
 * Both halves of the concept are spelled out: the name is a *route* the gateway resolves,
 * and the thing it resolves to is an *aggregate* of several upstream models. "Route" alone
 * would read like a network hop, and "aggregate" alone would hide that the member is looking
 * at a model id they can actually call.
 */
export const ROUTE_KIND_BADGE_LABEL = 'Route / aggregate';

/**
 * The tooltip of the marker: what the reader of a row needs to know.
 *
 * `title` is not announced by every assistive technology, so the same sentence is also
 * rendered visually hidden inside the badge ({@link ROUTE_KIND_BADGE_SR_TEXT}). Both exist
 * because the marker alone ("Route") says nothing about *why* the row behaves differently:
 * the model id is a name the gateway resolves to one of several upstream models.
 */
export const ROUTE_KIND_BADGE_TITLE =
  'Aggregated route: this model name is served by several upstream models.';

/** The screen-reader half of {@link ROUTE_KIND_BADGE_TITLE}. */
export const ROUTE_KIND_BADGE_SR_TEXT =
  'aggregated route, this model name is served by several upstream models';

/** Legend shown above the rows once at least one of them is an aggregate. */
export const ME_MODELS_ROUTE_LEGEND =
  'A route is an aggregated model: one name your client calls, resolved by the gateway to ' +
  'one of several upstream models.';

/**
 * True when a row is served by a route rather than by a single upstream model.
 *
 * Only the published `kind` is consulted. `upstream` is what an absent field already means
 * (C-ME-MODELS), so a row without `kind` renders exactly as it did before routing existed;
 * `/api/me/models` marks every route row positively, and the console client additionally
 * lifts `provider: 'route'` into `kind: 'route'` for a server that predates the field.
 *
 * @param model - one row of `GET /api/me/models`
 * @returns `true` only for a row the API marked as a route
 */
export function isAggregatedRouteModel(model: MyModelPublic): boolean {
  return model.kind === 'route';
}

export interface MeModelsViewProps {
  /** `null` until the first answer arrives. */
  models: readonly MyModelPublic[] | null;
  loading: boolean;
  fetching: boolean;
  error: ApiError | null;
  /** The account's plan: it is what the list depends on, so it is always shown. */
  tier: UserTier;
  onRefresh: () => void;
}

/**
 * The "route / aggregate" marker of one row.
 *
 * Rendered only for a row whose `kind` is `route`, so a plain upstream row keeps exactly the
 * markup it had before routing existed. The badge carries the reason twice - a `title` for a
 * pointer and a visually hidden sentence for a screen reader - because "Route" on its own
 * would not tell a member that the name they send is resolved to one of several upstream
 * models.
 */
function RouteKindBadge(): ReactNode {
  return (
    <Badge
      tone="info"
      size="sm"
      className="ml-2 align-middle"
      title={ROUTE_KIND_BADGE_TITLE}
    >
      {ROUTE_KIND_BADGE_LABEL}
      <span className="sr-only">{` ${ROUTE_KIND_BADGE_SR_TEXT}`}</span>
    </Badge>
  );
}

/** Class list of the legend strip: one line of muted helper text above the rows. */
const ROUTE_LEGEND_CLASS =
  'flex items-start gap-1.5 border-b border-border px-4 py-3 text-[11px] leading-4 text-muted';

/**
 * The legend that explains the marker above the rows.
 *
 * Nothing is rendered when the plan unlocks no aggregate at all: a member who cannot call a
 * route must not be taught a concept their page never shows.
 */
function MeModelsRouteLegend({ rows }: { rows: readonly MyModelPublic[] }): ReactNode {
  if (!rows.some(isAggregatedRouteModel)) return null;
  return (
    <p className={ROUTE_LEGEND_CLASS}>
      <Layers size={12} aria-hidden="true" className="mt-0.5 shrink-0 text-info" />
      {ME_MODELS_ROUTE_LEGEND}
    </p>
  );
}

/**
 * The read-only body: one row per model the plan unlocks, and no control of any kind.
 *
 * @param rows - the sorted list; never empty (the empty case is its own state).
 * @param tier - the plan the rows were granted on, shown per row as its access badge.
 */
function MeModelsTable({
  rows,
  tier,
}: {
  rows: readonly MyModelPublic[];
  tier: UserTier;
}): ReactNode {
  const badge = meTierBadge(tier);
  return (
    <Table minWidth={720} caption="Models granted to your plan">
      <TableHeader>
        <TableRow>
          <TableHead>Model id</TableHead>
          <TableHead>Display name</TableHead>
          <TableHead>Provider</TableHead>
          <TableHead>Note</TableHead>
          <TableHead>Access</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 ? (
          <TableMessage colSpan={5}>{ME_MODELS_EMPTY_TITLE}</TableMessage>
        ) : (
          rows.map((model) => (
            <TableRow key={model.modelId} hover>
              <TableCell>
                <span className="mono text-xs text-text" title={model.modelId}>
                  {model.modelId}
                </span>
              </TableCell>
              <TableCell>
                <span className="text-sm text-text">{modelDisplayName(model)}</span>
                {isAggregatedRouteModel(model) ? <RouteKindBadge /> : null}
              </TableCell>
              <TableCell>
                <span className="text-xs text-muted">{model.provider ?? '—'}</span>
              </TableCell>
              <TableCell className="max-w-[18rem]">
                <span className="block truncate text-xs text-muted" title={model.note ?? ''}>
                  {model.note ?? '—'}
                </span>
              </TableCell>
              <TableCell>
                <Badge tone={badge.tone} dot>
                  {badge.label}
                </Badge>
              </TableCell>
            </TableRow>
          ))
        )}
      </TableBody>
    </Table>
  );
}

/** What the card body needs to pick its one state; grouped so no call site counts params. */
interface MeModelsBodyProps {
  /** `null` until the first answer arrives. */
  rows: readonly MyModelPublic[] | null;
  loading: boolean;
  error: ApiError | null;
  /** True when the failure is an expired session rather than a broken list. */
  sessionExpired: boolean;
  tier: UserTier;
  onRefresh: () => void;
}

/**
 * The failure card of the list.
 *
 * Split out only so the four-state body below stays readable: the title differs between an
 * expired session and a genuinely unreadable list, everything else is shared.
 */
function MeModelsFailure({
  error,
  sessionExpired,
  onRefresh,
}: {
  error: ApiError;
  sessionExpired: boolean;
  onRefresh: () => void;
}): ReactNode {
  return (
    <div className="p-4">
      <ErrorState
        compact
        title={sessionExpired ? ME_SESSION_EXPIRED_TITLE : ME_MODELS_FAILURE_TITLE}
        message={describeMeFailure(error)}
        action={
          <Button size="sm" variant="secondary" onClick={onRefresh}>
            Try again
          </Button>
        }
      />
    </div>
  );
}

/** The "nothing granted yet" state, with the one place a member can act on it. */
function MeModelsEmpty(): ReactNode {
  return (
    <EmptyState
      icon={<Boxes size={18} aria-hidden="true" />}
      title={ME_MODELS_EMPTY_TITLE}
      description={ME_MODELS_EMPTY_DESCRIPTION}
      action={
        <Link
          href="/console/my-keys"
          className={
            'inline-flex h-8 items-center rounded-md border border-border-strong ' +
            'bg-surface-2 px-3 text-xs font-medium text-text hover:border-text-muted'
          }
        >
          Manage my keys
        </Link>
      }
    />
  );
}

/**
 * The card body: exactly one of failure, loading, empty or rows.
 *
 * The order is the device list's, and it matters: a failed first load shows the error card
 * alone, never a "Loading your models" line underneath a spinner that can no longer resolve.
 */
function MeModelsBody({
  rows,
  loading,
  error,
  sessionExpired,
  tier,
  onRefresh,
}: MeModelsBodyProps): ReactNode {
  if (error !== null) {
    return <MeModelsFailure error={error} sessionExpired={sessionExpired} onRefresh={onRefresh} />;
  }
  if (loading || rows === null) return <LoadingBlock label="Loading your models" />;
  if (rows.length === 0) return <MeModelsEmpty />;
  return (
    <>
      <MeModelsRouteLegend rows={rows} />
      <MeModelsTable rows={rows} tier={tier} />
    </>
  );
}

/** The page title, the plan badge and the single control of the surface. */
function MeModelsHeader({
  tier,
  fetching,
  onRefresh,
}: {
  tier: UserTier;
  fetching: boolean;
  onRefresh: () => void;
}): ReactNode {
  const badge = meTierBadge(tier);
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="label-caps">My models</p>
        <h2 className="mt-1 text-xl font-semibold leading-7 text-text">Models you can call</h2>
        <p className="mt-1 max-w-2xl text-xs leading-5 text-muted">
          The catalog entries granted to your plan. Send one of these ids to{' '}
          <span className="mono text-text">/api/v1/messages</span> or{' '}
          <span className="mono text-text">/api/v1/chat/completions</span> with one of your keys.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={badge.tone}>{badge.label} plan</Badge>
        <Button
          variant="secondary"
          size="sm"
          onClick={onRefresh}
          loading={fetching}
          loadingLabel="Refreshing"
          leftIcon={<RefreshCw size={13} aria-hidden="true" />}
        >
          Refresh
        </Button>
      </div>
    </div>
  );
}

/** One line above the card: what the caller's plan actually unlocks. */
function describeList(rows: readonly MyModelPublic[] | null, error: ApiError | null): string {
  if (rows !== null) {
    const unit = rows.length === 1 ? 'model' : 'models';
    return `${rows.length} ${unit} unlocked by your plan.`;
  }
  if (error !== null) return 'The catalog entries of your plan could not be read.';
  return 'Reading the catalog entries your plan unlocks.';
}

/**
 * The member model list (`GET /api/me/models`, C-ME-API).
 *
 * Read-only by construction: there is no `Switch`, no form and no mutation call in
 * this file. The catalog and the tier matrix belong to an administrator; a member
 * sees what they can call and why.
 */
export function MeModelsView({
  models,
  loading,
  fetching,
  error,
  tier,
  onRefresh,
}: MeModelsViewProps): ReactNode {
  const mountedInShell = useOptionalAuth() !== null;

  // Inside the shell the transport's expiry signal is answered by `AuthGuard` (guest view
  // plus the sign-in dialog), so this panel stays quiet instead of flashing an error card
  // behind the form. Without a shell there is nobody to answer that signal, so the same
  // card is rendered with the session-expired title.
  if (error !== null && isUnauthorized(error) && mountedInShell) return null;

  const rows = models === null ? null : sortMyModels(models);

  return (
    <div className="space-y-4">
      <MeModelsHeader tier={tier} fetching={fetching} onRefresh={onRefresh} />

      <p className="text-[11px] leading-4 text-muted">{meModelTierHint(tier)}</p>

      <Card flush className="overflow-hidden">
        <div className="border-b border-border p-4">
          <CardTitle eyebrow="Available to you" description={describeList(rows, error)}>
            Your model list
          </CardTitle>
        </div>

        <MeModelsBody
          rows={rows}
          loading={loading}
          error={error}
          sessionExpired={error !== null && isUnauthorized(error)}
          tier={tier}
          onRefresh={onRefresh}
        />
      </Card>

      <p className="flex items-start gap-1.5 text-[11px] leading-4 text-muted">
        <Info size={12} aria-hidden="true" className="mt-0.5 shrink-0 text-info" />
        {ME_MODELS_READ_ONLY_NOTE}
      </p>
    </div>
  );
}

/**
 * `/console/models` for a `member`.
 *
 * Replaces the administrator matrix: the shell opens this route for a signed-in
 * member, and the only endpoint it reads is `GET /api/me/models` - never
 * `/api/admin/models/**`, which would answer 403 and blank the page.
 */
export function MeModelsPanel(): ReactNode {
  const auth = useAuth();
  const catalog = useAdminQuery(getMyModels, []);

  useSessionExpiryRedirect(catalog.error);

  return (
    <MeModelsView
      models={catalog.data}
      loading={catalog.loading}
      fetching={catalog.fetching}
      error={catalog.error}
      tier={readTier(auth.user?.tier ?? null)}
      onRefresh={catalog.refresh}
    />
  );
}
