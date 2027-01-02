import type { NestExpressApplication } from '@nestjs/platform-express';
import * as argon2 from 'argon2';
import { randomBytes, randomInt } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client as PgClient } from 'pg';
import request from 'supertest';
import { createApp } from '../src/app.factory';
import type { AppConfig } from '../src/config/config';
import { BOOTSTRAP_ADMIN, TEST_CONTEXT_KEY } from './global-setup';
import { beginContext, parseContextKey, type ContextInput } from '../src/common/session-context';
import { parseMasterKeys } from '../src/config/file-crypto';

export const API = '/api/v1';
/** Local-disk document storage of the test run (one directory per process; the object keys are random). */
const TEST_STORAGE_DIR = join(tmpdir(), `sham-test-storage-${process.pid}`);
/** 32 bytes, test only. */
export const TEST_TOTP_ENC_KEY = '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';
/** 32 bytes, test only (the envelope master key of stored files). */
export const TEST_FILE_ENC_KEY = 'ffeeddccbbaa99887766554433221100ffeeddccbbaa99887766554433221100';
export const PASSWORD = 'Correct-Horse-Battery-9';
export const NEW_PASSWORD = 'Another-Strong-Phrase-42';

export function testConfig(over: Partial<AppConfig> = {}): AppConfig {
  return {
    nodeEnv: 'test',
    databaseUrl: process.env.TEST_DATABASE_URL as string, // connects as sham_app
    port: 0,
    host: '127.0.0.1',
    cookieSecure: false,
    logHmacKey: 'test-only-hmac-key-0123456789abcdef',
    totpEncKey: TEST_TOTP_ENC_KEY,
    contextKey: TEST_CONTEXT_KEY,
    jobsEnabled: false,
    pushRegistration: {
      firebase: { registered: false, projectId: '', clientEmail: '', privateKey: '' },
      supabase: { registered: false, url: '', anonKey: '' },
    },
    storage: { driver: 'local', localDir: TEST_STORAGE_DIR },
    fileEnc: parseMasterKeys({ FILE_ENC_KEY: TEST_FILE_ENC_KEY, FILE_ENC_KEY_ID: 'k1' }),
    scan: { mode: 'clamd', socket: process.env.TEST_CLAMD_SOCKET, host: '127.0.0.1', port: 3310, timeoutMs: 5000, onFailure: 'fail_closed' },
    // The /dashboard cache is off in the suites: many change data straight in the database and read again. test/dashboard-cache.test.ts overrides it.
    dashboardCacheTtlMs: 0,
    ...over,
  };
}

export async function startApp(over: Partial<AppConfig> = {}): Promise<NestExpressApplication> {
  const app = await createApp(testConfig(over), { logger: false });
  await app.init();
  return app;
}

/** Superuser connection to the test database, for fixtures and for reading what sham_app cannot read. */
/** Superuser connection to a named suite database (TEST_SUPER_URL_<suffix>; see global-setup). */
export async function superDbFor(suffix: string): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env[`TEST_SUPER_URL_${suffix}`] });
  await c.connect();
  return c;
}

/** The SSO suites' own database (see global-setup): Enforce SSO there refuses nobody else. */
export async function superDbSso(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_SSO });
  await c.connect();
  return c;
}
export async function startSsoApp(): Promise<NestExpressApplication> {
  return startApp({ databaseUrl: process.env.TEST_DATABASE_URL_SSO as string, appBaseUrl: 'https://sp.example.invalid' });
}

/** Alert-rule suites disable every other rule and run alert_rules_run globally: own database. */
export async function superDbAlertRules(): Promise<PgClient> {
  return superDbFor('ALERTRULES');
}
export async function superDb(solo = false): Promise<PgClient> {
  const c = new PgClient({ connectionString: solo ? process.env.TEST_SUPER_URL_SOLO : process.env.TEST_SUPER_URL });
  await c.connect();
  return c;
}

/**
 * The notification suites switch shared settings rows (notifications.personal allow_personal/dedupe,
 * notifications.alert_dedupe, notifications.quiet_summary, notifications.escalation, notifications.policy
 * switch/hourly cap) that every parallel
 * suite on the one test database reads: a personal PUT meets 403 while allow_personal is off, and the
 * alert-dedupe BEFORE INSERT gate can suppress another suite's notification insert while grouping is on.
 * Those suites serialise on this one advisory lock for their whole file instead of retrying through each
 * other's windows. The lock is session-level on its own connection, so a crashed suite releases it when
 * its process ends; callers restore the settings they switched before releasing.
 */
export async function notificationSettingsLock(): Promise<PgClient> {
  const c = await superDb();
  await c.query(`SELECT pg_advisory_lock(hashtext('notifications.settings.suites'))`);
  return c;
}
export async function releaseNotificationSettingsLock(c: PgClient): Promise<void> {
  try {
    await c.query(`SELECT pg_advisory_unlock(hashtext('notifications.settings.suites'))`);
  } finally {
    await c.end();
  }
}

/**
 * Several suites write sections of the one shared ui.features setting row (avatars, contract_lifecycle,
 * data_hub, field_pwa, map, finance_hub, time_tracking, pmo_wbs, comment_engine, due_dates) while
 * ui-features asserts the whole sections object and settings-defaults asserts the shipped/current
 * avatars: a parallel suite's save (or its restore) lands inside those assertions. Those suites
 * serialise on this one advisory lock for their whole file, like the notification-settings suites
 * above; callers restore the sections they switched before releasing.
 */
export async function uiFeaturesLock(): Promise<PgClient> {
  const c = await superDb();
  await c.query(`SELECT pg_advisory_lock(hashtext('ui.features.suites'))`);
  return c;
}
/** The SSO suites switch the one shared security.m365_sso row (and the SCIM ext setting) that
 * each of them asserts as seeded-off; they serialise on this lock for their whole file. */
export async function ssoSettingsLock(): Promise<PgClient> {
  const c = await superDb();
  await c.query(`SELECT pg_advisory_lock(hashtext('sso.settings.suites'))`);
  return c;
}
export async function releaseSsoSettingsLock(c: PgClient): Promise<void> {
  try {
    await c.query(`SELECT pg_advisory_unlock(hashtext('sso.settings.suites'))`);
  } finally {
    await c.end();
  }
}

export async function releaseUiFeaturesLock(c: PgClient): Promise<void> {
  try {
    await c.query(`SELECT pg_advisory_unlock(hashtext('ui.features.suites'))`);
  } finally {
    await c.end();
  }
}

/**
 * The automation orchestration switch (automation.orchestration) is one shared
 * settings row on the one test database, and the event-coverage triggers on
 * the core tables read it for every parallel suite's writes: while it is ON,
 * unrelated suites queue Outbox events, their writes slow down through the
 * drain, and an emit that must be 'off' answers 'queued'. The suites that
 * switch it serialise on advisory lock 7704297, but a restore written at the
 * end of a test body never runs when an assertion above it fails, so ON
 * leaked for the rest of the run (#4423: one global drain count of 2 instead
 * of 1 left it on, and the queued answers and 30s/180s timeouts followed).
 * Every toggling suite therefore restores the shipped OFF value in afterEach,
 * before releasing the lock, whatever the test outcome was. Direct update,
 * like new-device's afterEach: cleanup must not depend on the admin session
 * or the settings door surviving the failure it cleans up after. A leftover
 * open transaction on the suite connection is rolled back first, so the
 * restore commits instead of hiding inside it.
 */
export async function restoreAutomationOrchestrationOff(db: PgClient): Promise<void> {
  await db.query('ROLLBACK');
  await db.query(
    `UPDATE settings SET value = value || '{"enabled": false, "assign": false, "transition": false,
       "create": false, "fill": false, "comment": false, "escalate": false, "email": false,
       "webhook": false, "event_intake": false, "outbox": false, "outbox_max_attempts": 5,
       "outbox_retry_minutes": 15, "outbox_batch": 100}'::jsonb, updated_at = now()
      WHERE key = 'automation.orchestration'`);
}
/**
 * The external-integrations suites (external-integrations, -teams, -slack, slack and
 * scim-patch) switch the shared ext_integration_settings rows
 * (scim/esign/erp/jira/release/teams/slack/google_meet) and the native Slack workspaces on
 * the one test database: each asserts off-by-default at entry, then enables its kind
 * mid-file, so a reset alone still races — a sibling can enable a kind between another
 * suite's reset and its assertion, or be switched off mid-journey by that reset. Those
 * suites serialise on this one advisory lock for their whole file, like the
 * notification-settings suites above, and reset every kind to the shipped default on
 * entry and on exit while holding it. The lock is session-level on its own connection,
 * so a crashed suite releases it when its process ends.
 */
export async function externalIntegrationsLock(): Promise<PgClient> {
  const c = await superDb();
  await c.query(`SELECT pg_advisory_lock(hashtext('external.integrations.suites'))`);
  return c;
}
export async function releaseExternalIntegrationsLock(c: PgClient): Promise<void> {
  try {
    await c.query(`SELECT pg_advisory_unlock(hashtext('external.integrations.suites'))`);
  } finally {
    await c.end();
  }
}

/** Every external-integration kind back to the shipped default: release on, the rest off, empty config, no secret. */
export async function resetExternalIntegrations(api: Api, reason: string): Promise<void> {
  for (const kind of ['scim', 'esign', 'erp', 'jira', 'release', 'teams', 'slack', 'zoom', 'google_meet', 'sharepoint', 'onedrive']) {
    // 'release' ships enabled (ext_settings_json COALESCE), every other kind ships off.
    const off = await api.call('put', `/settings/integrations/external/${kind}`,
      { enabled: kind === 'release', config: {}, clear_secret: true, reason });
    if (off.status !== 200) throw new Error(`reset external integration ${kind}: HTTP ${off.status}`);
  }
}

/** Superuser connection to the F20 counters database (migration 0113; see global-setup). */
export async function superDbF20K(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_F20K });
  await c.connect();
  return c;
}

/** Superuser connection to the third database (suites that change SLA versions or calendars; see global-setup). */
export async function superDbCalc(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_CALC });
  await c.connect();
  return c;
}

/** Superuser connection to the fourth database (the owner-answer suites of migration 0018; see global-setup). */
export async function superDbCalc2(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_CALC2 });
  await c.connect();
  return c;
}

/** Superuser connection to the fifth database (the document upload suites: the seeded Document Library is active there). */
export async function superDbDocs(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_DOCS });
  await c.connect();
  return c;
}

/** Superuser connection to the historical-waiver database (migration 0073; the Document Library is active there; see global-setup). */
export async function superDbWl(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_WL });
  await c.connect();
  return c;
}

/** Superuser connection to the historical-registers database (migration 0093; see global-setup). */
export async function superDbHreg(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_HREG });
  await c.connect();
  return c;
}

/** Superuser connection to the historical re-apply database (migration 0122; see global-setup). */
export async function superDbHrap(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_HRAP });
  await c.connect();
  return c;
}

/** Superuser connection to the Master create-sites database (migration 0155; see global-setup). */
export async function superDbMcs(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_MCS });
  await c.connect();
  return c;
}

/** Superuser connection to the historical register-tasks database (migration 0123; see global-setup). */
export async function superDbHrtk(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_HRTK });
  await c.connect();
  return c;
}

/** Superuser connection to the historical Site Release database (migration 0124; see global-setup). */
export async function superDbHms1(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_HMS1 });
  await c.connect();
  return c;
}

/** Superuser connection to the historical re-apply fix database (migration 0125; see global-setup). */
export async function superDbHrfix(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_HRFIX });
  await c.connect();
  return c;
}

/** Superuser connection to the historical no-source database (migration 0126; see global-setup). */
export async function superDbHns(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_HNS });
  await c.connect();
  return c;
}

/** Superuser connection to the historical gates and dates database (migration 0127; see global-setup). */
export async function superDbHgd(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_HGD });
  await c.connect();
  return c;
}

/** Superuser connection to the shared calendar engine database (migration 3150, ENG-28; see global-setup). */
export async function superDbCale(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_CALE });
  await c.connect();
  return c;
}

/** Superuser connection to the historical manual-milestone database (migration 0129; see global-setup). */
export async function superDbHmm(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_HMM });
  await c.connect();
  return c;
}

/** Superuser connection to the gate moved-past / no-microwave database (migration 0134; see global-setup). */
export async function superDbGmp(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_GMP });
  await c.connect();
  return c;
}

/** Superuser connection to the users and groups API database (migration 0143: the suite switches require_mfa on; see global-setup). */
export async function superDbMfa(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_MFA });
  await c.connect();
  return c;
}

/** Superuser connection to the moved-past Site RFI database (migration 0136; see global-setup). */
export async function superDbRfi(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_RFI });
  await c.connect();
  return c;
}

/** Superuser connection to the Master import N/A and routing database (migration 0144; see global-setup). */
export async function superDbMina(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_MINA });
  await c.connect();
  return c;
}

/** Superuser connection to the workflow-editor database (migration 0090; see global-setup). */
export async function superDbWfe(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_WFE });
  await c.connect();
  return c;
}

/** Superuser connection to the workflow-gaps database (migration 0096; see global-setup). */
/** F14 (migrations 0109 and 0110): the SLA and weight suite's own database. */
export async function superDbSla(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_SLA });
  await c.connect();
  return c;
}

export async function superDbWfg(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_WFG });
  await c.connect();
  return c;
}

/** Superuser connection to the progress-standards database (migrations 0540+; see global-setup). */
export async function superDbPstd(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_PSTD });
  await c.connect();
  return c;
}

/** Superuser connection to the register-columns database (migration 0095; see global-setup). */
export async function superDbRcols(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_RCOLS });
  await c.connect();
  return c;
}

/** Superuser connection to the Site Master columns database (migration 0133; see global-setup). */
export async function superDbScols(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_SCOLS });
  await c.connect();
  return c;
}

/** Superuser connection to the template-streams database (see global-setup). */
export async function superDbTplst(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_TPLST });
  await c.connect();
  return c;
}

export async function superDbHw(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_HW });
  await c.connect();
  return c;
}

let seq = 0;
const uniq = (): string => `${process.pid}${Date.now().toString(36)}${(seq++).toString(36)}${randomBytes(2).toString('hex')}`;

/** Superuser connection to the fifth or sixth database (the dashboard suites; see global-setup). */
export async function superDbDash(perf = false): Promise<PgClient> {
  const c = new PgClient({ connectionString: perf ? process.env.TEST_SUPER_URL_DASHPERF : process.env.TEST_SUPER_URL_DASH });
  await c.connect();
  return c;
}

/** Superuser connection to the dashboard owner-answer database (migration 0046; see global-setup). */
export async function superDbDash2(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_DASH2 });
  await c.connect();
  return c;
}

/** Superuser connection to the portfolio database (migration 2640, N-133; see global-setup). */
export async function superDbPf(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_PF });
  await c.connect();
  return c;
}

/** Superuser connection to the portfolios database (migration 9343, P-03; see global-setup). */
export async function superDbPf2(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_PF2 });
  await c.connect();
  return c;
}

/** Superuser connection to the P2 dashboard database (migration 0059; see global-setup). */
export async function superDbDashP2(): Promise<PgClient> {
  const c = new PgClient({ connectionString: process.env.TEST_SUPER_URL_DASHP2 });
  await c.connect();
  return c;
}

export interface TestUser {
  id: string;
  email: string;
  employeeId: string;
  phone: string;
  password: string;
  name: string;
}

export interface MakeUserOptions {
  status?: 'pending_assignment' | 'active' | 'suspended' | 'disabled';
  mustChange?: boolean;
  /** an active assignment (all regions, all modules) so the user is not pending */
  assigned?: boolean;
  password?: string;
  name?: string;
}

async function hashFast(password: string): Promise<string> {
  return argon2.hash(password, { type: argon2.argon2id, memoryCost: 4096, timeCost: 2, parallelism: 1 });
}

async function freeEmployeeId(db: PgClient): Promise<string> {
  // 1001..1020 are the demo_seed block (tools/demo-seed, db/seed-plan.md): never hand them to a random test user.
  // One query picks a free id from the whole range: the shared test database accumulates thousands of
  // users over a run, so probing random ids one round trip at a time needs ever more probes as the
  // range fills and can outlast a test's timeout late in the suite. The insert race stays handled by
  // the callers' 23505 retry.
  const r = await db.query(
    `SELECT candidate::text AS id FROM generate_series(1021, 8999) AS candidate
      WHERE NOT EXISTS (SELECT 1 FROM users WHERE employee_id = candidate::text)
      ORDER BY random() LIMIT 1`);
  if (r.rowCount === 0) throw new Error('no free employee id in the test range 1021..8999');
  return r.rows[0].id as string;
}

async function freePhone(db: PgClient): Promise<string> {
  for (;;) {
    const p = `+21892${String(randomInt(0, 10_000_000)).padStart(7, '0')}`;
    const r = await db.query('SELECT 1 FROM users WHERE phone = $1', [p]);
    if (r.rowCount === 0) return p;
  }
}

export async function ensureRole(db: PgClient, code = 'TEST_ROLE'): Promise<string> {
  const r = await db.query(
    `INSERT INTO roles (code, name_en) VALUES ($1, $1) ON CONFLICT (code) DO UPDATE SET name_en = EXCLUDED.name_en RETURNING id`,
    [code],
  );
  return r.rows[0].id as string;
}

/** A permission profile with the given (module, action) grants, created straight in the database. Returns its id. */
export async function makeProfile(db: PgClient, grants: [string, string][], code = `PROF_${uniq()}`): Promise<string> {
  const p = await db.query('INSERT INTO permission_profiles (code, name_en) VALUES ($1, $1) RETURNING id', [code]);
  for (const [m, a] of grants) await db.query('INSERT INTO permission_grants (profile_id, module_key, action) VALUES ($1, $2, $3::"PermissionAction")', [p.rows[0].id, m, a]);
  return p.rows[0].id as string;
}

/** A role with a unique code, created straight in the database. Returns its id. */
export async function makeRole(db: PgClient, over: { code?: string; profile?: string; regions?: number[]; allRegions?: boolean; modules?: string[]; allModules?: boolean; canHold?: boolean } = {}): Promise<string> {
  const code = over.code ?? `ROLE_${uniq().toUpperCase()}`;
  const r = await db.query(
    `INSERT INTO roles (code, name_en, default_profile_id, default_all_regions, default_all_modules, can_hold_matrix_levels) VALUES ($1, $1, $2, $3, $4, $5) RETURNING id`,
    [code, over.profile ?? null, over.allRegions ?? false, over.allModules ?? false, over.canHold ?? true],
  );
  for (const region of over.regions ?? []) await db.query('INSERT INTO role_default_regions (role_id, region_id) VALUES ($1, $2)', [r.rows[0].id, region]);
  for (const m of over.modules ?? []) await db.query('INSERT INTO role_default_modules (role_id, module_key) VALUES ($1, $2)', [r.rows[0].id, m]);
  return r.rows[0].id as string;
}

/** A System Admin who is signed in and has passed step-up. */
export async function adminApi(app: NestExpressApplication, db: PgClient): Promise<{ admin: TestUser; api: Api }> {
  const admin = await makeAdmin(db);
  const api = await loggedIn(app, admin);
  const res = await api.stepUp(admin.password);
  if (res.status !== 200) throw new Error(`step-up failed in test setup: ${res.status} ${JSON.stringify(res.body)}`);
  return { admin, api };
}

/** A local account created straight in the database (as the superuser), the way idm_create_local_user would leave it. */
export async function makeUser(db: PgClient, o: MakeUserOptions = {}): Promise<TestUser> {
  const tag = uniq();
  const email = `user.${tag}@example.test`;
  const password = o.password ?? PASSWORD;
  const name = o.name ?? `Test User ${tag}`;
  const status = o.status ?? (o.assigned === false ? 'pending_assignment' : 'active');
  // Suites run in parallel on one database: another suite may take the same random employee id or phone between the check and the insert.
  let employeeId: string;
  let phone: string;
  let id: string;
  for (let attempt = 0; ; attempt++) {
    employeeId = await freeEmployeeId(db);
    phone = await freePhone(db);
    try {
      const u = await db.query(
        `INSERT INTO users (email, display_name, employee_id, phone, status, updated_at) VALUES ($1, $2, $3, $4, $5::"UserStatus", now()) RETURNING id`,
        [email, name, employeeId, phone, status],
      );
      id = u.rows[0].id as string;
      break;
    } catch (e) {
      if ((e as { code?: string }).code !== '23505' || attempt >= 8) throw e;
    }
  }
  await db.query('INSERT INTO local_credentials (user_id, password_hash, must_change) VALUES ($1, $2, $3)', [id, await hashFast(password), o.mustChange ?? false]);
  if (o.assigned) await assign(db, id);
  return { id, email, employeeId, phone, password, name };
}

export async function assign(db: PgClient, userId: string, roleCode = 'TEST_ROLE'): Promise<string> {
  const role = await ensureRole(db, roleCode);
  const a = await db.query(
    `INSERT INTO user_role_assignments (user_id, role_id, permission_level, all_regions, all_modules) VALUES ($1, $2, 'view', true, true) RETURNING id`,
    [userId, role],
  );
  return a.rows[0].id as string;
}

/** A profile with the given (module, action) grants, applied to a new assignment of the user. */
export async function grantProfile(db: PgClient, userId: string, grants: [string, string][]): Promise<void> {
  const code = `PROF_${uniq()}`;
  const p = await db.query('INSERT INTO permission_profiles (code, name_en) VALUES ($1, $1) RETURNING id', [code]);
  for (const [m, a] of grants) await db.query('INSERT INTO permission_grants (profile_id, module_key, action) VALUES ($1, $2, $3::"PermissionAction")', [p.rows[0].id, m, a]);
  const aid = await assign(db, userId, `ROLE_${code}`);
  await db.query('INSERT INTO user_role_assignment_profiles (assignment_id, profile_id) VALUES ($1, $2)', [aid, p.rows[0].id]);
}

/** A partial delegation to a user, made by the bootstrap admin, covering (module, action) in all regions (or only the given ones). */
export async function delegate(db: PgClient, toUserId: string, grants: [string, string][], regions?: number[]): Promise<void> {
  const from = await db.query('SELECT id FROM users WHERE email = $1', [BOOTSTRAP_ADMIN.email]);
  const d = await db.query(
    `INSERT INTO delegations (from_user_id, target_kind, target_user_id, is_full, all_regions, valid_from, reason)
     VALUES ($1, 'user', $2, false, $3, now() - interval '1 minute', 'test') RETURNING id`,
    [from.rows[0].id, toUserId, regions === undefined],
  );
  for (const r of regions ?? []) await db.query('INSERT INTO delegation_regions (delegation_id, region_id) VALUES ($1, $2)', [d.rows[0].id, r]);
  for (const [m, a] of grants) await db.query('INSERT INTO delegation_grants (delegation_id, module_key, action) VALUES ($1, $2, $3::"PermissionAction")', [d.rows[0].id, m, a]);
}

/** A System Admin through idm_bootstrap_admin (same path as the installer). */
export async function makeAdmin(db: PgClient, password = PASSWORD): Promise<TestUser> {
  const tag = uniq();
  const email = `admin.${tag}@example.test`;
  let employeeId = await freeEmployeeId(db);
  let phone = await freePhone(db);
  const name = `Test Admin ${tag}`;
  const hash = await hashFast(password);
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await db.query('SELECT idm_bootstrap_admin($1, $2, $3, $4, $5) AS id', [email, name, employeeId, phone, hash]);
      return { id: r.rows[0].id as string, email, employeeId, phone, password, name };
    } catch (e) {
      if ((e as { code?: string }).code !== '23505' || attempt >= 8) throw e;
      employeeId = await freeEmployeeId(db);
      phone = await freePhone(db);
    }
  }
}

let ipSeq = randomInt(1, 200);

/** A cookie-aware HTTP client for one app. Each client has its own client address (X-Forwarded-For, trusted from loopback only). */
export class Api {
  token: string | undefined;
  csrf: string | undefined;
  /** Pending sign-in cookie (workspace_2fa): the password was right, the code or the enrolment is still to do. */
  pending: string | undefined;
  readonly ip: string;

  constructor(readonly app: NestExpressApplication, ip?: string) {
    this.ip = ip ?? `10.${ipSeq++ % 250}.${randomInt(0, 250)}.${randomInt(1, 250)}`;
  }

  raw(method: 'get' | 'post' | 'patch' | 'delete' | 'put', path: string): request.Test {
    const t = request(this.app.getHttpServer())[method](`${API}${path}`).set('X-Forwarded-For', this.ip);
    if (this.token) t.set('Cookie', `workspace_session=${this.token}`);
    return t;
  }

  /** Same as raw but with the CSRF header of this session. */
  call(method: 'get' | 'post' | 'patch' | 'delete' | 'put', path: string, body?: unknown, headers: Record<string, string> = {}): request.Test {
    const t = this.raw(method, path);
    if (this.csrf) t.set('X-CSRF-Token', this.csrf);
    for (const [k, v] of Object.entries(headers)) t.set(k, v);
    if (body !== undefined) t.send(body as object);
    return t;
  }

  async login(identifier: string, password: string): Promise<request.Response> {
    const res = await request(this.app.getHttpServer())
      .post(`${API}/auth/local/login`)
      .set('X-Forwarded-For', this.ip)
      .send({ identifier, password });
    if (res.status === 200) {
      this.token = tokenFromSetCookie(res);
      this.csrf = res.body.csrf_token;
      const p = setCookies(res).find((x) => x.startsWith('workspace_2fa='));
      if (p) this.pending = p.split(';')[0]!.slice('workspace_2fa='.length);
    }
    return res;
  }

  /** A call that carries the pending sign-in cookie instead of a session. */
  pendingCall(path: string, body?: unknown, cookie: string | undefined = this.pending): request.Test {
    const t = request(this.app.getHttpServer()).post(`${API}${path}`).set('X-Forwarded-For', this.ip);
    if (cookie) t.set('Cookie', `workspace_2fa=${cookie}`);
    return t.send((body ?? {}) as object);
  }

  /** Adopts the session of a successful 2FA or enrolment answer. */
  adopt(res: request.Response, session: { csrf_token: string }): void {
    this.token = tokenFromSetCookie(res);
    this.csrf = session.csrf_token;
  }

  async stepUp(password: string, extra: { code?: string; recovery_code?: string } = {}): Promise<request.Response> {
    return this.call('post', '/auth/local/step-up', { password, ...extra });
  }
}

export function setCookies(res: request.Response): string[] {
  const h = res.headers['set-cookie'] as unknown;
  return Array.isArray(h) ? (h as string[]) : h ? [String(h)] : [];
}

function tokenFromSetCookie(res: request.Response): string | undefined {
  const c = setCookies(res).find((x) => x.startsWith('workspace_session='));
  return c ? c.split(';')[0]!.slice('workspace_session='.length) : undefined;
}

/** The latest new-device code mailed to the account (0292), for the parallel-suite fallback in loggedIn. */
const latestNewDeviceCode = async (userId: string): Promise<string> => {
  const db = await superDb();
  try {
    const r = await db.query(
      `SELECT body_text FROM mail_outbox WHERE to_user_id = $1 AND kind = 'identity.new_device_code' ORDER BY created_at DESC LIMIT 1`,
      [userId],
    );
    const code = r.rows[0] && /code is: ([0-9]{6})/.exec(r.rows[0].body_text as string)?.[1];
    if (!code) throw new Error('the sign-in was asked for a new-device code but none was mailed');
    return code;
  } finally {
    await db.end();
  }
};

export async function loggedIn(app: NestExpressApplication, u: TestUser, by: 'email' | 'employeeId' | 'phone' = 'email'): Promise<Api> {
  const api = new Api(app);
  let res = await api.login(u[by], u.password);
  // Suites run in parallel on one database: while new-device.test.ts has security.new_device_code switched on, a
  // setup sign-in here meets the device gate, and the setting can even flip between the gate check and the session
  // write of one sign-in, which answers a bare 403 (user-purge caught one). Retry a 403 once; when the gate asks
  // for the mailed code, finish the step like a browser would so the setup gets its session anyway.
  if (res.status === 403) res = await api.login(u[by], u.password);
  if (res.status === 200 && (res.body as { next?: string }).next === 'device_code') {
    const done = await api.pendingCall('/auth/local/2fa/device-code', { code: await latestNewDeviceCode(u.id) });
    if (done.status === 200) api.adopt(done, done.body as { csrf_token: string });
    res = done;
  }
  if (res.status !== 200) throw new Error(`login failed in test setup: ${res.status} ${JSON.stringify(res.body)}`);
  return api;
  // new-device.test.ts switches the global new-device code setting on for a few seconds in the shared database. A sign-in of another test
  // file that straddles the switch gets 403 action_forbidden ("no recent new-device check") once. That answer is retried, a wrong password
  // or any other status is not.
  for (let attempt = 1; ; attempt++) {
    const api = new Api(app);
    const res = await api.login(u[by], u.password);
    if (res.status === 200) return api;
    if (res.status === 403 && res.body?.code === 'action_forbidden' && attempt < 4) {
      await new Promise((r) => setTimeout(r, 400 * attempt));
      continue;
    }
    throw new Error(`login failed in test setup: ${res.status} ${JSON.stringify(res.body)}`);
  }
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Starts the verified session context (app_begin, migration 0069) on a raw sham_app connection that is inside a transaction (BEGIN ... COMMIT). The tests that
 * used to set_config('app.user_id', ...) and set_config('app.region_ids', ...) use this: the user is signed with the test key and the database derives the
 * regions and the admin status from its data.
 */
export async function beginAs(c: Pick<PgClient, 'query'>, userId: string | null, over: ContextInput = {}): Promise<{ user_id: string | null; admin: boolean; regions: string }> {
  const key = parseContextKey(TEST_CONTEXT_KEY);
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray, ...vals: unknown[]): Promise<unknown[]> => {
      let text = strings[0] as string;
      vals.forEach((_, i) => {
        text += `$${i + 1}${strings[i + 1] as string}`;
      });
      return (await c.query(text, vals)).rows;
    },
  };
  return beginContext(tx as never, { userId, via: 'manual', ...over }, key);
}
