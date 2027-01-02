import { z } from 'zod';

/**
 * Report governance (migration 11711): definition versioning with an approval
 * workflow, and a quality monitor over source quality history. Certification,
 * lineage and the current quality status already exist (10321) and are not
 * rebuilt: a version is approved first, then the existing certification can
 * require an approved version when the admin switches that on.
 */
export interface GovernanceSettings {
  versioning_enabled: boolean;
  approval_required: boolean;
  separation_of_duties: boolean;
  require_approved_for_certification: boolean;
  max_versions_per_report: number;
  quality_monitor_enabled: boolean;
  quality_history_days: number;
  quality_flap_changes: number;
  quality_stale_warning_days: number;
}
export const GOVERNANCE_DEFAULTS: GovernanceSettings = {
  versioning_enabled: true,
  approval_required: false,
  separation_of_duties: false,
  require_approved_for_certification: false,
  max_versions_per_report: 50,
  quality_monitor_enabled: true,
  quality_history_days: 365,
  quality_flap_changes: 3,
  quality_stale_warning_days: 30,
};
export const governanceSettingsSchema = z.object({
  versioning_enabled: z.boolean(),
  approval_required: z.boolean(),
  separation_of_duties: z.boolean(),
  require_approved_for_certification: z.boolean(),
  max_versions_per_report: z.number().int().min(1).max(500),
  quality_monitor_enabled: z.boolean(),
  quality_history_days: z.number().int().min(7).max(3650),
  quality_flap_changes: z.number().int().min(2).max(100),
  quality_stale_warning_days: z.number().int().min(1).max(3650),
}).strict();

export const versionCreateSchema = z.object({
  definition: z.record(z.string().min(1).max(80), z.unknown()),
  note: z.string().trim().max(2000).optional(),
}).strict();
export const versionDecisionSchema = z.object({
  note: z.string().trim().max(2000).optional(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

export type VersionStatus = 'draft' | 'in_review' | 'approved' | 'rejected' | 'superseded';
/** The approval workflow: draft -> in_review -> approved/rejected; approved -> superseded by a newer approval. */
export function canTransition(from: VersionStatus, to: VersionStatus): boolean {
  return (from === 'draft' && to === 'in_review')
    || (from === 'in_review' && (to === 'approved' || to === 'rejected' || to === 'draft'))
    || (from === 'approved' && to === 'superseded')
    || (from === 'rejected' && to === 'draft');
}

/** Top-level definition diff between two versions (what changed, named). */
export function definitionDiff(before: Record<string, unknown>, after: Record<string, unknown>): {
  added: string[]; removed: string[]; changed: { key: string; before: unknown; after: unknown }[];
} {
  const added = Object.keys(after).filter((k) => !(k in before)).sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
  const removed = Object.keys(before).filter((k) => !(k in after)).sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
  const changed = Object.keys(after)
    .filter((k) => k in before && JSON.stringify(before[k]) !== JSON.stringify(after[k]))
    .sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0))
    .map((key) => ({ key, before: before[key], after: after[key] }));
  return { added, removed, changed };
}

export interface QualityPoint { status: 'ok' | 'warning' | 'critical'; measured_at: string }
/** Quality monitor summary for one source over its history (oldest first). */
export function qualitySummary(points: QualityPoint[], cfg: GovernanceSettings, now = Date.now()): {
  current: string | null; changes: number; flapping: boolean; critical_since: string | null; alerts: string[];
} {
  if (!points.length) return { current: null, changes: 0, flapping: false, critical_since: null, alerts: ['no_history'] };
  let changes = 0;
  for (let i = 1; i < points.length; i++) if (points[i]!.status !== points[i - 1]!.status) changes++;
  const current = points[points.length - 1]!.status;
  let criticalSince: string | null = null;
  if (current === 'critical') {
    for (let i = points.length - 1; i >= 0 && points[i]!.status === 'critical'; i--) criticalSince = points[i]!.measured_at;
  }
  const alerts: string[] = [];
  if (current === 'critical') alerts.push('critical');
  if (current === 'warning') alerts.push('warning');
  const flapping = changes >= cfg.quality_flap_changes;
  if (flapping) alerts.push('flapping');
  const last = new Date(points[points.length - 1]!.measured_at).getTime();
  if (now - last > cfg.quality_stale_warning_days * 86400000) alerts.push('stale_measurement');
  return { current, changes, flapping, critical_since: criticalSince, alerts };
}
