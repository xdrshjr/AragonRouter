'use client';

import { useMemo, type ReactNode } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import type { AirportPublic } from '@/components/console/types';
import { useI18n } from '@/i18n/LocaleProvider';
import type { Translate } from '@/i18n/types';

export interface AirportPickerProps {
  airports: readonly AirportPublic[];
  selected: readonly string[];
  disabled: boolean;
  onToggle: (airportId: string, isChecked: boolean) => void;
  onMove: (airportId: string, delta: number) => void;
}

/** `41/48 healthy`, or a note for an airport that has not synced any node yet. */
function airportSummaryText(t: Translate, airport: AirportPublic): string {
  const total = airport.summary.nodes || airport.nodeCount;
  if (total === 0) return t('egress.airports.summaryNoNodes');
  return t('egress.airports.summaryHealthy', { healthy: airport.summary.healthy, total });
}

interface RowProps extends Omit<AirportPickerProps, 'airports'> {
  airport: AirportPublic;
}

/** One airport: a checkbox, its health, and (once chosen) its place in the failover order. */
function AirportRow({ airport, selected, disabled, onToggle, onMove }: RowProps): ReactNode {
  const { t } = useI18n();
  const position = selected.indexOf(airport.id);
  return (
    <li className="flex flex-wrap items-center gap-2 rounded-md border border-border px-2 py-1.5">
      <Checkbox
        checked={position >= 0}
        disabled={disabled}
        label={t('egress.airports.bind', { name: airport.name })}
        onCheckedChange={(checked) => {
          onToggle(airport.id, checked);
        }}
      />
      <span className="min-w-0 flex-1 truncate text-xs text-text" title={airport.name}>
        {airport.name}
      </span>
      <Badge tone="neutral">{airportSummaryText(t, airport)}</Badge>
      {position >= 0 ? (
        <span className="tabular text-[11px] text-muted">{`#${position + 1}`}</span>
      ) : null}
      <Button
        size="sm"
        variant="ghost"
        disabled={disabled || position <= 0}
        aria-label={t('egress.airports.moveUp', { name: airport.name })}
        onClick={() => {
          onMove(airport.id, -1);
        }}
        leftIcon={<ArrowUp size={12} aria-hidden="true" />}
      >
        {t('egress.airports.up')}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={disabled || position < 0 || position === selected.length - 1}
        aria-label={t('egress.airports.moveDown', { name: airport.name })}
        onClick={() => {
          onMove(airport.id, 1);
        }}
        leftIcon={<ArrowDown size={12} aria-hidden="true" />}
      >
        {t('egress.airports.down')}
      </Button>
    </li>
  );
}

/** The airport picker: a checkbox per airport plus the order that becomes the failover order. */
export function AirportPicker(props: AirportPickerProps): ReactNode {
  const { airports, selected } = props;
  const { t } = useI18n();
  const byId = useMemo(() => new Map(airports.map((entry) => [entry.id, entry])), [airports]);
  return (
    <div className="space-y-2">
      <p className="label-caps">{t('egress.airports.heading')}</p>
      {airports.length === 0 ? (
        <p className="text-xs leading-5 text-muted">{t('egress.airports.empty')}</p>
      ) : (
        <ul className="space-y-1.5">
          {airports.map((airport) => (
            <AirportRow key={airport.id} {...props} airport={airport} />
          ))}
        </ul>
      )}
      {selected.length > 0 ? (
        <p className="text-[11px] leading-4 text-muted">
          {selected
            .map((id, index) => `${index + 1}. ${byId.get(id)?.name ?? id}`)
            .join(' · ')}
        </p>
      ) : null}
    </div>
  );
}
