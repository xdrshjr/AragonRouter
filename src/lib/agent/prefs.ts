import { execute, queryOne } from '@/lib/db';
import { LEARNING_MODES, type LearningMode } from '@/lib/agent/types';

const CACHE_MS = 2000;

export interface AgentUserPrefs {
  userId: string;
  enabled: boolean;
  reflection: boolean;
  geneUse: boolean;
  memoryUse: boolean;
  /** `null` = inherit `agent_config.userDefaults`. */
  geneLearning: LearningMode | null;
  memoryLearning: LearningMode | null;
  explicitCommands: boolean;
  /** Remind the member's Agent about gateway capabilities (spec CA 5.3); default on. */
  capabilityHints: boolean;
  /** Let the platform's skill cards ride along (spec SK 5.3); default on. */
  skillUse: boolean;
  /**
   * Let the platform put this member's Agent inside a configured workflow (spec GW §5).
   * `true` reads as "the member has not refused", NOT as "the feature is on": the feature
   * switch is `agent_config.graph.enabled`, and the two are ANDed.
   */
  graphUse: boolean;
  disabledByAdmin: boolean;
  disabledReason: string | null;
  onboardedAt: number | null;
  updatedAt: number;
}

interface PrefsRow {
  user_id: string;
  enabled: number;
  reflection: number;
  gene_use: number;
  memory_use: number;
  gene_learning: LearningMode | null;
  memory_learning: LearningMode | null;
  explicit_commands: number;
  /** Absent on a row read before the additive column existed. */
  capability_hints?: number;
  /** Absent on a row read before the additive column existed. */
  skill_use?: number;
  /** Absent on a row read before the additive column existed (spec GW §5). */
  graph_use?: number;
  disabled_by_admin: number;
  disabled_reason: string | null;
  onboarded_at: number | null;
  updated_at: number;
}

/** A user without a row reads as these defaults; no row is pre-created. */
export function defaultPrefs(userId: string): AgentUserPrefs {
  return {
    userId,
    enabled: true,
    reflection: true,
    geneUse: true,
    memoryUse: true,
    geneLearning: null,
    memoryLearning: null,
    explicitCommands: true,
    capabilityHints: true,
    skillUse: true,
    graphUse: true,
    disabledByAdmin: false,
    disabledReason: null,
    onboardedAt: null,
    updatedAt: 0,
  };
}

function toPrefs(row: PrefsRow): AgentUserPrefs {
  return {
    userId: row.user_id,
    enabled: Number(row.enabled) === 1,
    reflection: Number(row.reflection) === 1,
    geneUse: Number(row.gene_use) === 1,
    memoryUse: Number(row.memory_use) === 1,
    geneLearning: row.gene_learning,
    memoryLearning: row.memory_learning,
    explicitCommands: Number(row.explicit_commands) === 1,
    capabilityHints: row.capability_hints === undefined || Number(row.capability_hints) === 1,
    skillUse: row.skill_use === undefined || Number(row.skill_use) === 1,
    graphUse: row.graph_use === undefined || Number(row.graph_use) === 1,
    disabledByAdmin: Number(row.disabled_by_admin) === 1,
    disabledReason: row.disabled_reason,
    onboardedAt: row.onboarded_at === null ? null : Number(row.onboarded_at),
    updatedAt: Number(row.updated_at),
  };
}

const cache = new Map<string, { at: number; value: AgentUserPrefs }>();

export function getPrefs(userId: string, now: number = Date.now()): AgentUserPrefs {
  const hit = cache.get(userId);
  if (hit && now - hit.at < CACHE_MS) return hit.value;
  const row = queryOne<PrefsRow>('SELECT * FROM agent_user_prefs WHERE user_id = ?', [userId]);
  const value = row ? toPrefs(row) : defaultPrefs(userId);
  cache.set(userId, { at: now, value });
  if (cache.size > 2000) cache.clear();
  return value;
}

export interface PrefsPatch {
  enabled?: boolean;
  reflection?: boolean;
  geneUse?: boolean;
  memoryUse?: boolean;
  geneLearning?: LearningMode | null;
  memoryLearning?: LearningMode | null;
  explicitCommands?: boolean;
  capabilityHints?: boolean;
  skillUse?: boolean;
  graphUse?: boolean;
  /** Welcome card "confirm and start" with the inherited learning defaults. */
  onboard?: boolean;
}

export function isLearningMode(value: unknown): value is LearningMode {
  return typeof value === 'string' && (LEARNING_MODES as readonly string[]).includes(value);
}

/** Merge a patch into the user's prefs. Writing a learning field or `onboard` sets `onboarded_at`. */
export function patchPrefs(userId: string, patch: PrefsPatch, now: number = Date.now()): AgentUserPrefs {
  const current = getPrefsFresh(userId);
  const next: AgentUserPrefs = {
    ...current,
    enabled: patch.enabled ?? current.enabled,
    reflection: patch.reflection ?? current.reflection,
    geneUse: patch.geneUse ?? current.geneUse,
    memoryUse: patch.memoryUse ?? current.memoryUse,
    geneLearning: patch.geneLearning === undefined ? current.geneLearning : patch.geneLearning,
    memoryLearning: patch.memoryLearning === undefined ? current.memoryLearning : patch.memoryLearning,
    explicitCommands: patch.explicitCommands ?? current.explicitCommands,
    capabilityHints: patch.capabilityHints ?? current.capabilityHints,
    skillUse: patch.skillUse ?? current.skillUse,
    graphUse: patch.graphUse ?? current.graphUse,
  };
  const touchesLearning = patch.geneLearning !== undefined || patch.memoryLearning !== undefined;
  const onboardedAt = current.onboardedAt ?? (touchesLearning || patch.onboard === true ? now : null);
  writePrefs({ ...next, onboardedAt, updatedAt: now });
  return getPrefsFresh(userId);
}

/** Admin switch; the user cannot write this field. */
export function setDisabledByAdmin(userId: string, disabled: boolean, reason: string | null, now: number = Date.now()): AgentUserPrefs {
  const current = getPrefsFresh(userId);
  writePrefs({
    ...current,
    disabledByAdmin: disabled,
    disabledReason: disabled ? reason : null,
    updatedAt: now,
  });
  return getPrefsFresh(userId);
}

function getPrefsFresh(userId: string): AgentUserPrefs {
  cache.delete(userId);
  return getPrefs(userId);
}

function writePrefs(prefs: AgentUserPrefs): void {
  execute(
    `INSERT INTO agent_user_prefs
       (user_id, enabled, reflection, gene_use, memory_use, gene_learning, memory_learning,
        explicit_commands, capability_hints, skill_use, graph_use, disabled_by_admin,
        disabled_reason, onboarded_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id) DO UPDATE SET
       enabled = excluded.enabled, reflection = excluded.reflection, gene_use = excluded.gene_use,
       memory_use = excluded.memory_use, gene_learning = excluded.gene_learning,
       memory_learning = excluded.memory_learning, explicit_commands = excluded.explicit_commands,
       capability_hints = excluded.capability_hints, skill_use = excluded.skill_use,
       graph_use = excluded.graph_use,
       disabled_by_admin = excluded.disabled_by_admin, disabled_reason = excluded.disabled_reason,
       onboarded_at = excluded.onboarded_at, updated_at = excluded.updated_at`,
    [
      prefs.userId,
      prefs.enabled ? 1 : 0,
      prefs.reflection ? 1 : 0,
      prefs.geneUse ? 1 : 0,
      prefs.memoryUse ? 1 : 0,
      prefs.geneLearning,
      prefs.memoryLearning,
      prefs.explicitCommands ? 1 : 0,
      prefs.capabilityHints ? 1 : 0,
      prefs.skillUse ? 1 : 0,
      prefs.graphUse ? 1 : 0,
      prefs.disabledByAdmin ? 1 : 0,
      prefs.disabledReason,
      prefs.onboardedAt,
      prefs.updatedAt,
    ],
  );
}

export function resetPrefsCacheForTests(): void {
  cache.clear();
}
