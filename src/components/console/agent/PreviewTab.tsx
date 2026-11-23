'use client';

import { useId, useState, type ReactNode } from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Checkbox } from '@/components/ui/Checkbox';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { Field, Input, Textarea } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { previewAgentInjection } from '@/components/console/api';
import { describeAgentFailure } from '@/components/console/agent/agent-copy';
import type {
  PreviewMessage,
  PreviewResult as PreviewData,
} from '@/components/console/agent/agent-types';
import { buildPreviewRequest } from '@/components/console/agent/agent-view';
import { PreviewResult } from '@/components/console/agent/PreviewResult';
import { useI18n } from '@/i18n/LocaleProvider';

/** Earlier messages a preview may carry (spec 7.3). */
const MAX_CONTEXT = 12;

export interface PreviewTabProps {
  /** Public models enabled for the member; nothing else may be previewed. */
  models: readonly string[];
  /** Preflight reviews run before forwarding and cannot be previewed (they cost a call). */
  reflectionMode?: 'after' | 'preflight';
}

interface ContextEditorProps {
  rows: PreviewMessage[];
  onChange: (rows: PreviewMessage[]) => void;
}

function ContextEditor({ rows, onChange }: ContextEditorProps): ReactNode {
  const { t } = useI18n();
  const update = (index: number, patch: Partial<PreviewMessage>): void =>
    onChange(rows.map((row, at) => (at === index ? { ...row, ...patch } : row)));
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted">{t('agent.preview.contextHint', { count: MAX_CONTEXT })}</p>
      {rows.map((row, index) => (
        <div key={index} className="grid grid-cols-[7rem_minmax(0,1fr)_auto] items-start gap-2">
          <Select
            aria-label={t('agent.preview.contextRole')}
            value={row.role}
            onChange={(event) => update(index, { role: event.target.value as PreviewMessage['role'] })}
            options={[
              { value: 'user', label: t('agent.preview.roleUser') },
              { value: 'assistant', label: t('agent.preview.roleAssistant') },
            ]}
          />
          <Input
            aria-label={t('agent.preview.contextText')}
            value={row.text}
            onChange={(event) => update(index, { text: event.target.value })}
          />
          <Button
            size="icon"
            variant="ghost"
            aria-label={t('agent.preview.contextRemove', { number: index + 1 })}
            onClick={() => onChange(rows.filter((_, at) => at !== index))}
          >
            <X size={14} aria-hidden="true" />
          </Button>
        </div>
      ))}
      {rows.length < MAX_CONTEXT ? (
        <Button
          size="sm"
          variant="secondary"
          leftIcon={<Plus size={14} aria-hidden="true" />}
          onClick={() => onChange([...rows, { role: 'user', text: '' }])}
        >
          {t('agent.preview.contextAdd')}
        </Button>
      ) : null}
    </div>
  );
}

/** The "simulate tools" control: whether the pretend client has a shell tool (spec CA 9.2). */
function SimulateTools({ hasShell, onChange }: {
  hasShell: boolean;
  onChange: (hasShell: boolean) => void;
}): ReactNode {
  const { t } = useI18n();
  const id = useId();
  return (
    <fieldset className="space-y-1">
      <legend className="text-xs font-medium text-text">{t('agent.capability.simulateTitle')}</legend>
      <label htmlFor={id} className="flex min-h-10 cursor-pointer items-center gap-2.5 text-sm text-text">
        <Checkbox
          id={id}
          label={t('agent.capability.simulateShell')}
          describedBy={`${id}-hint`}
          checked={hasShell}
          onCheckedChange={onChange}
        />
        <span>{t('agent.capability.simulateShell')}</span>
      </label>
      <p id={`${id}-hint`} className="text-xs leading-5 text-muted">
        {t('agent.capability.simulateHint')}
      </p>
    </fieldset>
  );
}

/** Dry-run the injection for a message: the same selection a real request uses, nothing saved. */
export function PreviewTab({ models, reflectionMode = 'after' }: PreviewTabProps): ReactNode {
  const { t } = useI18n();
  const [chosen, setChosen] = useState('');
  const [message, setMessage] = useState('');
  const [context, setContext] = useState<PreviewMessage[]>([]);
  const [showContext, setShowContext] = useState(false);
  const [hasShell, setHasShell] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<PreviewData | null>(null);
  const [error, setError] = useState<unknown>(null);
  const model = models.includes(chosen) ? chosen : (models[0] ?? '');

  async function run(): Promise<void> {
    setRunning(true);
    setError(null);
    try {
      setResult(
        await previewAgentInjection(
          buildPreviewRequest({ model, message, conversation: context, hasShell }),
        ),
      );
    } catch (cause) {
      setError(cause);
      setResult(null);
    } finally {
      setRunning(false);
    }
  }

  if (models.length === 0) {
    return <EmptyState title={t('agent.preview.title')} description={t('agent.preview.noModels')} />;
  }
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <Card className="space-y-4 self-start">
        <div>
          <h3 className="text-sm font-semibold text-text">{t('agent.preview.title')}</h3>
          <p className="mt-1 text-xs leading-5 text-muted">{t('agent.preview.description')}</p>
          <p className="mt-1 text-xs leading-5 text-muted" data-testid="preview-triage-note">
            {t('agent.capability.previewNoTriage')}
          </p>
          {reflectionMode === 'preflight' ? (
            <p className="mt-1 text-xs leading-5 text-muted" data-testid="preview-preflight-note">
              {t('agent.preview.preflightNote')}
            </p>
          ) : null}
        </div>
        <Field label={t('agent.preview.modelLabel')}>
          <Select
            value={model}
            options={models.map((value) => ({ value, label: value }))}
            onChange={(event) => setChosen(event.target.value)}
          />
        </Field>
        <Field label={t('agent.preview.messageLabel')} hint={t('agent.preview.messageHint')}>
          <Textarea rows={5} value={message} onChange={(event) => setMessage(event.target.value)} />
        </Field>
        <SimulateTools hasShell={hasShell} onChange={setHasShell} />
        <div className="space-y-2">
          <button
            type="button"
            aria-expanded={showContext}
            onClick={() => setShowContext((current) => !current)}
            className="text-xs text-brand hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand"
          >
            {t('agent.preview.contextToggle')}
          </button>
          {showContext ? <ContextEditor rows={context} onChange={setContext} /> : null}
        </div>
        <Button
          disabled={message.trim().length === 0 || model === ''}
          loading={running}
          loadingLabel={t('agent.preview.running')}
          onClick={() => void run()}
        >
          {t('agent.preview.run')}
        </Button>
      </Card>
      <div aria-live="polite" className="min-w-0">
        {error ? <ErrorState compact message={describeAgentFailure(t, error)} /> : null}
        {result ? <PreviewResult result={result} /> : null}
      </div>
    </div>
  );
}
