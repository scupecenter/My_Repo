import { api } from '@/api/client';

/**
 * Client-error reporting. POST /client-errors is fire and forget: a failed report must never surface as its own error,
 * and reporting never blocks the screen that just broke. The door is rate limited, so the same message is sent at most
 * once per 30 seconds (a render loop would otherwise hammer it).
 */
export function reportClientError(p: { message: string; route?: string; stack?: string }): void {
  void api
    .post('/client-errors', { body: { message: p.message.slice(0, 500), route: p.route ?? window.location.pathname, stack: p.stack?.slice(0, 4000) } })
    .catch((error: unknown) => {
      // ARCH46-35: a failed report is logged, never swallowed silently.
      console.error('[client-error-report-failed]', error instanceof Error ? error.message : String(error));
    });
}

const seen = new Map<string, number>();

function fresh(message: string): boolean {
  const now = Date.now();
  const last = seen.get(message) ?? 0;
  if (now - last < 30_000) return false;
  seen.set(message, now);
  if (seen.size > 50) seen.clear();
  return true;
}

/** Global hooks for errors outside React: synchronous window errors and unhandled promise rejections. */
export function installGlobalErrorHooks(): void {
  window.addEventListener('error', (e) => {
    if (fresh(e.message)) reportClientError({ message: e.message, stack: e.error instanceof Error ? e.error.stack : undefined });
  });
  window.addEventListener('unhandledrejection', (e) => {
    const m = e.reason instanceof Error ? e.reason.message : String(e.reason);
    if (fresh(m)) reportClientError({ message: m, stack: e.reason instanceof Error ? e.reason.stack : undefined });
  });
}
