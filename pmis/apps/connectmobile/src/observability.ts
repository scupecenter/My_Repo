/**
 * Connect Mobile OpenTelemetry / SLO surface (package 40, point 9): the
 * platform-neutral summary the mobile shell renders from the existing
 * GET /settings/observability read model. Status words and counts only —
 * no endpoint, no secret, no span body ever reaches the device summary.
 */

export interface MobileSloRow {
  key: string;
  state: 'ok' | 'warning' | 'breached' | 'insufficient_data';
  value: number | null;
  targetPercent: number | null;
  burnRateFast: number | null;
  burnRateSlow: number | null;
}

export interface MobileObservabilitySummary {
  enabled: boolean;
  exporterEnabled: boolean;
  openAlerts: number;
  worstState: 'ok' | 'warning' | 'breached' | 'insufficient_data' | 'disabled';
  slos: MobileSloRow[];
}

const num = (v: unknown): number | null =>
  (typeof v === 'number' && Number.isFinite(v) ? v : null);
const rec = (v: unknown): Record<string, unknown> =>
  (typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : {});

const STATES = ['ok', 'warning', 'breached', 'insufficient_data'] as const;

/** Shape the dashboard read model into the mobile summary. Never throws. */
export function mobileObservabilitySummary(raw: unknown): MobileObservabilitySummary {
  const d = rec(raw);
  const settings = rec(d.settings);
  const exporter = rec(settings.exporter);
  const counts = rec(d.counts);
  const slos: MobileSloRow[] = (Array.isArray(d.slo) ? d.slo : []).map((entry) => {
    const s = rec(entry);
    const state = STATES.find((x) => x === s.state) ?? 'insufficient_data';
    return {
      key: typeof s.key === 'string' ? s.key.slice(0, 60) : '',
      state,
      value: num(s.value),
      targetPercent: num(s.target_percent),
      burnRateFast: num(s.burn_rate_fast),
      burnRateSlow: num(s.burn_rate_slow),
    };
  }).filter((s) => s.key);
  const enabled = settings.enabled === true;
  const worstState = !enabled ? 'disabled'
    : slos.some((s) => s.state === 'breached') ? 'breached'
    : slos.some((s) => s.state === 'warning') ? 'warning'
    : slos.length && slos.every((s) => s.state === 'insufficient_data') ? 'insufficient_data'
    : 'ok';
  return {
    enabled,
    exporterEnabled: exporter.enabled === true,
    openAlerts: num(counts.slo_open_alerts) ?? slos.filter((s) => s.state === 'warning' || s.state === 'breached').length,
    worstState,
    slos,
  };
}

/** Cursor for the next traces page, or null when the list is exhausted. */
export function nextTracesCursor(page: unknown): string | null {
  const c = rec(page).next_cursor;
  return typeof c === 'string' && c ? c : null;
}
