'use client';

import type { ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { cn } from '@/components/ui/cn';
import { issueTone, validationCodeKey } from '@/components/console/graphs/graph-copy';
import { groupIssues } from '@/components/console/graphs/graph-state';
import { useI18n } from '@/i18n/LocaleProvider';
import type { GraphDefinitionView, GraphIssueView } from '@/components/console/graphs/graph-types';

export interface GraphValidationBarProps {
  issues: readonly GraphIssueView[];
  definition: GraphDefinitionView;
  stats: { nodes: number; edges: number; depth: number; maxUnits: number } | null;
  /** Clicking an issue focuses its node; the bar never blocks, publishing does. */
  onLocate: (nodeId: string) => void;
}

/**
 * The validation bar (spec GW item 70, §7.2-3).
 *
 * Two rules from the design, both visible here: it **summarises** while editing ("2 to fix") and
 * only blocks at publish time; and every entry is clickable, because an error message that does
 * not take you to the problem is a message the member will scroll past.
 */
export function GraphValidationBar({ issues, definition, stats, onLocate }: GraphValidationBarProps): ReactNode {
  const { t } = useI18n();
  const groups = groupIssues(issues, definition);
  const clean = groups.length === 0;
  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-border-strong bg-surface px-3 py-2">
      <div className="flex items-center gap-2 text-xs">
        <span
          className={cn(
            'inline-flex size-1.5 rounded-full',
            clean ? 'bg-brand' : 'bg-warning',
          )}
          aria-hidden
        />
        <span className={clean ? 'text-muted' : 'text-text'}>
          {clean ? t('graph.validation.ok') : t('graph.validation.pending', { count: groups.length })}
        </span>
        {stats ? (
          <span className="ml-auto font-mono text-[11px] tabular-nums text-muted">
            {t('graph.validation.stats', {
              nodes: stats.nodes,
              edges: stats.edges,
              depth: stats.depth,
              units: stats.maxUnits,
            })}
          </span>
        ) : null}
      </div>
      {clean ? null : (
        <ul className="flex flex-col gap-0.5">
          {groups.slice(0, 6).map((issue, position) => (
            <li key={`${issue.path}-${position}`}>
              <button
                type="button"
                onClick={() => issue.nodeId && onLocate(issue.nodeId)}
                disabled={issue.nodeId === null}
                className={cn(
                  'flex w-full items-start gap-1.5 rounded px-1 py-0.5 text-left text-[11px]',
                  'hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand',
                  issueTone(issue.code) === 'warn' ? 'text-warning' : 'text-[color:var(--danger-text)]',
                )}
              >
                <AlertTriangle className="mt-px size-3 shrink-0" aria-hidden />
                <span className="font-medium">{t(validationCodeKey(issue.code))}</span>
                <span className="truncate font-mono text-muted">{issue.path}</span>
              </button>
            </li>
          ))}
          {groups.length > 6 ? (
            <li className="px-1 text-[11px] text-muted">+{groups.length - 6}</li>
          ) : null}
        </ul>
      )}
    </div>
  );
}
