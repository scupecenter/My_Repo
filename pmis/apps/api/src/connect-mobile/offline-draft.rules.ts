/** Item 45: offline kinds are drafts only; sovereign operations are online only. */
export const OFFLINE_DRAFT_KINDS = [
  'qr_scan_draft', 'inspection_draft', 'readiness_draft', 'note_draft',
  'photo_draft', 'ticket_draft', 'progress_draft',
] as const;
export const ONLINE_ONLY_KINDS = [
  'approval_decide', 'role_change', 'security_setting_change', 'project_membership_change',
  'pac_accept', 'fac_accept', 'custody_transfer', 'retention_release', 'financial_approve',
  'ptw_lift', 'loto_remove', 'handover_accept',
] as const;
export function offlineKindClass(kind: string): 'draft' | 'online_only' | 'other' {
  if ((OFFLINE_DRAFT_KINDS as readonly string[]).includes(kind)) return 'draft';
  if ((ONLINE_ONLY_KINDS as readonly string[]).includes(kind)) return 'online_only';
  return 'other';
}
/** Server-first: a stale base version conflicts, never silently overwrites. */
export function offlineConflict(baseVersion: number | null, currentVersion: number | null): boolean {
  return baseVersion !== null && currentVersion !== null && baseVersion !== currentVersion;
}
