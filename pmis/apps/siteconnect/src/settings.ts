/**
 * SiteConnect settings contract (slice 1).
 *
 * SiteConnect is listed, installed and enabled from the App Marketplace
 * (سوق الإضافات). These settings are the single source the marketplace card,
 * the system settings screen and the mobile client all read; there is no
 * second copy. External channels are OFF by default and only an admin can
 * enable them. Approvals are online-only and can never be weakened offline.
 */
export interface SiteConnectSettings {
  /** Marketplace install/enable switch. Default off until an admin enables it. */
  enabled: boolean;
  /** Emergency kill switch: stops new sign-in, push and sync; never deletes data or pending work. */
  killSwitch: boolean;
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
  };
  connect: {
    chatEnabled: boolean;
    channelsEnabled: boolean;
    voiceNotesEnabled: boolean;
    callsEnabled: boolean;
    calendarEnabled: boolean;
    emailInEnabled: boolean;
    /** External channels stay off until an admin enables them with an allowlist. */
    whatsappEnabled: boolean;
    smsEnabled: boolean;
    telegramEnabled: boolean;
    callRecordingEnabled: boolean;
    messageEditWindowMinutes: number;
  };
  notifications: {
    pushEnabled: boolean;
    /** Push payloads carry IDs and type only; content is fetched after auth. */
    pushPayloadIdsOnly: true;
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
  lifecycle: {
    minAppVersion: string;
    forcedUpgrade: boolean;
    maintenanceMode: boolean;
  };
  bearer: {
    /** The bearer write scope (ADR 0002 item 8): briefcase and push endpoints only. OFF by default. */
    writeScopeEnabled: boolean;
  };
}

export const DEFAULT_SITECONNECT_SETTINGS: SiteConnectSettings = {
  enabled: false,
  killSwitch: false,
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
  },
  connect: {
    chatEnabled: true,
    channelsEnabled: true,
    voiceNotesEnabled: true,
    callsEnabled: true,
    calendarEnabled: true,
    emailInEnabled: false,
    whatsappEnabled: false,
    smsEnabled: false,
    telegramEnabled: false,
    callRecordingEnabled: false,
    messageEditWindowMinutes: 15,
  },
  notifications: {
    pushEnabled: true,
    pushPayloadIdsOnly: true,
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
  lifecycle: {
    minAppVersion: '0.1.0',
    forcedUpgrade: false,
    maintenanceMode: false,
  },
  bearer: {
    writeScopeEnabled: false,
  },
};

const clamp = (value: number, min: number, max: number, fallback: number): number =>
  Number.isFinite(value) ? Math.min(max, Math.max(min, Math.trunc(value))) : fallback;

/** Merge a stored partial value over the defaults, clamping every bounded number. Unknown keys are dropped. */
export function resolveSiteConnectSettings(stored: unknown): SiteConnectSettings {
  const d = DEFAULT_SITECONNECT_SETTINGS;
  if (stored === null || typeof stored !== 'object') return structuredClone(d);
  const s = stored as Record<string, Record<string, unknown> | unknown>;
  const section = (name: string): Record<string, unknown> => {
    const v = s[name];
    return v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  };
  const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
  const auth = section('auth');
  const offline = section('offline');
  const connect = section('connect');
  const notifications = section('notifications');
  const capture = section('capture');
  const location = section('location');
  const lifecycle = section('lifecycle');
  const bearer = section('bearer');
  return {
    enabled: bool(s.enabled, d.enabled),
    killSwitch: bool(s.killSwitch, d.killSwitch),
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
    },
    connect: {
      chatEnabled: bool(connect.chatEnabled, d.connect.chatEnabled),
      channelsEnabled: bool(connect.channelsEnabled, d.connect.channelsEnabled),
      voiceNotesEnabled: bool(connect.voiceNotesEnabled, d.connect.voiceNotesEnabled),
      callsEnabled: bool(connect.callsEnabled, d.connect.callsEnabled),
      calendarEnabled: bool(connect.calendarEnabled, d.connect.calendarEnabled),
      emailInEnabled: bool(connect.emailInEnabled, d.connect.emailInEnabled),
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
    notifications: {
      pushEnabled: bool(notifications.pushEnabled, d.notifications.pushEnabled),
      pushPayloadIdsOnly: true,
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
    lifecycle: {
      minAppVersion:
        typeof lifecycle.minAppVersion === 'string' && lifecycle.minAppVersion.trim()
          ? lifecycle.minAppVersion.trim()
          : d.lifecycle.minAppVersion,
      forcedUpgrade: bool(lifecycle.forcedUpgrade, d.lifecycle.forcedUpgrade),
      maintenanceMode: bool(lifecycle.maintenanceMode, d.lifecycle.maintenanceMode),
    },
    bearer: {
      writeScopeEnabled: bool(bearer.writeScopeEnabled, d.bearer.writeScopeEnabled),
    },
  };
}

/** A client may sign in and sync only when installed/enabled and the kill switch is off. */
export const siteConnectAccessAllowed = (s: SiteConnectSettings): boolean => s.enabled && !s.killSwitch;
