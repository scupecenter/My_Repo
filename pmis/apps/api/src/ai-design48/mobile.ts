/**
 * AI design-only completion slice (Connect Mobile full surface):
 * MOB-02, MOB-04, MOB-09, MOB-10, MOB-11, MOB-16, MOB-18, SURF-09.
 * Pure contract logic for the mobile client; device APIs stay in the client.
 */
export const MOBILE_PERMISSIONS = [
  'ai.mobile.write', 'ai.mobile.capture', 'ai.mobile.automation', 'ai.mobile.ops', 'ai.mobile.admin',
] as const;

// MOB-02 mobile writing: create/edit/summarise/translate always as a reviewable diff.
export interface TextDiff { before: string; after: string; addedLines: string[]; removedLines: string[] }
export function textDiff(before: string, after: string): TextDiff {
  const b = before.split('\n'); const a = after.split('\n');
  return { before, after, addedLines: a.filter((l) => !b.includes(l)), removedLines: b.filter((l) => !a.includes(l)) };
}
export type MobileWriteKind = 'create' | 'edit' | 'summarise' | 'translate';
export function mobileWriteProposal(kind: MobileWriteKind, source: string, proposed: string): { kind: MobileWriteKind; diff: TextDiff; requiresApproval: true } {
  return { kind, diff: textDiff(source, proposed), requiresApproval: true };
}
// MOB-04 mobile photo/document capture: QC + OCR extraction proposal.
export function mobileCaptureReview(input: { hash: string; priorHashes: string[]; ocrConfidence: number; extracted: Record<string, string> }): { issues: string[]; extraction: Record<string, string>; requiresReview: boolean } {
  const issues: string[] = [];
  if (input.priorHashes.includes(input.hash)) issues.push('duplicate-photo');
  if (input.ocrConfidence < 0.85) issues.push('low-ocr-confidence');
  return { issues, extraction: input.extracted, requiresReview: issues.length > 0 };
}
// MOB-09/MOB-10 mobile automation + ops manager, approval-gated.
export interface MobileAutomation { id: string; name: string; mode: 'simulate' | 'approve-each' | 'automatic-bounded'; enabled: boolean }
export function mobileAutomationAction(auto: MobileAutomation, action: 'simulate' | 'enable' | 'disable', approved: boolean): { allowed: boolean; reason: string } {
  if (action === 'enable' && auto.mode === 'automatic-bounded' && !approved) {
    return { allowed: false, reason: 'enabling automatic mode on mobile requires approval' };
  }
  return { allowed: true, reason: `${action} allowed for ${auto.id}` };
}
export function mobileOpsRequest(goal: string, planTasks: string[]): { goal: string; tasks: string[]; state: 'awaiting-plan-approval' } {
  if (!goal.trim() || !planTasks.length) throw new Error('goal and plan tasks required');
  return { goal, tasks: planTasks, state: 'awaiting-plan-approval' };
}
// MOB-11 offline: as-of labelled reads, drafts queued, safe sync with conflict review.
export interface OfflineDraft { id: string; payload: Record<string, unknown>; baseVersion: number; queuedAt: string }
export function offlineReadLabel(fetchedAtIso: string, nowIso: string): { label: string; stale: boolean } {
  const ageMin = Math.round((new Date(nowIso).getTime() - new Date(fetchedAtIso).getTime()) / 60000);
  return { label: `as of ${fetchedAtIso}`, stale: ageMin > 60 };
}
export function offlineSync(drafts: OfflineDraft[], serverVersions: Record<string, number>): { push: string[]; conflictReview: string[] } {
  const push: string[] = []; const conflictReview: string[] = [];
  for (const d of drafts) {
    if ((serverVersions[d.id] ?? d.baseVersion) === d.baseVersion) push.push(d.id);
    else conflictReview.push(d.id);
  }
  return { push, conflictReview };
}
// MOB-16 device/session security: app lock/biometric by setting, expired session re-auth.
export interface MobileSecuritySettings { appLock: boolean; biometric: boolean; sessionMinutes: number }
export const MOBILE_SECURITY_DEFAULTS: MobileSecuritySettings = { appLock: true, biometric: true, sessionMinutes: 480 };
export function sessionState(lastAuthIso: string, nowIso: string, settings = MOBILE_SECURITY_DEFAULTS): 'active' | 'locked' | 'expired-reauth' {
  const ageMin = (new Date(nowIso).getTime() - new Date(lastAuthIso).getTime()) / 60000;
  if (ageMin > settings.sessionMinutes) return 'expired-reauth';
  if (settings.appLock && ageMin > 15) return 'locked';
  return 'active';
}
// MOB-18 real-device acceptance matrix (documented, executed on reference devices).
export const DEVICE_ACCEPTANCE_MATRIX = {
  android: ['reference-low-end', 'reference-flagship'],
  ios: ['reference-iphone'],
  checks: ['rtl-arabic', 'slow-network-3g', 'offline-queue', 'biometric-lock', 'push-approval', 'photo-qc', 'voice-ar-en'],
  evidence: 'record device, OS, app build, result and screenshot per check; no emulator-only pass',
} as const;
export function deviceAcceptanceComplete(results: Array<{ check: string; passed: boolean; realDevice: boolean }>): boolean {
  return DEVICE_ACCEPTANCE_MATRIX.checks.every((c) => results.some((r) => r.check === c && r.passed && r.realDevice));
}
// SURF-09 Connect Mobile admin surface contract.
export const MOBILE_ADMIN_SURFACE = {
  sections: ['devices', 'sessions', 'offline-queue', 'remote-wipe', 'permissions'],
  operations: ['list-devices', 'revoke-session', 'inspect-offline-queue', 'request-wipe-with-approval', 'edit-permissions'],
  guards: ['admin permission required', 'wipe requires second approval', 'every action audit-logged'],
} as const;
export function adminActionAllowed(action: string, permissions: string[], secondApproval: boolean): boolean {
  if (!permissions.includes('ai.mobile.admin')) return false;
  if (action === 'request-wipe-with-approval') return secondApproval;
  return (MOBILE_ADMIN_SURFACE.operations as readonly string[]).includes(action);
}
