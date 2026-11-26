'use client';

import type { ReactNode } from 'react';
import { Field, Input, Textarea } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { kindHintKey, kindKey, PALETTE_KINDS } from '@/components/console/graphs/graph-copy';
import { useI18n } from '@/i18n/LocaleProvider';
import type { GraphNodeKindView, GraphNodeView } from '@/components/console/graphs/graph-types';

/** Field ceilings, mirrored from `GRAPH_LIMITS`; the server clamps whatever slips through. */
const MAX = { title: 80, purpose: 400, instruction: 1200, doneWhen: 400, budget: 2400 } as const;
const INJECTED_HEAD = 600;

export interface GraphInspectorProps {
  node: GraphNodeView | null;
  onChange: (node: GraphNodeView) => void;
  onDelete: (id: string) => void;
}

/**
 * The right-hand inspector (spec GW item 67).
 *
 * Every field is bounded here as well as on the server, and the two hints that matter most are
 * spelled out: `doneWhen` is the sentence the platform *checks* the step against, and only the
 * first 600 characters of `instruction` are injected. Leaving either implicit is how a member
 * writes 3000 characters that never reach their Agent.
 */
export function GraphInspector({ node, onChange, onDelete }: GraphInspectorProps): ReactNode {
  const { t } = useI18n();
  if (!node) {
    return (
      <aside className="flex w-80 shrink-0 flex-col gap-2 rounded-md border border-border-strong bg-surface p-3">
        <p className="text-xs text-muted">{t('graph.canvas.hint')}</p>
      </aside>
    );
  }
  const patch = (next: Partial<GraphNodeView>): void => onChange({ ...node, ...next });
  return (
    <aside className="flex w-80 shrink-0 flex-col gap-3 overflow-y-auto rounded-md border border-border-strong bg-surface p-3">
      <Field label={t('graph.field.title')} required>
        {(ids) => (
          <Input
            {...ids}
            value={node.title}
            maxLength={MAX.title}
            onChange={(event) => patch({ title: event.target.value })}
          />
        )}
      </Field>

      <Field label={t('graph.kind.label')} hint={t(kindHintKey(node.kind))}>
        {(ids) => (
          <Select
            {...ids}
            block
            value={node.kind}
            options={PALETTE_KINDS.map((kind) => ({ value: kind, label: t(kindKey(kind)) }))}
            onChange={(event) => patch({ kind: event.target.value as GraphNodeKindView })}
          />
        )}
      </Field>

      <Field label={t('graph.field.purpose')} hint={t('graph.field.purposeHint')} required>
        {(ids) => (
          <Textarea
            {...ids}
            rows={2}
            value={node.purpose}
            maxLength={MAX.purpose}
            onChange={(event) => patch({ purpose: event.target.value })}
          />
        )}
      </Field>

      <Field
        label={t('graph.field.instruction')}
        hint={t('graph.field.instructionHint', { max: MAX.instruction, head: INJECTED_HEAD })}
      >
        {(ids) => (
          <Textarea
            {...ids}
            rows={6}
            value={node.instruction}
            maxLength={MAX.instruction}
            onChange={(event) => patch({ instruction: event.target.value })}
          />
        )}
      </Field>

      <Field label={t('graph.field.doneWhen')} hint={t('graph.field.doneWhenHint')} required>
        {(ids) => (
          <Textarea
            {...ids}
            rows={2}
            value={node.doneWhen}
            maxLength={MAX.doneWhen}
            onChange={(event) => patch({ doneWhen: event.target.value })}
          />
        )}
      </Field>

      <div className="grid grid-cols-3 gap-2">
        <Field label={t('graph.field.budgetUnits')} hint={t('graph.field.budgetUnitsHint')}>
          {(ids) => (
            <Input
              {...ids}
              mono
              type="number"
              min={60}
              max={MAX.budget}
              value={node.budgetUnits}
              onChange={(event) => patch({ budgetUnits: Number(event.target.value) || 60 })}
            />
          )}
        </Field>
        <Field label={t('graph.field.maxVisits')}>
          {(ids) => (
            <Input
              {...ids}
              mono
              type="number"
              min={1}
              max={5}
              value={node.maxVisits}
              onChange={(event) => patch({ maxVisits: Number(event.target.value) || 1 })}
            />
          )}
        </Field>
        <Field label={t('graph.field.timeoutTurns')}>
          {(ids) => (
            <Input
              {...ids}
              mono
              type="number"
              min={1}
              max={10}
              value={node.timeoutTurns}
              onChange={(event) => patch({ timeoutTurns: Number(event.target.value) || 1 })}
            />
          )}
        </Field>
      </div>
    </aside>
  );
}
