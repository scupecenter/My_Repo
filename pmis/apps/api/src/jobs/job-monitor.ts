/**
 * Job monitor rules (points 26 and 33): the read model behind the background
 * jobs monitoring screen and the retry / dead-letter controls. The durable
 * queue itself is the SKIP LOCKED engine (carrier #4282) and the circuit
 * breaker / dead-letter store is migration 99994; this module derives the
 * operator view from queue rows without a second engine: counts by state,
 * oldest queued age, failure rate, per-loop health for the four activation
 * loops, the retry back-off the controls apply, and which dead letters may be
 * replayed. Pure and unit-tested.
 */
export type JobState = 'queued' | 'running' | 'succeeded' | 'failed' | 'dead' | 'skipped';

export interface JobRow {
  code: string;
  state: JobState;
  attempts: number;
  maxAttempts: number;
  queuedAt: string;
  finishedAt: string | null;
  lastError: string | null;
}

export const ACTIVATION_LOOPS = ['sales_readiness', 'ext_sync', 'jira_sync', 'approval_escalation'] as const;

export interface JobMonitorSummary {
  total: number;
  byState: Record<JobState, number>;
  oldestQueuedAgeMs: number | null;
  failureRate: number;
  deadLetters: number;
  loops: { code: string; state: 'healthy' | 'failing' | 'idle'; lastFinishedAt: string | null; failures: number }[];
  health: 'healthy' | 'degraded' | 'failing';
}

export function summarizeJobs(rows: JobRow[], now: Date): JobMonitorSummary {
  const byState: Record<JobState, number> = { queued: 0, running: 0, succeeded: 0, failed: 0, dead: 0, skipped: 0 };
  let oldestQueued: number | null = null;
  for (const r of rows) {
    byState[r.state] += 1;
    if (r.state === 'queued') {
      const age = now.getTime() - Date.parse(r.queuedAt);
      if (Number.isFinite(age) && (oldestQueued === null || age > oldestQueued)) oldestQueued = age;
    }
  }
  const finished = byState.succeeded + byState.failed + byState.dead;
  const failureRate = finished === 0 ? 0 : (byState.failed + byState.dead) / finished;
  const loops = ACTIVATION_LOOPS.map((code) => {
    const mine = rows.filter((r) => r.code === code);
    const failures = mine.filter((r) => r.state === 'failed' || r.state === 'dead').length;
    const lastFinishedAt =
      mine.map((r) => r.finishedAt).filter((v): v is string => !!v).sort().at(-1) ?? null;
    return {
      code,
      state: mine.length === 0 ? ('idle' as const) : failures > 0 ? ('failing' as const) : ('healthy' as const),
      lastFinishedAt,
      failures,
    };
  });
  const health: JobMonitorSummary['health'] =
    byState.dead > 0 || failureRate > 0.5 ? 'failing' : byState.failed > 0 || (oldestQueued !== null && oldestQueued > 15 * 60_000) ? 'degraded' : 'healthy';
  return { total: rows.length, byState, oldestQueuedAgeMs: oldestQueued, failureRate, deadLetters: byState.dead, loops, health };
}

/**
 * Retry delay for attempt N (1-based): exponential from the base, capped, with
 * deterministic jitter from the job code so a fleet does not retry in lockstep
 * and tests stay exact.
 */
export function retryDelayMs(code: string, attempt: number, baseMs = 30_000, capMs = 30 * 60_000): number {
  const exp = Math.min(capMs, baseMs * 2 ** Math.max(0, attempt - 1));
  let hash = 0;
  for (const ch of code) hash = (hash * 31 + ch.charCodeAt(0)) % 1000;
  return Math.round(exp * (1 + hash / 5000));
}

/** A dead letter may be replayed only while its attempts stay under the operator ceiling. */
export function deadLetterReplayable(row: JobRow, operatorCeiling: number): boolean {
  return row.state === 'dead' && row.attempts < operatorCeiling;
}

/** Circuit state from recent outcomes (threshold/open/half-open settings live in 99994). */
export function circuitState(
  recent: { ok: boolean; at: string }[],
  input: { failureThreshold: number; openMs: number; now: Date },
): 'closed' | 'open' | 'half_open' {
  const failures = recent.filter((r) => !r.ok);
  if (failures.length < input.failureThreshold) return 'closed';
  const lastFailure = Math.max(...failures.map((r) => Date.parse(r.at) || 0));
  return input.now.getTime() - lastFailure < input.openMs ? 'open' : 'half_open';
}
