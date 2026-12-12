import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { StepUpService } from '../auth/step-up.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { mapDbError } from '../common/db-errors';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

// Connect Mobile (migration 9732, contract 0.15.9732): the full settings contract of the Connect Mobile module,
// behind mobile.features (off by default), edited from the one Settings > Connect > Mobile screen. Capacitor is
// the one native wrapper (Android APK/AAB, iOS IPA, bundle id app.sham.connect). The stored value carries the
// mirror keys the manifest/install doors read (enabled, install_prompt, android_capacitor, ios_capacitor) plus
// the whole contract under `settings`; the writer keeps them in step and audits before/after. External channels,
// location tracking and the bearer-token write scope are off by default. Locked invariants (wrapper, approvals
// online-only, push payloads IDs-only, central notifications unit topics, iOS IPA) are literals here, so a save
// cannot weaken them. Unknown keys are refused, never silently dropped.

const settingsContract = z.object({
  enabled: z.boolean(),
  killSwitch: z.boolean(),
  installPrompt: z.boolean(),
  distribution: z.object({
    wrapper: z.literal('capacitor'),
    androidCapacitor: z.boolean(),
    iosCapacitor: z.boolean(),
    androidCardKey: z.string().trim().min(1).max(200),
    iosCardKey: z.string().trim().min(1).max(200),
    androidPackageTypes: z.array(z.enum(['apk', 'aab'])).min(1),
    iosPackageTypes: z.tuple([z.literal('ipa')]),
    bundleId: z.string().trim().min(1).max(200),
    directDownloadEnabled: z.boolean(),
    mdmEnabled: z.boolean(),
    updateChannel: z.enum(['stable', 'beta']),
  }).strict(),
  auth: z.object({
    biometricRequired: z.boolean(),
    twoFactorRequired: z.boolean(),
    pinFallbackAllowed: z.boolean(),
    maxDevicesPerUser: z.number().int().min(1).max(10),
    sessionIdleLockMinutes: z.number().int().min(1).max(240),
    deviceAttestationRequired: z.boolean(),
    jailbreakResponse: z.enum(['block', 'warn', 'allow']),
  }).strict(),
  offline: z.object({
    enabled: z.boolean(),
    briefcaseHorizonDays: z.number().int().min(1).max(90),
    attachmentPolicy: z.enum(['none', 'thumbnails', 'full']),
    maxBriefcaseMb: z.number().int().min(16).max(4096),
    wifiOnlySync: z.boolean(),
    approvalsOnlineOnly: z.literal(true),
  }).strict(),
  connect: z.object({
    chatEnabled: z.boolean(),
    channelsEnabled: z.boolean(),
    voiceNotesEnabled: z.boolean(),
    callsEnabled: z.boolean(),
    videoCallsEnabled: z.boolean(),
    meetingsEnabled: z.boolean(),
    screenShareEnabled: z.boolean(),
    presenceEnabled: z.boolean(),
    readReceiptsEnabled: z.boolean(),
    calendarEnabled: z.boolean(),
    emailInEnabled: z.boolean(),
    emailOutEnabled: z.boolean(),
    whatsappEnabled: z.boolean(),
    smsEnabled: z.boolean(),
    telegramEnabled: z.boolean(),
    callRecordingEnabled: z.boolean(),
    messageEditWindowMinutes: z.number().int().min(0).max(1440),
  }).strict(),
  employee: z.object({
    tasksEnabled: z.boolean(),
    taskCreateEnabled: z.boolean(),
    approvalsEnabled: z.boolean(),
    notificationsInboxEnabled: z.boolean(),
    calendarEnabled: z.boolean(),
    announcementsEnabled: z.boolean(),
    documentsEnabled: z.boolean(),
    documentUploadEnabled: z.boolean(),
    searchEnabled: z.boolean(),
    dashboardEnabled: z.boolean(),
    myDayEnabled: z.boolean(),
    delegationsEnabled: z.boolean(),
    absenceRequestsEnabled: z.boolean(),
    dailyPlanEnabled: z.boolean(),
    issuesEnabled: z.boolean(),
    fieldFormsEnabled: z.boolean(),
    sitesEnabled: z.boolean(),
    registersEnabled: z.boolean(),
    knowledgeEnabled: z.boolean(),
    weatherEnabled: z.boolean(),
  }).strict(),
  notifications: z.object({
    pushEnabled: z.boolean(),
    pushPayloadIdsOnly: z.literal(true),
    centralUnitTopics: z.literal(true),
    quietHoursEnabled: z.boolean(),
    dndEscalationBypass: z.boolean(),
  }).strict(),
  capture: z.object({
    gpsStampRequired: z.boolean(),
    inAppCameraRequiredForProof: z.boolean(),
    photoMaxMb: z.number().int().min(1).max(100),
    signatureRequired: z.boolean(),
  }).strict(),
  location: z.object({
    trackingMode: z.enum(['off', 'check_in', 'shift', 'live']),
    geofenceEnabled: z.boolean(),
    retentionDays: z.number().int().min(1).max(3650),
  }).strict(),
  accessibility: z.object({
    arabicEnabled: z.boolean(),
    englishEnabled: z.boolean(),
    rtlEnabled: z.boolean(),
    darkModeEnabled: z.boolean(),
    fontScaleMaxPercent: z.number().int().min(100).max(300),
  }).strict(),
  lifecycle: z.object({
    minAppVersion: z.string().trim().min(1).max(200),
    forcedUpgrade: z.boolean(),
    maintenanceMode: z.boolean(),
  }).strict(),
  bearer: z.object({
    writeScopeEnabled: z.boolean(),
  }).strict(),
  attendance: z.object({
    enabled: z.boolean(),
    clockInEnabled: z.boolean(),
    clockOutEnabled: z.boolean(),
    geofenceCheckEnabled: z.boolean(),
    radiusM: z.number().int().min(5).max(5000),
    perSiteRadiusEnabled: z.boolean(),
    accuracyThresholdM: z.number().int().min(5).max(1000),
    offSiteClockEnabled: z.boolean(),
    offSiteReasonRequired: z.boolean(),
    offSiteApprovalRequired: z.boolean(),
    offlineQueueEnabled: z.boolean(),
    maxOfflineQueueAgeHours: z.number().int().min(1).max(720),
    syncOnReconnect: z.boolean(),
    notificationsEnabled: z.boolean(),
    notifyApproverOnOffSite: z.boolean(),
    notifyEmployeeOnDecision: z.boolean(),
    centralUnitTopics: z.literal(true),
    auditTrailEnabled: z.literal(true),
    readPermissionKey: z.literal('attendance.read'),
    managePermissionKey: z.literal('admin.settings'),
    historyEnabled: z.boolean(),
  }).strict(),
}).strict();

const featuresBody = z.object({
  reason: z.string().trim().min(3).max(500),
  value: z.object({
    enabled: z.boolean().optional(),
    install_prompt: z.boolean().optional(),
    android_capacitor: z.boolean().optional(),
    ios_capacitor: z.boolean().optional(),
    settings: settingsContract.optional(),
  }).strict(),
}).strict();

@Injectable()
export class ConnectMobileService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService) {}

  async featuresState(): Promise<Record<string, unknown>> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>`SELECT mobile_features_state() AS r`;
      return rows[0]!.r;
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  async setFeatures(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(featuresBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    // The contract is the single source: mirror keys are derived from it when it is sent.
    const value = b.value.settings
      ? {
          ...b.value,
          enabled: b.value.settings.enabled,
          install_prompt: b.value.settings.installPrompt,
          android_capacitor: b.value.settings.distribution.androidCapacitor,
          ios_capacitor: b.value.settings.distribution.iosCapacitor,
        }
      : b.value;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>(
        Prisma.sql`SELECT admin_set_mobile_features(${JSON.stringify(value)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);
      return rows[0]!.r;
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }
}
