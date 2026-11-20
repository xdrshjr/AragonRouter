import type { AdviceVerdict, AgentRun } from '@/components/console/agent/agent-types';
import { normalizeRun } from './agent-shapes';
import { meRequest, unwrapData } from './transport';

/**
 * `POST /api/me/agent/runs/:id/feedback`: rate one reflection advice (`null` withdraws the
 * rating). The answer is the updated activity row.
 */
export async function rateAgentAdvice(
  runId: string,
  verdict: AdviceVerdict | null,
  signal?: AbortSignal,
): Promise<AgentRun> {
  const payload = await meRequest(`/agent/runs/${encodeURIComponent(runId)}/feedback`, {
    method: 'POST',
    body: { verdict },
    signal,
  });
  const data = unwrapData<Record<string, unknown>>(payload);
  return normalizeRun(data.run);
}
