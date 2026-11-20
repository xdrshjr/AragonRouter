import type { ProbeReport } from '@/components/console/intelligence/intelligence-types';
import { dataOf } from './airports-shapes';
import { normalizeProbeReport, readData, rec } from './intelligence-shapes';
import { adminRequest } from './transport';

/**
 * `/api/admin/agent/probe`: the compatibility check of one model's injection placement
 * (spec P2-6). It costs a few real tokens, so the console only calls it on a click.
 */

const PATH = '/agent/probe';

export interface ProbeOverview {
  /** The latest stored report per model, newest first. */
  results: ProbeReport[];
}

/** Send two tiny requests per real upstream of `modelId` and report what each accepted. */
export async function runAgentProbe(modelId: string, signal?: AbortSignal): Promise<ProbeReport> {
  const payload = await adminRequest(PATH, { method: 'POST', body: { modelId }, signal });
  return normalizeProbeReport(rec(readData(payload, 'probe')).report);
}

export async function listAgentProbes(signal?: AbortSignal): Promise<ProbeOverview> {
  const data = rec(dataOf(await adminRequest(PATH, { signal }), 'probe results'));
  const results = Array.isArray(data.results) ? data.results : [];
  return { results: results.map(normalizeProbeReport) };
}
