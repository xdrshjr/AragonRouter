/**
 * Small readers of static markup for the render tests (there is no DOM in this suite).
 */

/** The visible text of a markup string, tags removed and whitespace collapsed. */
export function textOf(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/\s+/g, ' ');
}

/** Every `id="..."` in the markup. */
export function idsOf(html: string): Set<string> {
  return new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1] ?? ''));
}

/** `aria-describedby` / `aria-labelledby` / `htmlFor` references that name no element. */
export function danglingReferences(html: string): string[] {
  const known = idsOf(html);
  const missing: string[] = [];
  for (const match of html.matchAll(/(aria-describedby|aria-labelledby|for)="([^"]+)"/g)) {
    for (const id of (match[2] ?? '').split(/\s+/)) {
      if (id.length > 0 && !known.has(id)) missing.push(`${match[1]}=${id}`);
    }
  }
  return missing;
}

/** The opening tag of the first element matching `pattern` (a regex source for the tag). */
export function openTagOf(html: string, pattern: RegExp): string {
  return html.match(pattern)?.[0] ?? '';
}

/** Interactive elements taken out of the tab order on purpose (`tabindex="-1"`). */
export function removedFromTabOrder(html: string): number {
  return (html.match(/tabindex="-1"/g) ?? []).length;
}

/** `<button ...>` elements that carry no text, no aria-label and no `<label for>`. */
export function unnamedButtons(html: string): string[] {
  const labelled = new Set([...html.matchAll(/<label[^>]*\sfor="([^"]+)"/g)].map((m) => m[1] ?? ''));
  return [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)]
    .filter((match) => {
      const attrs = match[1] ?? '';
      const id = attrs.match(/\sid="([^"]+)"/)?.[1];
      if (/aria-label="[^"]+"/.test(attrs) || (id !== undefined && labelled.has(id))) return false;
      return textOf(match[2] ?? '').trim() === '';
    })
    .map((match) => match[0]);
}

/** Input and select controls that have neither a label, an aria-label nor a title. */
export function unlabelledControls(html: string): string[] {
  const known = new Set([...html.matchAll(/<label[^>]*\sfor="([^"]+)"/g)].map((m) => m[1] ?? ''));
  return [...html.matchAll(/<(input|select|textarea)\b([^>]*)>/g)]
    .filter((match) => {
      const attrs = match[2] ?? '';
      if (/aria-label="[^"]+"/.test(attrs) || /aria-labelledby="/.test(attrs)) return false;
      const id = attrs.match(/\sid="([^"]+)"/)?.[1];
      return id === undefined || !known.has(id);
    })
    .map((match) => match[0]);
}
