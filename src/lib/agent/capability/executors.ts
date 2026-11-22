import { CAPABILITY_LIMITS } from '@/lib/agent/limits';

/**
 * What the client's Agent can use to send an HTTP POST (spec CA 5.6): `shell` and `script` can
 * call the capability API; `get_only` (a fetch tool) and `none` cannot, so they only receive a
 * pointer to the Studio page. Telling an Agent to do something it has no hands for just burns
 * its turns.
 */
export type ExecutorClass = 'shell' | 'script' | 'get_only' | 'none';

export const EXECUTOR_CLASSES: readonly ExecutorClass[] = ['shell', 'script', 'get_only', 'none'];

/** Substring match: a name that merely contains one of these is a shell. */
const SHELL_TERMS: readonly string[] = [
  'bash',
  'shell',
  'terminal',
  'powershell',
  'pwsh',
  'run_command',
  'execute_command',
  'run_terminal_cmd',
  'local_shell',
];

/** Long terms match as substrings; short ones only as whole `_`-separated words. */
const SCRIPT_TERMS: readonly string[] = ['python', 'code_interpreter', 'execute_code', 'jupyter', 'repl', 'node'];
const SCRIPT_WHOLE_WORD_ONLY: ReadonlySet<string> = new Set(['repl', 'node']);

const GET_ONLY_TERMS: readonly string[] = [
  'webfetch',
  'web_fetch',
  'fetch',
  'fetch_url',
  'browse',
  'web_search',
  'read_url',
];
const GET_ONLY_WHOLE_WORD_ONLY: ReadonlySet<string> = new Set(['fetch', 'browse']);

/** `mcp__server__Tool-Name` -> `tool_name`; the server part is a label, not a capability. */
export function normalizeToolName(name: string): string {
  const last = name.split('__').filter(Boolean).pop() ?? name;
  return last.toLowerCase().replace(/[-\s]+/g, '_');
}

function matchesTerm(name: string, term: string, wholeWordOnly: ReadonlySet<string>): boolean {
  if (name === term) return true;
  if (wholeWordOnly.has(term)) return name.split('_').includes(term);
  return name.includes(term);
}

function classifyName(name: string): ExecutorClass {
  if (SHELL_TERMS.some((term) => name.includes(term))) return 'shell';
  if (SCRIPT_TERMS.some((term) => matchesTerm(name, term, SCRIPT_WHOLE_WORD_ONLY))) return 'script';
  if (GET_ONLY_TERMS.some((term) => matchesTerm(name, term, GET_ONLY_WHOLE_WORD_ONLY))) return 'get_only';
  return 'none';
}

const RANK: Record<ExecutorClass, number> = { shell: 3, script: 2, get_only: 1, none: 0 };

/** The best executor among the tools: shell beats script beats a GET-only fetch. */
export function classifyExecutor(toolNames: readonly string[]): ExecutorClass {
  let best: ExecutorClass = 'none';
  for (const raw of toolNames) {
    const verdict = classifyName(normalizeToolName(raw));
    if (RANK[verdict] > RANK[best]) best = verdict;
  }
  return best;
}

/** True when the tool name is in none of the tables: candidates for extending them. */
export function isUnclassifiedTool(name: string): boolean {
  return classifyName(normalizeToolName(name)) === 'none';
}

export interface UnclassifiedToolRow {
  name: string;
  count: number;
}

/** Bounded, in-process, names and counts only (spec CA S-13): nothing identifies a user. */
export class UnclassifiedToolCounter {
  private readonly counts = new Map<string, number>();

  constructor(private readonly capacity: number = CAPABILITY_LIMITS.unclassifiedToolCap) {}

  note(names: readonly string[]): void {
    for (const raw of names) {
      if (!isUnclassifiedTool(raw)) continue;
      const name = normalizeToolName(raw).slice(0, CAPABILITY_LIMITS.toolNameMax);
      const next = (this.counts.get(name) ?? 0) + 1;
      this.counts.delete(name);
      this.counts.set(name, next);
    }
    while (this.counts.size > this.capacity) {
      const oldest = this.counts.keys().next().value;
      if (oldest === undefined) break;
      this.counts.delete(oldest);
    }
  }

  /** Names seen at least `minCount` times, most frequent first. */
  list(minCount: number, limit: number): UnclassifiedToolRow[] {
    return [...this.counts.entries()]
      .filter(([, count]) => count >= minCount)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, limit)
      .map(([name, count]) => ({ name, count }));
  }

  get size(): number {
    return this.counts.size;
  }
}

/** How often each class was met on a request that wanted a capability (memory only). */
const classCounts: Record<ExecutorClass, number> = { shell: 0, script: 0, get_only: 0, none: 0 };

export function recordExecutorClass(executor: ExecutorClass): void {
  classCounts[executor] += 1;
}

export function executorClassCounts(): Record<ExecutorClass, number> {
  return { ...classCounts };
}

let shared = new UnclassifiedToolCounter();

export function unclassifiedTools(): UnclassifiedToolCounter {
  return shared;
}

export function resetUnclassifiedToolsForTests(): void {
  shared = new UnclassifiedToolCounter();
  for (const executor of EXECUTOR_CLASSES) classCounts[executor] = 0;
}
