'use client';

import type { ReactNode } from 'react';
import { Tabs, type TabItem } from '@/components/ui/Tabs';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/messages';

/**
 * C-TRACE: the seven-tab switcher (spec §8.2).
 *
 * A thin wrapper over the shared `Tabs` primitive so the drawer and the standalone page share
 * one tab list. The values are the stable ids the drawer's keyboard shortcuts use (`g i` jumps
 * to injection, `g r` to response), which is why they are spellt out rather than derived from
 * the labels.
 */

export const TRACE_TABS = [
  'overview',
  'request',
  'rsi',
  'inspector',
  'upstream',
  'response',
  'timeline',
] as const;

export type TraceTab = (typeof TRACE_TABS)[number];

/** Tab id -> catalogue key; a missing entry would be a missing translation, caught by tsc. */
const TAB_KEYS: Record<TraceTab, MessageKey> = {
  overview: 'trace.tab.overview',
  request: 'trace.tab.request',
  rsi: 'trace.tab.rsi',
  inspector: 'trace.tab.inspector',
  upstream: 'trace.tab.upstream',
  response: 'trace.tab.response',
  timeline: 'trace.tab.timeline',
};

export interface TraceTabsProps {
  value: TraceTab;
  onChange: (tab: TraceTab) => void;
}

export function TraceTabs({ value, onChange }: TraceTabsProps): ReactNode {
  const { t } = useI18n();
  const items: TabItem<TraceTab>[] = TRACE_TABS.map((tab) => ({
    value: tab,
    label: t(TAB_KEYS[tab]),
  }));
  return <Tabs items={items} value={value} onChange={onChange} label={t('trace.title')} variant="underline" />;
}

/** The translated label of one tab, for the shortcut sheet and for headings. */
export function traceTabLabel(t: (key: MessageKey) => string, tab: TraceTab): string {
  return t(TAB_KEYS[tab]);
}
