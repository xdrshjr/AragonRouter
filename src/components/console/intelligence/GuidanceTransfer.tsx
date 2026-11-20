'use client';

import { Download, Upload } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { exportGuidance, importGuidance } from '@/components/console/api';
import {
  IMPORT_REJECT_KEYS,
  PACK_PROBLEM_KEYS,
} from '@/components/console/intelligence/intelligence-copy';
import {
  GUIDANCE_LIMITS,
  type GuidanceImportOutcome,
} from '@/components/console/intelligence/guidance-types';
import { previewGuidancePack } from '@/components/console/intelligence/guidance-view';
import {
  describeFailure,
  useIntelligenceToasts,
} from '@/components/console/intelligence/use-intelligence-toast';
import { saveBlob } from '@/components/console/providers/use-csv-export';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { useI18n } from '@/i18n/LocaleProvider';

export interface GuidanceTransferProps {
  /** At least one draft was created: the list is stale and should show drafts. */
  onImported: () => void;
}

export function ImportSummary({ result }: { result: GuidanceImportOutcome }): ReactNode {
  const { t } = useI18n();
  return (
    <div className="space-y-2" data-import-result="true">
      <p className="text-sm text-text">
        {t('intelligence.guidance.importDone', {
          created: result.created,
          duplicate: result.duplicate,
          rejected: result.rejected.length,
        })}
      </p>
      {result.created > 0 ? (
        <p role="note" className="text-xs leading-5 text-warning">
          {t('intelligence.guidance.importedHint')}
        </p>
      ) : null}
      {result.rejected.length > 0 ? (
        <ul className="space-y-0.5 text-xs text-muted">
          {result.rejected.map((entry) => (
            <li key={entry.index}>
              {t('intelligence.guidance.rejectedLine', {
                index: entry.index + 1,
                reason: t(IMPORT_REJECT_KEYS[entry.reason]),
              })}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** Export the pack as a file, or import one: every entry arrives as a disabled draft. */
export function GuidanceTransfer({ onImported }: GuidanceTransferProps): ReactNode {
  const { t } = useI18n();
  const toasts = useIntelligenceToasts();
  const picker = useRef<HTMLInputElement | null>(null);
  const [open, setOpen] = useState(false);
  const [content, setContent] = useState('');
  const [exporting, setExporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<GuidanceImportOutcome | null>(null);
  const preview = previewGuidancePack(content);
  const problemKey = !preview.ok ? PACK_PROBLEM_KEYS[preview.problem] : null;

  async function download(): Promise<void> {
    setExporting(true);
    try {
      const file = await exportGuidance();
      saveBlob(file.blob, file.filename ?? 'aragon-guidance.json');
      toasts.success('intelligence.guidance.exported');
    } catch (cause) {
      toasts.failure(cause, 'intelligence.guidance.exportFailed');
    } finally {
      setExporting(false);
    }
  }

  async function run(): Promise<void> {
    if (!preview.ok) return;
    setBusy(true);
    setError(null);
    try {
      const outcome = await importGuidance(preview.pack);
      setResult(outcome);
      if (outcome.created > 0) onImported();
    } catch (cause) {
      setError(describeFailure(t, cause) || t('intelligence.guidance.importFailed'));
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

  return (
    <>
      <Button size="sm" variant="secondary" leftIcon={<Upload size={14} aria-hidden="true" />} onClick={() => { setOpen(true); }}>
        {t('intelligence.guidance.import')}
      </Button>
      <Button
        size="sm"
        variant="secondary"
        leftIcon={<Download size={14} aria-hidden="true" />}
        loading={exporting}
        loadingLabel={t('common.state.working')}
        onClick={() => { void download(); }}
      >
        {t('intelligence.guidance.export')}
      </Button>
      <Modal
        open={open}
        onClose={close}
        busy={busy}
        error={error}
        title={t('intelligence.guidance.importTitle')}
        description={t('intelligence.guidance.importDescription', { items: GUIDANCE_LIMITS.importMaxItems })}
        footer={
          <>
            <Button size="sm" variant="secondary" onClick={close} disabled={busy}>
              {t('intelligence.guidance.importClose')}
            </Button>
            <Button
              size="sm"
              disabled={!preview.ok || preview.count === 0 || result !== null}
              loading={busy}
              loadingLabel={t('common.state.working')}
              onClick={() => { void run(); }}
            >
              {t('intelligence.guidance.importRun')}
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
            aria-label={t('intelligence.guidance.importPick')}
            onChange={(event) => {
              void event.target.files?.[0]?.text().then((text) => {
                setContent(text);
                setResult(null);
              });
            }}
          />
          <Button size="sm" variant="secondary" onClick={() => { picker.current?.click(); }}>
            {t('intelligence.guidance.importPick')}
          </Button>
          {problemKey ? (
            <p role="alert" className="text-xs text-danger">
              {t(problemKey, { items: GUIDANCE_LIMITS.importMaxItems })}
            </p>
          ) : null}
          {preview.ok ? (
            <p className="text-sm text-text" data-import-preview="true">
              {t('intelligence.guidance.importPreview', { count: preview.count })}
            </p>
          ) : null}
          {result ? <ImportSummary result={result} /> : null}
        </div>
      </Modal>
    </>
  );
}
