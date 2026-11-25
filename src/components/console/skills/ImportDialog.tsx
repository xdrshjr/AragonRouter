'use client';

import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { Upload } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Spinner } from '@/components/ui/Spinner';
import { Tabs } from '@/components/ui/Tabs';
import { useToast } from '@/components/ui/Toast';
import {
  applySkillImport,
  createMySkill,
  createSkillImport,
  getSkillImport,
  isAbortError,
  uploadSkillFile,
  type SkillDraftView,
  type SkillImportView,
  type SkillUploadView,
} from '@/components/console/api';
import {
  describeSkillFailure,
  importErrorLabel,
} from '@/components/console/skills/skills-copy';
import {
  importStepOf,
  isImportSettled,
  parseMarkdownBlocks,
} from '@/components/console/skills/skills-view';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

/** The polling rhythm the spec fixes: every 1.5 s, at most 40 times (one minute). */
const POLL_INTERVAL_MS = 1500;
const POLL_LIMIT = 40;
/** Largest accepted `SKILL.md` (`SKILL_LIMITS.uploadBytesMax`). */
const UPLOAD_BYTES_MAX = 65536;

const STEP_KEYS: readonly MessageKey[] = [
  'skill.import.stepFetch',
  'skill.import.stepExtract',
  'skill.import.stepCompile',
  'skill.import.stepValidate',
];

type Pane = 'upload' | 'web';

export interface ImportDialogProps {
  open: boolean;
  onClose: () => void;
  /** Called after a draft was stored, so the list can reload. */
  onImported: () => void;
  /** Which pane opens first: the empty state has one button per pane. */
  initialPane?: 'upload' | 'web';
}

/** The parsed draft, as both panes preview it before anything is stored. */
function DraftPreview({
  draft,
  warnings,
}: {
  draft: SkillDraftView;
  warnings: readonly string[];
}): ReactNode {
  const { t } = useI18n();
  const blocks = parseMarkdownBlocks(draft.body).slice(0, 6);
  return (
    <div className="space-y-2 rounded-md border border-border bg-surface-2 px-3 py-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge mono>{draft.slug}</Badge>
        <span className="truncate text-sm font-medium text-text">{draft.name}</span>
        {draft.license !== null ? <Badge>{draft.license}</Badge> : null}
        {draft.tags.map((tag) => (
          <Badge key={tag}>{tag}</Badge>
        ))}
      </div>
      {draft.description.length > 0 ? (
        <p className="text-xs leading-5 text-muted">{draft.description}</p>
      ) : null}
      {draft.whenToUse.length > 0 ? (
        <p className="text-xs leading-5 text-text">{draft.whenToUse}</p>
      ) : null}
      <div className="max-h-40 space-y-1 overflow-y-auto rounded border border-border bg-surface px-2 py-1.5">
        {blocks.map((block, index) => (
          <p
            key={index}
            className={
              block.kind === 'heading'
                ? 'text-xs font-semibold text-text'
                : 'text-[11px] leading-4 text-muted'
            }
          >
            {block.kind === 'list' ? block.items.join(' · ') : block.text}
          </p>
        ))}
      </div>
      {warnings.length > 0 ? (
        <div>
          <p className="label-caps">{t('skill.import.warnings')}</p>
          <ul className="list-disc space-y-0.5 pl-4 text-[11px] leading-4 text-muted">
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** The four steps of a web import, with the job's own status deciding the highlight. */
function StepBar({ status }: { status: string }): ReactNode {
  const { t } = useI18n();
  const at = importStepOf(status);
  return (
    <ol className="flex flex-wrap items-center gap-1.5">
      {STEP_KEYS.map((key, index) => {
        const done = at >= STEP_KEYS.length || (at >= 0 && index < at);
        const current = at === index;
        return (
          <li key={key} className="flex items-center gap-1.5">
            {index > 0 ? <span aria-hidden="true" className="text-muted">→</span> : null}
            <Badge tone={done ? 'success' : current ? 'brand' : 'neutral'} dot={current}>
              {t(key)}
            </Badge>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * The two ways into the library: a `SKILL.md` from disk, or a page on the web.
 *
 * Both panes parse first and store second - the draft is shown with its warnings, and the
 * only button that writes anything is the last one. The web pane says plainly what it does
 * with the page: its text goes to the configured fast-model provider once, and the result is
 * a snapshot that never refreshes by itself.
 */
export function ImportDialog({ open, onClose, onImported, initialPane = 'upload' }: ImportDialogProps): ReactNode {
  const { t } = useI18n();
  const toast = useToast();
  const [pane, setPane] = useState<Pane>(initialPane);
  const [uploaded, setUploaded] = useState<SkillUploadView | null>(null);
  const [uploadName, setUploadName] = useState<string>('');
  const [uploading, setUploading] = useState(false);
  const [url, setUrl] = useState('');
  const [job, setJob] = useState<SkillImportView | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const polls = useRef(0);
  const [isDragging, setIsDragging] = useState(false);

  const reset = useCallback(() => {
    setUploaded(null);
    setUploadName('');
    setUrl('');
    setJob(null);
    setProblem(null);
    polls.current = 0;
    setIsDragging(false);
  }, []);

  // Opening from "import from web" must land on that pane, not on the last one used.
  useEffect(() => {
    if (open) setPane(initialPane);
  }, [open, initialPane]);

  // One job at a time: poll until it settles, the budget runs out, or the dialog closes.
  useEffect(() => {
    if (!open || job === null || isImportSettled(job.status)) return;
    if (polls.current >= POLL_LIMIT) return;
    const timer = setTimeout(() => {
      polls.current += 1;
      getSkillImport(job.id)
        .then((next) => {
          setJob(next);
        })
        .catch((error: unknown) => {
          if (!isAbortError(error)) setProblem(describeSkillFailure(t, error));
        });
    }, POLL_INTERVAL_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [open, job, t]);

  async function readFile(file: File | undefined): Promise<void> {
    if (!file) return;
    if (file.size > UPLOAD_BYTES_MAX) {
      setProblem(t('skill.import.tooLarge'));
      return;
    }
    setUploading(true);
    setProblem(null);
    setUploaded(null);
    setUploadName(file.name);
    try {
      const content = await file.text();
      setUploaded(await uploadSkillFile(file.name, content));
    } catch (error) {
      if (!isAbortError(error)) setProblem(describeSkillFailure(t, error));
    } finally {
      setUploading(false);
    }
  }

  function onDrop(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    setIsDragging(false);
    void readFile(event.dataTransfer.files[0]);
  }

  async function startImport(): Promise<void> {
    const trimmed = url.trim();
    if (!/^https?:\/\//i.test(trimmed)) {
      setProblem(t('skill.import.urlInvalid'));
      return;
    }
    setProblem(null);
    polls.current = 0;
    try {
      setJob(await createSkillImport(trimmed));
    } catch (error) {
      if (!isAbortError(error)) setProblem(describeSkillFailure(t, error));
    }
  }

  async function saveDraft(): Promise<void> {
    setSaving(true);
    setProblem(null);
    try {
      if (pane === 'upload' && uploaded !== null) {
        const draft = uploaded.draft;
        await createMySkill({
          slug: draft.slug,
          name: draft.name,
          description: draft.description,
          whenToUse: draft.whenToUse,
          body: draft.body,
          license: draft.license,
          tags: draft.tags,
          source: 'upload',
        });
      } else if (pane === 'web' && job !== null && job.draft !== null) {
        await applySkillImport(job.id, { slug: job.draft.slug, name: job.draft.name });
      } else {
        return;
      }
      toast.push({ title: t('skill.import.saved'), tone: 'success' });
      onImported();
      reset();
      onClose();
    } catch (error) {
      if (!isAbortError(error)) setProblem(describeSkillFailure(t, error));
    } finally {
      setSaving(false);
    }
  }

  const canSave =
    (pane === 'upload' && uploaded !== null) ||
    (pane === 'web' && job !== null && job.status === 'succeeded' && job.draft !== null);

  const uploadBody = (
    <div className="space-y-3">
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => {
          setIsDragging(false);
        }}
        onDrop={onDrop}
        className={
          'flex flex-col items-center justify-center gap-1.5 rounded-md border border-dashed px-4 py-6 text-center ' +
          (isDragging ? 'border-brand bg-[color:var(--brand-soft)]' : 'border-border bg-surface-2')
        }
      >
        <Upload size={18} aria-hidden="true" className="text-muted" />
        <p className="text-xs leading-5 text-text">{t('skill.import.dropTitle')}</p>
        <p className="text-[11px] leading-4 text-muted">{t('skill.import.dropHint')}</p>
        <label className="mt-1 inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-brand">
          {t('skill.import.choose')}
          <input
            type="file"
            accept=".md,.txt,text/markdown,text/plain"
            className="sr-only"
            aria-label={t('skill.import.chooseAria')}
            onChange={(event) => {
              void readFile(event.target.files?.[0]);
            }}
          />
        </label>
        {uploading ? <Spinner size={14} /> : null}
        {uploadName.length > 0 ? (
          <p className="mono truncate text-[11px] text-muted">{uploadName}</p>
        ) : null}
      </div>
      {uploaded !== null ? <DraftPreview draft={uploaded.draft} warnings={uploaded.warnings} /> : null}
    </div>
  );

  const webBody = (
    <div className="space-y-3">
      <p className="rounded-md border border-border bg-surface-2 px-3 py-2 text-[11px] leading-4 text-muted">
        {t('skill.import.privacy')}
      </p>
      <Field label={t('skill.import.url')} hint={t('skill.import.urlHint')}>
        <Input
          value={url}
          mono
          placeholder={t('skill.import.urlPlaceholder')}
          disabled={job !== null && !isImportSettled(job.status)}
          onChange={(event) => {
            setUrl(event.target.value);
          }}
        />
      </Field>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          {job !== null ? <StepBar status={job.status} /> : null}
        </div>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            void startImport();
          }}
          disabled={url.trim().length === 0}
        >
          {t('skill.import.start')}
        </Button>
      </div>
      {job !== null && job.status === 'failed' ? (
        <p role="alert" className="text-xs leading-5 text-danger">
          {importErrorLabel(t, job.errorCode)}
          {job.errorMessage !== null ? ` — ${job.errorMessage}` : ''}
        </p>
      ) : null}
      {job !== null && job.status === 'failed' ? (
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            void startImport();
          }}
        >
          {t('skill.import.retry')}
        </Button>
      ) : null}
      {job !== null && job.draft !== null ? (
        <DraftPreview draft={job.draft} warnings={[]} />
      ) : null}
    </div>
  );

  return (
    <Modal
      open={open}
      onClose={() => {
        reset();
        onClose();
      }}
      size="lg"
      title={t('skill.import.title')}
      description={t('skill.import.description')}
      error={problem}
      busy={saving}
      footer={
        <>
          <Button
            variant="secondary"
            size="sm"
            disabled={saving}
            onClick={() => {
              reset();
              onClose();
            }}
          >
            {t('skill.action.cancel')}
          </Button>
          <Button
            variant="primary"
            size="sm"
            loading={saving}
            disabled={!canSave}
            onClick={() => {
              void saveDraft();
            }}
          >
            {t('skill.import.saveDraft')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Tabs
          size="sm"
          label={t('skill.import.paneLabel')}
          value={pane}
          onChange={setPane}
          items={[
            { value: 'upload', label: t('skill.import.paneUpload') },
            { value: 'web', label: t('skill.import.paneWeb') },
          ]}
        />
        {pane === 'upload' ? uploadBody : webBody}
      </div>
    </Modal>
  );
}
