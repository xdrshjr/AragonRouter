'use client';

import { useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Info, RefreshCw, ShieldAlert, Snowflake } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { Modal } from '@/components/ui/Modal';
import { LoadingBlock } from '@/components/ui/Spinner';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/Table';
import { Tabs } from '@/components/ui/Tabs';
import { useAdminQuery } from '@/components/console/use-admin-query';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import { previewModelRoute } from '@/components/console/api';
import {
  PROTOCOLS,
  type ModelRoutePublic,
  type Protocol,
  type RoutePreviewCandidate,
  type RoutePreviewPayload,
} from '@/components/console/types';
import {
  PREVIEW_FAILURE_MESSAGE,
  PREVIEW_FAILURE_TITLE,
  PREVIEW_INTRO,
  describeAttemptSequence,
  describeCandidateCooldown,
  describeEffectivePrompt,
  describeExcludedCandidate,
  describePreviewDisabledRoute,
  describePreviewSummary,
  describeRouteFailure,
  promptCounter,
  strategyLabel,
} from '@/components/console/routes/route-copy';

/** The prompt block: monospaced, wraps instead of scrolling sideways, capped height. */
const PROMPT_PRE_CLASS =
  'max-h-32 overflow-auto whitespace-pre-wrap break-words rounded border border-border ' +
  'bg-surface-2 p-2 text-[11px] leading-4 text-text';

export interface RoutePreviewDialogProps {
  /** The route to describe; the panel mounts this dialog only when one is selected. */
  route: ModelRoutePublic;
  onClose: () => void;
}

/**
 * The dry run: "which upstream would this route use, and why not the others?".
 *
 * The pool shown is the server's answer for one protocol
 * (`POST /api/admin/model-routes/[id]/preview?protocol=…`), never a selection computed
 * here: the console renders `selected` and `candidates` verbatim, which is what makes the
 * preview trustworthy. Looking at a pool is side-effect free by construction - the endpoint
 * holds the rotation cursor still and touches no failure counter.
 *
 * The protocol is a per-view switch because the two endpoints are served by different
 * pools from the same route (there is no cross-protocol translation in this gateway), so a
 * target that cannot serve one endpoint is still perfectly usable for the other.
 */
export function RoutePreviewDialog({ route, onClose }: RoutePreviewDialogProps): ReactNode {
  const [protocol, setProtocol] = useState<Protocol>(
    () => route.targets[0]?.protocol ?? 'anthropic',
  );
  const preview = useAdminQuery(
    (signal) => previewModelRoute(route.id, protocol, signal),
    [route.id, protocol],
  );
  useSessionExpiryRedirect(preview.error);

  const items = useMemo(
    () =>
      PROTOCOLS.map((value) => ({
        value,
        label: value === 'anthropic' ? 'Anthropic endpoint' : 'OpenAI endpoint',
        badge: poolSizeFor(route, value),
      })),
    [route],
  );

  return (
    <Modal
      open
      onClose={onClose}
      title={`Preview: ${route.displayName}`}
      description={PREVIEW_INTRO}
      size="lg"
      footer={
        <Button variant="secondary" size="sm" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Tabs items={items} value={protocol} onChange={setProtocol} label="Inbound endpoint" />
          <div className="flex items-center gap-2">
            <Badge tone="brand" mono>
              {strategyLabel(route.strategy)}
            </Badge>
            <Badge tone="neutral">{route.maxAttempts} attempts</Badge>
            <Button
              variant="ghost"
              size="sm"
              onClick={preview.refresh}
              loading={preview.fetching}
              loadingLabel="Running"
              leftIcon={<RefreshCw size={13} aria-hidden="true" />}
            >
              Run again
            </Button>
          </div>
        </div>

        <p className="text-[11px] leading-4 text-muted">
          <span className="mono text-text">{route.publicModelId}</span> ·{' '}
          <span className="mono text-text">?protocol={protocol}</span>
        </p>

        {preview.loading ? (
          <LoadingBlock label="Computing the dry run" />
        ) : preview.error !== null ? (
          <ErrorState
            compact
            title={PREVIEW_FAILURE_TITLE}
            message={describeRouteFailure(preview.error)}
            action={
              <Button size="sm" variant="secondary" onClick={preview.refresh}>
                Try again
              </Button>
            }
          />
        ) : preview.data !== null ? (
          <PreviewBody preview={preview.data} />
        ) : (
          <EmptyState
            compact
            title="No preview yet"
            description={PREVIEW_FAILURE_MESSAGE}
            icon={<Info size={18} aria-hidden="true" />}
          />
        )}
      </div>
    </Modal>
  );
}

/**
 * The three sections of a computed dry run.
 *
 * Exported because it is the whole preview surface without any data fetching: a static
 * render of one payload is how the "attempt order, prompt, and the reason every excluded
 * candidate is excluded" claim is tested without a DOM.
 */
export function PreviewBody({ preview }: { preview: RoutePreviewPayload }): ReactNode {
  const disabledNote = describePreviewDisabledRoute(preview);
  const prompt = describeEffectivePrompt(preview);
  return (
    <div className="space-y-3">
      {disabledNote !== null ? (
        <div
          role="status"
          className={
            'flex items-start gap-2 rounded-md border border-warning/40 ' +
            'bg-[color:var(--warning-soft)] ' +
            'px-2.5 py-2 text-[11px] leading-4 text-text'
          }
        >
          <ShieldAlert size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
          {disabledNote}
        </div>
      ) : null}

      <Card className="space-y-2 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="label-caps">Attempt order</span>
          <Badge tone={preview.selected.length > 0 ? 'success' : 'danger'} size="sm">
            {describePreviewSummary(preview)}
          </Badge>
        </div>
        {preview.selected.length === 0 ? (
          <p role="alert" className="text-xs leading-5 text-danger">
            No target of this pool can serve the {preview.protocol} endpoint, so the relay would
            answer the request without trying an upstream. Fix the pool below before relying on this
            route.
          </p>
        ) : (
          <ol className="space-y-1">
            {describeAttemptSequence(preview).map((line, index) => (
              <li key={line} className="flex items-center gap-2 text-xs text-text">
                <Badge tone={index === 0 ? 'brand' : 'neutral'} mono size="sm">
                  {index + 1}
                </Badge>
                <span className="mono text-xs">{line.replace(/^\d+\.\s*/, '')}</span>
                {index === 0 ? (
                  <span className="text-[11px] text-muted">first attempt</span>
                ) : null}
              </li>
            ))}
          </ol>
        )}
        <p className="text-[11px] leading-4 text-muted">
          The relay stops after {preview.maxAttempts} attempt
          {preview.maxAttempts === 1 ? '' : 's'}; network errors, 5xx, 429 and 408 move on to the
          next target, other 4xx answers are returned as they are.
        </p>
      </Card>

      <Card className="space-y-1 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="label-caps">System prompt in effect</span>
          <Badge tone={prompt.injects ? 'info' : 'neutral'} size="sm">
            {prompt.injects ? `${promptCounter(prompt.body).used} characters` : 'not injected'}
          </Badge>
        </div>
        <pre className={PROMPT_PRE_CLASS}>
          {prompt.body}
        </pre>
      </Card>

      <CandidateList candidates={preview.candidates} protocol={preview.protocol} />
    </div>
  );
}

/**
 * Every candidate, usable or not.
 *
 * Excluded entries are the point of the list: they are why an administrator sometimes sees
 * no traffic on a target that looks configured - "provider speaks openai, this endpoint
 * speaks anthropic" is stated instead of leaving an empty pool behind.
 */
function CandidateList({
  candidates,
  protocol,
}: {
  candidates: readonly RoutePreviewCandidate[];
  protocol: Protocol;
}): ReactNode {
  return (
    <Card flush className="overflow-hidden">
      <div className="border-b border-border p-3">
        <p className="label-caps">Candidates for the {protocol} endpoint</p>
        <p className="mt-1 text-[11px] leading-4 text-muted">
          A cooling-down target is tried last rather than removed, so a pool whose every member is
          cooling still answers.
        </p>
      </div>
      <Table minWidth={640}>
        <TableHeader>
          <TableRow>
            <TableHead>Target</TableHead>
            <TableHead>Weight</TableHead>
            <TableHead>State</TableHead>
            <TableHead>Why not</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {candidates.map((candidate) => (
            <CandidateRow key={candidate.targetId} candidate={candidate} />
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}

function CandidateRow({ candidate }: { candidate: RoutePreviewCandidate }): ReactNode {
  const excluded = candidate.eligible ? null : describeExcludedCandidate(candidate);
  const cooldown = describeCandidateCooldown(candidate);
  return (
    <TableRow>
      <TableCell>
        <span className="mono block text-xs text-text">{candidate.upstreamModelId}</span>
        <span className="mt-0.5 block text-[11px] leading-4 text-muted">
          {candidate.providerName || 'unknown provider'} · {candidate.protocol} · position{' '}
          {candidate.position + 1}
        </span>
      </TableCell>
      <TableCell>
        <span className="mono text-xs text-muted">{candidate.weight}</span>
      </TableCell>
      <TableCell>
        <div className="flex flex-col gap-1">
          {candidate.eligible ? (
            <Badge tone="success" size="sm" dot>
              {candidate.order === null ? 'usable' : `attempt ${candidate.order + 1}`}
            </Badge>
          ) : (
            <Badge tone="warning" size="sm" dot>
              excluded
            </Badge>
          )}
          {cooldown !== null ? (
            <span className="flex items-center gap-1 text-[11px] leading-4 text-warning">
              <Snowflake size={11} aria-hidden="true" />
              {cooldown}
            </span>
          ) : null}
        </div>
      </TableCell>
      <TableCell>
        {excluded === null ? (
          <span className="text-[11px] leading-4 text-muted">—</span>
        ) : (
          <div>
            <span className="block text-[11px] font-medium leading-4 text-text">
              {excluded.label}
            </span>
            <span className="mt-0.5 block text-[11px] leading-4 text-muted">{excluded.detail}</span>
            {candidate.reason === 'no_credential' && candidate.providerId ? (
              <Link
                href={`/console/providers/${encodeURIComponent(candidate.providerId)}`}
                className="mt-1 inline-block text-[11px] font-medium leading-4 text-brand hover:underline"
              >
                Manage keys
              </Link>
            ) : null}
          </div>
        )}
      </TableCell>
    </TableRow>
  );
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

/** The number of stored targets a protocol can potentially serve (a list hint, not a promise). */
function poolSizeFor(route: ModelRoutePublic, protocol: Protocol): string {
  const count = route.targets.filter((target) => target.protocol === protocol).length;
  return String(count);
}
