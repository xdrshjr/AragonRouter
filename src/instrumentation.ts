/**
 * Next.js instrumentation hook: runs once when the server starts.
 *
 * It starts the credential patrol and the pool alerts (background jobs). The scheduler is
 * imported *inside* a positive `NEXT_RUNTIME === 'nodejs'` branch: Next replaces that
 * constant per compilation and drops the dead branch from the Edge bundle. The earlier
 * form (`!== 'nodejs'` then `return`) built fine, but `next dev` kept the import in the Edge
 * compilation and every page answered 500 with "UnhandledSchemeError: node:crypto".
 */
/** How long one address gets to answer a TCP handshake; see `applyConnectWindow`. */
const FAMILY_ATTEMPT_TIMEOUT_MS = 1500;

/**
 * Widen the happy-eyeballs window for the whole process.
 *
 * Node's own default is 250 ms. A paid media call runs for 1-16 s, so an upstream CDN address
 * that needs ~700 ms to connect is not dead, merely slow - yet the default window drops it, the
 * only IPv6 candidate fails at once with `ENETUNREACH`, and the whole connection ends as
 * `connect ETIMEDOUT` (see `docs/diagnoses/agent-video-submission-unknown`). The direct media
 * path uses the bundled global `fetch`, whose connector exposes no per-call knob, so the window
 * is widened once here instead.
 *
 * `node:net` is imported inside the function, not at module scope: Next replaces `NEXT_RUNTIME`
 * per compilation and the Edge bundle must never see it.
 */
export async function applyConnectWindow(): Promise<void> {
  const net = await import('node:net');
  net.setDefaultAutoSelectFamilyAttemptTimeout(FAMILY_ATTEMPT_TIMEOUT_MS);
}

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    // First statement of the node runtime: no upstream connection may open before this.
    await applyConnectWindow();
    const { startSkillInstallMaintenance } = await import('@/lib/skill-install/maintenance');
    startSkillInstallMaintenance();
    const { startPatrolFromEnvironment } = await import(
      '@/lib/provider-credentials/patrol-scheduler'
    );
    startPatrolFromEnvironment();
    // C-EGRESS: bring the optional egress core up (a no-op without `AIRPORT_CORE=mihomo`).
    // A failure only warns: a missing mihomo binary must never take the gateway down.
    const { bootstrapEgressCore } = await import('@/lib/egress/engine');
    await bootstrapEgressCore().catch((error: unknown) => {
      console.warn('[egress] core bootstrap failed:', error);
    });
    // Media capability plane: seed the six capabilities and start the job scheduler
    // (`MEDIA_JOBS=off` keeps the scheduler down, as a standby host must). A failure only
    // warns: the media plane must never take the text relay down with it.
    try {
      const { ensureCapabilityCatalog } = await import('@/lib/media/catalog');
      ensureCapabilityCatalog();
      const { startMediaJobScheduler } = await import('@/lib/media/jobs/scheduler');
      startMediaJobScheduler();
    } catch (error: unknown) {
      console.warn('[media] bootstrap failed:', error);
    }
    // Billing: seed the plan catalogue, back-fill existing members once, start the 60 s beat
    // (`BILLING_JOBS=off` keeps the beat down). A failure only warns; the relay never depends on it.
    try {
      const { startBillingMaintenance } = await import('@/lib/billing/maintenance');
      startBillingMaintenance();
    } catch (error: unknown) {
      console.warn('[billing] bootstrap failed:', error);
    }
    // Agent layer: flush the bookkeeping buffer on shutdown and run the 10-minute upkeep beat
    // (`AGENT_JOBS=off` keeps the beat down). A failure only warns; the relay never depends on it.
    try {
      const { startAgentMaintenance } = await import('@/lib/agent/maintenance');
      startAgentMaintenance();
    } catch (error: unknown) {
      console.warn('[agent] bootstrap failed:', error);
    }
  }
}
