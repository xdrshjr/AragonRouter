import { ok } from '@/lib/api-helpers';
import { clampFastTarget, loadAgentConfig } from '@/lib/agent/config';
import { AgentError, validationError } from '@/lib/agent/errors';
import { callFastModelUnguarded } from '@/lib/agent/fast/call';
import { resolveFastTarget } from '@/lib/agent/fast/target';
import { readOptionalBody, withAgentAdmin } from '@/lib/agent/http';
import { buildReviewSystem } from '@/lib/agent/reflection/prompt';
import type { FastModelTestDto } from '@/lib/agent/dto';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SAMPLE_DIGEST =
  'Goal: fix the failing unit test in the parser module.\n' +
  'Turn 1:\n  tools: read_file(src/parser.ts), bash(npm test) FAILED\n  said: The test fails on an empty input.';

/**
 * One real call of the (given or configured) fast model with a small review sample. Counts no
 * quota and neither reads nor feeds the circuit breaker, so a test can never trip it.
 */
export async function POST(request: Request): Promise<Response> {
  return withAgentAdmin(request, async (incoming) => {
    const body = await readOptionalBody(incoming);
    const config = loadAgentConfig();
    let target = config.fast.target;
    if (body.target !== undefined && body.target !== null) {
      target = clampFastTarget(body.target);
      if (!target) throw validationError('target', 'invalid fast target');
    }
    const resolved = resolveFastTarget(target);
    if (!resolved) throw new AgentError('AGENT_FAST_UNAVAILABLE', 'no usable fast model is configured');
    const result = await callFastModelUnguarded({
      resolved,
      system: buildReviewSystem(config.reflection.maxChars, ''),
      user: SAMPLE_DIGEST,
      maxTokens: 128,
      timeoutMs: config.fast.timeoutMs,
    });
    if (!result.ok) {
      throw new AgentError('AGENT_FAST_FAILED', `the fast model call failed: ${result.reason}`, {
        reason: result.reason,
        latencyMs: result.latencyMs,
      });
    }
    const data: FastModelTestDto = {
      ok: true,
      label: resolved.label,
      latencyMs: result.latencyMs,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      sample: result.text.slice(0, 400),
    };
    return ok(data);
  });
}
