import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, postBlobDownload, type ApiError } from './client';

/**
 * Contract 0.15.9732 (migration 9732): Connect Mobile, governed from the one
 * Settings > Connect > Mobile screen. The full settings contract below is the
 * same shape as `apps/connectmobile/src/settings.ts` (the platform-neutral
 * core the Capacitor apps read); it is stored whole under
 * `mobile.features.settings`, while `enabled`, `install_prompt`,
 * `android_capacitor` and `ios_capacitor` mirror the contract fields the
 * manifest/install doors read. Off by default; external channels, location
 * tracking and the bearer-token write scope stay off until an admin enables
 * them. Capacitor is the one native wrapper for Android (APK/AAB) and iOS
 * (IPA), bundle id `app.workspace.connect`, marketplace cards
 * `mobile:connect-mobile-android` / `mobile:connect-mobile-ios`.
 */
// mobile-role-interfaces:start
/**
 * Role-aware mobile companion interfaces (Master decision 557, items 104-117).
 * One interface per role, chosen automatically from the person's role and
 * permissions - never by a manual picker. Every interface is OFF until an
 * admin enables it here; the sub-switches only take effect inside an enabled
 * interface. Tab order and start route are validated against the tabs the
 * role may ever see, so a stored value can never widen a role's surface.
 * This block is byte-identical in apps/connectmobile/src/settings.ts and
 * apps/web/src/api/connectMobile.ts (parity-tested); the API zod contract in
 * apps/api/src/connect-mobile/connect-mobile.service.ts carries the same
 * roles, fields and defaults.
 */
export type MobileRoleKey = 'field' | 'contractor' | 'reviewer' | 'executive';
export type MobileTabKey =
  | 'field' | 'my_work' | 'sites' | 'inbox' | 'approvals'
  | 'dashboard' | 'steering_committee' | 'portal' | 'connect' | 'attendance';

export interface MobileRoleInterfaceSettings {
  /** Interface switch. Default off until an admin enables it. */
  enabled: boolean;
  /** Bottom-tab order, validated to the role's allowed tabs, duplicates dropped. */
  tabOrder: MobileTabKey[];
  /** Landing route on native sign-in / app start, validated to the role's tabs. */
  startRoute: string;
  /** Executive pulse strip (live readings only). Meaningful for executive; kept uniform. */
  executivePulse: boolean;
  /** Geofence QC stamp required on field proof capture. Meaningful for field; kept uniform. */
  geofenceQcEnabled: boolean;
  /** Offline briefcase/queue for this interface. Approvals deciding stays online-only regardless. */
  offlineEnabled: boolean;
}

export type MobileRoleInterfaces = Record<MobileRoleKey, MobileRoleInterfaceSettings>;

const MOBILE_ROLE_KEYS: readonly MobileRoleKey[] = ['field', 'contractor', 'reviewer', 'executive'];

export const MOBILE_TAB_ROUTES: Record<MobileTabKey, string> = {
  field: '/field',
  my_work: '/my-work',
  sites: '/sites',
  inbox: '/inbox',
  approvals: '/approvals',
  dashboard: '/dashboard',
  steering_committee: '/steering-committee',
  portal: '/portal',
  connect: '/connect/chat',
  attendance: '/attendance',
};

/** The only tabs each role may ever be offered; stored tab orders are filtered to this set. */
export const MOBILE_ROLE_ALLOWED_TABS: Record<MobileRoleKey, readonly MobileTabKey[]> = {
  field: ['field', 'my_work', 'sites', 'inbox', 'connect', 'attendance'],
  contractor: ['portal', 'sites', 'inbox'],
  reviewer: ['approvals', 'inbox', 'my_work', 'dashboard', 'sites'],
  executive: ['dashboard', 'steering_committee', 'approvals', 'inbox', 'my_work'],
};

export const DEFAULT_MOBILE_ROLE_INTERFACES: MobileRoleInterfaces = {
  field: {
    enabled: false,
    tabOrder: ['field', 'my_work', 'sites', 'inbox'],
    startRoute: '/field',
    executivePulse: false,
    geofenceQcEnabled: true,
    offlineEnabled: true,
  },
  contractor: {
    enabled: false,
    tabOrder: ['portal', 'sites', 'inbox'],
    startRoute: '/portal',
    executivePulse: false,
    geofenceQcEnabled: false,
    offlineEnabled: false,
  },
  reviewer: {
    enabled: false,
    tabOrder: ['approvals', 'inbox', 'my_work', 'dashboard'],
    startRoute: '/approvals',
    executivePulse: false,
    geofenceQcEnabled: false,
    offlineEnabled: false,
  },
  executive: {
    enabled: false,
    tabOrder: ['dashboard', 'steering_committee', 'approvals', 'inbox'],
    startRoute: '/dashboard',
    executivePulse: true,
    geofenceQcEnabled: false,
    offlineEnabled: false,
  },
};

/** Merge a stored interfaces value over the defaults; unknown roles, tabs and routes are dropped. */
export function resolveMobileRoleInterfaces(stored: unknown): MobileRoleInterfaces {
  const src = stored !== null && typeof stored === 'object' ? (stored as Record<string, unknown>) : {};
  const out = {} as MobileRoleInterfaces;
  for (const role of MOBILE_ROLE_KEYS) {
    const d = DEFAULT_MOBILE_ROLE_INTERFACES[role];
    const raw = src[role];
    const s = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
    const allowed = MOBILE_ROLE_ALLOWED_TABS[role];
    const rawTabs = Array.isArray(s.tabOrder)
      ? s.tabOrder
      : typeof s.tabOrder === 'string'
        ? s.tabOrder.split(',')
        : [];
    const tabs: MobileTabKey[] = [];
    for (const t of rawTabs) {
      const key = typeof t === 'string' ? (t.trim() as MobileTabKey) : null;
      if (key && allowed.includes(key) && !tabs.includes(key)) tabs.push(key);
    }
    const tabOrder = tabs.length ? tabs : [...d.tabOrder];
    const allowedRoutes = allowed.map((t) => MOBILE_TAB_ROUTES[t]);
    const startRoute =
      typeof s.startRoute === 'string' && allowedRoutes.includes(s.startRoute.trim())
        ? s.startRoute.trim()
        : d.startRoute;
    out[role] = {
      enabled: bool(s.enabled, d.enabled),
      tabOrder,
      startRoute,
      // The Executive Pulse is executive-interface data only: a stored
      // value can never widen a lower role interface with it.
      executivePulse: role === 'executive' ? bool(s.executivePulse, d.executivePulse) : false,
      geofenceQcEnabled: bool(s.geofenceQcEnabled, d.geofenceQcEnabled),
      // Approvals deciding is online-only and the executive pulse is live-only:
      // those interfaces can never be given an offline queue by a stored value.
      offlineEnabled: role === 'reviewer' || role === 'executive' ? false : bool(s.offlineEnabled, d.offlineEnabled),
    };
  }
  return out;
}
// mobile-role-interfaces:end

export interface ConnectMobileSettings {
  /** Marketplace install/enable switch. Default off until an admin enables it. */
  enabled: boolean;
  /** Emergency kill switch: stops new sign-in, push and sync; never deletes data or pending work. */
  killSwitch: boolean;
  /** Browser install prompt inside Connect. Default on; inert while `enabled` is off. */
  installPrompt: boolean;
  distribution: {
    /** The one native wrapper for both platforms. Locked: there is no second wrapper. */
    wrapper: 'capacitor';
    /** Capacitor Android app (APK/AAB) enabled. Default on; inert while `enabled` is off. */
    androidCapacitor: boolean;
    /** Capacitor iOS app (IPA) enabled. Default on; inert while `enabled` is off. */
    iosCapacitor: boolean;
    /** App Marketplace card keys, one release record per package file. */
    androidCardKey: string;
    iosCardKey: string;
    /** Package types published per platform: Android APK/AAB, iOS IPA. */
    androidPackageTypes: Array<'apk' | 'aab'>;
    iosPackageTypes: Array<'ipa'>;
    /** Store/application identity shared by both platforms. */
    bundleId: string;
    directDownloadEnabled: boolean;
    mdmEnabled: boolean;
    updateChannel: 'stable' | 'beta';
  };
  auth: {
    biometricRequired: boolean;
    twoFactorRequired: boolean;
    pinFallbackAllowed: boolean;
    maxDevicesPerUser: number;
    sessionIdleLockMinutes: number;
    deviceAttestationRequired: boolean;
    jailbreakResponse: 'block' | 'warn' | 'allow';
  };
  offline: {
    enabled: boolean;
    briefcaseHorizonDays: number;
    attachmentPolicy: 'none' | 'thumbnails' | 'full';
    maxBriefcaseMb: number;
    wifiOnlySync: boolean;
    approvalsOnlineOnly: true;
    /** How a sync conflict (the server version moved on) is settled. Manual review by default; automatic resolution is off until an admin enables it. */
    conflictRule: {
      rule: 'manual_review' | 'server_wins' | 'client_wins' | 'last_write_wins';
      autoResolve: boolean;
      keepBothVersions: boolean;
      notifyOnConflict: boolean;
    };
  };
  connect: {
    chatEnabled: boolean;
    channelsEnabled: boolean;
    voiceNotesEnabled: boolean;
    callsEnabled: boolean;
    videoCallsEnabled: boolean;
    meetingsEnabled: boolean;
    screenShareEnabled: boolean;
    presenceEnabled: boolean;
    readReceiptsEnabled: boolean;
    calendarEnabled: boolean;
    emailInEnabled: boolean;
    emailOutEnabled: boolean;
    /** External channels stay off until an admin enables them with an allowlist. */
    whatsappEnabled: boolean;
    smsEnabled: boolean;
    telegramEnabled: boolean;
    callRecordingEnabled: boolean;
    messageEditWindowMinutes: number;
  };
  employee: {
    /** Open, create, assign and comment on tasks from the phone. */
    tasksEnabled: boolean;
    taskCreateEnabled: boolean;
    /** Approvals inbox; deciding is online-only, never queued offline. */
    approvalsEnabled: boolean;
    notificationsInboxEnabled: boolean;
    calendarEnabled: boolean;
    announcementsEnabled: boolean;
    documentsEnabled: boolean;
    documentUploadEnabled: boolean;
    searchEnabled: boolean;
    dashboardEnabled: boolean;
    myDayEnabled: boolean;
    delegationsEnabled: boolean;
    absenceRequestsEnabled: boolean;
    dailyPlanEnabled: boolean;
    issuesEnabled: boolean;
    fieldFormsEnabled: boolean;
    sitesEnabled: boolean;
    registersEnabled: boolean;
    knowledgeEnabled: boolean;
    weatherEnabled: boolean;
  };
  /** Role-aware companion interfaces (decision 557): one per role, off until enabled. */
  interfaces: MobileRoleInterfaces;
  server: {
    /** Production server origin the native app calls, e.g. https://pmis.example.com. Empty = same-origin web only; the native build takes it from the CONNECT_SERVER_URL build variable or the on-device runtime override. Admin-entered here, never coded. */
    productionUrl: string;
    /** API path appended to the production origin. */
    apiPath: string;
    /** Allow an on-device runtime server override (first-launch entry / deep link). OFF by default. */
    runtimeOverrideEnabled: boolean;
  };
  notifications: {
    pushEnabled: boolean;
    /** FCM (Android) sender. OFF by default; the admin enters the FCM service-account key and google-services.json from Settings > Connect > Mobile, sealed server-side. */
    fcmEnabled: boolean;
    fcmProjectId: string;
    /** google-services.json entered once from the settings screen and stored sealed on the server; only non-secret metadata lives here. */
    googleServices: {
      /** A google-services.json is stored sealed on the server and reused for every Android build. */
      configured: boolean;
      /** Firebase project id read from the stored file (metadata only). Empty = none stored. */
      projectId: string;
      /** Android package name read from the stored file (metadata only). Empty = none stored. */
      packageName: string;
      /** When the file was last entered (ISO, server-recorded). Empty = never. */
      uploadedAt: string;
    };
    /** APNs (iOS) sender. OFF by default; the admin enters the APNs key from Settings > Connect > Mobile, sealed server-side. */
    apnsEnabled: boolean;
    apnsSandbox: boolean;
    apnsTeamId: string;
    apnsKeyId: string;
    /** Push payloads carry IDs and type only; content is fetched after auth. */
    pushPayloadIdsOnly: true;
    /** Topics and methods come from the central notifications unit, never a second matrix. */
    centralUnitTopics: boolean;
    quietHoursEnabled: boolean;
    dndEscalationBypass: boolean;
  };
  capture: {
    gpsStampRequired: boolean;
    inAppCameraRequiredForProof: boolean;
    photoMaxMb: number;
    signatureRequired: boolean;
  };
  location: {
    trackingMode: 'off' | 'check_in' | 'shift' | 'live';
    geofenceEnabled: boolean;
    retentionDays: number;
  };
  accessibility: {
    arabicEnabled: boolean;
    englishEnabled: boolean;
    rtlEnabled: boolean;
    darkModeEnabled: boolean;
    fontScaleMaxPercent: number;
  };
  lifecycle: {
    minAppVersion: string;
    forcedUpgrade: boolean;
    maintenanceMode: boolean;
  };
  bearer: {
    /** The bearer-token write scope (ADR 0002 item 8): briefcase and push endpoints only. OFF by default. */
    writeScopeEnabled: boolean;
  };
  attendance: {
    /** GPS clock-in/clock-out surface in Connect Mobile. OFF by default; the server `attendance.config` switch must also be on. */
    enabled: boolean;
    clockInEnabled: boolean;
    clockOutEnabled: boolean;
    /** On-device geofence preview before the punch; the server re-checks distance and decides. */
    geofenceCheckEnabled: boolean;
    /** Default site radius in metres (5-5000). The server `attendance.config` radius_m / per-site site_radius is the authority when loaded. */
    radiusM: number;
    perSiteRadiusEnabled: boolean;
    /** Worst GPS accuracy in metres accepted at clock-in (5-1000); clock-out is never trapped by it. Server accuracy_floor_m is the authority when loaded. */
    accuracyThresholdM: number;
    /** Clock in/out away from the site (elsewhere). OFF by default. */
    offSiteClockEnabled: boolean;
    offSiteReasonRequired: boolean;
    offSiteApprovalRequired: boolean;
    /** Queue punches offline and sync them in order on reconnect (idempotency key = client action id). */
    offlineQueueEnabled: boolean;
    maxOfflineQueueAgeHours: number;
    syncOnReconnect: boolean;
    notificationsEnabled: boolean;
    notifyApproverOnOffSite: boolean;
    notifyEmployeeOnDecision: boolean;
    /** Topics and methods come from the central notifications unit, never a second matrix. */
    centralUnitTopics: true;
    /** Every punch, decision and adjustment is audited on the server; this can never be weakened. */
    auditTrailEnabled: true;
    /** Permission that reads attendance reports; punching is for oneself only. */
    readPermissionKey: 'attendance.read';
    /** Permission that changes attendance settings and decides off-site punches. */
    managePermissionKey: 'admin.settings';
    historyEnabled: boolean;
  };
  branding: {
    /** White-label native identity for the built app files, entered from Settings > Connect > Mobile.
     * OFF by default: the built-in Connect Mobile identity ships. When on, the next Build stamps the
     * names and colours below into the Android/iOS files (launcher name Arabic/English, splash and
     * icon background, theme colours); the bundle id stays distribution.bundleId. The in-app look
     * (logo, font, theme) stays the client branding of Settings > Client Setup, never duplicated here. */
    enabled: boolean;
    /** Launcher/display name (English). Empty = Connect Mobile. */
    appNameEn: string;
    /** Launcher/display name (Arabic). Empty = the English name. */
    appNameAr: string;
    /** Short name under the icon (English). Empty = the display name. */
    shortNameEn: string;
    /** Short name under the icon (Arabic). Empty = the Arabic display name. */
    shortNameAr: string;
    /** Primary theme colour (#rrggbb). Empty = built-in. */
    primaryColor: string;
    /** Accent theme colour (#rrggbb). Empty = built-in. */
    accentColor: string;
    /** App background colour behind the web view (#rrggbb). Empty = built-in. */
    backgroundColor: string;
    /** Splash/launch background colour (#rrggbb). Empty = the background colour. */
    splashColor: string;
    /** Launcher icon background colour (#rrggbb, Android adaptive icon). Empty = built-in. */
    iconBackgroundColor: string;
    /** Status-bar icon style over the primary colour. */
    statusBarStyle: 'default' | 'light' | 'dark';
  };
  release: {
    /** Android release signing and version/update governance for the
     * downloadable app files in the system's own App Marketplace. Signing is
     * OFF by default. Secret material (keystore, passwords) is never stored
     * in these settings or in the repository; only the non-secret state and
     * metadata live here. The iOS file is signed only when release.ios signing is enabled with a stored certificate and profile; otherwise it is the unsigned test build file. */
    android: {
      /** Android release signing with the admin keystore. OFF: debug/test signing only. */
      signingEnabled: boolean;
      /** Key alias inside the release keystore (metadata only, never the keystore or its passwords). */
      keystoreAlias: string;
      /** SHA-256 fingerprint of the release signing certificate, for assetlinks verification. */
      signingCertSha256: string;
      /** Signing key entered once from Settings > Connect > Mobile, then persisted
       * (sealed server-side, never in these settings) and reused for every build, so
       * the admin never enters it again. OFF by default. Only the non-secret metadata
       * below lives here. It signs builds distributed only through the system's own
       * App Marketplace. Changing the stored key breaks updates for installed apps. */
      keyGeneration: {
        /** Allow an admin to generate the release signing keystore from this screen. OFF by default. */
        enabled: boolean;
        /** RSA key size in bits for a generated key: 2048, 3072 or 4096. */
        keySizeBits: 2048 | 3072 | 4096;
        /** Generated certificate validity in years (1-50). */
        validityYears: number;
        /** Notify admins through the central notifications unit when a key is generated. OFF by default. */
        notifyOnGenerate: boolean;
        /** When a signing key was last generated (ISO timestamp, server-recorded metadata only). Empty = never. */
        lastGeneratedAt: string;
        /** SHA-256 fingerprint of the stored signing certificate (metadata only, never the key). Empty = none stored. */
        lastFingerprint: string;
        /** Serial number of the stored signing certificate (metadata only). Empty = none stored. */
        lastSerial: string;
        /** How the stored signing key entered the system. Empty = none stored. */
        source: '' | 'generated' | 'imported';
        /** A signing keystore is stored sealed on the server and reused for every build. */
        persisted: boolean;
        /** When the signing key was persisted (ISO, server-recorded). Empty = none. */
        persistedAt: string;
      };
    };
    ios: {
      /** iOS release signing with the admin certificate and provisioning profile. OFF: unsigned test build only. */
      signingEnabled: boolean;
      /** Apple Developer team id (metadata only, never the certificate or its password). */
      teamId: string;
      /** Signing style the release build uses when signing is enabled. */
      signingStyle: 'manual' | 'automatic';
      /** Distribution certificate entered once from the settings screen, stored sealed; metadata only here. */
      certificate: {
        configured: boolean;
        /** SHA-256 fingerprint of the stored certificate (metadata only). Empty = none stored. */
        fingerprint: string;
        /** Certificate expiry (ISO, server-recorded). Empty = none stored. */
        expiresAt: string;
        uploadedAt: string;
      };
      /** Provisioning profile entered once from the settings screen, stored sealed; metadata only here. */
      provisioningProfile: {
        configured: boolean;
        /** Profile name read from the stored file (metadata only). Empty = none stored. */
        name: string;
        expiresAt: string;
        uploadedAt: string;
      };
    };
    version: {
      versionName: string;
      versionCode: number;
      /** CI increments the build number on every release build. */
      autoIncrementBuildNumber: boolean;
      updateCheckEnabled: boolean;
      updatePromptMode: 'optional' | 'forced' | 'silent';
      releaseNotesAr: string;
      releaseNotesEn: string;
    };
    marketplace: {
      /** Release-card state: built (file exists) or test (installable test build). */
      androidState: 'built' | 'test';
      iosState: 'built' | 'test';
    };
  };
}

const DEFAULT_CONNECT_MOBILE_SETTINGS: ConnectMobileSettings = {
  enabled: false,
  killSwitch: false,
  installPrompt: true,
  distribution: {
    wrapper: 'capacitor',
    androidCapacitor: true,
    iosCapacitor: true,
    androidCardKey: 'mobile:connect-mobile-android',
    iosCardKey: 'mobile:connect-mobile-ios',
    androidPackageTypes: ['apk', 'aab'],
    iosPackageTypes: ['ipa'],
    bundleId: 'app.workspace.connect',
    directDownloadEnabled: false,
    mdmEnabled: false,
    updateChannel: 'stable',
  },
  auth: {
    biometricRequired: false,
    twoFactorRequired: false,
    pinFallbackAllowed: true,
    maxDevicesPerUser: 3,
    sessionIdleLockMinutes: 15,
    deviceAttestationRequired: true,
    jailbreakResponse: 'block',
  },
  offline: {
    enabled: true,
    briefcaseHorizonDays: 14,
    attachmentPolicy: 'thumbnails',
    maxBriefcaseMb: 512,
    wifiOnlySync: false,
    approvalsOnlineOnly: true,
    conflictRule: { rule: 'manual_review', autoResolve: false, keepBothVersions: true, notifyOnConflict: true },
  },
  connect: {
    chatEnabled: true,
    channelsEnabled: true,
    voiceNotesEnabled: true,
    callsEnabled: true,
    videoCallsEnabled: true,
    meetingsEnabled: true,
    screenShareEnabled: true,
    presenceEnabled: true,
    readReceiptsEnabled: true,
    calendarEnabled: true,
    emailInEnabled: false,
    emailOutEnabled: false,
    whatsappEnabled: false,
    smsEnabled: false,
    telegramEnabled: false,
    callRecordingEnabled: false,
    messageEditWindowMinutes: 15,
  },
  employee: {
    tasksEnabled: true,
    taskCreateEnabled: true,
    approvalsEnabled: true,
    notificationsInboxEnabled: true,
    calendarEnabled: true,
    announcementsEnabled: true,
    documentsEnabled: true,
    documentUploadEnabled: true,
    searchEnabled: true,
    dashboardEnabled: true,
    myDayEnabled: true,
    delegationsEnabled: true,
    absenceRequestsEnabled: true,
    dailyPlanEnabled: true,
    issuesEnabled: true,
    fieldFormsEnabled: true,
    sitesEnabled: true,
    registersEnabled: true,
    knowledgeEnabled: true,
    weatherEnabled: true,
  },
  interfaces: structuredClone(DEFAULT_MOBILE_ROLE_INTERFACES),
  server: {
    productionUrl: '',
    apiPath: '/api/v1',
    runtimeOverrideEnabled: false,
  },
  notifications: {
    pushEnabled: true,
    fcmEnabled: false,
    fcmProjectId: '',
    googleServices: { configured: false, projectId: '', packageName: '', uploadedAt: '' },
    apnsEnabled: false,
    apnsSandbox: false,
    apnsTeamId: '',
    apnsKeyId: '',
    pushPayloadIdsOnly: true,
    centralUnitTopics: true,
    quietHoursEnabled: true,
    dndEscalationBypass: true,
  },
  capture: {
    gpsStampRequired: false,
    inAppCameraRequiredForProof: false,
    photoMaxMb: 25,
    signatureRequired: false,
  },
  location: {
    trackingMode: 'off',
    geofenceEnabled: false,
    retentionDays: 90,
  },
  accessibility: {
    arabicEnabled: true,
    englishEnabled: true,
    rtlEnabled: true,
    darkModeEnabled: true,
    fontScaleMaxPercent: 200,
  },
  lifecycle: {
    minAppVersion: '0.1.0',
    forcedUpgrade: false,
    maintenanceMode: false,
  },
  bearer: {
    writeScopeEnabled: false,
  },
  attendance: {
    enabled: false,
    clockInEnabled: true,
    clockOutEnabled: true,
    geofenceCheckEnabled: true,
    radiusM: 50,
    perSiteRadiusEnabled: true,
    accuracyThresholdM: 100,
    offSiteClockEnabled: false,
    offSiteReasonRequired: true,
    offSiteApprovalRequired: true,
    offlineQueueEnabled: true,
    maxOfflineQueueAgeHours: 72,
    syncOnReconnect: true,
    notificationsEnabled: true,
    notifyApproverOnOffSite: true,
    notifyEmployeeOnDecision: true,
    centralUnitTopics: true,
    auditTrailEnabled: true,
    readPermissionKey: 'attendance.read',
    managePermissionKey: 'admin.settings',
    historyEnabled: true,
  },
  branding: {
    enabled: false,
    appNameEn: '',
    appNameAr: '',
    shortNameEn: '',
    shortNameAr: '',
    primaryColor: '',
    accentColor: '',
    backgroundColor: '',
    splashColor: '',
    iconBackgroundColor: '',
    statusBarStyle: 'default',
  },
  release: {
    android: {
      signingEnabled: false,
      keystoreAlias: 'connect-mobile',
      signingCertSha256: '',
      keyGeneration: {
        enabled: false,
        keySizeBits: 4096,
        validityYears: 25,
        notifyOnGenerate: false,
        lastGeneratedAt: '',
        lastFingerprint: '',
        lastSerial: '',
        source: '',
        persisted: false,
        persistedAt: '',
      },
    },
    ios: {
      signingEnabled: false,
      teamId: '',
      signingStyle: 'manual',
      certificate: { configured: false, fingerprint: '', expiresAt: '', uploadedAt: '' },
      provisioningProfile: { configured: false, name: '', expiresAt: '', uploadedAt: '' },
    },
    version: {
      versionName: '1.0.0',
      versionCode: 1,
      autoIncrementBuildNumber: false,
      updateCheckEnabled: true,
      updatePromptMode: 'optional',
      releaseNotesAr: '',
      releaseNotesEn: '',
    },
    marketplace: {
      androidState: 'test',
      iosState: 'built',
    },
  },
};

const clamp = (value: number, min: number, max: number, fallback: number): number =>
  Number.isFinite(value) ? Math.min(max, Math.max(min, Math.trunc(value))) : fallback;

/** Merge a stored partial value over the defaults, clamping every bounded number. Unknown keys are dropped. */
export function resolveConnectMobileSettings(stored: unknown): ConnectMobileSettings {
  const d = DEFAULT_CONNECT_MOBILE_SETTINGS;
  if (stored === null || typeof stored !== 'object') return structuredClone(d);
  const s = stored as Record<string, Record<string, unknown> | unknown>;
  const section = (name: string): Record<string, unknown> => {
    const v = s[name];
    return v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  };
  const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
  const text = (v: unknown, fallback: string): string =>
    typeof v === 'string' && v.trim() ? v.trim() : fallback;
  const distribution = section('distribution');
  const auth = section('auth');
  const offline = section('offline');
  const conflictRule = (
    offline.conflictRule !== null && typeof offline.conflictRule === 'object'
      ? (offline.conflictRule as Record<string, unknown>)
      : {}
  );
  const connect = section('connect');
  const employee = section('employee');
  const server = section('server');
  const interfaces = resolveMobileRoleInterfaces(s.interfaces);
  const notifications = section('notifications');
  const capture = section('capture');
  const location = section('location');
  const accessibility = section('accessibility');
  const lifecycle = section('lifecycle');
  const bearer = section('bearer');
  const attendance = section('attendance');
  const branding = section('branding');
  const release = section('release');
  const relAndroid = (release.android ?? {}) as Record<string, unknown>;
  const relKeyGen = (
    relAndroid.keyGeneration !== null && typeof relAndroid.keyGeneration === 'object'
      ? (relAndroid.keyGeneration as Record<string, unknown>)
      : {}
  );
  const relIos = (release.ios ?? {}) as Record<string, unknown>;
  const relIosCert = (
    relIos.certificate !== null && typeof relIos.certificate === 'object'
      ? (relIos.certificate as Record<string, unknown>)
      : {}
  );
  const relIosProfile = (
    relIos.provisioningProfile !== null && typeof relIos.provisioningProfile === 'object'
      ? (relIos.provisioningProfile as Record<string, unknown>)
      : {}
  );
  const notifGoogle = (
    notifications.googleServices !== null && typeof notifications.googleServices === 'object'
      ? (notifications.googleServices as Record<string, unknown>)
      : {}
  );
  const relVersion = (release.version ?? {}) as Record<string, unknown>;
  const relMarket = (release.marketplace ?? {}) as Record<string, unknown>;
  const optText = (v: unknown): string => (typeof v === 'string' ? v.trim().slice(0, 4000) : '');
  const httpsUrl = (v: unknown): string => {
    if (typeof v !== 'string') return '';
    try { const u = new URL(v.trim()); return u.protocol === 'https:' ? u.origin : ''; } catch { return ''; }
  };
  const apiPath = (v: unknown): string =>
    typeof v === 'string' && /^\/[A-Za-z0-9._~/-]*$/.test(v.trim()) && !v.includes('..') ? v.trim().replace(/^\/{2,}$/, '').replace(/([^/])\/+$/, '$1') || '/api/v1' : '/api/v1';
  const cardState = (v: unknown, fallback: 'built' | 'test'): 'built' | 'test' =>
    v === 'built' || v === 'test' ? v : fallback;
  const color = (v: unknown): string =>
    typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v.trim()) ? v.trim().toLowerCase() : '';

  const androidPackages = Array.isArray(distribution.androidPackageTypes)
    ? distribution.androidPackageTypes.filter((p): p is 'apk' | 'aab' => p === 'apk' || p === 'aab')
    : [];
  return {
    enabled: bool(s.enabled, d.enabled),
    killSwitch: bool(s.killSwitch, d.killSwitch),
    installPrompt: bool(s.installPrompt, d.installPrompt),
    distribution: {
      wrapper: 'capacitor',
      androidCapacitor: bool(distribution.androidCapacitor, d.distribution.androidCapacitor),
      iosCapacitor: bool(distribution.iosCapacitor, d.distribution.iosCapacitor),
      androidCardKey: text(distribution.androidCardKey, d.distribution.androidCardKey),
      iosCardKey: text(distribution.iosCardKey, d.distribution.iosCardKey),
      androidPackageTypes: androidPackages.length ? [...new Set(androidPackages)] : [...d.distribution.androidPackageTypes],
      iosPackageTypes: ['ipa'],
      bundleId: text(distribution.bundleId, d.distribution.bundleId),
      directDownloadEnabled: bool(distribution.directDownloadEnabled, d.distribution.directDownloadEnabled),
      mdmEnabled: bool(distribution.mdmEnabled, d.distribution.mdmEnabled),
      updateChannel: distribution.updateChannel === 'beta' ? 'beta' : 'stable',
    },
    auth: {
      biometricRequired: bool(auth.biometricRequired, d.auth.biometricRequired),
      twoFactorRequired: bool(auth.twoFactorRequired, d.auth.twoFactorRequired),
      pinFallbackAllowed: bool(auth.pinFallbackAllowed, d.auth.pinFallbackAllowed),
      maxDevicesPerUser: clamp(Number(auth.maxDevicesPerUser), 1, 10, d.auth.maxDevicesPerUser),
      sessionIdleLockMinutes: clamp(Number(auth.sessionIdleLockMinutes), 1, 240, d.auth.sessionIdleLockMinutes),
      deviceAttestationRequired: bool(auth.deviceAttestationRequired, d.auth.deviceAttestationRequired),
      jailbreakResponse:
        auth.jailbreakResponse === 'warn' || auth.jailbreakResponse === 'allow' ? auth.jailbreakResponse : 'block',
    },
    offline: {
      enabled: bool(offline.enabled, d.offline.enabled),
      briefcaseHorizonDays: clamp(Number(offline.briefcaseHorizonDays), 1, 90, d.offline.briefcaseHorizonDays),
      attachmentPolicy:
        offline.attachmentPolicy === 'none' || offline.attachmentPolicy === 'full'
          ? offline.attachmentPolicy
          : 'thumbnails',
      maxBriefcaseMb: clamp(Number(offline.maxBriefcaseMb), 16, 4096, d.offline.maxBriefcaseMb),
      wifiOnlySync: bool(offline.wifiOnlySync, d.offline.wifiOnlySync),
      approvalsOnlineOnly: true,
      conflictRule: {
        rule:
          conflictRule.rule === 'server_wins' ||
          conflictRule.rule === 'client_wins' ||
          conflictRule.rule === 'last_write_wins'
            ? conflictRule.rule
            : 'manual_review',
        autoResolve: bool(conflictRule.autoResolve, d.offline.conflictRule.autoResolve),
        keepBothVersions: bool(conflictRule.keepBothVersions, d.offline.conflictRule.keepBothVersions),
        notifyOnConflict: bool(conflictRule.notifyOnConflict, d.offline.conflictRule.notifyOnConflict),
      },
    },
    connect: {
      chatEnabled: bool(connect.chatEnabled, d.connect.chatEnabled),
      channelsEnabled: bool(connect.channelsEnabled, d.connect.channelsEnabled),
      voiceNotesEnabled: bool(connect.voiceNotesEnabled, d.connect.voiceNotesEnabled),
      callsEnabled: bool(connect.callsEnabled, d.connect.callsEnabled),
      videoCallsEnabled: bool(connect.videoCallsEnabled, d.connect.videoCallsEnabled),
      meetingsEnabled: bool(connect.meetingsEnabled, d.connect.meetingsEnabled),
      screenShareEnabled: bool(connect.screenShareEnabled, d.connect.screenShareEnabled),
      presenceEnabled: bool(connect.presenceEnabled, d.connect.presenceEnabled),
      readReceiptsEnabled: bool(connect.readReceiptsEnabled, d.connect.readReceiptsEnabled),
      calendarEnabled: bool(connect.calendarEnabled, d.connect.calendarEnabled),
      emailInEnabled: bool(connect.emailInEnabled, d.connect.emailInEnabled),
      emailOutEnabled: bool(connect.emailOutEnabled, d.connect.emailOutEnabled),
      whatsappEnabled: bool(connect.whatsappEnabled, d.connect.whatsappEnabled),
      smsEnabled: bool(connect.smsEnabled, d.connect.smsEnabled),
      telegramEnabled: bool(connect.telegramEnabled, d.connect.telegramEnabled),
      callRecordingEnabled: bool(connect.callRecordingEnabled, d.connect.callRecordingEnabled),
      messageEditWindowMinutes: clamp(
        Number(connect.messageEditWindowMinutes),
        0,
        1440,
        d.connect.messageEditWindowMinutes,
      ),
    },
    employee: {
      tasksEnabled: bool(employee.tasksEnabled, d.employee.tasksEnabled),
      taskCreateEnabled: bool(employee.taskCreateEnabled, d.employee.taskCreateEnabled),
      approvalsEnabled: bool(employee.approvalsEnabled, d.employee.approvalsEnabled),
      notificationsInboxEnabled: bool(employee.notificationsInboxEnabled, d.employee.notificationsInboxEnabled),
      calendarEnabled: bool(employee.calendarEnabled, d.employee.calendarEnabled),
      announcementsEnabled: bool(employee.announcementsEnabled, d.employee.announcementsEnabled),
      documentsEnabled: bool(employee.documentsEnabled, d.employee.documentsEnabled),
      documentUploadEnabled: bool(employee.documentUploadEnabled, d.employee.documentUploadEnabled),
      searchEnabled: bool(employee.searchEnabled, d.employee.searchEnabled),
      dashboardEnabled: bool(employee.dashboardEnabled, d.employee.dashboardEnabled),
      myDayEnabled: bool(employee.myDayEnabled, d.employee.myDayEnabled),
      delegationsEnabled: bool(employee.delegationsEnabled, d.employee.delegationsEnabled),
      absenceRequestsEnabled: bool(employee.absenceRequestsEnabled, d.employee.absenceRequestsEnabled),
      dailyPlanEnabled: bool(employee.dailyPlanEnabled, d.employee.dailyPlanEnabled),
      issuesEnabled: bool(employee.issuesEnabled, d.employee.issuesEnabled),
      fieldFormsEnabled: bool(employee.fieldFormsEnabled, d.employee.fieldFormsEnabled),
      sitesEnabled: bool(employee.sitesEnabled, d.employee.sitesEnabled),
      registersEnabled: bool(employee.registersEnabled, d.employee.registersEnabled),
      knowledgeEnabled: bool(employee.knowledgeEnabled, d.employee.knowledgeEnabled),
      weatherEnabled: bool(employee.weatherEnabled, d.employee.weatherEnabled),
    },
    interfaces,
    server: {
      productionUrl: httpsUrl(server.productionUrl),
      apiPath: apiPath(server.apiPath),
      runtimeOverrideEnabled: bool(server.runtimeOverrideEnabled, d.server.runtimeOverrideEnabled),
    },
    notifications: {
      pushEnabled: bool(notifications.pushEnabled, d.notifications.pushEnabled),
      fcmEnabled: bool(notifications.fcmEnabled, d.notifications.fcmEnabled),
      fcmProjectId: optText(notifications.fcmProjectId).slice(0, 64),
      googleServices: {
        configured: bool(notifGoogle.configured, d.notifications.googleServices.configured),
        projectId: optText(notifGoogle.projectId).slice(0, 64),
        packageName: optText(notifGoogle.packageName).slice(0, 128),
        uploadedAt: optText(notifGoogle.uploadedAt),
      },
      apnsEnabled: bool(notifications.apnsEnabled, d.notifications.apnsEnabled),
      apnsSandbox: bool(notifications.apnsSandbox, d.notifications.apnsSandbox),
      apnsTeamId: optText(notifications.apnsTeamId).slice(0, 32),
      apnsKeyId: optText(notifications.apnsKeyId).slice(0, 32),
      pushPayloadIdsOnly: true,
      centralUnitTopics: true,
      quietHoursEnabled: bool(notifications.quietHoursEnabled, d.notifications.quietHoursEnabled),
      dndEscalationBypass: bool(notifications.dndEscalationBypass, d.notifications.dndEscalationBypass),
    },
    capture: {
      gpsStampRequired: bool(capture.gpsStampRequired, d.capture.gpsStampRequired),
      inAppCameraRequiredForProof: bool(capture.inAppCameraRequiredForProof, d.capture.inAppCameraRequiredForProof),
      photoMaxMb: clamp(Number(capture.photoMaxMb), 1, 100, d.capture.photoMaxMb),
      signatureRequired: bool(capture.signatureRequired, d.capture.signatureRequired),
    },
    location: {
      trackingMode:
        location.trackingMode === 'check_in' || location.trackingMode === 'shift' || location.trackingMode === 'live'
          ? location.trackingMode
          : 'off',
      geofenceEnabled: bool(location.geofenceEnabled, d.location.geofenceEnabled),
      retentionDays: clamp(Number(location.retentionDays), 1, 3650, d.location.retentionDays),
    },
    accessibility: {
      arabicEnabled: bool(accessibility.arabicEnabled, d.accessibility.arabicEnabled),
      englishEnabled: bool(accessibility.englishEnabled, d.accessibility.englishEnabled),
      rtlEnabled: bool(accessibility.rtlEnabled, d.accessibility.rtlEnabled),
      darkModeEnabled: bool(accessibility.darkModeEnabled, d.accessibility.darkModeEnabled),
      fontScaleMaxPercent: clamp(
        Number(accessibility.fontScaleMaxPercent),
        100,
        300,
        d.accessibility.fontScaleMaxPercent,
      ),
    },
    lifecycle: {
      minAppVersion: text(lifecycle.minAppVersion, d.lifecycle.minAppVersion),
      forcedUpgrade: bool(lifecycle.forcedUpgrade, d.lifecycle.forcedUpgrade),
      maintenanceMode: bool(lifecycle.maintenanceMode, d.lifecycle.maintenanceMode),
    },
    bearer: {
      writeScopeEnabled: bool(bearer.writeScopeEnabled, d.bearer.writeScopeEnabled),
    },
    attendance: {
      enabled: bool(attendance.enabled, d.attendance.enabled),
      clockInEnabled: bool(attendance.clockInEnabled, d.attendance.clockInEnabled),
      clockOutEnabled: bool(attendance.clockOutEnabled, d.attendance.clockOutEnabled),
      geofenceCheckEnabled: bool(attendance.geofenceCheckEnabled, d.attendance.geofenceCheckEnabled),
      radiusM: clamp(Number(attendance.radiusM), 5, 5000, d.attendance.radiusM),
      perSiteRadiusEnabled: bool(attendance.perSiteRadiusEnabled, d.attendance.perSiteRadiusEnabled),
      accuracyThresholdM: clamp(Number(attendance.accuracyThresholdM), 5, 1000, d.attendance.accuracyThresholdM),
      offSiteClockEnabled: bool(attendance.offSiteClockEnabled, d.attendance.offSiteClockEnabled),
      offSiteReasonRequired: bool(attendance.offSiteReasonRequired, d.attendance.offSiteReasonRequired),
      offSiteApprovalRequired: bool(attendance.offSiteApprovalRequired, d.attendance.offSiteApprovalRequired),
      offlineQueueEnabled: bool(attendance.offlineQueueEnabled, d.attendance.offlineQueueEnabled),
      maxOfflineQueueAgeHours: clamp(Number(attendance.maxOfflineQueueAgeHours), 1, 720, d.attendance.maxOfflineQueueAgeHours),
      syncOnReconnect: bool(attendance.syncOnReconnect, d.attendance.syncOnReconnect),
      notificationsEnabled: bool(attendance.notificationsEnabled, d.attendance.notificationsEnabled),
      notifyApproverOnOffSite: bool(attendance.notifyApproverOnOffSite, d.attendance.notifyApproverOnOffSite),
      notifyEmployeeOnDecision: bool(attendance.notifyEmployeeOnDecision, d.attendance.notifyEmployeeOnDecision),
      centralUnitTopics: true,
      auditTrailEnabled: true,
      readPermissionKey: 'attendance.read',
      managePermissionKey: 'admin.settings',
      historyEnabled: bool(attendance.historyEnabled, d.attendance.historyEnabled),
    },
    branding: {
      enabled: bool(branding.enabled, d.branding.enabled),
      appNameEn: optText(branding.appNameEn).slice(0, 60),
      appNameAr: optText(branding.appNameAr).slice(0, 60),
      shortNameEn: optText(branding.shortNameEn).slice(0, 24),
      shortNameAr: optText(branding.shortNameAr).slice(0, 24),
      primaryColor: color(branding.primaryColor),
      accentColor: color(branding.accentColor),
      backgroundColor: color(branding.backgroundColor),
      splashColor: color(branding.splashColor),
      iconBackgroundColor: color(branding.iconBackgroundColor),
      statusBarStyle:
        branding.statusBarStyle === 'light' || branding.statusBarStyle === 'dark'
          ? branding.statusBarStyle
          : 'default',
    },
    release: {
      android: {
        signingEnabled: bool(relAndroid.signingEnabled, d.release.android.signingEnabled),
        keystoreAlias: text(relAndroid.keystoreAlias, d.release.android.keystoreAlias),
        signingCertSha256: optText(relAndroid.signingCertSha256),
        keyGeneration: {
          enabled: bool(relKeyGen.enabled, d.release.android.keyGeneration.enabled),
          // The settings screen's select stores a string; accept it and the numeric form alike.
          keySizeBits: [2048, 3072, 4096].includes(Number(relKeyGen.keySizeBits))
            ? (Number(relKeyGen.keySizeBits) as 2048 | 3072 | 4096)
            : d.release.android.keyGeneration.keySizeBits,
          validityYears: clamp(Number(relKeyGen.validityYears), 1, 50, d.release.android.keyGeneration.validityYears),
          notifyOnGenerate: bool(relKeyGen.notifyOnGenerate, d.release.android.keyGeneration.notifyOnGenerate),
          lastGeneratedAt: optText(relKeyGen.lastGeneratedAt),
          lastFingerprint: optText(relKeyGen.lastFingerprint),
          lastSerial: optText(relKeyGen.lastSerial),
          source: relKeyGen.source === 'generated' || relKeyGen.source === 'imported' ? relKeyGen.source : '',
          persisted: bool(relKeyGen.persisted, d.release.android.keyGeneration.persisted),
          persistedAt: optText(relKeyGen.persistedAt),
        },
      },
      ios: {
        signingEnabled: bool(relIos.signingEnabled, d.release.ios.signingEnabled),
        teamId: optText(relIos.teamId).slice(0, 32),
        signingStyle: relIos.signingStyle === 'automatic' ? 'automatic' : 'manual',
        certificate: {
          configured: bool(relIosCert.configured, d.release.ios.certificate.configured),
          fingerprint: optText(relIosCert.fingerprint),
          expiresAt: optText(relIosCert.expiresAt),
          uploadedAt: optText(relIosCert.uploadedAt),
        },
        provisioningProfile: {
          configured: bool(relIosProfile.configured, d.release.ios.provisioningProfile.configured),
          name: optText(relIosProfile.name).slice(0, 256),
          expiresAt: optText(relIosProfile.expiresAt),
          uploadedAt: optText(relIosProfile.uploadedAt),
        },
      },
      version: {
        versionName: text(relVersion.versionName, d.release.version.versionName),
        versionCode: clamp(Number(relVersion.versionCode), 1, 2100000000, d.release.version.versionCode),
        autoIncrementBuildNumber: bool(relVersion.autoIncrementBuildNumber, d.release.version.autoIncrementBuildNumber),
        updateCheckEnabled: bool(relVersion.updateCheckEnabled, d.release.version.updateCheckEnabled),
        updatePromptMode:
          relVersion.updatePromptMode === 'forced' || relVersion.updatePromptMode === 'silent'
            ? relVersion.updatePromptMode
            : 'optional',
        releaseNotesAr: optText(relVersion.releaseNotesAr),
        releaseNotesEn: optText(relVersion.releaseNotesEn),
      },
      marketplace: {
        androidState: cardState(relMarket.androidState, d.release.marketplace.androidState),
        iosState: cardState(relMarket.iosState, d.release.marketplace.iosState),
      },
    },
  };
}

/** The stored `mobile.features` value: mirror keys plus the full contract. */
export interface ConnectMobileFeatures {
  enabled: boolean;
  install_prompt: boolean;
  android_capacitor: boolean;
  ios_capacitor: boolean;
  settings: ConnectMobileSettings;
  /** Flat server view derived from the contract, plus the push provider switches/identifiers beside it. */
  kill_switch: boolean;
  offline_enabled: boolean;
  offline_conflict_rule: ConnectMobileSettings['offline']['conflictRule'];
  bearer_write_enabled: boolean;
  max_devices_per_user: number;
  push_enabled: boolean;
  push_bundle_id: string;
  push_apns_enabled: boolean;
  push_fcm_enabled: boolean;
  push_apns_sandbox: boolean;
  push_apns_team_id: string;
  push_apns_key_id: string;
  push_fcm_project_id: string;
  version: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string } | null;
  can_edit?: boolean;
}

export type ConnectMobileFeaturesValue = Pick<
  ConnectMobileFeatures,
  | 'enabled' | 'install_prompt' | 'android_capacitor' | 'ios_capacitor' | 'settings'
  | 'push_apns_enabled' | 'push_fcm_enabled' | 'push_apns_sandbox'
  | 'push_apns_team_id' | 'push_apns_key_id' | 'push_fcm_project_id'
>;

/** Build the stored value from the contract, keeping the mirror keys in step. */
export function connectMobileValue(settings: ConnectMobileSettings): ConnectMobileFeaturesValue {
  const resolved = resolveConnectMobileSettings(settings);
  return {
    enabled: resolved.enabled,
    install_prompt: resolved.installPrompt,
    android_capacitor: resolved.distribution.androidCapacitor,
    ios_capacitor: resolved.distribution.iosCapacitor,
    settings: resolved,
    push_apns_enabled: resolved.notifications.apnsEnabled,
    push_fcm_enabled: resolved.notifications.fcmEnabled,
    push_apns_sandbox: resolved.notifications.apnsSandbox,
    push_apns_team_id: resolved.notifications.apnsTeamId,
    push_apns_key_id: resolved.notifications.apnsKeyId,
    push_fcm_project_id: resolved.notifications.fcmProjectId,
  };
}

export const CONNECT_MOBILE_SEED: ConnectMobileFeaturesValue = connectMobileValue(
  structuredClone(DEFAULT_CONNECT_MOBILE_SETTINGS),
);

export const useConnectMobileFeatures = () =>
  useQuery({ queryKey: ['connect-mobile-features'], queryFn: () => api.get<ConnectMobileFeatures>('/settings/connect-mobile-features') });

export const useSaveConnectMobileFeatures = () => {
  const qc = useQueryClient();
  return useMutation<ConnectMobileFeatures, ApiError, { value: ConnectMobileFeaturesValue; reason: string; version: number }>({
    mutationFn: (v) => api.put<ConnectMobileFeatures>('/settings/connect-mobile-features', { version: v.version, body: { value: v.value, reason: v.reason } }),
    onSuccess: (r) => qc.setQueryData(['connect-mobile-features'], r),
  });
};

/** Register this device's APNs/FCM token with the server registry (own device only). */
export const registerConnectMobileDevice = (body: {
  device_id: string; platform: 'ios' | 'android'; push_token: string; app_version?: string; locale?: string;
}) => api.post<{ id: string; device_id: string; platform: string; count: number }>('/connect-mobile/push/register', { body });

/** A signing keystore file handed to the browser as a download, with its certificate fingerprint. */
export interface ConnectMobileSigningKey {
  filename: string;
  /** SHA-256 fingerprint of the signing certificate, from the response header. */
  fingerprint: string;
}

/**
 * Generate the Android release signing keystore (Settings > Connect > Mobile,
 * `release.android.keyGeneration`). Entered once: the server stores it sealed
 * and reuses it for every build, and also answers with the .p12 file as a
 * download plus the certificate fingerprint in `X-Signing-Cert-Sha256`.
 * Replacing a stored key needs `confirmChange` — changing the signing key
 * breaks updates for installed apps. Distribution is through the system's
 * own App Marketplace only.
 */
export async function generateConnectMobileSigningKey(
  password: string, reason: string, confirmChange = false,
): Promise<ConnectMobileSigningKey> {
  const { filename, headers } = await postBlobDownload('/settings/connect-mobile-signing-key/generate', {
    body: { password, reason, confirmChange },
    fallbackFilename: 'connect-mobile-release.p12',
  });
  return { filename, fingerprint: headers.get('X-Signing-Cert-Sha256') ?? '' };
}

/** The stored signing-key state the server reports after an import. */
export interface ConnectMobileSigningKeyImport {
  fingerprint?: string;
  serial?: string;
  alias?: string;
  source?: 'generated' | 'imported';
  persisted?: boolean;
  lastGeneratedAt?: string;
}

/**
 * Import an existing .p12 signing keystore once (base64 file content, its
 * password and key alias); the server stores it sealed and reuses it for
 * every build. Replacing a stored key needs `confirmChange`.
 */
export const importConnectMobileSigningKey = (body: {
  keystoreBase64: string; password: string; alias: string; reason: string; confirmChange: boolean;
}) => api.post<ConnectMobileSigningKeyImport>('/settings/connect-mobile-signing-key/import', { body });

/** Delete the stored signing key (sealed store and metadata removed together), audited with the reason. */
export const deleteConnectMobileSigningKey = (reason: string) =>
  api.post<{ persisted?: boolean }>('/settings/connect-mobile-signing-key/delete', { body: { reason } });

/** Export the stored signing keystore as a .p12 download (backup copy), audited with the reason. */
export async function exportConnectMobileSigningKey(reason: string): Promise<ConnectMobileSigningKey> {
  const { filename, headers } = await postBlobDownload('/settings/connect-mobile-signing-key/export', {
    body: { reason },
    fallbackFilename: 'connect-mobile-release.p12',
  });
  return { filename, fingerprint: headers.get('X-Signing-Cert-Sha256') ?? '' };
}

/** Which push provider keys and mobile build files are entered. Booleans and metadata only; never a key. */
interface ConnectMobilePushKeysState {
  apns_configured: boolean;
  fcm_configured: boolean;
  google_services_configured?: boolean;
  ios_certificate_configured?: boolean;
  ios_profile_configured?: boolean;
  updated_at?: string | null;
  can_edit?: boolean;
}

export const useConnectMobilePushKeys = () =>
  useQuery({
    queryKey: ['connect-mobile-push-keys'],
    queryFn: () => api.get<ConnectMobilePushKeysState>('/settings/connect-mobile-push-keys'),
  });

/**
 * Enter (or clear, with key null) a push provider key from the settings
 * screen. The server validates and seals it; it is never returned.
 */
export function setConnectMobilePushKey(
  provider: 'apns' | 'fcm',
  key: string | null,
  reason: string,
): Promise<ConnectMobilePushKeysState> {
  return api.put<ConnectMobilePushKeysState>('/settings/connect-mobile-push-keys', {
    body: { provider, key, reason },
  });
}

/**
 * Enter (or clear, with an empty string) google-services.json from the
 * settings screen. The server validates its structure, seals it, and records
 * the non-secret project/package metadata in the settings contract.
 */
export function setConnectMobileGoogleServices(
  googleServicesJson: string,
  reason: string,
): Promise<ConnectMobilePushKeysState> {
  return api.put<ConnectMobilePushKeysState>('/settings/connect-mobile-google-services', {
    body: { google_services_json: googleServicesJson || null, reason },
  });
}

interface ConnectMobileIosSigningInput {
  /** Base64 .p12 distribution certificate, '' to clear, absent to leave unchanged. */
  certificateBase64?: string;
  certificatePassword?: string;
  /** Base64 .mobileprovision profile, '' to clear, absent to leave unchanged. */
  provisioningProfileBase64?: string;
  reason: string;
}

/**
 * Enter (or clear) the iOS distribution certificate and provisioning profile
 * from the settings screen. The server validates and seals them and records
 * the non-secret metadata in the settings contract.
 */
export function setConnectMobileIosSigning(
  input: ConnectMobileIosSigningInput,
): Promise<ConnectMobilePushKeysState> {
  return api.put<ConnectMobilePushKeysState>('/settings/connect-mobile-ios-signing', {
    body: {
      certificate_base64: input.certificateBase64 === undefined ? undefined : input.certificateBase64 || null,
      certificate_password: input.certificatePassword,
      provisioning_profile_base64:
        input.provisioningProfileBase64 === undefined ? undefined : input.provisioningProfileBase64 || null,
      reason: input.reason,
    },
  });
}

/** One activation test result: ok plus a plain detail; never a secret. */
interface ConnectMobileTestResult { provider: string; ok: boolean; detail: string; checked_at: string }

/** One real test push to the admin's own devices, per provider; counts and detail only. */
interface ConnectMobileTestSendResult {
  ok: boolean;
  apns: { devices: number; sent: number; failed: number; detail: string };
  fcm: { devices: number; sent: number; failed: number; detail: string };
  checked_at: string;
}

export function testSendConnectMobilePush(): Promise<ConnectMobileTestSendResult> {
  return api.post<ConnectMobileTestSendResult>('/settings/connect-mobile-test-send', { body: {} });
}

export function testConnectMobile(
  provider: 'apns' | 'fcm' | 'google_services' | 'ios_signing' | 'android_signing' | 'build',
): Promise<ConnectMobileTestResult> {
  return api.post<ConnectMobileTestResult>('/settings/connect-mobile-test', { body: { provider } });
}

interface ConnectMobileBuildConfig {
  enabled: boolean; owner: string; repo: string; ref: string; server_url: string;
  android_workflow: string; ios_workflow: string; token_configured: boolean; can_edit?: boolean;
}

export const useConnectMobileBuild = () =>
  useQuery({
    queryKey: ['connect-mobile-build'],
    queryFn: () => api.get<ConnectMobileBuildConfig>('/settings/connect-mobile-build'),
  });

export function setConnectMobileBuild(input: {
  enabled: boolean; owner: string; repo: string; ref: string; serverUrl: string;
  androidWorkflow: string; iosWorkflow: string; token?: string | null; reason: string;
}): Promise<ConnectMobileBuildConfig> {
  return api.put<ConnectMobileBuildConfig>('/settings/connect-mobile-build', {
    body: {
      enabled: input.enabled, owner: input.owner, repo: input.repo, ref: input.ref,
      server_url: input.serverUrl, android_workflow: input.androidWorkflow,
      ios_workflow: input.iosWorkflow, token: input.token, reason: input.reason,
    },
  });
}

export function dispatchConnectMobileBuild(
  platform: 'android' | 'ios', reason: string,
): Promise<{ platform: string; dispatched: boolean; workflow: string; ref: string }> {
  return api.post('/settings/connect-mobile-build/dispatch', { body: { platform, reason } });
}
