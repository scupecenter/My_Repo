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
import {
  generateAndroidKeystore, inspectKeystore, openSigningKeystore, sealSigningKeystore,
} from './signing-key';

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
    googleServices: z.object({
      configured: z.boolean(),
      projectId: z.string().trim().max(64),
      packageName: z.string().trim().max(128),
      uploadedAt: z.string().trim().max(64),
    }).strict(),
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
      // The one persisted Android signing key (Settings > Connect > Mobile): the admin enters it once —
      // generated here (off by default until enabled) or an existing keystore imported — and it persists
      // sealed so the same key signs every build and update. Only the public facts below are in settings;
      // replacing the key needs explicit confirmation, as a change breaks updates.
      keyGeneration: z.object({
        enabled: z.boolean(),
        keySizeBits: z.union([z.literal(2048), z.literal(3072), z.literal(4096)]),
        validityYears: z.number().int().min(1).max(50),
        notifyOnGenerate: z.boolean(),
        lastGeneratedAt: z.string().trim().max(64),
        lastFingerprint: z.string().trim().max(200),
        lastSerial: z.string().trim().max(64),
        source: z.enum(['', 'generated', 'imported']),
        persisted: z.boolean(),
        persistedAt: z.string().trim().max(64),
      }).strict(),
    }).strict(),
    ios: z.object({
      signingEnabled: z.boolean(),
      teamId: z.string().trim().max(32),
      signingStyle: z.enum(['manual', 'automatic']),
      certificate: z.object({
        configured: z.boolean(),
        fingerprint: z.string().trim().max(200),
        expiresAt: z.string().trim().max(64),
        uploadedAt: z.string().trim().max(64),
      }).strict(),
      provisioningProfile: z.object({
        configured: z.boolean(),
        name: z.string().trim().max(256),
        expiresAt: z.string().trim().max(64),
        uploadedAt: z.string().trim().max(64),
      }).strict(),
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
      androidState: z.enum(['built', 'test']),
      iosState: z.enum(['built', 'test']),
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

const signingKeyBody = z.object({
  /** The keystore password the admin chooses now. Persisted only inside the sealed envelope; never logged. */
  password: z.string().min(12).max(200),
  reason: z.string().trim().min(3).max(500),
  /** Explicit confirmation to replace a different persisted key, after the breaks-updates warning. */
  confirmChange: z.boolean().optional(),
}).strict();

const signingKeyImportBody = z.object({
  /** The existing PKCS#12 (.p12) keystore file, base64. Sealed before storage; never logged or returned. */
  keystoreBase64: z.string().min(100).max(500000),
  /** The keystore's own password. Persisted only inside the sealed envelope; never logged. */
  password: z.string().min(1).max(200),
  /** Alias override; blank/absent uses the alias inside the keystore, then the release settings alias. */
  alias: z.string().trim().max(100).optional(),
  reason: z.string().trim().min(3).max(500),
  /** Explicit confirmation to replace a different persisted key, after the breaks-updates warning. */
  confirmChange: z.boolean().optional(),
}).strict();

const signingKeyExportBody = z.object({
  reason: z.string().trim().min(3).max(500),
}).strict();

const pushKeyBody = z.object({
  provider: z.enum(['apns', 'fcm']),
  /** The key as entered by the admin, or null to clear it. Sealed before storage; never returned. */
  key: z.string().min(20).max(20000).nullable(),
  reason: z.string().trim().min(3).max(500),
}).strict();

const googleServicesBody = z.object({
  /** The google-services.json file content as entered by the admin, or null to clear it. Sealed; never returned. */
  google_services_json: z.string().min(20).max(100000).nullable(),
  reason: z.string().trim().min(3).max(500),
}).strict();

const iosSigningBody = z.object({
  /** Base64 .p12 distribution certificate, null to clear, absent to leave unchanged. Sealed with its password. */
  certificate_base64: z.string().min(20).max(200000).nullable().optional(),
  certificate_password: z.string().min(1).max(200).optional(),
  /** Base64 .mobileprovision profile, null to clear, absent to leave unchanged. */
  provisioning_profile_base64: z.string().min(20).max(200000).nullable().optional(),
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



  private async storeBuildSecret(
    provider: 'google_services' | 'ios_certificate' | 'ios_profile',
    sealed: string | null,
    metadata: Record<string, unknown>,
    reason: string,
  ): Promise<void> {
    await this.call<Record<string, unknown>>(Prisma.sql`
      SELECT mobile_build_secret_set(${provider}::text, ${sealed}::text,
        ${JSON.stringify(metadata)}::jsonb, ${reason}::text) AS r`);
  }

  /**
   * Enter (or clear) google-services.json from the settings screen: the
   * Android client file is validated (Firebase project + package), sealed,
   * and its non-secret metadata recorded in the settings contract, so the
   * admin enters data and activates — no CI secret is sealed by hand.
   */
  async setGoogleServices(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(googleServicesBody, raw);
    await this.stepUp.require(auth);
    let sealed: string | null = null;
    let metadata: Record<string, unknown> = { configured: false, projectId: '', packageName: '', uploadedAt: '' };
    if (b.google_services_json !== null) {
      let projectId = '';
      let packageName = '';
      try {
        const doc = JSON.parse(b.google_services_json) as {
          project_info?: { project_id?: unknown };
          client?: Array<{ client_info?: { android_client_info?: { package_name?: unknown } } }>;
        };
        projectId = typeof doc.project_info?.project_id === 'string' ? doc.project_info.project_id.trim() : '';
        const pkg = doc.client?.[0]?.client_info?.android_client_info?.package_name;
        packageName = typeof pkg === 'string' ? pkg.trim() : '';
      } catch { /* handled below */ }
      if (projectId === '' || packageName === '') {
        throw new ProblemException(422, 'validation_failed', {
          detail: 'google-services.json is the Android client file from the Firebase project (project_info.project_id and the client package_name).',
          errors: [{ path: '/google_services_json', code: 'invalid', message: 'google-services.json must carry project_info.project_id and a client package_name.' }],
        });
      }
      sealed = sealPushKey(this.config.totpEncKey, 'google_services', b.google_services_json.trim());
      metadata = { configured: true, projectId, packageName, uploadedAt: new Date().toISOString() };
    }
    await this.storeBuildSecret('google_services', sealed, metadata, b.reason);
    return this.pushKeysState();
  }

  /**
   * Enter (or clear) the iOS distribution certificate and provisioning
   * profile from the settings screen, like the Android signing key: each is
   * validated, sealed, and its non-secret metadata recorded in the settings
   * contract. With nothing stored the iOS build stays the unsigned test file.
   */
  async setIosSigning(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(iosSigningBody, raw);
    await this.stepUp.require(auth);
    if (b.certificate_base64 !== undefined) {
      let sealed: string | null = null;
      let metadata: Record<string, unknown> = { configured: false, fingerprint: '', expiresAt: '', uploadedAt: '' };
      if (b.certificate_base64 !== null) {
        if (!b.certificate_password) {
          throw new ProblemException(422, 'validation_failed', {
            detail: 'The iOS certificate password is required with the certificate file.',
            errors: [{ path: '/certificate_password', code: 'invalid', message: 'Enter the certificate password.' }],
          });
        }
        const buffer = Buffer.from(b.certificate_base64, 'base64');
        let inspected;
        try {
          inspected = await inspectKeystore(buffer, b.certificate_password);
        } catch (e) {
          throw new ProblemException(422, 'validation_failed', {
            detail: e instanceof Error ? e.message : 'The certificate could not be opened.',
            errors: [{ path: '/certificate_base64', code: 'invalid', message: 'The certificate could not be opened with that password.' }],
          });
        }
        sealed = sealPushKey(
          this.config.totpEncKey, 'ios_certificate',
          JSON.stringify({ certificate_base64: b.certificate_base64, password: b.certificate_password }),
        );
        metadata = {
          configured: true, fingerprint: inspected.fingerprint,
          expiresAt: inspected.validTo, uploadedAt: new Date().toISOString(),
        };
      }
      await this.storeBuildSecret('ios_certificate', sealed, metadata, b.reason);
    }
    if (b.provisioning_profile_base64 !== undefined) {
      let sealed: string | null = null;
      let metadata: Record<string, unknown> = { configured: false, name: '', expiresAt: '', uploadedAt: '' };
      if (b.provisioning_profile_base64 !== null) {
        const buffer = Buffer.from(b.provisioning_profile_base64, 'base64');
        const text = buffer.toString('latin1');
        const name = text.match(/<key>Name<\/key>\s*<string>([^<]{1,256})<\/string>/)?.[1]?.trim() ?? '';
        const expires = text.match(/<key>ExpirationDate<\/key>\s*<date>([^<]{1,64})<\/date>/)?.[1]?.trim() ?? '';
        if (!text.includes('<plist') || name === '') {
          throw new ProblemException(422, 'validation_failed', {
            detail: 'The provisioning profile is the .mobileprovision file for this app.',
            errors: [{ path: '/provisioning_profile_base64', code: 'invalid', message: 'That file is not a provisioning profile (.mobileprovision).' }],
          });
        }
        sealed = sealPushKey(this.config.totpEncKey, 'ios_profile', b.provisioning_profile_base64);
        metadata = { configured: true, name, expiresAt: expires, uploadedAt: new Date().toISOString() };
      }
      await this.storeBuildSecret('ios_profile', sealed, metadata, b.reason);
    }
    return this.pushKeysState();
  }

  /**
   * Generate the Android release signing keystore from the settings screen, persist it sealed (the same key
   * signs every build and update) and hand it back as a download, for the system's own App Marketplace
   * distribution. The store door runs BEFORE the file is returned — a refused store (including replacing a
   * different persisted key without confirmChange) means no file leaves. Refused while key generation is
   * switched off in the release settings.
   */
  async generateSigningKey(auth: AuthContext, raw: unknown): Promise<{
    fileName: string; contentType: string; buffer: Buffer; fingerprint: string; serialNumber: string; alias: string;
  }> {
    const b = parse(signingKeyBody, raw);
    await this.stepUp.require(auth);
    const state = await this.featuresState();
    const settings = (state.settings ?? {}) as Record<string, unknown>;
    const release = (settings.release ?? {}) as Record<string, unknown>;
    const android = (release.android ?? {}) as Record<string, unknown>;
    const keyGeneration = (android.keyGeneration ?? {}) as Record<string, unknown>;
    if (keyGeneration.enabled !== true) {
      throw new ProblemException(422, 'validation_failed', {
        detail: 'Android signing-key generation is switched off. Turn it on in the release settings first.',
        errors: [{ path: '/release/android/keyGeneration/enabled', code: 'invalid', message: 'Android signing-key generation is switched off.' }],
      });
    }
    const alias = typeof android.keystoreAlias === 'string' && android.keystoreAlias.trim() !== ''
      ? android.keystoreAlias.trim() : 'connect-mobile';
    const keySizeBits = [2048, 3072, 4096].includes(keyGeneration.keySizeBits as number)
      ? (keyGeneration.keySizeBits as 2048 | 3072 | 4096) : 2048;
    const validityYears = Number.isInteger(keyGeneration.validityYears)
      && (keyGeneration.validityYears as number) >= 1 && (keyGeneration.validityYears as number) <= 50
      ? (keyGeneration.validityYears as number) : 25;
    const commonName = 'Connect Mobile';
    const generated = await generateAndroidKeystore({
      alias, password: b.password, keySizeBits, validityYears, commonName,
    });
    // Persist sealed first (audit + public facts in settings); only then does the file leave.
    const sealed = sealSigningKeystore(this.config.totpEncKey, {
      buffer: generated.buffer, password: b.password, alias: generated.alias,
    });
    await this.call<Record<string, unknown>>(Prisma.sql`
      SELECT mobile_signing_key_store(${sealed}::text, ${generated.alias}::text, ${generated.fingerprint}::text,
        ${generated.serialNumber}::text, ${'generated'}::text, ${b.reason}::text,
        ${b.confirmChange ?? false}::boolean) AS r`);
    return {
      fileName: 'connect-mobile-release.p12',
      contentType: 'application/x-pkcs12',
      buffer: generated.buffer,
      fingerprint: generated.fingerprint,
      serialNumber: generated.serialNumber,
      alias: generated.alias,
    };
  }

  /**
   * Import the admin's existing PKCS#12 keystore as the one persisted signing key: inspected with its
   * password (fingerprint, serial, alias read from the certificate), sealed, and stored through the same
   * door as generation — so a different key than the persisted one needs confirmChange after the warning.
   */
  async importSigningKey(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(signingKeyImportBody, raw);
    await this.stepUp.require(auth);
    const buffer = Buffer.from(b.keystoreBase64, 'base64');
    let inspected;
    try {
      inspected = await inspectKeystore(buffer, b.password);
    } catch (e) {
      throw new ProblemException(422, 'validation_failed', {
        detail: e instanceof Error ? e.message : 'The keystore could not be opened.',
        errors: [{ path: '/keystoreBase64', code: 'invalid', message: 'The keystore could not be opened with that password.' }],
      });
    }
    let alias = b.alias?.trim() || inspected.alias || '';
    if (alias === '') {
      const state = await this.featuresState();
      const settings = (state.settings ?? {}) as Record<string, unknown>;
      const release = (settings.release ?? {}) as Record<string, unknown>;
      const android = (release.android ?? {}) as Record<string, unknown>;
      alias = typeof android.keystoreAlias === 'string' && android.keystoreAlias.trim() !== ''
        ? android.keystoreAlias.trim() : 'connect-mobile';
    }
    const sealed = sealSigningKeystore(this.config.totpEncKey, { buffer, password: b.password, alias });
    return this.call<Record<string, unknown>>(Prisma.sql`
      SELECT mobile_signing_key_store(${sealed}::text, ${alias}::text, ${inspected.fingerprint}::text,
        ${inspected.serialNumber}::text, ${'imported'}::text, ${b.reason}::text,
        ${b.confirmChange ?? false}::boolean) AS r`);
  }

  /** The persisted signing key's public state (alias, fingerprint, serial, source) — never the key itself. */
  async signingKeyState(): Promise<Record<string, unknown>> {
    return this.call<Record<string, unknown>>(Prisma.sql`SELECT mobile_signing_key_state() AS r`);
  }

  /**
   * Re-download the persisted keystore exactly as entered, for export to the build secrets. Step-up plus a
   * reason. The keystore password is never returned with the file (no header, no body field): the admin
   * seals the build secrets with the password entered when the key was generated or imported.
   */
  async exportSigningKey(auth: AuthContext, raw: unknown): Promise<{
    fileName: string; contentType: string; buffer: Buffer; fingerprint: string; serialNumber: string;
    alias: string;
  }> {
    // The reason is required by the contract; the sealed door itself is admin-only and step-up gated.
    parse(signingKeyExportBody, raw);
    await this.stepUp.require(auth);
    const r = await this.call<Record<string, unknown>>(Prisma.sql`SELECT mobile_signing_key_sealed() AS r`);
    if (r.persisted !== true || typeof r.sealed !== 'string') {
      throw new ProblemException(422, 'validation_failed', {
        detail: 'No Android signing key is entered yet. Generate or import one first.',
        errors: [{ path: '/signingKey', code: 'invalid', message: 'No Android signing key is entered yet.' }],
      });
    }
    const env = openSigningKeystore(this.config.totpEncKey, r.sealed);
    return {
      fileName: 'connect-mobile-release.p12',
      contentType: 'application/x-pkcs12',
      buffer: env.buffer,
      fingerprint: typeof r.fingerprint === 'string' ? r.fingerprint : '',
      serialNumber: typeof r.serial === 'string' ? r.serial : '',
      alias: env.alias,
    };
  }
}
