'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Field, Input, Textarea } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { LoadingBlock } from '@/components/ui/Spinner';
import { getAgentGene, getAgentMemory, type InboxEdits } from '@/components/console/api';
import { describeAgentFailure } from '@/components/console/agent/agent-copy';
import type { InboxItem } from '@/components/console/agent/agent-types';
import { useI18n } from '@/i18n/LocaleProvider';

export interface InboxEditDialogProps {
  item: InboxItem | null;
  busy: boolean;
  onClose: () => void;
  onSubmit: (item: InboxItem, edits: InboxEdits) => void;
}

/**
 * "Edit and accept": the full text is fetched first, because the inbox row only carries a
 * short preview and submitting a truncated body would silently cut the entry.
 */
export function InboxEditDialog({ item, busy, onClose, onSubmit }: InboxEditDialogProps): ReactNode {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [body, setBody] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!item) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    const load =
      item.kind === 'gene'
        ? getAgentGene(item.id, controller.signal).then((gene) => ({ name: gene.name, body: gene.body }))
        : getAgentMemory(item.id, controller.signal).then((memory) => ({
            name: memory.title,
            body: memory.body,
          }));
    load
      .then((full) => {
        if (controller.signal.aborted) return;
        setName(full.name);
        setBody(full.body);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(describeAgentFailure(t, cause));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
    // The dialog is keyed by the item; `t` changes only with the language.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item]);

  if (!item) return null;
  const edits: InboxEdits = item.kind === 'gene' ? { name: name.trim(), body } : { title: name.trim(), body };
  return (
    <Modal
      open
      onClose={onClose}
      busy={busy}
      error={error}
      title={t('agent.inbox.editTitle')}
      footer={
        <>
          <Button size="sm" variant="secondary" onClick={onClose} disabled={busy}>
            {t('common.actions.cancel')}
          </Button>
          <Button
            size="sm"
            disabled={loading || error !== null || name.trim().length === 0 || body.trim().length === 0}
            loading={busy}
            loadingLabel={t('common.state.working')}
            onClick={() => onSubmit(item, edits)}
          >
            {t('agent.inbox.editSubmit')}
          </Button>
        </>
      }
    >
      {loading ? (
        <div role="status">
          <LoadingBlock label={t('common.state.loading')} />
        </div>
      ) : (
        <div className="space-y-4">
          <Field label={t('agent.inbox.editName')} required>
            <Input value={name} maxLength={80} disabled={busy} onChange={(event) => setName(event.target.value)} />
          </Field>
          <Field label={t('agent.inbox.editBody')} required>
            <Textarea rows={8} value={body} disabled={busy} onChange={(event) => setBody(event.target.value)} />
          </Field>
        </div>
      )}
    </Modal>
  );
}
