'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import {
  describeApiFailure,
  listMyTriggers,
  saveMyTriggers,
  type GraphTriggerView,
} from '@/components/console/api';
import { useI18n } from '@/i18n/LocaleProvider';

export interface GraphTriggersPanelProps {
  graphId: string;
}

let sequencer = 0;

function blank(): GraphTriggerView {
  sequencer += 1;
  return {
    id: `new-${sequencer}`,
    kind: 'keyword',
    value: '',
    weight: 50,
    enabled: true,
    position: sequencer,
  };
}

/**
 * The keyword set the deterministic nomination scores against (spec GW §5, §6.1).
 *
 * The whole set is sent at once because that is what the member edits, and because a per-row verb
 * would need ids for rows the client has not saved yet. Values are one line each - they are matched
 * against a conversation, not stored as prose.
 */
export function GraphTriggersPanel({ graphId }: GraphTriggersPanelProps): ReactNode {
  const { t } = useI18n();
  const [rows, setRows] = useState<GraphTriggerView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void listMyTriggers(graphId)
      .then((next) => {
        if (alive) setRows(next);
      })
      .catch((failure: unknown) => {
        if (alive) setError(describeApiFailure(failure));
      });
    return () => {
      alive = false;
    };
  }, [graphId]);

  async function save(): Promise<void> {
    if (!rows) return;
    setBusy(true);
    setError(null);
    try {
      setRows(await saveMyTriggers(graphId, rows.filter((row) => row.value.trim().length > 0)));
    } catch (failure) {
      setError(describeApiFailure(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-2 rounded-md border border-border-strong bg-surface p-3">
      <header className="flex flex-col gap-0.5">
        <h3 className="text-sm font-medium text-text">{t('graph.triggers.title')}</h3>
        <p className="text-xs text-muted">{t('graph.triggers.body')}</p>
      </header>
      {rows === null ? (
        <p className="text-xs text-muted">{t('graph.common.loading')}</p>
      ) : rows.length === 0 ? (
        <p className="text-xs text-muted">{t('graph.triggers.empty')}</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {rows.map((row, index) => (
            <li key={row.id} className="flex items-end gap-1.5">
              <Field label={t('graph.field.triggerKind')}>
                {(ids) => (
                  <Select
                    {...ids}
                    value={row.kind}
                    options={[
                      { value: 'keyword', label: 'keyword' },
                      { value: 'scenario', label: 'scenario' },
                    ]}
                    onChange={(event) =>
                      setRows(rows.map((entry, position) =>
                        position === index ? { ...entry, kind: event.target.value as 'keyword' | 'scenario' } : entry,
                      ))
                    }
                  />
                )}
              </Field>
              <Field label={t('graph.field.triggerValue')}>
                {(ids) => (
                  <Input
                    {...ids}
                    value={row.value}
                    maxLength={120}
                    onChange={(event) =>
                      setRows(rows.map((entry, position) =>
                        position === index ? { ...entry, value: event.target.value } : entry,
                      ))
                    }
                  />
                )}
              </Field>
              <Field label={t('graph.field.triggerWeight')}>
                {(ids) => (
                  <Input
                    {...ids}
                    mono
                    type="number"
                    min={1}
                    max={100}
                    value={row.weight}
                    onChange={(event) =>
                      setRows(rows.map((entry, position) =>
                        position === index ? { ...entry, weight: Number(event.target.value) || 1 } : entry,
                      ))
                    }
                  />
                )}
              </Field>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('graph.action.deleteEdge')}
                onClick={() => setRows(rows.filter((_, position) => position !== index))}
              >
                <Trash2 className="size-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-1.5">
        <Button variant="secondary" size="sm" onClick={() => setRows([...(rows ?? []), blank()])}>
          <Plus className="size-4" aria-hidden />
          {t('graph.triggers.add')}
        </Button>
        <Button variant="primary" size="sm" loading={busy} disabled={rows === null} onClick={() => void save()}>
          {t('graph.triggers.save')}
        </Button>
        {error === null ? null : <span className="text-[11px] text-[color:var(--danger-text)]">{error}</span>}
      </div>
    </section>
  );
}
