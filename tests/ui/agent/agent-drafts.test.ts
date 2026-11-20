import { describe, expect, it } from 'vitest';
import {
  changeGeneType,
  emptyGeneDraft,
  emptyMemoryDraft,
  geneDraftToInput,
  isGeneDraftValid,
  isMemoryDraftValid,
  memoryDraftToInput,
} from '@/components/console/agent/agent-drafts';
import { SKILL_TEMPLATE } from '@/components/console/agent/agent-view';

describe('gene drafts', () => {
  it('is invalid until it has a name and a body', () => {
    const draft = emptyGeneDraft();
    expect(isGeneDraftValid(draft)).toBe(false);
    expect(isGeneDraftValid({ ...draft, name: 'Commit style', body: 'Use English.' })).toBe(true);
  });

  it('rejects a name under three characters and a body over its limit', () => {
    const ok = { ...emptyGeneDraft(), name: 'abc', body: 'x' };
    expect(isGeneDraftValid({ ...ok, name: 'ab' })).toBe(false);
    expect(isGeneDraftValid({ ...ok, body: 'x'.repeat(2001) })).toBe(false);
  });

  it('prefills the skill headings on an empty body and then requires them', () => {
    const draft = changeGeneType({ ...emptyGeneDraft(), name: 'Rotate creds' }, 'skill');
    expect(draft.body).toBe(SKILL_TEMPLATE);
    expect(isGeneDraftValid(draft)).toBe(true);
    expect(isGeneDraftValid({ ...draft, body: 'just text' })).toBe(false);
  });

  it('keeps typed text when switching to skill', () => {
    expect(changeGeneType({ ...emptyGeneDraft(), body: 'mine' }, 'skill').body).toBe('mine');
  });

  it('turns a draft into the wire input with a key scope', () => {
    const input = geneDraftToInput({
      ...emptyGeneDraft(),
      name: ' Name ',
      body: 'b',
      tagsText: 'A, b',
      keyId: 'k1',
    });
    expect(input).toMatchObject({ name: 'Name', tags: ['a', 'b'], scope: { kind: 'key', keyId: 'k1' } });
    expect(geneDraftToInput(emptyGeneDraft()).scope).toEqual({ kind: 'user' });
  });
});

describe('memory drafts', () => {
  it('needs a title and a body', () => {
    expect(isMemoryDraftValid(emptyMemoryDraft())).toBe(false);
    expect(isMemoryDraftValid({ ...emptyMemoryDraft(), title: 't', body: 'b' })).toBe(true);
  });

  it('builds the wire input', () => {
    const input = memoryDraftToInput({ ...emptyMemoryDraft(), title: ' t ', body: 'b', load: 'pinned' });
    expect(input).toMatchObject({ title: 't', load: 'pinned', scope: { kind: 'user' } });
  });
});
