import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from 'pg';
import * as argon2 from 'argon2';
import { startFakeClamd } from './fake-clamd';

/**
 * Test database setup (runs once before the suites):
 *   1. builds one template database (<TEST_DB_NAME>_tpl) as the superuser: prisma/migrations/[0-9]*\/migration.sql in order, then
 *      db/sql/app_grants.sql (the deployment step that narrows sham_app) and the region seed,
 *   2. copies it for every suite database (default sham_api_test and the _solo, _calc, ... ones) with CREATE DATABASE ... TEMPLATE,
 *   3. in each copy bootstraps the first System Admin with idm_bootstrap_admin (as the installer does),
 *   4. hands the suites a DATABASE_URL that connects as sham_app, never as the superuser.
 *
 * Needs, in the environment:
 *   TEST_PG_ADMIN_URL      superuser URL of the server (container-only credentials), e.g. postgresql://postgres:...@127.0.0.1:5432/postgres
 *   TEST_PG_APP_PASSWORD   password of the existing database role sham_app (created with it when it does not exist)
 *   TEST_DB_NAME           optional, default sham_api_test
 */
export const BOOTSTRAP_ADMIN = {
  email: 'bootstrap.admin@example.test',
  name: 'Bootstrap Admin',
  employeeId: '9001',
  phone: '+218910000001',
  password: 'Bootstrap-Admin-Pass-2026',
};

/** 32 bytes as hex, test only. Loaded into sham_context_keys of every test database; the API signs its contexts with the same key (testConfig in helpers.ts). */
export const TEST_CONTEXT_KEY = '5a1ec0de5e55105c0de7e57a11c0de5e55105c0de7e57a11c0de5e55105c0de7';

const API_ROOT = resolve(__dirname, '..');
const REPO_SHAM = resolve(API_ROOT, '..', '..');

type Built = { appUrl: string; superUrl: string };

function urlFor(adminUrl: string, dbName: string, user?: { name: string; password: string }): string {
  const u = new URL(adminUrl);
  if (user) {
    u.username = user.name;
    u.password = user.password;
  }
  u.pathname = `/${dbName}`;
  return u.toString();
}

function assertName(dbName: string): void {
  if (!/^[a-z][a-z0-9_]{2,40}$/.test(dbName)) throw new Error('TEST_DB_NAME must be a simple lower-case identifier');
}

/**
 * The template database: every migration, app_grants.sql and the region seed, built once per run. Each suite database is a copy of it
 * (CREATE DATABASE ... TEMPLATE), so the migrations are replayed once, not once per database. The per-database steps (document library
 * switch, context key, bootstrap admin) stay in cloneDatabase, in their original order, so a clone equals what the old per-database build made.
 */
async function buildTemplate(adminUrl: string, tplName: string, appPassword: string): Promise<void> {
  assertName(tplName);
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  // CI snapshot reuse: the fresh-migration gate already replayed every
  // migration into mig_probe and cloned it to this template; replaying
  // them again here was a second full migration pass per API job.
  // TEST_TEMPLATE_PREBUILT=1 reuses that snapshot (seeds below still run,
  // idempotently). Without the flag, or if the snapshot is absent, the
  // template is built from scratch exactly as before.
  let prebuilt = false;
  if (process.env.TEST_TEMPLATE_PREBUILT === '1') {
    const found = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [tplName]);
    prebuilt = (found.rowCount ?? 0) > 0;
  }
  if (!prebuilt) {
    await admin.query(`DROP DATABASE IF EXISTS ${tplName} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${tplName}`);
  }
  const role = await admin.query("SELECT 1 FROM pg_roles WHERE rolname = 'sham_app'");
  if (role.rowCount === 0) {
    await admin.query(`CREATE ROLE sham_app LOGIN PASSWORD '${appPassword.replace(/'/g, "''")}'`);
  }
  // Migration 0048 grants to pmis_app, so the pmis_app NOLOGIN role
  // must exist before any migration runs.
  const alias = await admin.query("SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app'");
  if (alias.rowCount === 0) {
    await admin.query(`CREATE ROLE pmis_app NOLOGIN`);
  }
  await admin.end();

  const db = new Client({ connectionString: urlFor(adminUrl, tplName) });
  await db.connect();
  try {
    if (!prebuilt) {
    const migrationsDir = join(API_ROOT, 'prisma', 'migrations');
    // ARC-05 two-phase order, same as lib-migrate.sh: legacy folders in
    // byte order, then YYYYMMDDHHMM timestamp folders chronologically.
    // 000000_baseline never loads here (the template replays legacy).
    const all = readdirSync(migrationsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^\d/.test(d.name))
      .map((d) => d.name)
      .sort();
    const dirs = [
      ...all.filter((n) => !/^\d{12}_/.test(n) && n !== '000000_baseline'),
      ...all.filter((n) => /^\d{12}_/.test(n)),
    ];
    for (const d of dirs) {
      try {
        const sql = readFileSync(join(migrationsDir, d, 'migration.sql'), 'utf8');
        await db.query(sql);
        // ARC-04: same per-migration alias repair as lib-migrate.sh, inside the migration step.
        if (/pmis_(definer|identity_owner|reset_owner|migrator)/.test(sql)) {
          await db.query(`DO $$ BEGIN IF to_regprocedure('public.ren_sham_sweep()') IS NOT NULL THEN PERFORM public.ren_sham_sweep(); END IF; END $$`);
        }
      } catch (e) {
        throw new Error(`migration ${d} failed: ${(e as Error).message}`, { cause: e });
      }
    }
    await db.query(readFileSync(join(REPO_SHAM, 'db', 'sql', 'app_grants.sql'), 'utf8'));
    }
    // Migration 99810 enforces require_signed_license (seeded on): with no vendor-signed
    // license imported, every new seat after the bootstrap admin is refused. A test
    // database is not a licensed installation, so the suites take the same audited admin
    // decision a fresh install may take in Settings and turn the requirement off here;
    // the license suites toggle it back on for their own cases. This runs outside the
    // prebuilt-template branch above so a reused CI snapshot is corrected too.
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{require_signed_license}', 'false'::jsonb) WHERE key = 'sales.protection'`);
    // The 7 regions are seed data (owner-answers-2026-11-04.md). Migration 0013 seeds seven regions, 0948 gives them the generic
    // names Region 1 to Region 7 (codes unchanged) and 5060 trims a fresh install to one placeholder; the suites use regions 1 to 7
    // under the generic names, so this insert sets all seven exactly as 0013 + 0948 leave them.
    await db.query(`INSERT INTO regions (id, code, name_en, name_ar, sort_order, is_active) VALUES (1,'TRIPOLI','Region 1','منطقة 1',10,true),(2,'MIDDLE','Region 2','منطقة 2',20,true),(3,'WM','Region 3','منطقة 3',30,true),(4,'ZAWIA','Region 4','منطقة 4',40,true),
      (5,'BENGHAZI','Region 5','منطقة 5',50,true),(6,'GM','Region 6','منطقة 6',60,true),(7,'SEBHA','Region 7','منطقة 7',70,true)
      ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_en = EXCLUDED.name_en, name_ar = EXCLUDED.name_ar, sort_order = EXCLUDED.sort_order, is_active = true`);
    // Migration 0060 derives the region aliases from the regions it finds (neutral seed: only the placeholder), so the suites seed the
    // aliases of the seven test regions the same way (name, code and the Master "Area" names), idempotently.
    await db.query(`INSERT INTO region_aliases (alias, label, region_id, note)
      SELECT lower(x.alias), x.alias, r.id, x.note
      FROM regions r CROSS JOIN LATERAL (VALUES (r.code, 'region code'), (r.name_en, 'English name'), (r.name_ar, 'Arabic name')) AS x(alias, note)
      WHERE x.alias IS NOT NULL
      ON CONFLICT (alias) DO UPDATE SET label = EXCLUDED.label, region_id = EXCLUDED.region_id, is_active = true`);
    await db.query(`INSERT INTO region_aliases (alias, label, region_id, note)
      SELECT lower(v.alias), v.alias, r.id, 'Master Setting list Region'
      FROM (VALUES ('Tripoli Area', 'TRIPOLI'), ('Middle Area', 'MIDDLE'), ('WM Area', 'WM'), ('Zawia Area', 'ZAWIA'), ('Benghazi Area', 'BENGHAZI'), ('GM Area', 'GM'), ('Sebha Area', 'SEBHA'),
        ('Tripoli', 'TRIPOLI'), ('Middle', 'MIDDLE'), ('Zawia', 'ZAWIA'), ('Benghazi', 'BENGHAZI'), ('Sebha', 'SEBHA'),
        ('طرابلس', 'TRIPOLI'), ('الوسطى', 'MIDDLE'), ('الجبل الغربي', 'WM'), ('الزاوية', 'ZAWIA'), ('بنغازي', 'BENGHAZI'), ('الجبل الأخضر', 'GM'), ('سبها', 'SEBHA')) AS v(alias, code)
      JOIN regions r ON upper(r.code) = v.code
      ON CONFLICT (alias) DO UPDATE SET label = EXCLUDED.label, region_id = EXCLUDED.region_id, is_active = true`);
  } finally {
    // CREATE DATABASE ... TEMPLATE refuses a source that still has a connection.
    await db.end();
  }
}

let templatePromise: Promise<void> | undefined;
// CREATE DATABASE from one template takes a lock on it: clones run one after the other (each takes a moment; the migrations are not replayed).
let cloneQueue: Promise<unknown> = Promise.resolve();
let bootstrapHash: Promise<string> | undefined;
let templateName = '';

async function cloneDatabase(adminUrl: string, dbName: string, appPassword: string, withLibrary = false): Promise<Built> {
  assertName(dbName);
  // A failed template build must not stay cached: buildDatabase retries a deadlock (for example an autovacuum
  // ANALYZE on settings meeting a CREATE TRIGGER while the migrations replay), and a cached rejected promise
  // would make every retry rethrow that same failure instantly instead of rebuilding the template from scratch.
  templatePromise ??= buildTemplate(adminUrl, templateName, appPassword).catch((e: unknown) => {
    templatePromise = undefined;
    throw e;
  });
  await templatePromise;
  const step = cloneQueue.then(async () => {
    const admin = new Client({ connectionString: adminUrl });
    await admin.connect();
    try {
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
      await admin.query(`CREATE DATABASE ${dbName} TEMPLATE ${templateName}`);
    } finally {
      await admin.end();
    }
  });
  cloneQueue = step.catch(() => undefined);
  await step;

  const superUrl = urlFor(adminUrl, dbName);
  const db = new Client({ connectionString: superUrl });
  await db.connect();
  try {
    // Cheap parameters: the test hashes only have to be valid argon2id PHC strings (the API verifies whatever the string says).
    bootstrapHash ??= argon2.hash(BOOTSTRAP_ADMIN.password, { type: argon2.argon2id, memoryCost: 4096, timeCost: 2, parallelism: 1 });
    const hash = await bootstrapHash;
    // Migration 0038 seeds the Document Library with mandatory documents on stages 1 to 3. The workflow suites of the other databases submit tasks without
    // documents, so the seeded library is switched off there (is_active false: no slot is built and nothing blocks Submit). The documents suites run on
    // their own database (TEST_DATABASE_URL_DOCS) with the library as the migration seeded it.
    if (!withLibrary) await db.query('UPDATE document_types SET is_active = false WHERE lib_managed');
    await db.query('SELECT app_ctx_key_install($1)', [TEST_CONTEXT_KEY]);
    await db.query('SELECT idm_bootstrap_admin($1, $2, $3, $4, $5)', [BOOTSTRAP_ADMIN.email, BOOTSTRAP_ADMIN.name, BOOTSTRAP_ADMIN.employeeId, BOOTSTRAP_ADMIN.phone, hash]);
  } finally {
    await db.end();
  }
  return { appUrl: urlFor(adminUrl, dbName, { name: 'sham_app', password: appPassword }), superUrl };
}

/**
 * Kept under its old name: every suite database below is still requested with buildDatabase(...), now as a copy of the template.
 * The databases are built in parallel on one server, and the build of several of them can meet a deadlock on a shared catalog (roles,
 * grants, the template lock). That is the server choosing a victim, not a broken build: build the whole database again (it is dropped
 * and created fresh) up to 4 times, and fail loudly with the original message when it keeps happening or when the error is anything else.
 */
const RETRYABLE = /deadlock detected|tuple concurrently updated/i;
async function buildDatabase(adminUrl: string, dbName: string, appPassword: string, withLibrary = false): Promise<Built> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await cloneDatabase(adminUrl, dbName, appPassword, withLibrary);
    } catch (e) {
      const message = (e as Error).message ?? '';
      if (attempt >= 4 || !RETRYABLE.test(message)) throw e;
      console.warn(`global setup: ${dbName} hit a database deadlock (attempt ${attempt}), building it again`);
      await new Promise((r) => setTimeout(r, 500 * attempt));
    }
  }
}

async function setupInner(): Promise<() => Promise<void>> {
  const adminUrl = process.env.TEST_PG_ADMIN_URL;
  const appPassword = process.env.TEST_PG_APP_PASSWORD;
  if (!adminUrl || !appPassword) {
    // The reporter loses a global-setup throw (see the setup wrapper below), so the reason goes to stderr first, where no reporter can swallow it.
    const missing = [!adminUrl && 'TEST_PG_ADMIN_URL', !appPassword && 'TEST_PG_APP_PASSWORD'].filter(Boolean).join(' and ');
    console.error(`API test setup cannot start: ${missing} not set. The suites need a local PostgreSQL 16; see the header of test/global-setup.ts.`);
    throw new Error(
      'Set TEST_PG_ADMIN_URL (superuser URL of a local PostgreSQL 16) and TEST_PG_APP_PASSWORD (password of the role sham_app) to run the tests.',
    );
  }
  const dbName = process.env.TEST_DB_NAME ?? 'sham_api_test';
  // Uploads are fail-closed without a scanner (attachment-engine scan policy),
  // so the suites run against a fake clamd speaking the real INSTREAM protocol.
  const clamdDir = mkdtempSync(join(tmpdir(), 'sham-test-clamd-'));
  const clamd = await startFakeClamd(join(clamdDir, 'clamd.sock'));
  process.env.TEST_CLAMD_SOCKET = clamd.socketPath;
  templatePromise = undefined;
  bootstrapHash = undefined;
  cloneQueue = Promise.resolve();
  templateName = `${dbName}_tpl`;
  // The second database holds exactly one System Admin, for the last-admin rule (the shared one has several).
  const solo = `${dbName}_solo`;
  const alertrules = `${dbName}_alertrules`;
  const main = await buildDatabase(adminUrl, dbName, appPassword);
  const alertrulesDb = await buildDatabase(adminUrl, alertrules, appPassword);
  process.env.TEST_DATABASE_URL_ALERTRULES = alertrulesDb.appUrl;
  process.env.TEST_SUPER_URL_ALERTRULES = alertrulesDb.superUrl;
  const one = await buildDatabase(adminUrl, solo, appPassword);
  // The third database is for suites that change shared calculation settings (SLA versions, the default calendar): they must not touch what the other suites compute.
  const calc = `${dbName}_calc`;
  const third = await buildDatabase(adminUrl, calc, appPassword);
  // The fourth database is for the owner-answer suites of migration 0018 (gate lock, exempt list, DLP days, reminders, the daily job): they change
  // settings and holidays that the other calculation suites must not meet.
  const calc2 = `${dbName}_calc2`;
  const fourth = await buildDatabase(adminUrl, calc2, appPassword);
  // The fifth and sixth databases are for the dashboard (migration 0039): one with a small data set whose numbers are computed by hand, and one with 1000 synthetic
  // sites for the performance check. Both count every site they hold, so no other suite may write to them.
  const dash = `${dbName}_dash`;
  const dashPerf = `${dbName}_dashperf`;
  // dash2: the owner-answer suite of migration 0046 (manual Project Status values, delay periods, the snapshot schedule) changes the figures it reads.
  const dash2 = `${dbName}_dash2`;
  const [fifth, sixth, seventh] = await Promise.all([buildDatabase(adminUrl, dash, appPassword), buildDatabase(adminUrl, dashPerf, appPassword), buildDatabase(adminUrl, dash2, appPassword)]);
  // The docsDb database is for the document upload suites: the seeded Document Library stays active in it.
  const docs = `${dbName}_docs`;
  // The logs database (migration 0045): the suite breaks and restores a hash chain, changes the retention and the alert thresholds.
  const logs = `${dbName}_logs`;
  // The P9 databases (migration 0055): the logs suite changes the alert settings and breaks a chain; the mail suite counts the mails it queues.
  const p9 = `${dbName}_p9`;
  const p9m = `${dbName}_p9m`;
  const [docsDb, logsDb, p9Db, p9mDb] = await Promise.all([buildDatabase(adminUrl, docs, appPassword, true), buildDatabase(adminUrl, logs, appPassword),
    buildDatabase(adminUrl, p9, appPassword), buildDatabase(adminUrl, p9m, appPassword)]);
  process.env.TEST_DATABASE_URL_P9 = p9Db.appUrl;
  process.env.TEST_SUPER_URL_P9 = p9Db.superUrl;
  process.env.TEST_DATABASE_URL_P9M = p9mDb.appUrl;
  process.env.TEST_SUPER_URL_P9M = p9mDb.superUrl;
  // The P1 database (migration 0052): the scenario applicability suite changes the scenario rules, publishes SLA rule sets and adds tentative holidays.
  const p1 = `${dbName}_p1`;
  const p1Db = await buildDatabase(adminUrl, p1, appPassword);
  process.env.TEST_DATABASE_URL_P1 = p1Db.appUrl;
  process.env.TEST_SUPER_URL_P1 = p1Db.superUrl;
  // dashp2: the P2 suite of the owner answers of 2026-11-04 (migration 0059): delay proposals, plans, back-dating, the pipeline setting.
  const dashP2 = `${dbName}_dashp2`;
  const dashP2Db = await buildDatabase(adminUrl, dashP2, appPassword);
  process.env.TEST_DATABASE_URL_DASHP2 = dashP2Db.appUrl;
  process.env.TEST_SUPER_URL_DASHP2 = dashP2Db.superUrl;
  // The follow-up B database (migration 0067): the suite runs the daily job and the integrity check, sets the calendar confirmation and counts the mails it queues.
  const fb = `${dbName}_fb`;
  const fbDb = await buildDatabase(adminUrl, fb, appPassword);
  process.env.TEST_DATABASE_URL_FB = fbDb.appUrl;
  process.env.TEST_SUPER_URL_FB = fbDb.superUrl;
  // The settings-screens database (migration 0072): the suite confirms the calendar, sets the mail kinds and moves sites between regions (it counts notifications).
  const ss = `${dbName}_ss`;
  const ssDb = await buildDatabase(adminUrl, ss, appPassword);
  process.env.TEST_DATABASE_URL_SS = ssDb.appUrl;
  process.env.TEST_SUPER_URL_SS = ssDb.superUrl;
  // The historical-waiver database (migration 0073, Q462): the seeded Document Library stays active (the waiver skips mandatory documents), and the suite opens the
  // waiver setting, flags tasks and reads the dashboard counts, which no other suite may meet.
  const hw = `${dbName}_hw`;
  const hwDb = await buildDatabase(adminUrl, hw, appPassword, true);
  process.env.TEST_DATABASE_URL_HW = hwDb.appUrl;
  process.env.TEST_SUPER_URL_HW = hwDb.superUrl;
  // The async database (migration 0075): the register and stream batches sent in the background, and the Settings field of imports.async_rows, which the suite
  // changes (every other suite reads the threshold). The seeded Document Library stays active (the historical-load waiver and the per-chunk document sync).
  const asy = `${dbName}_async`;
  const asyDb = await buildDatabase(adminUrl, asy, appPassword, true);
  process.env.TEST_DATABASE_URL_ASYNC = asyDb.appUrl;
  process.env.TEST_SUPER_URL_ASYNC = asyDb.superUrl;
  // The background-upload database (migration 0083): the suite seeds synthetic sites with every task and changes imports.async_rows to stage the same file in the
  // request and in the background (every other suite reads the threshold).
  const bgu = `${dbName}_bgup`;
  const bguDb = await buildDatabase(adminUrl, bgu, appPassword);
  process.env.TEST_DATABASE_URL_BGUP = bguDb.appUrl;
  process.env.TEST_SUPER_URL_BGUP = bguDb.superUrl;
  // The workflow-locks database (migration 0085): the suite opens the historical-load waiver, switches the workflow locks of its sites and reads the dashboard
  // counts of the lock bypasses, which no other suite may meet.
  const wl = `${dbName}_wl`;
  const wlDb = await buildDatabase(adminUrl, wl, appPassword);
  process.env.TEST_DATABASE_URL_WL = wlDb.appUrl;
  process.env.TEST_SUPER_URL_WL = wlDb.superUrl;
  // The historical-registers database (migration 0093): the suite opens the historical-load waiver, loads the register sheets of a synthetic Master and changes
  // imports.async_rows to run the same apply in the background; it reads the register records it approves, which no other suite may meet.
  const hreg = `${dbName}_hreg`;
  const hregDb = await buildDatabase(adminUrl, hreg, appPassword);
  process.env.TEST_DATABASE_URL_HREG = hregDb.appUrl;
  process.env.TEST_SUPER_URL_HREG = hregDb.superUrl;
  // The historical re-apply database (migration 0122): the suite discards every open historical Master batch of its database before a re-apply and reads the
  // overall status of its sites, so it cannot share the historical-registers database.
  const hrap = `${dbName}_hrap`;
  const hrapDb = await buildDatabase(adminUrl, hrap, appPassword);
  process.env.TEST_DATABASE_URL_HRAP = hrapDb.appUrl;
  process.env.TEST_SUPER_URL_HRAP = hrapDb.superUrl;
  // The historical register-tasks database (migration 0123): the suite runs the one-time catch-up, which reads every register record approved directly by a
  // historical load in its database, and reads the milestones and the overall status of its sites, so it shares no database.
  const hrtk = `${dbName}_hrtk`;
  const hrtkDb = await buildDatabase(adminUrl, hrtk, appPassword);
  process.env.TEST_DATABASE_URL_HRTK = hrtkDb.appUrl;
  process.env.TEST_SUPER_URL_HRTK = hrtkDb.superUrl;
  // The historical Site Release database (migration 0124): the suite runs the one-time catch-up, which reads every Acquisition batch of a historical load and
  // applies the site-type rules to every site of its database, and reads the milestones and the overall status of its sites, so it shares no database.
  const hms1 = `${dbName}_hms1`;
  const hms1Db = await buildDatabase(adminUrl, hms1, appPassword);
  process.env.TEST_DATABASE_URL_HMS1 = hms1Db.appUrl;
  process.env.TEST_SUPER_URL_HMS1 = hms1Db.superUrl;
  // The historical re-apply fix database (migration 0125): the suite re-applies a historical Master file (which discards every open historical Master batch
  // of its database) as a System Admin who is not the Matrix entry holder, and reads the milestones of its sites, so it shares no database.
  const hrfix = `${dbName}_hrfix`;
  const hrfixDb = await buildDatabase(adminUrl, hrfix, appPassword);
  process.env.TEST_DATABASE_URL_HRFIX = hrfixDb.appUrl;
  process.env.TEST_SUPER_URL_HRFIX = hrfixDb.superUrl;
  // The historical no-source database (migration 0126): the suite runs the one-time catch-up, which reads every site of a historical load approved directly
  // in its database, re-applies historical Master files (which discard every open historical Master batch of its database) and reads the milestones and the
  // current stage of its sites, so it shares no database.
  const hns = `${dbName}_hns`;
  const hnsDb = await buildDatabase(adminUrl, hns, appPassword);
  process.env.TEST_DATABASE_URL_HNS = hnsDb.appUrl;
  process.env.TEST_SUPER_URL_HNS = hnsDb.superUrl;
  // The historical gates and dates database (migration 0127): the suite runs the one-time catch-up, which reads every site of a historical load approved
  // directly in its database, applies historical Master files and reads the gates, the milestones and the current stage of its sites, so it shares no database.
  const hgd = `${dbName}_hgd`;
  const hgdDb = await buildDatabase(adminUrl, hgd, appPassword);
  process.env.TEST_DATABASE_URL_HGD = hgdDb.appUrl;
  process.env.TEST_SUPER_URL_HGD = hgdDb.superUrl;
  // The historical manual-milestone database (migration 0129): the suite runs the one-time catch-up, which reads every site of a historical load approved
  // directly in its database, applies historical Master files and counts the notifications of its sites, so it shares no database.
  const hmm = `${dbName}_hmm`;
  const hmmDb = await buildDatabase(adminUrl, hmm, appPassword);
  process.env.TEST_DATABASE_URL_HMM = hmmDb.appUrl;
  process.env.TEST_SUPER_URL_HMM = hmmDb.superUrl;
  // The portfolio database (migration 2640, N-133): the suite rolls every site of its database into the one seeded project and
  // checks that a region-restricted caller sees only the sites and region rows of their own regions, so it shares no database.
  const pf = `${dbName}_pf`;
  const pfDb = await buildDatabase(adminUrl, pf, appPassword);
  process.env.TEST_DATABASE_URL_PF = pfDb.appUrl;
  process.env.TEST_SUPER_URL_PF = pfDb.superUrl;
  // The portfolios database (migration 9343, P-03): the suite rolls every site of its database one layer up into portfolios
  // and moves projects between portfolios, so it shares no database.
  const pf2 = `${dbName}_pf2`;
  const pf2Db = await buildDatabase(adminUrl, pf2, appPassword);
  process.env.TEST_DATABASE_URL_PF2 = pf2Db.appUrl;
  process.env.TEST_SUPER_URL_PF2 = pf2Db.superUrl;
  // The shared calendar engine database (migration 3150, ENG-28): the suite switches the setting calendar.engine and adds a holiday to the default calendar,
  // which every other suite reads, so it shares no database.
  const cale = `${dbName}_cale`;
  const caleDb = await buildDatabase(adminUrl, cale, appPassword);
  process.env.TEST_DATABASE_URL_CALE = caleDb.appUrl;
  process.env.TEST_SUPER_URL_CALE = caleDb.superUrl;
  // The gate moved-past / no-microwave database (migration 0134): the suite runs the one-time backfill, which reads every active site of its database, and
  // reads the gates, the milestones and the overrides of its sites, so it shares no database.
  const gmp = `${dbName}_gmp`;
  const gmpDb = await buildDatabase(adminUrl, gmp, appPassword);
  process.env.TEST_DATABASE_URL_GMP = gmpDb.appUrl;
  process.env.TEST_SUPER_URL_GMP = gmpDb.superUrl;
  // The moved-past Site RFI database (migration 0136): the suite runs the one-time backfill, which reads every active site of its database, writes a running
  // Master import apply job (which defers the rules on every site of its database) and reads the milestones, the gates and the overrides of its sites.
  // The users and groups API database (migration 0143): the suite switches the global setting require_mfa on, which would refuse every password-only
  // sign-in of the other suites, so no other suite may share it.
  const mfa = `${dbName}_mfa`;
  const mfaDb = await buildDatabase(adminUrl, mfa, appPassword);
  process.env.TEST_DATABASE_URL_MFA = mfaDb.appUrl;
  process.env.TEST_SUPER_URL_MFA = mfaDb.superUrl;
  const rfi = `${dbName}_rfi`;
  const rfiDb = await buildDatabase(adminUrl, rfi, appPassword);
  process.env.TEST_DATABASE_URL_RFI = rfiDb.appUrl;
  process.env.TEST_SUPER_URL_RFI = rfiDb.superUrl;
  // The Master import N/A and routing database (migration 0144): the suite opens the historical-load waiver, sets the Order Status rule of the Master import
  // and reads the GECOL, Procurement and Acquisition records and the overrides of its sites, so it shares no database.
  const mina = `${dbName}_mina`;
  const minaDb = await buildDatabase(adminUrl, mina, appPassword);
  process.env.TEST_DATABASE_URL_MINA = minaDb.appUrl;
  process.env.TEST_SUPER_URL_MINA = minaDb.superUrl;
  // The workflow-editor database (migration 0090): the suite creates and publishes workflow versions (a new published version changes what every new site uses),
  // so no other suite may share it.
  const wfe = `${dbName}_wfe`;
  const wfeDb = await buildDatabase(adminUrl, wfe, appPassword);
  process.env.TEST_DATABASE_URL_WFE = wfeDb.appUrl;
  process.env.TEST_SUPER_URL_WFE = wfeDb.superUrl;
  // The workflow-gaps database (migration 0096): the suite sets and lifts the structural freeze, drafts and publishes versions, and sets date_field gate conditions.
  const wfg = `${dbName}_wfg`;
  const wfgDb = await buildDatabase(adminUrl, wfg, appPassword);
  process.env.TEST_DATABASE_URL_WFG = wfgDb.appUrl;
  process.env.TEST_SUPER_URL_WFG = wfgDb.superUrl;
  // The SLA and weight database (F14, migrations 0109 and 0110): the suite saves SLA rules and weights, drafts and publish-checks a version.
  const slaDb_ = `${dbName}_sla`;
  const slaDb = await buildDatabase(adminUrl, slaDb_, appPassword);
  process.env.TEST_DATABASE_URL_SLA = slaDb.appUrl;
  process.env.TEST_SUPER_URL_SLA = slaDb.superUrl;
  // The progress-standards database (migrations 0540+): its suites read the seeded draft workflow v2 and the seeded draft weight set, so they
  // cannot share the main database with the weights suite, which clears and publishes drafts there.
  const pstd = `${dbName}_pstd`;
  const pstdDb = await buildDatabase(adminUrl, pstd, appPassword);
  process.env.TEST_DATABASE_URL_PSTD = pstdDb.appUrl;
  process.env.TEST_SUPER_URL_PSTD = pstdDb.superUrl;
  // The register-columns database (migration 0095): the suite adds, converts and deletes register columns, which issues new register template versions.
  const rcols = `${dbName}_rcols`;
  const rcolsDb = await buildDatabase(adminUrl, rcols, appPassword);
  process.env.TEST_DATABASE_URL_RCOLS = rcolsDb.appUrl;
  process.env.TEST_SUPER_URL_RCOLS = rcolsDb.superUrl;
  // The template-streams database: the suite changes the tasks of workflow 1 and issues template versions, which other suites on the main database would see.
  const tplst = `${dbName}_tplst`;
  const tplstDb = await buildDatabase(adminUrl, tplst, appPassword);
  process.env.TEST_DATABASE_URL_TPLST = tplstDb.appUrl;
  process.env.TEST_SUPER_URL_TPLST = tplstDb.superUrl;
  // The Site Master columns database (migration 0133, Workflow Studio S2): the suite adds, retypes, moves, deactivates and deletes Master columns, which changes the
  // columns of every Site Master menu, of the Master export and of the stream templates.
  const scols = `${dbName}_scols`;
  const scolsDb = await buildDatabase(adminUrl, scols, appPassword);
  process.env.TEST_DATABASE_URL_SCOLS = scolsDb.appUrl;
  process.env.TEST_SUPER_URL_SCOLS = scolsDb.superUrl;
  process.env.TEST_DATABASE_URL_LOGS = logsDb.appUrl;
  process.env.TEST_SUPER_URL_LOGS = logsDb.superUrl;
  process.env.TEST_DATABASE_URL_DOCS = docsDb.appUrl;
  process.env.TEST_SUPER_URL_DOCS = docsDb.superUrl;
  // The F20 counters database (migration 0113): the suite writes a small synthetic set of sites, assignments, advances, Dismantle parts and task
  // transitions, and changes the dashboard settings (the On-Air target, the idle limit); it counts every site it holds, so no other suite may meet it.
  const f20k = `${dbName}_f20k`;
  const f20kDb = await buildDatabase(adminUrl, f20k, appPassword);
  process.env.TEST_DATABASE_URL_F20K = f20kDb.appUrl;
  process.env.TEST_SUPER_URL_F20K = f20kDb.superUrl;
  // The settings screens API database (migration 0145): the suite publishes DLP versions, changes the notification policy and the idle limit, and imports
  // holidays, which recalculates the due dates of open tasks: no other suite may meet those settings or that calendar.
  const ssa = `${dbName}_ssa`;
  const ssaDb = await buildDatabase(adminUrl, ssa, appPassword);
  process.env.TEST_DATABASE_URL_SSA = ssaDb.appUrl;
  process.env.TEST_SUPER_URL_SSA = ssaDb.superUrl;
  // The Knowledge Base database (migrations 2730 to 2732, N-135): the suite switches the module on and off, so no other suite may share it.
  const kbn = `${dbName}_kbn`;
  const kbnDb = await buildDatabase(adminUrl, kbn, appPassword);
  process.env.TEST_DATABASE_URL_KBN = kbnDb.appUrl;
  process.env.TEST_SUPER_URL_KBN = kbnDb.superUrl;
  // The data reset database (migration 0146): the suite resets the project data of its database (sites, tasks, registers, documents) and ends every session
  // in it, so no other suite may share it.
  const drst = `${dbName}_drst`;
  const drstDb = await buildDatabase(adminUrl, drst, appPassword);
  process.env.TEST_DATABASE_URL_DRST = drstDb.appUrl;
  process.env.TEST_SUPER_URL_DRST = drstDb.superUrl;
  // The Master create-sites database (migration 0155): the suite opens the historical-load waiver, replaces the cells of the Matrix row site_creation and
  // changes imports.async_rows to create the sites of a file in the background (every other suite reads the threshold), so it shares no database.
  const mcs = `${dbName}_mcs`;
  const mcsDb = await buildDatabase(adminUrl, mcs, appPassword);
  process.env.TEST_DATABASE_URL_MCS = mcsDb.appUrl;
  process.env.TEST_SUPER_URL_MCS = mcsDb.superUrl;
  // The rate-limiter database (migration 1380): the suite keeps its windows in rate_limit_events and resets the store around every test, and the
  // reset door (rl_reset) is an unfiltered DELETE, so any suite sharing its database wipes its windows mid-assertion and it wipes theirs
  // (the rate-limiter-db reds of 2026-12-08; nine suites call the reset on the shared database). It shares no database.
  const rl = `${dbName}_rl`;
  const rlDb = await buildDatabase(adminUrl, rl, appPassword);
  // The audit-retention database (migrations 1844/1845): the suite advances purged_through, seals backdated audit rows,
  // changes the retention and runs the purge; on the shared database parallel suites seal younger audit rows into the
  // expired prefix (the append-only guard then refuses the purge) and rotate the session-context key mid-test.
  const audret = `${dbName}_audret`;
  const audretDb = await buildDatabase(adminUrl, audret, appPassword);
  process.env.TEST_DATABASE_URL_AUDRET = audretDb.appUrl;
  process.env.TEST_SUPER_URL_AUDRET = audretDb.superUrl;
  process.env.TEST_DATABASE_URL_RL = rlDb.appUrl;
  process.env.TEST_SUPER_URL_RL = rlDb.superUrl;
  // The AI databases (migrations 1661/1843): the foundation and features suites each rewrite ai.config (and the features
  // suite the masking list) and delete ai_calls; on the shared database they switch each other's features off mid-test,
  // and the session-context suite rotates the context key under their beginAs calls. Each shares no database.
  const ai = `${dbName}_ai`;
  const aiDb = await buildDatabase(adminUrl, ai, appPassword);
  process.env.TEST_DATABASE_URL_AI = aiDb.appUrl;
  process.env.TEST_SUPER_URL_AI = aiDb.superUrl;
  const aif = `${dbName}_aif`;
  const aifDb = await buildDatabase(adminUrl, aif, appPassword);
  process.env.TEST_DATABASE_URL_AIF = aifDb.appUrl;
  process.env.TEST_SUPER_URL_AIF = aifDb.superUrl;
  // The client-setup database (migration 10860): the suite enables an expired trial with block_signin, a global
  // setting that refuses every non-admin sign-in; on the shared database a parallel suite's test setup meets
  // 403 trial_expired while that window is open (the site-master-rows red of 2026-12-16). It shares no database.
  const csetup = `${dbName}_csetup`;
  const csetupDb = await buildDatabase(adminUrl, csetup, appPassword);
process.env.TEST_DATABASE_URL_CSETUP = csetupDb.appUrl;
  process.env.TEST_SUPER_URL_CSETUP = csetupDb.superUrl;
  // The password-reset database (migration 0162): its per-IP request/confirm limits live in rate_limit_events,
  // and the rl_reset door other suites call on the shared database is an unfiltered DELETE, so a parallel suite
  // wipes this suite's windows mid-assertion and the exact limit never answers 429 (the confirm red of
  // 2026-12-16, the same lesson as the rate-limiter database above). It shares no database.
  // The SSO database (migrations 9632-9634): the suites enable OIDC/SAML/SCIM and Enforce SSO on the
  // one shared security.m365_sso row; on the shared database that window refuses invitations and
  // local sign-ins in parallel suites and leaves SSO on for the next suite. It shares no database.
  const sso = `${dbName}_sso`;
  const ssoDb = await buildDatabase(adminUrl, sso, appPassword);
  process.env.TEST_DATABASE_URL_SSO = ssoDb.appUrl;
  process.env.TEST_SUPER_URL_SSO = ssoDb.superUrl;
  const pwreset = `${dbName}_pwreset`;
  const pwresetDb = await buildDatabase(adminUrl, pwreset, appPassword);
process.env.TEST_DATABASE_URL_PWRESET = pwresetDb.appUrl;
  process.env.TEST_SUPER_URL_PWRESET = pwresetDb.superUrl;
  // The Connect databases: each Connect suite toggles global settings switches (messaging/meetings/channels/search/
  // presence/pins/drafts/external/ask/advanced...). On the shared database they switch each other on/off mid-test
  // (open messaging leaking into the manager-rule suite, pins changing list cursors), so each gets its own clone,
  // like the AI suites above. The plain messages suite stays on the main database, where messaging stays off.
  const connectDbs: string[] = [];
  for (const suffix of ['CASK', 'CADV', 'CMIN', 'CMTG', 'CCHN', 'COPEN', 'CATT', 'CCTH', 'CMEN', 'CDRF', 'CEXT', 'CLPR', 'CPIN', 'CPRE', 'CREA', 'CSRC']) {
    const name = `${dbName}_${suffix.toLowerCase()}`;
    connectDbs.push(name);
    const built = await buildDatabase(adminUrl, name, appPassword);
    process.env[`TEST_DATABASE_URL_${suffix}`] = built.appUrl;
    process.env[`TEST_SUPER_URL_${suffix}`] = built.superUrl;
  }
  process.env.TEST_DATABASE_URL = main.appUrl;
  process.env.TEST_SUPER_URL = main.superUrl;
  process.env.TEST_DATABASE_URL_SOLO = one.appUrl;
  process.env.TEST_SUPER_URL_SOLO = one.superUrl;
  process.env.TEST_DATABASE_URL_CALC = third.appUrl;
  process.env.TEST_SUPER_URL_CALC = third.superUrl;
  process.env.TEST_DATABASE_URL_CALC2 = fourth.appUrl;
  process.env.TEST_SUPER_URL_CALC2 = fourth.superUrl;
  process.env.TEST_DATABASE_URL_DASH = fifth.appUrl;
  process.env.TEST_SUPER_URL_DASH = fifth.superUrl;
  process.env.TEST_DATABASE_URL_DASHPERF = sixth.appUrl;
  process.env.TEST_DATABASE_URL_DASH2 = seventh.appUrl;
  process.env.TEST_SUPER_URL_DASH2 = seventh.superUrl;
  process.env.TEST_SUPER_URL_DASHPERF = sixth.superUrl;

  return async () => {
    await clamd.close();
    rmSync(clamdDir, { recursive: true, force: true });
    if (process.env.TEST_KEEP_DB === '1') return;
    const a = new Client({ connectionString: adminUrl });
    await a.connect();
    await a.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${solo} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${alertrules} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${calc} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${calc2} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${dash} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${dashPerf} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${dash2} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${docs} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${logs} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${p1} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${fb} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${ss} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${p9} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${p9m} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${dashP2} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${hw} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${asy} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${bgu} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${wl} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${hreg} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${hrap} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${hrtk} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${hms1} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${hrfix} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${hns} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${hgd} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${hmm} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${gmp} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${rfi} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${mina} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${mfa} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${wfe} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${wfg} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${rcols} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${tplst} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${scols} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${ssa} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${kbn} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${slaDb_} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${pstd} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${f20k} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${drst} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${mcs} WITH (FORCE)`);
    // Keep a CI prebuilt snapshot for the next suite invocation in the job.
    if (process.env.TEST_TEMPLATE_PREBUILT !== '1') await a.query(`DROP DATABASE IF EXISTS ${templateName} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${rl} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${ai} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${aif} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${csetup} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${pwreset} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${sso} WITH (FORCE)`);
    await a.query(`DROP DATABASE IF EXISTS ${audret} WITH (FORCE)`);
    for (const name of connectDbs) await a.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await a.end();
  };
}

// vitest 5.0.5's reporter loses a global-setup throw: printing its stack crashes in vite's module-runner ("code.charCodeAt is not a
// function") and the log shows only "No test files found" and that TypeError. The reason goes to stderr first, where no reporter can
// swallow it; the throw still aborts the run and still carries the message where the reporter works.
export default async function setup(): Promise<() => Promise<void>> {
  try {
    return await setupInner();
  } catch (e) {
    console.error('API test setup failed:', (e as Error)?.message ?? e);
    throw e;
  }
}
