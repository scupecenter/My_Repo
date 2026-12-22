/**
 * External heartbeat and restore-test rules (point 35). The public /health
 * endpoint already answers words only for an outside monitor; this module adds
 * the outbound dead-man's-switch ping (the server proves it is alive to the
 * monitor the admin configured in Settings, so silence itself alarms), the
 * weekly restore-test schedule, and the alert decision when a ping or a
 * restore test is overdue. Pure and unit-tested; settings hold the ping URL,
 * interval and switches, so activation is screen-only.
 */
export interface HeartbeatConfig {
  enabled: boolean;
  pingUrl: string;
  intervalMinutes: number;
  /** Minutes of silence after which the monitor must alarm. */
  graceMinutes: number;
}

export interface HeartbeatState {
  lastPingAt: string | null;
  lastPingOk: boolean;
  lastRestoreTestAt: string | null;
  lastRestoreTestOk: boolean;
}

export function heartbeatDue(cfg: HeartbeatConfig, state: HeartbeatState, now: Date): boolean {
  if (!cfg.enabled || !cfg.pingUrl) return false;
  if (!state.lastPingAt) return true;
  return now.getTime() - Date.parse(state.lastPingAt) >= cfg.intervalMinutes * 60_000;
}

/** The ping request: words and counts only, never names, addresses or secrets. */
export function buildHeartbeatPing(
  cfg: HeartbeatConfig,
  health: { status: string; checks: Record<string, string> },
): { url: string; method: 'POST'; headers: Record<string, string>; body: string } {
  const url = new URL(cfg.pingUrl);
  if (url.protocol !== 'https:') throw new Error('the heartbeat ping URL must be https');
  return {
    url: url.toString(),
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ status: health.status, checks: health.checks, at: new Date().toISOString() }),
  };
}

/** Silence beyond interval + grace, or a failed last ping, must alert. */
export function heartbeatAlert(cfg: HeartbeatConfig, state: HeartbeatState, now: Date): boolean {
  if (!cfg.enabled) return false;
  if (!state.lastPingAt) return true;
  if (!state.lastPingOk) return true;
  return now.getTime() - Date.parse(state.lastPingAt) > (cfg.intervalMinutes + cfg.graceMinutes) * 60_000;
}

/** Weekly restore test: due when never run or the last run is 7 days old. */
export function restoreTestDue(state: HeartbeatState, now: Date, everyDays = 7): boolean {
  if (!state.lastRestoreTestAt) return true;
  return now.getTime() - Date.parse(state.lastRestoreTestAt) >= everyDays * 24 * 3600_000;
}

/** A failed or overdue (beyond twice the period) restore test must alert. */
export function restoreTestAlert(state: HeartbeatState, now: Date, everyDays = 7): boolean {
  if (state.lastRestoreTestAt && !state.lastRestoreTestOk) return true;
  if (!state.lastRestoreTestAt) return false;
  return now.getTime() - Date.parse(state.lastRestoreTestAt) > 2 * everyDays * 24 * 3600_000;
}
