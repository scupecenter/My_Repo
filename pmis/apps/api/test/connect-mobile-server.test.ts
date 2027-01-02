import { createHash, generateKeyPairSync, randomUUID, verify } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb, TEST_TOTP_ENC_KEY } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, addAssignment, plainAdmin } from './wf-helpers';
import { MobilePushService } from '../src/connect-mobile/mobile-push.service';
import { ConnectMobileService } from '../src/connect-mobile/connect-mobile.service';
import {
  apnsPayload, apnsProviderToken, fcmMessage, fcmOAuthAssertion, openPushKey, parseFcmServiceAccount, sealPushKey,
} from '../src/common/push-crypto';
import { tokenMayCall } from '../src/auth/token-routes';

/**
 * Connect Mobile server (9732): device token registry, admin-entered sealed APNs/FCM keys, the push sender over
 * the central notifications unit (IDs-only payloads), and the offline sync ledger. Fake placeholder keys only.
 * The settings contract is read from the server and sent back whole, exactly as the settings screen does.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let a: Actor;
let b: Actor;
const U = randomUUID().slice(0, 8);
const iosToken = 'a'.repeat(64);
const androidToken = `fcm-token-${U}-abcdefghijklmnopqrstuvwxyz0123456789`;

const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const apnsFakeKey = ec.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const fcmFakeAccount = JSON.stringify({
  type: 'service_account',
  project_id: 'connect-mobile-test',
  client_email: 'push@connect-mobile-test.iam.gserviceaccount.com',
  private_key: rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
});

/** Patch the stored contract (and the flat provider keys) through the real settings door. */
async function setMobile(patch: {
  settings?: Record<string, unknown>;
  flat?: Record<string, unknown>;
}) {
  const cur = await admin.api.call('get', '/settings/connect-mobile-features');
  expect(cur.status).toBe(200);
  const stored = (cur.body.settings ?? {}) as Record<string, unknown>;
  // A contract that was never saved reads back empty; the screen seeds it from the defaults. Mirror that here:
  // seed the full contract whenever the stored one has no sections yet, then apply the patch over it.
  const seeded = stored.distribution === undefined ? fullContract(stored) : stored;
  const settings: Record<string, unknown> = { ...seeded, ...(patch.settings ?? {}) };
  // The service derives the flat provider mirror keys from the contract notifications section, so fold the
  // flat patch into that section too; sending the flat keys alone would be overwritten by the contract.
  if (patch.flat) {
    const n = { ...((settings.notifications ?? {}) as Record<string, unknown>) };
    if (patch.flat.push_apns_enabled !== undefined) n.apnsEnabled = patch.flat.push_apns_enabled;
    if (patch.flat.push_fcm_enabled !== undefined) n.fcmEnabled = patch.flat.push_fcm_enabled;
    if (patch.flat.push_apns_sandbox !== undefined) n.apnsSandbox = patch.flat.push_apns_sandbox;
    if (patch.flat.push_apns_team_id !== undefined) n.apnsTeamId = patch.flat.push_apns_team_id;
    if (patch.flat.push_apns_key_id !== undefined) n.apnsKeyId = patch.flat.push_apns_key_id;
    if (patch.flat.push_fcm_project_id !== undefined) n.fcmProjectId = patch.flat.push_fcm_project_id;
    settings.notifications = n;
  }
  const value = { settings, ...(patch.flat ?? {}) };
  const r = await admin.api.call('put', '/settings/connect-mobile-features',
    { reason: 'connect mobile server test', value }, { 'If-Match': `"${cur.body.version}"` });
  expect(r.status).toBe(200);
  return r.body;
}

function fullContract(over: Record<string, unknown>): Record<string, unknown> {
  return {
    enabled: true, killSwitch: false, installPrompt: true,
    distribution: {
      wrapper: 'capacitor', androidCapacitor: true, iosCapacitor: true,
      androidCardKey: 'mobile:connect-mobile-android', iosCardKey: 'mobile:connect-mobile-ios',
      androidPackageTypes: ['apk', 'aab'], iosPackageTypes: ['ipa'], bundleId: 'app.workspace.connect',
      directDownloadEnabled: false, mdmEnabled: false, updateChannel: 'stable',
    },
    auth: {
      biometricRequired: false, twoFactorRequired: false, pinFallbackAllowed: true, maxDevicesPerUser: 3,
      sessionIdleLockMinutes: 15, deviceAttestationRequired: true, jailbreakResponse: 'block',
    },
    offline: {
      enabled: true, briefcaseHorizonDays: 14, attachmentPolicy: 'thumbnails', maxBriefcaseMb: 512,
      wifiOnlySync: false, approvalsOnlineOnly: true,
      conflictRule: { rule: 'manual_review', autoResolve: false, keepBothVersions: true, notifyOnConflict: true },
    },
    connect: {
      chatEnabled: true, channelsEnabled: true, voiceNotesEnabled: true, callsEnabled: true,
      videoCallsEnabled: true, meetingsEnabled: true, screenShareEnabled: true, presenceEnabled: true,
      readReceiptsEnabled: true, calendarEnabled: true, emailInEnabled: false, emailOutEnabled: false,
      whatsappEnabled: false, smsEnabled: false, telegramEnabled: false, callRecordingEnabled: false,
      messageEditWindowMinutes: 15,
    },
    employee: {
      tasksEnabled: true, taskCreateEnabled: true, approvalsEnabled: true, notificationsInboxEnabled: true,
      calendarEnabled: true, announcementsEnabled: true, documentsEnabled: true, documentUploadEnabled: true,
      searchEnabled: true, dashboardEnabled: true, myDayEnabled: true, delegationsEnabled: true,
      absenceRequestsEnabled: true, dailyPlanEnabled: true, issuesEnabled: true, fieldFormsEnabled: true,
      sitesEnabled: true, registersEnabled: true, knowledgeEnabled: true, weatherEnabled: true,
    },
    interfaces: {
      field: { enabled: false, tabOrder: ['field', 'my_work', 'sites', 'inbox'], startRoute: '/field', executivePulse: false, geofenceQcEnabled: true, offlineEnabled: true },
      contractor: { enabled: false, tabOrder: ['portal', 'sites', 'inbox'], startRoute: '/portal', executivePulse: false, geofenceQcEnabled: false, offlineEnabled: false },
      reviewer: { enabled: false, tabOrder: ['approvals', 'inbox', 'my_work', 'dashboard'], startRoute: '/approvals', executivePulse: false, geofenceQcEnabled: false, offlineEnabled: false },
      executive: { enabled: false, tabOrder: ['dashboard', 'steering_committee', 'approvals', 'inbox'], startRoute: '/dashboard', executivePulse: true, geofenceQcEnabled: false, offlineEnabled: false },
    },
    server: { productionUrl: '', apiPath: '/api/v1', runtimeOverrideEnabled: false },
    notifications: {
      pushEnabled: true, fcmEnabled: false, fcmProjectId: '',
      googleServices: { configured: false, projectId: '', packageName: '', uploadedAt: '' },
      apnsEnabled: false, apnsSandbox: false,
      apnsTeamId: '', apnsKeyId: '', pushPayloadIdsOnly: true, centralUnitTopics: true,
      quietHoursEnabled: true, dndEscalationBypass: true,
    },
    capture: { gpsStampRequired: false, inAppCameraRequiredForProof: false, photoMaxMb: 25, signatureRequired: false },
    location: { trackingMode: 'off', geofenceEnabled: false, retentionDays: 90 },
    accessibility: {
      arabicEnabled: true, englishEnabled: true, rtlEnabled: true, darkModeEnabled: true, fontScaleMaxPercent: 200,
    },
    lifecycle: { minAppVersion: '0.1.0', forcedUpgrade: false, maintenanceMode: false },
    bearer: { writeScopeEnabled: false },
    attendance: {
      enabled: false, clockInEnabled: true, clockOutEnabled: true, geofenceCheckEnabled: true, radiusM: 50,
      perSiteRadiusEnabled: true, accuracyThresholdM: 100, offSiteClockEnabled: false, offSiteReasonRequired: true,
      offSiteApprovalRequired: true, offlineQueueEnabled: true, maxOfflineQueueAgeHours: 72, syncOnReconnect: true,
      notificationsEnabled: true, notifyApproverOnOffSite: true, notifyEmployeeOnDecision: true,
      centralUnitTopics: true, auditTrailEnabled: true, readPermissionKey: 'attendance.read',
      managePermissionKey: 'admin.settings', historyEnabled: true,
    },
    branding: {
      enabled: false, appNameEn: '', appNameAr: '', shortNameEn: '', shortNameAr: '',
      primaryColor: '', accentColor: '', backgroundColor: '', splashColor: '',
      iconBackgroundColor: '', statusBarStyle: 'default',
    },
    release: {
      android: {
        signingEnabled: false, keystoreAlias: 'connect-mobile', signingCertSha256: '',
        keyGeneration: {
          enabled: false, keySizeBits: 4096, validityYears: 25, notifyOnGenerate: false,
          lastGeneratedAt: '', lastFingerprint: '', lastSerial: '', source: '', persisted: false, persistedAt: '',
        },
      },
      ios: {
        signingEnabled: false, teamId: '', signingStyle: 'manual',
        certificate: { configured: false, fingerprint: '', expiresAt: '', uploadedAt: '' },
        provisioningProfile: { configured: false, name: '', expiresAt: '', uploadedAt: '' },
      },
      version: {
        versionName: '1.0.0', versionCode: 1, autoIncrementBuildNumber: false, updateCheckEnabled: true,
        updatePromptMode: 'optional', releaseNotesAr: '', releaseNotesEn: '',
      },
      marketplace: { androidState: 'test', iosState: 'built' },
    },
    ...over,
  };
}

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  a = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  b = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  await setMobile({
    // Offline sync is off by default in the contract; the sync ledger test needs it on.
    settings: {
      enabled: true, killSwitch: false,
      offline: {
        enabled: true, briefcaseHorizonDays: 14, attachmentPolicy: 'thumbnails', maxBriefcaseMb: 512,
        wifiOnlySync: false, approvalsOnlineOnly: true,
      conflictRule: { rule: 'manual_review', autoResolve: false, keepBothVersions: true, notifyOnConflict: true },
      },
    },
    flat: {
      push_apns_enabled: true, push_fcm_enabled: true, push_apns_sandbox: true,
      push_apns_team_id: 'TEAMTEST01', push_apns_key_id: 'KEYTEST001', push_fcm_project_id: 'connect-mobile-test',
    },
  });
});

afterAll(async () => {
  await admin.api.call('put', '/settings/connect-mobile-push-keys', { provider: 'apns', key: null, reason: 'connect mobile server test cleanup' });
  await admin.api.call('put', '/settings/connect-mobile-push-keys', { provider: 'fcm', key: null, reason: 'connect mobile server test cleanup' });
  await setMobile({
    settings: { enabled: false, killSwitch: false },
    flat: { push_apns_enabled: false, push_fcm_enabled: false },
  });
  await db.end();
  await app.close();
});

describe('connect mobile server (9732)', () => {
  // The 99985 build guard closes the exchange door after a burst of refused
  // attempts counted globally over 15 minutes; parallel test files share the
  // database, so isolate these exchange tests from that shared counter.
  async function resetBuildGuard() {
    await db.query(`DELETE FROM mobile_build_attempts WHERE door = 'exchange'`);
    await db.query(
      `DELETE FROM connect_mobile_build_tokens
        WHERE run_id LIKE '9985-run%' OR run_id LIKE 'prev51-run%'`);
    await db.query(
      `INSERT INTO settings (key, value, description, updated_at)
       VALUES ('mobile.build_guard',
         '{"dispatch_per_hour":100,"exchange_per_15min":500,"release_per_hour":500,"token_ttl_minutes":30,"server_url_allowlist":[],"build_repository":"","pat_expires_at":null}'::jsonb,
         'Mobile build trigger rate limits (99985).', now())
       ON CONFLICT (key) DO UPDATE
         SET value = settings.value || '{"dispatch_per_hour":100,"exchange_per_15min":500,"release_per_hour":500}'::jsonb,
             updated_at = now()`);
  }

  async function buildDiag(token: string): Promise<string> {
    const hash = createHash('sha256').update(token).digest('hex');
    const rows = await db.query(
      `SELECT
         (SELECT value FROM settings WHERE key = 'mobile.build') AS build_cfg,
         (SELECT value FROM settings WHERE key = 'mobile.build_guard') AS guard_cfg,
         (SELECT count(*)::int FROM mobile_build_attempts
           WHERE door = 'exchange' AND outcome IN ('refused', 'rate_limited')
             AND created_at > now() - interval '15 minutes') AS refused,
         (SELECT jsonb_agg(jsonb_build_object('platform', platform, 'used', used_at IS NOT NULL,
             'expired', expires_at <= now(), 'run_id', run_id))
            FROM connect_mobile_build_tokens WHERE token_hash = $1) AS token_row,
         (SELECT count(*)::int FROM connect_mobile_build_tokens
           WHERE run_id LIKE '9985-run%' OR run_id LIKE 'prev51-run%') AS run_rows`,
      [hash]);
    const probe = async (role: string | null): Promise<string> => {
      try {
        await db.query('BEGIN');
        if (role) await db.query(`SET LOCAL ROLE ${role}`);
        const r = await db.query(
          `SELECT mobile_build_inventory($1, 'android', 'scupecenter/My_Repo',
             'scupecenter/My_Repo/.github/workflows/mobile-android.yml@refs/heads/main',
             'refs/heads/main', 'diag-probe-run') AS r`, [hash]);
        await db.query('ROLLBACK');
        return `ok:${Object.keys(r.rows[0].r as object).join(',')}`;
      } catch (e) {
        await db.query('ROLLBACK').catch(() => undefined);
        const err = e as { code?: string; message?: string };
        return `err:${err.code ?? ''}:${err.message ?? String(e)}`;
      }
    };
    const meta = await db.query(
      `SELECT
         (SELECT jsonb_agg(jsonb_build_object('name', p.proname, 'owner', pg_get_userbyid(p.proowner),
             'acl', p.proacl::text, 'definer', p.prosecdef))
            FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public'
             AND p.proname IN ('mobile_build_inventory', 'mobile_sealed_inventory',
               'mobile_build_attempt_record', 'log_audit_write')) AS funcs,
         (SELECT jsonb_agg(jsonb_build_object('table', c.relname, 'trigger', t.tgname,
             'func', p.proname))
            FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
            JOIN pg_proc p ON p.oid = t.tgfoid
           WHERE NOT t.tgisinternal
             AND c.relname IN ('audit_log', 'connect_mobile_build_tokens', 'mobile_build_attempts')) AS triggers`);
    return `${JSON.stringify(rows.rows[0])} probe_super=${await probe(null)} probe_app=${await probe('sham_app')} meta=${JSON.stringify(meta.rows[0])}`;
  }

  // The sync door admits only a principal the server resolves to a
  // mobile role interface (items 105, 113); actor a's setup role is not
  // one, so sync tests grant the field role for their duration and
  // delete the assignment after, whatever happens.
  async function grantFieldRole(userId: string): Promise<string> {
    let siteRole = await db.query(
      `SELECT id FROM roles WHERE code = 'SITE_ENG' ORDER BY id LIMIT 1`);
    if (!siteRole.rows[0]) {
      siteRole = await db.query(
        `INSERT INTO roles (code, name_en, can_hold_matrix_levels)
         VALUES ('SITE_ENG', 'SITE_ENG', true) RETURNING id`);
    }
    return addAssignment(db, userId, {
      roleId: siteRole.rows[0].id as string,
      level: 'entry',
      regions: [5],
      modules: null,
      grants: G('sites', 'view'),
    });
  }

  async function endAssignment(assignmentId: string): Promise<void> {
    // Delete, not end-date: seed-role-presets counts every assignment row
    // of the seeded roles, so an ended SITE_ENG row left behind fails it
    // (4 rows) whenever this file runs first on the shared database.
    await db.query(
      `DELETE FROM user_role_assignments WHERE id = $1`,
      [assignmentId]);
  }

  it('mobile.features is declared in the settings registry when the registry has landed', async () => {
    const reg = await db.query(`SELECT to_regclass('public.settings_registry') AS t`);
    if (!reg.rows[0].t) return; // settings registry (#3907) not merged yet; 9732 declares the key when it is present
    const row = await db.query(
      `SELECT group_name, kind, default_value, owner_door, screen FROM settings_registry WHERE key = 'mobile.features'`);
    expect(row.rows).toHaveLength(1);
    expect(row.rows[0]).toMatchObject({
      group_name: 'mobile', kind: 'object', owner_door: 'admin_set_mobile_features', screen: '/admin/settings/connect/mobile',
    });
    expect(row.rows[0].default_value).toEqual({ enabled: false });
  });

  it('role interfaces (557): narrow read for every caller, tabs confined to the role', async () => {
    await setMobile({
      settings: {
        interfaces: {
          field: { enabled: true, tabOrder: ['field', 'my_work', 'sites', 'inbox'], startRoute: '/field', executivePulse: false, geofenceQcEnabled: true, offlineEnabled: true },
          contractor: { enabled: false, tabOrder: ['portal', 'sites', 'inbox'], startRoute: '/portal', executivePulse: false, geofenceQcEnabled: false, offlineEnabled: false },
          reviewer: { enabled: false, tabOrder: ['approvals', 'inbox', 'my_work', 'dashboard'], startRoute: '/approvals', executivePulse: false, geofenceQcEnabled: false, offlineEnabled: false },
          executive: { enabled: true, tabOrder: ['dashboard', 'steering_committee', 'approvals', 'inbox'], startRoute: '/dashboard', executivePulse: true, geofenceQcEnabled: false, offlineEnabled: false },
        },
      },
    });
    // The server decides the employee's interface from the active role
    // assignments it reads itself (items 105, 113). Actor a holds no
    // mobile role yet: no interface, and no interface configuration at
    // all -- higher-role data is refused, not hidden by the shell.
    const read = await a.api.call('get', '/connect-mobile/interface');
    expect(read.status).toBe(200);
    expect(read.body.enabled).toBe(true);
    expect(read.body.interface).toBeNull();
    expect(read.body.interfaces).toEqual({});
    expect(read.body.locked).toBe(false);
    // Grant a the field role: the server now decides field_internal
    // and answers with the field configuration only, even though the
    // executive interface is enabled in settings.
    let siteRole = await db.query(
      `SELECT id FROM roles WHERE code = 'SITE_ENG' ORDER BY id LIMIT 1`);
    if (!siteRole.rows[0]) {
      siteRole = await db.query(
        `INSERT INTO roles (code, name_en, can_hold_matrix_levels)
         VALUES ('SITE_ENG', 'SITE_ENG', true) RETURNING id`);
    }
    const assignmentId = await addAssignment(db, a.user.id, {
      roleId: siteRole.rows[0].id as string,
      level: 'entry',
      regions: [5],
      modules: null,
      grants: G('sites', 'view'),
    });
    try {
      const fieldRead = await a.api.call('get', '/connect-mobile/interface');
      expect(fieldRead.status).toBe(200);
      expect(fieldRead.body.interface).toBe('field_internal');
      expect(Object.keys(fieldRead.body.interfaces)).toEqual(['field']);
      expect(fieldRead.body.interfaces.field.enabled).toBe(true);
      expect(fieldRead.body.interfaces.executive).toBeUndefined();
      expect(fieldRead.body.interfaces.reviewer).toBeUndefined();
      expect(fieldRead.body.interfaces.contractor).toBeUndefined();
      expect(JSON.stringify(fieldRead.body)).not.toContain('steering_committee');
    } finally {
      // Delete, not end-date: see endAssignment (seed-role-presets counts
      // every assignment row of the seeded roles).
      await db.query(
        `DELETE FROM user_role_assignments WHERE id = $1`,
        [assignmentId]);
    }
    // A System Admin with no narrower role is decided to executive and
    // receives that configuration only.
    const adminRead = await admin.api.call('get', '/connect-mobile/interface');
    expect(adminRead.status).toBe(200);
    expect(adminRead.body.interface).toBe('executive');
    expect(Object.keys(adminRead.body.interfaces)).toEqual(['executive']);
    expect(adminRead.body.interfaces.executive.startRoute).toBe('/dashboard');
    // The narrow projection never carries release/signing/push-key metadata.
    expect(JSON.stringify(read.body)).not.toContain('signing');
    expect(JSON.stringify(read.body)).not.toContain('keystore');
    expect(read.body.release).toBeUndefined();
    // A tab or start route outside the role is refused, never stored.
    const curBad = await admin.api.call('get', '/settings/connect-mobile-features');
    const badSettings = {
      ...(curBad.body.settings as Record<string, unknown>),
        interfaces: {
          field: { enabled: true, tabOrder: ['approvals'], startRoute: '/approvals', executivePulse: false, geofenceQcEnabled: true, offlineEnabled: true },
          contractor: { enabled: false, tabOrder: ['portal'], startRoute: '/portal', executivePulse: false, geofenceQcEnabled: false, offlineEnabled: false },
          reviewer: { enabled: false, tabOrder: ['approvals'], startRoute: '/approvals', executivePulse: false, geofenceQcEnabled: false, offlineEnabled: false },
          executive: { enabled: false, tabOrder: ['dashboard'], startRoute: '/dashboard', executivePulse: true, geofenceQcEnabled: false, offlineEnabled: false },
        },
    };
    const bad = await admin.api.call('put', '/settings/connect-mobile-features',
      { reason: 'connect mobile role interface refusal test', value: { settings: badSettings } },
      { 'If-Match': `"${curBad.body.version}"` });
    expect(bad.status).toBe(422);
    // Negative: higher-role data inside a lower interface is refused by
    // the server, never stored - the Executive Pulse on the field
    // interface, and an offline queue on the reviewer interface.
    const baseInterfaces = {
      field: { enabled: true, tabOrder: ['field', 'my_work', 'sites', 'inbox'], startRoute: '/field', executivePulse: false, geofenceQcEnabled: true, offlineEnabled: true },
      contractor: { enabled: false, tabOrder: ['portal', 'sites', 'inbox'], startRoute: '/portal', executivePulse: false, geofenceQcEnabled: false, offlineEnabled: false },
      reviewer: { enabled: false, tabOrder: ['approvals', 'inbox', 'my_work', 'dashboard'], startRoute: '/approvals', executivePulse: false, geofenceQcEnabled: false, offlineEnabled: false },
      executive: { enabled: true, tabOrder: ['dashboard', 'steering_committee', 'approvals', 'inbox'], startRoute: '/dashboard', executivePulse: true, geofenceQcEnabled: false, offlineEnabled: false },
    };
    for (const interfaces of [
      { ...baseInterfaces, field: { ...baseInterfaces.field, executivePulse: true } },
      { ...baseInterfaces, contractor: { ...baseInterfaces.contractor, executivePulse: true } },
      { ...baseInterfaces, reviewer: { ...baseInterfaces.reviewer, offlineEnabled: true } },
      { ...baseInterfaces, executive: { ...baseInterfaces.executive, offlineEnabled: true } },
    ]) {
      const cur = await admin.api.call('get', '/settings/connect-mobile-features');
      const refused = await admin.api.call('put', '/settings/connect-mobile-features',
        { reason: 'connect mobile higher-role data refusal test',
          value: { settings: { ...(cur.body.settings as Record<string, unknown>), interfaces } } },
        { 'If-Match': `"${cur.body.version}"` });
      expect(refused.status).toBe(422);
    }
    // Negative: a client claiming a higher role in the query or headers
    // changes nothing - the server resolves the interface from the
    // authenticated session's assignments alone, never from claimed
    // role data. Actor a's field assignment has ended above, so the
    // claim is refused with no interface and no configuration at all.
    const claimed = await a.api.call('get',
      '/connect-mobile/interface?interface=executive&role=PMO_MANAGER',
      undefined, { 'x-mobile-role': 'executive', 'x-role': 'STEERING_CHAIR' });
    expect(claimed.status).toBe(200);
    expect(claimed.body.interface).not.toBe('executive');
    expect(claimed.body.interface).toBeNull();
    expect(claimed.body.interfaces).toEqual({});
    await setMobile({ settings: { interfaces: undefined } });
  });

  it('registers own devices only and never returns a token', async () => {
    const r1 = await a.api.call('post', '/connect-mobile/push/register',
      { device_id: `ios-${U}`, platform: 'ios', push_token: iosToken, app_version: '0.1.0', locale: 'ar' });
    expect(r1.status).toBe(200);
    expect(JSON.stringify(r1.body)).not.toContain(iosToken);
    const r2 = await a.api.call('post', '/connect-mobile/push/register',
      { device_id: `android-${U}`, platform: 'android', push_token: androidToken });
    expect(r2.status).toBe(200);
    expect((await a.api.call('post', '/connect-mobile/push/register',
      { device_id: `bad-${U}`, platform: 'ios', push_token: 'not-hex' })).status).toBe(422);
    const mine = await a.api.call('get', '/connect-mobile/devices');
    expect(mine.body.items.map((d: { device_id: string }) => d.device_id).sort())
      .toEqual([`android-${U}`, `ios-${U}`].sort());
    expect(JSON.stringify(mine.body)).not.toContain(iosToken);
    const other = await b.api.call('post', '/connect-mobile/push/unregister', { device_id: `ios-${U}` });
    expect(other.body.removed).toBe(0);
    const w = await db.query(`SELECT has_table_privilege('sham_app', 'connect_mobile_devices', 'INSERT') AS w,
                                     has_table_privilege('sham_app', 'connect_mobile_push_secrets', 'SELECT') AS s`);
    expect(w.rows[0].w).toBe(false);
    expect(w.rows[0].s).toBe(false);
  });

  it('takes admin-entered provider keys write-only and refuses everyone else', async () => {
    expect((await a.api.call('get', '/settings/connect-mobile-push-keys')).status).toBe(403);
    expect((await a.api.call('put', '/settings/connect-mobile-push-keys',
      { provider: 'apns', key: apnsFakeKey, reason: 'not an admin test' })).status).toBe(403);
    expect((await admin.api.call('put', '/settings/connect-mobile-push-keys',
      { provider: 'apns', key: 'not a key at all, plain text', reason: 'bad key shape test' })).status).toBe(422);
    const r1 = await admin.api.call('put', '/settings/connect-mobile-push-keys',
      { provider: 'apns', key: apnsFakeKey, reason: 'connect mobile server test' });
    expect(r1.status).toBe(200);
    expect(r1.body.apns_configured).toBe(true);
    expect(JSON.stringify(r1.body)).not.toContain('PRIVATE KEY');
    const r2 = await admin.api.call('put', '/settings/connect-mobile-push-keys',
      { provider: 'fcm', key: fcmFakeAccount, reason: 'connect mobile server test' });
    expect(r2.body.fcm_configured).toBe(true);
    const stored = await db.query(`SELECT sealed FROM connect_mobile_push_secrets ORDER BY provider`);
    for (const row of stored.rows as { sealed: string }[]) {
      expect(row.sealed.startsWith('v1:')).toBe(true);
      expect(row.sealed).not.toContain('PRIVATE KEY');
    }
  });

  it('sends IDs-only APNs and FCM pushes for new central notifications, then moves the cursor', async () => {
    const svc = app.get(MobilePushService);
    const apnsCalls: { token: string; payload: string; bundleId: string }[] = [];
    const fcmCalls: { token: string; projectId: string; data: unknown }[] = [];
    svc.apnsSend = async (args) => { apnsCalls.push(args); return 'ok'; };
    svc.fcmSend = async (args) => { fcmCalls.push(args); return 'ok'; };
    svc.fcmTokenExchange = async () => 'fake-access-token';
    // Package 23 use-gate: a recorded successful Test Connection matching the
    // exact fingerprint is required before the sender sends.
    await db.query(`
      INSERT INTO settings(key,value,description,updated_at)
      SELECT 'push.mobile.test', jsonb_build_object(
        'apns', jsonb_build_object('fingerprint', mobile_push_fingerprint('apns', f.value), 'ok', true,
          'at', to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')),
        'fcm', jsonb_build_object('fingerprint', mobile_push_fingerprint('fcm', f.value), 'ok', true,
          'at', to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'))),
        'test seed', now()
      FROM settings f WHERE f.key='mobile.features'
      ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()`);
    await db.query(`UPDATE connect_mobile_devices SET last_notification_at = now() - interval '1 hour' WHERE device_id LIKE $1`, [`%-${U}`]);
    const n = await db.query(
      `INSERT INTO notifications (user_id, channel, kind, title, body) VALUES ($1, 'in_app', 'assigned', 'SECRET-SITE-TITLE', 'secret body') RETURNING id`,
      [a.user.id]);
    const r = await svc.sendDue();
    expect(r.sent).toBeGreaterThanOrEqual(2);
    const mineApns = apnsCalls.filter((c) => c.token === iosToken);
    const mineFcm = fcmCalls.filter((c) => c.token === androidToken);
    expect(mineApns).toHaveLength(1);
    expect(mineFcm).toHaveLength(1);
    expect(mineApns[0]!.bundleId).toBe('app.workspace.connect');
    expect(mineApns[0]!.payload).not.toContain('SECRET');
    expect(JSON.parse(mineApns[0]!.payload)).toMatchObject({ type: 'assigned', entityId: n.rows[0].id, routeId: 'notifications' });
    expect(mineFcm[0]!.projectId).toBe('connect-mobile-test');
    expect(mineFcm[0]!.data).toMatchObject({ type: 'assigned', entityId: n.rows[0].id, routeId: 'notifications' });
    apnsCalls.length = 0;
    fcmCalls.length = 0;
    await svc.sendDue();
    expect(apnsCalls.filter((c) => c.token === iosToken)).toHaveLength(0);
    expect(fcmCalls.filter((c) => c.token === androidToken)).toHaveLength(0);
  });

  it('sends one real test push to the admin own devices only, sealed keys only (41)', async () => {
    const svc = app.get(MobilePushService);
    const apnsCalls: { token: string; payload: string }[] = [];
    const fcmCalls: { token: string; data: unknown }[] = [];
    svc.apnsSend = async (args) => { apnsCalls.push(args); return 'ok'; };
    svc.fcmSend = async (args) => { fcmCalls.push(args); return 'ok'; };
    svc.fcmTokenExchange = async () => 'fake-access-token';
    const adminIos = 'c'.repeat(64);
    const adminAndroid = `fcm-admin-${U}-abcdefghijklmnopqrstuvwxyz0123456789`;
    expect((await admin.api.call('post', '/connect-mobile/push/register',
      { device_id: `admin-ios-${U}`, platform: 'ios', push_token: adminIos })).status).toBe(200);
    expect((await admin.api.call('post', '/connect-mobile/push/register',
      { device_id: `admin-android-${U}`, platform: 'android', push_token: adminAndroid })).status).toBe(200);
    const before = await db.query(
      `SELECT last_notification_at FROM connect_mobile_devices WHERE device_id = $1`, [`admin-ios-${U}`]);
    // A non-admin is refused and nothing is sent.
    expect((await a.api.call('post', '/settings/connect-mobile-test-send', {})).status).toBe(403);
    expect(apnsCalls).toHaveLength(0);
    const r = await admin.api.call('post', '/settings/connect-mobile-test-send', {});
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
    expect(r.body.apns).toMatchObject({ devices: 1, sent: 1, failed: 0 });
    expect(r.body.fcm).toMatchObject({ devices: 1, sent: 1, failed: 0 });
    expect(JSON.stringify(r.body)).not.toContain(adminIos);
    expect(apnsCalls.map((c) => c.token)).toEqual([adminIos]);
    expect(fcmCalls.map((c) => c.token)).toEqual([adminAndroid]);
    expect(JSON.parse(apnsCalls[0]!.payload)).toMatchObject({ type: 'test', entityId: 'test', routeId: 'notifications' });
    expect(fcmCalls[0]!.data).toMatchObject({ type: 'test', entityId: 'test', routeId: 'notifications' });
    // The test send never moves the notification cursor.
    const after = await db.query(
      `SELECT last_notification_at FROM connect_mobile_devices WHERE device_id = $1`, [`admin-ios-${U}`]);
    expect(String(after.rows[0].last_notification_at)).toBe(String(before.rows[0].last_notification_at));
    // No sealed key entered = fail closed, even with a device registered; no env fallback.
    await admin.api.call('put', '/settings/connect-mobile-push-keys',
      { provider: 'apns', key: null, reason: 'connect mobile test-send env check' });
    apnsCalls.length = 0;
    const r2 = await admin.api.call('post', '/settings/connect-mobile-test-send', {});
    expect(r2.body.apns.sent).toBe(0);
    expect(r2.body.apns.detail).toContain('no APNs key is entered');
    expect(apnsCalls).toHaveLength(0);
    const state = await admin.api.call('get', '/settings/connect-mobile-push-keys');
    expect(state.body).not.toHaveProperty('apns_env_configured');
    expect(state.body).not.toHaveProperty('fcm_env_configured');
    await admin.api.call('put', '/settings/connect-mobile-push-keys',
      { provider: 'apns', key: apnsFakeKey, reason: 'connect mobile test-send restore' });
  });

  it('answers queued offline actions from the ledger, idempotently, approvals online-only', async () => {
    const n = await db.query(
      `INSERT INTO notifications (user_id, channel, kind, title) VALUES ($1, 'in_app', 'assigned', 'x') RETURNING id`, [a.user.id]);
    const body = {
      actions: [
        { id: `act-read-${U}`, kind: 'notification_read', group_id: 'g1', payload: { notification_id: n.rows[0].id } },
        { id: `act-approve-${U}`, kind: 'approval_decide', group_id: 'g1', payload: {} },
        { id: `act-unknown-${U}`, kind: 'teleport', group_id: 'g1', payload: {} },
      ],
    };
    // Negative (items 105, 113): actor a holds no mobile role, so the
    // server refuses the whole queue at the sync door -- and claiming a
    // higher role in headers changes nothing. Nothing is applied: the
    // notification stays unread and no ledger row is written.
    const refused = await a.api.call('post', '/connect-mobile/sync/actions', body,
      { 'x-mobile-role': 'executive', 'x-role': 'STEERING_CHAIR' });
    expect(refused.status).toBe(403);
    const unread = await db.query(`SELECT read_at FROM notifications WHERE id = $1`, [n.rows[0].id]);
    expect(unread.rows[0].read_at).toBeNull();
    const ledger = await db.query(
      `SELECT count(*)::int AS n FROM connect_mobile_sync_actions
        WHERE user_id = $1 AND client_action_id = $2`,
      [a.user.id, `act-read-${U}`]);
    expect(ledger.rows[0].n).toBe(0);
    // With the field role the server resolves field_internal itself and
    // admits the same queue; approvals stay online-only in the ledger.
    const assignmentId = await grantFieldRole(a.user.id);
    try {
      const r = await a.api.call('post', '/connect-mobile/sync/actions', body);
      expect(r.status).toBe(200);
      expect(r.body.items).toMatchObject([
        { state: 'done', reason: null, replayed: false },
        { state: 'attention', reason: 'online_only' },
        { state: 'attention', reason: 'unknown_kind' },
      ]);
      const replay = await a.api.call('post', '/connect-mobile/sync/actions', body);
      expect(replay.body.items[0]).toMatchObject({ state: 'done', replayed: true });
      const row = await db.query(`SELECT read_at FROM notifications WHERE id = $1`, [n.rows[0].id]);
      expect(row.rows[0].read_at).not.toBeNull();
    } finally {
      await endAssignment(assignmentId);
    }
  });

  it('the kill switch stops registration and sync but keeps the registry', async () => {
    // Field role held, so the sync refusal below is the kill switch
    // itself, not the role-interface admission at the same door.
    const assignmentId = await grantFieldRole(a.user.id);
    try {
      await setMobile({ settings: { killSwitch: true } });
      expect((await a.api.call('post', '/connect-mobile/push/register',
        { device_id: `ios2-${U}`, platform: 'ios', push_token: 'b'.repeat(64) })).status).toBe(403);
      expect((await a.api.call('post', '/connect-mobile/sync/actions',
        { actions: [{ id: `act-kill-${U}`, kind: 'device_heartbeat', payload: {} }] })).status).toBe(403);
      const mine = await a.api.call('get', '/connect-mobile/devices');
      expect(mine.body.items.length).toBeGreaterThanOrEqual(2);
      await setMobile({ settings: { killSwitch: false } });
    } finally {
      await endAssignment(assignmentId);
    }
  });


  it('emits companion events into the existing Outbox once per dedupe key (item 115)', async () => {
    // The automation Outbox is off until activated: capture its
    // switches, turn master + event_intake + outbox on for this proof,
    // and restore them exactly after, whatever happens.
    const before = await db.query(
      `SELECT value FROM settings WHERE key = 'automation.orchestration'`);
    const saved = (before.rows[0]?.value ?? {}) as Record<string, unknown>;
    const setOrchestration = (on: boolean) => db.query(
      `INSERT INTO settings (key, value, description, updated_at)
       VALUES ('automation.orchestration', $1::jsonb, 'Orchestration engine.', now())
       ON CONFLICT (key) DO UPDATE
         SET value = settings.value || $1::jsonb, updated_at = now()`,
      [JSON.stringify(on
        ? { enabled: true, event_intake: true, outbox: true }
        : {
            enabled: saved.enabled === true,
            event_intake: saved.event_intake === true,
            outbox: saved.outbox === true,
          })]);
    // Field role held so the sync door admits the queue (items 105, 113).
    const assignmentId = await grantFieldRole(a.user.id);
    try {
      await setOrchestration(true);
      await setMobile({ settings: { enabled: true, killSwitch: false } });
      const n = await db.query(
        `INSERT INTO notifications (user_id, channel, kind, title) VALUES ($1, 'in_app', 'assigned', 'x') RETURNING id`,
        [a.user.id]);
      const body = {
        actions: [
          { id: `act-outbox-read-${U}`, kind: 'notification_read', payload: { notification_id: n.rows[0].id } },
          { id: `act-outbox-unknown-${U}`, kind: 'teleport', payload: { title: 'SECRET' } },
        ],
      };
      // Each door twice: the second answer is a replay/repeat read and
      // the Outbox dedupe key must keep exactly one row per event.
      expect((await a.api.call('get', '/connect-mobile/interface')).status).toBe(200);
      expect((await a.api.call('get', '/connect-mobile/interface')).status).toBe(200);
      expect((await a.api.call('post', '/connect-mobile/sync/actions', body)).status).toBe(200);
      expect((await a.api.call('post', '/connect-mobile/sync/actions', body)).status).toBe(200);
      const rows = await db.query(
        `SELECT event, dedupe_key, subject FROM automation_event_outbox
          WHERE source = 'connect_mobile'
            AND (dedupe_key LIKE $1 OR dedupe_key LIKE $2 OR dedupe_key LIKE $3)
          ORDER BY event`,
        [
          `mobile.interface.routed:${a.user.id}:%`,
          `mobile.offline.applied:${n.rows[0].id}:act-outbox-read-${U}`,
          `mobile.offline.conflict:act-outbox-unknown-${U}:act-outbox-unknown-${U}`,
        ]);
      expect(rows.rows.map((r: { event: string }) => r.event)).toEqual([
        'mobile_interface_routed',
        'mobile_offline_applied',
        'mobile_offline_conflict',
      ]);
      for (const r of rows.rows as { subject: Record<string, unknown> }[]) {
        // IDs only: no payload, title or token ever reaches the Outbox.
        // The one intake (automation_emit_event) stamps its envelope
        // (origin_actor/actor/correlation_id/hop_depth/max_hop_depth) on
        // every event subject; those five keys are the intake's, and every
        // other key the mobile emission itself carries is event_name or
        // an *_id identifier.
        expect(JSON.stringify(r.subject)).not.toContain('SECRET');
        const envelope = new Set([
          'origin_actor', 'actor', 'correlation_id', 'hop_depth', 'max_hop_depth',
        ]);
        expect(Object.keys(r.subject).filter(
          (k) => !envelope.has(k) && k !== 'event_name' && !k.endsWith('_id'),
        )).toEqual([]);
      }
      // The kill switch locks the session: one locked row per session.
      await setMobile({ settings: { killSwitch: true } });
      expect((await a.api.call('get', '/connect-mobile/interface')).status).toBe(200);
      expect((await a.api.call('get', '/connect-mobile/interface')).status).toBe(200);
      const locked = await db.query(
        `SELECT count(*)::int AS n FROM automation_event_outbox
          WHERE source = 'connect_mobile' AND event = 'mobile_session_locked'
            AND dedupe_key LIKE $1`,
        [`mobile.session.locked:${a.user.id}:%`]);
      expect(locked.rows[0].n).toBe(1);
    } finally {
      await endAssignment(assignmentId);
      await setMobile({ settings: { enabled: true, killSwitch: false } });
      await setOrchestration(false);
    }
  });

  it('tests entered items and builds from the sealed inventory with a one-time token (9985)', async () => {
    const svc = app.get(ConnectMobileService);
    await setMobile({
      flat: { push_fcm_enabled: true },
      settings: {
        branding: {
          enabled: true, appNameEn: 'Acme Connect', appNameAr: 'أكمي كونكت',
          shortNameEn: 'Acme', shortNameAr: 'أكمي', primaryColor: '#12545c',
          accentColor: '#c8a24a', backgroundColor: '#ffffff', splashColor: '',
          iconBackgroundColor: '#12545c', statusBarStyle: 'light',
        },
      },
    });
    const gs = JSON.stringify({
      project_info: { project_id: 'connect-mobile-test' },
      client: [{ client_info: { android_client_info: { package_name: 'app.workspace.connect' } } }],
    });
    expect((await admin.api.call('put', '/settings/connect-mobile-google-services',
      { google_services_json: gs, reason: 'connect mobile build test' })).status).toBe(200);
    const gsTest = await admin.api.call('post', '/settings/connect-mobile-test', { provider: 'google_services' });
    expect(gsTest.body).toMatchObject({ provider: 'google_services', ok: true, project_id: 'connect-mobile-test' });
    // FCM test exchanges the sealed service account; the network answer is faked at the service seam.
    const realFetch = svc.fetchImpl;
    svc.fetchImpl = (async () => new Response(JSON.stringify({ access_token: 'fake' }), { status: 200 })) as typeof fetch;
    const fcmTest = await admin.api.call('post', '/settings/connect-mobile-test', { provider: 'fcm' });
    expect(fcmTest.body).toMatchObject({ provider: 'fcm', ok: true });
    await resetBuildGuard();
    // Fine-grained PAT only (99985): a classic token is refused at save, before sealing.
    const classic = await admin.api.call('put', '/settings/connect-mobile-build', {
      enabled: true, owner: 'scupecenter', repo: 'My_Repo', ref: 'main',
      server_url: 'https://pmis.example.com', android_workflow: 'mobile-android.yml',
      ios_workflow: 'mobile-ios.yml', token: 'ghp_fakeclassictoken1234567890', reason: 'connect mobile build test',
    });
    expect(classic.status).toBe(422);
    // Build configuration: token write-only and sealed, never returned.
    const cfg = await admin.api.call('put', '/settings/connect-mobile-build', {
      enabled: true, owner: 'scupecenter', repo: 'My_Repo', ref: 'main',
      server_url: 'https://pmis.example.com', android_workflow: 'mobile-android.yml',
      ios_workflow: 'mobile-ios.yml', token: 'github_pat_fakebuildtoken1234567890', reason: 'connect mobile build test',
    });
    expect(cfg.status).toBe(200);
    expect(cfg.body).toMatchObject({ enabled: true, token_configured: true });
    expect(JSON.stringify(cfg.body)).not.toContain('github_pat_fakebuildtoken');
    // Dispatch mints a one-time token and hands it to the workflow; capture it at the seam.
    let dispatched: { inputs?: { build_token?: string; server_url?: string } } = {};
    svc.fetchImpl = (async (_url: unknown, init?: { body?: string }) => {
      dispatched = JSON.parse(init?.body ?? '{}') as typeof dispatched;
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    const disp = await admin.api.call('post', '/settings/connect-mobile-build/dispatch',
      { platform: 'android', reason: 'connect mobile build test' });
    expect(disp.body).toMatchObject({ platform: 'android', dispatched: true });
    const oneTime = dispatched.inputs?.build_token ?? '';
    expect(oneTime.length).toBeGreaterThan(20);
    // INT-09: server_url is not a dispatch input; the sealed inventory carries it.
    expect(dispatched.inputs?.server_url).toBeUndefined();
    // The one-time token alone proves nothing (it is a visible dispatch input): the runner
    // must also prove itself with a GitHub OIDC identity matching the entered build
    // configuration. Every refusal below leaves the token unconsumed for the real runner.
    const realOidc = svc.oidcVerifyImpl;
    const claims = (over: Record<string, string> = {}) => ({
      repository: 'scupecenter/My_Repo',
      workflow_ref: 'scupecenter/My_Repo/.github/workflows/mobile-android.yml@refs/heads/main',
      ref: 'refs/heads/main', run_id: '9985-run-1', event_name: 'workflow_dispatch', ...over,
    });
    const exchange = (platform: string) => admin.api.call('post', '/connect-mobile/build-inventory',
      { token: oneTime, platform, oidc_token: 'fake-oidc-token-1234567890' });
    expect((await admin.api.call('post', '/connect-mobile/build-inventory',
      { token: oneTime, platform: 'android' })).status).not.toBe(200);
    svc.oidcVerifyImpl = async () => null;
    expect((await exchange('android')).status).toBe(403);
    svc.oidcVerifyImpl = async () => claims({ repository: 'other/Repo',
      workflow_ref: 'other/Repo/.github/workflows/mobile-android.yml@refs/heads/main' });
    expect((await exchange('android')).status).toBe(403);
    svc.oidcVerifyImpl = async () => claims({
      workflow_ref: 'scupecenter/My_Repo/.github/workflows/mobile-ios.yml@refs/heads/main' });
    expect((await exchange('ios')).status).toBe(403);
    // Wrong platform with the correct iOS runner identity also refuses (the token was
    // minted for android) and still leaves the token unconsumed.
    svc.oidcVerifyImpl = async () => claims({ run_id: '9985-run-ios',
      workflow_ref: 'scupecenter/My_Repo/.github/workflows/mobile-ios.yml@refs/heads/main' });
    expect((await exchange('ios')).status).toBe(403);
    // The real runner exchanges it once for the sealed inventory; reuse refuses, and the
    // same run identity cannot redeem a second exchange. A parallel test file
    // dispatching android supersedes this unused token (99985 keeps one live
    // token per platform), so re-dispatch and retry with a fresh run identity.
    svc.oidcVerifyImpl = async () => claims();
    await resetBuildGuard();
    let inv = await exchange('android');
    for (let attempt = 1; inv.status !== 200 && attempt <= 5; attempt++) {
      await resetBuildGuard();
      // A parallel suite sharing the database may have rewritten the entered
      // build configuration; re-enter it before each fresh dispatch.
      expect((await admin.api.call('put', '/settings/connect-mobile-build', {
        enabled: true, owner: 'scupecenter', repo: 'My_Repo', ref: 'main',
        server_url: 'https://pmis.example.com', android_workflow: 'mobile-android.yml',
        ios_workflow: 'mobile-ios.yml', token: 'github_pat_fakebuildtoken1234567890',
        reason: 'connect mobile build test',
      })).status).toBe(200);
      const d = await admin.api.call('post', '/settings/connect-mobile-build/dispatch',
        { platform: 'android', reason: 'connect mobile build test' });
      expect(d.body).toMatchObject({ platform: 'android', dispatched: true });
      const fresh = dispatched.inputs?.build_token ?? '';
      svc.oidcVerifyImpl = async () => claims({ run_id: `9985-run-retry-${attempt}` });
      inv = await admin.api.call('post', '/connect-mobile/build-inventory',
        { token: fresh, platform: 'android', oidc_token: 'fake-oidc-token-1234567890' });
    }
    expect(inv.status, `${JSON.stringify(inv.body)} ${await buildDiag(dispatched.inputs?.build_token ?? oneTime)}`).toBe(200);
    expect(inv.body.server_url).toBe('https://pmis.example.com');
    expect(inv.body.google_services_json).toContain('connect-mobile-test');
    expect(inv.body.version_name).toBeTruthy();
    expect(typeof inv.body.version_code).toBe('number');
    expect(typeof inv.body.auto_increment_build_number).toBe('boolean');
    expect(inv.body.android_keystore_base64).toBeUndefined();
    // White-label identity rides the inventory resolved (splash falls back to background).
    expect(inv.body).toMatchObject({
      branding_enabled: true, app_name_en: 'Acme Connect', app_name_ar: 'أكمي كونكت',
      app_short_name_en: 'Acme', branding_primary_color: '#12545c',
      branding_splash_color: '#ffffff', branding_status_bar_style: 'light',
    });
    expect((await exchange('android')).status).toBe(403);
    // Expiry, FCM switched off, and the build switched off after dispatch each refuse or
    // withhold, on fresh one-time tokens from fresh dispatches.
    const dispatchAgain = async (): Promise<string> => {
      expect((await admin.api.call('put', '/settings/connect-mobile-build', {
        enabled: true, owner: 'scupecenter', repo: 'My_Repo', ref: 'main',
        server_url: 'https://pmis.example.com', android_workflow: 'mobile-android.yml',
        ios_workflow: 'mobile-ios.yml', token: 'github_pat_fakebuildtoken1234567890',
        reason: 'connect mobile build test',
      })).status).toBe(200);
      const d = await admin.api.call('post', '/settings/connect-mobile-build/dispatch',
        { platform: 'android', reason: 'connect mobile build test' });
      expect(d.body).toMatchObject({ platform: 'android', dispatched: true });
      return dispatched.inputs?.build_token ?? '';
    };
    const exchangeWith = (token: string, runId: string) => {
      svc.oidcVerifyImpl = async () => claims({ run_id: runId });
      return admin.api.call('post', '/connect-mobile/build-inventory',
        { token, platform: 'android', oidc_token: 'fake-oidc-token-1234567890' });
    };
    const expired = await dispatchAgain();
    await db.query(`UPDATE connect_mobile_build_tokens SET expires_at = now() - interval '1 minute'
                     WHERE used_at IS NULL`);
    expect((await exchangeWith(expired, '9985-run-expired')).status).toBe(403);
    await setMobile({ flat: { push_fcm_enabled: false } });
    let fcmOffInv = await exchangeWith(await dispatchAgain(), '9985-run-fcm-off');
    for (let attempt = 1; fcmOffInv.status !== 200 && attempt <= 5; attempt++) {
      await resetBuildGuard();
      fcmOffInv = await exchangeWith(await dispatchAgain(), `9985-run-fcm-off-${attempt}`);
    }
    expect(fcmOffInv.status).toBe(200);
    expect(fcmOffInv.body.google_services_json).toBeNull();
    const buildOff = await dispatchAgain();
    expect((await admin.api.call('put', '/settings/connect-mobile-build', {
      enabled: false, owner: 'scupecenter', repo: 'My_Repo', ref: 'main',
      server_url: 'https://pmis.example.com', android_workflow: 'mobile-android.yml',
      ios_workflow: 'mobile-ios.yml', token: 'github_pat_fakebuildtoken1234567890',
      reason: 'connect mobile build test off after dispatch',
    })).status).toBe(200);
    expect((await exchangeWith(buildOff, '9985-run-build-off')).status).toBe(403);
    svc.oidcVerifyImpl = realOidc;
    svc.fetchImpl = realFetch;
    await setMobile({ flat: { push_fcm_enabled: false } });
    // Switching the build off and clearing the token stops later builds.
    const off = await admin.api.call('put', '/settings/connect-mobile-build', {
      enabled: false, owner: 'scupecenter', repo: 'My_Repo', ref: 'main',
      server_url: 'https://pmis.example.com', android_workflow: 'mobile-android.yml',
      ios_workflow: 'mobile-ios.yml', token: null, reason: 'connect mobile build test cleanup',
    });
    expect(off.body).toMatchObject({ enabled: false, token_configured: false });
    await admin.api.call('put', '/settings/connect-mobile-google-services',
      { google_services_json: null, reason: 'connect mobile build test cleanup' });
  });

  it('registers a finished build in the marketplace, tests both workflows, and deletes the signing key (prev51)', async () => {
    const svc = app.get(ConnectMobileService);
    const realFetch = svc.fetchImpl;
    const realOidc = svc.oidcVerifyImpl;
    await resetBuildGuard();
    // Build configuration on, both workflows entered.
    expect((await admin.api.call('put', '/settings/connect-mobile-build', {
      enabled: true, owner: 'scupecenter', repo: 'My_Repo', ref: 'main',
      server_url: 'https://pmis.example.com', android_workflow: 'mobile-android.yml',
      ios_workflow: 'mobile-ios.yml', token: 'github_pat_fakebuildtoken1234567890',
      reason: 'prev51 build registration test',
    })).status).toBe(200);
    // The build test checks BOTH workflows and names the missing one.
    svc.fetchImpl = (async (url: unknown) => new Response(null,
      { status: String(url).includes('mobile-ios.yml') ? 404 : 200 })) as typeof fetch;
    const missingIos = await admin.api.call('post', '/settings/connect-mobile-test', { provider: 'build' });
    expect(missingIos.body).toMatchObject({ provider: 'build', ok: false });
    expect(String(missingIos.body.detail)).toContain('iOS workflow (mobile-ios.yml)');
    svc.fetchImpl = (async () => new Response(null, { status: 200 })) as typeof fetch;
    const bothOk = await admin.api.call('post', '/settings/connect-mobile-test', { provider: 'build' });
    expect(bothOk.body).toMatchObject({ provider: 'build', ok: true });
    expect(String(bothOk.body.detail)).toContain('both workflows');
    // An empty public server address fails the build test and is refused at dispatch:
    // the runner could neither exchange the sealed inventory nor register its file.
    expect((await admin.api.call('put', '/settings/connect-mobile-build', {
      enabled: true, owner: 'scupecenter', repo: 'My_Repo', ref: 'main',
      server_url: '', android_workflow: 'mobile-android.yml',
      ios_workflow: 'mobile-ios.yml', reason: 'prev51 empty server_url test',
    })).status).toBe(200);
    const noServerUrl = await admin.api.call('post', '/settings/connect-mobile-test', { provider: 'build' });
    expect(noServerUrl.body).toMatchObject({ provider: 'build', ok: false });
    expect(String(noServerUrl.body.detail)).toContain('public server address');
    expect((await admin.api.call('post', '/settings/connect-mobile-build/dispatch',
      { platform: 'ios', reason: 'prev51 empty server_url test' })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/connect-mobile-build', {
      enabled: true, owner: 'scupecenter', repo: 'My_Repo', ref: 'main',
      server_url: 'https://pmis.example.com', android_workflow: 'mobile-android.yml',
      ios_workflow: 'mobile-ios.yml', reason: 'prev51 server_url restored',
    })).status).toBe(200);
    // Dispatch + inventory exchange, then the runner registers its finished file.
    let dispatched: { inputs?: { build_token?: string } } = {};
    svc.fetchImpl = (async (_url: unknown, init?: { body?: string }) => {
      dispatched = JSON.parse(init?.body ?? '{}') as typeof dispatched;
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    expect((await admin.api.call('post', '/settings/connect-mobile-build/dispatch',
      { platform: 'android', reason: 'prev51 build registration test' })).body)
      .toMatchObject({ dispatched: true });
    const runId = `prev51-run-${U}`;
    svc.oidcVerifyImpl = async () => ({
      repository: 'scupecenter/My_Repo',
      workflow_ref: 'scupecenter/My_Repo/.github/workflows/mobile-android.yml@refs/heads/main',
      ref: 'refs/heads/main', run_id: runId, event_name: 'workflow_dispatch',
    });
    await resetBuildGuard();
    let inv = await admin.api.call('post', '/connect-mobile/build-inventory',
      { token: dispatched.inputs?.build_token ?? '', platform: 'android', oidc_token: 'fake-oidc-token-1234567890' });
    // A parallel android dispatch supersedes the unused token (99985); retry fresh.
    for (let attempt = 1; inv.status !== 200 && attempt <= 5; attempt++) {
      await resetBuildGuard();
      expect((await admin.api.call('put', '/settings/connect-mobile-build', {
        enabled: true, owner: 'scupecenter', repo: 'My_Repo', ref: 'main',
        server_url: 'https://pmis.example.com', android_workflow: 'mobile-android.yml',
        ios_workflow: 'mobile-ios.yml', token: 'github_pat_fakebuildtoken1234567890',
        reason: 'prev51 build registration test',
      })).status).toBe(200);
      expect((await admin.api.call('post', '/settings/connect-mobile-build/dispatch',
        { platform: 'android', reason: 'prev51 build registration test' })).body)
        .toMatchObject({ dispatched: true });
      inv = await admin.api.call('post', '/connect-mobile/build-inventory',
        { token: dispatched.inputs?.build_token ?? '', platform: 'android', oidc_token: 'fake-oidc-token-1234567890' });
    }
    expect(inv.status, `${JSON.stringify(inv.body)} ${await buildDiag(dispatched.inputs?.build_token ?? '')}`).toBe(200);
    const apk = Buffer.from(`fake-apk-${U}`);
    const registered = await svc.buildRelease({
      'x-build-platform': 'android', 'x-build-oidc-token': 'fake-oidc-token-1234567890',
      'x-build-file-name': 'connect-mobile.apk', 'x-build-signed': 'true', 'x-build-version': '1.0.0',
    }, apk);
    expect(registered).toMatchObject({ registered: true, enabled: true, signed: true,
      card_key: 'mobile:connect-mobile-android' });
    // The same run cannot register twice.
    await expect(svc.buildRelease({
      'x-build-platform': 'android', 'x-build-oidc-token': 'fake-oidc-token-1234567890',
      'x-build-file-name': 'connect-mobile.apk', 'x-build-signed': 'true', 'x-build-version': '1.0.0',
    }, apk)).rejects.toThrow();
    // The enabled release is listed and its stored file downloads byte-identical.
    const releases = await admin.api.call('get', '/connect-mobile/app-releases');
    const android = (releases.body.items as Record<string, unknown>[])
      .find((r) => r.card_key === 'mobile:connect-mobile-android');
    expect(android).toMatchObject({ enabled: true, scan_status: 'scan_pass' });
    expect(String(android?.changelog_en)).toContain('/api/v1/connect-mobile/app-releases/android/download');
    const dl = await admin.api.call('get', '/connect-mobile/app-releases/android/download')
      .buffer(true).parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(dl.status).toBe(200);
    expect(Buffer.isBuffer(dl.body) && (dl.body as Buffer).equals(apk)).toBe(true);
    expect(String(dl.headers['x-file-sha256'] ?? '')).toMatch(/^[0-9a-f]{64}$/);
    // Deleting the signing key removes the sealed store; the test then fails closed.
    await db.query(
      `INSERT INTO connect_mobile_signing_secret (id, sealed, alias, fingerprint, serial, source)
       VALUES (true, $1, 'connect-mobile', $2, '01AB', 'imported')
       ON CONFLICT (id) DO UPDATE SET sealed = EXCLUDED.sealed, fingerprint = EXCLUDED.fingerprint`,
      ['v1:fake-sealed-signing-key-for-prev51-test', Array(32).fill('AB').join(':')]);
    const del = await admin.api.call('post', '/settings/connect-mobile-signing-key/delete',
      { reason: 'prev51 signing key delete test' });
    expect(del.status).toBe(200);
    expect(del.body).toMatchObject({ persisted: false });
    const left = await db.query('SELECT count(*)::int AS n FROM connect_mobile_signing_secret');
    expect(left.rows[0].n).toBe(0);
    const signTest = await admin.api.call('post', '/settings/connect-mobile-test', { provider: 'android_signing' });
    expect(signTest.body).toMatchObject({ provider: 'android_signing', ok: false });
    expect((await admin.api.call('post', '/settings/connect-mobile-signing-key/delete',
      { reason: 'prev51 signing key delete again' })).status).toBe(422);
    svc.oidcVerifyImpl = realOidc;
    svc.fetchImpl = realFetch;
    expect((await admin.api.call('put', '/settings/connect-mobile-build', {
      enabled: false, owner: 'scupecenter', repo: 'My_Repo', ref: 'main',
      server_url: 'https://pmis.example.com', android_workflow: 'mobile-android.yml',
      ios_workflow: 'mobile-ios.yml', token: null, reason: 'prev51 build registration cleanup',
    })).status).toBe(200);
  });

  it('the bearer write scope is exact-path only', () => {
    expect(tokenMayCall(['connect-mobile.write'], 'POST', '/connect-mobile/push/register')).toBe(true);
    expect(tokenMayCall(['connect-mobile.write'], 'POST', '/connect-mobile/sync/actions')).toBe(true);
    expect(tokenMayCall(['connect-mobile.write'], 'POST', '/connect-mobile/devices')).toBe(false);
    expect(tokenMayCall(['connect-mobile.write'], 'GET', '/connect-mobile/devices')).toBe(false);
    expect(tokenMayCall(['sites:read'], 'POST', '/connect-mobile/push/register')).toBe(false);
  });
});

describe('connect mobile push crypto (fake keys)', () => {
  it('seals and opens provider keys, bound to the provider', () => {
    const sealed = sealPushKey(TEST_TOTP_ENC_KEY, 'apns', apnsFakeKey);
    expect(sealed).not.toContain('PRIVATE KEY');
    expect(openPushKey(TEST_TOTP_ENC_KEY, 'apns', sealed)).toBe(apnsFakeKey);
    expect(() => openPushKey(TEST_TOTP_ENC_KEY, 'fcm', sealed)).toThrow();
  });

  it('signs a verifiable APNs ES256 provider token and FCM RS256 assertion', () => {
    const now = Math.floor(Date.now() / 1000);
    const jwt = apnsProviderToken('TEAMTEST01', 'KEYTEST001', apnsFakeKey, now);
    const [h, p, sig] = jwt.split('.') as [string, string, string];
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({ alg: 'ES256', kid: 'KEYTEST001' });
    expect(JSON.parse(Buffer.from(p, 'base64url').toString())).toEqual({ iss: 'TEAMTEST01', iat: now });
    expect(verify('SHA256', Buffer.from(`${h}.${p}`), { key: ec.publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(sig, 'base64url'))).toBe(true);

    const account = parseFcmServiceAccount(fcmFakeAccount);
    expect(account?.projectId).toBe('connect-mobile-test');
    const assertion = fcmOAuthAssertion(account!, now);
    const [fh, fp, fsig] = assertion.split('.') as [string, string, string];
    expect(JSON.parse(Buffer.from(fp, 'base64url').toString())).toMatchObject({
      iss: 'push@connect-mobile-test.iam.gserviceaccount.com',
      aud: 'https://oauth2.googleapis.com/token',
    });
    expect(verify('RSA-SHA256', Buffer.from(`${fh}.${fp}`), rsa.publicKey, Buffer.from(fsig, 'base64url'))).toBe(true);
    expect(parseFcmServiceAccount('{"nope":true}')).toBeNull();
  });

  it('payloads carry IDs and type only', () => {
    const data = { type: 'assigned', entityId: 'n-1', routeId: 'notifications' };
    expect(JSON.parse(apnsPayload(data))).toEqual({
      aps: { alert: { title: 'Connect', body: 'You have a new notification' }, sound: 'default', badge: 1 },
      ...data,
    });
    expect(fcmMessage('tok', data)).toMatchObject({ message: { token: 'tok', data } });
  });
});
