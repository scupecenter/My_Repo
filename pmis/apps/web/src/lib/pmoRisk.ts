// PMO-05 (0.15.9905): small helpers for the portfolio risk view. The score
// and band themselves come from the API (0780: score = probability x impact);
// the band ranges are the shared RISK_BANDS of riskBands.ts, never redefined
// here. These helpers only shape what the API returns for display.

import { RISK_BANDS, type RiskBand } from "./riskBands";

export type { RiskBand };

export interface PmoTrendItem {
  week_start: string;
  week_end: string;
  exposure: number | null;
  risk_count: number | null;
  open_count: number | null;
  critical: number | null;
  high: number | null;
  medium: number | null;
  low: number | null;
  snapshot_date: string | null;
}

export interface PmoAggregation {
  available: boolean;
  portfolio: {
    risk_total: number;
    open_total: number;
    unassigned_total: number;
    total_exposure: number;
    by_band: Record<string, number>;
  };
  sites: Array<{
    site_id: string;
    site_code: string;
    risk_total: number;
    open_total: number;
    total_exposure: number;
    by_band: Record<string, number>;
  }>;
  top_risks: Array<{
    entity_id: string;
    record_id: string | null;
    risk_id: string;
    statement: string | null;
    score: number | null;
    band: RiskBand | null;
    status: string;
  }>;
  responses?: {
    open_total: number;
    overdue_total: number;
    by_strategy: Array<{ strategy: string; count: number }>;
    by_status: Array<{ status: string; count: number }>;
  };
  pmo_type?: string | null;
}

/** The band order for display, worst first. */
export const BAND_ORDER: RiskBand[] = ["critical", "high", "medium", "low"];

export function bandOf(score: number | null | undefined): RiskBand | null {
  if (score === null || score === undefined) return null;
  return RISK_BANDS.find((b) => score >= b.min && score <= b.max)?.band ?? null;
}

/**
 * The exposure change across a trend series: the difference between the
 * last week that has a snapshot and the first week that has one. Weeks
 * without a snapshot carry null, never zero.
 */
export function trendChange(items: PmoTrendItem[]): number | null {
  const withSnapshot = items.filter((i) => i.exposure !== null);
  if (withSnapshot.length < 2) return null;
  const first = withSnapshot[0].exposure as number;
  const last = withSnapshot[withSnapshot.length - 1].exposure as number;
  return last - first;
}

/** The sites of a roll-up, worst exposure first. */
export function sortSitesByExposure(
  sites: PmoAggregation["sites"],
): PmoAggregation["sites"] {
  return [...sites].sort(
    (a, b) => b.total_exposure - a.total_exposure || a.site_code.localeCompare(b.site_code),
  );
}

/**
 * PLC risk surface rows (carrier #3869, PLC-129/PLC-132): the API door
 * POST /pmo/risks/plc/gate-assessment returns one row per risk with its
 * project, PLC version, stage and WBS package by reference. The web
 * only shapes that answer for display; it never recomputes a gate
 * verdict, a score or a band, and sensitive evidence arrives masked
 * unless the caller holds its own permission.
 */
export interface PlcRiskSurfaceRow {
  risk_id: string;
  title: string;
  project_id: string;
  plc_version_id: string;
  stage_id: string;
  wbs_package_id: string | null;
  score: number;
  band: RiskBand;
  status: string;
  owner_id: string;
  origin_issue_id: string | null;
  evidence_ref: string | null;
  evidence_masked: boolean;
  residual_band: RiskBand | null;
  residual_visible: boolean;
  context_visible: boolean;
  blocking: boolean;
  excepted: boolean;
  overdue_response: boolean;
}

/** Blocking first, then overdue responses, then excepted, then score. */
export function sortPlcRiskSurfaceRows(
  rows: PlcRiskSurfaceRow[],
): PlcRiskSurfaceRow[] {
  return [...rows].sort(
    (a, b) =>
      Number(b.blocking) - Number(a.blocking) ||
      Number(b.overdue_response) - Number(a.overdue_response) ||
      Number(b.excepted) - Number(a.excepted) ||
      b.score - a.score ||
      a.risk_id.localeCompare(b.risk_id),
  );
}

/** The PLC context reference shown on every linked surface row. */
export function plcRiskContextLabel(
  row: Pick<PlcRiskSurfaceRow, "project_id" | "plc_version_id" | "stage_id" | "wbs_package_id">,
): string {
  const parts = [row.project_id, row.plc_version_id, row.stage_id];
  if (row.wbs_package_id) parts.push(row.wbs_package_id);
  return parts.join(" / ");
}

/* Stored PLC risk doors + links (9924): shapes only, server decides. */
/** Stored initiation Risk/Issue settings inside pmo.risk.plc (12221). */
interface PlcInitiationRiskSettings {
  enabled: boolean;
  plan_required: boolean;
  min_top_risks: number;
  require_within_appetite: boolean;
  require_response_for_high: boolean;
  review_cadence_days: number;
  ai_draft_enabled: boolean;
  notify_on_blocked: boolean;
}

export interface PlcRiskDoorSettings {
  gate_assessment_enabled: boolean;
  realise_preview_enabled: boolean;
  close_preview_enabled: boolean;
  ai_proposal_enabled: boolean;
  external_read_enabled: boolean;
  export_enabled: boolean;
  sensitive_export_enabled: boolean;
  mobile_draft_enabled: boolean;
  notification_emit_enabled: boolean;
  /** Present on the stored document; the panel echoes it whole on save
   * so a switch save never resets custom initiation settings. */
  initiation?: PlcInitiationRiskSettings;
}

export const PLC_RISK_DOOR_KEYS = [
  "gate_assessment_enabled",
  "realise_preview_enabled",
  "close_preview_enabled",
  "ai_proposal_enabled",
  "external_read_enabled",
  "export_enabled",
  "sensitive_export_enabled",
  "mobile_draft_enabled",
  "notification_emit_enabled",
] as const satisfies readonly (keyof PlcRiskDoorSettings)[];

/** Risky doors off by default; mirrors the stored seed in 9924. */
export const PLC_RISK_DOOR_DEFAULTS: PlcRiskDoorSettings = {
  gate_assessment_enabled: true,
  realise_preview_enabled: true,
  close_preview_enabled: true,
  ai_proposal_enabled: false,
  external_read_enabled: false,
  export_enabled: false,
  sensitive_export_enabled: false,
  mobile_draft_enabled: true,
  notification_emit_enabled: false,
};

export interface PlcRiskLinkRow {
  risk_id: string;
  title: string;
  project_id: string;
  plc_version_id: string;
  stage_id: string;
  wbs_package_id: string | null;
  /** Real stored values from plc_risk_link_json (9924), not derived here. */
  probability: number;
  impact: number;
  score: number;
  band: RiskBand;
  status: string;
  owner_id: string;
  row_version: number;
  content_version: number;
  realised_issue_id: string | null;
  register_entity_id: string | null;
  register_record_id: string | null;
  register_bound: boolean;
  register_visible: boolean;
  register_code?: string;
  register_status?: string;
  register_score?: number | null;
  register_band?: RiskBand | null;
  register_version_current?: boolean;
  residual_band: RiskBand | null;
  residual_visible: boolean;
  context_visible: boolean;
}

/** One stored PLC risk exception, as GET /pmo/risks/plc/links returns it. */
export interface PlcRiskExceptionRow {
  id: string;
  risk_id: string;
  reason: string;
  scope: string;
  owner_id: string;
  expires_at: string;
  category: string;
}

/**
 * The body of the EXISTING gate-assessment door
 * (POST /pmo/risks/plc/gate-assessment), built only from stored link rows
 * and stored exceptions. blocking / excepted / overdue_response are the
 * server verdict on those real inputs — the web never fills them with
 * false. Responses are not stored on a link, so none are invented: a
 * high/critical risk without a response plan makes the server refuse,
 * and the panel then shows the surface as unavailable with its reason.
 */
export function plcGateAssessmentBody(
  items: PlcRiskLinkRow[],
  exceptions: PlcRiskExceptionRow[],
  today: string,
) {
  return {
    risks: items.map((r) => ({
      risk_id: r.risk_id,
      title: r.title,
      project_id: r.project_id,
      plc_version_id: r.plc_version_id,
      stage_id: r.stage_id,
      wbs_package_id: r.wbs_package_id,
      probability: r.probability,
      impact: r.impact,
      status: r.status,
      owner_id: r.owner_id,
      row_version: r.row_version,
      content_version: r.content_version,
      realised_issue_id: r.realised_issue_id,
    })),
    exceptions: exceptions.map((e) => ({
      risk_id: e.risk_id,
      reason: e.reason,
      scope: e.scope,
      owner_id: e.owner_id,
      expires_at: e.expires_at,
      category: e.category,
    })),
    today,
  };
}
