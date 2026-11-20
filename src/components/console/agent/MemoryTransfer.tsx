'use client';

import { useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Field, Textarea } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { importAgentMemories } from '@/components/console/api';
import { describeAgentFailure } from '@/components/console/agent/agent-copy';
import type { ImportResult, TransferFormat } from '@/components/console/agent/agent-types';
import { useI18n } from '@/i18n/LocaleProvider';

/** Per-import ceilings of the contract (spec 5.9). */
const MAX_ITEMS = 200;
const MAX_BYTES = 1024 * 1024;

export interface MemoryTransferProps {
  open: boolean;
  onClose: () => void;
  /** At least one memory was created: reload the list. */
  onImported: () => void;
}

/** Guess the format of a picked file from its name. */
export function formatFromFilename(name: string): TransferFormat {
  return /\.(md|markdown)$/i.test(name) ? 'markdown' : 'json';
}

/** Paste or pick an export and import it; the result lists skipped rows by their code. */
export function MemoryTransfer({ open, onClose, onImported }: MemoryTransferProps): ReactNode {
  const { t } = useI18n();
  const picker = useRef<HTMLInputElement | null>(null);
  const [format, setFormat] = useState<TransferFormat>('json');
  const [content, setContent] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  async function pickFile(file: File | undefined): Promise<void> {
    if (!file) return;
    setFormat(formatFromFilename(file.name));
    setContent(await file.text());
    setResult(null);
  }

  async function run(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const imported = await importAgentMemories(format, content);
      setResult(imported);
      if (imported.created > 0) onImported();
    } catch (cause) {
      setError(describeAgentFailure(t, cause));
    } finally {
      setBusy(false);
    }
  }

  const tooLarge = new Blob([content]).size > MAX_BYTES;
  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={busy}
      error={error}
      title={t('agent.memory.transferTitle')}
      description={t('agent.memory.transferDescription', { items: MAX_ITEMS })}
      footer={
        <>
          <Button size="sm" variant="secondary" onClick={onClose} disabled={busy}>
            {t('agent.memory.transferClose')}
          </Button>
          <Button
            size="sm"
            disabled={content.trim().length === 0 || tooLarge}
            loading={busy}
            loadingLabel={t('common.state.working')}
            onClick={() => void run()}
          >
            {t('agent.memory.transferRun')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t('agent.memory.transferFormat')}>
            <Select
              value={format}
              onChange={(event) => setFormat(event.target.value as TransferFormat)}
              options={[
                { value: 'json', label: t('agent.memory.transferFormatJson') },
                { value: 'markdown', label: t('agent.memory.transferFormatMarkdown') },
              ]}
            />
          </Field>
          <input
            ref={picker}
            type="file"
            accept=".json,.md,.markdown,application/json,text/markdown,text/plain"
            className="sr-only"
            tabIndex={-1}
            aria-label={t('agent.memory.transferPickFile')}
            onChange={(event) => void pickFile(event.target.files?.[0])}
          />
          <Button size="sm" variant="secondary" onClick={() => picker.current?.click()}>
            {t('agent.memory.transferPickFile')}
          </Button>
        </div>
        <Field label={t('agent.memory.transferContent')}>
          <Textarea
            rows={8}
            className="mono text-xs"
            value={content}
            onChange={(event) => {
              setContent(event.target.value);
              setResult(null);
            }}
          />
        </Field>
        {result ? (
          <div role="status" className="space-y-1 rounded-md border border-border bg-surface-2 p-3 text-xs">
            <p className="font-medium text-text">
              {t('agent.memory.transferResult', { created: result.created, skipped: result.skipped })}
            </p>
            <ul className="space-y-0.5 text-muted">
              {result.errors.slice(0, 10).map((entry) => (
                <li key={`${entry.index}-${entry.code}`}>
                  {t('agent.memory.transferRowError', { index: entry.index + 1, code: entry.code })}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
