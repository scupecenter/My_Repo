import { Inject, Injectable } from '@nestjs/common';
import { createPrivateKey } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { StepUpService } from '../auth/step-up.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { mapDbError } from '../common/db-errors';
import { parse } from '../common/zod';
import { ProblemException } from '../common/problem';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbService } from '../db/db.service';
import { normalisePem, parseFcmServiceAccount, sealPushKey } from './push-crypto';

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
    conflictRule: z.object({
      rule: z.enum(['manual_review', 'server_wins', 'client_wins', 'last_write_wins']),
      autoResolve: z.boolean(),
      keepBothVersions: z.boolean(),
      notifyOnConflict: z.boolean(),
    }).strict(),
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
  server: z.object({
    productionUrl: z.string().trim().max(500).refine((v) => v === '' || /^https:\/\/[^\s/]+$/.test(v), 'https origin only'),
    apiPath: z.string().trim().max(100).regex(/^\/[A-Za-z0-9._~/-]*$/),
    runtimeOverrideEnabled: z.boolean(),
  }).strict(),
  notifications: z.object({
    pushEnabled: z.boolean(),
    fcmEnabled: z.boolean(),
    fcmProjectId: z.string().trim().max(64),
    apnsEnabled: z.boolean(),
    apnsSandbox: z.boolean(),
    apnsTeamId: z.string().trim().max(32),
    apnsKeyId: z.string().trim().max(32),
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
  release: z.object({
    android: z.object({
      signingEnabled: z.boolean(),
      keystoreAlias: z.string().trim().min(1).max(200),
      signingCertSha256: z.string().trim().max(200),
      playTrack: z.enum(['internal', 'closed', 'open', 'production']),
      playListingEnabled: z.boolean(),
    }).strict(),
    ios: z.object({
      signingEnabled: z.boolean(),
      teamId: z.string().trim().max(32),
      distributionCertificateName: z.string().trim().max(200),
      provisioningProfileName: z.string().trim().max(200),
      testFlightEnabled: z.boolean(),
      appStoreListingEnabled: z.boolean(),
    }).strict(),
    version: z.object({
      versionName: z.string().trim().min(1).max(32),
      versionCode: z.number().int().min(1).max(2100000000),
      autoIncrementBuildNumber: z.boolean(),
      updateCheckEnabled: z.boolean(),
      updatePromptMode: z.enum(['optional', 'forced', 'silent']),
      releaseNotesAr: z.string().trim().max(4000),
      releaseNotesEn: z.string().trim().max(4000),
    }).strict(),
    marketplace: z.object({
      androidState: z.enum(['built', 'test', 'official']),
      iosState: z.enum(['built', 'test', 'official']),
    }).strict(),
    store: z.object({
      nameAr: z.string().trim().min(1).max(200),
      nameEn: z.string().trim().min(1).max(200),
      shortDescriptionAr: z.string().trim().max(4000),
      shortDescriptionEn: z.string().trim().max(4000),
      fullDescriptionAr: z.string().trim().max(4000),
      fullDescriptionEn: z.string().trim().max(4000),
      category: z.string().trim().min(1).max(100),
      keywordsAr: z.string().trim().max(4000),
      keywordsEn: z.string().trim().max(4000),
      privacyUrl: z.string().trim().max(500),
      supportUrl: z.string().trim().max(500),
      marketingUrl: z.string().trim().max(500),
      screenshotsAndroidPhone: z.number().int().min(0).max(10),
      screenshotsAndroidTablet: z.number().int().min(0).max(10),
      screenshotsIosPhone: z.number().int().min(0).max(10),
      screenshotsIosTablet: z.number().int().min(0).max(10),
    }).strict(),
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
    push_apns_enabled: z.boolean().optional(),
    push_fcm_enabled: z.boolean().optional(),
    push_apns_sandbox: z.boolean().optional(),
    push_apns_team_id: z.string().max(32).optional(),
    push_apns_key_id: z.string().max(32).optional(),
    push_fcm_project_id: z.string().max(64).optional(),
  }).strict(),
}).strict();

const registerBody = z.object({
  device_id: z.string().trim().min(1).max(128),
  platform: z.enum(['ios', 'android']),
  push_token: z.string().trim().min(16).max(512),
  app_version: z.string().trim().max(32).optional(),
  locale: z.string().trim().max(16).optional(),
}).strict();

const unregisterBody = z.object({ device_id: z.string().trim().min(1).max(128) }).strict();

const syncBody = z.object({
  actions: z.array(z.object({
    id: z.string().trim().min(1).max(128),
    kind: z.string().trim().min(1).max(80),
    group_id: z.string().trim().max(128).optional(),
    payload: z.record(z.string(), z.unknown()).optional(),
  }).strict()).min(1).max(50),
}).strict();

const pushKeyBody = z.object({
  provider: z.enum(['apns', 'fcm']),
  /** The key as entered by the admin, or null to clear it. Sealed before storage; never returned. */
  key: z.string().min(20).max(20000).nullable(),
  reason: z.string().trim().min(3).max(500),
}).strict();

@Injectable()
export class ConnectMobileService {
  constructor(
    private readonly db: DbService,
    private readonly stepUp: StepUpService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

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
          push_apns_enabled: b.value.settings.notifications.apnsEnabled,
          push_fcm_enabled: b.value.settings.notifications.fcmEnabled,
          push_apns_sandbox: b.value.settings.notifications.apnsSandbox,
          push_apns_team_id: b.value.settings.notifications.apnsTeamId,
          push_apns_key_id: b.value.settings.notifications.apnsKeyId,
          push_fcm_project_id: b.value.settings.notifications.fcmProjectId,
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
  private async call<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      return rows[0]!.r;
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  /**
   * The bearer write scope (connect-mobile.write) may write only the sync and push-registration endpoints, and only
   * while the bearer_write_enabled switch is on (off by default). A signed-in session is not narrowed by the switch.
   */
  private async bearerGate(auth: AuthContext): Promise<void> {
    if (!auth.apiToken) return;
    if (!auth.apiToken.scopes.includes('connect-mobile.write')) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'This API token does not carry the Connect Mobile write scope.' });
    }
    const f = await this.call<Record<string, unknown>>(Prisma.sql`SELECT mobile_features() AS r`);
    if (f.bearer_write_enabled !== true) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'The Connect Mobile bearer write scope is switched off.' });
    }
  }

  async registerDevice(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    await this.bearerGate(auth);
    const b = parse(registerBody, raw);
    const tokenOk = b.platform === 'ios'
      ? /^[0-9a-fA-F]{32,512}$/.test(b.push_token)
      : /^[A-Za-z0-9_:\-.]{20,512}$/.test(b.push_token);
    if (!tokenOk) {
      throw new ProblemException(422, 'validation_failed', {
        detail: 'The push token is not in the form this platform issues.',
        errors: [{ path: '/push_token', code: 'invalid', message: 'The push token is not in the form this platform issues.' }],
      });
    }
    return this.call<Record<string, unknown>>(Prisma.sql`
      SELECT mobile_device_register(${b.device_id}::text, ${b.platform}::text, ${b.push_token}::text,
        ${b.app_version ?? null}::text, ${b.locale ?? null}::text) AS r`);
  }

  async unregisterDevice(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    await this.bearerGate(auth);
    const b = parse(unregisterBody, raw);
    return this.call<Record<string, unknown>>(Prisma.sql`SELECT mobile_device_unregister(${b.device_id}::text) AS r`);
  }

  async myDevices(): Promise<Record<string, unknown>> {
    return this.call<Record<string, unknown>>(Prisma.sql`SELECT mobile_my_devices() AS r`);
  }

  /** The queued offline actions, in the order sent. Each answer is the ledger row: done, or attention with a reason. */
  async syncActions(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    await this.bearerGate(auth);
    const b = parse(syncBody, raw);
    const items: Record<string, unknown>[] = [];
    for (const a of b.actions) {
      items.push(await this.call<Record<string, unknown>>(Prisma.sql`
        SELECT mobile_sync_action(${a.id}::text, ${a.kind}::text, ${a.group_id ?? null}::text,
          ${JSON.stringify(a.payload ?? {})}::jsonb) AS r`));
    }
    return { items };
  }

  /** Enabled, scan-passed Connect Mobile app releases for download (any signed-in user; admins preview). */
  async appReleases(): Promise<Record<string, unknown>> {
    return this.call<Record<string, unknown>>(Prisma.sql`SELECT mobile_app_releases() AS r`);
  }

  async pushKeysState(): Promise<Record<string, unknown>> {
    const r = await this.call<Record<string, unknown>>(Prisma.sql`SELECT mobile_push_keys_state() AS r`);
    return {
      ...r,
      apns_env_configured: !!this.config.mobilePush?.apnsPrivateKey?.trim(),
      fcm_env_configured: !!this.config.mobilePush?.fcmServiceAccountJson?.trim(),
    };
  }

  async setPushKey(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(pushKeyBody, raw);
    await this.stepUp.require(auth);
    let sealed: string | null = null;
    if (b.key !== null) {
      if (b.provider === 'apns') {
        try {
          const k = createPrivateKey(normalisePem(b.key));
          if (k.asymmetricKeyType !== 'ec') throw new Error('not an EC key');
        } catch {
          throw new ProblemException(422, 'validation_failed', {
            detail: 'The APNs key is the .p8 private key file content (an EC private key in PEM form).',
            errors: [{ path: '/key', code: 'invalid', message: 'The APNs key is the .p8 private key file content (an EC private key in PEM form).' }],
          });
        }
      } else if (!parseFcmServiceAccount(b.key)) {
        throw new ProblemException(422, 'validation_failed', {
          detail: 'The FCM key is the service-account JSON file content (project_id, client_email and private_key).',
          errors: [{ path: '/key', code: 'invalid', message: 'The FCM key is the service-account JSON file content (project_id, client_email and private_key).' }],
        });
      }
      sealed = sealPushKey(this.config.totpEncKey, b.provider, b.key.trim());
    }
    await this.call<Record<string, unknown>>(
      Prisma.sql`SELECT mobile_push_key_set(${b.provider}::text, ${sealed}::text, ${b.reason}::text) AS r`);
    return this.pushKeysState();
  }
}
