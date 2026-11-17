'use client';

import { useCallback, useEffect, useReducer, useState, type ReactNode } from 'react';
import { TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Field } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { Spinner } from '@/components/ui/Spinner';
import { liveTestCapabilityProvider, listCapabilityCredentials } from '@/components/console/api';
import type {
  CapabilityId,
  CredentialDto,
  LiveTestResultDto,
  ProviderDto,
} from '@/components/console/capability-types';
import { CAPABILITY_CREDENTIALS_MAX } from '@/components/console/capability-types';
import {
  buildLiveTestRequest,
  canRunLiveTest,
  formatElapsed,
  isBilledCapability,
} from '@/components/console/capabilities/capability-state';
import {
  SAMPLE_KEYS,
  describeFailure,
  mediaErrorKey,
} from '@/components/console/capabilities/capability-copy';
import {
  INITIAL_LIVE_TEST_FORM,
  reduceLiveTestForm,
} from '@/components/console/capabilities/live-test-form';
import { LivePreview } from '@/components/console/capabilities/LivePreview';
import { TestResultCard } from '@/components/console/capabilities/TestResultCard';
import { useAdminQuery } from '@/components/console/use-admin-query';
import { useI18n } from '@/i18n/LocaleProvider';

export type LiveTestState =
  | { status: 'idle' }
  | { status: 'running' }
  | { status: 'done'; result: LiveTestResultDto }
  | { status: 'failed'; message: string };

/** The warning a billed sample carries, in the danger colours: it spends real money. */
export function BilledNotice(): ReactNode {
  const { t } = useI18n();
  return (
    <div
      role="note"
      className={
        'flex items-start gap-2 rounded-md border border-danger/40 ' +
        'bg-[color:var(--danger-soft)] p-3 text-xs leading-5 text-text'
      }
    >
      <TriangleAlert size={14} className="mt-0.5 shrink-0 text-danger" aria-hidden="true" />
      <p>
        <span className="font-semibold text-danger">{t('capability.live.billedTitle')}</span>{' '}
        {t('capability.live.billedBody')}
      </p>
    </div>
  );
}

export interface LiveResultViewProps {
  result: LiveTestResultDto;
  presetId: string;
  capabilityId: CapabilityId;
}

/**
 * The outcome of a live test: a diagnosis card (the probe vocabulary again) when the sample
 * failed with one, the error copy for a gateway-side failure, and, on success, the preview of
 * what was made. A failed sample is a result, so it is drawn like one, not as an error toast.
 */
export function LiveResultView({ result, presetId, capabilityId }: LiveResultViewProps): ReactNode {
  const { t } = useI18n();
  const errorKey = result.error ? mediaErrorKey(result.error.code) : null;
  const gatewayFailure = errorKey !== null ? t(errorKey) : result.error?.message;
  return (
    <div className="space-y-3">
      {result.outcome !== null ? (
        <TestResultCard
          outcome={result.outcome}
          presetId={presetId}
          latencyMs={result.latencyMs}
          nodeName={result.egress?.nodeName ?? null}
          subject={result.credentialLabel}
          reason={result.failure}
        />
      ) : null}
      {result.outcome === null && !result.ok ? (
        <p role="alert" className="text-sm leading-6 text-danger">
          {gatewayFailure ?? t('capability.live.failed')}
        </p>
      ) : null}
      {result.ok ? (
        <p role="status" className="text-sm font-medium text-text">
          {t('capability.live.passed', { time: formatElapsed(result.latencyMs) })}
        </p>
      ) : null}
      {result.ok && result.preview ? (
        <LivePreview preview={result.preview} capabilityId={capabilityId} />
      ) : null}
    </div>
  );
}

/** The upstream's keys, for the "test this key only" picker; empty while no upstream is set. */
function useCredentialChoices(providerId: string | null): CredentialDto[] {
  const loader = useCallback(
    async (signal: AbortSignal): Promise<CredentialDto[]> => {
      if (providerId === null) return [];
      const page = await listCapabilityCredentials(
        providerId,
        { limit: CAPABILITY_CREDENTIALS_MAX },
        signal,
      );
      return page.data;
    },
    [providerId],
  );
  return useAdminQuery(loader, [providerId]).data ?? [];
}

/** The dialog's own state: the chosen key, the billing tick, the run and its result. */
function useLiveTest(provider: ProviderDto | null, onTested: () => void) {
  const { t } = useI18n();
  const providerId = provider?.id ?? null;
  const [form, dispatch] = useReducer(reduceLiveTestForm, INITIAL_LIVE_TEST_FORM);
  const [state, setState] = useState<LiveTestState>({ status: 'idle' });
  const { credentialId, hasConfirmedBilling: hasConfirmed } = form;

  // Each opening starts from a clean slate: no stale result, no leftover confirmation.
  useEffect(() => {
    dispatch({ type: 'reset' });
    setState({ status: 'idle' });
  }, [providerId]);

  async function run(): Promise<void> {
    if (provider === null) return;
    setState({ status: 'running' });
    try {
      const request = buildLiveTestRequest(provider.capabilityId, credentialId, hasConfirmed);
      const result = await liveTestCapabilityProvider(provider.id, request);
      setState({ status: 'done', result });
      onTested();
    } catch (cause) {
      setState({ status: 'failed', message: describeFailure(t, cause, 'capability.live.failed') });
    } finally {
      // A billed run spends real money: the next one needs its own tick.
      dispatch({ type: 'finished' });
    }
  }

  return {
    credentialId,
    setCredentialId: (id: string) => dispatch({ type: 'credential', id }),
    hasConfirmed,
    setHasConfirmed: (value: boolean) => dispatch({ type: 'confirm', value }),
    state,
    run,
  };
}

type LiveTest = ReturnType<typeof useLiveTest>;

/** The sample, the billing tick, the key picker and whatever the run has produced so far. */
function LiveTestBody({ provider, test }: { provider: ProviderDto; test: LiveTest }): ReactNode {
  const { t } = useI18n();
  const credentials = useCredentialChoices(provider.id);
  const isBilled = isBilledCapability(provider.capabilityId);
  const isRunning = test.state.status === 'running';
  return (
    <div className="space-y-4">
      <div className="rounded-md border border-border bg-surface-2 p-3">
        <p className="label-caps">{t('capability.live.whatRuns')}</p>
        <p className="mt-1 text-sm leading-6 text-text">{t(SAMPLE_KEYS[provider.capabilityId])}</p>
      </div>
      {isBilled ? <BilledNotice /> : null}
      {isBilled ? (
        <label className="flex items-start gap-2 text-sm text-text">
          <Checkbox
            checked={test.hasConfirmed}
            label={t('capability.live.confirm')}
            onCheckedChange={test.setHasConfirmed}
          />
          <span>{t('capability.live.confirm')}</span>
        </label>
      ) : null}
      <Field label={t('capability.live.credential')} hint={t('capability.live.credentialHint')}>
        {({ id, describedBy }) => (
          <Select
            id={id}
            aria-describedby={describedBy}
            value={test.credentialId}
            disabled={isRunning}
            options={[
              { value: '', label: t('capability.live.credentialAuto') },
              ...credentials.map((credential) => ({
                value: credential.id,
                label: `${credential.label} (${credential.keyHint})`,
              })),
            ]}
            onChange={(event) => {
              test.setCredentialId(event.target.value);
            }}
          />
        )}
      </Field>
      <LiveTestOutcome provider={provider} state={test.state} />
    </div>
  );
}

/** What the run is doing or did: a spinner, the failure sentence, or the result view. */
interface OutcomeProps {
  provider: ProviderDto;
  state: LiveTestState;
}

function LiveTestOutcome({ provider, state }: OutcomeProps): ReactNode {
  const { t } = useI18n();
  if (state.status === 'running') {
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-muted">
        <Spinner size={14} label={null} />
        {t('capability.live.runningHint')}
      </p>
    );
  }
  if (state.status === 'failed') {
    return (
      <p role="alert" className="text-sm leading-6 text-danger">
        {state.message}
      </p>
    );
  }
  if (state.status === 'done') {
    return (
      <LiveResultView
        result={state.result}
        presetId={provider.preset}
        capabilityId={provider.capabilityId}
      />
    );
  }
  return null;
}

export interface LiveTestDialogProps {
  /** The upstream to test; the dialog is open while it is set. */
  provider: ProviderDto | null;
  onClose: () => void;
  /** Called after a result so the card's "live" badge and the matrix checklist refresh. */
  onTested: () => void;
}

/**
 * Run one real sample through an upstream (spec 5.10): the dialog says what will run, a
 * billed sample states "will incur real charges" and needs its tick, and the result lands
 * as a diagnosis plus a playable preview. It works on an upstream that is not enabled yet,
 * which is the point: prove the setup, then enable it.
 */
export function LiveTestDialog({
  provider,
  onClose,
  onTested,
}: LiveTestDialogProps): ReactNode {
  const { t } = useI18n();
  const test = useLiveTest(provider, onTested);
  const capabilityId = provider?.capabilityId ?? 'ai_image';
  const isRunning = test.state.status === 'running';
  return (
    <Modal
      open={provider !== null}
      onClose={onClose}
      title={t('capability.live.title', { name: provider?.name ?? '' })}
      description={t('capability.live.description')}
      size="lg"
      busy={isRunning}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose} disabled={isRunning}>
            {t('capability.probe.close')}
          </Button>
          <Button
            variant={isBilledCapability(capabilityId) ? 'danger' : 'primary'}
            size="sm"
            loading={isRunning}
            loadingLabel={t('capability.live.running')}
            disabled={!canRunLiveTest(capabilityId, test.hasConfirmed)}
            onClick={() => {
              void test.run();
            }}
          >
            {t('capability.live.run')}
          </Button>
        </>
      }
    >
      {provider === null ? null : <LiveTestBody provider={provider} test={test} />}
    </Modal>
  );
}
