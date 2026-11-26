import type { CapabilityBlock, CapabilityPlan } from '@/lib/agent/capability/types';
import { compileNode, type GraphLine } from '@/lib/agent/graph/compile';
import type { GraphDefinition, GraphForm } from '@/lib/agent/graph/types';
import type { GeneLine, GuidanceLine, MemoryLine, ReviewLine, SkillLine } from '@/lib/agent/inject/blocks';
import type { CapabilityId } from '@/lib/media/types';
import { clip, clipUnits, unitsOf } from '@/lib/agent/text';

const BODY_UNITS = 700;
const RELATED_MEMORY_UNITS = 500;
const RELATED_MEMORY_COUNT = 3;
const PREVIEW_UNITS = 220;
const PINNED_SHARE = 0.6;

export interface BudgetLimits {
  totalUnits: number;
  reviewMaxChars: number;
  memoryUnits: number;
  geneUnits: number;
  bodyTopK: number;
  /** Sub-pool of organization guidance; absent means 0 (iteration-2 behaviour). */
  guidanceUnits?: number;
  /** Sub-pool of capability cards; absent means 0 (no card is ever placed without one). */
  capabilityUnits?: number;
  /** Sub-pool of skill cards; absent means 0 (spec SK 5.5, iteration-3 behaviour). */
  skillUnits?: number;
  /** Ceiling of one `full` skill card; over it the card is demoted to `compact`. */
  skillBodyUnits?: number;
  /**
   * Sub-pool of the graph segment; absent means 0 (spec GW 2.5). It is the LAST pool to spend,
   * so a graph can never starve genes, memory, guidance or skills (AC-GW-16).
   */
  graphUnits?: number;
}

/** What the graph layer asks the allocator to place: one node, never a whole graph. */
export interface GraphCandidate {
  definition: GraphDefinition;
  workflowTitle: string;
  nodeId: string;
  runId: string;
  stepIndex: number;
  stepTotal: number;
  /** The graph itself, so a drop can be attributed without a second read. */
  workflowId: string;
  scope: 'user' | 'platform';
}

export interface GeneCandidate {
  id: string;
  type: string;
  name: string;
  trigger: string;
  body: string;
  score: number;
}

export interface MemoryCandidate {
  id: string;
  title: string;
  body: string;
  score: number;
}

export interface GuidanceCandidate {
  id: string;
  title: string;
  body: string;
  always: boolean;
  score: number;
}

/** One skill candidate: both card forms, already rendered and escaped. */
export interface SkillCardCandidate {
  id: string;
  slug: string;
  full: string;
  compact: string;
  score: number;
  pinned: boolean;
}

export interface BudgetInput {
  review: ReviewLine | null;
  /** What capability awareness wants to say; the allocator decides which form fits. */
  capability?: CapabilityPlan | null;
  /** Already ordered: `always` entries first, then the retrieved ones by score. */
  guidance?: readonly GuidanceCandidate[];
  pinned: readonly MemoryCandidate[];
  related: readonly MemoryCandidate[];
  genes: readonly GeneCandidate[];
  /** Already ordered by the selector: promoted, then pinned, then by score. */
  skills?: readonly SkillCardCandidate[];
  /** The graph's current node, when a run is live for this conversation (spec GW 2.5). */
  graph?: GraphCandidate | null;
  limits: BudgetLimits;
}

export interface BudgetPlan {
  review: boolean;
  memories: { id: string; units: number; pinned: boolean }[];
  genes: { id: string; tier: 1 | 2; score: number; units: number }[];
  guidance: { id: string; units: number; always: boolean }[];
  /** One row per placed card (`form`), or one `text` row per capability of a reminder. */
  capability: { id: CapabilityId; units: number; form: 'full' | 'compact' | 'text' }[];
  /** One row per placed card, with the form that fit (spec SK 5.5). */
  skill: { id: string; units: number; form: 'full' | 'compact'; score: number }[];
  /**
   * The one graph node placed (spec GW 2.5): at most one entry, `form` says which shape fit.
   * Empty when the sub-pool was not available or nothing fitted.
   */
  graph: { id: string; units: number; form: GraphForm; runId: string; nodeId: string }[];
  degraded: {
    id: string;
    kind: 'gene' | 'memory' | 'guidance' | 'capability' | 'skill' | 'graph';
    reason: 'budget';
  }[];
  units: number;
}

export interface Allocation {
  review: ReviewLine | null;
  capability: CapabilityBlock | null;
  skills: SkillLine[];
  /** The one graph node that fitted, or `null` (spec GW 2.5). */
  graph: GraphLine | null;
  guidance: GuidanceLine[];
  memories: MemoryLine[];
  genes: GeneLine[];
  plan: BudgetPlan;
}

/** Running balance: every grant is clipped to what is left, nothing ever throws. */
class Ledger {
  used = 0;
  constructor(private readonly total: number) {}
  get left(): number {
    return Math.max(0, this.total - this.used);
  }
  spend(units: number): void {
    this.used += units;
  }
}

function allocateReview(input: BudgetInput, ledger: Ledger, plan: BudgetPlan): ReviewLine | null {
  if (!input.review) return null;
  const text = clip(input.review.text, input.limits.reviewMaxChars);
  const units = unitsOf(text);
  if (units === 0 || units > ledger.left) return null;
  ledger.spend(units);
  plan.review = true;
  return { ...input.review, text };
}

/** Units the pinned memories are entitled to: guidance may never squeeze them out (RV3-2). */
function pinnedReserve(input: BudgetInput): number {
  const wanted = input.pinned.reduce(
    (sum, memory) => sum + unitsOf(clipUnits(memory.body, BODY_UNITS)) + unitsOf(memory.title),
    0,
  );
  return Math.min(wanted, Math.floor(input.limits.memoryUnits * PINNED_SHARE));
}

/** Nothing of a plan fits: record every capability it named as degraded. */
function degradeCapability(cap: CapabilityPlan, plan: BudgetPlan): null {
  for (const id of cap.ids) plan.degraded.push({ id, kind: 'capability', reason: 'budget' });
  return null;
}

type CardForm = 'full' | 'compact';

function pickForm(
  sizes: { full: number; compact: number },
  room: number,
  fullCeiling: number = Number.MAX_SAFE_INTEGER,
): CardForm | null {
  if (sizes.full <= room && sizes.full <= fullCeiling) return 'full';
  return sizes.compact <= room ? 'compact' : null;
}

/** Place the cards of a `card` plan: each in full, else compact, else not at all. */
function placeCards(cap: CapabilityPlan, pool: number, plan: BudgetPlan): { spent: number; texts: string[] } {
  let spent = unitsOf(cap.head);
  const texts: string[] = [];
  for (const item of cap.items) {
    const sizes = { full: unitsOf(item.full), compact: unitsOf(item.compact) };
    const form = pickForm(sizes, pool - spent);
    if (!form) {
      plan.degraded.push({ id: item.id, kind: 'capability', reason: 'budget' });
      continue;
    }
    spent += sizes[form];
    texts.push(form === 'full' ? item.full : item.compact);
    plan.capability.push({ id: item.id, units: sizes[form], form });
  }
  return { spent, texts };
}

/**
 * Capability cards have their own sub-pool right after the review (spec CA 5.8). The shared
 * head must fit first; then each card is placed in full, else in its compact form, else not at
 * all: a card is never cut, because half a call shape is worse than none (CA-INV-6). Pinned
 * memories keep their reserve, exactly as for organization guidance.
 */
function allocateCapability(
  input: BudgetInput,
  ledger: Ledger,
  plan: BudgetPlan,
): CapabilityBlock | null {
  const cap = input.capability;
  if (!cap || cap.ids.length === 0) return null;
  const room = Math.max(0, ledger.left - pinnedReserve(input));
  const pool = Math.min(input.limits.capabilityUnits ?? 0, room);
  const headUnits = unitsOf(cap.head);
  if (headUnits > pool) return degradeCapability(cap, plan);
  if (cap.mode === 'continue' || cap.mode === 'pointer' || cap.mode === 'menu') {
    ledger.spend(headUnits);
    // The head is the whole text: it is charged once, to the first capability it names.
    cap.ids.forEach((id, index) => plan.capability.push({ id, units: index === 0 ? headUnits : 0, form: 'text' }));
    return { mode: cap.mode, text: cap.head, version: cap.version };
  }
  const { spent, texts } = placeCards(cap, pool, plan);
  if (texts.length === 0) return null;
  const first = plan.capability[0];
  if (first) first.units += headUnits;
  ledger.spend(spent);
  return { mode: cap.mode, text: [cap.head, ...texts].join('\n'), version: cap.version };
}

/**
 * Skill cards have their own sub-pool between the capability cards and organization guidance
 * (spec SK 5.5). A card is placed in full, else in its compact form, else skipped whole and
 * recorded: half a procedure is worse than none (SK-INV-6). Pinned memories keep their
 * reserve, exactly as for capability and guidance.
 */
function allocateSkills(input: BudgetInput, ledger: Ledger, plan: BudgetPlan): SkillLine[] {
  const candidates = input.skills ?? [];
  if (candidates.length === 0) return [];
  const room = Math.max(0, ledger.left - pinnedReserve(input));
  const pool = Math.min(input.limits.skillUnits ?? 0, room);
  const out: SkillLine[] = [];
  let spent = 0;
  for (const card of candidates) {
    const sizes = {
      full: unitsOf(card.full),
      compact: unitsOf(card.compact),
    };
    const form = pickForm(sizes, pool - spent, input.limits.skillBodyUnits ?? sizes.full);
    if (!form) {
      plan.degraded.push({ id: card.id, kind: 'skill', reason: 'budget' });
      continue;
    }
    spent += sizes[form];
    out.push({ id: card.id, slug: card.slug, text: form === 'full' ? card.full : card.compact });
    plan.skill.push({ id: card.id, units: sizes[form], form, score: card.score });
  }
  ledger.spend(spent);
  return out;
}

/**
 * Organization guidance has its own hard cap and goes right after the review. An entry that does
 * not fit is skipped whole and recorded: a truncated rule is more dangerous than a missing one.
 */
function allocateGuidance(input: BudgetInput, ledger: Ledger, plan: BudgetPlan): GuidanceLine[] {
  const candidates = input.guidance ?? [];
  if (candidates.length === 0) return [];
  const room = Math.max(0, ledger.left - pinnedReserve(input));
  const pool = Math.min(input.limits.guidanceUnits ?? 0, room);
  const out: GuidanceLine[] = [];
  let spent = 0;
  for (const entry of candidates) {
    const units = unitsOf(entry.title) + unitsOf(entry.body);
    if (spent + units > pool) {
      plan.degraded.push({ id: entry.id, kind: 'guidance', reason: 'budget' });
      continue;
    }
    spent += units;
    out.push({ id: entry.id, title: entry.title, body: entry.body });
    plan.guidance.push({ id: entry.id, units, always: entry.always });
  }
  ledger.spend(spent);
  return out;
}

function allocatePinned(input: BudgetInput, ledger: Ledger, plan: BudgetPlan): MemoryLine[] {
  const out: MemoryLine[] = [];
  const pool = Math.min(Math.floor(input.limits.memoryUnits * PINNED_SHARE), ledger.left);
  let spent = 0;
  for (const memory of input.pinned) {
    const body = clipUnits(memory.body, BODY_UNITS);
    const units = unitsOf(body) + unitsOf(memory.title);
    if (spent + units > pool) {
      plan.degraded.push({ id: memory.id, kind: 'memory', reason: 'budget' });
      continue;
    }
    spent += units;
    out.push({ id: memory.id, title: memory.title, body, pinned: true });
    plan.memories.push({ id: memory.id, units, pinned: true });
  }
  ledger.spend(spent);
  return out;
}

function allocateGeneBodies(input: BudgetInput, ledger: Ledger, plan: BudgetPlan): GeneLine[] {
  const out: GeneLine[] = [];
  const pool = Math.min(input.limits.geneUnits, ledger.left);
  let spent = 0;
  const bodies = input.genes.slice(0, input.limits.bodyTopK);
  for (const gene of bodies) {
    const body = clipUnits(gene.body, BODY_UNITS);
    const units = unitsOf(body) + unitsOf(gene.name) + unitsOf(gene.trigger);
    if (spent + units > pool) continue;
    spent += units;
    out.push({ id: gene.id, type: gene.type, name: gene.name, trigger: gene.trigger, body });
    plan.genes.push({ id: gene.id, tier: 2, score: gene.score, units });
  }
  ledger.spend(spent);
  return out;
}

function allocateRelated(input: BudgetInput, ledger: Ledger, plan: BudgetPlan, pinnedUsed: number): MemoryLine[] {
  const out: MemoryLine[] = [];
  const pool = Math.min(Math.max(0, input.limits.memoryUnits - pinnedUsed), ledger.left);
  let spent = 0;
  for (const memory of input.related.slice(0, RELATED_MEMORY_COUNT)) {
    const body = clipUnits(memory.body, RELATED_MEMORY_UNITS);
    const units = unitsOf(body) + unitsOf(memory.title);
    if (spent + units > pool) {
      plan.degraded.push({ id: memory.id, kind: 'memory', reason: 'budget' });
      continue;
    }
    spent += units;
    out.push({ id: memory.id, title: memory.title, body, pinned: false });
    plan.memories.push({ id: memory.id, units, pinned: false });
  }
  ledger.spend(spent);
  return out;
}

/**
 * The graph segment (spec GW 2.5): the LAST pool to be spent, so it can never starve genes,
 * memory, guidance, capability cards or skill cards (AC-GW-16). One node is placed, in `full`
 * form, else in `compact`, else not at all - and the drop is recorded as `degraded{graph}` so
 * "the graph was triggered but never reached the model" is an observable fact.
 */
function allocateGraph(input: BudgetInput, ledger: Ledger, plan: BudgetPlan): GraphLine | null {
  const candidate = input.graph;
  if (!candidate) return null;
  const pool = Math.min(input.limits.graphUnits ?? 0, ledger.left);
  if (pool <= 0) {
    plan.degraded.push({ id: candidate.nodeId, kind: 'graph', reason: 'budget' });
    return null;
  }
  const compiled = compileNode(candidate, { graphUnits: pool });
  if (!compiled.line || !compiled.form) {
    plan.degraded.push({ id: candidate.nodeId, kind: 'graph', reason: 'budget' });
    return null;
  }
  ledger.spend(compiled.units);
  plan.graph.push({
    id: candidate.nodeId,
    units: compiled.units,
    form: compiled.form,
    runId: candidate.runId,
    nodeId: candidate.nodeId,
  });
  return compiled.line;
}

function allocatePreviews(
  input: BudgetInput,
  ledger: Ledger,
  plan: BudgetPlan,
  taken: ReadonlySet<string>,
): GeneLine[] {
  const out: GeneLine[] = [];
  let spent = 0;
  for (const gene of input.genes) {
    if (taken.has(gene.id)) continue;
    const line = clipUnits(`${gene.name} ${gene.trigger}`.trim(), PREVIEW_UNITS);
    const units = unitsOf(line);
    if (spent + units > ledger.left) {
      plan.degraded.push({ id: gene.id, kind: 'gene', reason: 'budget' });
      continue;
    }
    spent += units;
    out.push({ id: gene.id, type: gene.type, name: gene.name, trigger: gene.trigger, body: null });
    plan.genes.push({ id: gene.id, tier: 1, score: gene.score, units });
  }
  ledger.spend(spent);
  return out;
}

/**
 * Spend the injection budget in priority order (spec 5.4.2, P3-5.4): review, capability cards,
 * organization guidance (own sub-pool), pinned memories, gene
 * bodies, related memories, gene one-liners. A gene whose body does not fit is demoted to a
 * one-line preview before it is dropped. Pure; never throws.
 */
export function allocateBudget(input: BudgetInput): Allocation {
  const ledger = new Ledger(input.limits.totalUnits);
  const plan: BudgetPlan = {
    review: false,
    guidance: [],
    capability: [],
    skill: [],
    graph: [],
    memories: [],
    genes: [],
    degraded: [],
    units: 0,
  };
  const review = allocateReview(input, ledger, plan);
  const capability = allocateCapability(input, ledger, plan);
  const skills = allocateSkills(input, ledger, plan);
  const guidance = allocateGuidance(input, ledger, plan);
  const pinned = allocatePinned(input, ledger, plan);
  const pinnedUsed = plan.memories.reduce((sum, entry) => sum + entry.units, 0);
  const bodies = allocateGeneBodies(input, ledger, plan);
  const related = allocateRelated(input, ledger, plan, pinnedUsed);
  const previews = allocatePreviews(input, ledger, plan, new Set(bodies.map((gene) => gene.id)));
  // Graph last, by design: every pool above it has already been served (AC-GW-16).
  const graph = allocateGraph(input, ledger, plan);
  plan.units = ledger.used;
  return {
    review,
    capability,
    skills,
    graph,
    guidance,
    memories: [...pinned, ...related],
    genes: [...bodies, ...previews],
    plan,
  };
}
