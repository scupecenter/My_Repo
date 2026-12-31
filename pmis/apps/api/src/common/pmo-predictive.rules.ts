/**
 * Predictive early warning, explainable portfolio health and control-tower
 * exception management (migration 11721, programme71 points 16-17). Pure
 * rules over the risk aggregation / exposure trend this carrier already
 * owns: every score names its components, no black box. Off by default.
 */
const PREDICTIVE_SETTINGS = {
  enabled: false, forecast_weeks: 4, warn_slope_pct: 5, critical_slope_pct: 15,
  health_weights: { spi: 30, risk_exposure: 25, overdue_responses: 20, exceptions: 15, freshness: 10 },
  control_tower: { ack_sla_hours: 24, escalation_sla_hours: 72, max_escalation_level: 3, notify_channels: ["in_app", "email"] },
  labels: { en: "Predictive warning, health and control tower", ar: "الإنذار التنبؤي والصحة وبرج التحكم" },
} as const;
const round2 = (v: number): number => Math.round(v * 100) / 100;
const clamp100 = (v: number): number => Math.min(100, Math.max(0, v));

export interface ExposurePoint { week: string; exposure: number }
/** Linear-regression forecast of exposure with the slope named; fewer than 2 points forecasts nothing. */
export function forecastExposure(points: ExposurePoint[], forecastWeeks: number, cfg: { warn_slope_pct: number; critical_slope_pct: number } = PREDICTIVE_SETTINGS) {
  const pts = points.filter((p) => Number.isFinite(p.exposure));
  if (pts.length < 2) return { available: false, basis: "fewer than two exposure readings", forecast: [] as ExposurePoint[],
    slope_per_week: null as number | null, warning: "none" as const };
  const n = pts.length, xs = pts.map((_, i) => i), ys = pts.map((p) => p.exposure);
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  const denom = xs.reduce((s, x) => s + (x - mx) ** 2, 0);
  const slope = denom === 0 ? 0 : xs.reduce((s, x, i) => s + (x - mx) * (ys[i]! - my), 0) / denom;
  const intercept = my - slope * mx;
  const slopePct = my > 0 ? round2((100 * slope) / my) : slope > 0 ? 100 : 0; // slope as % of the mean reading
  const forecast = Array.from({ length: Math.max(0, forecastWeeks) }, (_, i) => ({
    week: `+${i + 1}w`, exposure: round2(Math.max(0, intercept + slope * (n + i))) }));
  return { available: true, basis: `linear trend over ${n} readings`, forecast, slope_per_week: round2(slope),
    slope_pct_of_current: slopePct,
    warning: slopePct >= cfg.critical_slope_pct ? "critical" as const : slopePct >= cfg.warn_slope_pct ? "warning" as const : "none" as const };
}

export interface HealthInputs { spi: number | null; cpi?: number | null; spi_coverage_pct?: number | null; critical_risks: number | null; total_risks: number | null;
  overdue_responses: number | null; open_responses: number | null; open_exceptions: number | null;
  sla_breaches: number | null; freshness_days: number | null;
  /** Why SPI is absent, when the caller knows; stated verbatim in the output. */
  spi_unavailable_reason?: string }
/** Explainable health index 0-100: each component score and weight is returned with the total.
 * A component with no real reading scores null, is named in
 * excluded_components, and the remaining weights are renormalised — an
 * absent component is never silently scored or proxied by another one. */
export function portfolioHealth(input: HealthInputs, weights: { spi: number; cpi?: number; risk_exposure: number; overdue_responses: number; exceptions: number; freshness: number } = PREDICTIVE_SETTINGS.health_weights) {
  const spi = input.spi !== null && Number.isFinite(input.spi) && input.spi >= 0 ? input.spi : null;
  const components = [
    { key: "spi", weight: weights.spi, score: spi === null ? null : clamp100(spi * 100),
      basis: spi === null
        ? (input.spi_unavailable_reason ?? "SPI not computed: no earned-value/planned-value (EV/PV) reading was supplied, so this component is excluded from the index")
        : `live SPI ${spi}${input.spi_coverage_pct != null ? ` (coverage ${input.spi_coverage_pct}%)` : ""}` },
    { key: "cpi", weight: weights.cpi ?? 0,
      score: input.cpi == null || !Number.isFinite(input.cpi) || input.cpi < 0 || !(weights.cpi ?? 0)
        ? null : clamp100(input.cpi * 100),
      basis: input.cpi == null ? "no live CPI (EV/AC) reading in scope" : `live CPI ${input.cpi}` },
    { key: "risk_exposure", weight: weights.risk_exposure,
      score: input.critical_risks === null || input.total_risks === null ? null
        : input.total_risks > 0 ? clamp100(100 - (100 * input.critical_risks) / input.total_risks) : 100,
      basis: input.critical_risks === null || input.total_risks === null ? "no live risk reading in scope"
        : `${input.critical_risks} critical of ${input.total_risks} open risks` },
    { key: "overdue_responses", weight: weights.overdue_responses,
      score: input.overdue_responses === null || input.open_responses === null ? null
        : input.open_responses > 0 ? clamp100(100 - (100 * input.overdue_responses) / input.open_responses) : 100,
      basis: input.overdue_responses === null || input.open_responses === null ? "no live response reading in scope"
        : `${input.overdue_responses} overdue of ${input.open_responses} open responses` },
    { key: "exceptions", weight: weights.exceptions,
      score: input.open_exceptions === null || input.sla_breaches === null ? null
        : clamp100(100 - input.open_exceptions * 5 - input.sla_breaches * 15),
      basis: input.open_exceptions === null || input.sla_breaches === null ? "no live exception reading in scope"
        : `${input.open_exceptions} open exceptions, ${input.sla_breaches} SLA breaches` },
    { key: "freshness", weight: weights.freshness,
      score: input.freshness_days === null ? null : clamp100(100 - input.freshness_days * 5),
      basis: input.freshness_days === null ? "no live snapshot in scope" : `latest live snapshot ${input.freshness_days} days old` },
  ];
  const scored = components.filter((c) => c.score !== null);
  const excluded = components.filter((c) => c.score === null).map((c) => c.key);
  const totalWeight = scored.reduce((s, c) => s + c.weight, 0);
  const index = totalWeight > 0 ? round2(scored.reduce((s, c) => s + (c.score! * c.weight) / totalWeight, 0)) : null;
  return { index, band: index === null ? "unknown" : index >= 80 ? "healthy" : index >= 60 ? "watch" : index >= 40 ? "at_risk" : "critical",
    components: components.map((c) => ({ ...c, available: c.score !== null })),
    excluded_components: excluded,
    basis: excluded.length === 0 ? "all components scored from live readings"
      : `excluded (no real reading, not proxied): ${excluded.join(", ")}; weights renormalised over the scored components` };
}

type ExceptionStatus = "open" | "acknowledged" | "escalated" | "resolved";
export interface TowerException { id: string; owner: string | null; status: ExceptionStatus; severity: "low" | "medium" | "high" | "critical";
  created_at: string; acknowledged_at: string | null; escalation_level: number; sla_due_at: string | null }
type TowerNotifyChannel = "in_app" | "email" | "sms" | "whatsapp";
export interface TowerConfig { ack_sla_hours: number; escalation_sla_hours: number;
  max_escalation_level: number; notify_channels: TowerNotifyChannel[] }
/** Stored control_tower settings, completed field by field: a partial or
 * out-of-range stored value falls back to / is clamped to the same ranges
 * the settings schema enforces, never silently to the whole default set. */
export function resolveTowerConfig(stored?: Partial<TowerConfig> | null): TowerConfig {
  const d = PREDICTIVE_SETTINGS.control_tower;
  const hours = (v: unknown, fallback: number, max: number): number =>
    typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(1, v)) : fallback;
  const channels = Array.isArray(stored?.notify_channels)
    ? [...new Set(stored.notify_channels.filter((c): c is TowerNotifyChannel =>
        c === "in_app" || c === "email" || c === "sms" || c === "whatsapp"))]
    : [...d.notify_channels];
  return {
    ack_sla_hours: hours(stored?.ack_sla_hours, d.ack_sla_hours, 720),
    escalation_sla_hours: hours(stored?.escalation_sla_hours, d.escalation_sla_hours, 2160),
    max_escalation_level: typeof stored?.max_escalation_level === "number" && Number.isFinite(stored.max_escalation_level)
      ? Math.min(10, Math.max(0, Math.trunc(stored.max_escalation_level))) : d.max_escalation_level,
    notify_channels: channels,
  };
}
/** SLA judgement under the STORED control_tower settings:
 * - acknowledgement is due ack_sla_hours after creation while still open;
 * - escalation level n+1 falls due escalation_sla_hours x (n+1) after
 *   creation while unresolved, so each stored interval buys exactly one
 *   further level and max_escalation_level caps the ladder (0 = never);
 * - an explicit sla_due_at breaches independently of both.
 * should_escalate names the stored notify channels for that escalation;
 * it is a judgement for the caller, not a claim a message was sent. */
export function exceptionSla(e: TowerException, nowIso: string, stored?: Partial<TowerConfig> | null) {
  const cfg = resolveTowerConfig(stored);
  const now = Date.parse(nowIso), created = Date.parse(e.created_at);
  const level = Number.isFinite(e.escalation_level) ? Math.max(0, Math.trunc(e.escalation_level)) : 0;
  const ackDue = created + cfg.ack_sla_hours * 3_600_000;
  const ackBreached = e.status === "open" && now > ackDue;
  const slaBreached = e.status !== "resolved" && !!e.sla_due_at && now > Date.parse(e.sla_due_at);
  const escalationDue = created + cfg.escalation_sla_hours * (level + 1) * 3_600_000;
  const escalationBreached = e.status !== "resolved" && level < cfg.max_escalation_level && now > escalationDue;
  const shouldEscalate = (ackBreached || slaBreached || escalationBreached)
    && level < cfg.max_escalation_level && e.status !== "resolved";
  return { ack_due_at: new Date(ackDue).toISOString(), ack_breached: ackBreached, sla_breached: slaBreached,
    escalation_due_at: level < cfg.max_escalation_level ? new Date(escalationDue).toISOString() : null,
    escalation_breached: escalationBreached,
    should_escalate: shouldEscalate, next_escalation_level: shouldEscalate ? level + 1 : level,
    max_escalation_level: cfg.max_escalation_level,
    escalation_notify_channels: shouldEscalate ? cfg.notify_channels : [] as TowerNotifyChannel[],
    age_hours: round2(Math.max(0, now - created) / 3_600_000) };
}
export function towerSummary(items: TowerException[], nowIso: string, stored?: Partial<TowerConfig> | null) {
  const cfg = resolveTowerConfig(stored);
  const withSla = items.map((e) => ({ ...e, sla: exceptionSla(e, nowIso, cfg) }));
  return { total: items.length, open: items.filter((e) => e.status === "open").length,
    acknowledged: items.filter((e) => e.status === "acknowledged").length,
    escalated: items.filter((e) => e.status === "escalated").length,
    resolved: items.filter((e) => e.status === "resolved").length,
    unowned: items.filter((e) => !e.owner && e.status !== "resolved").length,
    sla_breaches: withSla.filter((e) => e.sla.ack_breached || e.sla.sla_breached || e.sla.escalation_breached).length,
    escalation_due: withSla.filter((e) => e.sla.should_escalate).length,
    items: withSla };
}
