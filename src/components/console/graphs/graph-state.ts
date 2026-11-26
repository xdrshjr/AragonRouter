/**
 * The console's decision layer for graphs (spec GW items 74, 76).
 *
 * Everything here is a pure function over the definition: no React, no network, no clock. That
 * is what lets "can this be published", "what does the bar say" and "what should the empty state
 * suggest" be unit-tested without a DOM, and it keeps the canvas component about pixels.
 */
import type {
  GraphDefinitionView,
  GraphEdgeView,
  GraphIssueView,
  GraphNodeKindView,
  GraphNodeView,
  GraphStatusView,
} from '@/components/console/graphs/graph-types';

/* ---- validation aggregation ------------------------------------------------------- */

export interface IssueGroup {
  code: string;
  path: string;
  message: string;
  /** The node an issue points at, when its path names one (`nodes.n_ab12cd34`, `nodes[2].title`). */
  nodeId: string | null;
}

/**
 * Turn validator paths into something the bar can jump to.
 *
 * The server reports `nodes.<id>.title` for shape problems and `nodes[2].title` for index-based
 * ones, so both are mapped: a click on an issue must always land on a node, never on nothing.
 */
export function groupIssues(issues: readonly GraphIssueView[], definition: GraphDefinitionView): IssueGroup[] {
  return issues.map((issue) => {
    const direct = /^nodes\.(n_[0-9a-f]{8})/.exec(issue.path);
    if (direct?.[1]) return { ...issue, nodeId: direct[1] };
    const indexed = /^nodes\[(\d+)\]/.exec(issue.path);
    if (indexed?.[1]) {
      const node = definition.nodes[Number(indexed[1])];
      return { ...issue, nodeId: node?.id ?? null };
    }
    const edgeIndex = /^edges\[(\d+)\]/.exec(issue.path);
    if (edgeIndex?.[1]) {
      const edge = definition.edges[Number(edgeIndex[1])];
      return { ...issue, nodeId: edge?.from ?? null };
    }
    return { ...issue, nodeId: null };
  });
}

/** Publishing needs a clean validation *and* at least one end node: never publish a dead end. */
export function canPublish(
  status: GraphStatusView,
  validation: { ok: boolean; issues: readonly GraphIssueView[] },
): boolean {
  if (status === 'archived') return false;
  return validation.ok && validation.issues.length === 0;
}

/* ---- local, zero-cost pre-checks -------------------------------------------------- */

export interface LocalFinding {
  path: string;
  message: string;
}

/**
 * The checks the editor can do without the server, run on every keystroke.
 *
 * They are deliberately a *subset*: anything that needs the whole graph (cycles, reachability) is
 * the server's `validateGraph`, and duplicating it here would be a second implementation that
 * drifts. What is here is only what a typing member wants to see immediately.
 */
export function localFindings(definition: GraphDefinitionView): LocalFinding[] {
  const out: LocalFinding[] = [];
  const entries = definition.nodes.filter((node) => node.kind === 'entry');
  const ends = definition.nodes.filter((node) => node.kind === 'end');
  if (entries.length !== 1) out.push({ path: 'nodes', message: 'exactly one entry node is required' });
  if (ends.length === 0) out.push({ path: 'nodes', message: 'at least one end node is required' });
  for (const node of definition.nodes) {
    if (node.title.trim().length === 0) out.push({ path: `nodes.${node.id}.title`, message: 'title is empty' });
    if (node.purpose.trim().length === 0) out.push({ path: `nodes.${node.id}.purpose`, message: 'goal is empty' });
    if (node.doneWhen.trim().length === 0) {
      out.push({ path: `nodes.${node.id}.doneWhen`, message: 'done-when is empty' });
    }
    if (node.kind !== 'end') {
      const outgoing = definition.edges.filter((edge) => edge.from === node.id);
      if (outgoing.length === 0) out.push({ path: `nodes.${node.id}`, message: 'this step leads nowhere' });
    }
  }
  return out;
}

/* ---- graph editing (pure) --------------------------------------------------------- */

/**
 * A client-side node id: `n_` + 8 hex, the same shape the validator enforces.
 *
 * The browser mints it (rather than the server) because the editor needs an id the moment a
 * palette entry is clicked - a node without one cannot be selected, dragged or edited. It uses
 * `crypto.getRandomValues`, which is available in every supported browser and in Node 22, so
 * the same helper works in a test.
 */
export function newNodeId(): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  let out = '';
  for (const byte of bytes) out += (byte % 16).toString(16);
  return `n_${out}`;
}

/** The edge counterpart of {@link newNodeId}. */
export function newEdgeId(): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  let out = '';
  for (const byte of bytes) out += (byte % 16).toString(16);
  return `e_${out}`;
}

/** A brand-new node of `kind`, with sane bounds so the server never has to clamp it. */
export function newNode(kind: GraphNodeKindView, id: string, at: { x: number; y: number }): GraphNodeView {
  const titles: Record<GraphNodeKindView, string> = {
    entry: 'Start',
    step: 'New step',
    branch: 'Decide',
    tool: 'Call a capability',
    approval: 'Wait for approval',
    join: 'Join',
    end: 'End',
  };
  return {
    id,
    kind,
    title: titles[kind],
    purpose: '',
    instruction: '',
    doneWhen: '',
    budgetUnits: 400,
    maxVisits: kind === 'end' ? 1 : 2,
    timeoutTurns: 3,
    ui: at,
  };
}

/** Replace one node, keeping the list order (order is what the canvas reads). */
export function withNode(definition: GraphDefinitionView, node: GraphNodeView): GraphDefinitionView {
  const nodes = definition.nodes.map((entry) => (entry.id === node.id ? node : entry));
  return { ...definition, nodes };
}

/** Append a node and, when it is an `entry`, adopt it as the entry. */
export function withAddedNode(definition: GraphDefinitionView, node: GraphNodeView): GraphDefinitionView {
  const nodes = [...definition.nodes, node];
  if (node.kind !== 'entry') return { ...definition, nodes };
  // A second entry would make the graph invalid, so the new one replaces the old one's role and
  // the previous entry becomes a plain step - the least surprising thing a click can do.
  const demoted = nodes.map((entry) =>
    entry.id !== node.id && entry.kind === 'entry' ? { ...entry, kind: 'step' as GraphNodeKindView } : entry,
  );
  return { ...definition, nodes: demoted, entryNodeId: node.id };
}

/**
 * Delete a node and everything attached to it.
 *
 * Dangling edges are the one thing a delete must never leave behind: the validator would reject
 * the whole graph and the member would see "3 problems" after a single click.
 */
export function withoutNode(definition: GraphDefinitionView, nodeId: string): GraphDefinitionView {
  const nodes = definition.nodes.filter((node) => node.id !== nodeId);
  const edges = definition.edges.filter((edge) => edge.from !== nodeId && edge.to !== nodeId);
  const entryNodeId = definition.entryNodeId === nodeId ? nodes.find((node) => node.kind === 'entry')?.id ?? '' : definition.entryNodeId;
  return { ...definition, nodes, edges, entryNodeId };
}

export function withEdge(definition: GraphDefinitionView, edge: GraphEdgeView): GraphDefinitionView {
  const edges = definition.edges.filter((entry) => entry.id !== edge.id);
  return { ...definition, edges: [...edges, edge] };
}

export function withoutEdge(definition: GraphDefinitionView, edgeId: string): GraphDefinitionView {
  return { ...definition, edges: definition.edges.filter((edge) => edge.id !== edgeId) };
}

/** True when `from → to` would be a second, identical connection (ignored by the canvas). */
export function hasEdge(definition: GraphDefinitionView, from: string, to: string): boolean {
  return definition.edges.some((edge) => edge.from === from && edge.to === to);
}

/* ---- undo stack ------------------------------------------------------------------- */

export interface HistoryEntry {
  definition: GraphDefinitionView;
  label: string;
}

export interface History {
  past: HistoryEntry[];
  future: HistoryEntry[];
}

export const EMPTY_HISTORY: History = { past: [], future: [] };
const HISTORY_LIMIT = 50;

/** Push the *previous* definition: undo restores it, redo replays what was replaced. */
export function pushHistory(history: History, current: GraphDefinitionView, label: string): History {
  const past = [...history.past, { definition: current, label }].slice(-HISTORY_LIMIT);
  return { past, future: [] };
}

export function undo(
  history: History,
  current: GraphDefinitionView,
): { history: History; definition: GraphDefinitionView } | null {
  const previous = history.past[history.past.length - 1];
  if (!previous) return null;
  return {
    history: {
      past: history.past.slice(0, -1),
      future: [...history.future, { definition: current, label: previous.label }],
    },
    definition: previous.definition,
  };
}

export function redo(
  history: History,
  current: GraphDefinitionView,
): { history: History; definition: GraphDefinitionView } | null {
  const next = history.future[history.future.length - 1];
  if (!next) return null;
  return {
    history: {
      past: [...history.past, { definition: current, label: next.label }],
      future: history.future.slice(0, -1),
    },
    definition: next.definition,
  };
}

/* ---- the 3-node skeleton ---------------------------------------------------------- */

/**
 * The first screen is never an empty canvas (spec GW §7.2-1).
 *
 * A new graph opens as entry → step → end with the three sentences a member must fill in, so
 * "publish" is three edits away rather than a design exercise.
 */
export function skeleton(ids: { entry: string; step: string; end: string }, positions: { x: number; y: number }[]): GraphDefinitionView {
  const [first, second, third] = positions;
  const nodes: GraphNodeView[] = [
    {
      ...newNode('entry', ids.entry, first ?? { x: 48, y: 48 }),
      purpose: 'Start the workflow.',
      doneWhen: 'The request is understood well enough to begin.',
    },
    {
      ...newNode('step', ids.step, second ?? { x: 352, y: 48 }),
      purpose: 'Do the work.',
      doneWhen: 'The work is finished and its result is visible.',
    },
    {
      ...newNode('end', ids.end, third ?? { x: 656, y: 48 }),
      purpose: 'Finish the workflow.',
      doneWhen: 'The workflow can stop.',
    },
  ];
  return {
    version: 1,
    entryNodeId: ids.entry,
    nodes,
    edges: [
      { id: `e_${ids.entry.slice(2, 10)}`, from: ids.entry, to: ids.step, label: 'then', when: null },
      { id: `e_${ids.step.slice(2, 10)}`, from: ids.step, to: ids.end, label: 'then', when: null },
    ],
    variables: [],
  };
}

/** Empty-state suggestions: three sentences that make a good first graph. */
export const EMPTY_SUGGESTIONS: readonly string[] = [
  'graph.empty.suggest.review',
  'graph.empty.suggest.research',
  'graph.empty.suggest.release',
];

/** The class list of a kind badge: one colour per role, no new palette entries. */
export function kindTone(kind: GraphNodeKindView): string {
  if (kind === 'entry') return 'text-emerald-300 border-emerald-400/40';
  if (kind === 'end') return 'text-rose-300 border-rose-400/40';
  if (kind === 'branch') return 'text-amber-300 border-amber-400/40';
  if (kind === 'approval') return 'text-violet-300 border-violet-400/40';
  if (kind === 'tool') return 'text-sky-300 border-sky-400/40';
  if (kind === 'join') return 'text-cyan-300 border-cyan-400/40';
  return 'text-neutral-300 border-neutral-500/40';
}
