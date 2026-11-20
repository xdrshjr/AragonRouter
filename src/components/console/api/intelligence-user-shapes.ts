import {
  AGENT_TIERS,
  LEARNING_MODES,
  RUN_KINDS,
  RUN_STATUSES,
  type AdminContent,
  type AdminRun,
  type AdminUserDetail,
  type AdminUserPrefs,
  type AdminUserRow,
  type LearningMode,
  type UsageDay,
} from '@/components/console/intelligence/intelligence-types';
import { objectOf } from './airports-shapes';
import { bool, num, oneOf, readAdviceTally, rec, text } from './intelligence-shapes';
import { readCount, readIdentifier, readOptionalCount, readOptionalText } from './shapes';

/** Wire readers of the user, content and activity answers of the Intelligence console. */

export function normalizeUserRow(raw: unknown): AdminUserRow {
  const r = objectOf(raw, 'agent user');
  return {
    userId: readIdentifier(r.userId, 'agent user'),
    username: text(r.username, text(r.userId)),
    displayName: readOptionalText(r.displayName),
    tier: oneOf(r.tier, AGENT_TIERS, 'basic'),
    genes: readCount(r.genes),
    memories: readCount(r.memories),
    inbox: readCount(r.inbox),
    lastRunAt: readOptionalCount(r.lastRunAt),
    enabled: bool(r.enabled, true),
    disabledByAdmin: bool(r.disabledByAdmin, false),
  };
}

function readPrefs(raw: unknown): AdminUserPrefs {
  const r = rec(raw);
  const mode = (value: unknown): LearningMode | null =>
    typeof value === 'string' && (LEARNING_MODES as readonly string[]).includes(value)
      ? (value as LearningMode)
      : null;
  return {
    enabled: bool(r.enabled, true),
    reflection: bool(r.reflection, true),
    geneUse: bool(r.geneUse, true),
    memoryUse: bool(r.memoryUse, true),
    geneLearning: mode(r.geneLearning),
    memoryLearning: mode(r.memoryLearning),
    explicitCommands: bool(r.explicitCommands, true),
    onboarded: bool(r.onboarded, false),
  };
}

function readUsage(raw: unknown): UsageDay[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    const p = rec(item);
    return {
      day: text(p.day),
      kind: p.kind === 'learn' ? ('learn' as const) : ('fast' as const),
      calls: readCount(p.calls),
      inputTokens: readCount(p.inputTokens),
      outputTokens: readCount(p.outputTokens),
    };
  });
}

export function normalizeUserDetail(raw: unknown): AdminUserDetail {
  const r = objectOf(raw, 'agent user');
  return {
    ...normalizeUserRow(r),
    disabledReason: readOptionalText(r.disabledReason),
    prefs: readPrefs(r.prefs),
    usage: readUsage(r.usage),
    advice: readAdviceTally(r.advice),
  };
}

export function normalizeContent(raw: unknown): AdminContent {
  const r = objectOf(raw, 'agent content');
  const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.map(rec) : []);
  return {
    genes: list(r.genes).map((g) => ({
      id: text(g.id),
      name: text(g.name),
      type: text(g.type),
      status: text(g.status),
      body: text(g.body),
    })),
    memories: list(r.memories).map((m) => ({
      id: text(m.id),
      title: text(m.title),
      load: text(m.load),
      status: text(m.status),
      body: text(m.body),
    })),
  };
}

export function normalizeRun(raw: unknown): AdminRun {
  const r = objectOf(raw, 'agent run');
  return {
    id: readIdentifier(r.id, 'agent run'),
    at: num(r.at, 0),
    userId: readOptionalText(r.userId),
    username: readOptionalText(r.username),
    kind: oneOf(r.kind, RUN_KINDS, 'inject'),
    status: oneOf(r.status, RUN_STATUSES, 'ok'),
    reason: readOptionalText(r.reason),
    model: readOptionalText(r.model),
    fastLabel: readOptionalText(r.fastLabel),
    inputTokens: readOptionalCount(r.inputTokens),
    outputTokens: readOptionalCount(r.outputTokens),
    latencyMs: readOptionalCount(r.latencyMs),
  };
}
