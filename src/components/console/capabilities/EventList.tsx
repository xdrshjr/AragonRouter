'use client';

import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import type { EventDto } from '@/components/console/capability-types';
import { describeActor } from '@/components/console/capabilities/capability-state';
import {
  EVENT_KIND_KEYS,
  formatRelativeEpoch,
} from '@/components/console/capabilities/capability-copy';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey, Translate } from '@/i18n/types';

const ACTOR_KEYS: Readonly<Record<ReturnType<typeof describeActor>, MessageKey>> = {
  traffic: 'capability.activity.actorTraffic',
  probe: 'capability.activity.actorProbe',
  scheduler: 'capability.activity.actorScheduler',
  alerts: 'capability.activity.actorAlerts',
  user: 'capability.activity.actorAdmin',
  unknown: 'capability.activity.actorUnknown',
};

export interface EventListProps {
  events: readonly EventDto[];
  now: number;
  /**
   * Names for the upstream badge of a capability timeline; omitted for a single upstream, whose
   * rows need none. An id missing from the map is an upstream that has been deleted.
   */
  providerNames?: ReadonlyMap<string, string>;
}

interface RowProps {
  event: EventDto;
  now: number;
  providerName?: string;
}

/** The badge naming what an event belongs to; none when the timeline is one upstream's. */
function scopeLabel(
  t: Translate,
  event: EventDto,
  names: ReadonlyMap<string, string> | undefined,
): string | undefined {
  if (names === undefined) return undefined;
  if (event.providerId === '') return t('capability.activity.scopeCapability');
  return names.get(event.providerId) ?? t('capability.activity.scopeRemoved');
}

/** Who did it: the account's name when the server knew it, else the kind of actor. */
function actorText(t: Translate, event: EventDto): string {
  const kind = describeActor(event.actor);
  if (kind === 'user' && event.actorLabel !== null) {
    return t('capability.activity.actorBy', { name: event.actorLabel });
  }
  return t(ACTOR_KEYS[kind]);
}

function EventRow({ event, now, providerName }: RowProps): ReactNode {
  const { t } = useI18n();
  const kindKey = EVENT_KIND_KEYS[event.kind];
  const hasHealthChange = event.fromHealth !== null || event.toHealth !== null;
  return (
    <li className="space-y-0.5 border-b border-border py-2.5 last:border-b-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-sm font-medium text-text">
          {kindKey ? t(kindKey) : event.kind}
        </span>
        {providerName ? <Badge tone="neutral">{providerName}</Badge> : null}
        {event.label ? <span className="mono text-xs text-muted">{event.label}</span> : null}
        {hasHealthChange ? (
          <span className="mono text-xs text-muted">
            {event.fromHealth ?? '—'} {'→'} {event.toHealth ?? '—'}
          </span>
        ) : null}
        <span className="ml-auto text-[11px] leading-4 text-muted">
          {formatRelativeEpoch(t, event.createdAt, now)}
        </span>
      </div>
      {event.detail ? (
        <p className="break-words text-xs leading-5 text-muted">{event.detail}</p>
      ) : null}
      <p className="text-[11px] leading-4 text-muted">
        {actorText(t, event)}
      </p>
    </li>
  );
}

/**
 * A timeline of capability events: what happened (health change, key added, test run, switch
 * flipped), to which key, who did it and how long ago. Details were scrubbed of key-shaped
 * strings by the server before they were stored.
 */
export function EventList({ events, now, providerNames }: EventListProps): ReactNode {
  const { t } = useI18n();
  return (
    <ol>
      {events.map((event) => (
        <EventRow
          key={event.id}
          event={event}
          now={now}
          providerName={scopeLabel(t, event, providerNames)}
        />
      ))}
    </ol>
  );
}
