import type { Metadata } from 'next';
import { getServerTranslator } from '@/i18n/server';
import { TraceForensicsPage } from '@/components/console/trace/TraceForensicsPage';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslator();
  return { title: t('trace.title') };
}

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * `/console/logs/[id]` - the shareable forensics page (C-TRACE, spec §8.1).
 *
 * A drawer that can only be reached by clicking cannot be pasted into a ticket, which is the
 * point of giving the evidence its own URL. `?trace=` names the trace; the path segment names
 * the log row, so a trace whose `request_log_id` was pruned still opens.
 *
 * The page itself is a client component: the evidence is administrator-only data fetched
 * through `/api/admin/traces/**`, and `AuthGuard` (the console's real gate) lives on the
 * client, exactly like every other page under `/console`.
 */
export default async function LogTracePage({ params, searchParams }: PageProps): Promise<React.ReactNode> {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const traceParam = query.trace;
  const traceId = Array.isArray(traceParam) ? traceParam[0] : traceParam;
  return <TraceForensicsPage logId={id ?? null} traceId={traceId ?? null} />;
}
