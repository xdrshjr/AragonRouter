'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { LayoutGrid, List, Plus, Search, Upload, Wand2 } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { LoadingBlock } from '@/components/ui/Spinner';
import { Tabs } from '@/components/ui/Tabs';
import { useToast } from '@/components/ui/Toast';
import {
  createMySkill,
  deleteMySkill,
  isAbortError,
  listMySkills,
  setMySkillEnabled,
  setMySkillState,
  updateMySkill,
  type SkillRow,
} from '@/components/console/api';
import { useSkillQuery } from '@/components/console/skills/use-skill-query';
import { ActivationBanner } from '@/components/console/skills/ActivationBanner';
import { DeleteSkillDialog } from '@/components/console/skills/DeleteSkillDialog';
import { ImportDialog } from '@/components/console/skills/ImportDialog';
import { ShareDialog } from '@/components/console/skills/ShareDialog';
import { SkillDrawer } from '@/components/console/skills/SkillDrawer';
import { SkillEditorDialog } from '@/components/console/skills/SkillEditorDialog';
import type { SkillFormValue } from '@/components/console/skills/SkillEditor';
import { SkillList } from '@/components/console/skills/SkillList';
import {
  describeSkillFailure,
  SKILL_SORT_KEYS,
  SKILL_SOURCE_FILTER_KEYS,
  SKILL_STATUS_FILTER_KEYS,
} from '@/components/console/skills/skills-copy';
import {
  filterSkills,
  isLayerOff,
  sortSkills,
  summarizeSkills,
  SKILL_SORT_VALUES,
  SKILL_SOURCE_FILTERS,
  SKILL_STATUS_FILTERS,
  type SkillSortValue,
  type SkillSourceFilter,
  type SkillStatusFilter,
  type SkillView,
} from '@/components/console/skills/skills-view';
import { useDebouncedValue } from '@/components/console/agent/use-agent-query';
import { useI18n } from '@/i18n/LocaleProvider';

/** How many rows one page asks for; the route clamps at the same ceiling. */
const PAGE_LIMIT = 100;

const EMPTY_FORM: SkillFormValue = {
  slug: '',
  name: '',
  description: '',
  whenToUse: '',
  body: '',
  tags: '',
};

function formOf(skill: SkillRow & { body?: string }): SkillFormValue {
  return {
    slug: skill.slug,
    name: skill.name,
    description: skill.description,
    whenToUse: skill.when,
    body: skill.body ?? '',
    tags: skill.tags.join(', '),
  };
}

interface ToolbarProps {
  status: SkillStatusFilter;
  source: SkillSourceFilter;
  sort: SkillSortValue;
  view: SkillView;
  query: string;
  searchRef: React.RefObject<HTMLInputElement | null>;
  onStatus: (value: SkillStatusFilter) => void;
  onSource: (value: SkillSourceFilter) => void;
  onSort: (value: SkillSortValue) => void;
  onView: (value: SkillView) => void;
  onQuery: (value: string) => void;
}

function WorkbenchToolbar({
  status,
  source,
  sort,
  view,
  query,
  searchRef,
  onStatus,
  onSource,
  onSort,
  onView,
  onQuery,
}: ToolbarProps): ReactNode {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="min-w-[12rem] flex-1">
        <Input
          ref={searchRef}
          type="search"
          value={query}
          leading={<Search size={14} aria-hidden="true" />}
          placeholder={t('skill.toolbar.searchPlaceholder')}
          aria-label={t('skill.toolbar.searchAria')}
          onChange={(event) => {
            onQuery(event.target.value);
          }}
        />
      </div>
      <div className="w-28">
        <Select
          aria-label={t('skill.toolbar.statusAria')}
          value={status}
          options={SKILL_STATUS_FILTERS.map((value) => ({
            value,
            label: t(SKILL_STATUS_FILTER_KEYS[value]),
          }))}
          onChange={(event) => {
            onStatus(event.target.value as SkillStatusFilter);
          }}
        />
      </div>
      <div className="w-32">
        <Select
          aria-label={t('skill.toolbar.sourceAria')}
          value={source}
          options={SKILL_SOURCE_FILTERS.map((value) => ({
            value,
            label: t(SKILL_SOURCE_FILTER_KEYS[value]),
          }))}
          onChange={(event) => {
            onSource(event.target.value as SkillSourceFilter);
          }}
        />
      </div>
      <div className="w-28">
        <Select
          aria-label={t('skill.toolbar.sortAria')}
          value={sort}
          options={SKILL_SORT_VALUES.map((value) => ({
            value,
            label: t(SKILL_SORT_KEYS[value]),
          }))}
          onChange={(event) => {
            onSort(event.target.value as SkillSortValue);
          }}
        />
      </div>
      <Tabs
        size="sm"
        label={t('skill.toolbar.viewAria')}
        value={view}
        onChange={onView}
        items={[
          { value: 'table', label: t('skill.view.table'), badge: <List size={13} aria-hidden="true" /> },
          { value: 'cards', label: t('skill.view.cards'), badge: <LayoutGrid size={13} aria-hidden="true" /> },
        ]}
      />
    </div>
  );
}

/**
 * `/console/skills` for a member: their own library.
 *
 * The screen owns the list query, the five overlays (drawer, editor, import, share, delete)
 * and the two keyboard rules the console shares: `/` focuses the search box and `Esc` closes
 * whatever is on top (the primitives own that one).
 */
export function SkillsWorkbench(): ReactNode {
  const { t } = useI18n();
  const toast = useToast();
  const [status, setStatus] = useState<SkillStatusFilter>('all');
  const [source, setSource] = useState<SkillSourceFilter>('all');
  const [sort, setSort] = useState<SkillSortValue>('updated');
  const [view, setView] = useState<SkillView>('table');
  const [query, setQuery] = useState('');
  const [nonce, setNonce] = useState(0);
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ mode: 'create' | 'edit'; id: string | null; form: SkillFormValue } | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importPane, setImportPane] = useState<'upload' | 'web'>('upload');
  const [shareSkill, setShareSkill] = useState<SkillRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SkillRow | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  // The box updates instantly; the request waits for the typing to stop (siblings do the same).
  const debouncedQuery = useDebouncedValue(query, 300);
  const list = useSkillQuery(
    (signal) =>
      listMySkills(
        { status: status === 'all' ? undefined : status, q: query, limit: PAGE_LIMIT },
        signal,
      ),
    [status, debouncedQuery, nonce],
  );

  const rows = useMemo(() => {
    const filtered = filterSkills(list.data?.data ?? [], { status, source, q: query });
    return sortSkills(filtered, sort);
  }, [list.data, status, source, query, sort]);

  const summary = useMemo(() => summarizeSkills(list.data?.data ?? []), [list.data]);
  const layerOn = list.data === null || list.data.data.length === 0 ? null : !isLayerOff(list.data.data);

  // `/` focuses the search box - never while a field already has the focus.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLElement) {
        const tag = target.tagName.toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable) return;
      }
      event.preventDefault();
      searchRef.current?.focus();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const reload = useCallback(() => {
    setNonce((value) => value + 1);
  }, []);

  async function withRow(skill: SkillRow, action: () => Promise<unknown>, done: string): Promise<void> {
    setBusyIds((current) => new Set(current).add(skill.id));
    setProblem(null);
    try {
      await action();
      reload();
      toast.push({ title: done, tone: 'success' });
    } catch (error) {
      if (!isAbortError(error)) setProblem(describeSkillFailure(t, error));
    } finally {
      setBusyIds((current) => {
        const next = new Set(current);
        next.delete(skill.id);
        return next;
      });
    }
  }

  const openEditor = (mode: 'create' | 'edit', id: string | null): void => {
    if (mode === 'create' || id === null) {
      setEditing({ mode: 'create', id: null, form: EMPTY_FORM });
      return;
    }
    const row = (list.data?.data ?? []).find((entry) => entry.id === id);
    setEditing({ mode: 'edit', id, form: row ? formOf(row) : EMPTY_FORM });
  };

  async function saveForm(form: SkillFormValue, tags: string[]): Promise<boolean> {
    const input = {
      slug: form.slug,
      name: form.name,
      description: form.description,
      whenToUse: form.whenToUse,
      body: form.body,
      tags,
    };
    setProblem(null);
    try {
      if (editing !== null && editing.mode === 'edit' && editing.id !== null) {
        await updateMySkill(editing.id, input);
        toast.push({ title: t('skill.toast.saved'), tone: 'success' });
      } else {
        await createMySkill({ ...input, source: 'manual' });
        toast.push({ title: t('skill.toast.created'), tone: 'success' });
      }
      reload();
      return true;
    } catch (error) {
      if (!isAbortError(error)) setProblem(describeSkillFailure(t, error));
      return false;
    }
  }

  const emptyLibrary = (
    <EmptyState
      icon={<Wand2 size={20} aria-hidden="true" />}
      title={t('skill.workbench.emptyTitle')}
      description={t('skill.workbench.emptyDescription')}
      action={
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              setImportPane('web');
              setImportOpen(true);
            }}
          >
            {t('skill.workbench.emptyWeb')}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setImportPane('upload');
              setImportOpen(true);
            }}
          >
            <Upload size={13} aria-hidden="true" />
            {t('skill.workbench.emptyUpload')}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              openEditor('create', null);
            }}
          >
            <Plus size={13} aria-hidden="true" />
            {t('skill.workbench.emptyWrite')}
          </Button>
        </div>
      }
    />
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="label-caps">{t('skill.page.eyebrow')}</p>
          <h2 className="mt-1 text-xl font-semibold leading-7 text-text">{t('skill.page.title')}</h2>
          <p className="mt-1 max-w-2xl text-xs leading-5 text-muted">{t('skill.page.description')}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setImportPane('upload');
              setImportOpen(true);
            }}
          >
            <Upload size={13} aria-hidden="true" />
            {t('skill.workbench.import')}
          </Button>
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              openEditor('create', null);
            }}
          >
            <Plus size={13} aria-hidden="true" />
            {t('skill.workbench.new')}
          </Button>
        </div>
      </div>

      <ActivationBanner
        layerOn={layerOn}
        isAdmin={false}
        isEmpty={(list.data?.data ?? []).length === 0}
      />

      {problem !== null ? (
        <p role="alert" className="text-xs leading-5 text-danger">
          {problem}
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
        <>
          <WorkbenchToolbar
            status={status}
            source={source}
            sort={sort}
            view={view}
            query={query}
            searchRef={searchRef}
            onStatus={setStatus}
            onSource={setSource}
            onSort={setSort}
            onView={setView}
            onQuery={setQuery}
          />
          <div className="flex flex-wrap items-center gap-2 text-[11px] leading-4 text-muted">
            <Badge tone="neutral">{t('skill.workbench.count', { count: summary.total })}</Badge>
            <span>{t('skill.workbench.summary', { published: summary.published, draft: summary.draft })}</span>
            <span aria-hidden="true">·</span>
            <span>{t('skill.workbench.capacity', { used: summary.total })}</span>
          </div>
          <SkillList
            rows={rows}
            view={view}
            query={query}
            busyIds={busyIds}
            empty={status === 'all' && source === 'all' && query.length === 0 ? emptyLibrary : (
              <p className="rounded-md border border-dashed border-border px-4 py-10 text-center text-xs text-muted">
                {t('skill.workbench.filteredEmpty')}
              </p>
            )}
            onToggleEnabled={(skill, enabled) => {
              void withRow(skill, () => setMySkillEnabled(skill.id, enabled), t('skill.toast.stateChanged'));
            }}
            onOpen={(skill) => {
              setOpenId(skill.id);
            }}
            onEdit={(skill) => {
              openEditor('edit', skill.id);
            }}
            onState={(skill, next) => {
              void withRow(skill, () => setMySkillState(skill.id, next), t('skill.toast.stateChanged'));
            }}
            onShare={(skill) => {
              setShareSkill(skill);
            }}
            onDelete={(skill) => {
              setDeleteTarget(skill);
            }}
          />
        </>
      ) : null}

      <SkillDrawer
        open={openId !== null}
        skillId={openId}
        scope="me"
        topK={2}
        onClose={() => {
          setOpenId(null);
        }}
        onChanged={reload}
        onShare={(skill) => {
          setShareSkill(skill);
        }}
        onDelete={(skill) => {
          setDeleteTarget(skill);
        }}
        onEdit={(skill) => {
          openEditor('edit', skill.id);
        }}
      />

      <SkillEditorDialog
        open={editing !== null}
        mode={editing?.mode ?? 'create'}
        initial={editing?.form ?? EMPTY_FORM}
        onClose={() => {
          setEditing(null);
        }}
        error={problem}
        onSubmit={saveForm}
      />

      <ImportDialog
        open={importOpen}
        initialPane={importPane}
        onClose={() => {
          setImportOpen(false);
        }}
        onImported={reload}
      />

      <ShareDialog
        open={shareSkill !== null}
        scope="me"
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
          await deleteMySkill(id);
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
