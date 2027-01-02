import { useQueryClient } from '@tanstack/react-query';
import { Smartphone } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';
import { downloadUrl, mobileInstallUrl, useMobileAppReleases, type MobileAppFile } from '@/api/mobileApp';
import {
  connectMobileValue,
  deleteConnectMobileSigningKey,
  exportConnectMobileSigningKey,
  generateConnectMobileSigningKey,
  importConnectMobileSigningKey,
  resolveConnectMobileSettings,
  dispatchConnectMobileBuild,
  setConnectMobileBuild,
  setConnectMobileGoogleServices,
  setConnectMobileIosSigning,
  setConnectMobilePushKey,
  testConnectMobile,
  testSendConnectMobilePush,
  useConnectMobileBuild,
  useConnectMobileFeatures,
  useConnectMobilePushKeys,
  useSaveConnectMobileFeatures,
  type ConnectMobileSettings,
} from '@/api/connectMobile';
import { errText, FormDialog } from '@/components/FormDialog';
import { QrCode } from '@/components/TwoFactor';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { Select } from '@/components/ui/Select';

type FieldKind = 'bool' | 'num' | 'text' | 'color' | 'sel' | 'locked-bool' | 'locked-text' | 'packages' | 'list';
interface FieldDef { path: string; kind: FieldKind; min?: number; max?: number; options?: string[] }
interface SectionDef { key: string; fields: FieldDef[] }

/**
 * Every leaf of the Connect Mobile settings contract, in screen order. The
 * screen renders from this table so no contract field can exist without an
 * editable control here; locked rows are the invariants the resolver forces
 * (one Capacitor wrapper, approvals online-only, push payloads IDs-only,
 * central notifications unit topics, iOS package type IPA).
 */
const SECTIONS: SectionDef[] = [
  {
    "key": "general",
    "fields": [
      {
        "path": "enabled",
        "kind": "bool"
      },
      {
        "path": "killSwitch",
        "kind": "bool"
      },
      {
        "path": "installPrompt",
        "kind": "bool"
      }
    ]
  },
  {
    "key": "distribution",
    "fields": [
      {
        "path": "distribution.wrapper",
        "kind": "locked-text"
      },
      {
        "path": "distribution.androidCapacitor",
        "kind": "bool"
      },
      {
        "path": "distribution.iosCapacitor",
        "kind": "bool"
      },
      {
        "path": "distribution.androidCardKey",
        "kind": "text"
      },
      {
        "path": "distribution.iosCardKey",
        "kind": "text"
      },
      {
        "path": "distribution.androidPackageTypes",
        "kind": "packages"
      },
      {
        "path": "distribution.iosPackageTypes",
        "kind": "locked-text"
      },
      {
        "path": "distribution.bundleId",
        "kind": "text"
      },
      {
        "path": "distribution.directDownloadEnabled",
        "kind": "bool"
      },
      {
        "path": "distribution.mdmEnabled",
        "kind": "bool"
      },
      {
        "path": "distribution.updateChannel",
        "kind": "sel",
        "options": [
          "stable",
          "beta"
        ]
      }
    ]
  },
  {
    "key": "auth",
    "fields": [
      {
        "path": "auth.biometricRequired",
        "kind": "bool"
      },
      {
        "path": "auth.twoFactorRequired",
        "kind": "bool"
      },
      {
        "path": "auth.pinFallbackAllowed",
        "kind": "bool"
      },
      {
        "path": "auth.maxDevicesPerUser",
        "kind": "num",
        "min": 1,
        "max": 10
      },
      {
        "path": "auth.sessionIdleLockMinutes",
        "kind": "num",
        "min": 1,
        "max": 240
      },
      {
        "path": "auth.deviceAttestationRequired",
        "kind": "bool"
      },
      {
        "path": "auth.jailbreakResponse",
        "kind": "sel",
        "options": [
          "block",
          "warn",
          "allow"
        ]
      }
    ]
  },
  {
    "key": "offline",
    "fields": [
      {
        "path": "offline.enabled",
        "kind": "bool"
      },
      {
        "path": "offline.briefcaseHorizonDays",
        "kind": "num",
        "min": 1,
        "max": 90
      },
      {
        "path": "offline.attachmentPolicy",
        "kind": "sel",
        "options": [
          "none",
          "thumbnails",
          "full"
        ]
      },
      {
        "path": "offline.maxBriefcaseMb",
        "kind": "num",
        "min": 16,
        "max": 4096
      },
      {
        "path": "offline.wifiOnlySync",
        "kind": "bool"
      },
      {
        "path": "offline.approvalsOnlineOnly",
        "kind": "locked-bool"
      },
      {
        "path": "offline.conflictRule.rule",
        "kind": "sel",
        "options": [
          "manual_review",
          "server_wins",
          "client_wins",
          "last_write_wins"
        ]
      },
      {
        "path": "offline.conflictRule.autoResolve",
        "kind": "bool"
      },
      {
        "path": "offline.conflictRule.keepBothVersions",
        "kind": "bool"
      },
      {
        "path": "offline.conflictRule.notifyOnConflict",
        "kind": "bool"
      }
    ]
  },
  {
    "key": "connect",
    "fields": [
      {
        "path": "connect.chatEnabled",
        "kind": "bool"
      },
      {
        "path": "connect.channelsEnabled",
        "kind": "bool"
      },
      {
        "path": "connect.voiceNotesEnabled",
        "kind": "bool"
      },
      {
        "path": "connect.callsEnabled",
        "kind": "bool"
      },
      {
        "path": "connect.videoCallsEnabled",
        "kind": "bool"
      },
      {
        "path": "connect.meetingsEnabled",
        "kind": "bool"
      },
      {
        "path": "connect.screenShareEnabled",
        "kind": "bool"
      },
      {
        "path": "connect.presenceEnabled",
        "kind": "bool"
      },
      {
        "path": "connect.readReceiptsEnabled",
        "kind": "bool"
      },
      {
        "path": "connect.calendarEnabled",
        "kind": "bool"
      },
      {
        "path": "connect.emailInEnabled",
        "kind": "bool"
      },
      {
        "path": "connect.emailOutEnabled",
        "kind": "bool"
      },
      {
        "path": "connect.whatsappEnabled",
        "kind": "bool"
      },
      {
        "path": "connect.smsEnabled",
        "kind": "bool"
      },
      {
        "path": "connect.telegramEnabled",
        "kind": "bool"
      },
      {
        "path": "connect.callRecordingEnabled",
        "kind": "bool"
      },
      {
        "path": "connect.messageEditWindowMinutes",
        "kind": "num",
        "min": 0,
        "max": 1440
      }
    ]
  },
  {
    "key": "employee",
    "fields": [
      {
        "path": "employee.tasksEnabled",
        "kind": "bool"
      },
      {
        "path": "employee.taskCreateEnabled",
        "kind": "bool"
      },
      {
        "path": "employee.approvalsEnabled",
        "kind": "bool"
      },
      {
        "path": "employee.notificationsInboxEnabled",
        "kind": "bool"
      },
      {
        "path": "employee.calendarEnabled",
        "kind": "bool"
      },
      {
        "path": "employee.announcementsEnabled",
        "kind": "bool"
      },
      {
        "path": "employee.documentsEnabled",
        "kind": "bool"
      },
      {
        "path": "employee.documentUploadEnabled",
        "kind": "bool"
      },
      {
        "path": "employee.searchEnabled",
        "kind": "bool"
      },
      {
        "path": "employee.dashboardEnabled",
        "kind": "bool"
      },
      {
        "path": "employee.myDayEnabled",
        "kind": "bool"
      },
      {
        "path": "employee.delegationsEnabled",
        "kind": "bool"
      },
      {
        "path": "employee.absenceRequestsEnabled",
        "kind": "bool"
      },
      {
        "path": "employee.dailyPlanEnabled",
        "kind": "bool"
      },
      {
        "path": "employee.issuesEnabled",
        "kind": "bool"
      },
      {
        "path": "employee.fieldFormsEnabled",
        "kind": "bool"
      },
      {
        "path": "employee.sitesEnabled",
        "kind": "bool"
      },
      {
        "path": "employee.registersEnabled",
        "kind": "bool"
      },
      {
        "path": "employee.knowledgeEnabled",
        "kind": "bool"
      },
      {
        "path": "employee.weatherEnabled",
        "kind": "bool"
      }
    ]
  },
  {
    "key": "interfaces",
    "fields": [
      {
        "path": "interfaces.field.enabled",
        "kind": "bool"
      },
      {
        "path": "interfaces.field.tabOrder",
        "kind": "list"
      },
      {
        "path": "interfaces.field.startRoute",
        "kind": "sel",
        "options": [
          "/field",
          "/my-work",
          "/sites",
          "/inbox",
          "/connect/chat",
          "/attendance"
        ]
      },
      {
        "path": "interfaces.field.executivePulse",
        "kind": "locked-bool"
      },
      {
        "path": "interfaces.field.geofenceQcEnabled",
        "kind": "bool"
      },
      {
        "path": "interfaces.field.offlineEnabled",
        "kind": "bool"
      },
      {
        "path": "interfaces.contractor.enabled",
        "kind": "bool"
      },
      {
        "path": "interfaces.contractor.tabOrder",
        "kind": "list"
      },
      {
        "path": "interfaces.contractor.startRoute",
        "kind": "sel",
        "options": [
          "/portal",
          "/sites",
          "/inbox"
        ]
      },
      {
        "path": "interfaces.contractor.executivePulse",
        "kind": "locked-bool"
      },
      {
        "path": "interfaces.contractor.geofenceQcEnabled",
        "kind": "bool"
      },
      {
        "path": "interfaces.contractor.offlineEnabled",
        "kind": "bool"
      },
      {
        "path": "interfaces.reviewer.enabled",
        "kind": "bool"
      },
      {
        "path": "interfaces.reviewer.tabOrder",
        "kind": "list"
      },
      {
        "path": "interfaces.reviewer.startRoute",
        "kind": "sel",
        "options": [
          "/approvals",
          "/inbox",
          "/my-work",
          "/dashboard",
          "/sites"
        ]
      },
      {
        "path": "interfaces.reviewer.executivePulse",
        "kind": "locked-bool"
      },
      {
        "path": "interfaces.reviewer.geofenceQcEnabled",
        "kind": "bool"
      },
      {
        "path": "interfaces.reviewer.offlineEnabled",
        "kind": "locked-bool"
      },
      {
        "path": "interfaces.executive.enabled",
        "kind": "bool"
      },
      {
        "path": "interfaces.executive.tabOrder",
        "kind": "list"
      },
      {
        "path": "interfaces.executive.startRoute",
        "kind": "sel",
        "options": [
          "/dashboard",
          "/steering-committee",
          "/approvals",
          "/inbox",
          "/my-work"
        ]
      },
      {
        "path": "interfaces.executive.executivePulse",
        "kind": "bool"
      },
      {
        "path": "interfaces.executive.geofenceQcEnabled",
        "kind": "bool"
      },
      {
        "path": "interfaces.executive.offlineEnabled",
        "kind": "locked-bool"
      }
    ]
  },
  {
    "key": "server",
    "fields": [
      { "path": "server.productionUrl", "kind": "text" },
      { "path": "server.apiPath", "kind": "text" },
      { "path": "server.runtimeOverrideEnabled", "kind": "bool" }
    ]
  },
  {
    "key": "notifications",
    "fields": [
      {
        "path": "notifications.pushEnabled",
        "kind": "bool"
      },
      { "path": "notifications.fcmEnabled", "kind": "bool" },
      { "path": "notifications.fcmProjectId", "kind": "text" },
      { "path": "notifications.apnsEnabled", "kind": "bool" },
      { "path": "notifications.apnsSandbox", "kind": "bool" },
      { "path": "notifications.apnsTeamId", "kind": "text" },
      { "path": "notifications.apnsKeyId", "kind": "text" },
      { "path": "notifications.googleServices.configured", "kind": "locked-bool" },
      { "path": "notifications.googleServices.projectId", "kind": "locked-text" },
      { "path": "notifications.googleServices.packageName", "kind": "locked-text" },
      { "path": "notifications.googleServices.uploadedAt", "kind": "locked-text" },
      {
        "path": "notifications.pushPayloadIdsOnly",
        "kind": "locked-bool"
      },
      {
        "path": "notifications.centralUnitTopics",
        "kind": "locked-bool"
      },
      {
        "path": "notifications.quietHoursEnabled",
        "kind": "bool"
      },
      {
        "path": "notifications.dndEscalationBypass",
        "kind": "bool"
      }
    ]
  },
  {
    "key": "capture",
    "fields": [
      {
        "path": "capture.gpsStampRequired",
        "kind": "bool"
      },
      {
        "path": "capture.inAppCameraRequiredForProof",
        "kind": "bool"
      },
      {
        "path": "capture.photoMaxMb",
        "kind": "num",
        "min": 1,
        "max": 100
      },
      {
        "path": "capture.signatureRequired",
        "kind": "bool"
      }
    ]
  },
  {
    "key": "location",
    "fields": [
      {
        "path": "location.trackingMode",
        "kind": "sel",
        "options": [
          "off",
          "check_in",
          "shift",
          "live"
        ]
      },
      {
        "path": "location.geofenceEnabled",
        "kind": "bool"
      },
      {
        "path": "location.retentionDays",
        "kind": "num",
        "min": 1,
        "max": 3650
      }
    ]
  },
  {
    "key": "accessibility",
    "fields": [
      {
        "path": "accessibility.arabicEnabled",
        "kind": "bool"
      },
      {
        "path": "accessibility.englishEnabled",
        "kind": "bool"
      },
      {
        "path": "accessibility.rtlEnabled",
        "kind": "bool"
      },
      {
        "path": "accessibility.darkModeEnabled",
        "kind": "bool"
      },
      {
        "path": "accessibility.fontScaleMaxPercent",
        "kind": "num",
        "min": 100,
        "max": 300
      }
    ]
  },
  {
    "key": "lifecycle",
    "fields": [
      {
        "path": "lifecycle.minAppVersion",
        "kind": "text"
      },
      {
        "path": "lifecycle.forcedUpgrade",
        "kind": "bool"
      },
      {
        "path": "lifecycle.maintenanceMode",
        "kind": "bool"
      }
    ]
  },
  {
    "key": "bearer",
    "fields": [
      {
        "path": "bearer.writeScopeEnabled",
        "kind": "bool"
      }
    ]
  },
  {
    "key": "attendance",
    "fields": [
      {
        "path": "attendance.enabled",
        "kind": "bool"
      },
      {
        "path": "attendance.clockInEnabled",
        "kind": "bool"
      },
      {
        "path": "attendance.clockOutEnabled",
        "kind": "bool"
      },
      {
        "path": "attendance.geofenceCheckEnabled",
        "kind": "bool"
      },
      {
        "path": "attendance.radiusM",
        "kind": "num",
        "min": 5,
        "max": 5000
      },
      {
        "path": "attendance.perSiteRadiusEnabled",
        "kind": "bool"
      },
      {
        "path": "attendance.accuracyThresholdM",
        "kind": "num",
        "min": 5,
        "max": 1000
      },
      {
        "path": "attendance.offSiteClockEnabled",
        "kind": "bool"
      },
      {
        "path": "attendance.offSiteReasonRequired",
        "kind": "bool"
      },
      {
        "path": "attendance.offSiteApprovalRequired",
        "kind": "bool"
      },
      {
        "path": "attendance.offlineQueueEnabled",
        "kind": "bool"
      },
      {
        "path": "attendance.maxOfflineQueueAgeHours",
        "kind": "num",
        "min": 1,
        "max": 720
      },
      {
        "path": "attendance.syncOnReconnect",
        "kind": "bool"
      },
      {
        "path": "attendance.notificationsEnabled",
        "kind": "bool"
      },
      {
        "path": "attendance.notifyApproverOnOffSite",
        "kind": "bool"
      },
      {
        "path": "attendance.notifyEmployeeOnDecision",
        "kind": "bool"
      },
      {
        "path": "attendance.centralUnitTopics",
        "kind": "locked-bool"
      },
      {
        "path": "attendance.auditTrailEnabled",
        "kind": "locked-bool"
      },
      {
        "path": "attendance.readPermissionKey",
        "kind": "locked-text"
      },
      {
        "path": "attendance.managePermissionKey",
        "kind": "locked-text"
      },
      {
        "path": "attendance.historyEnabled",
        "kind": "bool"
      }
    ]
  },
  {
    "key": "branding",
    "fields": [
      {
        "path": "branding.enabled",
        "kind": "bool"
      },
      {
        "path": "branding.appNameEn",
        "kind": "text"
      },
      {
        "path": "branding.appNameAr",
        "kind": "text"
      },
      {
        "path": "branding.shortNameEn",
        "kind": "text"
      },
      {
        "path": "branding.shortNameAr",
        "kind": "text"
      },
      {
        "path": "branding.primaryColor",
        "kind": "color"
      },
      {
        "path": "branding.accentColor",
        "kind": "color"
      },
      {
        "path": "branding.backgroundColor",
        "kind": "color"
      },
      {
        "path": "branding.splashColor",
        "kind": "color"
      },
      {
        "path": "branding.iconBackgroundColor",
        "kind": "color"
      },
      {
        "path": "branding.statusBarStyle",
        "kind": "sel",
        "options": [
          "default",
          "light",
          "dark"
        ]
      }
    ]
  },
  {
    "key": "release",
    "fields": [
      {
        "path": "release.android.signingEnabled",
        "kind": "bool"
      },
      {
        "path": "release.android.keystoreAlias",
        "kind": "text"
      },
      {
        "path": "release.android.signingCertSha256",
        "kind": "text"
      },
      {
        "path": "release.android.keyGeneration.enabled",
        "kind": "bool"
      },
      {
        "path": "release.android.keyGeneration.keySizeBits",
        "kind": "sel",
        "options": [
          "2048",
          "3072",
          "4096"
        ]
      },
      {
        "path": "release.android.keyGeneration.validityYears",
        "kind": "num",
        "min": 1,
        "max": 50
      },
      {
        "path": "release.android.keyGeneration.notifyOnGenerate",
        "kind": "bool"
      },
      {
        "path": "release.android.keyGeneration.lastGeneratedAt",
        "kind": "locked-text"
      },
      {
        "path": "release.android.keyGeneration.lastFingerprint",
        "kind": "locked-text"
      },
      {
        "path": "release.android.keyGeneration.lastSerial",
        "kind": "locked-text"
      },
      {
        "path": "release.android.keyGeneration.source",
        "kind": "locked-text"
      },
      {
        "path": "release.android.keyGeneration.persisted",
        "kind": "locked-bool"
      },
      { "path": "release.ios.signingEnabled", "kind": "bool" },
      { "path": "release.ios.teamId", "kind": "text" },
      { "path": "release.ios.signingStyle", "kind": "sel", "options": ["manual", "automatic"] },
      { "path": "release.ios.certificate.configured", "kind": "locked-bool" },
      { "path": "release.ios.certificate.fingerprint", "kind": "locked-text" },
      { "path": "release.ios.certificate.expiresAt", "kind": "locked-text" },
      { "path": "release.ios.certificate.uploadedAt", "kind": "locked-text" },
      { "path": "release.ios.provisioningProfile.configured", "kind": "locked-bool" },
      { "path": "release.ios.provisioningProfile.name", "kind": "locked-text" },
      { "path": "release.ios.provisioningProfile.expiresAt", "kind": "locked-text" },
      { "path": "release.ios.provisioningProfile.uploadedAt", "kind": "locked-text" },
      {
        "path": "release.version.versionName",
        "kind": "text"
      },
      {
        "path": "release.version.versionCode",
        "kind": "num",
        "min": 1,
        "max": 2100000000
      },
      {
        "path": "release.version.autoIncrementBuildNumber",
        "kind": "bool"
      },
      {
        "path": "release.version.updateCheckEnabled",
        "kind": "bool"
      },
      {
        "path": "release.version.updatePromptMode",
        "kind": "sel",
        "options": [
          "optional",
          "forced",
          "silent"
        ]
      },
      {
        "path": "release.version.releaseNotesAr",
        "kind": "text"
      },
      {
        "path": "release.version.releaseNotesEn",
        "kind": "text"
      },
      {
        "path": "release.marketplace.androidState",
        "kind": "sel",
        "options": [
          "built",
          "test"
        ]
      },
      {
        "path": "release.marketplace.iosState",
        "kind": "sel",
        "options": [
          "built",
          "test"
        ]
      },
    ]
  }
];

const getPath = (obj: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((acc, k) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[k] : undefined), obj);

function setPath(obj: ConnectMobileSettings, path: string, value: unknown): ConnectMobileSettings {
  const next = structuredClone(obj) as unknown as Record<string, unknown>;
  const parts = path.split('.');
  let cur = next;
  for (const part of parts.slice(0, -1)) cur = cur[part] as Record<string, unknown>;
  cur[parts[parts.length - 1]!] = value;
  return resolveConnectMobileSettings(next);
}

const testidOf = (path: string) => `cmset-f-${path.replaceAll('.', '-')}`;

/**
 * Settings > Connect > Mobile (migration 9732, contract 0.15.9732): the one
 * Connect Mobile settings screen. The full contract is editable here —
 * communication, employee services, auth/device, offline briefcase, capture,
 * location, GPS clock-in/clock-out attendance, Arabic/English/RTL accessibility, the emergency kill switch,
 * push, the bearer-token write scope and the App Marketplace release cards.
 * Off by default; external channels (WhatsApp/SMS/Telegram), location
 * tracking and the bearer-token write scope stay off until an admin enables
 * them. Capacitor is the one native wrapper (Android APK/AAB, iOS IPA,
 * bundle id app.workspace.connect). A change takes a reason and a step-up and is
 * audited (who, when, old and new value); read-only without the
 * admin.settings right. Notification topics/methods stay in the central
 * notifications unit and release records in Marketplace approvals — linked
 * below, never duplicated here.
 */
export function ConnectMobileSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useConnectMobileFeatures(), set = useSaveConnectMobileFeatures();
  const [draft, setDraft] = useState<ConnectMobileSettings | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="cmset-loading" />;
  const cur = q.data;
  const base = resolveConnectMobileSettings(cur.settings ?? {
    enabled: cur.enabled,
    installPrompt: cur.install_prompt,
    distribution: { androidCapacitor: cur.android_capacitor, iosCapacitor: cur.ios_capacitor },
  });
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = cur.can_edit === false;
  const save = (reason: string, done: (ok: boolean) => void) =>
    set.mutate(
      { version: cur.version, value: connectMobileValue(v), reason },
      { onSuccess: () => { setDraft(null); done(true); }, onError: () => done(false) },
    );

  const field = (f: FieldDef) => {
    const label = t(`cmset.f.${f.path}`);
    const value = getPath(v, f.path);
    const disabled = ro || f.kind.startsWith('locked');
    if (f.kind === 'bool' || f.kind === 'locked-bool') {
      return (
        <label key={f.path} className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" data-testid={testidOf(f.path)} disabled={disabled}
            checked={value === true} onChange={(e) => setDraft(setPath(v, f.path, e.target.checked))} />
          <span className="font-semibold">{label}</span>
        </label>
      );
    }
    if (f.kind === 'packages') {
      const selected = Array.isArray(value) ? (value as string[]) : [];
      return (
        <div key={f.path} className="text-sm">
          <span className="font-semibold">{label}</span>
          <span className="ms-3 inline-flex gap-3">
            {['apk', 'aab'].map((pkg) => (
              <label key={pkg} className="inline-flex items-center gap-1">
                <input type="checkbox" data-testid={`${testidOf(f.path)}-${pkg}`} disabled={ro}
                  checked={selected.includes(pkg)}
                  onChange={(e) => setDraft(setPath(v, f.path, e.target.checked ? [...selected, pkg] : selected.filter((p) => p !== pkg)))} />
                {pkg.toUpperCase()}
              </label>
            ))}
          </span>
        </div>
      );
    }
    if (f.kind === 'list') {
      const selected = Array.isArray(value) ? (value as string[]) : [];
      return (
        <label key={f.path} className="block text-sm">
          <span className="font-semibold">{label}</span>
          {/* Uncontrolled while typing (the resolver drops unknown tabs, which would eat keystrokes); commits on blur. */}
          <input type="text" dir="ltr" className="input ms-2 w-72 max-w-full" data-testid={testidOf(f.path)} disabled={ro}
            key={selected.join(',')} defaultValue={selected.join(', ')}
            onBlur={(e) => setDraft(setPath(v, f.path, e.target.value.split(',').map((x) => x.trim()).filter(Boolean)))} />
        </label>
      );
    }
    if (f.kind === 'sel') {
      return (
        <label key={f.path} className="block text-sm">
          <span className="font-semibold">{label}</span>
          <Select className="input ms-2" data-testid={testidOf(f.path)} disabled={ro} value={String(value ?? '')}
            onChange={(e) => setDraft(setPath(v, f.path, e.target.value))}>
            {(f.options ?? []).map((o) => <option key={o} value={o}>{t(`cmset.opt.${o}`, o)}</option>)}
          </Select>
        </label>
      );
    }
    if (f.kind === 'color') {
      const hex = typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value : '';
      return (
        <label key={f.path} className="block text-sm">
          <span className="font-semibold">{label}</span>
          <span className="ms-2 inline-flex items-center gap-2">
            <input type="color" aria-label={label} data-testid={`${testidOf(f.path)}-picker`} disabled={ro}
              value={hex || '#000000'} onChange={(e) => setDraft(setPath(v, f.path, e.target.value))} />
            <input type="text" dir="ltr" className="input w-28" data-testid={testidOf(f.path)} disabled={ro}
              placeholder="#12545c" maxLength={7} value={String(value ?? '')}
              onChange={(e) => setDraft(setPath(v, f.path, e.target.value))} />
          </span>
        </label>
      );
    }
    if (f.kind === 'num') {
      return (
        <label key={f.path} className="block text-sm">
          <span className="font-semibold">{label}</span>
          <input type="number" className="input ms-2 w-28" data-testid={testidOf(f.path)} disabled={ro}
            min={f.min} max={f.max} value={typeof value === 'number' ? value : ''}
            onChange={(e) => setDraft(setPath(v, f.path, Number(e.target.value)))} />
        </label>
      );
    }
    return (
      <label key={f.path} className="block text-sm">
        <span className="font-semibold">{label}</span>
        <input type="text" className="input ms-2 w-72 max-w-full" data-testid={testidOf(f.path)} disabled={disabled}
          value={Array.isArray(value) ? value.join(', ').toUpperCase() : String(value ?? '')}
          onChange={(e) => setDraft(setPath(v, f.path, e.target.value))} />
      </label>
    );
  };

  return (
    <section className="card space-y-4 p-4" data-testid="page-connect-mobile-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Smartphone size={16} aria-hidden />{t('cmset.title')}</h2>
        <p className="text-sm text-mute">{t('cmset.note')}</p>
      </div>
      {SECTIONS.map((section) => (
        <fieldset key={section.key} className="space-y-2" data-testid={`cmset-section-${section.key}`}>
          <legend className="font-bold">{t(`cmset.section.${section.key}`)}</legend>
          <div className="grid gap-2 md:grid-cols-2">{section.fields.map(field)}</div>
        </fieldset>
      ))}
      <p className="flex flex-wrap gap-3 text-sm">
        <NavLink to="/admin/settings/screens/marketplace-approvals" className="hover:underline" data-testid="cmset-link-marketplace">{t('cmset.link_marketplace')}</NavLink>
        <NavLink to="/admin/settings/alerts/policy" className="hover:underline" data-testid="cmset-link-notifications">{t('cmset.link_notifications')}</NavLink>
        <NavLink to="/admin/settings/alerts/push" className="hover:underline" data-testid="cmset-link-push">{t('cmset.link_push')}</NavLink>
      </p>
      <p className="text-xs text-mute" data-testid="cmset-updated">
        {cur.updated_by && cur.updated_at ? t('threads.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('threads.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="cmset-readonly">{t('threads.readonly')}</p>
        : <button type="button" className="btn btn-accent" data-testid="cmset-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}

      {!ro && <PushKeysPanel settings={base} />}
      {!ro && <IosSigningPanel settings={base} />}
      {!ro && <BuildPanel />}
      {base.release.android.keyGeneration.enabled && !ro && <SigningKeyGeneratePanel settings={base} />}
      <MobileReleaseCards settings={v} />
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('cmset.title')}
        onSave={(reason) => new Promise<boolean>((res) => save(reason, res))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="cmset-dialog" title={t('cmset.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => save(reason, (ok) => { if (ok) { toast(t('settings.audited')); setOpen(false); } })}>
          <p className="text-sm text-mute" data-testid="cmset-confirm">{t('cmset.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}

/**
 * The Android release signing key, entered once from this screen: generate a
 * new keystore or import an existing .p12, and the server stores it sealed
 * and reuses it for every build distributed through the system's own App
 * Marketplace — the admin never enters it again. Export downloads a backup
 * copy. Shown only when the saved `release.android.keyGeneration.enabled`
 * switch is on and the caller can edit. Replacing a stored key breaks
 * updates for installed apps, so it needs the explicit confirmation below.
 */
function SigningKeyGeneratePanel({ settings }: { settings: ConnectMobileSettings }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const kg = settings.release.android.keyGeneration;
  const hasStoredKey = kg.persisted && kg.lastFingerprint !== '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [importPassword, setImportPassword] = useState('');
  const [importAlias, setImportAlias] = useState(settings.release.android.keystoreAlias);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [reason, setReason] = useState('');
  const [confirmChange, setConfirmChange] = useState(false);
  const [busy, setBusy] = useState<'generate' | 'import' | 'export' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fingerprint, setFingerprint] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: ['connect-mobile-features'] });
  // Shared guards: every action takes a reason; replacing a stored key takes the explicit confirmation.
  const guard = (replacesStoredKey: boolean): boolean => {
    setError(null);
    if (reason.trim().length < 3) { setError(t('cmset.keygen.reason_required')); return false; }
    if (replacesStoredKey && hasStoredKey && !confirmChange) { setError(t('cmset.keygen.confirm_required')); return false; }
    return true;
  };
  const generate = async () => {
    if (!password || !confirm) { setError(t('cmset.keygen.required')); return; }
    if (password !== confirm) { setError(t('cmset.keygen.mismatch')); return; }
    if (!guard(true)) return;
    setBusy('generate');
    try {
      const res = await generateConnectMobileSigningKey(password, reason.trim(), confirmChange);
      setFingerprint(res.fingerprint);
      setPassword('');
      setConfirm('');
      setConfirmChange(false);
      toast(t('cmset.keygen.success'));
      await refresh();
    } catch (e) {
      setError(errText(e, t));
    } finally {
      setBusy(null);
    }
  };
  const importKey = async () => {
    if (!importFile || !importPassword || !importAlias.trim()) { setError(t('cmset.keygen.import_required')); return; }
    if (!guard(true)) return;
    setBusy('import');
    try {
      const keystoreBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? '').split(',')[1] ?? '');
        reader.onerror = () => reject(reader.error ?? new Error('File read failed'));
        reader.readAsDataURL(importFile);
      });
      const res = await importConnectMobileSigningKey({
        keystoreBase64, password: importPassword, alias: importAlias.trim(),
        reason: reason.trim(), confirmChange,
      });
      setFingerprint(res?.fingerprint ?? '');
      setImportPassword('');
      setImportFile(null);
      setFileInputKey((k) => k + 1);
      setConfirmChange(false);
      toast(t('cmset.keygen.import_success'));
      await refresh();
    } catch (e) {
      setError(errText(e, t));
    } finally {
      setBusy(null);
    }
  };
  const deleteKey = async () => {
    if (!guard(true)) return;
    setBusy('delete');
    try {
      await deleteConnectMobileSigningKey(reason.trim());
      setFingerprint('');
      setConfirmChange(false);
      toast(t('cmset.keygen.delete_success'));
      await refresh();
    } catch (e) {
      setError(errText(e, t));
    } finally {
      setBusy(null);
    }
  };
  const exportKey = async () => {
    if (!guard(false)) return;
    setBusy('export');
    try {
      const res = await exportConnectMobileSigningKey(reason.trim());
      setFingerprint(res.fingerprint);
      toast(t('cmset.keygen.export_success'));
    } catch (e) {
      setError(errText(e, t));
    } finally {
      setBusy(null);
    }
  };
  return (
    <fieldset className="space-y-3" data-testid="cmset-keygen">
      <legend className="font-bold">{t('cmset.keygen.title')}</legend>
      <p className="text-sm text-mute" data-testid="cmset-keygen-warning">{t('cmset.keygen.warning')}</p>
      <div className="grid gap-1 md:grid-cols-2" data-testid="cmset-keygen-state">
        <PanelStateRow testid="cmset-keygen-state-alias\" label={t('cmset.keygen.state_alias')} value={settings.release.android.keystoreAlias} />
        <PanelStateRow testid="cmset-keygen-state-fingerprint\" label={t('cmset.keygen.fingerprint')} value={kg.lastFingerprint} />
        <PanelStateRow testid="cmset-keygen-state-serial\" label={t('cmset.keygen.state_serial')} value={kg.lastSerial} />
        <PanelStateRow testid="cmset-keygen-state-source" label={t('cmset.keygen.state_source')}
          value={kg.source ? t(`cmset.keygen.source_${kg.source}`) : ''} />
        <PanelStateRow testid="cmset-keygen-state-persisted\" label={t('cmset.keygen.state_persisted')} value={t(kg.persisted ? 'cmset.keygen.persisted_yes' : 'cmset.keygen.persisted_no')} />
      </div>
      {hasStoredKey && (
        <div className="space-y-2">
          <p className="text-sm" role="alert" data-testid="cmset-keygen-change-warning">{t('cmset.keygen.change_warning')}</p>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" data-testid="cmset-keygen-confirm-change"
              disabled={busy !== null} checked={confirmChange}
              onChange={(e) => setConfirmChange(e.target.checked)} />
            <span className="font-semibold">{t('cmset.keygen.confirm_change')}</span>
          </label>
        </div>
      )}
      <label className="block text-sm">
        <span className="font-semibold">{t('cmset.keygen.reason')}</span>
        <input type="text" className="input ms-2 w-72 max-w-full" data-testid="cmset-keygen-reason"
          disabled={busy !== null} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="space-y-2">
        <h3 className="font-bold">{t('cmset.keygen.generate_title')}</h3>
        <div className="grid gap-2 md:grid-cols-2">
          <label className="block text-sm">
            <span className="font-semibold">{t('cmset.keygen.password')}</span>
            <input type="password" className="input ms-2 w-72 max-w-full" data-testid="cmset-keygen-password"
              autoComplete="new-password" disabled={busy !== null} value={password}
              onChange={(e) => setPassword(e.target.value)} />
          </label>
          <label className="block text-sm">
            <span className="font-semibold">{t('cmset.keygen.confirm')}</span>
            <input type="password" className="input ms-2 w-72 max-w-full" data-testid="cmset-keygen-confirm"
              autoComplete="new-password" disabled={busy !== null} value={confirm}
              onChange={(e) => setConfirm(e.target.value)} />
          </label>
        </div>
        <button type="button" className="btn btn-accent" data-testid="cmset-keygen-generate"
          disabled={busy !== null} onClick={() => void generate()}>
          {busy === 'generate' ? t('cmset.keygen.generating') : t('cmset.keygen.generate')}
        </button>
      </div>
      <div className="space-y-2">
        <h3 className="font-bold">{t('cmset.keygen.import_title')}</h3>
        <div className="grid gap-2 md:grid-cols-2">
          <label className="block text-sm">
            <span className="font-semibold">{t('cmset.keygen.import_file')}</span>
            <input key={fileInputKey} type="file" className="input ms-2 w-72 max-w-full"
              data-testid="cmset-keygen-import-file" accept=".p12,application/x-pkcs12"
              disabled={busy !== null} onChange={(e) => setImportFile(e.target.files?.[0] ?? null)} />
          </label>
          <label className="block text-sm">
            <span className="font-semibold">{t('cmset.keygen.import_alias')}</span>
            <input type="text" className="input ms-2 w-72 max-w-full" data-testid="cmset-keygen-import-alias"
              disabled={busy !== null} value={importAlias}
              onChange={(e) => setImportAlias(e.target.value)} />
          </label>
          <label className="block text-sm">
            <span className="font-semibold">{t('cmset.keygen.import_password')}</span>
            <input type="password" className="input ms-2 w-72 max-w-full" data-testid="cmset-keygen-import-password"
              autoComplete="current-password" disabled={busy !== null} value={importPassword}
              onChange={(e) => setImportPassword(e.target.value)} />
          </label>
        </div>
        <button type="button" className="btn btn-accent" data-testid="cmset-keygen-import"
          disabled={busy !== null} onClick={() => void importKey()}>
          {busy === 'import' ? t('cmset.keygen.importing') : t('cmset.keygen.import_button')}
        </button>
      </div>
      <div className="space-y-2">
        <button type="button" className="btn" data-testid="cmset-keygen-export"
          disabled={busy !== null || !kg.persisted} onClick={() => void exportKey()}>
          {busy === 'export' ? t('cmset.keygen.exporting') : t('cmset.keygen.export_button')}
        </button>
        <button type="button" className="btn ms-2" data-testid="cmset-keygen-delete"
          disabled={busy !== null || !kg.persisted} onClick={() => void deleteKey()}>
          {busy === 'delete' ? t('cmset.keygen.deleting') : t('cmset.keygen.delete_button')}
        </button>
        <p className="text-sm text-mute" data-testid="cmset-keygen-delete-warning">{t('cmset.keygen.delete_warning')}</p>
      </div>
      {error && <p className="text-sm" role="alert" data-testid="cmset-keygen-error">{error}</p>}
      {fingerprint && (
        <p className="text-sm" data-testid="cmset-keygen-fingerprint">
          <span className="font-semibold">{t('cmset.keygen.fingerprint')}:</span>{' '}
          <span className="break-all font-mono">{fingerprint}</span>
        </p>
      )}
    </fieldset>
  );
}


/** Shared state for the sealed-entry panels below: reason guard, busy/error, audited save/clear runs. */
function useSealedEntryPanel(successKey: string, reasonRequiredKey: string, refresh: () => void) {
  const { t } = useTranslation();
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const guard = (): boolean => {
    setError(null);
    if (reason.trim().length < 3) { setError(t(reasonRequiredKey)); return false; }
    return true;
  };
  const run = async (id: string, fn: () => Promise<unknown>, clear: () => void) => {
    setBusy(id);
    try {
      await fn();
      clear();
      toast(t(successKey));
      refresh();
    } catch (e) {
      setError(errText(e, t));
    } finally {
      setBusy(null);
    }
  };
  return { reason, setReason, busy, error, setError, guard, run };
}

function PanelStateRow({ testid, label, value }: { testid: string; label: string; value: string }) {
  const { t } = useTranslation();
  return (
    <p className="text-sm" data-testid={testid}>
      <span className="font-semibold">{label}:</span> <span className="break-all">{value || t('cmset.keygen.state_none')}</span>
    </p>
  );
}

/**
 * Push provider keys and the Android client file, entered once from this
 * screen: the APNs key (.p8), the FCM service-account JSON and
 * google-services.json are sent to the server, stored sealed, and reused by
 * the push sender and every Android build — the admin enters data and
 * activates, nothing is coded or sealed outside the system. Stored values are
 * never shown back; only configured state and non-secret metadata are.
 * Every change takes a reason and is audited server-side.
 */
function PushKeysPanel({ settings }: { settings: ConnectMobileSettings }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const state = useConnectMobilePushKeys();
  const [apnsKey, setApnsKey] = useState('');
  const [fcmKey, setFcmKey] = useState('');
  const [googleServices, setGoogleServices] = useState('');
  const { reason, setReason, busy, error, setError, guard: reasonGuard, run } = useSealedEntryPanel(
    'cmset.pushkeys.success', 'cmset.pushkeys.reason_required', () => {
      void qc.invalidateQueries({ queryKey: ['connect-mobile-push-keys'] });
      void qc.invalidateQueries({ queryKey: ['connect-mobile-features'] });
    });
  const guard = (value: string): boolean => {
    if (!reasonGuard()) return false;
    if (!value.trim()) { setError(t('cmset.pushkeys.required')); return false; }
    return true;
  };
  const readFile = (file: File | null, set: (v: string) => void) => {
    if (!file) return;
    void file.text().then(set).catch(() => setError(t('cmset.pushkeys.file_error')));
  };
  const configured = (testid: string, label: string, on: boolean | undefined) => (
    <p className="text-sm" data-testid={testid}>
      <span className="font-semibold">{label}:</span>{' '}
      {t(on ? 'cmset.pushkeys.configured_yes' : 'cmset.pushkeys.configured_no')}
    </p>
  );
  const entry = (
    id: 'apns' | 'fcm' | 'google',
    value: string,
    set: (v: string) => void,
    accept: string,
    save: () => void,
    clearStored: (() => void) | null,
  ) => (
    <div className="space-y-2">
      <h3 className="font-bold">{t(`cmset.pushkeys.${id}_title`)}</h3>
      <p className="text-sm text-mute">{t(`cmset.pushkeys.${id}_note`)}</p>
      <label className="block text-sm">
        <span className="font-semibold">{t(`cmset.pushkeys.${id}_file`)}</span>
        <input type="file" className="input ms-2 w-72 max-w-full" data-testid={`cmset-pushkeys-${id}-file`}
          accept={accept} disabled={busy !== null}
          onChange={(e) => readFile(e.target.files?.[0] ?? null, set)} />
      </label>
      <label className="block text-sm">
        <span className="font-semibold">{t(`cmset.pushkeys.${id}_paste`)}</span>
        <textarea className="input ms-2 w-full max-w-xl" rows={4} data-testid={`cmset-pushkeys-${id}-value`}
          autoComplete="off" spellCheck={false} disabled={busy !== null} value={value}
          onChange={(e) => set(e.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-accent" data-testid={`cmset-pushkeys-${id}-save`}
          disabled={busy !== null} onClick={save}>
          {busy === id ? t('cmset.pushkeys.saving') : t('cmset.pushkeys.save')}
        </button>
        {clearStored && (
          <button type="button" className="btn" data-testid={`cmset-pushkeys-${id}-clear`}
            disabled={busy !== null} onClick={clearStored}>
            {t('cmset.pushkeys.clear')}
          </button>
        )}
      </div>
    </div>
  );
  const [testResult, setTestResult] = useState('');
  const runTestSend = () => {
    void run('test-send', async () => {
      const r = await testSendConnectMobilePush();
      setTestResult(`${r.ok ? '✓' : '✗'} APNs: ${r.apns.detail} FCM: ${r.fcm.detail}`);
      return r;
    }, () => undefined);
  };
  const runTest = (provider: 'apns' | 'fcm' | 'google_services' | 'android_signing') => {
    void run(`test-${provider}`, async () => {
      const r = await testConnectMobile(provider);
      setTestResult(`${r.ok ? '✓' : '✗'} ${r.detail}`);
      return r;
    }, () => undefined);
  };
  const gs = settings.notifications.googleServices;
  return (
    <fieldset className="space-y-3" data-testid="cmset-pushkeys">
      <legend className="font-bold">{t('cmset.pushkeys.title')}</legend>
      <p className="text-sm text-mute">{t('cmset.pushkeys.note')}</p>
      <div className="grid gap-1 md:grid-cols-2" data-testid="cmset-pushkeys-state">
        {configured('cmset-pushkeys-state-apns', t('cmset.pushkeys.apns_title'), state.data?.apns_configured)}
        {configured('cmset-pushkeys-state-fcm', t('cmset.pushkeys.fcm_title'), state.data?.fcm_configured)}
        {configured('cmset-pushkeys-state-google', t('cmset.pushkeys.google_title'), gs.configured)}
        <p className="text-sm" data-testid="cmset-pushkeys-state-google-project">
          <span className="font-semibold">{t('cmset.f.notifications.googleServices.projectId')}:</span>{' '}
          <span className="break-all">{gs.projectId || t('cmset.keygen.state_none')}</span>
        </p>
      </div>
      <label className="block text-sm">
        <span className="font-semibold">{t('cmset.pushkeys.reason')}</span>
        <input type="text" className="input ms-2 w-72 max-w-full" data-testid="cmset-pushkeys-reason"
          disabled={busy !== null} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {entry('apns', apnsKey, setApnsKey, '.p8,application/octet-stream',
        () => { if (guard(apnsKey)) void run('apns', () => setConnectMobilePushKey('apns', apnsKey.trim(), reason.trim()), () => setApnsKey('')); },
        () => { if (guard('clear')) void run('apns-clear', () => setConnectMobilePushKey('apns', null, reason.trim()), () => setApnsKey('')); })}
      {entry('fcm', fcmKey, setFcmKey, '.json,application/json',
        () => { if (guard(fcmKey)) void run('fcm', () => setConnectMobilePushKey('fcm', fcmKey.trim(), reason.trim()), () => setFcmKey('')); },
        () => { if (guard('clear')) void run('fcm-clear', () => setConnectMobilePushKey('fcm', null, reason.trim()), () => setFcmKey('')); })}
      {entry('google', googleServices, setGoogleServices, '.json,application/json',
        () => { if (guard(googleServices)) void run('google', () => setConnectMobileGoogleServices(googleServices.trim(), reason.trim()), () => setGoogleServices('')); },
        () => { if (guard('clear')) void run('google-clear', () => setConnectMobileGoogleServices('', reason.trim()), () => setGoogleServices('')); })}
      <div className="flex flex-wrap gap-2">
        {(['apns', 'fcm', 'google_services', 'android_signing'] as const).map((p) => (
          <button key={p} type="button" className="btn" data-testid={`cmset-test-${p}`}
            disabled={busy !== null} onClick={() => runTest(p)}>
            {t('cmset.build.test')} {t(`cmset.build.test_${p}`)}
          </button>
        ))}
      </div>
        <button type="button" className="btn" data-testid="cmset-test-send"
          disabled={busy !== null} onClick={runTestSend}>
          {t('cmset.pushkeys.test_send')}
        </button>
      {testResult && <p className="text-sm" role="status" data-testid="cmset-test-result">{testResult}</p>}
      {error && <p className="text-sm" role="alert" data-testid="cmset-pushkeys-error">{error}</p>}
    </fieldset>
  );
}

/**
 * iOS release signing, entered once from this screen like Android: the
 * distribution certificate (.p12 + password) and the provisioning profile
 * (.mobileprovision) are sent to the server, stored sealed, and reused for
 * every signed iOS build distributed through the system's own App
 * Marketplace. With nothing stored the build stays the unsigned test file,
 * labelled as such. Stored material is never shown back.
 */
function IosSigningPanel({ settings }: { settings: ConnectMobileSettings }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const ios = settings.release.ios;
  const [certFile, setCertFile] = useState<File | null>(null);
  const [certPassword, setCertPassword] = useState('');
  const [profileFile, setProfileFile] = useState<File | null>(null);
  const { reason, setReason, busy, error, setError, guard, run } = useSealedEntryPanel(
    'cmset.iossign.success', 'cmset.iossign.reason_required',
    () => void qc.invalidateQueries({ queryKey: ['connect-mobile-features'] }));
  const toBase64 = (file: File): Promise<string> => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? '').split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error ?? new Error('File read failed'));
    reader.readAsDataURL(file);
  });
  return (
    <fieldset className="space-y-3" data-testid="cmset-iossign">
      <legend className="font-bold">{t('cmset.iossign.title')}</legend>
      <p className="text-sm text-mute">{t('cmset.iossign.note')}</p>
      <div className="grid gap-1 md:grid-cols-2" data-testid="cmset-iossign-state">
        <PanelStateRow testid="cmset-iossign-state-cert\" label={t('cmset.iossign.cert_title')} value={t(ios.certificate.configured ? 'cmset.pushkeys.configured_yes' : 'cmset.pushkeys.configured_no')} />
        <PanelStateRow testid="cmset-iossign-state-fingerprint\" label={t('cmset.f.release.ios.certificate.fingerprint')} value={ios.certificate.fingerprint} />
        <PanelStateRow testid="cmset-iossign-state-profile\" label={t('cmset.iossign.profile_title')} value={t(ios.provisioningProfile.configured ? 'cmset.pushkeys.configured_yes' : 'cmset.pushkeys.configured_no')} />
        <PanelStateRow testid="cmset-iossign-state-profile-name\" label={t('cmset.f.release.ios.provisioningProfile.name')} value={ios.provisioningProfile.name} />
      </div>
      <label className="block text-sm">
        <span className="font-semibold">{t('cmset.iossign.reason')}</span>
        <input type="text" className="input ms-2 w-72 max-w-full" data-testid="cmset-iossign-reason"
          disabled={busy !== null} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="space-y-2">
        <h3 className="font-bold">{t('cmset.iossign.cert_title')}</h3>
        <div className="grid gap-2 md:grid-cols-2">
          <label className="block text-sm">
            <span className="font-semibold">{t('cmset.iossign.cert_file')}</span>
            <input type="file" className="input ms-2 w-72 max-w-full" data-testid="cmset-iossign-cert-file"
              accept=".p12,application/x-pkcs12" disabled={busy !== null}
              onChange={(e) => setCertFile(e.target.files?.[0] ?? null)} />
          </label>
          <label className="block text-sm">
            <span className="font-semibold">{t('cmset.iossign.cert_password')}</span>
            <input type="password" className="input ms-2 w-72 max-w-full" data-testid="cmset-iossign-cert-password"
              autoComplete="current-password" disabled={busy !== null} value={certPassword}
              onChange={(e) => setCertPassword(e.target.value)} />
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-accent" data-testid="cmset-iossign-cert-save"
            disabled={busy !== null}
            onClick={() => {
              if (!guard()) return;
              if (!certFile || !certPassword) { setError(t('cmset.iossign.required')); return; }
              void run('cert', async () => setConnectMobileIosSigning({
                certificateBase64: await toBase64(certFile), certificatePassword: certPassword, reason: reason.trim(),
              }), () => { setCertFile(null); setCertPassword(''); });
            }}>
            {busy === 'cert' ? t('cmset.pushkeys.saving') : t('cmset.pushkeys.save')}
          </button>
          <button type="button" className="btn" data-testid="cmset-iossign-cert-clear"
            disabled={busy !== null}
            onClick={() => { if (guard()) void run('cert-clear', () => setConnectMobileIosSigning({ certificateBase64: '', reason: reason.trim() }), () => undefined); }}>
            {t('cmset.pushkeys.clear')}
          </button>
        </div>
      </div>
      <div className="space-y-2">
        <h3 className="font-bold">{t('cmset.iossign.profile_title')}</h3>
        <label className="block text-sm">
          <span className="font-semibold">{t('cmset.iossign.profile_file')}</span>
          <input type="file" className="input ms-2 w-72 max-w-full" data-testid="cmset-iossign-profile-file"
            accept=".mobileprovision,application/octet-stream" disabled={busy !== null}
            onChange={(e) => setProfileFile(e.target.files?.[0] ?? null)} />
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-accent" data-testid="cmset-iossign-profile-save"
            disabled={busy !== null}
            onClick={() => {
              if (!guard()) return;
              if (!profileFile) { setError(t('cmset.iossign.required')); return; }
              void run('profile', async () => setConnectMobileIosSigning({
                provisioningProfileBase64: await toBase64(profileFile), reason: reason.trim(),
              }), () => setProfileFile(null));
            }}>
            {busy === 'profile' ? t('cmset.pushkeys.saving') : t('cmset.pushkeys.save')}
          </button>
          <button type="button" className="btn" data-testid="cmset-iossign-profile-clear"
            disabled={busy !== null}
            onClick={() => { if (guard()) void run('profile-clear', () => setConnectMobileIosSigning({ provisioningProfileBase64: '', reason: reason.trim() }), () => undefined); }}>
            {t('cmset.pushkeys.clear')}
          </button>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" data-testid="cmset-test-ios_signing" disabled={busy !== null}
          onClick={() => void run('test-ios', async () => {
            const r = await testConnectMobile('ios_signing');
            setError(r.ok ? null : r.detail);
            return r;
          }, () => undefined)}>
          {t('cmset.build.test')} {t('cmset.build.test_ios_signing')}
        </button>
      </div>
      {error && <p className="text-sm" role="alert" data-testid="cmset-iossign-error">{error}</p>}
    </fieldset>
  );
}


/**
 * Release build from the sealed inventory: the admin enters the build
 * repository, the public server address and a write-only token once here
 * (stored sealed), enables it, tests it, and presses Build. The server
 * dispatches the workflow with a one-time token; the runner exchanges it
 * once for google-services.json and the signing material entered above.
 * Nothing is sealed by hand outside the system. Off by default; clearing
 * the token or switching off stops later builds.
 */
function BuildPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const state = useConnectMobileBuild();
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [token, setToken] = useState('');
  const [result, setResult] = useState('');
  const { reason, setReason, busy, error, guard, run } = useSealedEntryPanel(
    'cmset.build.success', 'cmset.build.reason_required',
    () => void qc.invalidateQueries({ queryKey: ['connect-mobile-build'] }));
  if (!state.data) return null;
  const cur = state.data;
  const v = draft ?? {
    owner: cur.owner, repo: cur.repo, ref: cur.ref, serverUrl: cur.server_url,
    androidWorkflow: cur.android_workflow, iosWorkflow: cur.ios_workflow,
  };
  const on = enabled ?? cur.enabled;
  const field = (key: string, label: string) => (
    <label className="block text-sm">
      <span className="font-semibold">{label}</span>
      <input type="text" dir="ltr" className="input ms-2 w-72 max-w-full" data-testid={`cmset-build-${key}`}
        disabled={busy !== null} value={v[key] ?? ''}
        onChange={(e) => setDraft({ ...v, [key]: e.target.value })} />
    </label>
  );
  const save = (clearToken: boolean) => {
    if (!guard()) return;
    void run('build-save', () => setConnectMobileBuild({
      enabled: on, owner: v.owner ?? '', repo: v.repo ?? '', ref: v.ref ?? 'main',
      serverUrl: v.serverUrl ?? '', androidWorkflow: v.androidWorkflow ?? '',
      iosWorkflow: v.iosWorkflow ?? '',
      token: clearToken ? null : token.trim() ? token.trim() : undefined, reason: reason.trim(),
    }), () => { setToken(''); setDraft(null); setEnabled(null); });
  };
  return (
    <fieldset className="space-y-3" data-testid="cmset-build">
      <legend className="font-bold">{t('cmset.build.title')}</legend>
      <p className="text-sm text-mute">{t('cmset.build.note')}</p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="cmset-build-enabled" checked={on} disabled={busy !== null}
          onChange={(e) => setEnabled(e.target.checked)} />
        <span className="font-semibold">{t('cmset.build.enabled')}</span>
      </label>
      <div className="grid gap-2 md:grid-cols-2">
        {field('owner', t('cmset.build.owner'))}
        {field('repo', t('cmset.build.repo'))}
        {field('ref', t('cmset.build.ref'))}
        {field('serverUrl', t('cmset.build.server_url'))}
        {field('androidWorkflow', t('cmset.build.android_workflow'))}
        {field('iosWorkflow', t('cmset.build.ios_workflow'))}
      </div>
      <p className="text-sm" data-testid="cmset-build-token-state">
        <span className="font-semibold">{t('cmset.build.token')}:</span>{' '}
        {t(cur.token_configured ? 'cmset.pushkeys.configured_yes' : 'cmset.pushkeys.configured_no')}
      </p>
      <label className="block text-sm">
        <span className="font-semibold">{t('cmset.build.token')}</span>
        <input type="password" dir="ltr" className="input ms-2 w-72 max-w-full" data-testid="cmset-build-token"
          autoComplete="off" disabled={busy !== null} value={token} onChange={(e) => setToken(e.target.value)} />
      </label>
      <label className="block text-sm">
        <span className="font-semibold">{t('cmset.build.reason')}</span>
        <input type="text" className="input ms-2 w-72 max-w-full" data-testid="cmset-build-reason"
          disabled={busy !== null} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-accent" data-testid="cmset-build-save"
          disabled={busy !== null} onClick={() => save(false)}>{t('cmset.pushkeys.save')}</button>
        <button type="button" className="btn" data-testid="cmset-build-token-clear"
          disabled={busy !== null} onClick={() => save(true)}>{t('cmset.pushkeys.clear')}</button>
        <button type="button" className="btn" data-testid="cmset-test-build" disabled={busy !== null}
          onClick={() => void run('test-build', async () => {
            const r = await testConnectMobile('build');
            setResult(`${r.ok ? '✓' : '✗'} ${r.detail}`);
            return r;
          }, () => undefined)}>{t('cmset.build.test')} {t('cmset.build.test_build')}</button>
        {(['android', 'ios'] as const).map((p) => (
          <button key={p} type="button" className="btn btn-accent" data-testid={`cmset-build-dispatch-${p}`}
            disabled={busy !== null || !cur.enabled}
            onClick={() => { if (guard()) void run(`dispatch-${p}`, async () => {
              const r = await dispatchConnectMobileBuild(p, reason.trim());
              setResult(t('cmset.build.dispatched', { platform: p }));
              return r;
            }, () => undefined); }}>
            {t(`cmset.build.build_${p}`)}
          </button>
        ))}
      </div>
      {result && <p className="text-sm" role="status" data-testid="cmset-build-result">{result}</p>}
      {error && <p className="text-sm" role="alert" data-testid="cmset-build-error">{error}</p>}
    </fieldset>
  );
}

/** The two Connect Mobile package files (Android APK/AAB, iOS IPA) as App
 * Marketplace releases with their download links, in the same screen as the
 * settings above. A release is recorded by a System Admin; until then the
 * file shows as not published yet. Both files download from here. */
function MobileReleaseCards({ settings }: { settings: ConnectMobileSettings }) {
  const { t } = useTranslation();
  const releases = useMobileAppReleases();
  const card = (file: MobileAppFile) => {
    const release = file === 'android' ? releases.android : releases.ios;
    // The install link is the system's own App Marketplace download door;
    // a changelog URL (older manual releases) still wins when present.
    const url = downloadUrl(release) ?? (release ? mobileInstallUrl(file) : null);
    const cardKey = file === 'android' ? settings.distribution.androidCardKey : settings.distribution.iosCardKey;
    const packages = file === 'android' ? settings.distribution.androidPackageTypes : settings.distribution.iosPackageTypes;
    return (
      <div className="card p-4" data-testid={`mobile-app-${file}`}>
        <h3 className="font-bold">{t(file === 'android' ? 'cmset.release_android' : 'cmset.release_ios')}</h3>
        <p className="mt-1 text-sm text-mute">{cardKey} · {packages.join(' / ').toUpperCase()} · {settings.distribution.bundleId}</p>
        {release ? (
          <>
            <p className="mt-1 text-sm">{t('cmset.release_version')}: {release.version}</p>
            <p className="mt-1 text-sm">{t('cmset.release_status')}: {release.scan_status}</p>
            {url ? (
              <>
                <a className="btn btn-accent mt-3 inline-block" href={url} target="_blank" rel="noreferrer" data-testid={`mobile-app-${file}-download`}>
                  {t('cmset.release_download')}
                </a>
                <div className="mt-3" data-testid={`mobile-app-${file}-qr`}>
                  <p className="text-sm font-semibold">{t('cmset.release_qr')}</p>
                  <p className="mt-1 text-sm text-mute">{t('cmset.release_qr_note')}</p>
                  <div className="mt-2"><QrCode value={url} label={t('cmset.release_qr')} /></div>
                  <p className="mt-2 break-all text-xs" dir="ltr" data-testid={`mobile-app-${file}-install-link`}>
                    {t('cmset.release_install_link')}: {url}
                  </p>
                </div>
              </>
            ) : (
              <p className="mt-3 text-sm text-mute">{t('cmset.release_not_published')}</p>
            )}
          </>
        ) : (
          <p className="mt-1 text-sm text-mute">{t('cmset.release_not_published')}</p>
        )}
      </div>
    );
  };
  return (
    <div className="space-y-2">
      <h3 className="font-bold">{t('cmset.release_title')}</h3>
      <p className="text-sm text-mute">{t('cmset.release_intro')}</p>
      <p className="text-sm text-mute">{t('cmset.release_note')}</p>
      <p className="text-sm text-mute" data-testid="cmset-release-steps">{t('cmset.release_steps')}</p>
      <div className="grid gap-3 md:grid-cols-2">{card('android')}{card('ios')}</div>
    </div>
  );
}
