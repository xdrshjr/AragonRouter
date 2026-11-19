import type { Translate, Translator } from '@/i18n/types';
import type { DocSection } from './types';

export interface DocSearchEntry { id: string; text: string; }

function normalize(value: string): string {
  return value.normalize('NFKC').trim().toLowerCase();
}

/** Build a local index; translation is evaluated for the active locale. */
export function buildDocSearchIndex(
  sections: readonly DocSection[], translator: Translator | Translate,
): readonly DocSearchEntry[] {
  const t = typeof translator === 'function' ? translator : translator.t;
  return sections.map((section) => ({ id: section.id, text: normalize([
    t(section.titleKey), t(section.summaryKey),
    ...section.paragraphKeys.map((key) => t(key)),
    ...section.operations.flatMap((operation) => [operation.path,
      ...operation.fields.map((field) => field.name)]),
  ].join(' ')) }));
}

/** Match ordinary text without constructing a regular expression or making requests. */
export function searchDocSections(
  index: readonly DocSearchEntry[], query: string,
): readonly string[] {
  const needle = normalize(query.slice(0, 100));
  return index.filter((entry) => entry.text.includes(needle)).map((entry) => entry.id);
}
