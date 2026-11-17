'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Spinner } from '@/components/ui/Spinner';
import { isAbortError, probeCapabilityProvider } from '@/components/console/api';
import type { ProbeResultDto, ProviderDto } from '@/components/console/capability-types';
import { describeFailure } from '@/components/console/capabilities/capability-copy';
import { TestResultCard } from '@/components/console/capabilities/TestResultCard';
import { useI18n } from '@/i18n/LocaleProvider';

export type ProbeState =
  | { status: 'running' }
  | { status: 'done'; result: ProbeResultDto }
  | { status: 'failed'; message: string };

export interface ProbeDialogBodyProps {
  state: ProbeState;
  presetId: string;
}

/**
 * What the probe dialog shows for each of its three states: a spinner while the free key
 * check runs, the diagnosis card when it answered, and the cause plus next step when the
 * request itself failed (an unreachable server or a throttled probe is not a verdict on the
 * key, so it is not drawn as one).
 */
export function ProbeDialogBody({ state, presetId }: ProbeDialogBodyProps): ReactNode {
  const { t } = useI18n();
  if (state.status === 'running') {
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-muted">
        <Spinner size={14} label={null} />
        {t('capability.probe.running')}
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
  const { result } = state;
  return (
    <TestResultCard
      outcome={result.outcome}
      presetId={presetId}
      latencyMs={result.latencyMs}
      nodeName={result.egressNodeName}
      reason={result.reason}
    />
  );
}

export interface ProbeDialogProps {
  /** The upstream to probe; the dialog is open while it is set and probes on opening. */
  provider: ProviderDto | null;
  onClose: () => void;
  /** Called with each answer so the card's "last probe" badge refreshes. */
  onProbed: () => void;
}

/** The free probe of an upstream: it runs the moment the dialog opens and can be run again. */
export function ProbeDialog({ provider, onClose, onProbed }: ProbeDialogProps): ReactNode {
  const { t } = useI18n();
  const [state, setState] = useState<ProbeState>({ status: 'running' });
  const [runCount, setRunCount] = useState(0);
  const providerId = provider?.id ?? null;

  useEffect(() => {
    if (providerId === null) return;
    const controller = new AbortController();
    setState({ status: 'running' });
    probeCapabilityProvider(providerId, {}, controller.signal)
      .then((result) => {
        setState({ status: 'done', result });
        onProbed();
      })
      .catch((cause: unknown) => {
        if (isAbortError(cause)) return;
        const message = describeFailure(t, cause, 'capability.probe.failed');
        setState({ status: 'failed', message });
      });
    return () => {
      controller.abort();
    };
    // `onProbed` and `t` change identity per render; a run is keyed by the upstream and the button.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerId, runCount]);

  const runAgain = useCallback(() => {
    setRunCount((current) => current + 1);
  }, []);

  return (
    <Modal
      open={provider !== null}
      onClose={onClose}
      title={t('capability.probe.title', { name: provider?.name ?? '' })}
      description={t('capability.probe.description')}
      size="md"
      busy={state.status === 'running'}
      footer={
        <>
          <Button
            variant="secondary"
            size="sm"
            disabled={state.status === 'running'}
            onClick={runAgain}
          >
            {t('capability.probe.runAgain')}
          </Button>
          <Button variant="primary" size="sm" onClick={onClose}>
            {t('capability.probe.close')}
          </Button>
        </>
      }
    >
      {provider === null ? null : <ProbeDialogBody state={state} presetId={provider.preset} />}
    </Modal>
  );
}
