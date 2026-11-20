'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Drawer } from '@/components/ui/Drawer';
import { ConfirmDialog } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import {
  createAgentMemory,
  deleteAgentMemory,
  listMyKeys,
  updateAgentMemory,
} from '@/components/console/api';
import {
  draftFromMemory,
  emptyMemoryDraft,
  isMemoryDraftValid,
  memoryDraftToInput,
  MEMORY_FORM_LIMITS,
  type MemoryDraft,
} from '@/components/console/agent/agent-drafts';
import type { Memory } from '@/components/console/agent/agent-types';
import { MemoryForm } from '@/components/console/agent/MemoryForm';
import { useAgentQuery, useFailureToast } from '@/components/console/agent/use-agent-query';
import { useI18n } from '@/i18n/LocaleProvider';

export interface MemoryDrawerProps {
  /** `null` opens the creation form. */
  memory: Memory | null;
  /** Memories currently pinned (including this one when it is pinned). */
  pinned: number;
  onClose: () => void;
  onChanged: () => void;
}

/** Create or edit one memory. */
export function MemoryDrawer({ memory, pinned, onClose, onChanged }: MemoryDrawerProps): ReactNode {
  const { t } = useI18n();
  const toast = useToast();
  const reportFailure = useFailureToast();
  const keys = useAgentQuery((signal) => listMyKeys(signal), []);
  const [draft, setDraft] = useState<MemoryDraft>(() => (memory ? draftFromMemory(memory) : emptyMemoryDraft()));
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => {
    setDraft(memory ? draftFromMemory(memory) : emptyMemoryDraft());
  }, [memory]);

  async function run(work: () => Promise<void>): Promise<void> {
    setBusy(true);
    try {
      await work();
      onChanged();
      onClose();
    } catch (error) {
      reportFailure(error);
    } finally {
      setBusy(false);
      setConfirmDelete(false);
    }
  }

  const save = (): Promise<void> =>
    run(async () => {
      const input = memoryDraftToInput(draft);
      if (memory) {
        await updateAgentMemory(memory.id, input);
        toast.push({ title: t('agent.memory.saved'), tone: 'success' });
      } else {
        await createAgentMemory(input);
        toast.push({ title: t('agent.memory.created'), tone: 'success' });
      }
    });

  const remove = (): Promise<void> =>
    run(async () => {
      if (!memory) return;
      await deleteAgentMemory(memory.id);
      toast.push({ title: t('agent.memory.deleted'), tone: 'success' });
    });

  const valid = isMemoryDraftValid(draft);
  const dirty = memory === null || JSON.stringify(draft) !== JSON.stringify(draftFromMemory(memory));
  return (
    <>
      <Drawer
        open
        onClose={onClose}
        busy={busy}
        title={memory ? memory.title : t('agent.memory.titleNew')}
        footer={
          <>
            <Button
              size="sm"
              disabled={!valid || !dirty}
              loading={busy}
              loadingLabel={t('common.state.working')}
              onClick={() => void save()}
            >
              {memory ? t('agent.memory.save') : t('agent.memory.create')}
            </Button>
            {memory ? (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmDelete(true)}>
                {t('agent.memory.delete')}
              </Button>
            ) : null}
          </>
        }
      >
        <MemoryForm
          draft={draft}
          onChange={setDraft}
          keys={keys.data ?? []}
          disabled={busy}
          pinLocked={pinned >= MEMORY_FORM_LIMITS.pinnedMax}
          summaryDerived={memory?.summaryDerived ?? false}
        />
      </Drawer>
      <ConfirmDialog
        open={confirmDelete}
        title={t('agent.memory.deleteTitle')}
        description={t('agent.memory.deleteBody')}
        confirmLabel={t('agent.memory.delete')}
        destructive
        busy={busy}
        onConfirm={() => void remove()}
        onCancel={() => setConfirmDelete(false)}
      />
    </>
  );
}
