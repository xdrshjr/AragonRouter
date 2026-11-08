'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  ArrowRightLeft,
  Ban,
  Bell,
  BellOff,
  Download,
  CirclePlus,
  History,
  KeyRound,
  Pencil,
  Power,
  PowerOff,
  RotateCcw,
  Trash2,
  Undo2,
  Upload,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useEventsExport } from '@/components/console/providers/use-csv-export';
import { ErrorState } from '@/components/ui/EmptyState';
import { Spinner } from '@/components/ui/Spinner';
import { describeApiFailure, isAbortError, listCredentialEvents } from '@/components/console/api';
import {
  TIMELINE_EMPTY,
  TIMELINE_NOTE,
  describeActor,
  describeEvent,
} from '@/components/console/credential-copy';
import { formatDateTime, formatRelativeTime } from '@/components/console/format';
import type { CredentialEvent, CredentialEventKind } from '@/components/console/types';

const EVENT_ICONS: Readonly<Record<CredentialEventKind, LucideIcon>> = {
  created: CirclePlus,
  imported: Upload,
  updated: Pencil,
  key_replaced: KeyRound,
  enabled: Power,
  disabled: PowerOff,
  deleted: Trash2,
  health_changed: ArrowRightLeft,
  reset_health: RotateCcw,
  made_primary: History,
  auto_disabled: Ban,
  restored: Undo2,
  alert_sent: Bell,
  alert_failed: BellOff,
};

const PAGE = 30;

interface TimelineState {
  items: CredentialEvent[];
  nextCursor: string | null;
  loading: boolean;
  error: string | null;
}

const INITIAL: TimelineState = { items: [], nextCursor: null, loading: true, error: null };

/** Newest-first events of one key, 30 at a time. */
function useTimeline(providerId: string, credentialId: string) {
  const [state, setState] = useState<TimelineState>(INITIAL);
  const [nonce, setNonce] = useState(0);

  const load = useCallback(
    async (cursor: string | null, signal: AbortSignal) => {
      try {
        const page = await listCredentialEvents(
          providerId,
          { credentialId, limit: PAGE, cursor },
          signal,
        );
        setState((current) => ({
          items: cursor === null ? page.data : [...current.items, ...page.data],
          nextCursor: page.nextCursor,
          loading: false,
          error: null,
        }));
      } catch (error) {
        if (signal.aborted || isAbortError(error)) return;
        setState((current) => ({ ...current, loading: false, error: describeApiFailure(error) }));
      }
    },
    [providerId, credentialId],
  );

  useEffect(() => {
    const controller = new AbortController();
    setState(INITIAL);
    void load(null, controller.signal);
    return () => {
      controller.abort();
    };
  }, [load, nonce]);

  const more = useCallback(() => {
    if (state.nextCursor === null) return;
    setState((current) => ({ ...current, loading: true }));
    void load(state.nextCursor, new AbortController().signal);
  }, [load, state.nextCursor]);
  const retry = useCallback(() => {
    setNonce((current) => current + 1);
  }, []);
  return { state, more, retry };
}

function EventRow({ event, now }: { event: CredentialEvent; now: number }): ReactNode {
  const Icon = EVENT_ICONS[event.kind];
  return (
    <li className="flex gap-3 py-2.5">
      <span
        aria-hidden="true"
        className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border bg-surface-2 text-muted"
      >
        <Icon size={13} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium leading-5 text-text">{describeEvent(event)}</p>
        {event.detail ? (
          <p className="break-words text-xs leading-5 text-muted">{event.detail}</p>
        ) : null}
        <p className="text-[11px] leading-4 text-muted">
          by {describeActor(event.actor)} ·{' '}
          <time dateTime={event.createdAt} title={formatDateTime(event.createdAt)}>
            {formatRelativeTime(event.createdAt, now)}
          </time>
        </p>
      </div>
    </li>
  );
}

export interface CredentialTimelineProps {
  providerId: string;
  credentialId: string;
  now: number;
}

/** The Activity tab: what happened to a key, and who or what did it. */
export function CredentialTimeline({
  providerId,
  credentialId,
  now,
}: CredentialTimelineProps): ReactNode {
  const { state, more, retry } = useTimeline(providerId, credentialId);
  const csv = useEventsExport(providerId, credentialId);
  if (state.error !== null && state.items.length === 0) {
    return (
      <ErrorState
        compact
        title="The activity is unavailable"
        message={state.error}
        action={
          <Button size="sm" variant="secondary" onClick={retry}>
            Try again
          </Button>
        }
      />
    );
  }
  if (state.loading && state.items.length === 0) {
    return (
      <div className="flex items-center gap-2 py-6 text-sm text-muted" role="status">
        <Spinner size={14} label={null} /> Loading activity
      </div>
    );
  }
  return (
    <div>
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs leading-5 text-muted">{TIMELINE_NOTE}</p>
        <Button
          variant="ghost"
          size="sm"
          className="shrink-0"
          disabled={state.items.length === 0}
          loading={csv.exporting}
          loadingLabel="Exporting"
          onClick={() => {
            void csv.exportCsv();
          }}
          leftIcon={<Download size={13} aria-hidden="true" />}
        >
          Export CSV
        </Button>
      </div>
      {state.items.length === 0 ? (
        <p className="py-6 text-sm text-muted">{TIMELINE_EMPTY}</p>
      ) : (
        <ol className="mt-2 divide-y divide-border" aria-label="Key activity, newest first">
          {state.items.map((event) => (
            <EventRow key={event.id} event={event} now={now} />
          ))}
        </ol>
      )}
      {state.nextCursor !== null ? (
        <div className="mt-3 flex justify-center">
          <Button size="sm" variant="secondary" loading={state.loading} onClick={more}>
            Load older activity
          </Button>
        </div>
      ) : null}
    </div>
  );
}
