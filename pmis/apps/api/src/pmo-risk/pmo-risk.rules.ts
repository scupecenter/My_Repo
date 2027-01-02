// PMO-05 (0.15.9905): pure rules for the cross-project risk layer. No I/O, no
// database access: the SQL functions in migration 9794 do the reading and
// writing; these rules are the shared vocabulary and the small decisions the
// API and the web can agree on without a round trip.
//
// The risk score and band themselves live in the database (0780: score =
// probability x impact, bands low 1-4, medium 5-9, high 10-16, critical
// 20-25) and in riskBands.ts on the web; this file only knows the band order
// and the response vocabulary.

export const RESPONSE_STRATEGIES = [
  "avoid",
  "mitigate",
  "transfer",
  "accept",
  "escalate",
] as const;
export type ResponseStrategy = (typeof RESPONSE_STRATEGIES)[number];

export const RESPONSE_STATUSES = [
  "planned",
  "in_progress",
  "done",
  "cancelled",
] as const;
export type ResponseStatus = (typeof RESPONSE_STATUSES)[number];

export const RISK_BANDS = ["low", "medium", "high", "critical"] as const;
export type RiskBand = (typeof RISK_BANDS)[number];

export const PMO_TYPES = [
  "supportive",
  "controlling",
  "directive",
  "strategic",
] as const;
export type PmoType = (typeof PMO_TYPES)[number];

export function isResponseStrategy(v: unknown): v is ResponseStrategy {
  return typeof v === "string" && (RESPONSE_STRATEGIES as readonly string[]).includes(v);
}

export function isResponseStatus(v: unknown): v is ResponseStatus {
  return typeof v === "string" && (RESPONSE_STATUSES as readonly string[]).includes(v);
}

/** A response is open while it is planned or in progress. */
export function isOpenResponse(status: string): boolean {
  return status === "planned" || status === "in_progress";
}

/**
 * A response is overdue when it is still open and its due date is before
 * today. A response with no due date is never overdue; a done or cancelled
 * response is never overdue, however late it was.
 */
export function isOverdueResponse(
  status: string,
  dueDate: string | null | undefined,
  todayIso: string,
): boolean {
  if (!isOpenResponse(status) || !dueDate) return false;
  return dueDate < todayIso;
}

/** The direction of an exposure change between two readings. */
export function trendDirection(before: number, after: number): "up" | "down" | "flat" {
  if (after > before) return "up";
  if (after < before) return "down";
  return "flat";
}

export function trendDelta(before: number, after: number): number {
  return after - before;
}

// ---------------------------------------------------------------------------
// Settings: pmo.risk (this item) and pmo.type (read only, never a gate)
// ---------------------------------------------------------------------------

export interface PmoRiskSettings {
  trend_weeks: number;
  snapshot_weekday: number;
  top_risks: number;
  include_closed: boolean;
  pmo_type: string | null; // read-only from #3865; null until it merges
  version: number; // settings_etag If-Match version of the stored row
}

export const PMO_RISK_SETTINGS_DEFAULTS: PmoRiskSettings = {
  trend_weeks: 12,
  snapshot_weekday: 1,
  top_risks: 10,
  include_closed: false,
  pmo_type: null,
  version: 0,
};

const SETTING_RANGES = {
  trend_weeks: [4, 52],
  snapshot_weekday: [0, 6],
  top_risks: [1, 25],
} as const;

type SettingKey = keyof typeof SETTING_RANGES;

function isWholeNumberInRange(v: unknown, key: SettingKey): boolean {
  if (typeof v !== "number" || !Number.isInteger(v)) return false;
  const [lo, hi] = SETTING_RANGES[key];
  return v >= lo && v <= hi;
}

/**
 * Validates a settings patch. Returns the list of bad keys (empty = valid).
 * Unknown keys are refused; include_closed must be a boolean; the type is
 * never written here, so a pmo_type key is refused as unknown.
 */
export function validatePmoRiskSettings(patch: unknown): string[] {
  if (patch === null || typeof patch !== "object" || Array.isArray(patch)) {
    return ["__root__"];
  }
  const bad: string[] = [];
  for (const key of Object.keys(patch as Record<string, unknown>)) {
    const v = (patch as Record<string, unknown>)[key];
    if (key === "include_closed") {
      if (typeof v !== "boolean") bad.push(key);
    } else if (key in SETTING_RANGES) {
      if (!isWholeNumberInRange(v, key as SettingKey)) bad.push(key);
    } else {
      bad.push(key);
    }
  }
  return bad;
}

/**
 * Merges a stored row over the defaults, one key at a time: a stored key that
 * is missing or out of range falls back to its default instead of breaking
 * the read. The type rides along for display only.
 */
export function effectivePmoRiskSettings(stored: unknown): PmoRiskSettings {
  const out: PmoRiskSettings = { ...PMO_RISK_SETTINGS_DEFAULTS };
  if (stored === null || typeof stored !== "object" || Array.isArray(stored)) {
    return out;
  }
  const row = stored as Record<string, unknown>;
  for (const key of Object.keys(SETTING_RANGES) as SettingKey[]) {
    if (isWholeNumberInRange(row[key], key)) out[key] = row[key] as number;
  }
  if (typeof row.include_closed === "boolean") out.include_closed = row.include_closed;
  if (typeof row.pmo_type === "string" && row.pmo_type) out.pmo_type = row.pmo_type;
  if (typeof row.version === "number" && Number.isInteger(row.version) && row.version >= 0) out.version = row.version;
  return out;
}

/** Clamps a requested trend window to the 4-52 weeks the API accepts. */
export function clampTrendWeeks(weeks: number): number {
  if (!Number.isFinite(weeks)) return PMO_RISK_SETTINGS_DEFAULTS.trend_weeks;
  return Math.min(52, Math.max(4, Math.trunc(weeks)));
}

/** Clamps a requested top-risks count to the 1-25 the API accepts. */
export function clampTopRisks(n: number): number {
  if (!Number.isFinite(n)) return PMO_RISK_SETTINGS_DEFAULTS.top_risks;
  return Math.min(25, Math.max(1, Math.trunc(n)));
}

// --- Risk appetite and reserve (9924) ---
export const APPETITE_LEVELS = ['averse', 'minimal', 'cautious', 'moderate', 'open', 'hungry'] as const;
export type AppetiteLevel = (typeof APPETITE_LEVELS)[number];

export interface EmvRisk { probability_pct: number; impact_amount: number }
export function expectedMonetaryValue(risks: EmvRisk[]): number {
  const v = risks.reduce((s, r) => s + (r.probability_pct / 100) * r.impact_amount, 0);
  return Math.round(v * 100) / 100;
}

export function appetiteCheck(input: {
  exposure: number; maxExposure: number | null;
  criticalRisks: number; maxCriticalRisks: number | null;
  reserveRemaining: number; risks: EmvRisk[];
}) {
  const emv = expectedMonetaryValue(input.risks);
  return {
    within_appetite:
      (input.maxExposure === null || input.exposure <= input.maxExposure) &&
      (input.maxCriticalRisks === null || input.criticalRisks <= input.maxCriticalRisks),
    expected_monetary_value: emv,
    reserve_adequate: input.reserveRemaining >= emv,
    reserve_shortfall: Math.max(Math.round((emv - input.reserveRemaining) * 100) / 100, 0),
  };
}
