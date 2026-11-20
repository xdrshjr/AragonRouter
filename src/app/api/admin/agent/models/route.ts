import { ok } from '@/lib/api-helpers';
import { listAdminModels } from '@/lib/agent/admin-service';
import { writeAudit } from '@/lib/agent/audit';
import { clampFastTarget } from '@/lib/agent/config';
import { AgentError, validationError } from '@/lib/agent/errors';
import { readBody, readChoice, withAgentAdmin } from '@/lib/agent/http';
import {
  bulkSetPolicies,
  deleteModelPolicy,
  upsertModelPolicy,
  type PolicyPatch,
} from '@/lib/agent/policy-repo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BULK = 200;

function readSwitch(body: Record<string, unknown>, name: 'reflection' | 'gene' | 'memory'): boolean | undefined {
  const value = body[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') throw validationError(name, `${name} must be a boolean`);
  return value;
}

function readModelId(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > 200) {
    throw validationError(path, `${path} must be a model name of at most 200 characters`);
  }
  return value.trim();
}

function readPolicyPatch(body: Record<string, unknown>): PolicyPatch {
  const patch: PolicyPatch = {};
  for (const name of ['reflection', 'gene', 'memory'] as const) {
    const value = readSwitch(body, name);
    if (value !== undefined) patch[name] = value;
  }
  if ('fastOverride' in body) {
    const target = body.fastOverride === null ? null : clampFastTarget(body.fastOverride);
    if (body.fastOverride !== null && target === null) throw validationError('fastOverride', 'invalid fast target');
    patch.fastOverride = target;
  }
  if ('reflectionEvery' in body) {
    const every = body.reflectionEvery;
    if (every !== null && (typeof every !== 'number' || !Number.isInteger(every) || every < 1 || every > 20)) {
      throw validationError('reflectionEvery', 'reflectionEvery must be an integer from 1 to 20 or null');
    }
    patch.reflectionEvery = every as number | null;
  }
  if ('focus' in body) {
    const focus = body.focus;
    if (focus !== null && (typeof focus !== 'string' || focus.length > 500)) {
      throw validationError('focus', 'focus must be text of at most 500 characters or null');
    }
    patch.focus = focus === '' ? null : (focus as string | null);
  }
  if ('placement' in body) {
    const placement = body.placement;
    if (placement !== null && placement !== 'tail' && placement !== 'system') {
      throw validationError('placement', 'placement must be tail, system or null');
    }
    patch.placement = placement;
  }
  if (typeof body.note === 'string') patch.note = body.note.slice(0, 500);
  return patch;
}

/** Catalog models and route names merged with their policy rows. */
export async function GET(request: Request): Promise<Response> {
  return withAgentAdmin(request, (incoming) => {
    const params = new URL(incoming.url).searchParams;
    return ok(
      listAdminModels({
        q: params.get('q')?.trim() ?? '',
        state: readChoice(params, 'state', ['on', 'off', 'unset'] as const) ?? null,
        kind: readChoice(params, 'kind', ['model', 'route'] as const) ?? null,
      }),
    );
  });
}

/** Upsert one policy row, or delete it with `inherit: true`. */
export async function PUT(request: Request): Promise<Response> {
  return withAgentAdmin(request, async (incoming, auth) => {
    const body = await readBody(incoming);
    const modelId = readModelId(body.modelId, 'modelId');
    if (body.inherit === true) {
      deleteModelPolicy(modelId);
      writeAudit(auth.user.id, 'model_policy_update', null, `${modelId}: inherit`);
      return ok({ modelId, explicit: false });
    }
    const patch = readPolicyPatch(body);
    const policy = upsertModelPolicy(modelId, patch);
    writeAudit(auth.user.id, 'model_policy_update', null, `${modelId}: ${Object.keys(patch).join(',')}`);
    return ok(policy);
  });
}

/** Set the three switches on up to 200 models at once. */
export async function PATCH(request: Request): Promise<Response> {
  return withAgentAdmin(request, async (incoming, auth) => {
    const body = await readBody(incoming);
    const ids = body.modelIds;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_BULK) {
      throw new AgentError('AGENT_VALIDATION', `modelIds must hold 1 to ${MAX_BULK} names`, { path: 'modelIds' });
    }
    const modelIds = ids.map((id, index) => readModelId(id, `modelIds[${index}]`));
    const patch = readPolicyPatch(body);
    const affected = bulkSetPolicies(modelIds, patch);
    writeAudit(auth.user.id, 'model_policy_update', null, `bulk ${affected}: ${Object.keys(patch).join(',')}`);
    return ok({ affected });
  });
}
