/**
 * AI evidence rules for the report source-index carrier (AI-08 field
 * photos, maps and coverage, plus the citation/freshness gate every
 * sector output must pass before it can appear in a governed report).
 *
 * Pure deterministic rules over the objects this carrier already owns
 * (source freshness, quality status, lineage, certification): additions,
 * not a second engine. Coverage is computed deterministically here, never
 * by a language model; the model may only explain a cited result. Face
 * recognition and person identification are forbidden outright. Every
 * surface is off by default and every finding is a review signal, never
 * a silent rejection or an official QC note without human approval.
 */

export const REPORT_AI_EVIDENCE_SETTINGS = {
  enabled: false,
  photo_qc: {
    enabled: false,
    max_gps_distance_m: 500,
    max_time_skew_hours: 48,
    min_quality_score: 0.5,
    strip_exif_personal_data: true,
    require_human_approval_for_official_qc: true,
  },
  coverage: {
    enabled: false,
    require_source_and_as_of: true,
    require_assumptions: true,
    stale_after_days: 30,
  },
  evidence_gate: {
    enabled: false,
    require_citation_per_number: true,
    require_lineage_source: true,
    stale_after_days: 30,
  },
  face_recognition: { enabled: false, allowed: false },
  labels: {
    en: "AI field, map and coverage evidence",
    ar: "أدلة الصور الميدانية والخرائط والتغطية بالذكاء الاصطناعي",
  },
} as const;

const round2 = (v: number): number => Math.round(v * 100) / 100;

/** Face recognition / person identification is never an allowed capability. */
export function faceRecognitionAllowed(): false {
  return false;
}

// ------------------------------------------------------------------ AI-08 photo QC

export interface FieldPhoto {
  id: string;
  content_hash: string;
  lat: number | null;
  lng: number | null;
  taken_at: string | null;
  quality_score: number | null;
}
export interface VisitContext {
  lat: number;
  lng: number;
  starts_at: string;
  ends_at: string;
  known_hashes: string[];
}

export function haversineMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(6371000 * 2 * Math.asin(Math.min(1, Math.sqrt(h))));
}

/**
 * AI-08.02: duplicate, GPS/time mismatch and low quality are review
 * signals only (never a silent rejection, never an official QC note).
 */
export function photoQcSignals(
  photo: FieldPhoto,
  visit: VisitContext,
  cfg: { max_gps_distance_m: number; max_time_skew_hours: number; min_quality_score: number } =
    REPORT_AI_EVIDENCE_SETTINGS.photo_qc,
): { signals: string[]; official_qc: false; requires_human_approval: true } {
  const signals: string[] = [];
  if (visit.known_hashes.includes(photo.content_hash)) signals.push("duplicate_photo");
  if (photo.lat === null || photo.lng === null) signals.push("gps_missing");
  else if (haversineMeters({ lat: photo.lat, lng: photo.lng }, visit) > cfg.max_gps_distance_m) {
    signals.push("gps_outside_visit");
  }
  if (!photo.taken_at || Number.isNaN(Date.parse(photo.taken_at))) signals.push("time_missing");
  else {
    const t = Date.parse(photo.taken_at);
    const skew = cfg.max_time_skew_hours * 3600000;
    if (t < Date.parse(visit.starts_at) - skew || t > Date.parse(visit.ends_at) + skew) {
      signals.push("time_outside_visit");
    }
  }
  if (photo.quality_score === null) signals.push("quality_unknown");
  else if (photo.quality_score < cfg.min_quality_score) signals.push("quality_low");
  return { signals, official_qc: false, requires_human_approval: true };
}

/** AI-08.01: a defect proposal needs confidence and a position on the photo. */
export function defectProposalErrors(proposal: {
  label: string;
  confidence: number;
  position: { x: number; y: number } | null;
}): string[] {
  const errs: string[] = [];
  if (!proposal.label.trim()) errs.push("label_required");
  if (!(proposal.confidence >= 0 && proposal.confidence <= 1)) errs.push("confidence_out_of_range");
  if (!proposal.position
      || proposal.position.x < 0 || proposal.position.x > 1
      || proposal.position.y < 0 || proposal.position.y > 1) {
    errs.push("position_required");
  }
  return errs;
}

// ------------------------------------------------------------------ AI-08 coverage

export interface CoverageCell { id: string; covered: boolean }

/**
 * AI-08.04: deterministic coverage/gap computation with declared source,
 * as-of moment, assumptions and uncertainty. Missing provenance refuses
 * the result instead of presenting an uncited number.
 */
export function coverageResult(input: {
  cells: CoverageCell[];
  source: string;
  as_of: string;
  assumptions: string[];
  uncertainty_pct?: number | null;
}, nowIso: string, staleAfterDays: number = REPORT_AI_EVIDENCE_SETTINGS.coverage.stale_after_days): {
  ok: boolean;
  errors: string[];
  covered_pct: number | null;
  gap_cell_ids: string[];
  stale: boolean;
  computed_by: "deterministic_engine";
} {
  const errors: string[] = [];
  if (!input.source.trim()) errors.push("source_required");
  if (!input.as_of || Number.isNaN(Date.parse(input.as_of))) errors.push("as_of_required");
  if (!input.assumptions.length) errors.push("assumptions_required");
  if (!input.cells.length) errors.push("cells_required");
  const stale = !errors.includes("as_of_required")
    && Date.parse(nowIso) - Date.parse(input.as_of) > staleAfterDays * 86400000;
  if (errors.length) {
    return { ok: false, errors, covered_pct: null, gap_cell_ids: [], stale, computed_by: "deterministic_engine" };
  }
  const covered = input.cells.filter((c) => c.covered).length;
  return {
    ok: true,
    errors: [],
    covered_pct: round2((100 * covered) / input.cells.length),
    gap_cell_ids: input.cells.filter((c) => !c.covered).map((c) => c.id).sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)),
    stale,
    computed_by: "deterministic_engine",
  };
}

/** AI-08.03: a natural-language map request must become a declared query plan. */
export function mapQueryPlanErrors(plan: {
  layers: string[];
  filters: Record<string, unknown>;
  citation_source: string;
  as_of: string;
}): string[] {
  const errs: string[] = [];
  if (!plan.layers.length) errs.push("layers_required");
  if (!plan.citation_source.trim()) errs.push("citation_source_required");
  if (!plan.as_of || Number.isNaN(Date.parse(plan.as_of))) errs.push("as_of_required");
  return errs;
}

/** AI-08.05: offline field capture syncs with conflict detection, never silent overwrite. */
export function fieldSyncDecision(input: {
  local_version: number;
  server_version: number;
  local_changed: boolean;
  server_changed: boolean;
}): { action: "upload" | "download" | "conflict_review" | "in_sync"; silent_overwrite: false } {
  if (input.local_changed && input.server_changed) {
    return { action: "conflict_review", silent_overwrite: false };
  }
  if (input.local_changed) return { action: "upload", silent_overwrite: false };
  if (input.server_changed || input.server_version > input.local_version) {
    return { action: "download", silent_overwrite: false };
  }
  return { action: "in_sync", silent_overwrite: false };
}

// ------------------------------------------------------------------ evidence gate

export interface EvidenceNumber {
  label: string;
  value: number;
  citation: { source_key: string; as_of: string; record_ids: string[] } | null;
}

/**
 * Citation/freshness gate over sector numbers entering a governed
 * report: an uncited number is refused, a stale one is flagged, and the
 * lineage source must be named (this carrier's source index).
 */
export function evidenceGate(
  numbers: EvidenceNumber[],
  nowIso: string,
  staleAfterDays: number = REPORT_AI_EVIDENCE_SETTINGS.evidence_gate.stale_after_days,
): { ok: boolean; refused_labels: string[]; stale_labels: string[] } {
  const refused: string[] = [];
  const stale: string[] = [];
  for (const n of numbers) {
    if (!n.citation || !n.citation.source_key.trim() || !n.citation.record_ids.length
        || Number.isNaN(Date.parse(n.citation.as_of))) {
      refused.push(n.label);
    } else if (Date.parse(nowIso) - Date.parse(n.citation.as_of) > staleAfterDays * 86400000) {
      stale.push(n.label);
    }
  }
  return { ok: refused.length === 0, refused_labels: refused.sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)), stale_labels: stale.sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)) };
}
