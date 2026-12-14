/**
 * AI/Ask group A (2026-12-14): AI-06.02 contract version diff, AI-06.03
 * obligation alerts, AI-06.06 OCR uncertainty, AI-08.02 photo QC, AI-08.03
 * spatial query plan, AI-08.04 coverage provenance, AI-08.05 offline field
 * capture. Pure deterministic rules, OFF by default. AI explains; GIS and
 * domain engines compute. The scanned original stays the reference.
 */
export const CONTRACT_FIELD_AI_DEFAULTS = {
  contract_diff: { enabled: false }, obligation_alerts: { enabled: false },
  ocr: { enabled: false }, photo_qc: { enabled: false },
  spatial_query: { enabled: false }, coverage: { enabled: false },
  offline_field: { enabled: false },
} as const;

/** AI-06.02 clause-level diff between contract/document versions. */
export interface Clause { key: string; title: string; value: string; page: number }
export function diffClauses(before: readonly Clause[], after: readonly Clause[]): { added: Clause[]; removed: Clause[]; changed: { key: string; from: string; to: string; page: number }[]; interpretation_is_fact: false } {
  const b = new Map(before.map((c) => [c.key, c])); const a = new Map(after.map((c) => [c.key, c]));
  return {
    added: after.filter((c) => !b.has(c.key)),
    removed: before.filter((c) => !a.has(c.key)),
    changed: after.filter((c) => b.has(c.key) && b.get(c.key)?.value !== c.value)
      .map((c) => ({ key: c.key, from: b.get(c.key)?.value ?? '', to: c.value, page: c.page })),
    interpretation_is_fact: false,
  };
}

/** AI-06.03 obligations alert only after human-approved extraction. */
export interface Obligation { key: string; kind: 'expiry' | 'renewal' | 'guarantee' | 'payment'; due: string; extraction_approved_by?: string; citation_page: number }
export function dueObligationAlerts(obs: readonly Obligation[], nowIso: string, withinDays: number): { alerts: Obligation[]; withheld_unapproved: string[] } {
  const horizon = Date.parse(nowIso) + withinDays * 86400000;
  const alerts: Obligation[] = []; const withheld_unapproved: string[] = [];
  for (const o of obs) {
    if (Date.parse(o.due) > horizon) continue;
    if (!o.extraction_approved_by) withheld_unapproved.push(o.key);
    else alerts.push(o);
  }
  return { alerts, withheld_unapproved };
}

/** AI-06.06 OCR: uncertain spans are highlighted, original image is reference. */
export interface OcrSpan { text: string; confidence: number; page: number }
export function ocrReview(spans: readonly OcrSpan[], threshold = 0.85): { accepted: OcrSpan[]; uncertain: OcrSpan[]; reference: 'original_scan' } {
  return {
    accepted: spans.filter((s) => s.confidence >= threshold),
    uncertain: spans.filter((s) => s.confidence < threshold),
    reference: 'original_scan',
  };
}

/** AI-08.02 photo QC: duplicate / GPS / time / quality as review flags,
 * never a silent rejection; EXIF privacy fields stripped before sharing. */
export interface PhotoMeta { hash: string; gps?: { lat: number; lon: number }; taken_at?: string; width: number; height: number; exif_keys: string[] }
export const EXIF_PRIVATE_KEYS = ['gps', 'device_serial', 'owner_name'] as const;
export function photoQc(photo: PhotoMeta, knownHashes: readonly string[], visit: { lat: number; lon: number; from: string; to: string }, maxDistanceM = 500): { flags: string[]; silent_reject: false; strip_exif: string[] } {
  const flags: string[] = [];
  if (knownHashes.includes(photo.hash)) flags.push('duplicate_of_previous');
  if (!photo.gps) flags.push('gps_missing');
  else {
    const dLat = (photo.gps.lat - visit.lat) * 111320;
    const dLon = (photo.gps.lon - visit.lon) * 111320 * Math.cos((visit.lat * Math.PI) / 180);
    if (Math.hypot(dLat, dLon) > maxDistanceM) flags.push('gps_outside_visit');
  }
  if (!photo.taken_at) flags.push('time_missing');
  else if (Date.parse(photo.taken_at) < Date.parse(visit.from) || Date.parse(photo.taken_at) > Date.parse(visit.to)) flags.push('time_outside_visit');
  if (photo.width < 800 || photo.height < 600) flags.push('quality_low');
  return { flags, silent_reject: false, strip_exif: photo.exif_keys.filter((k) => (EXIF_PRIVATE_KEYS as readonly string[]).includes(k)) };
}

/** AI-08.03 spatial question -> deterministic GIS query plan (no LLM math). */
export interface SpatialPlan { layers: string[]; filters: string[]; aggregation: 'count' | 'sum' | 'none'; executor: 'gis_engine'; citation_required: true }
export function validateSpatialPlan(p: SpatialPlan): string[] {
  const errs: string[] = [];
  if (p.layers.length === 0) errs.push('layer_required');
  if (p.executor !== 'gis_engine') errs.push('deterministic_gis_executor_only');
  return errs;
}

/** AI-08.04 coverage result must declare source, date, assumptions, uncertainty. */
export interface CoverageResult { percent: number; source: string; as_of: string; assumptions: string[]; uncertainty_percent: number; computed_by: 'gis_engine' | 'model' }
export function validateCoverage(r: CoverageResult): string[] {
  const errs: string[] = [];
  if (r.computed_by !== 'gis_engine') errs.push('coverage_computed_by_gis_only');
  if (!r.source) errs.push('source_required');
  if (!r.as_of) errs.push('as_of_required');
  if (r.assumptions.length === 0) errs.push('assumptions_required');
  if (r.percent < 0 || r.percent > 100) errs.push('percent_out_of_range');
  return errs;
}

/** AI-08.05 offline capture: local tag, later sync with conflict check,
 * no final accept/reject decision by AI in the field. */
export interface OfflineCapture { local_id: string; captured_at: string; tags: string[]; server_version?: number; local_version: number }
export function syncDecision(c: OfflineCapture): { action: 'upload' | 'conflict_review'; final_decision_by_ai: false } {
  const conflict = c.server_version !== undefined && c.server_version !== c.local_version;
  return { action: conflict ? 'conflict_review' : 'upload', final_decision_by_ai: false };
}
