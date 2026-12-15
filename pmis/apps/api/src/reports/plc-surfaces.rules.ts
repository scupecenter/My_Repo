/**
 * PLC-126..PLC-140: PLC surfaces, retention, permissions, offline and reports.
 * Pure rules consumed by Report Center / surfaces; definition stays separate
 * from result and every surface is off by default. A surface shows stage/gate/
 * WBS context only to a caller already authorised for that scope, and report
 * rows never mix PLC versions (PLC-139).
 */

export interface PlcSurfaceDef { key: string; item: string; context: string[]; permission: string }
export const PLC_SURFACES: PlcSurfaceDef[] = [
  { key: 'plc_settings', item: 'PLC-126', context: ['templates', 'stages', 'gates', 'wbs', 'sequence', 'workflow', 'matrices', 'tolerances', 'numbering', 'retention'], permission: 'plc.settings.read' },
  { key: 'creation', item: 'PLC-127', context: ['template', 'preview', 'copy', 'my_drafts', 'review_queue'], permission: 'plc.draft.read' },
  { key: 'project_stage', item: 'PLC-128', context: ['timeline', 'next_gate', 'critical_path', 'milestones', 'tasks'], permission: 'plc.project.read' },
  { key: 'dashboard_pmo', item: 'PLC-129', context: ['health', 'stage', 'late_gates', 'late_milestones', 'deviation', 'risks', 'qc', 'resources'], permission: 'plc.portfolio.read' },
  { key: 'report_center', item: 'PLC-130', context: ['definition', 'schedule', 'snapshot', 'export', 'lineage'], permission: 'plc.report.read' },
  { key: 'connect_mobile_field', item: 'PLC-131', context: ['threads', 'tasks', 'checks', 'forms', 'photos', 'gps', 'signature', 'offline_maps', 'sync_state'], permission: 'plc.field.read' },
  { key: 'domain_context', item: 'PLC-132', context: ['stage', 'gate', 'wbs'], permission: 'plc.project.read' },
];
export function plcSurfaceVisible(def: PlcSurfaceDef, cfg: { enabled?: boolean }, permissions: string[]): boolean {
  return cfg.enabled === true && permissions.includes(def.permission);
}

/** PLC-133: retention per artefact, read-only archive, legal hold blocks
 *  destruction, destruction needs approval + certificate. */
export function plcRetentionDecision(a: { kind: 'template' | 'version' | 'decision' | 'evidence' | 'audit'; age_days: number; retention_days: number; legal_hold?: boolean; destruction_approved?: boolean }):
  { action: 'keep' | 'archive_read_only' | 'destroy_with_certificate' | 'blocked_legal_hold'; certificate_required: boolean } {
  if (a.legal_hold) return { action: 'blocked_legal_hold', certificate_required: false };
  if (a.age_days < a.retention_days) return { action: 'keep', certificate_required: false };
  if (a.destruction_approved) return { action: 'destroy_with_certificate', certificate_required: true };
  return { action: 'archive_read_only', certificate_required: false };
}

/** PLC-134: separate permission per action and scope, checked server-side. */
export const PLC_SCOPES = ['system', 'organisation', 'portfolio', 'project_type', 'project', 'stage', 'package', 'record'] as const;
export function plcPermission(action: string, scope: (typeof PLC_SCOPES)[number]): string { return `plc.${scope}.${action}`; }
/** PLC-135: project membership never grants gate approval; an external user
 *  sees only what was published to them; share links are temporary/revocable. */
export function plcGateApprovalAllowed(p: { member: boolean; permissions: string[] }): boolean {
  return p.permissions.includes(plcPermission('gate_approve', 'project'));
}
export function plcShareLinkUsable(l: { expires_at: string; revoked?: boolean; scope: string }, now: Date, scope: string): boolean {
  return !l.revoked && l.scope === scope && Date.parse(l.expires_at) > now.getTime();
}

/** PLC-136/137: mobile is a full surface online; offline holds drafts and
 *  evidence only — never approval — encrypted per user/device with expiry;
 *  location only with permission; reconnect re-validates version/permission. */
export const PLC_OFFLINE_ALLOWED = ['draft', 'evidence'] as const;
export function plcOfflineProblems(e: { kind: string; encrypted: boolean; user_id: string; device_id: string; expires_at: string; fingerprint: string; location?: unknown; location_permission?: boolean }, now: Date): string[] {
  const out: string[] = [];
  if (!(PLC_OFFLINE_ALLOWED as readonly string[]).includes(e.kind)) out.push('offline_kind_forbidden');
  if (!e.encrypted || !e.user_id || !e.device_id || !e.fingerprint) out.push('encryption_binding_required');
  if (Date.parse(e.expires_at) <= now.getTime()) out.push('offline_expired');
  if (e.location != null && e.location_permission !== true) out.push('location_permission_required');
  return out;
}
/** PLC-138: local conflict shows a Diff; sync is idempotent, partially
 *  resumable, per-item state visible; one failure never marks the rest done. */
export function plcSyncPlan(items: { id: string; idempotency_key: string; state: 'pending' | 'done' | 'failed' | 'conflict' }[]):
  { send: string[]; show_diff: string[]; states: Record<string, string> } {
  const seen = new Set<string>(); const send: string[] = []; const show_diff: string[] = [];
  const states: Record<string, string> = {};
  for (const i of items) {
    states[i.id] = i.state;
    if (i.state === 'conflict') show_diff.push(i.id);
    if ((i.state === 'pending' || i.state === 'failed') && !seen.has(i.idempotency_key)) { seen.add(i.idempotency_key); send.push(i.id); }
  }
  return { send, show_diff, states };
}

/** PLC-139: stage/gate/milestone/progress/deviation/condition/exception/gap
 *  indicators; a portfolio report never mixes PLC versions in one row set. */
export const PLC_INDICATORS = ['stage', 'gate', 'milestone', 'progress', 'deviation', 'open_conditions', 'exceptions', 'gaps'] as const;
export function plcReportVersionProblems(rows: { plc_version_id: string }[]): string[] {
  return new Set(rows.map((r) => r.plc_version_id)).size > 1 ? ['plc_versions_mixed'] : [];
}

/** PLC-140: search/export/API/webhook under permission + sensitivity; the
 *  event catalogue carries no sensitive payload by default. */
export const PLC_EVENTS = ['created', 'submitted', 'approved', 'activated', 'stage_transition', 'gate_decision', 'milestone_verified', 'version_changed', 'permission_revoked'] as const;
export function plcExportAllowed(p: { permissions: string[]; sensitive: boolean }): boolean {
  return p.permissions.includes('plc.report.export') && (!p.sensitive || p.permissions.includes('plc.report.export_sensitive'));
}
export function plcWebhookPayload(event: (typeof PLC_EVENTS)[number], ids: { project_id: string; plc_version_id: string }): Record<string, string> {
  return { event, project_id: ids.project_id, plc_version_id: ids.plc_version_id };
}
