import { fail, ok, withAdmin } from '@/lib/api-helpers';
import { getEgressCoreMode } from '@/lib/env';
import { restartEgressCore } from '@/lib/egress/engine';
import { AirportValidationError } from '@/lib/egress/airports/crud';
import { guardAirports, parseOptionalBody } from '../../airports/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Longest `reason` accepted; the kernel prefixes it to a log line. */
const REASON_MAX = 200;

/**
 * `{reason}` as the log text, or `undefined` to keep the kernel's default.
 *
 * The reason is a human note ("after editing the config"), never data: a non-string is
 * refused rather than stringified, because the value ends up in a log line where `[object
 * Object]` would hide the real story.
 */
function readReason(body: Record<string, unknown>): string | undefined {
  const raw = body.reason;
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') throw new AirportValidationError('reason must be a string');
  const trimmed = raw.trim();
  return trimmed.length === 0 ? undefined : trimmed.slice(0, REASON_MAX);
}

/**
 * C-EGRESS: reload/restart the optional mihomo core.
 *
 * Idempotent in the sense that matters to a console: calling it twice just restarts twice and
 * the second answer describes the state after the second restart. The reason is logged, never
 * a secret - callers pass fixed text.
 *
 * Without a configured core the answer is `409 egress core is not enabled`: the built-in
 * dialer has no process to restart, and pretending otherwise would look like a successful
 * action that changed nothing.
 *
 * @returns `200 {data: EgressStatusPayload}` with the new state; `409` when the core is not
 *   configured; `400` for a non-string `reason` or a body that is not JSON.
 */
export async function POST(request: Request): Promise<Response> {
  return withAdmin(request, async (incoming) => {
    if (getEgressCoreMode() !== 'mihomo') return fail('egress core is not enabled', 409);
    const parsed = await parseOptionalBody(incoming);
    if (!parsed.ok) return fail(parsed.message, parsed.status);
    return guardAirports(async () => ok(await restartEgressCore(readReason(parsed.body))));
  });
}
