import { AGENT_LIMITS, CLIENT_ENVELOPE_TAGS, CLIENT_UNWRAP_TAGS } from '@/lib/agent/limits';

/** Only the beginning of a message is looked at: a client envelope opens the message. */
const HEAD_CHARS = 600;
const LEADING_TAG = /^\s*<([a-z][a-z0-9_-]{2,40})[ >]/;

/** Everyday HTML, Markdown and generic-type spellings that are never a client envelope. */
const IGNORED_TAGS: ReadonlySet<string> = new Set([
  'div', 'span', 'html', 'body', 'head', 'script', 'style', 'table', 'tbody', 'thead',
  'img', 'br', 'hr', 'pre', 'code', 'ul', 'ol', 'li', 'em', 'strong', 'blockquote',
  'details', 'summary', 'section', 'article', 'header', 'footer', 'nav', 'main', 'form',
  'input', 'button', 'label', 'select', 'option', 'textarea', 'iframe', 'svg', 'path',
  'string', 'number', 'boolean', 'array', 'object', 'any', 'void', 'null', 'map', 'set',
  'list', 'dict', 'tuple', 'promise', 'record', 'partial', 'readonly',
]);

const KNOWN_TAGS: ReadonlySet<string> = new Set([...CLIENT_ENVELOPE_TAGS, ...CLIENT_UNWRAP_TAGS]);

export interface UnknownTagRow {
  tag: string;
  count: number;
}

/** Bounded, in-process, names and counts only: no content, no user, no key. */
export class UnknownTagCounter {
  private readonly counts = new Map<string, number>();

  constructor(private readonly capacity: number = AGENT_LIMITS.unknownTagCap) {}

  /** Count the wrapper tag the message opens with, when it is a closed, unlisted one. */
  note(messageText: string): void {
    const head = messageText.slice(0, HEAD_CHARS);
    const match = LEADING_TAG.exec(head);
    const name = match?.[1];
    if (!name || IGNORED_TAGS.has(name) || KNOWN_TAGS.has(name)) return;
    if (!hasClosingTag(messageText, name)) return;
    this.bump(name);
  }

  /** Tags seen at least `minCount` times, most frequent first. */
  list(minCount: number, limit: number): UnknownTagRow[] {
    return [...this.counts.entries()]
      .filter(([, count]) => count >= minCount)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, limit)
      .map(([tag, count]) => ({ tag, count }));
  }

  clear(): void {
    this.counts.clear();
  }

  private bump(name: string): void {
    const next = (this.counts.get(name) ?? 0) + 1;
    this.counts.delete(name);
    this.counts.set(name, next);
    while (this.counts.size > this.capacity) {
      const oldest = this.counts.keys().next().value;
      if (oldest === undefined) break;
      this.counts.delete(oldest);
    }
  }
}

function hasClosingTag(text: string, name: string): boolean {
  return text.toLowerCase().includes(`</${name}>`);
}

let shared = new UnknownTagCounter();

export function unknownTags(): UnknownTagCounter {
  return shared;
}

/** The administrator-facing list: only tags seen at least `minCount` times (default 3). */
export function listUnknownTags(
  minCount: number = AGENT_LIMITS.unknownTagMinCount,
  limit = 10,
): UnknownTagRow[] {
  return shared.list(minCount, limit);
}

export function resetUnknownTagsForTests(counter: UnknownTagCounter = new UnknownTagCounter()): void {
  shared = counter;
}
