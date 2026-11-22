'use client';

import { useMemo, type ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { cn } from '@/components/ui/cn';
import { EmptyState } from '@/components/ui/EmptyState';
import { Progress } from '@/components/ui/Progress';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/Table';
import {
  CAPABILITY_MODE_KEYS,
  describeCapabilityIds,
  describeDegraded,
  describeSkippedPlan,
} from '@/components/console/agent/agent-copy';
import type { PreviewResult as PreviewData } from '@/components/console/agent/agent-types';
import { splitPreviewBlock, type SegmentKind } from '@/components/console/agent/agent-view';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

const SEGMENT_KEYS: Readonly<Record<SegmentKind, MessageKey>> = {
  org: 'agent.preview.segmentOrg',
  memory: 'agent.preview.segmentMemory',
  genes: 'agent.preview.segmentGenes',
  review: 'agent.preview.segmentReview',
  notice: 'agent.preview.segmentNotice',
  capability: 'agent.capability.segment',
  other: 'agent.preview.segmentOther',
};

const DEGRADED_KIND_KEYS = {
  gene: 'agent.preview.kindGene',
  memory: 'agent.preview.kindMemory',
  guidance: 'agent.preview.kindOrg',
  capability: 'agent.capability.kind',
} as const satisfies Record<PreviewData['degraded'][number]['kind'], MessageKey>;

interface BasisRow {
  key: string;
  name: string;
  id: string;
  kind: MessageKey;
  /** `null` for guidance, which has no relevance score of its own in the manifest. */
  score: number | null;
  shown: MessageKey;
}

function basisRows(result: PreviewData): BasisRow[] {
  const genes = result.manifest.genes.map((gene): BasisRow => ({
    key: `gene-${gene.id}`,
    id: gene.id,
    name: gene.name,
    kind: 'agent.preview.kindGene',
    score: gene.score,
    shown: gene.tier === 2 ? 'agent.preview.tierFull' : 'agent.preview.tierLine',
  }));
  const memories = result.manifest.memories.map((memory): BasisRow => ({
    key: `memory-${memory.id}`,
    id: memory.id,
    name: memory.title,
    kind: 'agent.preview.kindMemory',
    score: memory.score,
    shown: memory.pinned ? 'agent.preview.tierPinned' : 'agent.preview.tierFull',
  }));
  const guidance = result.manifest.guidance.map((entry): BasisRow => ({
    key: `org-${entry.id}`,
    id: entry.id,
    name: entry.title,
    kind: 'agent.preview.kindOrg',
    score: null,
    shown: entry.always ? 'agent.preview.tierAlways' : 'agent.preview.tierRelevant',
  }));
  return [...guidance, ...memories, ...genes];
}

/** Segments drawn with the brand accent: the ones that act on the request. */
const BRAND_SEGMENTS: ReadonlySet<SegmentKind> = new Set(['review', 'org', 'capability']);

function BlockView({ block }: { block: string }): ReactNode {
  const { t } = useI18n();
  const segments = useMemo(() => splitPreviewBlock(block), [block]);
  return (
    <div className="space-y-2">
      {segments.map((segment, index) => (
        <div key={`${segment.kind}-${index}`} data-segment={segment.kind} className="space-y-1">
          <Badge tone={BRAND_SEGMENTS.has(segment.kind) ? 'brand' : 'neutral'}>{t(SEGMENT_KEYS[segment.kind])}</Badge>
          <pre
            className={cn(
              'mono whitespace-pre-wrap break-words rounded-md border p-3 text-[11px] leading-5 text-text',
              segment.kind === 'capability'
                ? 'border-brand bg-[color:var(--brand-soft)]'
                : 'border-border bg-surface-2',
            )}
          >
            {segment.text}
          </pre>
          {segment.kind === 'capability' ? (
            <p className="text-[11px] leading-4 text-muted" data-capability-pass-note="true">
              {t('agent.capability.passPlaceholder')}
            </p>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function BasisTable({ rows }: { rows: readonly BasisRow[] }): ReactNode {
  const { t } = useI18n();
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <Table minWidth={420} caption={t('agent.preview.basisTitle')}>
        <TableHeader>
          <TableRow>
            <TableHead>{t('agent.preview.basisName')}</TableHead>
            <TableHead>{t('agent.preview.basisKind')}</TableHead>
            <TableHead align="right">{t('agent.preview.basisScore')}</TableHead>
            <TableHead>{t('agent.preview.basisTier')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.key}>
              <TableCell>
                <span className="block max-w-[16rem] truncate text-sm text-text">{row.name}</span>
                <span className="mono text-[11px] text-muted">{row.id}</span>
              </TableCell>
              <TableCell className="text-xs text-muted">{t(row.kind)}</TableCell>
              <TableCell align="right" numeric className="text-xs text-muted">
                {row.score === null ? '–' : row.score.toFixed(2)}
              </TableCell>
              <TableCell className="text-xs text-muted">{t(row.shown)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** What a real request would carry for the previewed message, and why. */
export function PreviewResult({ result }: { result: PreviewData }): ReactNode {
  const { t } = useI18n();
  const rows = basisRows(result);
  const skipped = describeSkippedPlan(t, result.plan.skipped);
  const { units, budgetUnits } = result.manifest;
  return (
    <div className="space-y-4" data-preview-result="true">
      {result.lastUserText ? (
        <div className="space-y-1">
          <p className="label-caps">{t('agent.preview.lastUserTitle')}</p>
          <p className="whitespace-pre-wrap break-words rounded-md bg-surface-2 p-3 text-xs leading-5 text-text">
            {result.lastUserText}
          </p>
        </div>
      ) : null}
      {result.block ? (
        <Card className="space-y-3">
          <h4 className="text-sm font-semibold text-text">{t('agent.preview.blockTitle')}</h4>
          <BlockView block={result.block} />
          {budgetUnits > 0 ? (
            <Progress
              value={units}
              max={budgetUnits}
              label={t('agent.preview.units', { units, budget: budgetUnits })}
              valueText={t('agent.preview.units', { units, budget: budgetUnits })}
            />
          ) : null}
          {result.manifest.capability ? (
            <p className="text-xs leading-5 text-muted" data-preview-capability="true">
              {t('agent.capability.manifestLine', {
                names: describeCapabilityIds(t, result.manifest.capability.ids),
                mode: t(CAPABILITY_MODE_KEYS[result.manifest.capability.mode]),
                units: result.manifest.capability.units,
              })}
            </p>
          ) : null}
        </Card>
      ) : (
        <EmptyState
          compact
          title={t('agent.preview.noBlockTitle')}
          description={skipped ? t('agent.preview.noBlockSkipped', { reasons: skipped }) : t('agent.preview.noBlockBody')}
        />
      )}
      {rows.length > 0 ? (
        <div className="space-y-2">
          <h4 className="text-sm font-semibold text-text">{t('agent.preview.basisTitle')}</h4>
          <BasisTable rows={rows} />
        </div>
      ) : null}
      {result.degraded.length > 0 ? (
        <div className="space-y-1">
          <h4 className="text-sm font-semibold text-text">{t('agent.preview.degradedTitle')}</h4>
          <ul className="space-y-0.5 text-xs text-muted">
            {result.degraded.map((entry) => (
              <li key={`${entry.kind}-${entry.id}`}>
                {t('agent.preview.degradedLine', {
                  kind: t(DEGRADED_KIND_KEYS[entry.kind]),
                  id: entry.id,
                  reason: describeDegraded(t, entry.reason),
                })}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
