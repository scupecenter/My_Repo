/**
 * Connect Mobile external-monitoring surface (packages 40/55, point 9):
 * the summary the mobile shell renders from GET /settings/external-monitoring.
 * Flags, provider names and delivery states only — never a URL or secret.
 */

export interface MobileMonitoringProvider {
  provider: string;
  enabled: boolean;
  secretConfigured: boolean;
}

export interface MobileMonitoringSummary {
  enabled: boolean;
  consecutiveFailures: number;
  deadLetterCount: number;
  lastDeliveryState: string | null;
  providers: MobileMonitoringProvider[];
}

const rec = (v: unknown): Record<string, unknown> =>
  (typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : {});
const num = (v: unknown): number =>
  (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Shape the settings read model into the mobile summary. Never throws. */
export function mobileMonitoringSummary(raw: unknown): MobileMonitoringSummary {
  const d = rec(raw);
  const state = rec(d.state);
  const recent = Array.isArray(d.recent) ? d.recent : [];
  const first = rec(recent[0]);
  return {
    enabled: d.enabled === true,
    consecutiveFailures: num(state.consecutive_failures),
    deadLetterCount: num(d.dead_letter_count),
    lastDeliveryState: typeof first.delivery_state === 'string' ? first.delivery_state : null,
    providers: (Array.isArray(d.providers) ? d.providers : []).map((entry) => {
      const p = rec(entry);
      return {
        provider: typeof p.provider === 'string' ? p.provider.slice(0, 40) : '',
        enabled: p.enabled === true,
        secretConfigured: p.secret_configured === true,
      };
    }).filter((p) => p.provider),
  };
}

/** Cursor for the next deliveries page, or null when exhausted. */
export function nextDeliveriesCursor(page: unknown): string | null {
  const c = rec(page).next_cursor;
  return typeof c === 'string' && c ? c : null;
}
