import { clipUnits, escapeFence, singleLine } from '@/lib/agent/text';
import type { Gene } from '@/lib/agent/types';

/** Tier-1 preview line of the `<gene_context>` section (<= 220 units). */
export function renderGeneLine(gene: Gene): string {
  const when = gene.trigger ? ` — when: ${singleLine(gene.trigger)}` : '';
  const line = `[${gene.id}] ${gene.type} · ${singleLine(gene.name)}${when}`;
  return escapeFence(clipUnits(line, 220));
}

/** Tier-2: the preview line followed by the indented body, body clipped to `bodyUnits`. */
export function renderGeneWithBody(gene: Gene, bodyUnits: number): string {
  const body = escapeFence(clipUnits(gene.body, bodyUnits))
    .split('\n')
    .map((line) => `  ${line}`)
    .join('\n');
  return `${renderGeneLine(gene)}\n${body}`;
}
