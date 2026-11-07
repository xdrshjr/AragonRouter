'use client';

import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Globe2, Pencil, Plug, Plus, Server, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardTitle } from '@/components/ui/Card';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { ConfirmDialog } from '@/components/ui/Modal';
import { LoadingBlock } from '@/components/ui/Spinner';
import { Switch } from '@/components/ui/Switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableMessage,
  TableRow,
} from '@/components/ui/Table';
import { useToast } from '@/components/ui/Toast';
import {
  useAdminQuery,
  useAsyncAction,
  type AdminQueryState,
} from '@/components/console/use-admin-query';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import {
  createProvider,
  deleteProvider,
  getProviderEgress,
  isUnauthorized,
  listProviders,
  testProvider,
  updateProvider,
} from '@/components/console/api';
import { formatDateTime, truncateEnd } from '@/components/console/format';
import {
  keysPageHref,
  needsFirstKey,
  poolBadge,
  readPoolSummary,
} from '@/components/console/credential-view';
import { KeysLink, ProviderPoolCell } from '@/components/console/providers/ProviderPoolCell';
import { ProviderFormDialog } from '@/components/console/providers/ProviderFormDialog';
import { ProviderEgressDialog } from '@/components/console/airports/ProviderEgressDialog';
import { describeEgressSummary } from '@/components/console/airports/airport-copy';
import {
  EMPTY_PROVIDER_FORM,
  buildCreateProviderPayload,
  buildUpdateProviderPayload,
  hasErrors,
  validateProviderForm,
  type ProviderFormValues,
  type ValidationErrors,
} from '@/components/console/validation';
import type {
  ProviderEgressPublic,
  ProviderPublic,
  ProviderTestResult,
} from '@/components/console/types';

type AsyncAction = ReturnType<typeof useAsyncAction>;

export interface ProviderRowProps {
  provider: ProviderPublic;
  result: ProviderTestResult | undefined;
  toggling: boolean;
  testing: boolean;
  busy: boolean;
  onToggle: (provider: ProviderPublic, enabled: boolean) => void;
  onTest: (provider: ProviderPublic) => void;
  onEdit: (provider: ProviderPublic) => void;
  onDelete: (provider: ProviderPublic) => void;
  /** C-EGRESS: how this provider leaves the building; `null` while it is unknown. */
  egress?: ProviderEgressPublic | null;
  /** C-EGRESS: opens the binding dialog. */
  onEgress?: (provider: ProviderPublic) => void;
}

function ProviderIdentityCells({ provider }: { provider: ProviderPublic }): ReactNode {
  return (
    <>
      <TableCell className="max-w-[14rem]">
        <span className="block truncate font-medium text-text" title={provider.name}>
          {provider.name}
        </span>
        <span className="block text-[11px] text-muted" title={provider.createdAt}>
          added {formatDateTime(provider.createdAt)}
        </span>
      </TableCell>
      <TableCell>
        <Badge tone={provider.protocol === 'anthropic' ? 'brand' : 'info'}>
          {provider.protocol}
        </Badge>
      </TableCell>
      <TableCell className="max-w-[18rem]">
        <span className="mono block truncate text-xs text-muted" title={provider.baseUrl}>
          {truncateEnd(provider.baseUrl, 48)}
        </span>
      </TableCell>
      <TableCell>
        <ProviderPoolCell
          summary={readPoolSummary(provider)}
          maskedKey={provider.maskedKey}
          badge={poolBadge(provider)}
          usable={provider.pool?.usable}
        />
      </TableCell>
    </>
  );
}

function ProviderActionsCell(props: ProviderRowProps): ReactNode {
  const { provider } = props;
  return (
    <TableCell align="right">
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <KeysLink providerId={provider.id} providerName={provider.name} />
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            props.onEgress?.(provider);
          }}
          aria-label={`Set the egress binding of ${provider.name}`}
          title={describeEgressSummary(props.egress ?? null).title}
          leftIcon={<Globe2 size={13} aria-hidden="true" />}
        >
          Egress…
        </Button>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            props.onTest(provider);
          }}
          loading={props.testing}
          loadingLabel="Testing"
          leftIcon={<Plug size={13} aria-hidden="true" />}
        >
          Test
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            props.onEdit(provider);
          }}
          aria-label={`Edit ${provider.name}`}
          leftIcon={<Pencil size={13} aria-hidden="true" />}
        >
          Edit
        </Button>
        <Button
          variant="danger"
          size="sm"
          onClick={() => {
            props.onDelete(provider);
          }}
          aria-label={`Delete ${provider.name}`}
          leftIcon={<Trash2 size={13} aria-hidden="true" />}
        >
          Delete
        </Button>
      </div>
    </TableCell>
  );
}

/** C-EGRESS: the Egress column - `Direct`, or `Airport: <name> +N`. */
function EgressCell({ binding }: { binding: ProviderEgressPublic | null }): ReactNode {
  const summary = describeEgressSummary(binding);
  return (
    <Badge tone={summary.tone} title={summary.title}>
      {summary.label}
    </Badge>
  );
}

export function ProviderRow(props: ProviderRowProps): ReactNode {
  const { provider, result, toggling, busy } = props;
  return (
    <TableRow hover>
      <ProviderIdentityCells provider={provider} />
      <TableCell>
        <Switch
          checked={provider.enabled}
          onCheckedChange={(next) => {
            props.onToggle(provider, next);
          }}
          label={`${provider.enabled ? 'Disable' : 'Enable'} ${provider.name}`}
          pending={toggling}
          disabled={busy && !toggling}
          size="sm"
        />
      </TableCell>
      <TableCell>
        {result ? (
          <Badge tone={result.ok ? 'success' : 'danger'} dot title={result.message}>
            {result.ok ? 'Reachable' : 'Failed'}
          </Badge>
        ) : (
          <span className="text-[11px] text-muted">untested</span>
        )}
      </TableCell>
      <TableCell>
        <EgressCell binding={props.egress ?? null} />
      </TableCell>
      <ProviderActionsCell {...props} />
    </TableRow>
  );
}

/** Form values an edit starts from: the key stays blank, the stored credential is kept. */
function formForEdit(provider: ProviderPublic): ProviderFormValues {
  return {
    name: provider.name,
    protocol: provider.protocol,
    baseUrl: provider.baseUrl,
    apiKey: '',
    enabled: provider.enabled,
  };
}

type DialogMode = { kind: 'create' } | { kind: 'edit'; provider: ProviderPublic };

interface ProviderFormState {
  mode: DialogMode | null;
  editing: ProviderPublic | null;
  form: ProviderFormValues;
  errors: ValidationErrors;
  setErrors: (errors: ValidationErrors) => void;
  open: (mode: DialogMode, values: ProviderFormValues) => void;
  close: () => void;
  closeSilently: () => void;
  change: (change: Partial<ProviderFormValues>, field: keyof ProviderFormValues) => void;
}

/** Which dialog is open and what the form holds; no requests here. */
function useProviderFormState(reset: () => void): ProviderFormState {
  const [mode, setMode] = useState<DialogMode | null>(null);
  const [form, setForm] = useState<ProviderFormValues>(EMPTY_PROVIDER_FORM);
  const [errors, setErrors] = useState<ValidationErrors>({});

  const open = useCallback(
    (next: DialogMode, values: ProviderFormValues) => {
      setMode(next);
      setForm(values);
      setErrors({});
      reset();
    },
    [reset],
  );
  const close = useCallback(() => {
    setMode(null);
    setErrors({});
    reset();
  }, [reset]);
  const closeSilently = useCallback(() => {
    setMode(null);
  }, []);
  const change = useCallback(
    (patch: Partial<ProviderFormValues>, field: keyof ProviderFormValues) => {
      setForm((current) => ({ ...current, ...patch }));
      setErrors((current) => ({ ...current, [field]: '' }));
    },
    [],
  );

  return {
    mode,
    editing: mode?.kind === 'edit' ? mode.provider : null,
    form,
    errors,
    setErrors,
    open,
    close,
    closeSilently,
    change,
  };
}

/**
 * Validate and send the form. A provider created without a key cannot serve yet, so the
 * console then opens its Keys page, where the first key is added.
 */
function useProviderSubmit(
  state: ProviderFormState,
  action: AsyncAction,
  refresh: () => void,
): () => void {
  const toast = useToast();
  const router = useRouter();
  const { form, editing, setErrors, closeSilently } = state;
  const { run } = action;

  const create = useCallback(async () => {
    const payload = buildCreateProviderPayload(form);
    const result = await run(() => createProvider(payload));
    if (!result) return;
    closeSilently();
    refresh();
    const needsKeys = needsFirstKey(payload);
    toast.push({
      title: 'Provider added',
      description: needsKeys ? `${result.name}: add its first key next.` : result.name,
      tone: 'success',
    });
    if (needsKeys) router.push(keysPageHref(result.id));
  }, [closeSilently, form, refresh, router, run, toast]);

  const update = useCallback(
    async (target: ProviderPublic) => {
      const result = await run(() => updateProvider(target.id, buildUpdateProviderPayload(form)));
      if (!result) return;
      closeSilently();
      refresh();
      toast.push({ title: 'Provider updated', description: result.name, tone: 'success' });
    },
    [closeSilently, form, refresh, run, toast],
  );

  return useCallback(() => {
    const found = validateProviderForm(form, { mode: editing ? 'edit' : 'create' });
    setErrors(found);
    if (hasErrors(found)) return;
    void (editing ? update(editing) : create());
  }, [create, editing, form, setErrors, update]);
}

interface ProviderDialog {
  open: boolean;
  editing: ProviderPublic | null;
  form: ProviderFormValues;
  errors: ValidationErrors;
  openCreate: () => void;
  openEdit: (provider: ProviderPublic) => void;
  close: () => void;
  change: ProviderFormState['change'];
  submit: () => void;
}

/** The create / edit dialog: its state, validation and the two requests behind it. */
function useProviderDialog(action: AsyncAction, refresh: () => void): ProviderDialog {
  const state = useProviderFormState(action.reset);
  const submit = useProviderSubmit(state, action, refresh);
  const { open } = state;
  const openCreate = useCallback(() => {
    open({ kind: 'create' }, { ...EMPTY_PROVIDER_FORM });
  }, [open]);
  const openEdit = useCallback(
    (provider: ProviderPublic) => {
      open({ kind: 'edit', provider }, formForEdit(provider));
    },
    [open],
  );
  return {
    open: state.mode !== null,
    editing: state.editing,
    form: state.form,
    errors: state.errors,
    openCreate,
    openEdit,
    close: state.close,
    change: state.change,
    submit,
  };
}

interface RowActions {
  toggling: string | null;
  testing: string | null;
  testResults: Record<string, ProviderTestResult>;
  deleteTarget: ProviderPublic | null;
  toggle: (provider: ProviderPublic, enabled: boolean) => void;
  test: (provider: ProviderPublic) => void;
  askDelete: (provider: ProviderPublic) => void;
  cancelDelete: () => void;
  confirmDelete: () => void;
}

/** The enable switch and the connectivity probe of a row. */
function useToggleAndTest(action: AsyncAction, refresh: () => void) {
  const toast = useToast();
  const [toggling, setToggling] = useState<string | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, ProviderTestResult>>({});
  const { run } = action;

  const toggle = useCallback(
    async (provider: ProviderPublic, enabled: boolean) => {
      setToggling(provider.id);
      const result = await run(() => updateProvider(provider.id, { enabled }));
      setToggling(null);
      if (!result) return;
      refresh();
      toast.push({
        title: enabled ? 'Provider enabled' : 'Provider disabled',
        description: provider.name,
        tone: enabled ? 'success' : 'warning',
      });
    },
    [refresh, run, toast],
  );

  const test = useCallback(
    async (provider: ProviderPublic) => {
      setTesting(provider.id);
      const result = await run(() => testProvider(provider.id));
      setTesting(null);
      if (!result) return;
      setTestResults((current) => ({ ...current, [provider.id]: result }));
      toast.push({
        title: result.ok ? 'Connection OK' : 'Connection failed',
        description: result.message,
        tone: result.ok ? 'success' : 'danger',
      });
    },
    [run, toast],
  );
  return { toggling, testing, testResults, toggle, test };
}

/** Delete with a confirmation dialog. */
function useDeleteProvider(action: AsyncAction, refresh: () => void) {
  const toast = useToast();
  const [deleteTarget, setDeleteTarget] = useState<ProviderPublic | null>(null);
  const { reset, run } = action;

  const confirmDelete = useCallback(async () => {
    const target = deleteTarget;
    if (!target) return;
    const result = await run(() => deleteProvider(target.id));
    if (result === null) return;
    setDeleteTarget(null);
    refresh();
    toast.push({ title: 'Provider deleted', description: target.name, tone: 'success' });
  }, [deleteTarget, refresh, run, toast]);

  // Drop any failure left over from the last toggle/test, so this confirmation never
  // opens showing a message about a different action.
  const askDelete = useCallback(
    (provider: ProviderPublic) => {
      reset();
      setDeleteTarget(provider);
    },
    [reset],
  );
  const cancelDelete = useCallback(() => {
    setDeleteTarget(null);
    reset();
  }, [reset]);
  return { deleteTarget, askDelete, cancelDelete, confirmDelete };
}

/** Row-level writes: the enable switch, the connectivity probe and delete-with-confirm. */
function useRowActions(action: AsyncAction, refresh: () => void): RowActions {
  const rowWrites = useToggleAndTest(action, refresh);
  const removal = useDeleteProvider(action, refresh);
  return {
    toggling: rowWrites.toggling,
    testing: rowWrites.testing,
    testResults: rowWrites.testResults,
    deleteTarget: removal.deleteTarget,
    toggle: (provider, enabled) => void rowWrites.toggle(provider, enabled),
    test: (provider) => void rowWrites.test(provider),
    askDelete: removal.askDelete,
    cancelDelete: removal.cancelDelete,
    confirmDelete: () => void removal.confirmDelete(),
  };
}

/**
 * C-EGRESS: the egress binding of every provider, fetched once per list.
 *
 * The column would otherwise be one request per row, so the whole map is loaded in a
 * single pass; a provider whose binding cannot be read renders as unknown rather than
 * failing the page - the Egress column is an annotation, not the provider list itself.
 */
function useEgressBindings(rows: readonly ProviderPublic[]) {
  const loader = useCallback(async (signal: AbortSignal) => {
    const bindings: Record<string, ProviderEgressPublic> = {};
    const answers = await Promise.all(
      rows.map((row) => getProviderEgress(row.id, signal).catch(() => null)),
    );
    rows.forEach((row, index) => {
      const answer = answers[index];
      if (answer !== null && answer !== undefined) bindings[row.id] = answer;
    });
    return bindings;
  }, [rows]);
  return useAdminQuery(loader, [rows]);
}

interface ProviderTableProps {
  rows: readonly ProviderPublic[];
  rowActions: RowActions;
  dialog: ProviderDialog;
  busy: boolean;
  /** C-EGRESS: binding per provider id; a missing entry renders as unknown. */
  bindings: Record<string, ProviderEgressPublic>;
  onEgress: (provider: ProviderPublic) => void;
}

function ProviderTable({
  rows,
  rowActions,
  dialog,
  busy,
  bindings,
  onEgress,
}: ProviderTableProps): ReactNode {
  return (
    <Table minWidth={1040} caption="Configured upstream providers">
      <TableHeader>
        <TableRow>
          <TableHead>Name</TableHead>
          <TableHead>Protocol</TableHead>
          <TableHead>Base URL</TableHead>
          <TableHead>Key pool</TableHead>
          <TableHead>Enabled</TableHead>
          <TableHead>Health</TableHead>
          <TableHead>Egress</TableHead>
          <TableHead align="right">Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 ? (
          <TableMessage colSpan={8}>
            <EmptyState
              compact
              icon={<Server size={18} aria-hidden="true" />}
              title="No providers configured"
              description={
                'Add an Anthropic or OpenAI-compatible upstream before clients send traffic.'
              }
            />
          </TableMessage>
        ) : (
          rows.map((provider) => (
            <ProviderRow
              key={provider.id}
              provider={provider}
              result={rowActions.testResults[provider.id]}
              toggling={rowActions.toggling === provider.id}
              testing={rowActions.testing === provider.id}
              busy={busy}
              egress={bindings[provider.id] ?? null}
              onEgress={onEgress}
              onToggle={rowActions.toggle}
              onTest={rowActions.test}
              onEdit={dialog.openEdit}
              onDelete={rowActions.askDelete}
            />
          ))
        )}
      </TableBody>
    </Table>
  );
}

function InlineError({ message }: { message: string }): ReactNode {
  return (
    <div
      role="alert"
      className={
        'rounded-md border border-danger/40 bg-[color:var(--danger-soft)] px-3 py-2 ' +
        'text-xs text-text'
      }
    >
      {message}
    </div>
  );
}

interface DeleteProviderDialogProps {
  target: ProviderPublic | null;
  error: string | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

function DeleteProviderDialog({
  target,
  error,
  busy,
  onCancel,
  onConfirm,
}: DeleteProviderDialogProps): ReactNode {
  return (
    <ConfirmDialog
      open={target !== null}
      title="Delete this provider?"
      description={
        target ? (
          <>
            <span className="mono text-text">{target.name}</span> and every key in its pool will
            be removed. Requests routed to it will fail until another provider is enabled.
          </>
        ) : null
      }
      confirmLabel="Delete provider"
      error={error}
      destructive
      busy={busy}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}

function ProvidersHeader({ onAdd }: { onAdd: () => void }): ReactNode {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="label-caps">Providers</p>
        <h2 className="mt-1 text-xl font-semibold leading-7 text-text">Upstreams</h2>
        <p className="mt-1 text-xs leading-5 text-muted">
          Credentials are sealed with AES-256-GCM before they touch the database and are never
          returned by this console.
        </p>
      </div>
      <Button
        variant="primary"
        size="sm"
        onClick={onAdd}
        leftIcon={<Plus size={14} aria-hidden="true" />}
      >
        Add provider
      </Button>
    </div>
  );
}

interface ProvidersListCardProps {
  providers: AdminQueryState<ProviderPublic[]>;
  bindings: Record<string, ProviderEgressPublic>;
  onEgress: (provider: ProviderPublic) => void;
  rowActions: RowActions;
  dialog: ProviderDialog;
  busy: boolean;
}

/** The provider table inside its card, with the loading and error states. */
function ProvidersListCard({
  providers,
  bindings,
  onEgress,
  rowActions,
  dialog,
  busy,
}: ProvidersListCardProps): ReactNode {
  const rows = providers.data ?? [];
  const enabledCount = useMemo(() => rows.filter((row) => row.enabled).length, [rows]);
  return (
    <Card flush className="overflow-hidden">
      <div
        className={
          'flex flex-wrap items-center justify-between gap-2 border-b border-border p-4'
        }
      >
        <CardTitle
          eyebrow="Routing"
          description={
            `${enabledCount} of ${rows.length} enabled. ` +
            'The oldest enabled provider for a protocol serves the traffic.'
          }
        >
          Configured upstreams
        </CardTitle>
        <Button
          variant="ghost"
          size="sm"
          onClick={providers.refresh}
          loading={providers.fetching}
          loadingLabel="Refreshing"
        >
          Refresh
        </Button>
      </div>

      {providers.loading ? (
        <LoadingBlock label="Loading providers" />
      ) : providers.error && !isUnauthorized(providers.error) ? (
        <div className="p-4">
          <ErrorState
            compact
            title="Providers are unavailable"
            message={providers.error.message}
            action={
              <Button size="sm" variant="secondary" onClick={providers.refresh}>
                Try again
              </Button>
            }
          />
        </div>
      ) : (
        <ProviderTable
          rows={rows}
          rowActions={rowActions}
          dialog={dialog}
          busy={busy}
          bindings={bindings}
          onEgress={onEgress}
        />
      )}
    </Card>
  );
}

/**
 * `/console/providers` (C6).
 *
 * Create, edit, delete, toggle `enabled` and probe `GET {baseUrl}/v1/models` through the
 * gateway. Each row summarises the provider's key pool and links to its Keys page, where
 * the keys themselves are managed. Credentials are write-only: the list shows only masks.
 */
export function ProvidersPanel(): ReactNode {
  const providers = useAdminQuery(listProviders, []);
  // C-EGRESS: one pass for the whole Egress column (see `useEgressBindings`).
  const bindings = useEgressBindings(providers.data ?? []);
  useSessionExpiryRedirect(bindings.error);
  useSessionExpiryRedirect(providers.error);
  const action = useAsyncAction();
  // Mutations (create/update/delete/toggle/test) report through `action`, not
  // `providers.error`. `api.ts` raises the global expiry signal for either, and
  // this keeps the panel correct on its own (see `KeysPanel` for the same pair).
  useSessionExpiryRedirect(action.error);
  const dialog = useProviderDialog(action, providers.refresh);
  const rowActions = useRowActions(action, providers.refresh);
  const { deleteTarget } = rowActions;
  // Every failed action is surfaced, including the 401 that means "your session
  // expired" (the shell navigates to /login as well). Dropping that one message
  // here is what made 'Test', the `enabled` toggle and the dialog submit look
  // inert, so the filter is gone on purpose.
  const inlineError = action.error?.message ?? null;
  const toast = useToast();
  const [egressTarget, setEgressTarget] = useState<ProviderPublic | null>(null);

  return (
    <div className="space-y-4">
      <ProvidersHeader onAdd={dialog.openCreate} />

      {inlineError && !dialog.open && deleteTarget === null ? (
        <InlineError message={inlineError} />
      ) : null}

      <ProvidersListCard
        providers={providers}
        bindings={bindings.data ?? {}}
        onEgress={setEgressTarget}
        rowActions={rowActions}
        dialog={dialog}
        busy={action.pending}
      />

      <ProviderFormDialog
        open={dialog.open}
        editing={dialog.editing}
        form={dialog.form}
        errors={dialog.errors}
        pending={action.pending}
        error={inlineError}
        onChange={dialog.change}
        onSubmit={dialog.submit}
        onClose={dialog.close}
      />

      {egressTarget === null ? null : (
        <ProviderEgressDialog
          provider={egressTarget}
          onClose={() => {
            setEgressTarget(null);
          }}
          onSaved={(binding) => {
            setEgressTarget(null);
            bindings.refresh();
            const summary = describeEgressSummary(binding);
            toast.push({
              title: `Egress saved: ${summary.label}`,
              description: egressTarget.name,
              tone: 'success',
            });
          }}
        />
      )}

      <DeleteProviderDialog
        target={deleteTarget}
        error={inlineError}
        busy={action.pending}
        onCancel={rowActions.cancelDelete}
        onConfirm={rowActions.confirmDelete}
      />
    </div>
  );
}
