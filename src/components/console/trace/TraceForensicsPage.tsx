'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useI18n } from '@/i18n/LocaleProvider';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { LoadingBlock } from '@/components/ui/Spinner';
import { CaptureModeBadge, CaptureStateBadge } from '@/components/console/trace/TraceBadges';
import { TraceTabs, type TraceTab } from '@/components/console/trace/TraceTabs';
import { TraceOverview } from '@/components/console/trace/TraceOverview';
import { TraceRequestDiff } from '@/components/console/trace/TraceRequestDiff';
import { TraceRsiPanel } from '@/components/console/trace/TraceRsiPanel';
import { TraceInspectorPanel } from '@/components/console/trace/TraceInspectorPanel';
import { TraceUpstreamPanel } from '@/components/console/trace/TraceUpstreamPanel';
import { TraceResponsePanel } from '@/components/console/trace/TraceResponsePanel';
import { TraceTimeline } from '@/components/console/trace/TraceTimeline';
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

/**
 * C-TRACE: the shareable, full-page forensics view (`/console/logs/[id]`).
 *
 * The same seven panels as the drawer, laid out at page width instead of inside a slide-over
 * (spec §8.1: drawer and page share one set of components; only the width differs). Keeping it a separate client
 * component means the URL can be bookmarked, refreshed and shared, which a drawer cannot.
 */

export interface TraceForensicsPageProps {
  /** The log row this page is about; `null` when the URL named no row. */
  logId: string | null;
  traceId: string | null;
}

const REQUEST_ROLES: TraceBodyRole[] = ['request', 'request_rewritten'];
const RSI_ROLES: TraceBodyRole[] = ['injection'];
const INSPECTOR_ROLES: TraceBodyRole[] = ['review_prompt', 'review_reply'];
const RESPONSE_ROLES: TraceBodyRole[] = ['response', 'response_tail'];

/** One body per role; there is exactly one of each in practice. */
function byRole(bodies: readonly TraceBodyText[]): Map<TraceBodyRole, TraceBodyText> {
  const map = new Map<TraceBodyRole, TraceBodyText>();
  for (const body of bodies) map.set(body.role, body);
  return map;
}

export function TraceForensicsPage({ logId, traceId }: TraceForensicsPageProps): ReactNode {
  const { t } = useI18n();
  const [tab, setTab] = useState<TraceTab>('overview');
  const [detail, setDetail] = useState<TraceDetail | null>(null);
  const [bodies, setBodies] = useState<TraceBodyText[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);

  useEffect(() => {
    if (!traceId) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    void (async () => {
      try {
        setDetail(await getTrace(traceId, controller.signal));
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
  }, [t, traceId]);

  // Bodies load on demand, and each role shown is recorded once (spec §9.3).
  useEffect(() => {
    if (!traceId) return;
    const roles =
      tab === 'request'
        ? REQUEST_ROLES
        : tab === 'rsi'
          ? RSI_ROLES
          : tab === 'inspector'
            ? INSPECTOR_ROLES
            : tab === 'response'
              ? RESPONSE_ROLES
              : [];
    if (roles.length === 0) return;
    if (roles.every((role) => bodies.some((body) => body.role === role))) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const fetched = await getTraceBodies(traceId, {}, controller.signal);
        setBodies(fetched);
        for (const role of roles) {
          const present = fetched.find((body) => body.role === role);
          if (present) void revealTraceBody(traceId, { role, seq: present.seq, reason: 'forensics page' });
        }
      } catch {
        // A failed body read leaves the tab empty, with its own explanation; the header stays.
      }
    })();
    return () => {
      controller.abort();
    };
  }, [bodies, tab, traceId]);

  const roleMap = useMemo(() => byRole(bodies), [bodies]);
  const body = (role: TraceBodyRole): TraceBodyText | null => roleMap.get(role) ?? null;

  if (loading) return <LoadingBlock label={t('trace.loading')} />;
  if (error) return <ErrorState title={t('trace.error.load')} message={error.message} />;
  if (!traceId || !detail) {
    return (
      <EmptyState
        title={t('trace.empty.notCaptured')}
        description={logId ? t('trace.empty.notCapturedHint') : t('trace.error.load')}
      />
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="min-w-0 flex-1 truncate text-base font-semibold leading-6 text-text">
          {t('trace.title')}
        </h1>
        <CaptureStateBadge state={detail.trace.captureState} />
        <CaptureModeBadge mode={detail.trace.captureMode} />
      </header>
      <p className="text-xs leading-5 text-muted">{t('trace.subtitle')}</p>

      <TraceTabs value={tab} onChange={setTab} />

      <div className="min-w-0">
        {tab === 'overview' ? <TraceOverview detail={detail} /> : null}
        {tab === 'request' ? (
          <TraceRequestDiff
            original={body('request')}
            rewritten={body('request_rewritten')}
            loading={false}
          />
        ) : null}
        {tab === 'rsi' ? (
          <TraceRsiPanel
            rsi={detail.rsi}
            injection={body('injection')}
            loading={false}
            captureMode={detail.trace.captureMode}
          />
        ) : null}
        {tab === 'inspector' ? (
          <TraceInspectorPanel
            inspector={detail.inspector}
            usage={detail.usage}
            prompt={body('review_prompt')}
            reply={body('review_reply')}
            loading={false}
            captureMode={detail.trace.captureMode}
          />
        ) : null}
        {tab === 'upstream' ? (
          <TraceUpstreamPanel routing={detail.routing} captureMode={detail.trace.captureMode} />
        ) : null}
        {tab === 'response' ? (
          <TraceResponsePanel
            response={detail.response}
            body={body('response')}
            tail={body('response_tail')}
            loading={false}
            captureMode={detail.trace.captureMode}
          />
        ) : null}
        {tab === 'timeline' ? (
          <TraceTimeline
            spans={detail.spans}
            totalMs={
              detail.trace.completedAt
                ? Math.max(0, Date.parse(detail.trace.completedAt) - Date.parse(detail.trace.createdAt))
                : 0
            }
          />
        ) : null}
      </div>
    </div>
  );
}
