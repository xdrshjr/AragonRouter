/**
 * Tiny readers for the static markup the UI tests render (no DOM in this suite).
 */

/** Every opening `<name ...>` tag of `html`, as text. */
export function openTags(html: string, name: string): string[] {
  return [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, 'g'))].map((match) => match[0]);
}

/** The value of an attribute in one tag (`''` for a bare boolean one), or `null` when absent. */
export function attrOf(tag: string, attribute: string): string | null {
  const match = new RegExp(`\\s${attribute}(?:="([^"]*)")?(?=[\\s/>])`).exec(tag);
  if (match === null) return null;
  return match[1] ?? '';
}

export interface RadioView {
  value: string;
  disabled: boolean;
  checked: boolean;
}

/** The radio inputs of `html` as `{value, disabled, checked}`. */
export function radiosOf(html: string): RadioView[] {
  return openTags(html, 'input')
    .filter((tag) => attrOf(tag, 'type') === 'radio')
    .map((tag) => ({
      value: attrOf(tag, 'value') ?? '',
      disabled: attrOf(tag, 'disabled') !== null,
      checked: attrOf(tag, 'checked') !== null,
    }));
}

/** The radios whose value is one of `values`, keyed by value. */
export function radiosByValue(html: string, values: readonly string[]): Record<string, RadioView> {
  const found: Record<string, RadioView> = {};
  for (const radio of radiosOf(html)) {
    if (values.includes(radio.value)) found[radio.value] = radio;
  }
  return found;
}

/** The `<button>` tags that carry the visible text `label`, as `{tag, text}`. */
export function buttonsWithText(html: string, label: string): string[] {
  const buttons = [...html.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)].map((m) => m[0]);
  return buttons.filter((markup) => markup.replace(/<[^>]+>/g, '').includes(label));
}

/** True when the markup contains the text once tags are stripped. */
export function textOf(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
}
