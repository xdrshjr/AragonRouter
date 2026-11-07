'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Search, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { AIRPORT_PROTOCOLS, NODE_HEALTHS, type AirportPublic } from '@/components/console/types';
import {
  HEALTH_LABELS, protocolLabel, type NodeFilterValues,
} from '@/components/console/airports/airport-copy';

/** How long the search box waits before it narrows the list (the API is the filter). */
export const NODE_SEARCH_DEBOUNCE_MS = 300;

export interface NodeFilterBarProps {
  values: NodeFilterValues;
  airports: readonly AirportPublic[];
  disabled: boolean;
  onChange: (patch: Partial<NodeFilterValues>) => void;
  onReset: () => void;
}

/**
 * The node filters: search, airport, protocol, health, `Only enabled` and the `Unhealthy`
 * shortcut.
 *
 * The search box is debounced because every keystroke would otherwise be a request; the
 * pickers are not, because a picker change is a deliberate act. `Unhealthy` is a shortcut,
 * not a health value: it means `health IN (degraded, failing)` and is applied in the browser
 * (the list endpoint has no such parameter), so it composes with the health picker instead
 * of replacing it.
 */
export function NodeFilterBar({
  values,
  airports,
  disabled,
  onChange,
  onReset,
}: NodeFilterBarProps): ReactNode {
  const [typed, setTyped] = useState(values.search);
  const committed = useRef(values.search);

  // A reset (or a filter set from elsewhere) must be reflected in the box the operator sees.
  useEffect(() => {
    if (values.search === committed.current) return;
    committed.current = values.search;
    setTyped(values.search);
  }, [values.search]);

  useEffect(() => {
    if (typed === committed.current) return;
    const timer = setTimeout(() => {
      committed.current = typed;
      onChange({ search: typed });
    }, NODE_SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [typed, onChange]);

  const airportOptions = [
    { value: '', label: 'All airports' },
    ...airports.map((airport) => ({ value: airport.id, label: airport.name })),
  ];
  const protocolOptions = [
    { value: '', label: 'Any protocol' },
    ...AIRPORT_PROTOCOLS.map((protocol) => ({ value: protocol, label: protocolLabel(protocol) })),
  ];
  const healthOptions = [
    { value: '', label: 'Any health' },
    ...NODE_HEALTHS.map((health) => ({ value: health, label: HEALTH_LABELS[health] })),
  ];

  return (
    <div className="flex flex-wrap items-end gap-2 border-b border-border p-4">
      <div className="min-w-[14rem] flex-1">
        <label htmlFor="node-search" className="label-caps">
          Search nodes
        </label>
        <Input
          id="node-search"
          value={typed}
          disabled={disabled}
          placeholder="Name, server or group"
          leading={<Search size={13} aria-hidden="true" />}
          onChange={(event) => {
            setTyped(event.target.value);
          }}
        />
      </div>
      <div className="w-40">
        <label htmlFor="node-airport" className="label-caps">
          Airport
        </label>
        <Select
          id="node-airport"
          value={values.airportId}
          disabled={disabled}
          options={airportOptions}
          onChange={(event) => {
            onChange({ airportId: event.target.value });
          }}
        />
      </div>
      <div className="w-36">
        <label htmlFor="node-protocol" className="label-caps">
          Protocol
        </label>
        <Select
          id="node-protocol"
          value={values.protocol}
          disabled={disabled}
          options={protocolOptions}
          onChange={(event) => {
            onChange({ protocol: event.target.value as NodeFilterValues['protocol'] });
          }}
        />
      </div>
      <div className="w-36">
        <label htmlFor="node-health" className="label-caps">
          Health
        </label>
        <Select
          id="node-health"
          value={values.health}
          disabled={disabled}
          options={healthOptions}
          onChange={(event) => {
            onChange({ health: event.target.value as NodeFilterValues['health'] });
          }}
        />
      </div>
      <div className="flex flex-wrap items-center gap-3 pb-1.5">
        <Checkbox
          checked={values.onlyEnabled}
          disabled={disabled}
          label="Only enabled nodes"
          onCheckedChange={(onlyEnabled) => {
            onChange({ onlyEnabled });
          }}
        />
        <span className="text-xs text-muted">Only enabled</span>
        <Button
          size="sm"
          variant={values.onlyUnhealthy ? 'primary' : 'secondary'}
          disabled={disabled}
          aria-pressed={values.onlyUnhealthy}
          title="Show only nodes whose health is degraded or failing"
          onClick={() => {
            onChange({ onlyUnhealthy: !values.onlyUnhealthy });
          }}
        >
          Unhealthy
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={disabled}
          onClick={onReset}
          leftIcon={<X size={13} aria-hidden="true" />}
        >
          Clear filters
        </Button>
      </div>
    </div>
  );
}
