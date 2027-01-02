import { Inject, Injectable } from '@nestjs/common';
import { createHash, createPrivateKey, createPublicKey, randomBytes, verify as verifySignature } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { StepUpService } from '../auth/step-up.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { mapDbError } from '../common/db-errors';
import { parse } from '../common/zod';
import { ProblemException } from '../common/problem';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbCallService } from '../db/db-call.service';
import { applyContext, jobContext } from '../common/context';
import {
  apnsProviderToken, fcmOAuthAssertion, normalisePem, openPushKey, parseFcmServiceAccount, sealPushKey,
} from '../common/push-crypto';
import {
  generateAndroidKeystore, inspectKeystore, openSigningKeystore, sealSigningKeystore,
} from './signing-key';
import { MobilePushService } from './mobile-push.service';
import { StorageService } from '../documents/storage.service';
import { classifyBuildToken } from '../security-completion/build-dispatch-policy';
import {
  admitOfflineEntry,
  interfaceForPrincipal,
  narrowInterfacesForPrincipal,
  type MobileCompanionEvent,
  type MobilePrincipal,
} from './mobile-role-companion.rules';
import {
  emitMobileOutbox,
  mobileSyncOutboxEvent,
  mobileSyncRecordId,
} from './mobile-outbox';

// Connect Mobile (migration 9732, contract 0.15.9732): the full settings contract of the Connect Mobile module,
// behind mobile.features (off by default), edited from the one Settings > Connect > Mobile screen. Capacitor is
// the one native wrapper (Android APK/AAB, iOS IPA, bundle id app.workspace.connect). The stored value carries the
// mirror keys the manifest/install doors read (enabled, install_prompt, android_capacitor, ios_capacitor) plus
// the whole contract under `settings`; the writer keeps them in step and audits before/after. External channels,
// location tracking and the bearer-token write scope are off by default. Locked invariants (wrapper, approvals
// online-only, push payloads IDs-only, central notifications unit topics, iOS IPA) are literals here, so a save
// cannot weaken them. Unknown keys are refused, never silently dropped.

/** One role interface of the contract: tab order and start route are confined to the role's own tabs. */
const MOBILE_TAB_ROUTES: Record<string, string> = {
  field: '/field', my_work: '/my-work', sites: '/sites', inbox: '/inbox', approvals: '/approvals',
  dashboard: '/dashboard', steering_committee: '/steering-committee', portal: '/portal',
  connect: '/connect/chat', attendance: '/attendance',
};
function mobileRoleInterface(
  role: 'field' | 'contractor' | 'reviewer' | 'executive',
  tabs: readonly string[],
  defaults: { enabled: boolean; tabOrder: string[]; startRoute: string; executivePulse: boolean; geofenceQcEnabled: boolean; offlineEnabled: boolean },
) {
  return z.object({
    enabled: z.boolean(),
    tabOrder: z.array(z.enum(tabs as [string, ...string[]])).min(1).max(tabs.length)
      .refine((v) => new Set(v).size === v.length, 'tab order must not repeat a tab'),
    startRoute: z.enum(tabs.map((t) => MOBILE_TAB_ROUTES[t]) as [string, ...string[]]),
    // Higher-role data is refused, never stored: the Executive Pulse
    // belongs to the executive interface only, and approvals deciding /
    // the live pulse are online-only, so reviewer and executive can
    // never be given an offline queue (items 105, 114).
    executivePulse: role === 'executive' ? z.boolean() : z.literal(false),
    geofenceQcEnabled: z.boolean(),
    offlineEnabled: role === 'reviewer' || role === 'executive' ? z.literal(false) : z.boolean(),
  }).strict().default(defaults as never);
}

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
  // Role-aware companion interfaces (Master decision 557, items 104-117): the
  // same roles, fields and defaults as the settings contract in
  // apps/connectmobile/src/settings.ts and apps/web/src/api/connectMobile.ts.
  // Optional with defaults so a stored value from before this section still
  // saves; every interface stays off until an admin enables it.
  interfaces: z.object({
    field: mobileRoleInterface('field', ['field', 'my_work', 'sites', 'inbox', 'connect', 'attendance'], {
      enabled: false, tabOrder: ['field', 'my_work', 'sites', 'inbox'], startRoute: '/field',
      executivePulse: false, geofenceQcEnabled: true, offlineEnabled: true,
    }),
    contractor: mobileRoleInterface('contractor', ['portal', 'sites', 'inbox'], {
      enabled: false, tabOrder: ['portal', 'sites', 'inbox'], startRoute: '/portal',
      executivePulse: false, geofenceQcEnabled: false, offlineEnabled: false,
    }),
    reviewer: mobileRoleInterface('reviewer', ['approvals', 'inbox', 'my_work', 'dashboard', 'sites'], {
      enabled: false, tabOrder: ['approvals', 'inbox', 'my_work', 'dashboard'], startRoute: '/approvals',
      executivePulse: false, geofenceQcEnabled: false, offlineEnabled: false,
    }),
    executive: mobileRoleInterface('executive', ['dashboard', 'steering_committee', 'approvals', 'inbox', 'my_work'], {
      enabled: false, tabOrder: ['dashboard', 'steering_committee', 'approvals', 'inbox'], startRoute: '/dashboard',
      executivePulse: true, geofenceQcEnabled: false, offlineEnabled: false,
    }),
  }).strict().default({
    field: { enabled: false, tabOrder: ['field', 'my_work', 'sites', 'inbox'], startRoute: '/field', executivePulse: false, geofenceQcEnabled: true, offlineEnabled: true },
    contractor: { enabled: false, tabOrder: ['portal', 'sites', 'inbox'], startRoute: '/portal', executivePulse: false, geofenceQcEnabled: false, offlineEnabled: false },
    reviewer: { enabled: false, tabOrder: ['approvals', 'inbox', 'my_work', 'dashboard'], startRoute: '/approvals', executivePulse: false, geofenceQcEnabled: false, offlineEnabled: false },
    executive: { enabled: false, tabOrder: ['dashboard', 'steering_committee', 'approvals', 'inbox'], startRoute: '/dashboard', executivePulse: true, geofenceQcEnabled: false, offlineEnabled: false },
  }),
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
  branding: z.object({
    enabled: z.boolean(),
    appNameEn: z.string().trim().max(60),
    appNameAr: z.string().trim().max(60),
    shortNameEn: z.string().trim().max(24),
    shortNameAr: z.string().trim().max(24),
    primaryColor: z.string().trim().regex(/^(#[0-9a-fA-F]{6})?$/),
    accentColor: z.string().trim().regex(/^(#[0-9a-fA-F]{6})?$/),
    backgroundColor: z.string().trim().regex(/^(#[0-9a-fA-F]{6})?$/),
    splashColor: z.string().trim().regex(/^(#[0-9a-fA-F]{6})?$/),
    iconBackgroundColor: z.string().trim().regex(/^(#[0-9a-fA-F]{6})?$/),
    statusBarStyle: z.enum(['default', 'light', 'dark']),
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

const mobileTestBody = z.object({
  provider: z.enum(['apns', 'fcm', 'google_services', 'ios_signing', 'android_signing', 'build']),
}).strict();

const buildConfigBody = z.object({
  enabled: z.boolean(),
  owner: z.string().trim().max(100),
  repo: z.string().trim().max(100),
  ref: z.string().trim().max(200),
  server_url: z.string().trim().max(500).refine((v) => v === '' || /^https:\/\/[^\s/]+$/.test(v), 'https origin only'),
  android_workflow: z.string().trim().max(200),
  ios_workflow: z.string().trim().max(200),
  /** The build-service token, write-only and sealed; null clears it, absent leaves it unchanged. */
  token: z.string().trim().min(20).max(500).refine((v) => classifyBuildToken(v) === 'fine_grained_pat', 'fine-grained personal access token only (github_pat_…)').nullable().optional(),
  reason: z.string().trim().min(3).max(500),
}).strict();

const buildDispatchBody = z.object({
  platform: z.enum(['android', 'ios']),
  reason: z.string().trim().min(3).max(500),
}).strict();

const buildInventoryBody = z.object({
  token: z.string().min(20).max(200),
  platform: z.enum(['android', 'ios']),
  /** GitHub Actions OIDC token of the runner itself; the one-time token alone proves nothing. */
  oidc_token: z.string().min(20).max(10000),
}).strict();

/** Audience the build workflows request their OIDC token for; verified on every exchange. */
const BUILD_OIDC_AUDIENCE = 'workspace-connect-mobile-build';

export interface BuildOidcClaims {
  repository: string;
  workflow_ref: string;
  ref: string;
  run_id: string;
  event_name: string;
}

@Injectable()
export class ConnectMobileService {
  constructor(
    private readonly db: DbCallService,
    private readonly stepUp: StepUpService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly push: MobilePushService,
    private readonly storage: StorageService,
  ) {}

  async featuresState(): Promise<Record<string, unknown>> {
    try {
      const rows = await this.db.rows<{ r: Record<string, unknown> }>(Prisma.sql`SELECT mobile_features_state() AS r`);
      return rows[0]!.r;
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  /**
   * The narrow read every signed-in person (guest contractor included) may
   * make to learn which role interface, tabs and start route apply to them:
   * only the switches the shell enforces, never the release/signing/push-key
   * metadata the full settings state carries. Defaults mirror the contract
   * (all interfaces off) when nothing is stored yet.
   */
  async interfaceState(auth: AuthContext): Promise<Record<string, unknown>> {
    const state = await this.featuresState();
    const settings = (state.settings ?? {}) as Record<string, unknown>;
    const section = (name: string): Record<string, unknown> => {
      const v = settings[name];
      return v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : {};
    };
    const principal = await this.resolveMobilePrincipal(auth);
    const interfaceId = interfaceForPrincipal(principal);
    const result: Record<string, unknown> = {
      enabled: settings.enabled === true || state.enabled === true,
      kill_switch: settings.killSwitch === true,
      // The server decides the employee's interface (items 105, 113)
      // from the active role assignments it reads itself -- guest and
      // external principals to the isolated contractor interface, staff
      // to the most restrictive interface their roles allow, a revoked
      // or unassigned principal to none. The shell only renders this
      // decision; it never widens it.
      interface: interfaceId,
      locked:
        settings.killSwitch === true || principal.revoked,
      // Enforcement, not hiding: the answer carries the resolved
      // interface's configuration only, so a field employee is refused
      // the reviewer/executive configuration and a guest every staff
      // configuration, whatever the client asks for.
      interfaces: narrowInterfacesForPrincipal(
        section('interfaces'),
        interfaceId,
      ),
      employee: section('employee'),
      connect: section('connect'),
      notifications: { pushEnabled: section('notifications').pushEnabled === true },
      offline: { enabled: section('offline').enabled !== false },
      attendance: { enabled: section('attendance').enabled === true },
    };
    // Item 115 emission: one routed event per session while the module
    // is on, one locked event per session under the kill switch; the
    // outbox dedupe key makes repeat reads create nothing. While the
    // module or the automation switches are off nothing is queued.
    if (result.locked === true) {
      await this.emitMobile('mobile.session.locked', auth.user.id, auth.session.id, {
        user_id: auth.user.id, session_id: auth.session.id,
      });
    } else if (result.enabled === true) {
      await this.emitMobile('mobile.interface.routed', auth.user.id, auth.session.id, {
        user_id: auth.user.id, session_id: auth.session.id,
      });
    }
    return result;
  }

  /**
   * The mobile principal the authenticated session itself proves: guest
   * and external-channel accounts are the isolated contractor identity,
   * an ended guest or a suspended/disabled account is revoked.
   */
  private mobilePrincipal(
    auth: AuthContext,
    roles: readonly string[] = [],
  ): MobilePrincipal {
    const external = !!auth.state.guest || auth.state.externalGuest;
    return {
      userId: auth.user.id,
      roles: external ? ['CONTRACTOR_TEAM_LEADER'] : roles,
      companyId: null,
      assignedRecordIds: [],
      revoked:
        auth.state.guest?.ended === true ||
        auth.user.status === 'suspended' ||
        auth.user.status === 'disabled',
      companySuspended: false,
      isSystemAdmin: auth.state.isAdmin,
    };
  }

  /**
   * The staff principal with the role codes the server itself reads
   * from the caller's active assignments (valid now, the same window
   * /me uses), inside the request transaction so row security applies
   * beneath. Client-supplied role claims are never read: a tampered
   * shell cannot promote a field employee to reviewer or executive.
   */
  private async resolveMobilePrincipal(
    auth: AuthContext,
  ): Promise<MobilePrincipal> {
    const base = this.mobilePrincipal(auth);
    // A pending-assignment account holds no interface yet, whatever a
    // scheduled assignment will later grant it.
    if (base.revoked || base.roles.length > 0 || auth.state.pending) {
      return base;
    }
    const rows = await this.db.rows<{ roles: string[] | null }>(Prisma.sql`
      SELECT ARRAY(
        SELECT DISTINCT upper(r.code)
        FROM public.user_role_assignments a
        JOIN public.roles r ON r.id = a.role_id
        WHERE a.user_id = ${auth.user.id}::uuid
          AND a.valid_from <= now()
          AND (a.valid_to IS NULL OR a.valid_to > now())
        ORDER BY 1
      ) AS roles`);
    return this.mobilePrincipal(auth, rows[0]?.roles ?? []);
  }

  /**
   * One companion event into the existing automation Outbox
   * (automation_emit_event), inside this request transaction behind a
   * savepoint so an intake refusal never poisons the door. IDs only;
   * off until the automation.orchestration switches are activated.
   */
  private async emitMobile(
    event: MobileCompanionEvent,
    recordId: string,
    idempotencyKey: string,
    ids: Record<string, unknown>,
  ): Promise<void> {
    await emitMobileOutbox(async (e) => {
      const rows = await this.db.guardedRows<{ r: unknown }>(Prisma.sql`
        SELECT automation_emit_event(${e.source}::text, ${e.event}::text,
          ${JSON.stringify(e.subject)}::jsonb, ${e.dedupeKey}::text) AS r`);
      return rows[0]?.r;
    }, event, recordId, idempotencyKey, ids);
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
    // Activation gate (package 23 point 4): enabling APNs/FCM, or changing
    // their ids/sandbox/project while on, requires a fresh recorded Test
    // Connection whose fingerprint matches the exact configuration.
    await this.call<Record<string, unknown>>(
      Prisma.sql`SELECT mobile_push_activation_check(${JSON.stringify(value)}::jsonb) AS r`);
    try {
      const rows = await this.db.rows<{ r: Record<string, unknown> }>(
        Prisma.sql`SELECT admin_set_mobile_features(${JSON.stringify(value)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);
      return rows[0]!.r;
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }
  private async call<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.rows<{ r: T }>(sql);
      return rows[0]!.r;
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  /**
   * Session-less build doors (runner inventory exchange and release
   * registration): no person is signed in, so the request carries no
   * transaction context. The definer doors beneath (audit and attempt
   * producers) require a signed context only this process can sign
   * (9998 door rule), so each call runs in its own short transaction
   * signed as the connect_mobile_build job; the one-time token plus the
   * verified runner OIDC identity remain the caller proof inside the
   * database door itself.
   */
  private async sessionlessCall<T>(sql: Prisma.Sql): Promise<T> {
    try {
      return await this.db.clientTransaction(async (tx) => {
        await applyContext(tx, jobContext('connect_mobile_build'));
        return this.db.runIn(tx, async () => {
          const rows = await this.db.rows<{ r: T }>(sql);
          return rows[0]!.r;
        });
      });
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
    // The server resolves the principal from the caller's active role
    // assignments itself (items 105, 113); a role claimed by the client
    // in the body, query or headers is never read, so a tampered shell
    // cannot widen a field employee into a higher interface here.
    const principal = await this.resolveMobilePrincipal(auth);
    // Item 108 lock: a revoked principal (ended guest, suspended or
    // disabled account) applies nothing from the offline queue; the
    // queued work stays on the device, locked, never sent or approved.
    if (principal.revoked) {
      await this.emitMobile('mobile.session.locked', auth.user.id, auth.session.id, {
        user_id: auth.user.id, session_id: auth.session.id,
      });
      throw new ProblemException(403, 'action_forbidden', {
        detail: 'This account is locked for Connect Mobile sync.',
      });
    }
    const b = parse(syncBody, raw);
    const items: Record<string, unknown>[] = [];
    for (const a of b.actions) {
      // Record enforcement at the one mobile write door (items 108,
      // 113): every queued action is admitted by the server-side rules
      // before the database ledger sees it. The record scope is derived
      // here, never claimed by the client: the sync kinds touch only
      // the actor's own notification/device rows (the database door
      // scopes them to the actor) or apply nothing (online-only and
      // unknown kinds), so the record is personal (companyId null) and
      // no work order is closed by it. A principal the server resolved
      // to no mobile interface -- no recognised role, or a pending
      // assignment -- is refused outright, higher-role data included.
      // Replay protection stays with the ledger's unique
      // (user, client_action_id) row, which answers a resent queue
      // with the first answer instead of applying it twice.
      const admission = admitOfflineEntry({
        principal,
        record: {
          id: mobileSyncRecordId(a),
          companyId: null,
          workOrderClosed: false,
        },
        idempotencyKey: a.id,
        appliedKeys: new Set<string>(),
      });
      if (!admission.allowed) {
        throw new ProblemException(403, 'action_forbidden', {
          detail:
            'This account has no Connect Mobile role interface for sync.',
        });
      }
      const item = await this.call<Record<string, unknown>>(Prisma.sql`
        SELECT mobile_sync_action(${a.id}::text, ${a.kind}::text, ${a.group_id ?? null}::text,
          ${JSON.stringify(a.payload ?? {})}::jsonb) AS r`);
      items.push(item);
      // Item 115: the answered action emits applied/conflict (or
      // approval.decided for a done approval) with the client action
      // id as the idempotency key, so a replayed queue dedupes in the
      // Outbox to the one row of the first answer.
      const event = mobileSyncOutboxEvent(a.kind, item.state);
      if (event) {
        const recordId = mobileSyncRecordId(a);
        await this.emitMobile(event, recordId, a.id, {
          user_id: auth.user.id, action_id: a.id, record_id: recordId,
        });
      }
    }
    return { items };
  }

  /** Enabled, scan-passed Connect Mobile app releases for download (any signed-in user; admins preview). */
  async appReleases(): Promise<Record<string, unknown>> {
    return this.call<Record<string, unknown>>(Prisma.sql`SELECT mobile_app_releases() AS r`);
  }

  async pushKeysState(): Promise<Record<string, unknown>> {
    return this.call<Record<string, unknown>>(Prisma.sql`SELECT mobile_push_keys_state() AS r`);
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
   * Re-download the persisted keystore exactly as entered, as a backup copy. Step-up plus a
   * reason. The keystore password is never returned with the file (no header, no body field): the admin
   * keeps it with the password entered when the key was generated or imported.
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

  /**
   * Delete the persisted Android signing key (step-up plus a reason, audited): the sealed
   * store and its metadata mirror are removed together, so the android_signing test and
   * every later build fail closed with no key — no CI secret fallback can sign instead.
   */
  async deleteSigningKey(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(signingKeyExportBody, raw);
    await this.stepUp.require(auth);
    return this.call<Record<string, unknown>>(
      Prisma.sql`SELECT mobile_signing_key_delete(${b.reason}::text) AS r`);
  }

  // ---- Activation test + release build from the sealed inventory (9985) ----

  /** Replaced in tests; the defaults speak to the real providers and the build service. */
  fetchImpl: typeof fetch = fetch;
  /** Replaced in tests; the default verifies the runner's GitHub Actions OIDC token. */
  oidcVerifyImpl: (token: string) => Promise<BuildOidcClaims | null> = (token) => this.verifyBuildOidc(token);

  /**
   * Verify a GitHub Actions OIDC token: RS256 signature against GitHub's JWKS, issuer,
   * this system's audience, expiry and a workflow_dispatch event. Repository, workflow
   * and ref are matched against the entered build configuration inside
   * mobile_build_inventory, before the one-time token is consumed. Any failure answers
   * null and the exchange is refused without revealing which check failed.
   */
  private async verifyBuildOidc(token: string): Promise<BuildOidcClaims | null> {
    try {
      const parts = token.split('.');
      if (parts.length !== 3) return null;
      const [headerPart, claimsPart, signaturePart] = parts;
      if (!headerPart || !claimsPart || !signaturePart) return null;
      const header = JSON.parse(Buffer.from(headerPart, 'base64url').toString('utf8')) as { alg?: string; kid?: string };
      const claims = JSON.parse(Buffer.from(claimsPart, 'base64url').toString('utf8')) as Record<string, unknown>;
      if (header.alg !== 'RS256' || !header.kid) return null;
      const now = Math.floor(Date.now() / 1000);
      if (claims.iss !== 'https://token.actions.githubusercontent.com') return null;
      if (claims.aud !== BUILD_OIDC_AUDIENCE) return null;
      if (typeof claims.exp !== 'number' || claims.exp <= now) return null;
      if (typeof claims.nbf === 'number' && claims.nbf > now + 60) return null;
      if (claims.event_name !== 'workflow_dispatch') return null;
      const res = await this.fetchImpl('https://token.actions.githubusercontent.com/.well-known/jwks',
        { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) return null;
      const jwks = (await res.json()) as { keys?: Array<Record<string, unknown>> };
      const jwk = (jwks.keys ?? []).find((k) => k.kid === header.kid && k.kty === 'RSA');
      if (!jwk) return null;
      const key = createPublicKey({ key: jwk as never, format: 'jwk' });
      const ok = verifySignature('RSA-SHA256', Buffer.from(`${headerPart}.${claimsPart}`), key,
        Buffer.from(signaturePart, 'base64url'));
      if (!ok) return null;
      const str = (v: unknown) => (typeof v === 'string' ? v : '');
      const out: BuildOidcClaims = {
        repository: str(claims.repository), workflow_ref: str(claims.workflow_ref),
        ref: str(claims.ref), run_id: str(claims.run_id), event_name: str(claims.event_name),
      };
      return out.repository && out.workflow_ref && out.ref && out.run_id ? out : null;
    } catch { return null; }
  }
  apnsProbe: (args: { sandbox: boolean; providerToken: string; bundleId: string }) => Promise<{ status: number; reason: string }> =
    async (args) => {
      const { connect } = await import('node:http2');
      const host = args.sandbox ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com';
      return new Promise((resolve) => {
        const client = connect(host);
        const done = (status: number, reason: string) => { try { client.close(); } catch { /* already closed */ } resolve({ status, reason }); };
        client.on('error', () => done(0, 'unreachable'));
        // A deliberately invalid device token: 400 BadDeviceToken proves the provider token
        // (team, key id, .p8 key) was accepted; 403 means it was refused.
        const req = client.request({
          ':method': 'POST', ':path': `/3/device/${'0'.repeat(64)}`,
          authorization: `bearer ${args.providerToken}`, 'apns-topic': args.bundleId,
          'apns-push-type': 'alert', 'content-type': 'application/json',
        });
        req.setTimeout(15_000, () => { req.close(); done(0, 'timeout'); });
        let status = 0; let body = '';
        req.on('response', (h) => { status = Number(h[':status'] ?? 0); });
        req.on('data', (c: Buffer) => { body += c.toString('utf8').slice(0, 1024); });
        req.on('end', () => done(status, body.includes('BadDeviceToken') ? 'BadDeviceToken' : body.slice(0, 120)));
        req.on('error', () => done(0, 'unreachable'));
        req.end(JSON.stringify({ aps: { alert: 'test' } }));
      });
    };

  private async sealedInventory(): Promise<{
    secrets: Record<string, string>; signing_sealed: string | null;
    features: Record<string, unknown>; build: Record<string, unknown>;
  }> {
    return this.call(Prisma.sql`SELECT mobile_sealed_inventory_for_admin() AS r`);
  }

  private unseal(provider: 'apns' | 'fcm' | 'google_services' | 'ios_certificate' | 'ios_profile' | 'github_token',
    sealed: string | undefined): string | null {
    if (!sealed) return null;
    try { return openPushKey(this.config.totpEncKey, provider, sealed); } catch { return null; }
  }

  private featureSettings(features: Record<string, unknown>): {
    notifications: Record<string, unknown>;
    release: Record<string, unknown>;
    distribution: Record<string, unknown>;
    branding: Record<string, unknown>;
  } {
    const s = (features.settings ?? {}) as Record<string, unknown>;
    const sec = (k: string) => (s[k] ?? {}) as Record<string, unknown>;
    return {
      notifications: sec('notifications'), release: sec('release'),
      distribution: sec('distribution'), branding: sec('branding'),
    };
  }

  /**
   * Test one entered item against the real provider/build service, from the sealed inventory.
   * The result names what is missing or refused; no secret is returned.
   */
  async testMobile(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(mobileTestBody, raw);
    await this.stepUp.require(auth);
    // The branch below is chosen from this fixed list, never from the request value itself: the
    // authorization is the step-up above plus the settings-admin door in sealedInventory(), and
    // which entered item to test is the only thing the admin picks.
    const provider = (['apns', 'fcm', 'google_services', 'ios_signing', 'android_signing', 'build'] as const)
      .find((p) => p === b.provider);
    if (!provider) return { provider: b.provider, ok: false, detail: 'Unknown item to test.', checked_at: new Date().toISOString() };
    const inv = await this.sealedInventory();
    const { notifications, release, distribution } = this.featureSettings(inv.features);
    const out = (ok: boolean, detail: string, extra: Record<string, unknown> = {}) =>
      ({ provider, ok, detail, checked_at: new Date().toISOString(), ...extra });
    if (provider === 'apns') {
      const key = this.unseal('apns', inv.secrets.apns);
      const teamId = String(notifications.apnsTeamId ?? '');
      const keyId = String(notifications.apnsKeyId ?? '');
      if (!key) return out(false, 'No APNs key is entered yet. Enter the .p8 key first.');
      if (!teamId || !keyId) return out(false, 'Enter the APNs Team ID and Key ID in the notifications fields first.');
      let token: string;
      try { token = apnsProviderToken(teamId, keyId, key, Math.floor(Date.now() / 1000)); }
      catch { return out(false, 'The stored APNs key cannot sign a provider token. Re-enter the .p8 key.'); }
      const r = await this.apnsProbe({
        sandbox: notifications.apnsSandbox === true, providerToken: token,
        bundleId: String(distribution.bundleId ?? 'app.workspace.connect'),
      });
      if (r.status === 400 && r.reason === 'BadDeviceToken') {
        return out(true, 'APNs accepted the provider token (team, key id and .p8 key are correct).');
      }
      if (r.status === 403) return out(false, 'APNs refused the provider token. Check the Team ID, Key ID and .p8 key.');
      return out(false, `APNs did not answer the test (${r.status || 'unreachable'}). Check the server network and try again.`);
    }
    if (provider === 'fcm') {
      const rawKey = this.unseal('fcm', inv.secrets.fcm);
      if (!rawKey) return out(false, 'No FCM service account is entered yet. Enter it first.');
      const account = parseFcmServiceAccount(rawKey);
      if (!account) return out(false, 'The stored FCM service account cannot be read. Re-enter it.');
      try {
        const res = await this.fetchImpl('https://oauth2.googleapis.com/token', {
          method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            assertion: fcmOAuthAssertion(account, Math.floor(Date.now() / 1000)),
          }), signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) return out(false, `The FCM service account was refused (${res.status}). Check the account and its key.`);
        const v = (await res.json()) as { access_token?: string };
        return v.access_token
          ? out(true, `FCM accepted the service account for project ${account.projectId}.`, { project_id: account.projectId })
          : out(false, 'FCM returned no access token for the service account.');
      } catch { return out(false, 'FCM could not be reached from the server. Check the server network and try again.'); }
    }
    if (provider === 'google_services') {
      const rawFile = this.unseal('google_services', inv.secrets.google_services);
      if (!rawFile) return out(false, 'No google-services.json is entered yet. Enter it first.');
      try {
        const doc = JSON.parse(rawFile) as {
          project_info?: { project_id?: unknown };
          client?: Array<{ client_info?: { android_client_info?: { package_name?: unknown } } }>;
        };
        const projectId = String(doc.project_info?.project_id ?? '');
        const packageName = String(doc.client?.[0]?.client_info?.android_client_info?.package_name ?? '');
        if (!projectId || !packageName) return out(false, 'The stored google-services.json is incomplete. Re-enter it.');
        const fcmProject = String(notifications.fcmProjectId ?? '');
        if (fcmProject && fcmProject !== projectId) {
          return out(false, `google-services.json is for project ${projectId}, but the FCM project field says ${fcmProject}. Make them match.`);
        }
        return out(true, `google-services.json is stored sealed for project ${projectId} and package ${packageName}; every Android build injects it.`,
          { project_id: projectId, package_name: packageName });
      } catch { return out(false, 'The stored google-services.json cannot be read. Re-enter it.'); }
    }
    if (provider === 'ios_signing') {
      const certRaw = this.unseal('ios_certificate', inv.secrets.ios_certificate);
      const profile = this.unseal('ios_profile', inv.secrets.ios_profile);
      if (!certRaw && !profile) return out(false, 'No iOS certificate or provisioning profile is entered yet.');
      if (!certRaw) return out(false, 'The provisioning profile is stored, but the distribution certificate is missing.');
      if (!profile) return out(false, 'The distribution certificate is stored, but the provisioning profile is missing.');
      try {
        const cert = JSON.parse(certRaw) as { certificate_base64: string; password: string };
        const inspected = await inspectKeystore(Buffer.from(cert.certificate_base64, 'base64'), cert.password);
        const text = Buffer.from(profile, 'base64').toString('latin1');
        const expires = text.match(/<key>ExpirationDate<\/key>\s*<date>([^<]{1,64})<\/date>/)?.[1]?.trim() ?? '';
        const certExpired = inspected.validTo !== '' && new Date(inspected.validTo).getTime() < Date.now();
        const profileExpired = expires !== '' && new Date(expires).getTime() < Date.now();
        if (certExpired) return out(false, `The iOS distribution certificate expired on ${inspected.validTo}. Enter a current certificate.`);
        if (profileExpired) return out(false, `The provisioning profile expired on ${expires}. Enter a current profile.`);
        return out(true, 'The iOS certificate opens with its password and the provisioning profile is current; signed builds use them from the sealed inventory.',
          { fingerprint: inspected.fingerprint, certificate_expires_at: inspected.validTo, profile_expires_at: expires });
      } catch { return out(false, 'The stored iOS certificate cannot be opened. Re-enter it with its password.'); }
    }
    if (provider === 'android_signing') {
      if (!inv.signing_sealed) return out(false, 'No Android signing key is entered yet. Generate or import one first.');
      try {
        const env = openSigningKeystore(this.config.totpEncKey, inv.signing_sealed);
        const inspected = await inspectKeystore(env.buffer, env.password);
        const android = (release.android ?? {}) as Record<string, unknown>;
        const expected = String(android.signingCertSha256 ?? '').replace(/[^0-9a-f]/gi, '').toUpperCase();
        const actual = inspected.fingerprint.replace(/[^0-9a-f]/gi, '').toUpperCase();
        if (expected && expected !== actual) {
          return out(false, 'The stored signing key fingerprint does not match the release settings fingerprint. Builds would be refused.');
        }
        return out(true, 'The Android signing key opens from the sealed inventory and its fingerprint matches; release builds sign with it.',
          { fingerprint: inspected.fingerprint, alias: env.alias });
      } catch { return out(false, 'The stored Android signing key cannot be opened. Re-enter it.'); }
    }
    // build: the build-service repository and token, checked against the real service.
    // Both platform workflows are checked, and the answer names the missing one, so a
    // wrong iOS workflow name cannot pass the test and fail only at dispatch. The public
    // server address is checked too: without it the runner cannot exchange the sealed
    // inventory or register the finished file, so an empty one fails the test here.
    const cfg = await this.call<Record<string, unknown>>(Prisma.sql`SELECT mobile_build_config_for_server() AS r`);
    const token = this.unseal('github_token', typeof cfg.sealed_token === 'string' ? cfg.sealed_token : undefined);
    if (cfg.enabled !== true) return out(false, 'The release build is switched off. Turn it on first.');
    if (!cfg.owner || !cfg.repo) return out(false, 'Enter the build repository owner and name first.');
    if (!token) return out(false, 'No build token is entered yet. Enter it first; it is stored sealed.');
    if (classifyBuildToken(token) !== 'fine_grained_pat') return out(false, 'The stored build token is not a fine-grained personal access token. Replace it with a github_pat_ token scoped to this repository with Actions read/write only.');
    const serverUrl = String(cfg.server_url ?? '').replace(/\/$/, '');
    if (!/^https:\/\/[^/\s]+$/.test(serverUrl)) {
      return out(false, 'Enter the public server address (https) the build runner reaches this system at first.');
    }
    const workflows = [
      { platform: 'Android', name: String(cfg.android_workflow ?? '') },
      { platform: 'iOS', name: String(cfg.ios_workflow ?? '') },
    ];
    for (const wf of workflows) {
      if (!wf.name) return out(false, `Enter the ${wf.platform} workflow file name first.`);
      try {
        const res = await this.fetchImpl(
          `https://api.github.com/repos/${encodeURIComponent(String(cfg.owner))}/${encodeURIComponent(String(cfg.repo))}/actions/workflows/${encodeURIComponent(wf.name)}`,
          { headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15_000) });
        if (res.status === 401 || res.status === 403) return out(false, 'The build service refused the token. Check the token and its workflow permission.');
        if (res.status === 404) return out(false, `The build repository or ${wf.platform} workflow (${wf.name}) was not found. Check the owner, repository and workflow names.`);
        if (!res.ok) return out(false, `The build service did not answer the ${wf.platform} workflow test (${res.status}).`);
      } catch { return out(false, 'The build service could not be reached from the server. Check the server network and try again.'); }
    }
    return out(true, `The build service accepted the token for ${String(cfg.owner)}/${String(cfg.repo)}, both workflows (${workflows[0]!.name}, ${workflows[1]!.name}) exist and the public server address is entered; Build dispatches from the sealed inventory.`);
  }

  async buildConfigState(): Promise<Record<string, unknown>> {
    return this.call(Prisma.sql`SELECT mobile_build_config_state() AS r`);
  }

  /** Enter the build configuration and token (write-only, sealed); null token clears it. */
  async setBuildConfig(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(buildConfigBody, raw);
    await this.stepUp.require(auth);
    const config = {
      enabled: b.enabled, owner: b.owner.trim(), repo: b.repo.trim(), ref: b.ref.trim() || 'main',
      server_url: b.server_url.trim().replace(/\/$/, ''),
      android_workflow: b.android_workflow.trim() || 'mobile-android.yml',
      ios_workflow: b.ios_workflow.trim() || 'mobile-ios.yml',
    };
    const sealed = b.token === undefined ? '' : b.token === null
      ? null : sealPushKey(this.config.totpEncKey, 'github_token', b.token.trim());
    return this.call(Prisma.sql`
      SELECT mobile_build_config_set(${JSON.stringify(config)}::jsonb, ${sealed}::text, ${b.reason}::text) AS r`);
  }

  /**
   * Press Build: mint a one-time token, dispatch the workflow with it, and let the runner
   * exchange it once for the sealed inventory. A refused dispatch revokes the token.
   */
  /**
   * Send one real test push to the requesting admin's own registered devices, per provider.
   * Step-up plus the settings-admin door (mobile_my_push_devices_for_test returns only the
   * caller's own active devices with their tokens, to this server process only; tokens are
   * never returned). The sender reuses the sealed keys and switches; nothing is sent while
   * push is switched off or no key is entered, and the answer says which.
   */
  async testSendPush(auth: AuthContext): Promise<Record<string, unknown>> {
    await this.stepUp.require(auth);
    const r = await this.call<{ items: { platform: 'ios' | 'android'; push_token: string }[] }>(
      Prisma.sql`SELECT mobile_my_push_devices_for_test() AS r`);
    const out = await this.push.sendTest(r.items ?? []);
    // Record the fingerprint-bound result per provider (package 23 point 4);
    // the database computes the fingerprint from the stored config + sealed key.
    for (const provider of ['apns', 'fcm'] as const) {
      const res = out[provider];
      if (res.devices > 0 && (res.sent > 0 || res.failed > 0)) {
        await this.call<Record<string, unknown>>(
          Prisma.sql`SELECT mobile_push_record_test(${provider}::text, ${res.sent > 0 && res.failed === 0}::boolean, ${'Test Connection from Settings'}::text) AS r`)
          .catch((err: unknown) => { console.warn('[p1] swallowed error in connect-mobile.service.ts:', err instanceof Error ? err.name : 'unknown'); return null; });
      }
    }
    const sent = out.apns.sent + out.fcm.sent;
    if (sent > 0) {
      // Item 115: one push.alerted per admin session for the test
      // alert; the real notification alerts emit from the sender.
      await this.emitMobile('mobile.push.alerted', auth.user.id, auth.session.id, {
        user_id: auth.user.id, session_id: auth.session.id,
      });
    }
    return { ok: sent > 0, apns: out.apns, fcm: out.fcm, checked_at: new Date().toISOString() };
  }

  async dispatchBuild(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(buildDispatchBody, raw);
    await this.stepUp.require(auth);
    const cfg = await this.call<Record<string, unknown>>(Prisma.sql`SELECT mobile_build_config_for_server() AS r`);
    const token = this.unseal('github_token', typeof cfg.sealed_token === 'string' ? cfg.sealed_token : undefined);
    if (cfg.enabled !== true) {
      throw new ProblemException(409, 'invalid_transition', { detail: 'The release build is switched off. Turn it on in Settings > Connect > Mobile first.' });
    }
    if (!cfg.owner || !cfg.repo || !token) {
      throw new ProblemException(422, 'validation_failed', { detail: 'Enter the build repository and token first; the token is stored sealed.' });
    }
    if (classifyBuildToken(token) !== 'fine_grained_pat') {
      throw new ProblemException(422, 'validation_failed', { detail: 'The stored build token is not a fine-grained personal access token. Replace it with a github_pat_ token scoped to this repository with Actions read/write only.' });
    }
    const serverUrl = String(cfg.server_url ?? '').replace(/\/$/, '');
    if (!/^https:\/\/[^/\s]+$/.test(serverUrl)) {
      throw new ProblemException(422, 'validation_failed', { detail: 'Enter the public server address (https) the build runner reaches this system at.' });
    }
    const oneTime = randomBytes(32).toString('base64url');
    const hash = createHash('sha256').update(oneTime).digest('hex');
    await this.call(Prisma.sql`SELECT mobile_build_token_create(${hash}::text, ${b.platform}::text, ${b.reason}::text) AS r`);
    const workflow = b.platform === 'android' ? String(cfg.android_workflow) : String(cfg.ios_workflow);
    try {
      const res = await this.fetchImpl(
        `https://api.github.com/repos/${encodeURIComponent(String(cfg.owner))}/${encodeURIComponent(String(cfg.repo))}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`,
        {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json' },
          // INT-09: the one-time token + runner OIDC exchange returns the sealed inventory
          // (which carries server_url); no repository variable/allowlist is needed.
          body: JSON.stringify({ ref: String(cfg.ref || 'main'), inputs: { build_token: oneTime, ...(b.platform === 'ios' && cfg.ios_runner_label ? { runner_label: String(cfg.ios_runner_label) } : {}) } }),
          signal: AbortSignal.timeout(20_000),
        });
      if (!res.ok) throw new Error(`dispatch refused (${res.status})`);
    } catch (e) {
      await this.call(Prisma.sql`SELECT mobile_build_token_revoke(${hash}::text) AS r`).catch(() => undefined);
      throw new ProblemException(502, 'internal_error', {
        detail: `The build could not be started: ${e instanceof Error ? e.message : 'the build service did not answer'}. Check the repository, workflow, ref and token, then test the build connection.`,
      });
    }
    return { platform: b.platform, dispatched: true, workflow, ref: String(cfg.ref || 'main') };
  }

  /**
   * The runner exchange (public door): the sealed inventory, unsealed in this process,
   * for exactly one platform build. Never a person-facing read. Two proofs are required:
   * the one-time token (visible as a workflow_dispatch input, so never sufficient alone)
   * and the runner's own GitHub Actions OIDC token, matched in the database against the
   * entered repository, workflow and ref and bound to the run id before the one-time
   * token is consumed. Material is platform-scoped and settings-gated: switching FCM or
   * signing off withholds that material even while it stays sealed.
   */
  async buildInventory(raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(buildInventoryBody, raw);
    const claims = await this.oidcVerifyImpl(b.oidc_token).catch(() => null);
    if (!claims || claims.event_name !== 'workflow_dispatch') {
      throw new ProblemException(403, 'action_forbidden', { detail: 'The build token is not valid.' });
    }
    const hash = createHash('sha256').update(b.token).digest('hex');
    const inv = await this.sessionlessCall<{
      secrets: Record<string, string>; signing_sealed: string | null;
      features: Record<string, unknown>; build: Record<string, unknown>; platform: string;
    }>(Prisma.sql`SELECT mobile_build_inventory(${hash}::text, ${b.platform}::text,
      ${claims.repository}::text, ${claims.workflow_ref}::text, ${claims.ref}::text,
      ${claims.run_id}::text) AS r`);
    const { notifications, release, distribution, branding } = this.featureSettings(inv.features);
    const android = (release.android ?? {}) as Record<string, unknown>;
    const ios = (release.ios ?? {}) as Record<string, unknown>;
    const fcmOn = notifications.pushEnabled === true && notifications.fcmEnabled === true;
    const out: Record<string, unknown> = {
      platform: b.platform,
      server_url: String(inv.build.server_url ?? ''),
      bundle_id: String(distribution.bundleId ?? 'app.workspace.connect'),
      // White-label native identity (Settings > Connect > Mobile > Branding): resolved here so the
      // runner only stamps values; off/empty keeps the built-in Connect Mobile identity.
      branding_enabled: branding.enabled === true,
      app_name_en: branding.enabled === true && String(branding.appNameEn ?? '').trim()
        ? String(branding.appNameEn).trim() : 'Connect Mobile',
      app_name_ar: branding.enabled === true && String(branding.appNameAr ?? '').trim()
        ? String(branding.appNameAr).trim()
        : (branding.enabled === true && String(branding.appNameEn ?? '').trim()
          ? String(branding.appNameEn).trim() : 'Connect Mobile'),
      app_short_name_en: branding.enabled === true && String(branding.shortNameEn ?? '').trim()
        ? String(branding.shortNameEn).trim() : '',
      app_short_name_ar: branding.enabled === true && String(branding.shortNameAr ?? '').trim()
        ? String(branding.shortNameAr).trim() : '',
      branding_primary_color: branding.enabled === true ? String(branding.primaryColor ?? '') : '',
      branding_accent_color: branding.enabled === true ? String(branding.accentColor ?? '') : '',
      branding_background_color: branding.enabled === true ? String(branding.backgroundColor ?? '') : '',
      branding_splash_color: branding.enabled === true
        ? String(branding.splashColor ?? '') || String(branding.backgroundColor ?? '') : '',
      branding_icon_background_color: branding.enabled === true ? String(branding.iconBackgroundColor ?? '') : '',
      branding_status_bar_style: branding.enabled === true
        && ['light', 'dark'].includes(String(branding.statusBarStyle ?? ''))
        ? String(branding.statusBarStyle) : 'default',
      google_services_json: b.platform === 'android' && fcmOn
        ? this.unseal('google_services', inv.secrets.google_services) : null,
      android_signing_enabled: android.signingEnabled === true,
      android_signing_cert_sha256: String(android.signingCertSha256 ?? ''),
      ios_signing_enabled: ios.signingEnabled === true,
      ios_signing_style: ios.signingStyle === 'automatic' ? 'automatic' : 'manual',
      ios_team_id: String(ios.teamId ?? ''),
      fcm_project_id: String(notifications.fcmProjectId ?? ''),
      version_name: String(((release.version ?? {}) as Record<string, unknown>).versionName ?? ''),
      version_code: Number(((release.version ?? {}) as Record<string, unknown>).versionCode ?? 1),
      auto_increment_build_number: ((release.version ?? {}) as Record<string, unknown>).autoIncrementBuildNumber === true,
    };
    if (b.platform === 'android' && android.signingEnabled === true && inv.signing_sealed) {
      const env = openSigningKeystore(this.config.totpEncKey, inv.signing_sealed);
      out.android_keystore_base64 = env.buffer.toString('base64');
      out.android_keystore_password = env.password;
      out.android_key_alias = env.alias;
    }
    if (b.platform === 'ios' && ios.signingEnabled === true) {
      const certRaw = this.unseal('ios_certificate', inv.secrets.ios_certificate);
      if (certRaw) {
        const cert = JSON.parse(certRaw) as { certificate_base64: string; password: string };
        out.ios_certificate_base64 = cert.certificate_base64;
        out.ios_certificate_password = cert.password;
      }
      out.ios_profile_base64 = this.unseal('ios_profile', inv.secrets.ios_profile);
    }
    return out;
  }

  /**
   * The runner registers its finished build (public door, raw file bytes): the runner's
   * verified OIDC identity plus a run id that already redeemed a one-time build token
   * for this platform are the proof (checked in mobile_build_release_register). The file
   * itself is stored in the system object storage (scanned and encrypted like every
   * stored file), its SHA-256 is computed here, and the marketplace release is recorded
   * and — for a signed build — enabled automatically. No manual hosting, no manual
   * release record, and no CI secret or variable is involved after the build.
   */
  async buildRelease(headers: Record<string, string | string[] | undefined>, body: Buffer): Promise<Record<string, unknown>> {
    const h = (name: string) => {
      const v = headers[name];
      return (Array.isArray(v) ? v[0] ?? '' : v ?? '').trim();
    };
    const platform = h('x-build-platform');
    const oidcToken = h('x-build-oidc-token');
    const fileName = h('x-build-file-name');
    const signed = h('x-build-signed') === 'true';
    const versionName = h('x-build-version') || '0.0.0';
    const refused = () => new ProblemException(403, 'action_forbidden', { detail: 'The build registration is not valid.' });
    if ((platform !== 'android' && platform !== 'ios') || !oidcToken) throw refused();
    if (!(body instanceof Buffer) || body.length === 0) throw refused();
    // Work on a fresh copy of the verified bytes from here on.
    const data = Buffer.from(body);
    const ext = platform === 'android' ? /\.(apk|aab)$/i : /\.ipa$/i;
    if (!ext.test(fileName) || fileName.length > 200 || /[/\\]/.test(fileName)) throw refused();
    const claims = await this.oidcVerifyImpl(oidcToken).catch(() => null);
    if (!claims || claims.event_name !== 'workflow_dispatch') throw refused();
    const sha256 = createHash('sha256').update(data).digest('hex');
    const storageKey = `mobile/releases/${platform}/${claims.run_id.replace(/[^A-Za-z0-9-]/g, '-')}-${sha256.slice(0, 16)}`;
    await this.storage.store.put(storageKey, data);
    const version = `${versionName}+${claims.run_id}`.slice(0, 40);
    try {
      return await this.sessionlessCall<Record<string, unknown>>(Prisma.sql`
        SELECT mobile_build_release_register(${platform}::text, ${claims.repository}::text,
          ${claims.workflow_ref}::text, ${claims.ref}::text, ${claims.run_id}::text,
          ${version}::text, ${fileName}::text,
          ${platform === 'android' ? 'application/vnd.android.package-archive' : 'application/octet-stream'}::text,
          ${data.length}::bigint, ${sha256}::text, ${storageKey}::text, ${signed}::boolean,
          ${''}::text) AS r`);
    } catch (e) {
      await this.storage.store.remove(storageKey).catch(() => undefined);
      throw e;
    }
  }

  /** The enabled marketplace build file of one platform, streamed to a signed-in user. */
  async appReleaseDownload(platform: string): Promise<{
    fileName: string; contentType: string; sizeBytes: number; sha256: string;
    stream: NodeJS.ReadableStream;
  }> {
    if (platform !== 'android' && platform !== 'ios') {
      throw new ProblemException(404, 'not_found', { detail: 'The app file does not exist.' });
    }
    const r = await this.call<Record<string, unknown>>(
      Prisma.sql`SELECT mobile_build_file_for_download(${platform}::text) AS r`);
    if (r.found !== true || typeof r.storage_key !== 'string') {
      throw new ProblemException(404, 'not_found', { detail: 'The app file does not exist.' });
    }
    const stream = await this.storage.store.get(r.storage_key);
    return {
      fileName: String(r.file_name ?? `connect-mobile-${platform}`),
      contentType: String(r.content_type ?? 'application/octet-stream'),
      sizeBytes: Number(r.size_bytes ?? 0),
      sha256: String(r.sha256 ?? ''),
      stream,
    };
  }
}
