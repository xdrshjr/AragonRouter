'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Drawer } from '@/components/ui/Drawer';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { LoadingBlock } from '@/components/ui/Spinner';
import { useI18n } from '@/i18n/LocaleProvider';
import {
  ApiError,
  getTrace,
  getTraceBodies,
  isAbortError,
  revealTraceBody,
} from '@/components/console/api';
import type {
  TraceBodyRole,
  TraceBodyText,
  TraceDetail,
} from '@/components/console/api';
import { TraceTabs, type TraceTab } from '@/components/console/trace/TraceTabs';
import { TraceOverview } from '@/components/console/trace/TraceOverview';
import { TraceRequestDiff } from '@/components/console/trace/TraceRequestDiff';
import { TraceRsiPanel } from '@/components/console/trace/TraceRsiPanel';
import { TraceInspectorPanel } from '@/components/console/trace/TraceInspectorPanel';
import { TraceUpstreamPanel } from '@/components/console/trace/TraceUpstreamPanel';
import { TraceResponsePanel } from '@/components/console/trace/TraceResponsePanel';
import { TraceTimeline } from '@/components/console/trace/TraceTimeline';

/**
 * C-TRACE: the drawer (spec §8.1 / §8.4).
 *
 * Layout only: it owns the fetch, the tab state and the URL, and hands each tab its slice of
 * the DTO. The standalone page (`/console/logs/[id]`) renders the same `TraceTabs` + panels at
 * full width, which is why nothing here assumes it is inside a slide-over.
 *
 * Three behaviours are load-bearing:
 *  - **bodies are lazy** - the detail response carries only references, so opening the drawer
 *    never downloads 256 KiB of prompts (spec §9.2);
 *  - **each role is fetched once** - the fetch is keyed by a ref, not by the `bodies` state it
 *    writes. Depending on that state made a "meta only" trace (no bodies at all) re-request on
 *    every render, which is an unbounded request loop on the one screen an operator leaves open;
 *  - **revealing is audited** - the first time a body's text is displayed, the drawer posts
 *    `/reveal`, so "an administrator read this" is a fact in `agent_audit` (spec §9.3).
 */

/** The bodies the drawer needs, by role. Loaded lazily, per tab. */
const REQUEST_ROLES: TraceBodyRole[] = ['request', 'request_rewritten'];
const RSI_ROLES: TraceBodyRole[] = ['injection'];
const INSPECTOR_ROLES: TraceBodyRole[] = ['review_prompt', 'review_reply'];
const RESPONSE_ROLES: TraceBodyRole[] = ['response', 'response_tail'];

export interface TraceDrawerProps {
  open: boolean;
  traceId: string | null;
  /** The log row this drawer was opened from, used for the URL and the audit trail. */
  logId?: string | null;
  onClose: () => void;
}

/** One body per role, last writer wins (there is exactly one of each in practice). */
function byRole(bodies: readonly TraceBodyText[]): Map<TraceBodyRole, TraceBodyText> {
  const map = new Map<TraceBodyRole, TraceBodyText>();
  for (const body of bodies) map.set(body.role, body);
  return map;
}

/** The roles the active tab needs; the timeline and overview read only the DTO. */
function rolesForTab(tab: TraceTab): readonly TraceBodyRole[] {
  if (tab === 'request') return REQUEST_ROLES;
  if (tab === 'rsi') return RSI_ROLES;
  if (tab === 'inspector') return INSPECTOR_ROLES;
  if (tab === 'response') return RESPONSE_ROLES;
  return [];
}

export function TraceDrawer({ open, traceId, logId, onClose }: TraceDrawerProps): ReactNode {
  const { t } = useI18n();
  const [tab, setTab] = useState<TraceTab>('overview');
  const [detail, setDetail] = useState<TraceDetail | null>(null);
  const [bodies, setBodies] = useState<TraceBodyText[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingBodies, setLoadingBodies] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);
  /** Roles already requested for the current trace: the guard that stops the request loop. */
  const askedRef = useRef<{ traceId: string | null; roles: Set<TraceBodyRole> }>({
    traceId: null,
    roles: new Set(),
  });

  // Reset when the drawer is pointed at another request, so no stale evidence is shown.
  useEffect(() => {
    if (!open || !traceId) return;
    setTab('overview');
    setDetail(null);
    setBodies([]);
    setError(null);
    setShowShortcuts(false);
    askedRef.current = { traceId, roles: new Set() };
  }, [open, traceId]);

  // The header, once per opened trace.
  useEffect(() => {
    if (!open || !traceId) return;
    const controller = new AbortController();
    setLoading(true);
    void (async () => {
      try {
        const next = await getTrace(traceId, controller.signal);
        setDetail(next);
      } catch (caught) {
        if (isAbortError(caught)) return;
        setError(caught instanceof ApiError ? caught : new ApiError(t('trace.error.load'), 0, 'protocol'));
      } finally {
        setLoading(false);
      }
    })();
    return () => {
      controller.abort();
    };
  }, [open, t, traceId]);

  /** Fetch the roles a tab needs, at most once each per trace, and record the reveal. */
  const loadBodies = useCallback(
    async (roles: readonly TraceBodyRole[]) => {
      if (!traceId) return;
      const asked = askedRef.current;
      if (asked.traceId !== traceId) {
        askedRef.current = { traceId, roles: new Set() };
      }
      const wanted = roles.filter((role) => !askedRef.current.roles.has(role));
      if (wanted.length === 0) return;
      // Mark before awaiting: a second render while this is in flight must not ask again.
      for (const role of wanted) askedRef.current.roles.add(role);
      setLoadingBodies(true);
      try {
        const fetched = await getTraceBodies(traceId);
        setBodies(fetched);
        // One audit row per role an administrator actually looked at (spec §9.3). A failed
        // audit write does not hide the text: the evidence is already on screen.
        for (const role of wanted) {
          const present = fetched.find((body) => body.role === role);
          if (!present) continue;
          void revealTraceBody(traceId, { role, seq: present.seq, reason: 'forensics drawer' });
        }
      } catch (caught) {
        if (!isAbortError(caught)) setBodies([]);
      } finally {
        setLoadingBodies(false);
      }
    },
    [traceId],
  );

  // Load what the active tab needs, so "open the drawer" stays cheap.
  useEffect(() => {
    if (!open || !traceId) return;
    void loadBodies(rolesForTab(tab));
  }, [loadBodies, open, tab, traceId]);

  // Keyboard: the design asks for `Esc`, `g i`, `g r` and `?` (spec §8.3). One listener, added
  // only while the drawer is open, and it never swallows keys typed into a field.
  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    let pendingG = false;
    const onKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (event.key === 'Escape') {
        if (showShortcuts) setShowShortcuts(false);
        else onClose();
        return;
      }
      if (event.key === '?') {
        setShowShortcuts((value) => !value);
        return;
      }
      if (event.key === 'g') {
        pendingG = true;
        return;
      }
      if (pendingG && event.key === 'i') {
        pendingG = false;
        setTab('rsi');
        return;
      }
      if (pendingG && event.key === 'r') {
        pendingG = false;
        setTab('response');
        return;
      }
      pendingG = false;
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose, open, showShortcuts]);

  const roleMap = useMemo(() => byRole(bodies), [bodies]);

  // URL sync: the drawer is shareable and the back button closes it (spec §8.1).
  useEffect(() => {
    if (!open || !traceId || typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    url.searchParams.set('trace', traceId);
    if (logId) url.pathname = `/console/logs/${encodeURIComponent(logId)}`;
    window.history.replaceState(null, '', url.toString());
  }, [logId, open, traceId]);

  const body = (role: TraceBodyRole): TraceBodyText | null => roleMap.get(role) ?? null;

  function renderTab(): ReactNode {
    if (loading) return <LoadingBlock label={t('trace.loading')} />;
    if (error) return <ErrorState title={t('trace.error.load')} message={error.message} />;
    if (!detail) {
      return (
        <EmptyState
          title={t('trace.empty.notCaptured')}
          description={t('trace.empty.notCapturedHint')}
          compact
        />
      );
    }
    if (tab === 'overview') return <TraceOverview detail={detail} />;
    if (tab === 'request') {
      return (
        <TraceRequestDiff
          original={body('request')}
          rewritten={body('request_rewritten')}
          loading={loadingBodies}
        />
      );
    }
    if (tab === 'rsi') {
      return (
        <TraceRsiPanel
          rsi={detail.rsi}
          injection={body('injection')}
          loading={loadingBodies}
          captureMode={detail.trace.captureMode}
        />
      );
    }
    if (tab === 'inspector') {
      return (
        <TraceInspectorPanel
          inspector={detail.inspector}
          usage={detail.usage}
          prompt={body('review_prompt')}
          reply={body('review_reply')}
          loading={loadingBodies}
          captureMode={detail.trace.captureMode}
        />
      );
    }
    if (tab === 'upstream') {
      return <TraceUpstreamPanel routing={detail.routing} captureMode={detail.trace.captureMode} />;
    }
    if (tab === 'response') {
      return (
        <TraceResponsePanel
          response={detail.response}
          body={body('response')}
          tail={body('response_tail')}
          loading={loadingBodies}
          captureMode={detail.trace.captureMode}
        />
      );
    }
    return (
      <TraceTimeline
        spans={detail.spans}
        totalMs={
          detail.trace.completedAt
            ? Math.max(0, Date.parse(detail.trace.completedAt) - Date.parse(detail.trace.createdAt))
            : 0
        }
      />
    );
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={t('trace.title')}
      description={t('trace.subtitle')}
      className="sm:w-[min(1120px,92vw)]"
    >
      <div className="flex min-w-0 flex-col gap-4">
        <TraceTabs value={tab} onChange={setTab} />
        {showShortcuts ? <ShortcutSheet /> : null}
        <div className="min-w-0">{renderTab()}</div>
      </div>
    </Drawer>
  );
}

/**
 * The `?` sheet.
 *
 * Rendered inline rather than as a dialog: the drawer already traps focus, and a second trap
 * inside it is the classic way to lose keyboard access altogether.
 */
function ShortcutSheet(): ReactNode {
  const { t } = useI18n();
  return (
    <div className="rounded-md border border-border bg-surface-2 px-3 py-2 text-[11px] leading-5">
      <p className="font-medium text-text">{t('trace.shortcuts.title')}</p>
      <ul className="mt-1 flex flex-col gap-0.5 text-muted">
        <li>
          <kbd className="mono">Esc</kbd> — {t('trace.shortcuts.escape')}
        </li>
        <li>
          <kbd className="mono">g i</kbd> — {t('trace.shortcuts.injection')}
        </li>
        <li>
          <kbd className="mono">g r</kbd> — {t('trace.shortcuts.response')}
        </li>
        <li>
          <kbd className="mono">?</kbd> — {t('trace.shortcuts.help')}
        </li>
      </ul>
    </div>
  );
}
