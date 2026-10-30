'use client';

import type { ReactNode } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Switch } from '@/components/ui/Switch';
import { cn } from '@/components/ui/cn';
import {
  ROUTE_TARGETS_MAX,
  ROUTE_UPSTREAM_MODEL_ID_MAX_LENGTH,
  type ProviderPublic,
} from '@/components/console/types';
import {
  TARGET_POOL_NOTE,
  strategyHint,
} from '@/components/console/routes/route-copy';
import {
  addTargetRow,
  defaultProviderId,
  moveTargetRow,
  patchTargetRow,
  removeTargetRow,
  type RouteFormErrors,
  type RouteFormValues,
  type RouteTargetErrors,
  type RouteTargetFormValue,
} from '@/components/console/routes/route-form';

export interface TargetPoolEditorProps {
  form: RouteFormValues;
  providers: readonly ProviderPublic[];
  errors: RouteFormErrors;
  disabled: boolean;
  /** Receives the whole next form: the editor never mutates the state it was given. */
  onChange: (next: RouteFormValues) => void;
}

/**
 * The target pool of a route: order, provider, upstream model, weight and switch.
 *
 * The editor is a list of immutable rows managed by `route-form.ts`; this component only
 * binds each control to the right helper, which keeps "add / remove / move / patch" in one
 * tested place instead of scattered through JSX handlers.
 *
 * Order is the failover priority and is saved as `position`, so the up/down buttons are
 * the primary/standby edit. The last row cannot be removed: a pool with no target is a
 * route that could never answer, and the kernel refuses it (C-ROUTE-CORE).
 */
export function TargetPoolEditor({
  form,
  providers,
  errors,
  disabled,
  onChange,
}: TargetPoolEditorProps): ReactNode {
  const hasProviders = providers.length > 0;
  const canAdd = form.targets.length < ROUTE_TARGETS_MAX;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="label-caps">Target pool</span>
        <div className="flex items-center gap-2">
          <Badge tone="neutral">{form.targets.length} targets</Badge>
          <Button
            variant="secondary"
            size="sm"
            disabled={disabled || !canAdd || !hasProviders}
            onClick={() => {
              // A new row starts on the same protocol as the first row of the pool, so a
              // failover chain does not accidentally change protocol half way through.
              const firstProvider = providers.find(
                (candidate) => candidate.id === form.targets[0]?.providerId,
              );
              const protocol = firstProvider?.protocol ?? 'anthropic';
              onChange(addTargetRow(form, defaultProviderId(providers, protocol)));
            }}
            leftIcon={<Plus size={13} aria-hidden="true" />}
          >
            Add target
          </Button>
        </div>
      </div>

      {!hasProviders ? (
        <p
          role="status"
          className={
            'rounded-md border border-warning/40 bg-[color:var(--warning-soft)] px-2.5 py-2 ' +
            'text-[11px] leading-4 text-text'
          }
        >
          No upstream provider exists yet, so a pool cannot be built. Add a provider first.
        </p>
      ) : null}

      <p className="text-[11px] leading-4 text-muted">{TARGET_POOL_NOTE}</p>
      <p className="text-[11px] leading-4 text-muted">{strategyHint(form.strategy)}</p>

      {errors.pool !== null ? (
        <p role="alert" className="text-[11px] leading-4 text-danger">
          {errors.pool}
        </p>
      ) : null}

      <ul className="space-y-2">
        {form.targets.map((row, index) => (
          <TargetRow
            key={row.key}
            row={row}
            index={index}
            providers={providers}
            errors={errors.targets[row.key]}
            disabled={disabled}
            canMoveUp={index > 0}
            canMoveDown={index < form.targets.length - 1}
            canRemove={form.targets.length > 1}
            onPatch={onChange}
            form={form}
          />
        ))}
      </ul>
    </div>
  );
}

interface TargetRowProps {
  row: RouteTargetFormValue;
  index: number;
  providers: readonly ProviderPublic[];
  errors: RouteTargetErrors | undefined;
  disabled: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  canRemove: boolean;
  form: RouteFormValues;
  onPatch: (next: RouteFormValues) => void;
}

/** One pool row: the position, the pair, the weight, the switch and the row actions. */
function TargetRow({
  row,
  index,
  providers,
  errors,
  disabled,
  canMoveUp,
  canMoveDown,
  canRemove,
  form,
  onPatch,
}: TargetRowProps): ReactNode {
  const provider = providers.find((candidate) => candidate.id === row.providerId);
  return (
    <li className="rounded-md border border-border bg-surface-2/60 p-2.5">
      <div className="flex flex-wrap items-start gap-2">
        <span className="mono mt-1.5 w-6 shrink-0 text-center text-xs text-muted">{index + 1}</span>

        <div className="min-w-[10rem] flex-1">
          <label className="label-caps" htmlFor={`route-target-provider-${row.key}`}>
            Provider
          </label>
          <Select
            id={`route-target-provider-${row.key}`}
            block
            invalid={errors?.providerId !== null && errors?.providerId !== undefined}
            value={row.providerId}
            disabled={disabled}
            options={providers.map((candidate) => ({
              value: candidate.id,
              label: `${candidate.name} (${candidate.protocol})`,
            }))}
            placeholder="Choose a provider"
            onChange={(event) => {
              onPatch(patchTargetRow(form, row.key, { providerId: event.target.value }));
            }}
          />
          {errors?.providerId ? (
            <p className="mt-1 text-[11px] leading-4 text-danger">{errors.providerId}</p>
          ) : null}
        </div>

        <div className="min-w-[12rem] flex-[2]">
          <label className="label-caps" htmlFor={`route-target-model-${row.key}`}>
            Upstream model id
          </label>
          <Input
            id={`route-target-model-${row.key}`}
            value={row.upstreamModelId}
            disabled={disabled}
            maxLength={ROUTE_UPSTREAM_MODEL_ID_MAX_LENGTH}
            placeholder="claude-sonnet-4-20250514"
            invalid={errors?.upstreamModelId !== null && errors?.upstreamModelId !== undefined}
            onChange={(event) => {
              onPatch(patchTargetRow(form, row.key, { upstreamModelId: event.target.value }));
            }}
          />
          {errors?.upstreamModelId ? (
            <p className="mt-1 text-[11px] leading-4 text-danger">{errors.upstreamModelId}</p>
          ) : null}
        </div>

        <div className="w-20">
          <label className="label-caps" htmlFor={`route-target-weight-${row.key}`}>
            Weight
          </label>
          <Input
            id={`route-target-weight-${row.key}`}
            mono
            inputMode="numeric"
            value={row.weight}
            disabled={disabled}
            maxLength={3}
            invalid={errors?.weight !== null && errors?.weight !== undefined}
            onChange={(event) => {
              onPatch(patchTargetRow(form, row.key, { weight: event.target.value }));
            }}
          />
          {errors?.weight ? (
            <p className="mt-1 text-[11px] leading-4 text-danger">{errors.weight}</p>
          ) : null}
        </div>

        <div className={cn('flex items-center gap-1 pt-4')}>
          <Switch
            size="sm"
            checked={row.enabled}
            disabled={disabled}
            label={`Target ${index + 1} ${row.enabled ? 'on' : 'off'}`}
            onCheckedChange={(enabled) => {
              onPatch(patchTargetRow(form, row.key, { enabled }));
            }}
          />
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Move target ${index + 1} up`}
            title="Move up (higher failover priority)"
            disabled={disabled || !canMoveUp}
            onClick={() => {
              onPatch(moveTargetRow(form, row.key, -1));
            }}
            leftIcon={<ArrowUp size={13} aria-hidden="true" />}
          >
            <span className="sr-only">Move up</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Move target ${index + 1} down`}
            title="Move down (lower failover priority)"
            disabled={disabled || !canMoveDown}
            onClick={() => {
              onPatch(moveTargetRow(form, row.key, 1));
            }}
            leftIcon={<ArrowDown size={13} aria-hidden="true" />}
          >
            <span className="sr-only">Move down</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Remove target ${index + 1}`}
            disabled={disabled || !canRemove}
            onClick={() => {
              onPatch(removeTargetRow(form, row.key));
            }}
            leftIcon={<Trash2 size={13} aria-hidden="true" />}
          >
            <span className="sr-only">Remove</span>
          </Button>
        </div>
      </div>

      <p className="mt-1 text-[11px] leading-4 text-muted">
        {provider
          ? `Serves the ${provider.protocol} endpoint only: this project does not translate ` +
            'between protocols.'
          : 'Pick the provider that will receive the request. A pool may mix protocols for ' +
            'their own endpoints.'}
      </p>
    </li>
  );
}
