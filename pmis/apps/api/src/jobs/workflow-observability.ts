/**
 * Workflow observability: the one read-only analysis over workflow and
 * automation runs. Execution stays with the workflow engine and the
 * orchestration registry; client-error observability stays with its carrier.
 * What is new is only this analysis: from run records the system already keeps
 * (state, step, started/finished, outcome) it derives stuck runs, the
 * bottleneck step, failure rate, p95 duration and runs at risk of breaching
 * their SLA, each as a finding an admin can act on. It never transitions,
 * assigns or writes anything. Everything is OFF by default; while disabled
 * the analysis returns no findings, exactly as before.
 *
 * Complete settings (setting key `workflow.observability`): an admin only
 * chooses, activates and adds data; no coding is ever needed.
 */
export const WORKFLOW_OBSERVABILITY_SETTINGS_KEY = 'workflow.observability';

export interface WorkflowObservabilitySettings {
  /** Master switch. Default off: no findings are derived. */
  enabled: boolean;
  /** A running run older than this (minutes) with no step change is stuck. */
  stuckAfterMinutes: number;
  /** Failure rate (%) at or above which a step is a finding. */
  failureRateAlert: number;
  /** Minimum finished runs before a step failure rate is judged. */
  minRunsForRate: number;
  /** A step whose share of total waiting time reaches this (%) is the bottleneck. */
  bottleneckSharePercent: number;
  /** Warn when a run has consumed this share (%) of its SLA budget. */
  slaRiskPercent: number;
  /** Cap on findings returned, worst first. */
  maxFindings: number;
  /** Allow safe replay planning for failed runs. Off: replay is never planned. */
  replayEnabled: boolean;
  /** Attempts after which a failed run is held for a human. */
  maxReplayAttempts: number;
}

export const WORKFLOW_OBSERVABILITY_DEFAULTS: WorkflowObservabilitySettings = {
  enabled: false,
  stuckAfterMinutes: 1440,
  failureRateAlert: 20,
  minRunsForRate: 10,
  bottleneckSharePercent: 40,
  slaRiskPercent: 80,
  maxFindings: 100,
  replayEnabled: false,
  maxReplayAttempts: 3,
};

const clamp = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  return Math.min(max, Math.max(min, n));
};

export function resolveWorkflowObservabilitySettings(
  stored: Partial<WorkflowObservabilitySettings> | null | undefined,
): WorkflowObservabilitySettings {
  const s = stored ?? {};
  const d = WORKFLOW_OBSERVABILITY_DEFAULTS;
  return {
    enabled: s.enabled === true,
    stuckAfterMinutes: Math.round(clamp(s.stuckAfterMinutes, 1, 43200, d.stuckAfterMinutes)),
    failureRateAlert: clamp(s.failureRateAlert, 1, 100, d.failureRateAlert),
    minRunsForRate: Math.round(clamp(s.minRunsForRate, 1, 100000, d.minRunsForRate)),
    bottleneckSharePercent: clamp(s.bottleneckSharePercent, 1, 100, d.bottleneckSharePercent),
    slaRiskPercent: clamp(s.slaRiskPercent, 1, 100, d.slaRiskPercent),
    maxFindings: Math.round(clamp(s.maxFindings, 1, 1000, d.maxFindings)),
    replayEnabled: s.replayEnabled === true,
    maxReplayAttempts: Math.round(clamp(s.maxReplayAttempts, 0, 100, d.maxReplayAttempts)),
  };
}

export interface WorkflowRunRecord {
  id: string;
  /** Current (or final) step key. */
  step: string;
  state: 'running' | 'waiting' | 'done' | 'failed';
  /** Minutes since the run entered its current step. */
  minutesInStep: number;
  /** Total duration in minutes, for finished runs. */
  durationMinutes?: number;
  /** SLA budget in minutes, when the workflow carries one. */
  slaMinutes?: number;
  /** Minutes elapsed against the SLA budget. */
  slaElapsedMinutes?: number;
  /** Trigger that started the instance, for the trace. */
  trigger?: string;
  /** Ordered step trace: waits and errors as recorded by the engines. */
  trace?: { step: string; state: 'done' | 'waiting' | 'failed'; minutes?: number; error?: string }[];
  /** Replay attempts already made. */
  attempts?: number;
  /** A side effect already committed that is not idempotent: replay is unsafe. */
  sideEffectCommitted?: boolean;
  /** Stable idempotency key of the instance, reused by every replay. */
  idempotencyKey?: string;
}

export type WorkflowFindingKind = 'stuck_run' | 'step_failure_rate' | 'bottleneck_step' | 'sla_risk';

export interface WorkflowFinding {
  kind: WorkflowFindingKind;
  /** Run id for run findings, step key for step findings. */
  subject: string;
  severity: 'high' | 'medium';
  detail: string;
  /** Sort key, higher is worse. */
  weight: number;
}

export interface WorkflowObservabilityReport {
  enabled: boolean;
  runs: number;
  failureRate: number | null;
  p95DurationMinutes: number | null;
  bottleneckStep: string | null;
  findings: WorkflowFinding[];
}

/** The p95 of a sample; null for an empty sample. */
export function p95(values: number[]): number | null {
  const clean = values.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  if (clean.length === 0) return null;
  const index = Math.min(clean.length - 1, Math.ceil(0.95 * clean.length) - 1);
  return clean[index] ?? null;
}

/** The one analysis; pure and deterministic over the run records given. */
export function analyzeWorkflowRuns(
  stored: Partial<WorkflowObservabilitySettings> | null | undefined,
  runs: WorkflowRunRecord[],
): WorkflowObservabilityReport {
  const settings = resolveWorkflowObservabilitySettings(stored);
  const finished = runs.filter((r) => r.state === 'done' || r.state === 'failed');
  const failed = runs.filter((r) => r.state === 'failed');
  const failureRate = finished.length > 0 ? Math.round((failed.length / finished.length) * 1000) / 10 : null;
  const p95Duration = p95(finished.map((r) => r.durationMinutes ?? Number.NaN));
  if (!settings.enabled)
    return { enabled: false, runs: runs.length, failureRate, p95DurationMinutes: p95Duration, bottleneckStep: null, findings: [] };

  const findings: WorkflowFinding[] = [];
  for (const r of runs) {
    if ((r.state === 'running' || r.state === 'waiting') && r.minutesInStep >= settings.stuckAfterMinutes)
      findings.push({
        kind: 'stuck_run',
        subject: r.id,
        severity: 'high',
        detail: `Run is in step ${r.step} for ${Math.round(r.minutesInStep)} minutes.`,
        weight: r.minutesInStep,
      });
    if (
      (r.state === 'running' || r.state === 'waiting') &&
      typeof r.slaMinutes === 'number' &&
      r.slaMinutes > 0 &&
      typeof r.slaElapsedMinutes === 'number'
    ) {
      const consumed = (r.slaElapsedMinutes / r.slaMinutes) * 100;
      if (consumed >= settings.slaRiskPercent)
        findings.push({
          kind: 'sla_risk',
          subject: r.id,
          severity: consumed >= 100 ? 'high' : 'medium',
          detail: `Run consumed ${Math.round(consumed)}% of its SLA budget in step ${r.step}.`,
          weight: consumed,
        });
    }
  }

  const byStep = new Map<string, { finished: number; failed: number; waiting: number }>();
  let totalWaiting = 0;
  for (const r of runs) {
    const row = byStep.get(r.step) ?? { finished: 0, failed: 0, waiting: 0 };
    if (r.state === 'done' || r.state === 'failed') row.finished++;
    if (r.state === 'failed') row.failed++;
    if (r.state === 'running' || r.state === 'waiting') {
      row.waiting += Math.max(0, r.minutesInStep);
      totalWaiting += Math.max(0, r.minutesInStep);
    }
    byStep.set(r.step, row);
  }
  let bottleneckStep: string | null = null;
  let bottleneckShare = 0;
  for (const [step, row] of byStep) {
    if (row.finished >= settings.minRunsForRate) {
      const rate = (row.failed / row.finished) * 100;
      if (rate >= settings.failureRateAlert)
        findings.push({
          kind: 'step_failure_rate',
          subject: step,
          severity: rate >= settings.failureRateAlert * 2 ? 'high' : 'medium',
          detail: `Step ${step} failed ${row.failed} of ${row.finished} finished runs (${Math.round(rate)}%).`,
          weight: rate,
        });
    }
    if (totalWaiting > 0) {
      const share = (row.waiting / totalWaiting) * 100;
      if (share > bottleneckShare) {
        bottleneckShare = share;
        bottleneckStep = step;
      }
    }
  }
  if (bottleneckStep !== null && bottleneckShare >= settings.bottleneckSharePercent)
    findings.push({
      kind: 'bottleneck_step',
      subject: bottleneckStep,
      severity: 'medium',
      detail: `Step ${bottleneckStep} holds ${Math.round(bottleneckShare)}% of all waiting time.`,
      weight: bottleneckShare,
    });
  else bottleneckStep = null;

  findings.sort((a, b) => b.weight - a.weight || (a.subject < b.subject ? -1 : 1));
  return {
    enabled: true,
    runs: runs.length,
    failureRate,
    p95DurationMinutes: p95Duration,
    bottleneckStep,
    findings: findings.slice(0, settings.maxFindings),
  };
}

export interface WorkflowInstanceTrace {
  runId: string;
  trigger: string | null;
  currentStep: string;
  state: WorkflowRunRecord['state'];
  steps: { step: string; state: string; minutes: number | null; error: string | null }[];
  stuck: boolean;
  slaConsumedPercent: number | null;
}

/** One instance trace (trigger, steps, waits, errors) from the recorded run; read-only. */
export function workflowInstanceTrace(
  stored: Partial<WorkflowObservabilitySettings> | null | undefined,
  run: WorkflowRunRecord,
): WorkflowInstanceTrace {
  const settings = resolveWorkflowObservabilitySettings(stored);
  return {
    runId: run.id,
    trigger: run.trigger ?? null,
    currentStep: run.step,
    state: run.state,
    steps: (run.trace ?? [{ step: run.step, state: run.state === 'failed' ? 'failed' : run.state === 'done' ? 'done' : 'waiting', minutes: run.minutesInStep }]).map((s) => ({
      step: s.step,
      state: s.state,
      minutes: typeof s.minutes === 'number' && Number.isFinite(s.minutes) ? s.minutes : null,
      error: s.error ?? null,
    })),
    stuck:
      settings.enabled &&
      (run.state === 'running' || run.state === 'waiting') &&
      run.minutesInStep >= settings.stuckAfterMinutes,
    slaConsumedPercent:
      typeof run.slaMinutes === 'number' && run.slaMinutes > 0 && typeof run.slaElapsedMinutes === 'number'
        ? Math.round((run.slaElapsedMinutes / run.slaMinutes) * 1000) / 10
        : null,
  };
}

export interface SafeReplayPlan {
  allowed: boolean;
  reason: string;
  /** Stable key every replay of this instance carries; null when not allowed. */
  idempotencyKey: string | null;
  attemptsRemaining: number;
}

/** Safe replay decision: only a failed run, only while observability and replay are on, only
 *  with attempts left, and never over a committed non-idempotent side effect. Execution stays
 *  with the workflow/orchestration engines; this only decides. */
export function safeReplayPlan(
  stored: Partial<WorkflowObservabilitySettings> | null | undefined,
  run: WorkflowRunRecord,
): SafeReplayPlan {
  const settings = resolveWorkflowObservabilitySettings(stored);
  const attempts = Math.max(0, Math.floor(clamp(run.attempts, 0, Number.MAX_SAFE_INTEGER, 0)));
  const remaining = Math.max(0, settings.maxReplayAttempts - attempts);
  const deny = (reason: string): SafeReplayPlan => ({ allowed: false, reason, idempotencyKey: null, attemptsRemaining: remaining });
  if (!settings.enabled || !settings.replayEnabled) return deny('Safe replay is off.');
  if (run.state !== 'failed') return deny('Only a failed run can be replayed.');
  if (run.sideEffectCommitted) return deny('A non-idempotent side effect already committed: held for a human.');
  if (remaining <= 0) return deny('Replay attempts exhausted: held for a human.');
  return {
    allowed: true,
    reason: 'Failed run with attempts left and no committed side effect.',
    idempotencyKey: run.idempotencyKey ?? `workflow-replay:${run.id}`,
    attemptsRemaining: remaining,
  };
}
