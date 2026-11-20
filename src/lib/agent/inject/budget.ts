import type { GeneLine, MemoryLine, ReviewLine } from '@/lib/agent/inject/blocks';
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

export interface BudgetInput {
  review: ReviewLine | null;
  pinned: readonly MemoryCandidate[];
  related: readonly MemoryCandidate[];
  genes: readonly GeneCandidate[];
  limits: BudgetLimits;
}

export interface BudgetPlan {
  review: boolean;
  memories: { id: string; units: number; pinned: boolean }[];
  genes: { id: string; tier: 1 | 2; score: number; units: number }[];
  degraded: { id: string; kind: 'gene' | 'memory'; reason: 'budget' }[];
  units: number;
}

export interface Allocation {
  review: ReviewLine | null;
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
 * Spend the injection budget in priority order (spec 5.4.2): review, pinned memories, gene
 * bodies, related memories, gene one-liners. A gene whose body does not fit is demoted to a
 * one-line preview before it is dropped. Pure; never throws.
 */
export function allocateBudget(input: BudgetInput): Allocation {
  const ledger = new Ledger(input.limits.totalUnits);
  const plan: BudgetPlan = { review: false, memories: [], genes: [], degraded: [], units: 0 };
  const review = allocateReview(input, ledger, plan);
  const pinned = allocatePinned(input, ledger, plan);
  const pinnedUsed = plan.memories.reduce((sum, entry) => sum + entry.units, 0);
  const bodies = allocateGeneBodies(input, ledger, plan);
  const related = allocateRelated(input, ledger, plan, pinnedUsed);
  const previews = allocatePreviews(input, ledger, plan, new Set(bodies.map((gene) => gene.id)));
  plan.units = ledger.used;
  return { review, memories: [...pinned, ...related], genes: [...bodies, ...previews], plan };
}
