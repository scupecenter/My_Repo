/**
 * Integration hub monitoring: the one health rollup over every connector and
 * outbound channel of the hub. Delivery, retry and requeue stay with the
 * outbound engine; per-connector wiring and error states stay with their
 * carriers. What is new is only the monitoring decision: from the counters a
 * connector already keeps (attempts, successes, consecutive failures, queue
 * lag, dead letters, last success) it derives one state — healthy, degraded,
 * down or idle — and whether an alert is due, with a cooldown so one outage
 * alerts once, not on every tick. Read-only: it never sends, retries or
 * changes a connector. Everything is OFF by default; while disabled every
 * connector reports `idle` and no alert is due, exactly as before.
 *
 * Complete settings (setting key `integrations.hub_monitoring`): an admin only
 * chooses, activates and adds data; no coding is ever needed.
 */
export const INTEGRATION_HUB_MONITORING_SETTINGS_KEY = "integrations.hub_monitoring";

export interface IntegrationHubMonitoringSettings {
  /** Master switch. Default off: no state is derived and no alert is due. */
  enabled: boolean;
  /** Success rate (%) below which a connector is degraded. */
  degradedSuccessRate: number;
  /** Success rate (%) below which a connector is down. */
  downSuccessRate: number;
  /** Consecutive failures at which a connector is degraded. */
  degradedConsecutiveFailures: number;
  /** Consecutive failures at which a connector is down. */
  downConsecutiveFailures: number;
  /** Queue lag in minutes at which a connector is degraded. */
  degradedLagMinutes: number;
  /** Dead letters at which a connector is degraded; any dead letter with failures is down. */
  degradedDeadLetters: number;
  /** Minutes without a success (while attempts continue) after which a connector is down. */
  staleSuccessMinutes: number;
  /** Minimum attempts in the window before a success rate is judged at all. */
  minAttempts: number;
  /** Alert cooldown in minutes per connector. */
  alertCooldownMinutes: number;
  /** Alert only on `down`, or also on `degraded`. */
  alertOn: "down_only" | "degraded_and_down";
  /** Connectors an admin switched monitoring/replay off for, by key. */
  disabledConnectorKeys: string[];
  /** Dead letters one replay batch may requeue. */
  replayBatchSize: number;
  /** Attempts after which a dead letter is held for a human, never replayed. */
  replayMaxAttempts: number;
}

export const INTEGRATION_HUB_MONITORING_DEFAULTS: IntegrationHubMonitoringSettings = {
  enabled: false,
  degradedSuccessRate: 95,
  downSuccessRate: 50,
  degradedConsecutiveFailures: 3,
  downConsecutiveFailures: 10,
  degradedLagMinutes: 30,
  degradedDeadLetters: 1,
  staleSuccessMinutes: 1440,
  minAttempts: 5,
  alertCooldownMinutes: 240,
  alertOn: "down_only",
  disabledConnectorKeys: [],
  replayBatchSize: 50,
  replayMaxAttempts: 5,
};

const clamp = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof v === "number" && Number.isFinite(v) ? v : fallback;
  return Math.min(max, Math.max(min, n));
};

export function resolveIntegrationHubMonitoringSettings(
  stored: Partial<IntegrationHubMonitoringSettings> | null | undefined,
): IntegrationHubMonitoringSettings {
  const s = stored ?? {};
  const d = INTEGRATION_HUB_MONITORING_DEFAULTS;
  const downRate = clamp(s.downSuccessRate, 0, 100, d.downSuccessRate);
  const degradedFailures = Math.round(clamp(s.degradedConsecutiveFailures, 1, 10000, d.degradedConsecutiveFailures));
  return {
    enabled: s.enabled === true,
    degradedSuccessRate: clamp(s.degradedSuccessRate, downRate, 100, Math.max(d.degradedSuccessRate, downRate)),
    downSuccessRate: downRate,
    degradedConsecutiveFailures: degradedFailures,
    downConsecutiveFailures: Math.round(
      clamp(s.downConsecutiveFailures, degradedFailures, 100000, Math.max(d.downConsecutiveFailures, degradedFailures)),
    ),
    degradedLagMinutes: Math.round(clamp(s.degradedLagMinutes, 1, 10080, d.degradedLagMinutes)),
    degradedDeadLetters: Math.round(clamp(s.degradedDeadLetters, 1, 100000, d.degradedDeadLetters)),
    staleSuccessMinutes: Math.round(clamp(s.staleSuccessMinutes, 1, 43200, d.staleSuccessMinutes)),
    minAttempts: Math.round(clamp(s.minAttempts, 1, 100000, d.minAttempts)),
    alertCooldownMinutes: Math.round(clamp(s.alertCooldownMinutes, 0, 10080, d.alertCooldownMinutes)),
    alertOn: s.alertOn === "degraded_and_down" ? "degraded_and_down" : "down_only",
    disabledConnectorKeys: Array.isArray(s.disabledConnectorKeys)
      ? [...new Set(s.disabledConnectorKeys.filter((k): k is string => typeof k === "string" && k.length > 0))].slice(0, 200)
      : [],
    replayBatchSize: Math.round(clamp(s.replayBatchSize, 1, 1000, d.replayBatchSize)),
    replayMaxAttempts: Math.round(clamp(s.replayMaxAttempts, 0, 100, d.replayMaxAttempts)),
  };
}

export interface ConnectorCounters {
  key: string;
  attempts: number;
  successes: number;
  consecutiveFailures: number;
  queueLagMinutes?: number;
  deadLetters?: number;
  /** Minutes since the last success; null when the connector never succeeded. */
  minutesSinceLastSuccess?: number | null;
  /** Minutes since the last alert for this connector; null when never alerted. */
  minutesSinceLastAlert?: number | null;
}

export type ConnectorHealthState = "healthy" | "degraded" | "down" | "idle";

export interface ConnectorHealth {
  key: string;
  state: ConnectorHealthState;
  successRate: number | null;
  reasons: string[];
  alertDue: boolean;
}

/** The health of one connector under the settings; pure and deterministic. */
export function connectorHealth(
  stored: Partial<IntegrationHubMonitoringSettings> | null | undefined,
  c: ConnectorCounters,
): ConnectorHealth {
  const settings = resolveIntegrationHubMonitoringSettings(stored);
  const attempts = Math.max(0, Math.floor(clamp(c.attempts, 0, Number.MAX_SAFE_INTEGER, 0)));
  const successes = Math.min(attempts, Math.max(0, Math.floor(clamp(c.successes, 0, Number.MAX_SAFE_INTEGER, 0))));
  const successRate = attempts > 0 ? Math.round((successes / attempts) * 1000) / 10 : null;
  if (!settings.enabled) return { key: c.key, state: "idle", successRate, reasons: ["Hub monitoring is off."], alertDue: false };
  if (settings.disabledConnectorKeys.includes(c.key))
    return { key: c.key, state: "idle", successRate, reasons: ["Monitoring is off for this connector."], alertDue: false };
  if (attempts === 0) return { key: c.key, state: "idle", successRate, reasons: ["No attempts in the window."], alertDue: false };

  const reasons: string[] = [];
  const rank: Record<ConnectorHealthState, number> = { idle: 0, healthy: 1, degraded: 2, down: 3 };
  let state: ConnectorHealthState = "healthy";
  const worsen = (next: "degraded" | "down", reason: string) => {
    reasons.push(reason);
    if (rank[next] > rank[state]) state = next;
  };
  const failures = Math.max(0, Math.floor(clamp(c.consecutiveFailures, 0, Number.MAX_SAFE_INTEGER, 0)));
  if (failures >= settings.downConsecutiveFailures) worsen("down", `${failures} consecutive failures.`);
  else if (failures >= settings.degradedConsecutiveFailures) worsen("degraded", `${failures} consecutive failures.`);
  if (successRate !== null && attempts >= settings.minAttempts) {
    if (successRate < settings.downSuccessRate) worsen("down", `Success rate ${successRate}% is below ${settings.downSuccessRate}%.`);
    else if (successRate < settings.degradedSuccessRate)
      worsen("degraded", `Success rate ${successRate}% is below ${settings.degradedSuccessRate}%.`);
  }
  const lag = clamp(c.queueLagMinutes, 0, Number.MAX_SAFE_INTEGER, 0);
  if (lag >= settings.degradedLagMinutes) worsen("degraded", `Queue lag ${Math.round(lag)} minutes.`);
  const dead = Math.max(0, Math.floor(clamp(c.deadLetters, 0, Number.MAX_SAFE_INTEGER, 0)));
  if (dead >= settings.degradedDeadLetters)
    worsen(failures > 0 ? "down" : "degraded", `${dead} dead letter(s).`);
  const stale = c.minutesSinceLastSuccess;
  if (typeof stale === "number" && Number.isFinite(stale) && stale >= settings.staleSuccessMinutes && failures > 0)
    worsen("down", `No success for ${Math.round(stale)} minutes while attempts continue.`);

  const alertable = rank[state] >= rank.down || (rank[state] >= rank.degraded && settings.alertOn === "degraded_and_down");
  const sinceAlert = c.minutesSinceLastAlert;
  const cooldownOver =
    settings.alertCooldownMinutes === 0 ||
    sinceAlert === null ||
    sinceAlert === undefined ||
    (Number.isFinite(sinceAlert) && sinceAlert >= settings.alertCooldownMinutes);
  return { key: c.key, state, successRate, reasons, alertDue: alertable && cooldownOver };
}

export interface IntegrationHubHealth {
  state: ConnectorHealthState;
  connectors: ConnectorHealth[];
  alertsDue: string[];
}

/** The hub rollup: the worst connector state wins; idle only when every connector is idle. */
export function integrationHubHealth(
  stored: Partial<IntegrationHubMonitoringSettings> | null | undefined,
  counters: ConnectorCounters[],
): IntegrationHubHealth {
  const connectors = counters.map((c) => connectorHealth(stored, c));
  const rank: Record<ConnectorHealthState, number> = { idle: 0, healthy: 1, degraded: 2, down: 3 };
  const state = connectors.reduce<ConnectorHealthState>(
    (worst, c) => (rank[c.state] > rank[worst] ? c.state : worst),
    "idle",
  );
  return { state, connectors, alertsDue: connectors.filter((c) => c.alertDue).map((c) => c.key) };
}

export interface DeadLetterItem { id: string; connectorKey: string; attempts: number; }
export interface DeadLetterReplayPlan {
  /** Ids to requeue now, oldest first as given, capped at the batch size. */
  replay: { id: string; connectorKey: string; idempotencyKey: string }[];
  /** Ids held back, with the reason a human can act on. */
  held: { id: string; reason: string }[];
}

/** The dead-letter replay decision: requeue only while monitoring is on, the connector is not
 *  switched off and attempts remain; every replay carries a stable idempotency key so a replay
 *  after a lost answer never delivers twice. Delivery itself stays with the outbound engine. */
export function deadLetterReplayPlan(
  stored: Partial<IntegrationHubMonitoringSettings> | null | undefined,
  items: DeadLetterItem[],
): DeadLetterReplayPlan {
  const settings = resolveIntegrationHubMonitoringSettings(stored);
  const replay: DeadLetterReplayPlan["replay"] = [];
  const held: DeadLetterReplayPlan["held"] = [];
  for (const item of items) {
    if (!settings.enabled) held.push({ id: item.id, reason: "Hub monitoring is off." });
    else if (settings.disabledConnectorKeys.includes(item.connectorKey))
      held.push({ id: item.id, reason: "Connector is switched off." });
    else if (item.attempts >= settings.replayMaxAttempts)
      held.push({ id: item.id, reason: "Replay attempts exhausted: held for a human." });
    else if (replay.length >= settings.replayBatchSize) held.push({ id: item.id, reason: "Outside this replay batch." });
    else replay.push({ id: item.id, connectorKey: item.connectorKey, idempotencyKey: `hub-replay:${item.connectorKey}:${item.id}` });
  }
  return { replay, held };
}
