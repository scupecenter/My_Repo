/**
 * MOB-02 / MOB-04 / MOB-09 / MOB-10 / MOB-11 / MOB-13 / MOB-16 —
 * Connect Mobile AI surface rules.
 *
 * Pure policy code shared by the mobile client; the server re-checks every
 * rule. Writing, capture, automation/operations approvals, offline sync,
 * notifications and device security follow the same contracts as web —
 * the phone is a full surface, not a reduced one.
 */

// ---------------------------------------------------------------- MOB-02
export interface MobileDraft {
  draftId: string;
  kind: 'create' | 'edit' | 'summarise' | 'translate';
  text: string;
  /** Drafts auto-save locally, encrypted, until sync (MOB-02/MOB-11). */
  storage: 'local_encrypted';
  synced: boolean;
  templateId?: string;
  toneProfileId?: string;
  glossaryVersion?: number;
}

export interface DraftDiffHunk {
  hunkId: string;
  before: string;
  after: string;
}

/** MOB-02: partial acceptance of a writing Diff, hunk by hunk. */
export function applyDraftDiff(
  original: string,
  hunks: DraftDiffHunk[],
  acceptedHunkIds: string[],
): { text: string; applied: string[]; rejected: string[] } {
  let text = original;
  const applied: string[] = [];
  const rejected: string[] = [];
  for (const h of hunks) {
    if (acceptedHunkIds.includes(h.hunkId) && text.includes(h.before)) {
      text = text.replace(h.before, h.after);
      applied.push(h.hunkId);
    } else {
      rejected.push(h.hunkId);
    }
  }
  return { text, applied, rejected };
}

export function mobileDraftSavePlan(draft: MobileDraft): {
  saveLocallyEncrypted: true;
  queueForSync: boolean;
  loseOnAppClose: false;
} {
  return { saveLocallyEncrypted: true, queueForSync: !draft.synced, loseOnAppClose: false };
}

// ---------------------------------------------------------------- MOB-04
export interface CaptureInput {
  kind: 'photo' | 'document';
  sizeBytes: number;
  mimeType: string;
  gps?: { lat: number; lng: number };
  capturedAt: string;
  taskLocation?: { lat: number; lng: number };
  taskWindow?: { from: string; to: string };
  /** Perceptual hash of an earlier capture, when it duplicates one. */
  duplicateOfId?: string;
  maxUploadBytes: number;
}

export interface CaptureVerdict {
  acceptedForUpload: boolean;
  /** QC findings are review flags, never a silent rejection of evidence. */
  reviewFlags: Array<'duplicate_photo' | 'location_mismatch' | 'time_outside_task' | 'missing_gps'>;
  blockers: Array<'file_too_large' | 'unsupported_type'>;
  /** Nothing becomes an official QC note/commitment before human approval. */
  officialBeforeHumanApproval: false;
  ocrRequiresCitation: true;
}

const SUPPORTED_CAPTURE_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf',
]);

function distanceMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(h));
}

/** MOB-04: capture QC (duplicate, GPS/time vs task) + pre-upload file check. */
export function captureVerdict(input: CaptureInput, locationToleranceMeters = 250): CaptureVerdict {
  const blockers: CaptureVerdict['blockers'] = [];
  if (input.sizeBytes > input.maxUploadBytes) blockers.push('file_too_large');
  if (!SUPPORTED_CAPTURE_TYPES.has(input.mimeType)) blockers.push('unsupported_type');
  const reviewFlags: CaptureVerdict['reviewFlags'] = [];
  if (input.duplicateOfId) reviewFlags.push('duplicate_photo');
  if (input.kind === 'photo' && !input.gps) reviewFlags.push('missing_gps');
  if (input.gps && input.taskLocation && distanceMeters(input.gps, input.taskLocation) > locationToleranceMeters) {
    reviewFlags.push('location_mismatch');
  }
  if (input.taskWindow && (input.capturedAt < input.taskWindow.from || input.capturedAt > input.taskWindow.to)) {
    reviewFlags.push('time_outside_task');
  }
  return {
    acceptedForUpload: blockers.length === 0,
    reviewFlags,
    blockers,
    officialBeforeHumanApproval: false,
    ocrRequiresCitation: true,
  };
}

// ---------------------------------------------------------- MOB-09/MOB-10
export interface MobileApprovalCard {
  kind: 'automation' | 'operations_plan' | 'data_edit';
  title: string;
  /** Full Diff/impact before any high-impact execution. */
  diffSummary: string;
  affectedRecords: number;
  expiresAt: string;
}

export type MobileApprovalDecision =
  | { execute: true }
  | { execute: false; reason: 'rejected' | 'expired' | 'incomplete_card' | 'no_permission' };

/**
 * MOB-09/MOB-10: automation and operations-manager approvals on mobile.
 * A card without full impact cannot execute; rejection or expiry never
 * executes; complex automation authoring hands off to web with the
 * session preserved (see operationsHandoff).
 */
export function mobileApprovalDecision(input: {
  card: MobileApprovalCard;
  decision: 'approve' | 'reject';
  now: string;
  hasPermission: boolean;
}): MobileApprovalDecision {
  if (!input.card.diffSummary.trim() || input.card.affectedRecords < 0) {
    return { execute: false, reason: 'incomplete_card' };
  }
  if (!input.hasPermission) return { execute: false, reason: 'no_permission' };
  if (input.now > input.card.expiresAt) return { execute: false, reason: 'expired' };
  if (input.decision === 'reject') return { execute: false, reason: 'rejected' };
  return { execute: true };
}

export function operationsHandoff(input: { complexity: 'simple' | 'complex'; sessionId: string }): {
  surface: 'mobile' | 'web';
  sessionPreserved: true;
  sessionId: string;
} {
  return {
    surface: input.complexity === 'complex' ? 'web' : 'mobile',
    sessionPreserved: true,
    sessionId: input.sessionId,
  };
}

export interface OperationsProgress {
  done: number;
  late: number;
  blocked: number;
  /** Every status is cited to its records; nothing is asserted bare. */
  citationsRequired: true;
  stopReport: { executed: string[]; notExecuted: string[] } | null;
}

export function operationsProgress(
  tasks: Array<{ taskId: string; status: 'done' | 'late' | 'blocked' | 'pending' }>,
  stopRequested: boolean,
): OperationsProgress {
  return {
    done: tasks.filter((t) => t.status === 'done').length,
    late: tasks.filter((t) => t.status === 'late').length,
    blocked: tasks.filter((t) => t.status === 'blocked').length,
    citationsRequired: true,
    stopReport: stopRequested
      ? {
          executed: tasks.filter((t) => t.status === 'done').map((t) => t.taskId),
          notExecuted: tasks.filter((t) => t.status !== 'done').map((t) => t.taskId),
        }
      : null,
  };
}

// ---------------------------------------------------------------- MOB-11
export interface OfflineQueueItem {
  itemId: string;
  kind: 'draft' | 'note' | 'photo' | 'recording' | 'record_edit';
  priority: number;
  createdAt: string;
  /** Version the item was based on, for conflict detection on reconnect. */
  baseVersion?: string;
  encryptedAtRest: true;
}

export interface SyncPlan {
  order: string[];
  conflicts: Array<{ itemId: string; baseVersion: string; serverVersion: string; resolution: 'manual_review' }>;
  /** A conflict is shown, never silently overwritten. */
  silentOverwrite: false;
  report: { willSync: number; heldForReview: number };
}

/** MOB-11: ordered, prioritised sync with version-conflict detection. */
export function offlineSyncPlan(
  queue: OfflineQueueItem[],
  serverVersions: Record<string, string>,
): SyncPlan {
  const sorted = [...queue].sort(
    (a, b) => b.priority - a.priority || a.createdAt.localeCompare(b.createdAt),
  );
  const conflicts: SyncPlan['conflicts'] = [];
  const order: string[] = [];
  for (const item of sorted) {
    const serverVersion = serverVersions[item.itemId];
    if (item.baseVersion && serverVersion && serverVersion !== item.baseVersion) {
      conflicts.push({ itemId: item.itemId, baseVersion: item.baseVersion, serverVersion, resolution: 'manual_review' });
    } else {
      order.push(item.itemId);
    }
  }
  return {
    order,
    conflicts,
    silentOverwrite: false,
    report: { willSync: order.length, heldForReview: conflicts.length },
  };
}

export function cachedReadBadge(fetchedAt: string, now: string, staleAfterMinutes: number): {
  asOf: string;
  stale: boolean;
  labelAr: string;
} {
  const ageMinutes = (Date.parse(now) - Date.parse(fetchedAt)) / 60000;
  const stale = ageMinutes > staleAfterMinutes;
  return {
    asOf: fetchedAt,
    stale,
    labelAr: stale ? `بيانات محفوظة كما في ${fetchedAt} — قد تكون قديمة` : `كما في ${fetchedAt}`,
  };
}

// ---------------------------------------------------------------- MOB-13
export interface MobileNotificationInput {
  kind: 'result' | 'approval' | 'qc_alert' | 'automation_alert';
  title: string;
  body: string;
  sensitive: boolean;
  contextRoute: string;
  nowHour: number;
  quietHours: { fromHour: number; toHour: number } | null;
  groupKey: string;
}

export interface MobileNotificationVerdict {
  deliver: 'now' | 'deferred_quiet_hours';
  /** Lock-screen text never carries sensitive content by default. */
  lockScreenTitle: string;
  lockScreenBody: string;
  openRoute: string;
  groupKey: string;
}

function inQuietHours(hour: number, q: { fromHour: number; toHour: number }): boolean {
  return q.fromHour <= q.toHour ? hour >= q.fromHour && hour < q.toHour : hour >= q.fromHour || hour < q.toHour;
}

/** MOB-13: unified-centre notifications, grouping, quiet hours, privacy. */
export function mobileNotificationVerdict(input: MobileNotificationInput): MobileNotificationVerdict {
  const quiet = input.quietHours !== null && inQuietHours(input.nowHour, input.quietHours);
  return {
    deliver: quiet && input.kind !== 'approval' ? 'deferred_quiet_hours' : 'now',
    lockScreenTitle: input.sensitive ? 'إشعار جديد' : input.title,
    lockScreenBody: input.sensitive ? 'افتح التطبيق لعرض التفاصيل' : input.body,
    openRoute: input.contextRoute,
    groupKey: input.groupKey,
  };
}

// ---------------------------------------------------------------- MOB-16
export interface DeviceSecuritySettings {
  appLockEnabled: boolean;
  biometricUnlock: boolean;
  sessionIdleLockMinutes: number;
  reauthForImpactfulActions: boolean;
}

export interface DeviceSecurityVerdict {
  locked: boolean;
  reason?: 'app_lock' | 'session_expired';
  impactfulActionAllowed: boolean;
  secretsInLocalStorage: false;
}

/** MOB-16: app lock/biometric, session expiry, re-auth for impactful acts. */
export function deviceSecurityVerdict(input: {
  settings: DeviceSecuritySettings;
  idleMinutes: number;
  biometricPassed: boolean;
  reauthenticated: boolean;
}): DeviceSecurityVerdict {
  const sessionExpired = input.idleMinutes >= input.settings.sessionIdleLockMinutes;
  const locked = sessionExpired || (input.settings.appLockEnabled && input.settings.biometricUnlock && !input.biometricPassed);
  return {
    locked,
    reason: sessionExpired ? 'session_expired' : locked ? 'app_lock' : undefined,
    impactfulActionAllowed:
      !locked && (!input.settings.reauthForImpactfulActions || input.reauthenticated),
    secretsInLocalStorage: false,
  };
}

/** MOB-16: a deep link opens its context only after a permission check. */
export function deepLinkGate(input: {
  route: string;
  requiredPermission: string;
  userPermissions: string[];
  authenticated: boolean;
}): { open: boolean; reason?: 'not_authenticated' | 'no_permission' } {
  if (!input.authenticated) return { open: false, reason: 'not_authenticated' };
  if (!input.userPermissions.includes(input.requiredPermission)) {
    return { open: false, reason: 'no_permission' };
  }
  return { open: true };
}

// ------------------------------------------------- packages 13/38/43 surface
/**
 * The mobile AI surface is the same one engine as web (Settings > AI is the
 * only provider catalogue and sealed-secret surface; the phone never holds a
 * provider key). Ask and speech run through the server doors below with
 * ai.view, the Ask scopes/ceilings, hard can_execute=false and human
 * approval for any write; transcription can save to a meeting (with
 * all-participants consent) or a voice note through their owning doors.
 */
export const MOBILE_AI_SURFACE = {
  ask: { method: 'POST', path: '/ai/ask', permission: 'ai.view', canExecute: false, humanApprovalRequired: true },
  transcribe: {
    method: 'POST', path: '/settings/ai/speech/transcribe', permission: 'ai.view',
    feature: 'speech', defaultOff: true, saveTargets: ['meeting_id', 'voice_note_id'],
    meetingConsentField: 'consent_all_participants',
  },
  synthesize: { method: 'POST', path: '/settings/ai/speech/synthesize', permission: 'ai.view', feature: 'speech', defaultOff: true },
  translate: { method: 'POST', path: '/settings/ai/translate', permission: 'ai.view', feature: 'live_translation', defaultOff: true },
  providerSettings: { surface: 'settings_ai', catalogue: 'server_provider_presets', secretsOnDevice: false },
  summary: { method: 'GET', path: '/settings/ai/mobile-summary', permission: 'ai.view', secretsOnDevice: false },
} as const;

export function mobileSpeechSavePlan(input: {
  meetingId?: string; voiceNoteId?: string; consentAllParticipants?: boolean;
}): { save: boolean; reason?: 'consent_required' } {
  if (input.meetingId && !input.consentAllParticipants) return { save: false, reason: 'consent_required' };
  return { save: Boolean(input.meetingId || input.voiceNoteId) };
}

/** The mobile-summary reply as the phone renders it: state and key
 * presence only; a secret value in the reply is dropped, never shown. */
export function mobileAiSummaryView(input: {
  access?: unknown; enabled?: unknown; provider?: unknown;
  features?: Record<string, unknown>; has_key?: { local?: unknown; external?: unknown };
}): { access: string; enabled: boolean; provider: 'local' | 'external';
     featuresOn: string[]; hasKey: { local: boolean; external: boolean } } {
  return {
    access: typeof input.access === 'string' ? input.access : 'off',
    enabled: input.enabled === true,
    provider: input.provider === 'external' ? 'external' : 'local',
    featuresOn: Object.entries(input.features ?? {})
      .filter(([, v]) => v === true).map(([k]) => k).sort(),
    hasKey: { local: input.has_key?.local === true, external: input.has_key?.external === true },
  };
}
