'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { FileDown, FileUp, Plus, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { Field, Input, Textarea } from '@/components/ui/Input';
import { LoadingBlock } from '@/components/ui/Spinner';
import { Tabs } from '@/components/ui/Tabs';
import { useToast } from '@/components/ui/Toast';
import { useAuth } from '@/components/auth/auth-context';
import {
  adoptTemplate,
  createMyGraph,
  deleteMyGraph,
  describeApiFailure,
  exportMyGraph,
  getAgentPrefs,
  getMyGraph,
  getRunTimeline,
  importMyGraph,
  isAbortError,
  listMyGraphs,
  listMyRevisions,
  listTemplates,
  patchAgentPrefs,
  setMyGraphState,
  updateMyGraph,
  validateMyGraph,
  type GraphDetailView,
  type GraphRevisionView,
  type GraphRunTimelineView,
  type GraphSummaryView,
  type GraphValidateView,
} from '@/components/console/api';
import { GraphCanvas } from '@/components/console/graphs/GraphCanvas';
import { GraphInspector } from '@/components/console/graphs/GraphInspector';
import { GraphPalette } from '@/components/console/graphs/GraphPalette';
import { GraphPlanDialog } from '@/components/console/graphs/GraphPlanDialog';
import { GraphSettingsCard } from '@/components/console/graphs/GraphSettingsCard';
import { GraphTriggersPanel } from '@/components/console/graphs/GraphTriggersPanel';
import { GraphRunTimeline } from '@/components/console/graphs/GraphRunTimeline';
import { GraphSimulatePanel } from '@/components/console/graphs/GraphSimulatePanel';
import { GraphValidationBar } from '@/components/console/graphs/GraphValidationBar';
import { freeSpot, type Point } from '@/components/console/graphs/graph-layout';
import { statusKey } from '@/components/console/graphs/graph-copy';
import {
  EMPTY_HISTORY,
  canPublish,
  localFindings,
  newEdgeId,
  newNodeId,
  pushHistory,
  redo,
  skeleton,
  undo,
  withAddedNode,
  withEdge,
  withNode,
  withoutEdge,
  withoutNode,
  type History,
} from '@/components/console/graphs/graph-state';
import { useI18n } from '@/i18n/LocaleProvider';
import type {
  GraphDefinitionView,
  GraphEdgeView,
  GraphNodeKindView,
  GraphNodeView,
} from '@/components/console/graphs/graph-types';

type Tab = 'mine' | 'runs' | 'templates' | 'settings';

/** How long the editor waits after a keystroke before asking the server to validate (§7.2-3). */
const VALIDATE_DEBOUNCE_MS = 400;
/** How long it waits before saving (§7.2-5). */
const AUTOSAVE_MS = 1200;

function emptyDefinition(): GraphDefinitionView {
  // Ids are minted here rather than on the server: the editor needs them before the first save,
  // and a skeleton graph is the one case where the client must invent node ids.
  const entry = newNodeId();
  const step = newNodeId();
  const end = newNodeId();
  return skeleton(
    { entry, step, end },
    [
      { x: 48, y: 48 },
      { x: 352, y: 48 },
      { x: 656, y: 48 },
    ],
  );
}

/**
 * `/console/graphs` (spec GW §7): the member's workbench.
 *
 * Three tabs - my graphs, runs, templates - over one editor. The editor is the interesting part
 * and it follows the design's interaction rules literally: a three-node skeleton instead of an
 * empty canvas, validation that counts while typing but only blocks at publish, `revision` on
 * every save so a concurrent edit is a dialog rather than a loss, and a preview that shows the
 * *real* envelope text.
 */
export function GraphsPanel(): ReactNode {
  const { t } = useI18n();
  const auth = useAuth();
  const toast = useToast();
  const router = useRouter();

  const [tab, setTab] = useState<Tab>('mine');
  const [rows, setRows] = useState<GraphSummaryView[] | null>(null);
  const [templates, setTemplates] = useState<GraphSummaryView[]>([]);
  const [detail, setDetail] = useState<GraphDetailView | null>(null);
  const [definition, setDefinition] = useState<GraphDefinitionView | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [history, setHistory] = useState<History>(EMPTY_HISTORY);
  const [validation, setValidation] = useState<GraphValidateView | null>(null);
  const [revisions, setRevisions] = useState<GraphRevisionView[]>([]);
  const [timeline, setTimeline] = useState<GraphRunTimelineView | null>(null);
  const [planOpen, setPlanOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  // The member's own switch; the gateway switch lives on the settings card. Default on, because
  // `graph_use` means "has not refused", not "the feature is on" (spec GW §5).
  const [graphUse, setGraphUse] = useState(true);

  const loadList = useCallback(async () => {
    setError(null);
    try {
      const page = await listMyGraphs({ limit: 50 });
      setRows(page.rows);
    } catch (failure) {
      if (isAbortError(failure)) return;
      setError(describeApiFailure(failure));
      setRows([]);
    }
  }, []);

  useEffect(() => {
    if (auth.status !== 'authenticated') return;
    void loadList();
    void listTemplates()
      .then(setTemplates)
      .catch(() => setTemplates([]));
    // The switch has to start from what the member actually saved. A failed read keeps the
    // permissive default: the server is the authority and the panel must still open.
    void getAgentPrefs()
      .then((prefs) => setGraphUse(prefs.graphUse))
      .catch(() => setGraphUse(true));
  }, [auth.status, loadList]);

  /** Open one graph: the editor works on a copy, so cancelling loses nothing. */
  const openGraph = useCallback(async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      const loaded = await getMyGraph(id);
      setDetail(loaded);
      setDefinition(loaded.definition);
      setHistory(EMPTY_HISTORY);
      setDirty(false);
      setSelectedId(loaded.definition.nodes[0]?.id ?? null);
      setRevisions(await listMyRevisions(id).catch(() => []));
    } catch (failure) {
      setError(describeApiFailure(failure));
    } finally {
      setBusy(false);
    }
  }, []);

  /**
   * Live validation, debounced (spec GW §7.2-3).
   *
   * It calls the server so the editor and the publish gate agree by construction: a second
   * validator in the browser is a second opinion nobody asked for.
   */
  useEffect(() => {
    if (!detail || !definition || !dirty) return;
    const timer = setTimeout(() => {
      void validateMyGraph(detail.id, definition)
        .then(setValidation)
        .catch(() => setValidation(null));
    }, VALIDATE_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [definition, detail, dirty]);

  const save = useCallback(
    async (definitionToSave: GraphDefinitionView | null = definition) => {
      if (!detail || !definitionToSave) return;
      setBusy(true);
      setError(null);
      try {
        const saved = await updateMyGraph(detail.id, {
          name: detail.name,
          description: detail.description,
          definition: definitionToSave,
          revision: detail.revision,
        });
        setDetail(saved);
        setDefinition(saved.definition);
        setDirty(false);
        toast.push({ tone: 'success', title: t('graph.action.saved') });
        void loadList();
      } catch (failure) {
        // A 409 stays in the header instead of vanishing in a toast (§7.2-5): the member's work
        // is still on screen and they must choose what to do about it.
        setError(describeApiFailure(failure));
      } finally {
        setBusy(false);
      }
    },
    [detail, definition, loadList, t, toast],
  );

  // Autosave, but never silently: the header keeps a permanent status line while it runs.
  useEffect(() => {
    if (!dirty || !detail) return;
    const timer = setTimeout(() => {
      void save();
    }, AUTOSAVE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [dirty, detail, save]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
    };
  }, [dirty]);

  const commit = useCallback(
    (next: GraphDefinitionView, label: string) => {
      setDefinition((current) => {
        if (current) setHistory((stack) => pushHistory(stack, current, label));
        return next;
      });
      setDirty(true);
    },
    [],
  );

  const addNode = useCallback(
    (kind: GraphNodeKindView) => {
      if (!definition) return;
      const at = freeSpot(new Map(definition.nodes.map((node) => [node.id, node.ui ?? { x: 0, y: 0 }])));
      const node = { ...emptyNode(kind), ui: at };
      commit(withAddedNode(definition, node), t('graph.action.addNode'));
      setSelectedId(node.id);
    },
    [commit, definition, t],
  );

  const moveNode = useCallback(
    (id: string, at: Point) => {
      if (!definition) return;
      const node = definition.nodes.find((entry) => entry.id === id);
      if (!node) return;
      // Dragging is not an edit worth a version: it only rewrites the display coordinates.
      setDefinition(withNode(definition, { ...node, ui: at }));
    },
    [definition],
  );

  const onNodeChange = useCallback(
    (node: GraphNodeView) => {
      if (!definition) return;
      commit(withNode(definition, node), t('graph.field.title'));
    },
    [commit, definition, t],
  );

  const onNodeDelete = useCallback(
    (id: string) => {
      if (!definition) return;
      commit(withoutNode(definition, id), t('graph.action.deleteNode'));
      setSelectedId(null);
    },
    [commit, definition, t],
  );

  const onEdgeChange = useCallback(
    (edge: GraphEdgeView) => {
      if (!definition) return;
      commit(withEdge(definition, edge), t('graph.action.addEdge'));
    },
    [commit, definition, t],
  );

  const onEdgeDelete = useCallback(
    (edgeId: string) => {
      if (!definition) return;
      commit(withoutEdge(definition, edgeId), t('graph.action.deleteEdge'));
    },
    [commit, definition, t],
  );

  const keyboard = useCallback(
    (event: globalThis.KeyboardEvent): void => {
      if (!definition) return;
      const target = event.target as HTMLElement | null;
      const typing = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA';
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        const step = event.shiftKey ? redo(history, definition) : undo(history, definition);
        if (step) {
          setHistory(step.history);
          setDefinition(step.definition);
          setDirty(true);
        }
        return;
      }
      if (typing) return;
      if (event.key === 'n') addNode('step');
      if (event.key === 'Enter' && !selectedId) setSelectedId(definition.nodes[0]?.id ?? null);
      if ((event.key === 'Delete' || event.key === 'Backspace') && selectedId) onNodeDelete(selectedId);
    },
    [addNode, definition, history, onNodeDelete, selectedId],
  );

  useEffect(() => {
    window.addEventListener('keydown', keyboard);
    return () => {
      window.removeEventListener('keydown', keyboard);
    };
  }, [keyboard]);

  const selected = useMemo(
    () => definition?.nodes.find((node) => node.id === selectedId) ?? null,
    [definition, selectedId],
  );
  const titles = useMemo(
    () => new Map((definition?.nodes ?? []).map((node) => [node.id, node.title])),
    [definition],
  );
  const publishable = validation ? canPublish(detail?.status ?? 'draft', validation) : false;
  const local = definition ? localFindings(definition) : [];

  if (auth.status === 'loading') return <LoadingBlock label={t('graph.common.loading')} />;
  if (auth.status !== 'authenticated') return <ErrorState message={t('graph.error.load')} />;

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-wrap items-start gap-2">
        <div className="flex flex-col">
          <h1 className="text-lg font-semibold text-text">{t('graph.title')}</h1>
          <p className="text-xs text-muted">{t('graph.subtitle')}</p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              const next = emptyDefinition();
              setDetail(null);
              setDefinition(next);
              setSelectedId(next.nodes[0]?.id ?? null);
              setHistory(EMPTY_HISTORY);
              setDirty(true);
              setTab('mine');
            }}
          >
            <Plus className="size-4" aria-hidden />
            {t('graph.action.new')}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setImportOpen(true)}>
            <FileUp className="size-4" aria-hidden />
            {t('graph.action.import')}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setPlanOpen(true)}>
            <Sparkles className="size-4" aria-hidden />
            {t('graph.action.plan')}
          </Button>
        </div>
      </header>

      <Tabs
        items={[
          { value: 'mine', label: t('graph.tab.mine') },
          { value: 'runs', label: t('graph.tab.runs') },
          { value: 'templates', label: t('graph.tab.templates') },
          { value: 'settings', label: t('graph.tab.settings') },
        ]}
        value={tab}
        onChange={setTab}
        label={t('graph.title')}
        variant="underline"
      />

      {error === null ? null : <ErrorState message={error} />}

      {tab === 'mine' ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            {rows === null ? (
              <LoadingBlock label={t('graph.common.loading')} />
            ) : rows.length === 0 ? (
              <EmptyState title={t('graph.empty.title')} description={t('graph.empty.body')} />
            ) : (
              rows.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => void openGraph(row.id)}
                  className="flex w-64 flex-col gap-1 rounded-md border border-border-strong bg-surface px-3 py-2 text-left hover:border-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-medium text-text">{row.name}</span>
                    <Badge tone={row.status === 'published' ? 'success' : 'neutral'} dot size="sm">
                      {t(statusKey(row.status))}
                    </Badge>
                  </span>
                  <span className="font-mono text-[11px] text-muted">
                    {row.counts.nodes} · {row.counts.edges} · r{row.revision}
                  </span>
                </button>
              ))
            )}
          </div>

          {definition === null ? (
            <GraphCanvas definition={emptyDefinition()} selectedId={null} onSelect={() => undefined} onMove={() => undefined} onEdgeChange={() => undefined} onEdgeDelete={() => undefined} readOnly />
          ) : (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <Field label={t('graph.field.name')}>
                  {(ids) => (
                    <Input
                      {...ids}
                      value={detail?.name ?? ''}
                      placeholder={t('graph.field.namePlaceholder')}
                      maxLength={80}
                      onChange={(event) => {
                        if (!detail) return;
                        setDetail({ ...detail, name: event.target.value });
                        setDirty(true);
                      }}
                    />
                  )}
                </Field>
                <Badge tone={detail?.status === 'published' ? 'success' : 'neutral'} dot>
                  {t(statusKey(detail?.status ?? 'draft'))}
                </Badge>
                <Badge tone="neutral" mono>
                  r{detail?.revision ?? 1}
                </Badge>
                <div className="ml-auto flex items-center gap-1.5">
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={busy}
                    onClick={() => void save()}
                  >
                    {dirty ? t('graph.action.save') : t('graph.action.saved')}
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={!publishable || !detail || detail.id.length === 0}
                    onClick={() => {
                      if (!detail) return;
                      void setMyGraphState(detail.id, detail.status === 'published' ? 'archive' : 'publish')
                        .then((next) => {
                          setDetail(next);
                          void loadList();
                        })
                        .catch((failure: unknown) => setError(describeApiFailure(failure)));
                    }}
                  >
                    {detail?.status === 'published' ? t('graph.action.archive') : t('graph.action.publish')}
                  </Button>
                  {detail?.id ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        void exportMyGraph(detail.id)
                          .then(({ blob, filename }) => {
                            const url = URL.createObjectURL(blob);
                            const anchor = document.createElement('a');
                            anchor.href = url;
                            anchor.download = filename ?? 'graph.json';
                            anchor.click();
                            URL.revokeObjectURL(url);
                          })
                          .catch((failure: unknown) => setError(describeApiFailure(failure)));
                      }}
                    >
                      <FileDown className="size-4" aria-hidden />
                      {t('graph.action.export')}
                    </Button>
                  ) : null}
                  {detail?.id ? (
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => {
                        void deleteMyGraph(detail.id)
                          .then(() => {
                            setDetail(null);
                            setDefinition(null);
                            void loadList();
                          })
                          .catch((failure: unknown) => setError(describeApiFailure(failure)));
                      }}
                    >
                      {t('graph.action.delete')}
                    </Button>
                  ) : null}
                </div>
              </div>

              <GraphValidationBar
                issues={validation?.issues ?? local.length > 0 ? (validation?.issues ?? []) : []}
                definition={definition}
                stats={validation?.stats ?? null}
                onLocate={setSelectedId}
              />
              {local.length > 0 ? (
                <p className="text-[11px] text-muted">
                  {t('graph.validation.pending', { count: local.length })}
                </p>
              ) : null}

              <div className="flex gap-2">
                <GraphPalette onAdd={addNode} hasEntry={definition.nodes.some((node) => node.kind === 'entry')} />
                <GraphCanvas
                  definition={definition}
                  selectedId={selectedId}
                  onSelect={setSelectedId}
                  onMove={moveNode}
                  onEdgeChange={onEdgeChange}
                  onEdgeDelete={onEdgeDelete}
                />
                <GraphInspector node={selected} onChange={onNodeChange} onDelete={onNodeDelete} />
              </div>

              {detail?.id ? (
                <div className="grid gap-2 lg:grid-cols-2">
                  <GraphTriggersPanel graphId={detail.id} />
                  <GraphSimulatePanel graphId={detail.id} />
                  <Card>
                    <CardHeader>
                      <CardTitle>{t('graph.revisions.title')}</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p className="mb-2 text-xs text-muted">{t('graph.revisions.body')}</p>
                      <ul className="flex flex-col gap-1">
                        {revisions.map((revision) => (
                          <li key={revision.revision} className="flex items-center gap-2 text-xs">
                            <span className="font-mono text-muted">r{revision.revision}</span>
                            <span className="truncate text-text">{revision.note || revision.name}</span>
                            <Button
                              variant="link"
                              size="sm"
                              className="ml-auto"
                              onClick={() => {
                                if (!detail) return;
                                void updateMyGraph(detail.id, {
                                  name: revision.name,
                                  definition: detail.definition,
                                  revision: detail.revision,
                                }).then((next) => setDetail(next));
                              }}
                            >
                              {t('graph.revisions.restore')}
                            </Button>
                          </li>
                        ))}
                      </ul>
                    </CardContent>
                  </Card>
                </div>
              ) : null}
            </div>
          )}
        </div>
      ) : null}

      {tab === 'runs' ? (
        <div className="flex flex-col gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              const first = rows?.[0];
              if (!first) return;
              void getRunTimeline(first.id).then(setTimeline).catch(() => setTimeline(null));
            }}
          >
            {t('graph.runs.detail')}
          </Button>
          <GraphRunTimeline timeline={timeline} titles={titles} />
        </div>
      ) : null}

      {tab === 'settings' ? (
        <GraphSettingsCard
          graphUse={graphUse}
          onGraphUse={(value) => {
            setGraphUse(value);
            void patchAgentPrefs({ graphUse: value }).catch((failure: unknown) =>
              setError(describeApiFailure(failure)),
            );
          }}
          isAdmin={auth.isAdmin}
        />
      ) : null}

      {tab === 'templates' ? (
        <div className="flex flex-col gap-2">
          <p className="text-xs text-muted">{t('graph.templates.body')}</p>
          {templates.length === 0 ? (
            <EmptyState title={t('graph.templates.title')} description={t('graph.templates.empty')} />
          ) : (
            templates.map((template) => (
              <div key={template.id} className="flex items-center gap-2 rounded-md border border-border-strong bg-surface px-3 py-2">
                <span className="truncate text-sm text-text">{template.name}</span>
                <span className="ml-auto font-mono text-[11px] text-muted">{template.counts.nodes}</span>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    void adoptTemplate(template.id)
                      .then((created) => {
                        toast.push({ tone: 'success', title: t('graph.action.adopted') });
                        void loadList();
                        void openGraph(created.id);
                      })
                      .catch((failure: unknown) => setError(describeApiFailure(failure)));
                  }}
                >
                  {t('graph.action.adopt')}
                </Button>
              </div>
            ))
          )}
        </div>
      ) : null}

      <GraphPlanDialog
        open={planOpen}
        onClose={() => setPlanOpen(false)}
        onApplied={(created) => {
          setPlanOpen(false);
          toast.push({ tone: 'success', title: t('graph.plan.applied') });
          void loadList();
          void openGraph(created.id);
          router.refresh();
        }}
      />

      {importOpen ? (
        <div className="flex flex-col gap-2 rounded-md border border-border-strong bg-surface p-3">
          <Field label={t('graph.action.import')}>
            {(ids) => (
              <Textarea
                {...ids}
                rows={8}
                value={importText}
                onChange={(event) => setImportText(event.target.value)}
                className="font-mono text-[11px]"
              />
            )}
          </Field>
          <div className="flex items-center gap-1.5">
            <Button
              variant="primary"
              size="sm"
              loading={busy}
              onClick={() => {
                setBusy(true);
                void importMyGraph('pasted.graph.json', importText)
                  .then((created) => {
                    setImportOpen(false);
                    setImportText('');
                    void loadList();
                    void openGraph(created.id);
                  })
                  .catch((failure: unknown) => setError(describeApiFailure(failure)))
                  .finally(() => setBusy(false));
              }}
            >
              {t('graph.action.import')}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setImportOpen(false)}>
              {t('graph.action.cancel')}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** One node with the bounds the server expects, used by the palette. */
function emptyNode(kind: GraphNodeKindView): GraphNodeView {
  return {
    id: newNodeId(),
    kind,
    title: '',
    purpose: '',
    instruction: '',
    doneWhen: '',
    budgetUnits: 400,
    maxVisits: 2,
    timeoutTurns: 3,
  };
}
