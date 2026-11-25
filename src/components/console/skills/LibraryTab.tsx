'use client';

import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Download, Plus, Search, Upload } from 'lucide-react';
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
  isAbortError,
  listAdminSkills,
  setAdminSkillEnabled,
  setAdminSkillState,
  updateAdminSkill,
  type SkillAdminRow,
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
} from '@/components/console/skills/skills-copy';
import {
  filterSkills,
  sortSkills,
  SKILL_STATUS_FILTERS,
  type SkillStatusFilter,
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

export interface LibraryTabProps {
  /** `retrieveTopK` from the settings view, repeated in the pinned hint. */
  topK: number;
}

/**
 * The platform library: every row an administrator may manage, with the owner filter, bulk
 * enable/disable and the pack export/import that moves a library between deployments.
 *
 * The editor and the drawer are the same components the member workbench uses, parameterised
 * by `scope`, so a platform row cannot grow a second, subtly different editing behaviour.
 */
export function LibraryTab({ topK }: LibraryTabProps): ReactNode {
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
  const [problem, setProblem] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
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

  const rows = useMemo(() => {
    const filtered = filterSkills(list.data?.data ?? [], { status: 'all', source: 'all', q });
    return sortSkills(filtered, 'updated');
  }, [list.data, q]);

  const reload = (): void => {
    setNonce((value) => value + 1);
  };

  /**
   * One row mutation: the id is busy until it settles (no double submit), a failure is shown,
   * and the list is reloaded either way - on failure the switch on screen is the wrong truth.
   */
  async function withRow(skill: SkillRow, action: () => Promise<unknown>, done: string): Promise<void> {
    if (rowBusy.has(skill.id)) return;
    setRowBusy((current) => new Set(current).add(skill.id));
    setProblem(null);
    try {
      await action();
      toast.push({ title: done, tone: 'success' });
    } catch (error) {
      if (!isAbortError(error)) setProblem(describeSkillFailure(t, error));
    } finally {
      setRowBusy((current) => {
        const next = new Set(current);
        next.delete(skill.id);
        return next;
      });
      reload();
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

  async function bulk(enable: boolean): Promise<void> {
    const ids = [...selected];
    if (ids.length === 0) return;
    setBusy(true);
    setProblem(null);
    try {
      for (const id of ids) await setAdminSkillEnabled(id, enable);
      setSelected(new Set());
      reload();
      toast.push({ title: t('skill.toast.bulkDone', { count: ids.length }), tone: 'success' });
    } catch (error) {
      if (!isAbortError(error)) setProblem(describeSkillFailure(t, error));
    } finally {
      setBusy(false);
    }
  }

  async function exportPack(): Promise<void> {
    setBusy(true);
    setProblem(null);
    try {
      const { blob, filename } = await exportAdminSkills([...selected]);
      saveBlob(blob, filename ?? 'aragon-skills.json');
      toast.push({ title: t('skill.toast.exported'), tone: 'success' });
    } catch (error) {
      if (!isAbortError(error)) setProblem(describeSkillFailure(t, error));
    } finally {
      setBusy(false);
    }
  }

  async function importPack(file: File | undefined): Promise<void> {
    if (!file) return;
    setBusy(true);
    setProblem(null);
    try {
      const pack: unknown = JSON.parse(await file.text());
      const outcome = await importAdminSkills(pack);
      reload();
      toast.push({
        title: t('skill.toast.imported', { created: outcome.created.length, skipped: outcome.skipped.length }),
        tone: outcome.skipped.length > 0 ? 'warning' : 'success',
      });
    } catch (error) {
      setProblem(error instanceof SyntaxError ? t('skill.admin.library.badPack') : describeSkillFailure(t, error));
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
    setProblem(null);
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
      if (!isAbortError(error)) setProblem(describeSkillFailure(t, error));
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
            setEditing({ mode: 'edit', id: skill.id, form: formOf(skill) });
          }}
          onState={(skill, next) => {
            void withRow(skill, () => setAdminSkillState(skill.id, next), t('skill.toast.stateChanged'));
          }}
          onShare={(skill) => {
            setShareSkill(skill);
          }}
          onDelete={(skill) => {
            setDeleteTarget(skill);
          }}
        />
      ) : null}

      <SkillDrawer
        open={openId !== null}
        skillId={openId}
        scope="admin"
        topK={topK}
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
          setEditing({ mode: 'edit', id: skill.id, form: formOf(skill) });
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
