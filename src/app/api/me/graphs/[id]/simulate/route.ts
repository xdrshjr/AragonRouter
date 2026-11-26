import { ok } from '@/lib/api-helpers';
import { readBody, withGraphMember } from '@/lib/agent/graph/api';
import { readMine } from '@/lib/agent/graph/service';
import { compileNode } from '@/lib/agent/graph/compile';
import { renderEnvelope } from '@/lib/agent/inject/blocks';
import { rankGraphCandidates } from '@/lib/agent/graph/select';
import { loadAgentConfig } from '@/lib/agent/config';
import { parseConversation } from '@/lib/agent/digest/messages';
import { unitsOf } from '@/lib/agent/text';
import { getUserById } from '@/lib/users';
import { DEFAULT_USER_TIER } from '@/lib/types';
import type { Protocol } from '@/lib/agent/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

interface Params {
  params: Promise<{ id: string }>;
}

function readProtocol(value: unknown): Protocol {
  return value === 'openai' ? 'openai' : 'anthropic';
}

/**
 * Preview what would be injected for one message (spec GW §3.3, AC-GW-31).
 *
 * "Preview is the truth, not a sketch": the text comes from the same `compileNode` the live
 * pipeline uses, wrapped by the same `renderEnvelope`, and judged against the same budget. What
 * this route deliberately does *not* do is write a run, a step, a counter or an event - a member
 * experimenting must not pollute the statistics.
 */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withGraphMember(request, async (incoming, auth) => {
    const body = await readBody(incoming);
    const workflow = readMine({ userId: auth.user.id, isAdmin: auth.user.role === 'admin' }, id);
    const message = typeof body.message === 'string' ? body.message : '';
    const protocol = readProtocol(body.protocol);
    const config = loadAgentConfig();
    const conv = parseConversation(protocol, {
      model: 'preview',
      messages: [{ role: 'user', content: message }],
    });
    const candidates = conv
      ? rankGraphCandidates(
          {
            ownerUserId: auth.user.id,
            modelKey: 'preview',
            tier: getUserById(auth.user.id)?.tier ?? DEFAULT_USER_TIER,
            isAdmin: auth.user.role === 'admin',
          },
          conv,
          1,
        ).filter((candidate) => candidate.id === workflow.id)
      : [];
    const entry = workflow.definition.nodes.find((node) => node.kind === 'entry');
    if (!entry) {
      return ok(
        { envelopeText: null, units: 0, form: null, degraded: [], wouldTrigger: false, node: null, budgetUnits: config.graph.budgetUnits },
        200,
        NO_STORE,
      );
    }
    const compiled = compileNode(
      {
        definition: workflow.definition,
        workflowTitle: workflow.name,
        nodeId: entry.id,
        runId: 'r_preview',
        stepIndex: 1,
        stepTotal: Math.max(1, workflow.definition.nodes.length),
      },
      { graphUnits: config.graph.budgetUnits },
    );
    const envelopeText =
      compiled.line === null ? null : renderEnvelope({ memories: [], genes: [], review: null, graph: compiled.line, notice: null });
    return ok(
      {
        envelopeText,
        units: compiled.units || (envelopeText ? unitsOf(envelopeText) : 0),
        form: compiled.form,
        degraded: compiled.reason ? [{ kind: 'graph', reason: compiled.reason }] : [],
        wouldTrigger: candidates.length > 0,
        node: compiled.line ? { id: entry.id, title: entry.title } : null,
        budgetUnits: config.graph.budgetUnits,
      },
      200,
      NO_STORE,
    );
  });
}
