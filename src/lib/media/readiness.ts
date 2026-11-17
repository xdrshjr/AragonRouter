/**
 * Readiness of a capability (spec §3.2, §5.5): is it on, configured, and does anything
 * behind it still work.
 *
 * The answer is a state, not a boolean, and the console and the client list share this one
 * computation. It reads the database with three aggregate queries however many capabilities
 * are asked about, so the capability matrix does not cost 6 x N lookups.
 *
 * It depends on the clock (`now` is an input) because of RV-2: a credential that is
 * `invalid` / `exhausted` and still cooling is out of rotation, but once the cooldown passes
 * the pool puts it on an "observation" tier where one real request may prove it works again
 * (a topped-up balance heals itself). Declaring such a pool `down` would block that request
 * for ever, so `down` only holds while every credential is still cooling.
 */

import { queryAll } from '@/lib/db';
import { ensureCapabilityCatalog } from './catalog';
import {
  CAPABILITY_IDS,
  PROBE_OUTCOMES,
  type CapabilityId,
  type ProbeOutcome,
  type Readiness,
  type ReadinessCounts,
  type ReadinessState,
} from './types';

/** Stable reason tokens; the console resolves its explanation copy from them. */
export const READINESS_REASONS = {
  capabilityOff: 'capability_off',
  noProvider: 'no_provider',
  noCredential: 'no_credential',
  allCredentialsDown: 'all_credentials_down',
  awaitingRecheck: 'awaiting_recheck',
  credentialsUnhealthy: 'credentials_unhealthy',
  lastTestFailed: 'last_test_failed',
  healthy: 'healthy',
} as const;

/**
 * Probe answers that count against a provider's readiness. `ok` is a pass and
 * `unverifiable` means the probe could not decide, so neither is a failure.
 */
export const FAILED_PROBE_OUTCOMES: readonly ProbeOutcome[] = PROBE_OUTCOMES.filter(
  (outcome) => outcome !== 'ok' && outcome !== 'unverifiable',
);

const PROBE_FAILURE_MARKS = FAILED_PROBE_OUTCOMES.map(() => '?').join(', ');

interface ProviderCountRow {
  capability_id: CapabilityId;
  enabled: number;
  providers: number;
  enabled_providers: number;
}

interface CredentialCountRow {
  capability_id: CapabilityId;
  credentials: number;
  serviceable: number;
  healthy: number;
  down_cooling: number;
  awaiting_recheck: number;
  cooling: number;
}

interface ProbeFailureRow {
  capability_id: CapabilityId;
  failed_tests: number;
}

/** Query 1: the on/off switch and how many upstreams each capability has. */
const PROVIDER_COUNTS_SQL = `
  SELECT c.id AS capability_id, c.enabled AS enabled,
         COUNT(p.id) AS providers,
         COALESCE(SUM(p.enabled), 0) AS enabled_providers
    FROM capabilities c
    LEFT JOIN capability_providers p ON p.capability_id = c.id
   WHERE (? IS NULL OR c.id = ?)
   GROUP BY c.id`;

/**
 * Query 2: credential counts. "Serviceable" = enabled, unexpired, on an enabled upstream.
 * The persistent-bad credentials split into two buckets at the cooldown boundary (RV-2):
 * still cooling (`cooldown_until > now`) and awaiting a re-check.
 */
const CREDENTIAL_COUNTS_SQL = `
  SELECT capability_id,
         COUNT(*) AS credentials,
         COALESCE(SUM(is_serviceable), 0) AS serviceable,
         COALESCE(SUM(CASE WHEN is_serviceable = 1 AND is_persistent_bad = 0
                            AND is_cooling = 0 THEN 1 ELSE 0 END), 0) AS healthy,
         COALESCE(SUM(CASE WHEN is_serviceable = 1 AND is_persistent_bad = 1
                            AND is_cooling = 1 THEN 1 ELSE 0 END), 0) AS down_cooling,
         COALESCE(SUM(CASE WHEN is_serviceable = 1 AND is_persistent_bad = 1
                            AND is_cooling = 0 THEN 1 ELSE 0 END), 0) AS awaiting_recheck,
         COALESCE(SUM(CASE WHEN is_serviceable = 1 AND is_cooling = 1
                           THEN 1 ELSE 0 END), 0) AS cooling
    FROM (
      SELECT p.capability_id AS capability_id,
             (p.enabled = 1 AND k.enabled = 1
              AND (k.expires_at IS NULL OR k.expires_at > ?)) AS is_serviceable,
             (k.health IN ('invalid', 'exhausted')) AS is_persistent_bad,
             (k.cooldown_until IS NOT NULL AND k.cooldown_until > ?) AS is_cooling
        FROM capability_credentials k
        JOIN capability_providers p ON p.id = k.provider_id
       WHERE (? IS NULL OR p.capability_id = ?)
    )
   GROUP BY capability_id`;

/** Query 3: enabled upstreams whose latest probe failed. */
const PROBE_FAILURES_SQL = `
  SELECT capability_id,
         COALESCE(SUM(CASE WHEN last_test_outcome IN (${PROBE_FAILURE_MARKS})
                           THEN 1 ELSE 0 END), 0) AS failed_tests
    FROM capability_providers
   WHERE enabled = 1 AND (? IS NULL OR capability_id = ?)
   GROUP BY capability_id`;

function indexByCapability<Row extends { capability_id: CapabilityId }>(
  rows: Row[],
): Map<CapabilityId, Row> {
  return new Map(rows.map((row) => [row.capability_id, row]));
}

const NO_COUNTS: ReadinessCounts = {
  providers: 0,
  enabledProviders: 0,
  credentials: 0,
  serviceable: 0,
  healthy: 0,
  downCooling: 0,
  awaitingRecheck: 0,
  cooling: 0,
};

/** Everything the state machine reads for one capability. */
interface ReadinessInputs {
  isEnabled: boolean;
  counts: ReadinessCounts;
  failedTests: number;
}

function toInputs(
  provider: ProviderCountRow | undefined,
  credential: CredentialCountRow | undefined,
  probe: ProbeFailureRow | undefined,
): ReadinessInputs {
  return {
    isEnabled: provider !== undefined && Number(provider.enabled) === 1,
    failedTests: Number(probe?.failed_tests ?? 0),
    counts: {
      ...NO_COUNTS,
      providers: Number(provider?.providers ?? 0),
      enabledProviders: Number(provider?.enabled_providers ?? 0),
      credentials: Number(credential?.credentials ?? 0),
      serviceable: Number(credential?.serviceable ?? 0),
      healthy: Number(credential?.healthy ?? 0),
      downCooling: Number(credential?.down_cooling ?? 0),
      awaitingRecheck: Number(credential?.awaiting_recheck ?? 0),
      cooling: Number(credential?.cooling ?? 0),
    },
  };
}

function verdict(state: ReadinessState, reason: string, counts: ReadinessCounts): Readiness {
  return { state, reason, counts };
}

/**
 * Evaluate the states of §3.2 in order; the first match wins.
 *
 * `degraded` covers three situations in which traffic is still let through: some credential
 * is bad or cooling, every credential is persistently bad but at least one has served its
 * cooldown (RV-2), or the latest upstream probe failed.
 */
function decideReadiness(inputs: ReadinessInputs): Readiness {
  const { counts } = inputs;
  const reasons = READINESS_REASONS;
  if (!inputs.isEnabled) return verdict('off', reasons.capabilityOff, counts);
  if (counts.enabledProviders === 0) return verdict('no_provider', reasons.noProvider, counts);
  if (counts.serviceable === 0) return verdict('no_credential', reasons.noCredential, counts);
  if (counts.downCooling === counts.serviceable) {
    return verdict('down', reasons.allCredentialsDown, counts);
  }
  const persistentlyBad = counts.downCooling + counts.awaitingRecheck;
  if (persistentlyBad === counts.serviceable) {
    return verdict('degraded', reasons.awaitingRecheck, counts);
  }
  if (counts.healthy < counts.serviceable) {
    return verdict('degraded', reasons.credentialsUnhealthy, counts);
  }
  if (inputs.failedTests > 0) return verdict('degraded', reasons.lastTestFailed, counts);
  return verdict('ready', reasons.healthy, counts);
}

/**
 * Run the three aggregate queries, for one capability or (`only = null`) for all of them.
 * A capability the queries returned nothing for reads as switched off with empty counts.
 */
function readInputs(now: number, only: CapabilityId | null): Record<CapabilityId, ReadinessInputs> {
  ensureCapabilityCatalog();
  const providers = indexByCapability(
    queryAll<ProviderCountRow>(PROVIDER_COUNTS_SQL, [only, only]),
  );
  const credentials = indexByCapability(
    queryAll<CredentialCountRow>(CREDENTIAL_COUNTS_SQL, [now, now, only, only]),
  );
  const probes = indexByCapability(
    queryAll<ProbeFailureRow>(PROBE_FAILURES_SQL, [...FAILED_PROBE_OUTCOMES, only, only]),
  );
  const inputs = {} as Record<CapabilityId, ReadinessInputs>;
  for (const id of CAPABILITY_IDS) {
    inputs[id] = toInputs(providers.get(id), credentials.get(id), probes.get(id));
  }
  return inputs;
}

/**
 * Readiness of one capability as of `now`.
 *
 * Time dependent: a persistently bad credential whose cooldown ends at `now` is already
 * "awaiting re-check", one that ends at `now + 1` is still cooling.
 */
export function computeReadiness(capabilityId: CapabilityId, now: number = Date.now()): Readiness {
  return decideReadiness(readInputs(now, capabilityId)[capabilityId]);
}

/** Readiness of all six capabilities with three queries in total. */
export function computeAllReadiness(now: number = Date.now()): Record<CapabilityId, Readiness> {
  const inputs = readInputs(now, null);
  const all = {} as Record<CapabilityId, Readiness>;
  for (const id of CAPABILITY_IDS) {
    all[id] = decideReadiness(inputs[id]);
  }
  return all;
}
