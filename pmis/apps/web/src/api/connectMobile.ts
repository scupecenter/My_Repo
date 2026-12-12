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
 * (IPA), bundle id `app.sham.connect`, marketplace cards
 * `mobile:connect-mobile-android` / `mobile:connect-mobile-ios`.
 */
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
    /** FCM (Android) sender placeholder. OFF by default; needs google-services.json sealed as a CI secret and the admin-entered FCM key. */
    fcmEnabled: boolean;
    fcmProjectId: string;
    /** APNs (iOS) sender placeholder. OFF by default; needs the Apple account, APNs key and entitlements. */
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
  release: {
    /** Release signing, store listing and version/update governance. Signing and
     * store switches are OFF by default. Secret material (keystore, certificate,
     * provisioning profile, passwords) is never stored in these settings or in
     * the repository: an admin seals it as CI secrets (names below); only the
     * non-secret state and metadata live here. */
    android: {
      /** Official release signing with the admin keystore. OFF: debug/test signing only. */
      signingEnabled: boolean;
      /** Key alias inside the release keystore (metadata only, never the keystore or its passwords). */
      keystoreAlias: string;
      /** SHA-256 fingerprint of the release signing certificate, for assetlinks/store verification. */
      signingCertSha256: string;
      /** Google Play release track used when store listing is enabled. */
      playTrack: 'internal' | 'closed' | 'open' | 'production';
      /** Publish to Google Play. OFF by default; needs the Play Console account (external). */
      playListingEnabled: boolean;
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
      /** Official signing with the Apple distribution certificate. OFF: unsigned build only. */
      signingEnabled: boolean;
      /** Apple Developer team id (metadata only). Empty until the Apple account exists (external). */
      teamId: string;
      /** Distribution certificate name as recorded by the admin (metadata only, never the certificate). */
      distributionCertificateName: string;
      /** Provisioning profile name as recorded by the admin (metadata only, never the profile). */
      provisioningProfileName: string;
      /** Distribute through TestFlight. OFF by default; needs the Apple account (external). */
      testFlightEnabled: boolean;
      /** Publish to the App Store. OFF by default; needs the Apple account (external). */
      appStoreListingEnabled: boolean;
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
      /** Release-card state: built (file exists), test (installable test build), official (signed store release). */
      androidState: 'built' | 'test' | 'official';
      iosState: 'built' | 'test' | 'official';
    };
    store: {
      nameAr: string;
      nameEn: string;
      shortDescriptionAr: string;
      shortDescriptionEn: string;
      fullDescriptionAr: string;
      fullDescriptionEn: string;
      category: string;
      keywordsAr: string;
      keywordsEn: string;
      privacyUrl: string;
      supportUrl: string;
      marketingUrl: string;
      /** Screenshot slots prepared per form factor (0-10 each); the images are store assets, uploaded at listing time. */
      screenshotsAndroidPhone: number;
      screenshotsAndroidTablet: number;
      screenshotsIosPhone: number;
      screenshotsIosTablet: number;
    };
  };
}

export const DEFAULT_CONNECT_MOBILE_SETTINGS: ConnectMobileSettings = {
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
    bundleId: 'app.sham.connect',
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
  server: {
    productionUrl: '',
    apiPath: '/api/v1',
    runtimeOverrideEnabled: false,
  },
  notifications: {
    pushEnabled: true,
    fcmEnabled: false,
    fcmProjectId: '',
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
  release: {
    android: {
      signingEnabled: false,
      keystoreAlias: 'connect-mobile',
      signingCertSha256: '',
      playTrack: 'internal',
      playListingEnabled: false,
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
      distributionCertificateName: '',
      provisioningProfileName: '',
      testFlightEnabled: false,
      appStoreListingEnabled: false,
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
    store: {
      nameAr: 'كونكت موبايل',
      nameEn: 'Connect Mobile',
      shortDescriptionAr: '',
      shortDescriptionEn: '',
      fullDescriptionAr: '',
      fullDescriptionEn: '',
      category: 'business',
      keywordsAr: '',
      keywordsEn: '',
      privacyUrl: '',
      supportUrl: '',
      marketingUrl: '',
      screenshotsAndroidPhone: 0,
      screenshotsAndroidTablet: 0,
      screenshotsIosPhone: 0,
      screenshotsIosTablet: 0,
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
  const notifications = section('notifications');
  const capture = section('capture');
  const location = section('location');
  const accessibility = section('accessibility');
  const lifecycle = section('lifecycle');
  const bearer = section('bearer');
  const attendance = section('attendance');
  const release = section('release');
  const relAndroid = (release.android ?? {}) as Record<string, unknown>;
  const relKeyGen = (
    relAndroid.keyGeneration !== null && typeof relAndroid.keyGeneration === 'object'
      ? (relAndroid.keyGeneration as Record<string, unknown>)
      : {}
  );
  const relIos = (release.ios ?? {}) as Record<string, unknown>;
  const relVersion = (release.version ?? {}) as Record<string, unknown>;
  const relMarket = (release.marketplace ?? {}) as Record<string, unknown>;
  const relStore = (release.store ?? {}) as Record<string, unknown>;
  const optText = (v: unknown): string => (typeof v === 'string' ? v.trim().slice(0, 4000) : '');
  const httpsUrl = (v: unknown): string => {
    if (typeof v !== 'string') return '';
    try { const u = new URL(v.trim()); return u.protocol === 'https:' ? u.origin : ''; } catch { return ''; }
  };
  const apiPath = (v: unknown): string =>
    typeof v === 'string' && /^\/[A-Za-z0-9._~/-]*$/.test(v.trim()) && !v.includes('..') ? v.trim().replace(/\/+$/, '') || '/api/v1' : '/api/v1';
  const cardState = (v: unknown, fallback: 'built' | 'test' | 'official'): 'built' | 'test' | 'official' =>
    v === 'built' || v === 'test' || v === 'official' ? v : fallback;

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
    server: {
      productionUrl: httpsUrl(server.productionUrl),
      apiPath: apiPath(server.apiPath),
      runtimeOverrideEnabled: bool(server.runtimeOverrideEnabled, d.server.runtimeOverrideEnabled),
    },
    notifications: {
      pushEnabled: bool(notifications.pushEnabled, d.notifications.pushEnabled),
      fcmEnabled: bool(notifications.fcmEnabled, d.notifications.fcmEnabled),
      fcmProjectId: optText(notifications.fcmProjectId).slice(0, 64),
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
    release: {
      android: {
        signingEnabled: bool(relAndroid.signingEnabled, d.release.android.signingEnabled),
        keystoreAlias: text(relAndroid.keystoreAlias, d.release.android.keystoreAlias),
        signingCertSha256: optText(relAndroid.signingCertSha256),
        playTrack:
          relAndroid.playTrack === 'closed' || relAndroid.playTrack === 'open' || relAndroid.playTrack === 'production'
            ? relAndroid.playTrack
            : 'internal',
        playListingEnabled: bool(relAndroid.playListingEnabled, d.release.android.playListingEnabled),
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
        teamId: optText(relIos.teamId),
        distributionCertificateName: optText(relIos.distributionCertificateName),
        provisioningProfileName: optText(relIos.provisioningProfileName),
        testFlightEnabled: bool(relIos.testFlightEnabled, d.release.ios.testFlightEnabled),
        appStoreListingEnabled: bool(relIos.appStoreListingEnabled, d.release.ios.appStoreListingEnabled),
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
      store: {
        nameAr: text(relStore.nameAr, d.release.store.nameAr),
        nameEn: text(relStore.nameEn, d.release.store.nameEn),
        shortDescriptionAr: optText(relStore.shortDescriptionAr),
        shortDescriptionEn: optText(relStore.shortDescriptionEn),
        fullDescriptionAr: optText(relStore.fullDescriptionAr),
        fullDescriptionEn: optText(relStore.fullDescriptionEn),
        category: text(relStore.category, d.release.store.category),
        keywordsAr: optText(relStore.keywordsAr),
        keywordsEn: optText(relStore.keywordsEn),
        privacyUrl: optText(relStore.privacyUrl),
        supportUrl: optText(relStore.supportUrl),
        marketingUrl: optText(relStore.marketingUrl),
        screenshotsAndroidPhone: clamp(Number(relStore.screenshotsAndroidPhone), 0, 10, 0),
        screenshotsAndroidTablet: clamp(Number(relStore.screenshotsAndroidTablet), 0, 10, 0),
        screenshotsIosPhone: clamp(Number(relStore.screenshotsIosPhone), 0, 10, 0),
        screenshotsIosTablet: clamp(Number(relStore.screenshotsIosTablet), 0, 10, 0),
      },
    },
  };
}

/** A client may sign in and sync only when installed/enabled and the kill switch is off. */
export const connectMobileAccessAllowed = (s: ConnectMobileSettings): boolean => s.enabled && !s.killSwitch;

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
/** The admin-entered APNs/FCM provider keys (9732): write-only, the state carries booleans only. */
export interface ConnectMobilePushKeys {
  apns_configured: boolean;
  fcm_configured: boolean;
  apns_env_configured: boolean;
  fcm_env_configured: boolean;
  updated_at: string | null;
  can_edit: boolean;
}

export const useConnectMobilePushKeys = () =>
  useQuery({ queryKey: ['connect-mobile-push-keys'], queryFn: () => api.get<ConnectMobilePushKeys>('/settings/connect-mobile-push-keys') });

export const useSaveConnectMobilePushKey = () => {
  const qc = useQueryClient();
  return useMutation<ConnectMobilePushKeys, ApiError, { provider: 'apns' | 'fcm'; key: string | null; reason: string }>({
    mutationFn: (v) => api.put<ConnectMobilePushKeys>('/settings/connect-mobile-push-keys', { body: v }),
    onSuccess: (r) => qc.setQueryData(['connect-mobile-push-keys'], r),
  });
};

export interface ConnectMobileDevice {
  id: string;
  device_id: string;
  platform: 'ios' | 'android';
  app_version: string | null;
  locale: string | null;
  last_seen_at: string;
  last_pushed_at: string | null;
}

/** Register this device's APNs/FCM token with the server registry (own device only). */
export const registerConnectMobileDevice = (body: {
  device_id: string; platform: 'ios' | 'android'; push_token: string; app_version?: string; locale?: string;
}) => api.post<{ id: string; device_id: string; platform: string; count: number }>('/connect-mobile/push/register', { body });

export const unregisterConnectMobileDevice = (device_id: string) =>
  api.post<{ removed: number; count: number }>('/connect-mobile/push/unregister', { body: { device_id } });

export const listConnectMobileDevices = () =>
  api.get<{ items: ConnectMobileDevice[] }>('/connect-mobile/devices');

export interface ConnectMobileSyncAnswer {
  id: string;
  kind: string;
  state: 'done' | 'attention';
  reason: string | null;
  replayed: boolean;
}

/** Send queued offline actions; the server ledger answers per action and a replay returns the first answer. */
export const sendConnectMobileSyncActions = (actions: Array<{
  id: string; kind: string; group_id?: string; payload?: Record<string, unknown>;
}>) => api.post<{ items: ConnectMobileSyncAnswer[] }>('/connect-mobile/sync/actions', { body: { actions } });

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

/** Export the stored signing keystore as a .p12 download (backup copy), audited with the reason. */
export async function exportConnectMobileSigningKey(reason: string): Promise<ConnectMobileSigningKey> {
  const { filename, headers } = await postBlobDownload('/settings/connect-mobile-signing-key/export', {
    body: { reason },
    fallbackFilename: 'connect-mobile-release.p12',
  });
  return { filename, fingerprint: headers.get('X-Signing-Cert-Sha256') ?? '' };
}
