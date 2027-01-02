/**
 * Architecture item 21 (external monitoring): the pure rules of the outbound
 * heartbeat. Settings-activated (observability.external_monitor, migration
 * 12433), OFF by default: an admin enters an https URL and an interval in
 * Settings and switches it on; no code change and no restart are needed.
 * The payload is status/version/uptime ONLY — never secrets, never record
 * data, never the URL or any setting value — byte-identical in shape to
 * externalMonitorPayload in tools/quality/architecture/architecture-conformance.mjs.
 */

export interface ExternalMonitorConfig {
  enabled: boolean;
  url: string;
  intervalMinutes: number;
  timeoutMs: number;
}

export const EXTERNAL_MONITOR_DEFAULTS: ExternalMonitorConfig = {
  enabled: false,
  url: '',
  intervalMinutes: 15,
  timeoutMs: 5_000,
};

const clampInt = (raw: unknown, fallback: number, min: number, max: number): number => {
  const n = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : fallback;
};

/**
 * A heartbeat URL is usable only as https without embedded credentials: the
 * payload must never travel in clear text and a credential must never be
 * stored in a settings value or echoed in a log. Anything else disables the
 * heartbeat (fail closed) instead of sending somewhere unintended.
 */
export function externalMonitorUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.trim() === '' || raw.length > 500) return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' || u.username !== '' || u.password !== '' || u.hostname === '') return null;
    return u.toString();
  } catch {
    return null;
  }
}

/** Normalizes the raw settings value; missing/malformed means OFF. */
export function parseExternalMonitorConfig(raw: unknown): ExternalMonitorConfig {
  const v = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const url = externalMonitorUrl(v.url);
  return {
    enabled: v.enabled === true && url !== null,
    url: url ?? '',
    intervalMinutes: clampInt(v.interval_minutes, EXTERNAL_MONITOR_DEFAULTS.intervalMinutes, 1, 1_440),
    timeoutMs: clampInt(v.timeout_ms, EXTERNAL_MONITOR_DEFAULTS.timeoutMs, 1_000, 30_000),
  };
}

/** External monitor heartbeat: status, version, uptime only. Never secrets, never record data. */
export function externalMonitorPayload(input: {
  status: unknown;
  version: unknown;
  uptimeSeconds: unknown;
}): { status: 'ok' | 'degraded'; version: string; uptimeSeconds: number } {
  return {
    status: input.status === 'ok' ? 'ok' : 'degraded',
    version: String(input.version ?? 'unknown').slice(0, 64),
    uptimeSeconds:
      typeof input.uptimeSeconds === 'number' && Number.isFinite(input.uptimeSeconds)
        ? Math.max(0, Math.trunc(input.uptimeSeconds))
        : 0,
  };
}

/** True when the heartbeat is on and the configured interval has elapsed since the last send. */
export function heartbeatDue(config: ExternalMonitorConfig, lastSentAtMs: number | null, nowMs: number): boolean {
  if (!config.enabled) return false;
  if (lastSentAtMs === null) return true;
  return nowMs - lastSentAtMs >= config.intervalMinutes * 60_000;
}
