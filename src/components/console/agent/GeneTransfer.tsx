'use client';

import { useRef, useState, type ReactNode } from 'react';
import { Download, Upload } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Field, Textarea } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import {
  exportAgentGenes,
  importAgentGenes,
  type GeneImportOutcome,
} from '@/components/console/api';
import { describeAgentFailure } from '@/components/console/agent/agent-copy';
import { useFailureToast } from '@/components/console/agent/use-agent-query';
import { notifyAgentInboxChanged } from '@/components/console/me/use-agent-inbox-count';
import { saveBlob } from '@/components/console/providers/use-csv-export';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

/** Per-import ceilings of the contract (spec P2-13). */
export const GENE_PACK_MAX_GENES = 50;
export const GENE_PACK_MAX_BYTES = 512 * 1024;
const PACK_FORMAT = 'aragon-genes';
const PREVIEW_NAMES = 3;

export type PackProblem = 'empty' | 'not_json' | 'not_pack' | 'too_many' | 'too_large';

export type PackPreview =
  | { ok: true; count: number; names: string[]; pack: unknown }
  | { ok: false; problem: PackProblem };

function nameOf(entry: unknown): string {
  const record = typeof entry === 'object' && entry !== null ? entry : null;
  const name = (record as { name?: unknown } | null)?.name;
  return typeof name === 'string' && name.trim().length > 0 ? name.trim().slice(0, 60) : '?';
}

/** Read what the user is about to import, without sending anything. */
export function previewGenePack(content: string): PackPreview {
  if (content.trim().length === 0) return { ok: false, problem: 'empty' };
  if (new Blob([content]).size > GENE_PACK_MAX_BYTES) return { ok: false, problem: 'too_large' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return { ok: false, problem: 'not_json' };
  }
  const isObject = typeof parsed === 'object' && parsed !== null;
  const record = isObject ? (parsed as Record<string, unknown>) : null;
  if (!record || record.format !== PACK_FORMAT || !Array.isArray(record.genes)) {
    return { ok: false, problem: 'not_pack' };
  }
  if (record.genes.length > GENE_PACK_MAX_GENES) return { ok: false, problem: 'too_many' };
  const names = record.genes.slice(0, PREVIEW_NAMES).map(nameOf);
  return { ok: true, count: record.genes.length, names, pack: parsed };
}

const PROBLEM_KEYS: Record<PackProblem, MessageKey | null> = {
  empty: null,
  not_json: 'agent.genes.transferNotJson',
  not_pack: 'agent.genes.transferNotPack',
  too_many: 'agent.genes.transferTooMany',
  too_large: 'agent.genes.transferTooLarge',
};

const REASON_KEYS: Record<string, MessageKey> = {
  invalid: 'agent.genes.transferReasonInvalid',
  secret: 'agent.genes.transferReasonSecret',
  inbox_full: 'agent.genes.transferReasonInboxFull',
};

export interface GeneTransferProps {
  /** At least one gene reached the inbox: counters are stale. */
  onImported: () => void;
  onOpenInbox: () => void;
}

/** Export the published genes as a pack, or import one: everything lands in the inbox. */
export function GeneTransfer({ onImported, onOpenInbox }: GeneTransferProps): ReactNode {
  const { t } = useI18n();
  const toast = useToast();
  const reportFailure = useFailureToast();
  const picker = useRef<HTMLInputElement | null>(null);
  const [open, setOpen] = useState(false);
  const [content, setContent] = useState('');
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<GeneImportOutcome | null>(null);
  const preview = previewGenePack(content);

  async function download(): Promise<void> {
    setExporting(true);
    try {
      const file = await exportAgentGenes();
      saveBlob(file.blob, file.filename ?? 'aragon-genes.json');
      toast.push({ title: t('agent.genes.exported'), tone: 'success' });
    } catch (cause) {
      reportFailure(cause);
    } finally {
      setExporting(false);
    }
  }

  async function run(): Promise<void> {
    if (!preview.ok) return;
    setBusy(true);
    setError(null);
    try {
      const imported = await importAgentGenes(preview.pack);
      setResult(imported);
      if (imported.created > 0) {
        onImported();
        notifyAgentInboxChanged();
      }
    } catch (cause) {
      setError(describeAgentFailure(t, cause));
    } finally {
      setBusy(false);
    }
  }

  function close(): void {
    setOpen(false);
    setContent('');
    setResult(null);
    setError(null);
  }

  const problemKey = !preview.ok ? PROBLEM_KEYS[preview.problem] : null;
  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        leftIcon={<Upload size={14} aria-hidden="true" />}
        onClick={() => setOpen(true)}
      >
        {t('agent.genes.import')}
      </Button>
      <Button
        size="sm"
        variant="secondary"
        leftIcon={<Download size={14} aria-hidden="true" />}
        loading={exporting}
        loadingLabel={t('common.state.working')}
        onClick={() => void download()}
      >
        {t('agent.genes.export')}
      </Button>
      <Modal
        open={open}
        onClose={close}
        busy={busy}
        error={error}
        title={t('agent.genes.transferTitle')}
        description={t('agent.genes.transferDescription', { genes: GENE_PACK_MAX_GENES })}
        footer={
          <>
            <Button size="sm" variant="secondary" onClick={close} disabled={busy}>
              {t('agent.genes.transferClose')}
            </Button>
            <Button
              size="sm"
              disabled={!preview.ok || preview.count === 0 || result !== null}
              loading={busy}
              loadingLabel={t('common.state.working')}
              onClick={() => void run()}
            >
              {t('agent.genes.transferRun')}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <input
            ref={picker}
            type="file"
            accept=".json,application/json"
            className="sr-only"
            tabIndex={-1}
            aria-label={t('agent.genes.transferPick')}
            onChange={(event) => {
              void event.target.files?.[0]?.text().then((text) => {
                setContent(text);
                setResult(null);
              });
            }}
          />
          <Button size="sm" variant="secondary" onClick={() => picker.current?.click()}>
            {t('agent.genes.transferPick')}
          </Button>
          <Field label={t('agent.genes.transferContent')}>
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
          <p
            role="status"
            aria-live="polite"
            className={preview.ok ? 'text-xs text-muted' : 'text-xs text-[color:var(--danger-text)]'}
          >
            {preview.ok
              ? preview.count === 0
                ? t('agent.genes.transferPreviewEmpty')
                : t('agent.genes.transferPreview', { count: preview.count, names: preview.names.join(', ') })
              : problemKey
                ? t(problemKey, { genes: GENE_PACK_MAX_GENES })
                : ''}
          </p>
          {result ? (
            <div role="status" className="space-y-2 rounded-md border border-border bg-surface-2 p-3 text-xs">
              <p className="font-medium text-text">
                {t('agent.genes.transferResult', {
                  created: result.created,
                  duplicate: result.duplicate,
                  rejected: result.rejected.length,
                })}
              </p>
              <ul className="space-y-0.5 text-muted">
                {result.rejected.slice(0, 10).map((entry) => (
                  <li key={`${entry.index}-${entry.reason}`}>
                    {t(REASON_KEYS[entry.reason] ?? 'agent.genes.transferReasonInvalid', {
                      index: entry.index + 1,
                    })}
                  </li>
                ))}
              </ul>
              {result.created > 0 ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    close();
                    onOpenInbox();
                  }}
                >
                  {t('agent.genes.transferToInbox')}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </Modal>
    </>
  );
}
