'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Modal } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { LoadingBlock } from '@/components/ui/Spinner';
import { Switch } from '@/components/ui/Switch';
import { useAdminQuery } from '@/components/console/use-admin-query';
import { getProviderEgress, listAirports, putProviderEgress } from '@/components/console/api';
import {
  EGRESS_MODES, NODE_STRATEGIES, type AirportPublic, type EgressMode, type NodeStrategy,
  type ProviderEgressInput, type ProviderEgressPublic, type ProviderPublic,
} from '@/components/console/types';
import {
  DIRECT_FALLBACK_LABEL, DIRECT_FALLBACK_WARNING, EGRESS_MODE_HINTS, EGRESS_MODE_LABELS,
  NODE_STRATEGY_HINTS, NODE_STRATEGY_LABELS, describeAirportSummary, describeAirportFailure,
} from '@/components/console/airports/airport-copy';

export interface ProviderEgressDialogProps {
  provider: Pick<ProviderPublic, 'id' | 'name'>;
  onClose: () => void;
  onSaved: (binding: ProviderEgressPublic) => void;
  /** Reader, writer and title name; each defaults to the text provider's (spec 5.12). */
  load?: (providerId: string, signal: AbortSignal) => Promise<ProviderEgressPublic>;
  save?: (providerId: string, input: ProviderEgressInput) => Promise<ProviderEgressPublic>;
  subjectName?: string;
}

/** The airport picker: a checkbox per airport plus the order that becomes the failover order. */
function AirportPicker(props: {
  airports: readonly AirportPublic[];
  selected: readonly string[];
  disabled: boolean;
  onToggle: (airportId: string, selected: boolean) => void;
  onMove: (airportId: string, delta: number) => void;
}): ReactNode {
  const { airports, selected, disabled, onToggle, onMove } = props;
  const byId = useMemo(() => new Map(airports.map((entry) => [entry.id, entry])), [airports]);
  return (
    <div className="space-y-2">
      <p className="label-caps">Airports (order = failover priority)</p>
      {airports.length === 0 ? (
        <p className="text-xs leading-5 text-muted">
          There is no airport yet. Add one on the Airports page first.
        </p>
      ) : (
        <ul className="space-y-1.5">
          {airports.map((airport) => {
            const position = selected.indexOf(airport.id);
            return (
              <li
                key={airport.id}
                className="flex flex-wrap items-center gap-2 rounded-md border border-border px-2 py-1.5"
              >
                <Checkbox
                  checked={position >= 0}
                  disabled={disabled}
                  label={`Bind ${airport.name}`}
                  onCheckedChange={(checked) => {
                    onToggle(airport.id, checked);
                  }}
                />
                <span className="min-w-0 flex-1 truncate text-xs text-text" title={airport.name}>
                  {airport.name}
                </span>
                <Badge tone="neutral">{describeAirportSummary(airport)}</Badge>
                {position >= 0 ? (
                  <span className="tabular text-[11px] text-muted">{`#${position + 1}`}</span>
                ) : null}
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={disabled || position <= 0}
                  aria-label={`Move ${airport.name} up`}
                  onClick={() => {
                    onMove(airport.id, -1);
                  }}
                  leftIcon={<ArrowUp size={12} aria-hidden="true" />}
                >
                  Up
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={disabled || position < 0 || position === selected.length - 1}
                  aria-label={`Move ${airport.name} down`}
                  onClick={() => {
                    onMove(airport.id, 1);
                  }}
                  leftIcon={<ArrowDown size={12} aria-hidden="true" />}
                >
                  Down
                </Button>
              </li>
            );
          })}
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

/**
 * How one provider leaves the building.
 *
 * The dialog is mounted only while it is open (the panel decides), so both queries run
 * exactly once per opening and a cancel can never leave a request behind. `Allow direct
 * fallback` defaults to off and carries its warning inline: turning it on is the difference
 * between "requests fail with 503" and "requests quietly use the server IP".
 */
export function ProviderEgressDialog({
  provider,
  onClose,
  onSaved,
  load = getProviderEgress,
  save: persist = putProviderEgress,
  subjectName,
}: ProviderEgressDialogProps): ReactNode {
  const binding = useAdminQuery(
    useCallback((signal: AbortSignal) => load(provider.id, signal), [load, provider.id]),
    [provider.id],
  );
  const airports = useAdminQuery(useCallback((signal: AbortSignal) => listAirports({}, signal), []), []);
  const [mode, setMode] = useState<EgressMode>('direct');
  const [strategy, setStrategy] = useState<NodeStrategy>('failover');
  const [selected, setSelected] = useState<string[]>([]);
  const [allowFallback, setAllowFallback] = useState(false);
  // Kept, not edited: this dialog owns mode/pool/strategy, but a pin set elsewhere (or through
  // the API) must survive a save instead of being cleared by the whole-binding PUT.
  const [pinnedNodeId, setPinnedNodeId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const loaded = binding.data;
    if (loaded === null) return;
    setMode(loaded.mode);
    setStrategy(loaded.strategy);
    setSelected(loaded.airports.map((airport) => airport.id));
    setAllowFallback(loaded.allowDirectFallback);
    setPinnedNodeId(loaded.pinnedNodeId);
  }, [binding.data]);

  const toggle = useCallback((airportId: string, checked: boolean) => {
    setSelected((current) =>
      checked ? [...current, airportId] : current.filter((id) => id !== airportId),
    );
  }, []);

  const move = useCallback((airportId: string, delta: number) => {
    setSelected((current) => {
      const index = current.indexOf(airportId);
      const next = index + delta;
      if (index < 0 || next < 0 || next >= current.length) return current;
      const copy = [...current];
      copy.splice(index, 1);
      copy.splice(next, 0, airportId);
      return copy;
    });
  }, []);

  const pinnedName =
    pinnedNodeId === null ? null : binding.data?.pinnedNodeName ?? 'a node that no longer exists';

  const save = useCallback(async () => {
    setSaving(true);
    setError(null);
    try {
      const saved = await persist(provider.id, {
        mode,
        strategy,
        ...(mode === 'airport' ? { airportIds: selected } : {}),
        pinnedNodeId,
        allowDirectFallback: allowFallback,
      });
      onSaved(saved);
    } catch (cause) {
      setError(describeAirportFailure(cause, 'The egress binding could not be saved.'));
    } finally {
      setSaving(false);
    }
  }, [allowFallback, mode, onSaved, persist, pinnedNodeId, provider.id, selected, strategy]);

  return (
    <Modal
      open
      onClose={onClose}
      title={`Egress of ${subjectName ?? provider.name}`}
      description="Which network position this provider's calls leave from."
      size="lg"
      busy={saving}
      error={error ?? (binding.error === null ? null : describeAirportFailure(binding.error))}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            loading={saving}
            loadingLabel="Saving"
            disabled={binding.loading || (mode === 'airport' && selected.length === 0)}
            onClick={() => {
              void save();
            }}
          >
            Save binding
          </Button>
        </>
      }
    >
      {binding.loading ? (
        <LoadingBlock label="Reading the binding" />
      ) : (
        <div className="space-y-3">
          <div>
            <label className="label-caps" htmlFor="egress-mode">
              Mode
            </label>
            <Select
              id="egress-mode"
              value={mode}
              disabled={saving}
              options={EGRESS_MODES.map((value) => ({ value, label: EGRESS_MODE_LABELS[value] }))}
              onChange={(event) => {
                setMode(event.target.value === 'airport' ? 'airport' : 'direct');
              }}
            />
            <p className="mt-1 text-[11px] leading-4 text-muted">{EGRESS_MODE_HINTS[mode]}</p>
          </div>

          {mode === 'airport' ? (
            <>
              {pinnedName === null ? null : (
                <p className="text-[11px] leading-4 text-muted">
                  Pinned node: {pinnedName}. A pin wins over the pool while it stays healthy.
                </p>
              )}
              <AirportPicker
                airports={airports.data ?? []}
                selected={selected}
                disabled={saving}
                onToggle={toggle}
                onMove={move}
              />
              <div>
                <label className="label-caps" htmlFor="egress-strategy">
                  Strategy
                </label>
                <Select
                  id="egress-strategy"
                  value={strategy}
                  disabled={saving}
                  options={NODE_STRATEGIES.map((value) => ({
                    value,
                    label: NODE_STRATEGY_LABELS[value],
                  }))}
                  onChange={(event) => {
                    const next = event.target.value;
                    setStrategy(next === 'round-robin' || next === 'random' ? next : 'failover');
                  }}
                />
                <p className="mt-1 text-[11px] leading-4 text-muted">
                  {NODE_STRATEGY_HINTS[strategy]}
                </p>
              </div>
              <div className="space-y-1">
                <Switch
                  checked={allowFallback}
                  disabled={saving}
                  label={DIRECT_FALLBACK_LABEL}
                  description={DIRECT_FALLBACK_LABEL}
                  onCheckedChange={setAllowFallback}
                />
                <p className="text-[11px] leading-4 text-warning">{DIRECT_FALLBACK_WARNING}</p>
              </div>
            </>
          ) : (
            <p className="text-xs leading-5 text-muted">
              The provider keeps leaving from the server IP; no airport is used and no node is
              dialled.
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}
