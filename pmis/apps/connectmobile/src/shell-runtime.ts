/**
 * Connect Mobile shell composition root.
 *
 * `createConnectMobileShellRuntime` is the single entry point a native shell
 * host calls with the live session, the resolved settings contract and the
 * user inputs it collected on the device. It turns those inputs into the
 * screen, queue, notification, attendance, portal, role and admin decisions
 * implemented by the package rule modules, so the host renders and executes
 * decisions instead of re-implementing the rules per platform.
 *
 * Honest scope: this module is pure and synchronous. It performs no I/O, no
 * network call, no device registration, no push delivery and no sync; it
 * returns decisions and ready-to-queue actions for the host to execute
 * through the existing server doors. It adds no endpoint and no second
 * store: queued actions keep the existing sync shapes. Optional input
 * sections that the host omits come back as `null` (or an empty list where
 * the rule module defines one), never as fabricated live data.
 *
 * The export is re-exported from the package index (`index.ts`) for the
 * native host. No in-repository host calls it yet, and none is faked here:
 * wiring the real Capacitor shell to this entry point is the host's
 * activation step, separate from these rules.
 */
import {
  applyDraftDiff, cachedReadBadge, captureVerdict, deepLinkGate,
  deviceSecurityVerdict, mobileApprovalDecision, mobileDraftSavePlan,
  mobileNotificationVerdict, offlineSyncPlan, operationsProgress,
  type CaptureInput, type DeviceSecuritySettings, type DraftDiffHunk,
  type MobileApprovalCard, type MobileDraft, type MobileNotificationInput,
  type OfflineQueueItem,
} from './ai-mobile.js';
import {
  ATTENDANCE_FIELD_LINK_LABELS, FIELD_LINK_DEFAULTS, buildClockInFieldAction,
  evaluateFieldLink, type FieldLinkConfig, type FieldLinkDraft,
} from './attendance-field-link.js';
import {
  ATTENDANCE_LABELS, attendanceNotifications, buildPunchAction, evaluatePunch,
  punchQueueable, punchSendOutcome, type AttendanceSiteRef, type GpsReading,
  type PunchKind, type ServerAttendanceConfig,
} from './attendance.js';
import { BEARER_WRITE_SCOPE, bearerWriteAllowed } from './bearer.js';
import { importDeviceRunSheet, type DeviceProfile } from './device-acceptance.js';
import { syncAllowedOn } from './offline.js';
import {
  holdPortalQueue, portalCanQueue, portalFlushDecision, portalRoute,
  type PortalFlushState, type PortalIdentity, type PortalSwitches,
} from './portal.js';
import {
  PUSH_REGISTER_PATH, PUSH_UNREGISTER_PATH, SYNC_ACTIONS_PATH, idsOnlyPayload,
  realtimeFor, shouldDeliver,
} from './push.js';
import {
  buildPushAlert, canDecideApproval, decideEnqueue, executivePulseVisible,
  flushableEntries, makeIdempotencyKey, pushContainsSensitiveContent,
  roleCompanionSettingsFromContract, shortList, validateCapture,
  type CaptureStamp, type MobileSession, type OfflineEntry, type PushAlert,
} from './role-companion.js';
import {
  connectMobileAccessAllowed, type ConnectMobileSettings,
} from './settings.js';
import {
  canRegisterDevice, homeScreenFor, idleLockAt, unlockMethods,
  type DeviceRegistration, type SessionState,
} from './shell.js';
import {
  mobileAdminGate, outOfScopeCoverage, validateMobileAdminLimits,
  type MobileAdminAction, type MobileAdminLimits,
} from './surf-admin.js';
import type { ConnectMobileAction } from './sync.js';

/**
 * Everything the host must supply for one composition pass. The first block
 * is always required (resolved settings, session state, role session, clock,
 * locale, registered devices, network and socket state); every later section
 * is optional and only evaluated when the host passes it, so a cold start
 * with no draft, capture, attendance punch or portal identity still returns
 * the complete shell, sync, push and bearer decisions.
 */
export interface ConnectMobileShellInput {
  settings: ConnectMobileSettings;
  sessionState: SessionState;
  mobileSession: MobileSession;
  now: string;
  locale: 'ar' | 'en';
  lastActiveAt: string;
  existingDevices: readonly DeviceRegistration[];
  network: 'wifi' | 'cellular' | 'none';
  socketUp: boolean;
  localHourMinute: string;
  quietFrom?: string | null;
  quietTo?: string | null;
  draft?: { original: string; hunks: DraftDiffHunk[]; acceptedHunkIds: string[]; record: MobileDraft };
  capture?: CaptureInput;
  approval?: { card: MobileApprovalCard; decision: 'approve' | 'reject'; hasPermission: boolean };
  operations?: {
    tasks: Array<{ taskId: string; status: 'done' | 'late' | 'blocked' | 'pending' }>;
    stopRequested: boolean;
  };
  offlineQueue?: OfflineQueueItem[];
  serverVersions?: Record<string, string>;
  cachedRead?: { fetchedAt: string; staleAfterMinutes: number };
  notification?: MobileNotificationInput;
  deviceSecurity?: {
    settings: DeviceSecuritySettings;
    idleMinutes: number;
    biometricPassed: boolean;
    reauthenticated: boolean;
  };
  deepLink?: { route: string; requiredPermission: string; userPermissions: string[]; authenticated: boolean };
  fieldLink?: {
    config?: Partial<FieldLinkConfig>;
    draft: FieldLinkDraft & { latitude: number; longitude: number; accuracyM: number; reason?: string; capturedAt: string };
    actionId: string;
    linkActionId: string;
  };
  attendance?: {
    server: ServerAttendanceConfig | null;
    kind: PunchKind;
    site: AttendanceSiteRef | null;
    reading: GpsReading;
    reason?: string;
    actionId: string;
    sendStatus?: number;
    sendReason?: string;
    notificationEvent: 'off_site_pending' | 'decision';
  };
  bearerWrite?: { method: string; path: string };
  deviceRunSheetCsv?: string;
  devices?: DeviceProfile[];
  portal?: {
    identity: PortalIdentity | null;
    switches: PortalSwitches;
    queueKind: string;
    flush: Omit<PortalFlushState, 'switches' | 'identity' | 'today'>;
    queuedActions: ConnectMobileAction[];
  };
  pushPayload?: Record<string, unknown>;
  role?: {
    maxListItems?: number;
    listItems: readonly unknown[];
    captureStamp: CaptureStamp;
    recordCompanyId: string;
    deviceId: string;
    recordId: string;
    action: string;
    clientSeq: number;
    queue: readonly OfflineEntry[];
    entry: OfflineEntry;
    alertKind: PushAlert['kind'];
    approvalAction: string;
    stepUpVerified: boolean;
  };
  admin?: {
    action: MobileAdminAction;
    userPermissions: string[];
    confirmed: boolean;
    targetIsOwnActiveDevice?: boolean;
    reauthenticated?: boolean;
    limits: MobileAdminLimits;
    surfaces: string[];
  };
}

/**
 * Compose every shell decision from the live inputs supplied by the device.
 *
 * The result groups decisions by concern (`shell`, `ai`, `fieldLink`,
 * `attendance`, `bearer`, `deviceAcceptance`, `sync`, `portal`, `push`,
 * `role`, `admin`) plus the top-level `accessAllowed` gate. A queued action
 * is only present when its rule evaluation allowed it; a refused or absent
 * evaluation yields `null`, so the host can never enqueue work the rules
 * rejected. Settings gates are read, never widened: a disabled app or an
 * active kill switch is reported in the decisions themselves.
 */
export function createConnectMobileShellRuntime(input: ConnectMobileShellInput) {
  const { settings, locale } = input;
  const roleSettings = roleCompanionSettingsFromContract(
    settings.interfaces,
    input.role?.maxListItems,
  );
  const fieldLinkConfig: FieldLinkConfig = {
    ...FIELD_LINK_DEFAULTS,
    ...(input.fieldLink?.config ?? {}),
  };
  const fieldLinkEvaluation = input.fieldLink
    ? evaluateFieldLink(fieldLinkConfig, input.fieldLink.draft)
    : null;
  const attendanceEvaluation = input.attendance
    ? evaluatePunch(
        settings,
        input.attendance.server,
        input.attendance.kind,
        input.attendance.site,
        input.attendance.reading,
        input.attendance.reason,
      )
    : null;
  const portalFlush = input.portal
    ? portalFlushDecision({
        ...input.portal.flush,
        switches: input.portal.switches,
        identity: input.portal.identity,
        today: input.now.slice(0, 10),
      })
    : null;
  const pushAlert = input.role
    ? buildPushAlert(input.role.alertKind, input.role.recordId)
    : null;

  return {
    accessAllowed: connectMobileAccessAllowed(settings),
    shell: {
      homeScreen: homeScreenFor(input.sessionState, settings),
      canRegisterDevice: canRegisterDevice(settings, input.existingDevices),
      unlockMethods: unlockMethods(settings),
      idleLockAt: idleLockAt(settings, input.lastActiveAt),
    },
    ai: {
      draftDiff: input.draft
        ? applyDraftDiff(input.draft.original, input.draft.hunks, input.draft.acceptedHunkIds)
        : null,
      draftSavePlan: input.draft ? mobileDraftSavePlan(input.draft.record) : null,
      capture: input.capture ? captureVerdict(input.capture) : null,
      approval: input.approval
        ? mobileApprovalDecision({ ...input.approval, now: input.now })
        : null,
      operations: input.operations
        ? operationsProgress(input.operations.tasks, input.operations.stopRequested)
        : null,
      offlineSync: offlineSyncPlan(input.offlineQueue ?? [], input.serverVersions ?? {}),
      cachedRead: input.cachedRead
        ? cachedReadBadge(input.cachedRead.fetchedAt, input.now, input.cachedRead.staleAfterMinutes)
        : null,
      notification: input.notification ? mobileNotificationVerdict(input.notification) : null,
      deviceSecurity: input.deviceSecurity ? deviceSecurityVerdict(input.deviceSecurity) : null,
      deepLink: input.deepLink ? deepLinkGate(input.deepLink) : null,
    },
    fieldLink: {
      defaults: FIELD_LINK_DEFAULTS,
      config: fieldLinkConfig,
      labels: ATTENDANCE_FIELD_LINK_LABELS[locale],
      evaluation: fieldLinkEvaluation,
      queuedAction: input.fieldLink && fieldLinkEvaluation?.allowed
        ? buildClockInFieldAction(
            input.fieldLink.draft,
            input.fieldLink.actionId,
            input.fieldLink.linkActionId,
          )
        : null,
    },
    attendance: {
      labels: ATTENDANCE_LABELS[locale],
      evaluation: attendanceEvaluation,
      queuedAction: input.attendance && attendanceEvaluation?.allowed
        ? buildPunchAction(
            {
              kind: input.attendance.kind,
              site: input.attendance.site,
              reading: input.attendance.reading,
              reason: input.attendance.reason,
              evaluation: attendanceEvaluation,
            },
            input.attendance.actionId,
          )
        : null,
      queueable: input.attendance
        ? punchQueueable(settings, input.attendance.reading.capturedAt, input.now)
        : null,
      sendOutcome: input.attendance?.sendStatus === undefined
        ? null
        : punchSendOutcome(input.attendance.sendStatus, input.attendance.sendReason),
      notifications: input.attendance
        ? attendanceNotifications(settings, input.attendance.notificationEvent)
        : [],
    },
    bearer: {
      scope: BEARER_WRITE_SCOPE,
      write: input.bearerWrite
        ? bearerWriteAllowed(settings, input.bearerWrite.method, input.bearerWrite.path)
        : null,
      sync: bearerWriteAllowed(settings, 'POST', SYNC_ACTIONS_PATH),
      pushRegister: bearerWriteAllowed(settings, 'POST', PUSH_REGISTER_PATH),
      pushUnregister: bearerWriteAllowed(settings, 'POST', PUSH_UNREGISTER_PATH),
    },
    deviceAcceptance: input.deviceRunSheetCsv === undefined
      ? null
      : importDeviceRunSheet(input.deviceRunSheetCsv, input.devices),
    sync: {
      allowedOnNetwork: syncAllowedOn(settings, input.network),
      actionsPath: SYNC_ACTIONS_PATH,
    },
    portal: input.portal ? {
      route: portalRoute(input.portal.identity),
      canQueue: portalCanQueue(input.portal.queueKind, input.portal.switches),
      flush: portalFlush,
      heldQueue: portalFlush && !portalFlush.allowed
        ? holdPortalQueue(input.portal.queuedActions, portalFlush.reason)
        : input.portal.queuedActions,
    } : null,
    push: {
      registerPath: PUSH_REGISTER_PATH,
      unregisterPath: PUSH_UNREGISTER_PATH,
      payload: input.pushPayload ? idsOnlyPayload(input.pushPayload) : null,
      deliverNow: shouldDeliver(settings, input.localHourMinute, input.quietFrom, input.quietTo),
      realtime: realtimeFor(settings, input.socketUp),
    },
    role: input.role ? {
      settings: roleSettings,
      shortList: shortList(input.role.listItems, roleSettings),
      captureValid: validateCapture(
        input.mobileSession,
        input.role.captureStamp,
        input.role.recordCompanyId,
      ),
      idempotencyKey: makeIdempotencyKey(
        input.role.deviceId,
        input.role.recordId,
        input.role.action,
        input.role.clientSeq,
      ),
      enqueue: decideEnqueue(input.mobileSession, roleSettings, input.role.queue, input.role.entry),
      flushable: flushableEntries(input.mobileSession, input.role.queue),
      pushAlert,
      pushAlertSensitive: pushContainsSensitiveContent(pushAlert),
      executivePulseVisible: executivePulseVisible(input.mobileSession, roleSettings),
      canDecideApproval: canDecideApproval({
        session: input.mobileSession,
        settings: roleSettings,
        action: input.role.approvalAction,
        stepUpVerified: input.role.stepUpVerified,
      }),
    } : { settings: roleSettings },
    admin: input.admin ? {
      gate: mobileAdminGate(input.admin),
      limits: validateMobileAdminLimits(input.admin.limits),
      outOfScope: outOfScopeCoverage(input.admin.surfaces),
    } : null,
  };
}
