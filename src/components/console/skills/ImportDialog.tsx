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
  cancelSkillImport,
  createMySkill,
  createSkillImport,
  getMySkill,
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
import { ApiError } from '@/components/console/api';
import {
  importStepOf,
  isImportSettled,
  parseMarkdownBlocks,
} from '@/components/console/skills/skills-view';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

/**
 * The polling rhythm: 1.5 s for the first ten tries, then 3 s and doubling, capped at 8 s.
 *
 * The budget is still 40 attempts, but a slow compile no longer takes two minutes to notice,
 * while a fast one is still polled often enough to feel immediate.
 */
const POLL_INTERVAL_MS = 1500;
const POLL_SLOW_INTERVAL_MS = 3000;
const POLL_MAX_INTERVAL_MS = 8000;
const POLL_FAST_TRIES = 10;
const POLL_LIMIT = 40;

/**
 * How long to wait before attempt `attempt` (1-based): 1.5 s x 10, then 3 s, 6 s, 8 s, 8 s...
 *
 * The doubling is what makes the cap a bound instead of a constant: the earlier
 * `Math.min(POLL_SLOW_INTERVAL_MS, POLL_MAX_INTERVAL_MS)` could never be anything but 3 s,
 * so `POLL_MAX_INTERVAL_MS` was unreachable.
 */
function pollDelay(attempt: number): number {
  if (attempt <= POLL_FAST_TRIES) return POLL_INTERVAL_MS;
  const doublings = attempt - POLL_FAST_TRIES - 1;
  return Math.min(POLL_SLOW_INTERVAL_MS * 2 ** doublings, POLL_MAX_INTERVAL_MS);
}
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
  /** Open the skill an applied job produced; the workbench then shows its drawer. */
  onOpen?: (skillId: string) => void;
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
export function ImportDialog({
  open,
  onClose,
  onImported,
  initialPane = 'upload',
  onOpen,
}: ImportDialogProps): ReactNode {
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
  /** `true` once the poll budget is spent: the job still runs, this window just stopped. */
  const [pollExpired, setPollExpired] = useState(false);
  /** The page was imported before, so `create` conflicts: offer the refresh instead (C-05). */
  const [conflicted, setConflicted] = useState(false);
  /** The skill this job produced was deleted: `refresh` then degrades to a create server-side. */
  const [appliedGone, setAppliedGone] = useState(false);
  const polls = useRef(0);
  const [isDragging, setIsDragging] = useState(false);

  const reset = useCallback(() => {
    setUploaded(null);
    setUploadName('');
    setUrl('');
    setJob(null);
    setProblem(null);
    setPollExpired(false);
    setConflicted(false);
    setAppliedGone(false);
    polls.current = 0;
    setIsDragging(false);
  }, []);

  // Opening from "import from web" must land on that pane, not on the last one used.
  useEffect(() => {
    if (open) setPane(initialPane);
  }, [open, initialPane]);

  /** The skill this job produced, when it has one: "refresh" is then the only verb. */
  const appliedId = job === null ? null : job.appliedSkillId;

  // "Applied" is only half the truth if the skill it points at is gone: one existing read
  // (GET /api/me/skills/{id}) answers it, and a 404 turns the refresh into a recreate.
  // Any other failure keeps the neutral state - this must never claim a skill was deleted.
  useEffect(() => {
    if (appliedId === null) {
      setAppliedGone(false);
      return;
    }
    let live = true;
    setAppliedGone(false);
    void getMySkill(appliedId).catch((error: unknown) => {
      if (live && error instanceof ApiError && error.status === 404) setAppliedGone(true);
    });
    return () => {
      live = false;
    };
  }, [appliedId]);

  // One job at a time: poll until it settles, the budget runs out, or the dialog closes.
  // Running out used to `return` silently, which left the step bar frozen on "Compile" with
  // no explanation and no way out (R2-06); it now says so and offers both ways forward.
  useEffect(() => {
    if (!open || job === null || isImportSettled(job.status)) return;
    if (polls.current >= POLL_LIMIT) {
      setPollExpired(true);
      return;
    }
    const timer = setTimeout(() => {
      polls.current += 1;
      getSkillImport(job.id)
        .then((next) => {
          setJob(next);
        })
        .catch((error: unknown) => {
          if (!isAbortError(error)) setProblem(describeSkillFailure(t, error));
        });
    }, pollDelay(polls.current + 1));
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

  /** Ask the server again right now: the job may well have finished while we stopped looking. */
  async function reloadJob(): Promise<void> {
    if (job === null) return;
    polls.current = 0;
    setPollExpired(false);
    setProblem(null);
    try {
      setJob(await getSkillImport(job.id));
    } catch (error) {
      if (!isAbortError(error)) setProblem(describeSkillFailure(t, error));
    }
  }

  /**
   * Cancel a job that is taking too long.
   *
   * The refund is conditional on the server side (`jobs.ts:refundIfReserved`), so the copy may
   * not promise one. A `SKILL_CONFLICT` means the job finished while the button was pressed -
   * that is not an error, it is the answer, and applying becomes possible.
   */
  async function cancelJob(): Promise<void> {
    if (job === null) return;
    setSaving(true);
    setProblem(null);
    try {
      await cancelSkillImport(job.id);
      setJob({ ...job, status: 'cancelled' });
      setPollExpired(false);
      toast.push({ title: t('skill.import.cancelled'), tone: 'success' });
    } catch (error) {
      if (isAbortError(error)) return;
      const finished = error instanceof ApiError && error.status === 409;
      if (!finished) {
        setProblem(describeSkillFailure(t, error));
        return;
      }
      toast.push({ title: t('skill.import.cancelTooLate'), tone: 'warning' });
      await reloadJob();
    } finally {
      setSaving(false);
    }
  }

  async function refreshApplied(): Promise<void> {
    if (job === null) return;
    setSaving(true);
    setProblem(null);
    try {
      await applySkillImport(job.id, { mode: 'refresh' });
      toast.push({ title: t('skill.import.saved'), tone: 'success' });
      onImported();
      setJob(await getSkillImport(job.id));
    } catch (error) {
      if (!isAbortError(error)) setProblem(describeSkillFailure(t, error));
    } finally {
      setSaving(false);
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
      if (isAbortError(error)) return;
      // A conflict here means "this page already produced a skill": the way out is the refresh
      // offered below, not a red sentence with no button next to it (R2-16 / C-05).
      if (error instanceof ApiError && error.status === 409) setConflicted(true);
      setProblem(describeSkillFailure(t, error));
    } finally {
      setSaving(false);
    }
  }

  // A job that was already applied has nothing left to create; "refresh" is the only verb.
  const canSave =
    (pane === 'upload' && uploaded !== null) ||
    (pane === 'web' &&
      appliedId === null &&
      job !== null &&
      job.status === 'succeeded' &&
      job.draft !== null);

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
      {pollExpired && job !== null && !isImportSettled(job.status) ? (
        <div className="space-y-2 rounded-md border border-warning/40 bg-[color:var(--warning-soft)] px-3 py-2">
          <p role="alert" className="text-xs leading-5 text-text">
            {t('skill.import.pollExpired')}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={saving}
              onClick={() => {
                void reloadJob();
              }}
            >
              {t('skill.import.reload')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={saving}
              onClick={() => {
                void cancelJob();
              }}
            >
              {t('skill.import.cancel')}
            </Button>
          </div>
        </div>
      ) : null}
      {conflicted && appliedId === null ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-warning/40 bg-[color:var(--warning-soft)] px-3 py-2">
          <p className="text-xs leading-5 text-text">{t('skill.import.alreadyImported')}</p>
          <Button
            size="sm"
            variant="secondary"
            loading={saving}
            disabled={saving}
            onClick={() => {
              setConflicted(false);
              void refreshApplied();
            }}
          >
            {t('skill.import.refresh')}
          </Button>
        </div>
      ) : null}
      {appliedId !== null ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-brand/40 bg-[color:var(--brand-soft)] px-3 py-2">
          <Badge tone={appliedGone ? 'warning' : 'success'}>
            {t(appliedGone ? 'skill.import.appliedGone' : 'skill.import.appliedBadge')}
          </Badge>
          {/* One verb for both cases: `refresh` on a deleted target creates a new row,
              so "create it again" is the same call with an honest label (R2 C-05). */}
          <Button
            size="sm"
            variant="secondary"
            loading={saving}
            disabled={saving}
            onClick={() => {
              void refreshApplied();
            }}
          >
            {t(appliedGone ? 'skill.import.recreate' : 'skill.import.refresh')}
          </Button>
          {onOpen === undefined || appliedGone ? null : (
            <Button
              size="sm"
              variant="ghost"
              disabled={saving}
              onClick={() => {
                onOpen(appliedId);
              }}
            >
              {t('skill.import.openApplied')}
            </Button>
          )}
        </div>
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
