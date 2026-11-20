'use client';

import { CheckCircle2, FlaskConical, XCircle } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { testFastModel } from '@/components/console/api';
import { failureReasonKey } from '@/components/console/intelligence/intelligence-copy';
import type {
  FastModelTestResult,
  FastTarget,
} from '@/components/console/intelligence/intelligence-types';
import { isCompleteTarget } from '@/components/console/intelligence/intelligence-view';
import { formatLatency, formatTokens } from '@/components/console/format';
import { Button } from '@/components/ui/Button';
import { useI18n } from '@/i18n/LocaleProvider';

export interface FastModelTestProps {
  /** The draft to test; `null` tests whatever is stored. */
  target: FastTarget | null;
  /** True when something is stored or drafted, so a test has a subject. */
  hasSubject: boolean;
  /** Told the latency of every successful test (the page uses it to judge a preflight limit). */
  onLatency?: (latencyMs: number) => void;
}

type Outcome =
  | { kind: 'idle' }
  | { kind: 'running' }
  | { kind: 'ok'; result: FastModelTestResult }
  | { kind: 'failed'; reason: ReturnType<typeof failureReasonKey> };

/** The test button and its verdict: latency, tokens and the sample reply, or a localized reason. */
export function FastModelTest({ target, hasSubject, onLatency }: FastModelTestProps): ReactNode {
  const { t } = useI18n();
  const [outcome, setOutcome] = useState<Outcome>({ kind: 'idle' });

  async function run(): Promise<void> {
    setOutcome({ kind: 'running' });
    try {
      const result = await testFastModel(isCompleteTarget(target) ? target : null);
      setOutcome({ kind: 'ok', result });
      onLatency?.(result.latencyMs);
    } catch (cause) {
      setOutcome({ kind: 'failed', reason: failureReasonKey(cause) });
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="secondary"
          size="sm"
          disabled={!hasSubject}
          loading={outcome.kind === 'running'}
          loadingLabel={t('intelligence.test.running')}
          leftIcon={<FlaskConical size={13} aria-hidden="true" />}
          onClick={() => {
            void run();
          }}
        >
          {t('intelligence.test.run')}
        </Button>
        <span className="text-xs text-muted">
          {hasSubject ? t('intelligence.test.hint') : t('intelligence.test.needTarget')}
        </span>
      </div>
      <div aria-live="polite">
        {outcome.kind === 'ok' ? <OkLine result={outcome.result} /> : null}
        {outcome.kind === 'failed' ? (
          <p className="flex items-start gap-1.5 text-xs leading-5 text-[color:var(--danger-text)]">
            <XCircle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            {t('intelligence.test.failed', { reason: t(outcome.reason) })}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function OkLine({ result }: { result: FastModelTestResult }): ReactNode {
  const { t } = useI18n();
  return (
    <div className="space-y-1 text-xs leading-5">
      <p className="flex items-center gap-1.5 text-brand">
        <CheckCircle2 size={14} aria-hidden="true" />
        <span>{t('intelligence.test.ok', { latency: formatLatency(result.latencyMs) })}</span>
        <span className="tabular text-muted">
          {t('intelligence.test.tokens', {
            input: formatTokens(result.inputTokens),
            output: formatTokens(result.outputTokens),
          })}
        </span>
      </p>
      {result.sample ? (
        <p className="break-words rounded-md border border-border bg-surface-2 px-2.5 py-1.5 font-mono text-muted">
          {t('intelligence.test.sample', { text: result.sample })}
        </p>
      ) : null}
    </div>
  );
}
