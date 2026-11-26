'use client';

import type { ReactNode } from 'react';
import { Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { useI18n } from '@/i18n/LocaleProvider';
import type { GraphConditionOpView, GraphEdgeView } from '@/components/console/graphs/graph-types';

/**
 * The four operators a member may pick by hand (spec GW §7.2-2).
 *
 * `judge` is deliberately in the list but explained: it is the only one that costs a model call,
 * and it is the only honest way to express "the reviewer decides". Everything else is a dropdown
 * over a closed DSL, because a free-text condition is a prompt nobody dares to edit.
 */
const OPS: readonly GraphConditionOpView[] = ['always', 'contains', 'eq', 'in', 'gt', 'judge'];

const OPS_LABELS: Record<GraphConditionOpView, string> = {
  always: 'always',
  contains: 'contains',
  eq: 'equals',
  in: 'one of',
  gt: 'greater than',
  judge: 'the platform decides',
};

export interface GraphEdgeEditorProps {
  edge: GraphEdgeView;
  onChange: (edge: GraphEdgeView) => void;
  onDelete: (edgeId: string) => void;
}

/** One connection, edited as a row: label, operator, comparison value (spec GW item 68). */
export function GraphEdgeEditor({ edge, onChange, onDelete }: GraphEdgeEditorProps): ReactNode {
  const { t } = useI18n();
  const op: GraphConditionOpView = edge.when?.op ?? 'always';
  const patch = (next: Partial<GraphEdgeView>): void => onChange({ ...edge, ...next });
  const setOp = (value: GraphConditionOpView): void =>
    patch({
      when:
        value === 'always'
          ? null
          : { op: value, left: edge.when?.left ?? 'step.outcome', right: edge.when?.right ?? '' },
    });
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border-strong bg-surface-2 p-2">
      <div className="flex items-center gap-2">
        <span className="font-mono text-[11px] text-muted">{edge.from}</span>
        <span aria-hidden className="text-muted">→</span>
        <span className="font-mono text-[11px] text-muted">{edge.to}</span>
        <Button
          variant="ghost"
          size="icon"
          className="ml-auto"
          aria-label={t('graph.action.deleteEdge')}
          onClick={() => onDelete(edge.id)}
        >
          <Trash2 className="size-4" aria-hidden />
        </Button>
      </div>
      <Field label={t('graph.field.edgeLabel')} hint={t('graph.field.edgeLabelHint')}>
        {(ids) => (
          <Input
            {...ids}
            value={edge.label}
            maxLength={40}
            onChange={(event) => patch({ label: event.target.value })}
          />
        )}
      </Field>
      <Field label={t('graph.field.triggerKind')}>
        {(ids) => (
          <Select
            {...ids}
            block
            value={op}
            options={OPS.map((value) => ({ value, label: OPS_LABELS[value] }))}
            onChange={(event) => setOp(event.target.value as GraphConditionOpView)}
          />
        )}
      </Field>
      {op === 'always' || op === 'judge' ? null : (
        <Field label={t('graph.field.triggerValue')}>
          {(ids) => (
            <Input
              {...ids}
              value={edge.when?.right ?? ''}
              onChange={(event) =>
                patch({
                  when: { op, left: edge.when?.left ?? 'step.outcome', right: event.target.value },
                })
              }
            />
          )}
        </Field>
      )}
    </div>
  );
}
