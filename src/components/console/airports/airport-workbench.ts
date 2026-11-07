'use client';

import { useCallback, useRef, useState } from 'react';
import { useToast } from '@/components/ui/Toast';
import {
  describeAirportFailure, describeSyncApplied, describeTestSummary,
  withEnabledOverride, withoutEnabledOverride,
} from '@/components/console/airports/airport-copy';
import { createNodeTestQueue } from '@/components/console/airports/node-test-queue';
import {
  syncAirport, testAirportNode, updateAirport, updateAirportNode,
} from '@/components/console/api';
import type {
  AirportNodePublic, AirportPublic, AirportSyncReport,
} from '@/components/console/types';

/**
 * The write side of the airport page: five hooks that own one concern each.
 *
 * They live here rather than inside `AirportsPanel.tsx` because the panel is the page's
 * orchestration and has to stay readable; every hook below is self-contained and can be
 * reasoned about (and reviewed) without the JSX around it.
 */

/** What one finished probe says about the row it belongs to. */
export interface NodeResult {
  health: AirportNodePublic['health'];
  latencyMs: number;
  checkedAt: string;
}

/** The ticked nodes, plus what "select all M" collected. */
export interface SelectionState {
  ids: ReadonlySet<string>;
  allMatching: boolean;
}

/** The rows whose enable switch is being written right now. */
export function usePendingSet(): {
  pendingIds: ReadonlySet<string>;
  mark: (id: string) => void;
  clear: (id: string) => void;
} {
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(new Set());
  const mark = useCallback((id: string) => {
    setPendingIds((current) => new Set([...current, id]));
  }, []);
  const clear = useCallback((id: string) => {
    setPendingIds((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  }, []);
  return { pendingIds, mark, clear };
}

/** The airport enable switch: optimistic, server-confirmed, rolled back on refusal. */
export function useAirportWrites(
  pending: ReturnType<typeof usePendingSet>,
  refresh: () => void,
): {
  enabledOverrides: Record<string, boolean>;
  reset: () => void;
  toggle: (airport: AirportPublic, enabled: boolean) => void;
} {
  const toast = useToast();
  const [enabledOverrides, setEnabledOverrides] = useState<Record<string, boolean>>({});
  const { mark, clear } = pending;
  const reset = useCallback(() => {
    setEnabledOverrides({});
  }, []);
  const toggle = useCallback(
    (airport: AirportPublic, enabled: boolean) => {
      mark(airport.id);
      setEnabledOverrides((current) => withEnabledOverride(current, airport.id, enabled));
      void updateAirport(airport.id, { enabled })
        .then((saved) => {
          setEnabledOverrides((current) => withEnabledOverride(current, saved.id, saved.enabled));
          toast.push({
            title: saved.enabled ? 'Airport enabled' : 'Airport disabled',
            description: saved.name,
            tone: saved.enabled ? 'success' : 'warning',
          });
          refresh();
        })
        .catch((cause: unknown) => {
          setEnabledOverrides((current) => withoutEnabledOverride(current, airport.id));
          toast.push({
            title: 'Airport not updated',
            description: describeAirportFailure(cause),
            tone: 'danger',
          });
        })
        .finally(() => {
          clear(airport.id);
        });
    },
    [clear, mark, refresh, toast],
  );
  return { enabledOverrides, reset, toggle };
}

/** The node side of the same overlay: the switch, and a fresh probe answer per row. */
export function useNodeWrites(
  pending: ReturnType<typeof usePendingSet>,
  refresh: () => void,
): {
  enabledOverrides: Record<string, boolean>;
  results: Record<string, NodeResult>;
  setResult: (nodeId: string, result: NodeResult) => void;
  reset: () => void;
  toggle: (node: AirportNodePublic, enabled: boolean) => void;
} {
  const toast = useToast();
  const [enabledOverrides, setEnabledOverrides] = useState<Record<string, boolean>>({});
  const [results, setResults] = useState<Record<string, NodeResult>>({});
  const { mark, clear } = pending;
  const reset = useCallback(() => {
    setEnabledOverrides({});
    setResults({});
  }, []);
  const setResult = useCallback((nodeId: string, result: NodeResult) => {
    setResults((current) => ({ ...current, [nodeId]: result }));
  }, []);
  const toggle = useCallback(
    (node: AirportNodePublic, enabled: boolean) => {
      mark(node.id);
      setEnabledOverrides((current) => withEnabledOverride(current, node.id, enabled));
      void updateAirportNode(node.id, { enabled })
        .then((saved) => {
          setEnabledOverrides((current) => withEnabledOverride(current, saved.id, saved.enabled));
          refresh();
        })
        .catch((cause: unknown) => {
          setEnabledOverrides((current) => withoutEnabledOverride(current, node.id));
          toast.push({
            title: 'Node not updated',
            description: describeAirportFailure(cause),
            tone: 'danger',
          });
        })
        .finally(() => {
          clear(node.id);
        });
    },
    [clear, mark, refresh, toast],
  );
  return { enabledOverrides, results, setResult, reset, toggle };
}

/** The preview-then-apply sync flow: `start` never writes, `apply` is the only writer. */
export function useSyncFlow(refresh: () => void): {
  target: { airport: AirportPublic; report: AirportSyncReport | null } | null;
  applying: boolean;
  start: (airport: AirportPublic) => void;
  show: (airport: AirportPublic, report: AirportSyncReport) => void;
  apply: () => void;
  close: () => void;
} {
  const toast = useToast();
  const [target, setTarget] = useState<{
    airport: AirportPublic;
    report: AirportSyncReport | null;
  } | null>(null);
  const [applying, setApplying] = useState(false);
  const show = useCallback((airport: AirportPublic, report: AirportSyncReport) => {
    setTarget({ airport, report });
  }, []);
  const close = useCallback(() => {
    setApplying(false);
    setTarget(null);
  }, []);
  const start = useCallback(
    (airport: AirportPublic) => {
      setTarget({ airport, report: null });
      void syncAirport(airport.id, { dryRun: true })
        .then((report) => {
          setTarget({ airport, report });
        })
        .catch((cause: unknown) => {
          setTarget(null);
          toast.push({
            title: 'Sync preview failed',
            description: describeAirportFailure(cause),
            tone: 'danger',
          });
        });
    },
    [toast],
  );
  const apply = useCallback(() => {
    const current = target;
    if (current === null) return;
    setApplying(true);
    void syncAirport(current.airport.id, { dryRun: false })
      .then((report) => {
        setTarget({ airport: current.airport, report });
        toast.push(describeSyncApplied(report));
        refresh();
      })
      .catch((cause: unknown) => {
        toast.push({
          title: 'Apply failed',
          description: describeAirportFailure(cause),
          tone: 'danger',
        });
      })
      .finally(() => {
        setApplying(false);
      });
  }, [refresh, target, toast]);
  return { target, applying, start, show, apply, close };
}

/** The batch node tester: one scheduler at a time, cancellable, updating rows in place. */
export function useNodeTests(setResult: (nodeId: string, result: NodeResult) => void): {
  progress: { done: number; total: number } | null;
  run: (nodeIds: readonly string[]) => void;
  cancel: () => void;
} {
  const toast = useToast();
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const scheduler = useRef<ReturnType<typeof createNodeTestQueue> | null>(null);
  const run = useCallback(
    (nodeIds: readonly string[]) => {
      if (nodeIds.length === 0 || scheduler.current !== null) return;
      const queue = createNodeTestQueue({
        run: (nodeId, signal) => testAirportNode(nodeId, signal),
        onProgress: (current) => {
          setProgress({ done: current.done, total: current.total });
        },
        onItem: (event) => {
          const answer = event.result;
          if (answer === undefined) return;
          setResult(event.nodeId, {
            health: answer.health,
            latencyMs: answer.latencyMs,
            checkedAt: answer.checkedAt,
          });
        },
      });
      scheduler.current = queue;
      void queue
        .start(nodeIds)
        .then((summary) => {
          toast.push(
            describeTestSummary({
              tested: summary.done,
              ok: summary.ok,
              failed: summary.failed,
              skipped: summary.skippedIds.length,
              truncated: false,
              pending: 0,
            }),
          );
        })
        .catch((cause: unknown) => {
          toast.push({
            title: 'Test run failed',
            description: describeAirportFailure(cause),
            tone: 'danger',
          });
        })
        .finally(() => {
          scheduler.current = null;
          setProgress(null);
        });
    },
    [setResult, toast],
  );
  const cancel = useCallback(() => {
    scheduler.current?.cancel();
  }, []);
  return { progress, run, cancel };
}
