/**
 * Engines-hub completion rules (APPROVED-12 + PLATREV-26).
 *
 * APPROVED-12: calendar, comments and data-quality are unified — one service
 * per concern, one shared door per concern, legacy doors only behind their
 * switch. This module assesses that registry and plans a door migration with
 * rollback; it never creates a second engine.
 *
 * PLATREV-26: integration-hub monitoring over the existing external
 * integrations (SCIM/esign/ERP/Jira/release + outbound webhooks): connector
 * registry, health/last-sync/lag/error-rate, retry with capped backoff,
 * dead-letter with guarded replay, alerts. Every connector is OFF by
 * default; nothing here enables a connector, sends a payload or replays a
 * dead letter on its own — replay needs an explicit human decision.
 */
export type Concern = 'calendar' | 'comments' | 'data_quality';
export const CONCERNS: Concern[] = ['calendar', 'comments', 'data_quality'];

export interface EngineEntry {
  concern: Concern;
  /** The one shared door that owns the concern (e.g. comment_post). */
  sharedDoor: string;
  /** Legacy doors still reachable while the switch is off. */
  legacyDoors: string[];
  switchEnabled: boolean;
  /** Surfaces consuming the shared door (task, register, settings, report...). */
  consumers: string[];
}

export interface RegistryAssessment {
  unified: boolean;
  concerns: Array<{
    concern: Concern; sharedDoor: string; legacyDoors: string[];
    switchEnabled: boolean; consumers: string[];
    state: 'unified_on' | 'unified_off_legacy' | 'duplicate_door' | 'missing';
    blockers: string[];
  }>;
  blockers: string[];
}

/** One service per concern: exactly one shared door, no concern owned twice. */
export function assessRegistry(entries: EngineEntry[]): RegistryAssessment {
  const blockers: string[] = [];
  const concerns = CONCERNS.map((concern) => {
    const mine = entries.filter((e) => e.concern === concern);
    const cb: string[] = [];
    if (mine.length === 0) cb.push(`${concern}: no engine registered`);
    if (mine.length > 1) cb.push(`${concern}: ${mine.length} engines registered, exactly one owner allowed`);
    const e = mine[0];
    if (e && !e.sharedDoor.trim()) cb.push(`${concern}: shared door is empty`);
    if (e && e.legacyDoors.includes(e.sharedDoor)) cb.push(`${concern}: shared door also listed as legacy`);
    if (e && e.consumers.length === 0) cb.push(`${concern}: no consumer surface registered`);
    blockers.push(...cb);
    const state = !e ? 'missing' as const
      : cb.length ? 'duplicate_door' as const
      : e.switchEnabled ? 'unified_on' as const : 'unified_off_legacy' as const;
    return {
      concern, sharedDoor: e?.sharedDoor ?? '', legacyDoors: e?.legacyDoors ?? [],
      switchEnabled: e?.switchEnabled ?? false, consumers: e?.consumers ?? [], state, blockers: cb,
    };
  });
  return { unified: blockers.length === 0, concerns, blockers };
}

export interface DoorMigrationPlan {
  concern: Concern; from: string[]; to: string;
  steps: string[]; rollback: string[]; safe: boolean; blockers: string[];
}

/** Legacy -> shared door migration plan; never deletes the legacy door. */
export function doorMigrationPlan(entry: EngineEntry, parityChecksPassed: boolean): DoorMigrationPlan {
  const blockers: string[] = [];
  if (!parityChecksPassed) blockers.push('parity checks between legacy and shared door have not passed');
  if (entry.consumers.length === 0) blockers.push('no consumer surface to verify after the switch');
  return {
    concern: entry.concern, from: entry.legacyDoors, to: entry.sharedDoor,
    steps: [
      'run parity checks: same input through legacy and shared door, compare rows and events',
      'enable the switch in settings (reason + audit); legacy doors stay reachable while off',
      'verify every consumer surface reads/writes through the shared door only',
      'watch error rate and data-quality checks for one full sync cycle',
    ],
    rollback: [
      'disable the switch in settings; legacy doors run exactly as before',
      'no data rewrite: both doors write the same tables',
    ],
    safe: blockers.length === 0, blockers,
  };
}

/** Data-quality gate over the unified checks: coverage of required checks. */
export function qualityGate(enabledChecks: string[], requiredChecks: string[], openFindings: number, maxOpenFindings: number) {
  const missing = requiredChecks.filter((c) => !enabledChecks.includes(c));
  const blockers: string[] = [];
  if (missing.length) blockers.push(`required data-quality checks disabled: ${missing.join(', ')}`);
  if (openFindings > maxOpenFindings) blockers.push(`open findings ${openFindings} exceed limit ${maxOpenFindings}`);
  return { pass: blockers.length === 0, missing, openFindings, maxOpenFindings, blockers };
}

export interface ConnectorSample {
  kind: string;
  enabled: boolean;
  lastSyncAt: string | null;
  lagMinutes: number | null;
  attempts: number;
  errors: number;
  deadLetters: number;
}

export interface HubThresholds {
  lagWarnMinutes: number; lagCriticalMinutes: number;
  errorRateWarnPct: number; errorRateCriticalPct: number;
  deadLetterWarn: number;
}

export const HUB_DEFAULTS: Record<string, unknown> = {
  enabled: true, killSwitch: false,
  connectorsOffByDefault: true,
  lagWarnMinutes: 60, lagCriticalMinutes: 240,
  errorRateWarnPct: 5, errorRateCriticalPct: 20,
  deadLetterWarn: 1,
  retryBaseSeconds: 30, retryMaxSeconds: 3600, retryMaxAttempts: 5,
  replayRequiresHumanApproval: true, replayMaxPerLetter: 3,
  alertChannels: ['in_app'], retentionDays: 365,
  unifiedConcerns: CONCERNS, parityChecksRequired: true,
};

export function connectorHealth(s: ConnectorSample, t: HubThresholds, now = new Date()) {
  if (!s.enabled) {
    return { kind: s.kind, state: 'off' as const, score: null, errorRatePct: null,
      lagMinutes: s.lagMinutes, alerts: [] as string[],
      note: 'connector is off by default; monitoring records it but never enables it' };
  }
  const errorRatePct = s.attempts > 0 ? Math.round((s.errors / s.attempts) * 10000) / 100 : 0;
  const alerts: string[] = [];
  let score = 100;
  if (s.lastSyncAt === null) { alerts.push('never synced'); score -= 40; }
  if (s.lagMinutes !== null && s.lagMinutes > t.lagCriticalMinutes) { alerts.push(`sync lag ${s.lagMinutes}m critical`); score -= 40; }
  else if (s.lagMinutes !== null && s.lagMinutes > t.lagWarnMinutes) { alerts.push(`sync lag ${s.lagMinutes}m warning`); score -= 15; }
  if (errorRatePct > t.errorRateCriticalPct) { alerts.push(`error rate ${errorRatePct}% critical`); score -= 40; }
  else if (errorRatePct > t.errorRateWarnPct) { alerts.push(`error rate ${errorRatePct}% warning`); score -= 15; }
  if (s.deadLetters >= t.deadLetterWarn && s.deadLetters > 0) { alerts.push(`${s.deadLetters} dead letter(s) awaiting guarded replay`); score -= 10; }
  score = Math.max(0, score);
  const state = alerts.some((a) => a.includes('critical') || a === 'never synced') ? 'critical' as const
    : alerts.length ? 'warning' as const : 'healthy' as const;
  void now;
  return { kind: s.kind, state, score, errorRatePct, lagMinutes: s.lagMinutes, alerts, note: '' };
}

export function hubHealth(samples: ConnectorSample[], t: HubThresholds) {
  const connectors = samples.map((s) => connectorHealth(s, t));
  const scored = connectors.filter((c) => c.score !== null);
  const score = scored.length ? Math.round(scored.reduce((a, c) => a + (c.score ?? 0), 0) / scored.length) : null;
  return {
    connectors, score,
    counts: {
      total: connectors.length,
      off: connectors.filter((c) => c.state === 'off').length,
      healthy: connectors.filter((c) => c.state === 'healthy').length,
      warning: connectors.filter((c) => c.state === 'warning').length,
      critical: connectors.filter((c) => c.state === 'critical').length,
    },
    alerts: connectors.flatMap((c) => c.alerts.map((a) => ({ kind: c.kind, alert: a }))),
  };
}

/** Capped exponential backoff; deterministic jitter from the letter id. */
export function retryPlan(attempt: number, baseSeconds: number, maxSeconds: number, maxAttempts: number, letterId = '') {
  if (attempt >= maxAttempts) {
    return { action: 'dead_letter' as const, delaySeconds: null, attempt, maxAttempts,
      note: 'attempts exhausted: move to dead-letter queue, replay only by human decision' };
  }
  let hash = 0;
  for (const ch of letterId) hash = (hash * 31 + ch.charCodeAt(0)) % 997;
  const jitter = letterId ? (hash % 10) / 100 : 0;
  const delay = Math.min(maxSeconds, Math.round(baseSeconds * 2 ** attempt * (1 + jitter)));
  return { action: 'retry' as const, delaySeconds: delay, attempt, maxAttempts, note: '' };
}

export interface ReplayInput {
  connectorEnabled: boolean; humanApproved: boolean;
  replayCount: number; replayMaxPerLetter: number;
  idempotencyKeyPresent: boolean; payloadStillValid: boolean;
}

/** Dead-letter replay guard: never automatic, never without idempotency. */
export function replayDecision(i: ReplayInput) {
  const blockers: string[] = [];
  if (!i.connectorEnabled) blockers.push('connector is off; replay would go nowhere');
  if (!i.humanApproved) blockers.push('replay requires an explicit human decision');
  if (i.replayCount >= i.replayMaxPerLetter) blockers.push(`replay limit ${i.replayMaxPerLetter} reached for this letter`);
  if (!i.idempotencyKeyPresent) blockers.push('no idempotency key: replay could duplicate the external effect');
  if (!i.payloadStillValid) blockers.push('payload no longer valid against the current schema');
  return { allowed: blockers.length === 0, blockers,
    note: 'allowed replay re-queues once with the same idempotency key and records the decision' };
}
