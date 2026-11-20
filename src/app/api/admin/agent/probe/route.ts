import { ok } from '@/lib/api-helpers';
import { writeAudit } from '@/lib/agent/audit';
import { validationError } from '@/lib/agent/errors';
import { readBody, withAgentAdmin } from '@/lib/agent/http';
import { placementWatch } from '@/lib/agent/placement-watch';
import { probeModel } from '@/lib/agent/probe/run';
import { listProbeReports, saveProbeReport } from '@/lib/agent/probe/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The stored reports (newest first) and the passive counters of every watched model. */
export async function GET(request: Request): Promise<Response> {
  return withAgentAdmin(request, () =>
    ok({ results: listProbeReports(), watch: placementWatch().snapshot() }),
  );
}

/** Send two tiny requests per real upstream of one model and report what each accepted. */
export async function POST(request: Request): Promise<Response> {
  return withAgentAdmin(request, async (incoming, auth) => {
    const body = await readBody(incoming);
    const modelId = typeof body.modelId === 'string' ? body.modelId.trim() : '';
    if (modelId.length === 0 || modelId.length > 200) {
      throw validationError('modelId', 'modelId must be a model name of at most 200 characters');
    }
    const report = await probeModel(modelId);
    saveProbeReport(report);
    const verdict = report.recommendation ?? 'inconclusive';
    writeAudit(auth.user.id, 'probe', null, `${modelId}: ${verdict}`);
    return ok({ report });
  });
}
