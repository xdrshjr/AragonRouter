'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Download, Loader2, Plus, Search, Upload } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ErrorState } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { LoadingBlock } from '@/components/ui/Spinner';
import { Tabs } from '@/components/ui/Tabs';
import { useToast } from '@/components/ui/Toast';
import {
  createAdminSkill,
  deleteAdminSkill,
  exportAdminSkills,
  importAdminSkills,
  getAdminSkill,
  isAbortError,
  listAdminSkills,
  setAdminSkillEnabled,
  setAdminSkillPinned,
  setAdminSkillState,
  updateAdminSkill,
  type SkillAdminRow,
  type SkillDetail,
  type SkillRow,
} from '@/components/console/api';
import { saveBlob } from '@/components/console/providers/use-csv-export';
import { useSkillQuery } from '@/components/console/skills/use-skill-query';
import { DeleteSkillDialog } from '@/components/console/skills/DeleteSkillDialog';
import { ShareDialog } from '@/components/console/skills/ShareDialog';
import { SkillDrawer } from '@/components/console/skills/SkillDrawer';
import { SkillEditorDialog } from '@/components/console/skills/SkillEditorDialog';
import type { SkillFormValue } from '@/components/console/skills/SkillEditor';
import { SkillList } from '@/components/console/skills/SkillList';
import {
  describeSkillFailure,
  SKILL_STATUS_FILTER_KEYS,
  skillFailureField,
} from '@/components/console/skills/skills-copy';
import {
  filterSkills,
  sortSkills,
  SKILL_STATUS_FILTERS,
  type SkillStatusFilter,
  type SkillTabId,
  type SkillView,
} from '@/components/console/skills/skills-view';
import { useDebouncedValue } from '@/components/console/agent/use-agent-query';
import { useI18n } from '@/i18n/LocaleProvider';

const PAGE_LIMIT = 100;
const EMPTY_FORM: SkillFormValue = {
  slug: '',
  name: '',
  description: '',
  whenToUse: '',
  body: '',
  tags: '',
};

const SCOPE_CHOICES = ['platform', 'user', 'all'] as const;

/** The editor's starting form: a detail, never a list row (the list DTO has no body, R2-01). */
function formOf(skill: SkillDetail): SkillFormValue {
  return {
    slug: skill.slug,
    name: skill.name,
    description: skill.description,
    whenToUse: skill.when,
    body: skill.body,
    tags: skill.tags.join(', '),
  };
}

export interface LibraryTabProps {
  /** `retrieveTopK` from the settings view, repeated in the pinned hint. */
  topK: number;
  /** Another tab asked for one skill's drawer, and for the section it should open on. */
  openRequest?: { skillId: string; tab: SkillTabId; nonce: number } | null;
  /** Called once a request is consumed, so a later re-render cannot reopen a closed drawer. */
  onRequestHandled?: () => void;
}

/**
 * The platform library: every row an administrator may manage, with the owner filter, bulk
 * enable/disable and the pack export/import that moves a library between deployments.
 *
 * The editor and the drawer are the same components the member workbench uses, parameterised
 * by `scope`, so a platform row cannot grow a second, subtly different editing behaviour.
 */
export function LibraryTab({
  topK,
  openRequest = null,
  onRequestHandled,
}: LibraryTabProps): ReactNode {
  const { t } = useI18n();
  const toast = useToast();
  const [scope, setScope] = useState<(typeof SCOPE_CHOICES)[number]>('platform');
  const [status, setStatus] = useState<SkillStatusFilter>('all');
  const [q, setQ] = useState('');
  const [owner, setOwner] = useState('');
  const [view, setView] = useState<SkillView>('table');
  const [nonce, setNonce] = useState(0);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [rowBusy, setRowBusy] = useState<ReadonlySet<string>>(new Set());
  // Two error channels (R2-11): a row or bulk action fails behind the page, a save fails
  // inside the editor dialog.
  const [pageProblem, setPageProblem] = useState<string | null>(null);
  const [editorProblem, setEditorProblem] = useState<string | null>(null);
  const [editorField, setEditorField] = useState<string | null>(null);
  const editRequest = useRef(0);
  // Pagination (R2-05): this library holds up to 300 platform rows plus every member row,
  // and it used to render page one only - rows past 100 did not exist to an administrator.
  const [extra, setExtra] = useState<{ rows: SkillAdminRow[]; cursor: string | null; fetched: boolean }>({
    rows: [],
    cursor: null,
    fetched: false,
  });
  const [loadingMore, setLoadingMore] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  // Which section of the drawer to show: a request from another tab names it (spec E §8.2),
  // and every ordinary row click resets it to the overview.
  const [drawerTab, setDrawerTab] = useState<SkillTabId>('overview');
  const [editing, setEditing] = useState<{ mode: 'create' | 'edit'; id: string | null; form: SkillFormValue } | null>(null);
  const [shareSkill, setShareSkill] = useState<SkillRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SkillRow | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  // The box updates instantly; the request waits for the typing to stop (siblings do the same).
  const debouncedQ = useDebouncedValue(q, 300);
  const list = useSkillQuery(
    (signal) =>
      listAdminSkills(
        {
          scope: scope === 'all' ? undefined : scope,
          owner: scope === 'user' && owner.trim().length > 0 ? owner.trim() : undefined,
          status: status === 'all' ? undefined : status,
          q,
          limit: PAGE_LIMIT,
        },
        signal,
      ),
    [scope, owner, status, debouncedQ, nonce],
  );

  const loadedRows = useMemo(
    () => [...(list.data?.data ?? []), ...extra.rows],
    [list.data, extra.rows],
  );
  // Once a page has been appended, its cursor is the only truth: `null` there means the end.
  const nextCursor = extra.fetched ? extra.cursor : list.data?.nextCursor ?? null;

  // A new filter, search or reload invalidates the appended pages; otherwise page two of the
  // previous filter would be mixed into the new list.
  useEffect(() => {
    setExtra({ rows: [], cursor: null, fetched: false });
  }, [scope, owner, status, debouncedQ, nonce]);

  const rows = useMemo(() => {
    const filtered = filterSkills(loadedRows, { status: 'all', source: 'all', q });
    return sortSkills(filtered, 'updated');
  }, [loadedRows, q]);

  const reload = (): void => {
    setNonce((value) => value + 1);
  };

  // A request from another tab (the efficacy table) opens that skill's drawer on the section
  // it asked for. It is consumed immediately: the panel clears it, so nothing reopens later.
  useEffect(() => {
    if (openRequest === null) return;
    setDrawerTab(openRequest.tab);
    setOpenId(openRequest.skillId);
    onRequestHandled?.();
  }, [openRequest, onRequestHandled]);

  /**
   * One row mutation: the id is busy until it settles (no double submit), a failure is shown,
   * and the list is reloaded either way - on failure the switch on screen is the wrong truth.
   */
  async function withRow(skill: SkillRow, action: () => Promise<unknown>, done: string): Promise<void> {
    if (rowBusy.has(skill.id)) return;
    setRowBusy((current) => new Set(current).add(skill.id));
    setPageProblem(null);
    try {
      await action();
      toast.push({ title: done, tone: 'success' });
    } catch (error) {
      if (!isAbortError(error)) setPageProblem(describeSkillFailure(t, error));
    } finally {
      setRowBusy((current) => {
        const next = new Set(current);
        next.delete(skill.id);
        return next;
      });
      reload();
    }
  }

  /** Append the page after the one on screen; the response appends, it never replaces. */
  async function loadMore(): Promise<void> {
    if (nextCursor === null || loadingMore) return;
    setLoadingMore(true);
    setPageProblem(null);
    try {
      const page = await listAdminSkills({
        scope: scope === 'all' ? undefined : scope,
        owner: scope === 'user' && owner.trim().length > 0 ? owner.trim() : undefined,
        status: status === 'all' ? undefined : status,
        q,
        limit: PAGE_LIMIT,
        cursor: nextCursor,
      });
      setExtra((current) => ({
        rows: [...current.rows, ...page.data],
        cursor: page.nextCursor,
        fetched: true,
      }));
    } catch (error) {
      if (!isAbortError(error)) setPageProblem(describeSkillFailure(t, error));
    } finally {
      setLoadingMore(false);
    }
  }

  function toggleSelection(id: string, checked: boolean): void {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  /**
   * Bulk enable/disable, reported honestly.
   *
   * The old loop awaited one call after another and stopped at the first failure, while the
   * toast still claimed every row was updated (R2-12). `allSettled` keeps going, the toast
   * splits the result, and the rows that failed stay selected so they can be retried.
   */
  async function bulk(enable: boolean): Promise<void> {
    const ids = [...selected];
    if (ids.length === 0) return;
    setBusy(true);
    setPageProblem(null);
    try {
      const results = await Promise.allSettled(ids.map((id) => setAdminSkillEnabled(id, enable)));
      const failed = ids.filter((_, index) => results[index]?.status === 'rejected');
      const ok = ids.length - failed.length;
      // Only the rows that failed stay selected, so a retry means one click, not a re-tick.
      setSelected(new Set(failed));
      reload();
      if (failed.length === 0) {
        toast.push({ title: t('skill.toast.bulkDone', { count: ok }), tone: 'success' });
        return;
      }
      toast.push({
        title: t('skill.toast.bulkPartial', { ok, failed: failed.length }),
        tone: 'warning',
      });
      const first = results.find((result) => result.status === 'rejected');
      setPageProblem(
        first !== undefined && first.status === 'rejected'
          ? describeSkillFailure(t, first.reason)
          : null,
      );
    } finally {
      setBusy(false);
    }
  }

  /** Ask for the row's detail, then open the editor with a complete body (R2-01). */
  async function openEditorFromDetail(id: string): Promise<void> {
    const ticket = ++editRequest.current;
    setRowBusy((current) => new Set(current).add(id));
    setPageProblem(null);
    try {
      const detail = await getAdminSkill(id);
      if (ticket !== editRequest.current) return;
      setEditing({ mode: 'edit', id, form: formOf(detail) });
    } catch (error) {
      if (!isAbortError(error) && ticket === editRequest.current) {
        setPageProblem(describeSkillFailure(t, error));
      }
    } finally {
      setRowBusy((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
    }
  }

  async function exportPack(): Promise<void> {
    setBusy(true);
    setPageProblem(null);
    try {
      const { blob, filename } = await exportAdminSkills([...selected]);
      saveBlob(blob, filename ?? 'aragon-skills.json');
      toast.push({ title: t('skill.toast.exported'), tone: 'success' });
    } catch (error) {
      if (!isAbortError(error)) setPageProblem(describeSkillFailure(t, error));
    } finally {
      setBusy(false);
    }
  }

  async function importPack(file: File | undefined): Promise<void> {
    if (!file) return;
    setBusy(true);
    setPageProblem(null);
    try {
      const pack: unknown = JSON.parse(await file.text());
      const outcome = await importAdminSkills(pack);
      reload();
      toast.push({
        title: t('skill.toast.imported', { created: outcome.created.length, skipped: outcome.skipped.length }),
        tone: outcome.skipped.length > 0 ? 'warning' : 'success',
      });
    } catch (error) {
      setPageProblem(error instanceof SyntaxError ? t('skill.admin.library.badPack') : describeSkillFailure(t, error));
    } finally {
      setBusy(false);
    }
  }

  async function saveForm(form: SkillFormValue, tags: string[]): Promise<boolean> {
    const input = {
      slug: form.slug,
      name: form.name,
      description: form.description,
      whenToUse: form.whenToUse,
      body: form.body,
      tags,
    };
    setEditorProblem(null);
    setEditorField(null);
    try {
      if (editing !== null && editing.mode === 'edit' && editing.id !== null) {
        await updateAdminSkill(editing.id, input);
        toast.push({ title: t('skill.toast.saved'), tone: 'success' });
      } else {
        await createAdminSkill(input);
        toast.push({ title: t('skill.toast.created'), tone: 'success' });
      }
      reload();
      return true;
    } catch (error) {
      if (!isAbortError(error)) {
        setEditorProblem(describeSkillFailure(t, error));
        setEditorField(skillFailureField(error));
      }
      return false;
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-[12rem] flex-1">
          <Input
            type="search"
            value={q}
            leading={<Search size={14} aria-hidden="true" />}
            placeholder={t('skill.toolbar.searchPlaceholder')}
            aria-label={t('skill.admin.library.searchAria')}
            onChange={(event) => {
              setQ(event.target.value);
            }}
          />
        </div>
        <div className="w-32">
          <Select
            aria-label={t('skill.admin.library.scopeAria')}
            value={scope}
            options={SCOPE_CHOICES.map((value) => ({
              value,
              label: t(value === 'platform' ? 'skill.admin.library.scopePlatform'
                : value === 'user' ? 'skill.admin.library.scopeUser'
                  : 'skill.admin.library.scopeAll'),
            }))}
            onChange={(event) => {
              setScope(event.target.value as (typeof SCOPE_CHOICES)[number]);
            }}
          />
        </div>
        {scope === 'user' ? (
          <div className="w-40">
            <Input
              value={owner}
              mono
              placeholder={t('skill.admin.library.ownerPlaceholder')}
              aria-label={t('skill.admin.library.ownerAria')}
              onChange={(event) => {
                setOwner(event.target.value);
              }}
            />
          </div>
        ) : null}
        <div className="w-28">
          <Select
            aria-label={t('skill.toolbar.statusAria')}
            value={status}
            options={SKILL_STATUS_FILTERS.map((value) => ({
              value,
              label: t(SKILL_STATUS_FILTER_KEYS[value]),
            }))}
            onChange={(event) => {
              setStatus(event.target.value as SkillStatusFilter);
            }}
          />
        </div>
        <Tabs
          size="sm"
          label={t('skill.toolbar.viewAria')}
          value={view}
          onChange={setView}
          items={[
            { value: 'table', label: t('skill.view.table') },
            { value: 'cards', label: t('skill.view.cards') },
          ]}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Badge>{t('skill.admin.library.count', { count: rows.length })}</Badge>
        <span className="text-[11px] leading-4 text-muted">
          {t('skill.list.shownCount', { count: loadedRows.length })}
        </span>
        <Badge mono>{t('skill.admin.library.selected', { count: selected.size })}</Badge>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy || selected.size === 0}
          onClick={() => {
            void bulk(true);
          }}
        >
          {t('skill.admin.library.enableSelected')}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy || selected.size === 0}
          onClick={() => {
            void bulk(false);
          }}
        >
          {t('skill.admin.library.disableSelected')}
        </Button>
        <div className="ml-auto flex items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => {
              void exportPack();
            }}
          >
            <Download size={13} aria-hidden="true" />
            {t('skill.admin.library.export')}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => {
              fileRef.current?.click();
            }}
          >
            <Upload size={13} aria-hidden="true" />
            {t('skill.admin.library.import')}
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="sr-only"
            aria-label={t('skill.admin.library.importAria')}
            onChange={(event) => {
              void importPack(event.target.files?.[0]);
            }}
          />
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              setEditing({ mode: 'create', id: null, form: EMPTY_FORM });
            }}
          >
            <Plus size={13} aria-hidden="true" />
            {t('skill.admin.library.create')}
          </Button>
        </div>
      </div>

      {pageProblem !== null ? (
        <p role="alert" className="text-xs leading-5 text-danger">
          {pageProblem}
        </p>
      ) : null}

      {list.loading ? (
        <div role="status">
          <LoadingBlock label={t('skill.workbench.loading')} />
        </div>
      ) : null}

      {!list.loading && list.error !== null ? (
        <ErrorState
          message={describeSkillFailure(t, list.error)}
          action={
            <Button size="sm" variant="secondary" onClick={reload}>
              {t('skill.page.retry')}
            </Button>
          }
        />
      ) : null}

      {list.data !== null ? (
        <SkillList
          rows={rows as SkillAdminRow[]}
          view={view}
          query={q}
          busyIds={new Set([...rowBusy, ...(busy ? [...selected] : [])])}
          selectable
          selected={selected}
          onSelect={toggleSelection}
          onSelectAll={(checked) => {
            const ids = rows.map((skill) => skill.id);
            setSelected(new Set(checked ? ids : []));
          }}
          empty={
            <p className="rounded-md border border-dashed border-border px-4 py-10 text-center text-xs text-muted">
              {t('skill.admin.library.empty')}
            </p>
          }
          onToggleEnabled={(skill, enabled) => {
            void withRow(
              skill,
              () => setAdminSkillEnabled(skill.id, enabled),
              t('skill.toast.stateChanged'),
            );
          }}
          onOpen={(skill) => {
            setOpenId(skill.id);
          }}
          onEdit={(skill) => {
            void openEditorFromDetail(skill.id);
          }}
          onState={(skill, next) => {
            void withRow(skill, () => setAdminSkillState(skill.id, next), t('skill.toast.stateChanged'));
          }}
          onPin={(skill, pinned) => {
            void withRow(skill, () => setAdminSkillPinned(skill.id, pinned), t('skill.toast.saved'));
          }}
          onShare={(skill) => {
            setShareSkill(skill);
          }}
          onDelete={(skill) => {
            setDeleteTarget(skill);
          }}
        />
      ) : null}

      {list.data !== null && loadedRows.length > 0 ? (
        <div className="flex flex-col items-center gap-1">
          {nextCursor === null ? null : (
            <Button
              size="sm"
              variant="secondary"
              aria-busy={loadingMore}
              disabled={loadingMore}
              onClick={() => {
                void loadMore();
              }}
            >
              {loadingMore ? (
                <Loader2 size={13} className="animate-spin" aria-hidden="true" />
              ) : null}
              {t('skill.list.loadMore')}
            </Button>
          )}
          <p className="text-[11px] leading-4 text-muted">{t('skill.list.shownHint')}</p>
        </div>
      ) : null}

      <SkillDrawer
        open={openId !== null}
        skillId={openId}
        scope="admin"
        topK={topK}
        tab={drawerTab}
        onClose={() => {
          setOpenId(null);
          setDrawerTab('overview');
        }}
        onChanged={reload}
        onShare={(skill) => {
          setShareSkill(skill);
        }}
        onDelete={(skill) => {
          setDeleteTarget(skill);
        }}
        onEdit={(skill) => {
          setEditing({ mode: 'edit', id: skill.id, form: formOf(skill) });
        }}
      />

      <SkillEditorDialog
        open={editing !== null}
        mode={editing?.mode ?? 'create'}
        initial={editing?.form ?? EMPTY_FORM}
        onClose={() => {
          setEditing(null);
          setEditorProblem(null);
          setEditorField(null);
        }}
        error={editorProblem}
        invalidField={editorField}
        onSubmit={saveForm}
      />

      <ShareDialog
        open={shareSkill !== null}
        scope="admin"
        skill={shareSkill}
        onClose={() => {
          setShareSkill(null);
        }}
      />

      <DeleteSkillDialog
        target={deleteTarget}
        onCancel={() => {
          setDeleteTarget(null);
        }}
        onConfirm={async (id) => {
          await deleteAdminSkill(id);
          toast.push({ title: t('skill.toast.deleted'), tone: 'success' });
          // The drawer is showing the row that just disappeared: close it before the reload.
          setOpenId((current) => (current === id ? null : current));
          reload();
          setDeleteTarget(null);
        }}
      />
    </div>
  );
}
