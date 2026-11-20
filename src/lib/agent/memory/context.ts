import { clipUnits, escapeFence, singleLine } from '@/lib/agent/text';
import type { MemoryNote } from '@/lib/agent/types';

/** One `<memory>` line: `- [id] Title (pinned): body`, body clipped to `bodyUnits`. */
export function renderMemoryLine(note: MemoryNote, bodyUnits: number): string {
  const tag = note.load === 'pinned' ? ' (pinned)' : '';
  const body = clipUnits(singleLine(note.body), bodyUnits);
  return escapeFence(`- [${note.id}] ${singleLine(note.title)}${tag}: ${body}`);
}
