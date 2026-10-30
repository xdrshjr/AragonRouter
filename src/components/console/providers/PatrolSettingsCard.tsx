'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Play } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardTitle } from '@/components/ui/Card';
import { Field, Input } from '@/components/ui/Input';
import { Switch } from '@/components/ui/Switch';
import { useToast } from '@/components/ui/Toast';
import { useAsyncAction } from '@/components/console/use-admin-query';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import { runPatrol, updateProvider } from '@/components/console/api';
import {
  PATROL_AUTO_DISABLE_HINT,
  PATROL_COST_WARNING,
  describePatrolCoverage,
} from '@/components/console/credential-copy';
import { validatePatrolForm, type PatrolFormValues } from '@/components/console/credential-meta';
import { formatRelativeTime } from '@/components/console/format';
import {
  AUTO_DISABLE_MAX,
  PATROL_INTERVAL_DEFAULT,
  PATROL_INTERVAL_MAX,
  PATROL_INTERVAL_MIN,
  type PatrolSettings,
  type PatrolSummary,
  type ProviderPublic,
} from '@/components/console/types';

const DEFAULT_PATROL: PatrolSettings = {
  enabled: false,
  intervalMin: PATROL_INTERVAL_DEFAULT,
  autoDisableAfter: 0,
  lastRunAt: null,
  lastSummary: null,
};

function formValuesOf(patrol: PatrolSettings): PatrolFormValues {
  return {
    enabled: patrol.enabled,
    intervalMin: String(patrol.intervalMin),
    autoDisableAfter: String(patrol.autoDisableAfter),
  };
}

/** `Last run 12 min ago: 10 checked, 8 ok, 2 failed` (plus the notes that explain a gap). */
export function describePatrolRun(
  lastRunAt: string | null,
  summary: PatrolSummary | null,
  now: number,
): string {
  if (lastRunAt === null) return 'Not run yet.';
  const when = `Last run ${formatRelativeTime(lastRunAt, now)}`;
  if (summary === null) return `${when}.`;
  const parts = [`${summary.checked} checked`, `${summary.ok} ok`, `${summary.failed} failed`];
  if (summary.inconclusive > 0) parts.push(`${summary.inconclusive} could not be verified`);
  if (summary.autoDisabled > 0) parts.push(`${summary.autoDisabled} switched off`);
  const notes: string[] = [];
  if (summary.partial) notes.push('Ran out of time; the rest waits for the next round.');
  if (summary.unsupported) {
    notes.push('No /v1/models on this provider: the patrol skips it until you run it by hand.');
  }
  return `${when}: ${parts.join(', ')}. ${notes.join(' ')}`.trim();
}

interface PatrolFormProps {
  provider: ProviderPublic;
  patrol: PatrolSettings;
  onChanged: () => void;
}

function usePatrolForm({ provider, patrol, onChanged }: PatrolFormProps) {
  const toast = useToast();
  const [values, setValues] = useState<PatrolFormValues>(formValuesOf(patrol));
  const save = useAsyncAction();
  const run = useAsyncAction();
  useSessionExpiryRedirect(save.error);
  useSessionExpiryRedirect(run.error);
  const { run: runSave } = save;
  const { run: runNow } = run;

  useEffect(() => {
    setValues(formValuesOf(patrol));
  }, [patrol]);

  const errors = validatePatrolForm(values);
  const invalid = Object.keys(errors).length > 0;
  const dirty =
    values.enabled !== patrol.enabled ||
    values.intervalMin.trim() !== String(patrol.intervalMin) ||
    values.autoDisableAfter.trim() !== String(patrol.autoDisableAfter);

  const submit = useCallback(() => {
    void runSave(() =>
      updateProvider(provider.id, {
        patrolEnabled: values.enabled,
        patrolIntervalMin: Number(values.intervalMin),
        autoDisableAfter: Number(values.autoDisableAfter),
      }),
    ).then((saved) => {
      if (saved === null) return;
      onChanged();
      toast.push({ title: 'Patrol settings saved', description: provider.name, tone: 'success' });
    });
  }, [runSave, provider.id, provider.name, values, onChanged, toast]);

  const patrolNow = useCallback(() => {
    void runNow(() => runPatrol(provider.id)).then((summary) => {
      if (summary === null) return;
      onChanged();
      toast.push({
        title: 'Patrol finished',
        description: `${summary.checked} checked, ${summary.ok} ok, ${summary.failed} failed`,
        tone: summary.failed > 0 ? 'warning' : 'success',
      });
    });
  }, [runNow, provider.id, onChanged, toast]);

  return { values, setValues, errors, invalid, dirty, save, run, submit, patrolNow };
}

export interface PatrolSettingsCardProps {
  provider: ProviderPublic;
  /** Re-read the provider (and so the last-run summary) after a change. */
  onChanged: () => void;
  now: number;
}

/**
 * Background key check. Off by default: switching it on makes the gateway send up to ten
 * `GET /v1/models` requests per round with this provider's keys, which spends the
 * provider's request allowance - the copy says so next to the switch.
 */
export function PatrolSettingsCard({
  provider,
  onChanged,
  now,
}: PatrolSettingsCardProps): ReactNode {
  const patrol = provider.patrol ?? DEFAULT_PATROL;
  const form = usePatrolForm({ provider, patrol, onChanged });
  const { values, errors } = form;
  const enabledKeys = provider.pool?.enabled ?? provider.credentials?.enabled ?? 0;
  const interval = Number(values.intervalMin);
  const coverage = describePatrolCoverage(
    enabledKeys,
    Number.isInteger(interval) && interval > 0 ? interval : patrol.intervalMin,
  );
  const busy = form.save.pending || form.run.pending;

  return (
    <Card>
      <CardTitle
        eyebrow="Pool health"
        description="Re-checks keys in the background so a dead key is found before a customer is."
      >
        Patrol
      </CardTitle>
      <div className="mt-3 space-y-3">
        <Switch
          checked={values.enabled}
          onCheckedChange={(enabled) => {
            form.setValues((current) => ({ ...current, enabled }));
          }}
          label="Check this pool in the background"
          description={values.enabled ? 'Patrol on' : 'Patrol off'}
          disabled={busy}
        />
        <p className="text-xs leading-5 text-muted">{PATROL_COST_WARNING}</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field
            label="Every (minutes)"
            hint={`${PATROL_INTERVAL_MIN}–${PATROL_INTERVAL_MAX}. ${coverage}`}
            error={errors.intervalMin ?? null}
          >
            {({ id, describedBy }) => (
              <Input
                id={id}
                inputMode="numeric"
                value={values.intervalMin}
                aria-describedby={describedBy}
                invalid={errors.intervalMin !== undefined}
                disabled={busy}
                onChange={(event) => {
                  form.setValues((current) => ({ ...current, intervalMin: event.target.value }));
                }}
              />
            )}
          </Field>
          <Field
            label="Switch a key off after N invalid checks"
            hint={`0–${AUTO_DISABLE_MAX}. ${PATROL_AUTO_DISABLE_HINT}`}
            error={errors.autoDisableAfter ?? null}
          >
            {({ id, describedBy }) => (
              <Input
                id={id}
                inputMode="numeric"
                value={values.autoDisableAfter}
                aria-describedby={describedBy}
                invalid={errors.autoDisableAfter !== undefined}
                disabled={busy}
                onChange={(event) => {
                  form.setValues((current) => ({
                    ...current,
                    autoDisableAfter: event.target.value,
                  }));
                }}
              />
            )}
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={patrol.enabled ? 'success' : 'neutral'} dot>
            {patrol.enabled ? 'On' : 'Off'}
          </Badge>
          <p className="min-w-0 flex-1 text-xs leading-5 text-muted">
            {describePatrolRun(patrol.lastRunAt, patrol.lastSummary, now)}
          </p>
        </div>
        {form.save.error || form.run.error ? (
          <p role="alert" className="text-xs leading-5 text-danger">
            {(form.save.error ?? form.run.error)?.message}
          </p>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            loading={form.run.pending}
            loadingLabel="Checking"
            leftIcon={<Play size={13} aria-hidden="true" />}
            onClick={form.patrolNow}
          >
            Run patrol now
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={!form.dirty || form.invalid || form.run.pending}
            loading={form.save.pending}
            loadingLabel="Saving"
            onClick={form.submit}
          >
            Save patrol settings
          </Button>
        </div>
      </div>
    </Card>
  );
}
