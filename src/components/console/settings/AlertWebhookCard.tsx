'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { BellRing, Send } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardTitle } from '@/components/ui/Card';
import { Checkbox } from '@/components/ui/Checkbox';
import { Field, Input } from '@/components/ui/Input';
import { useToast } from '@/components/ui/Toast';
import {
  WEBHOOK_EVENT_LABELS,
  describeDelivery,
  formValuesOf,
  isFormDirty,
  validateWebhookForm,
  type WebhookFormValues,
} from '@/components/console/alert-webhook-form';
import {
  deleteWebhook,
  describeApiFailure,
  getWebhook,
  putWebhook,
  testWebhook,
} from '@/components/console/api';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import { useAdminQuery, useAsyncAction } from '@/components/console/use-admin-query';
import {
  ALERT_WEBHOOK_EVENTS,
  type AlertWebhookEvent,
  type WebhookTestResult,
} from '@/components/console/types';

const PRIVATE_NOTE =
  'Only https addresses on the public internet are accepted. To reach a receiver inside your own ' +
  'network, set ALERT_WEBHOOK_ALLOW_PRIVATE=1 on the gateway; link-local and cloud-metadata ' +
  'addresses stay blocked either way.';

/** Where the last send ended up, announced politely to assistive technology. */
interface TestOutcomeProps {
  result: WebhookTestResult | null;
  error: string | null;
}

function TestOutcome({ result, error }: TestOutcomeProps): ReactNode {
  if (error !== null) {
    return (
      <p role="status" className="text-xs leading-5 text-danger">
        {error}
      </p>
    );
  }
  if (result === null) return <p role="status" className="sr-only" />;
  return (
    <p role="status" className={`text-xs leading-5 ${result.ok ? 'text-brand' : 'text-danger'}`}>
      {result.ok
        ? `The receiver accepted the test alert (HTTP ${result.status}).`
        : `The test alert was not delivered${result.reason ? `: ${result.reason}` : ''}.`}
    </p>
  );
}

/**
 * Alert webhook: one endpoint that is told when a pool runs low, runs dry, recovers, or a
 * key is switched off. Off until configured. The signing secret is write-only: after a save
 * the card only says "Secret set".
 */
export function AlertWebhookCard(): ReactNode {
  const toast = useToast();
  const query = useAdminQuery((signal) => getWebhook(signal), []);
  const config = query.data;
  const [values, setValues] = useState<WebhookFormValues>(formValuesOf(null));
  const [replacingSecret, setReplacingSecret] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [testResult, setTestResult] = useState<WebhookTestResult | null>(null);
  const save = useAsyncAction();
  const test = useAsyncAction();
  const remove = useAsyncAction();
  useSessionExpiryRedirect(query.error ?? save.error ?? test.error ?? remove.error);
  const { run: runSave } = save;
  const { run: runTest } = test;
  const { run: runRemove } = remove;
  const { refresh } = query;

  useEffect(() => {
    setValues(formValuesOf(config));
    setReplacingSecret(false);
  }, [config]);

  const secretSet = config?.secretSet === true;
  const showSecretInput = !secretSet || replacingSecret;
  const errors = useMemo(() => validateWebhookForm(values, secretSet), [values, secretSet]);
  const invalid = Object.keys(errors).length > 0;
  const dirty = isFormDirty(values, config);
  const busy = save.pending || test.pending || remove.pending;

  const onSave = useCallback(() => {
    const secret = values.secret.length > 0 ? values.secret : undefined;
    void runSave(() => putWebhook({ url: values.url.trim(), secret, events: values.events })).then(
      (saved) => {
        if (saved === null) return;
        setTestResult(null);
        refresh();
        toast.push({ title: 'Alert webhook saved', tone: 'success' });
      },
    );
  }, [values, runSave, refresh, toast]);

  const onTest = useCallback(() => {
    void runTest(() => testWebhook()).then((result) => {
      if (result === null) return;
      setTestResult(result);
      refresh();
    });
  }, [runTest, refresh]);

  const onRemove = useCallback(() => {
    if (!confirmRemove) {
      setConfirmRemove(true);
      return;
    }
    void runRemove(() => deleteWebhook()).then((done) => {
      setConfirmRemove(false);
      if (done === null) return;
      setTestResult(null);
      refresh();
      toast.push({ title: 'Alert webhook removed', tone: 'warning' });
    });
  }, [confirmRemove, runRemove, refresh, toast]);

  const toggleEvent = (event: AlertWebhookEvent, on: boolean): void => {
    setValues((current) => ({
      ...current,
      events: on ? [...current.events, event] : current.events.filter((entry) => entry !== event),
    }));
  };

  return (
    <Card>
      <CardTitle
        eyebrow="Alerts"
        description="Get told when a key pool needs you, without keeping the console open."
      >
        <span className="inline-flex items-center gap-1.5">
          <BellRing size={14} aria-hidden="true" className="text-brand" />
          Alert webhook
        </span>
      </CardTitle>
      <div className="mt-3 space-y-3">
        <Field
          label="Webhook URL"
          hint={PRIVATE_NOTE}
          error={errors.url && dirty ? errors.url : null}
        >
          {({ id, describedBy }) => (
            <Input
              id={id}
              type="url"
              inputMode="url"
              autoComplete="off"
              placeholder="https://hooks.example.com/aragon"
              value={values.url}
              aria-describedby={describedBy}
              invalid={errors.url !== undefined && dirty}
              disabled={busy}
              onChange={(event) => {
                setValues((current) => ({ ...current, url: event.target.value }));
              }}
            />
          )}
        </Field>
        {showSecretInput ? (
          <Field
            label="Signing secret"
            hint="Used to sign each alert (X-Aragon-Signature). It is never shown again."
            error={errors.secret && dirty ? errors.secret : null}
          >
            {({ id, describedBy }) => (
              <Input
                id={id}
                type="password"
                autoComplete="new-password"
                value={values.secret}
                aria-describedby={describedBy}
                invalid={errors.secret !== undefined && dirty}
                disabled={busy}
                onChange={(event) => {
                  setValues((current) => ({ ...current, secret: event.target.value }));
                }}
              />
            )}
          </Field>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="success" dot>
              Secret set
            </Badge>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setReplacingSecret(true);
              }}
            >
              Replace secret
            </Button>
          </div>
        )}
        <fieldset className="space-y-2" disabled={busy}>
          <legend className="text-xs font-medium text-text">Send an alert when</legend>
          {ALERT_WEBHOOK_EVENTS.map((event) => (
            <label key={event} className="flex cursor-pointer items-center gap-2 text-sm text-text">
              <Checkbox
                checked={values.events.includes(event)}
                onCheckedChange={(on) => {
                  toggleEvent(event, on);
                }}
                label={WEBHOOK_EVENT_LABELS[event]}
              />
              <span>{WEBHOOK_EVENT_LABELS[event]}</span>
              <span className="mono text-xs text-muted">{event}</span>
            </label>
          ))}
          {errors.events ? (
            <p role="alert" className="text-xs text-danger">
              {errors.events}
            </p>
          ) : null}
        </fieldset>
        {save.error ? (
          <p role="alert" className="text-xs leading-5 text-danger">
            {describeApiFailure(save.error)}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            onClick={onSave}
            disabled={invalid || !dirty}
            loading={save.pending}
            loadingLabel="Saving"
          >
            Save webhook
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={onTest}
            disabled={!secretSet || config?.url == null || dirty || busy}
            loading={test.pending}
            loadingLabel="Sending"
            leftIcon={<Send size={13} aria-hidden="true" />}
            title={dirty ? 'Save your changes first' : 'Send one test alert now'}
          >
            Send test
          </Button>
          {config?.url ? (
            <Button
              size="sm"
              variant={confirmRemove ? 'danger' : 'ghost'}
              onClick={onRemove}
              disabled={busy}
              loading={remove.pending}
              loadingLabel="Removing"
            >
              {confirmRemove ? 'Confirm remove' : 'Remove'}
            </Button>
          ) : null}
        </div>
        <TestOutcome
          result={testResult}
          error={test.error ? describeApiFailure(test.error) : null}
        />
        {config?.lastDelivery ? (
          <p className="text-xs leading-5 text-muted">
            Last delivery: {describeDelivery(config.lastDelivery, Date.now())}
          </p>
        ) : null}
      </div>
    </Card>
  );
}
