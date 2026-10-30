/**
 * Next.js instrumentation hook: runs once when the server starts.
 *
 * It starts the credential patrol (a background check of provider keys). The scheduler is
 * imported *inside* the Node.js branch: a top-level import would pull `node:sqlite` into
 * the Edge bundle and break the build.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { startPatrolFromEnvironment } = await import(
    '@/lib/provider-credentials/patrol-scheduler'
  );
  startPatrolFromEnvironment();
}
