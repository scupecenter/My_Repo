import type { QueryClient } from '@tanstack/react-query';

/**
 * Every QueryClient a test creates through renderApp is registered here so test/setup.ts can
 * tear it down after each test. Without this, a client outlives its test: its gc/stale timers
 * and in-flight queries keep running, and a notifyManager batch scheduled through react-dom
 * can fire after Vitest has torn the jsdom environment down, failing the whole web job with
 * "ReferenceError: window is not defined" even though every test passed (CI on cf4520,
 * attributed to settingsGearLogs.test.tsx). Teardown cancels in-flight queries, clears both
 * caches, then yields one macrotask so any already-scheduled notification fires while the
 * environment is still alive instead of after it.
 */
const clients = new Set<QueryClient>();

export function registerQueryClient(qc: QueryClient): QueryClient {
  clients.add(qc);
  return qc;
}

export async function teardownQueryClients(): Promise<void> {
  const all = [...clients];
  clients.clear();
  await Promise.all(all.map((qc) => qc.cancelQueries()));
  for (const qc of all) qc.clear();
  await new Promise((resolve) => { setTimeout(resolve, 0); });
}
