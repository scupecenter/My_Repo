import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, beginAs, loggedIn, makeUser, startApp, superDb } from './helpers';
import { plainAdmin, type Actor } from './wf-helpers';

/**
 * V14-14A / V14-01 / V14-02 (migration 202701010201): no unconditional
 * RLS policy survives in the live catalogue, an actor-less sham_app
 * session reads nothing through the formerly true policies, an
 * ordinary actor stays inside their region on pmo contracts (the
 * FOR ALL USING (true) write policies), a signed job still passes,
 * and the admin routes refuse anonymous (401) and ordinary (403)
 * callers while the System Admin passes.
 */
const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root,
  'apps/api/prisma/migrations/202701010201_v14_rls_true_closure/migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db/sql/202701010201_v14_rls_true_closure.sql'), 'utf8');

let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => { await db.end(); await app.close(); });

describe('V14-14A unconditional policy closure', () => {
  it('migration and mirror are byte-identical and carry no true predicate', () => {
    expect(mirror).toBe(sql);
    expect(sql).not.toContain('USING (true)');
    expect(sql).not.toContain('WITH CHECK (true)');
    expect(sql).toContain('v14_true_policy_count()');
    expect(sql).toContain('app_ctx_user() IS NOT NULL');
    expect(sql).toContain('app_is_system_job()');
  });

  it('live pg_policies classification: zero true predicates for any role or command', async () => {
    const rows = (await db.query(
      `SELECT cmd, permissive, roles::text AS roles, count(*)::int AS n
         FROM pg_policies
        WHERE schemaname = 'public' AND (qual = 'true' OR with_check = 'true')
        GROUP BY cmd, permissive, roles::text`,
    )).rows;
    expect(rows).toEqual([]);
    const total = (await db.query(
      `SELECT count(*)::int AS n FROM pg_policies WHERE schemaname = 'public'`,
    )).rows[0].n;
    expect(total).toBeGreaterThan(1000);
    await db.query('BEGIN');
    try {
      await beginAs(db, admin.user.id);
      await db.query('SET LOCAL ROLE sham_app');
      const n = (await db.query('SELECT public.v14_true_policy_count() AS n')).rows[0].n;
      expect(n).toBe(0);
      await db.query('RESET ROLE');
    } finally { await db.query('ROLLBACK'); }
  });

  it('no actor reads nothing; ordinary actor stays in region; signed job passes', async () => {
    const ordinary = await makeUser(db, { status: 'active' });
    const role = (await db.query(
      `INSERT INTO roles (code, name_en) VALUES ($1, 'V14 region role') RETURNING id`,
      [`V14_${Date.now().toString(36).toUpperCase()}`],
    )).rows[0].id;
    // assignment_scope_check is deferred: the assignment and its region
    // row must land in one transaction (logs-core pattern).
    await db.query('BEGIN');
    try {
      const assignment = (await db.query(
        `INSERT INTO user_role_assignments (user_id, role_id, permission_level, all_regions, all_modules)
         VALUES ($1, $2, 'view', false, true) RETURNING id`,
        [ordinary.id, role],
      )).rows[0].id;
      await db.query(
        'INSERT INTO user_role_assignment_regions (assignment_id, region_id) VALUES ($1, 1)',
        [assignment]);
      await db.query('COMMIT');
    } catch (e) { await db.query('ROLLBACK'); throw e; }
    const tag = Date.now().toString(36).toUpperCase();
    const sites: Record<number, string> = {};
    for (const region of [1, 2]) {
      sites[region] = (await db.query(
        `INSERT INTO sites (site_code, name, region_id, workflow_version_id, updated_at)
         SELECT $1, $1, $2, id, now() FROM workflow_definitions WHERE version = 1 RETURNING id`,
        [`V14-${tag}-${region}`, region],
      )).rows[0].id;
      await db.query(
        'INSERT INTO pmo_contracts (contract_ref, title_en, site_id) VALUES ($1, $2, $3)',
        [`V14-${tag}-C${region}`, `contract ${region}`, sites[region]],
      );
    }

    await db.query('BEGIN');
    try {
      // No verified actor and no signed job: fail closed everywhere the
      // true policies used to open (settings, grants, contracts).
      await beginAs(db, null);
      await db.query('SET LOCAL ROLE sham_app');
      for (const t of ['settings', 'permission_grants', 'external_parties', 'attachments']) {
        const n = Number((await db.query(`SELECT count(*)::int AS n FROM public.${t}`)).rows[0].n);
        expect(n, `${t} without actor`).toBe(0);
      }
      const anonContracts = (await db.query(
        'SELECT contract_ref FROM public.pmo_contracts WHERE contract_ref LIKE $1',
        [`V14-${tag}-%`],
      )).rows;
      expect(anonContracts).toEqual([]);
      const anonUpdate = await db.query(
        `UPDATE public.pmo_contracts SET title_en = 'changed' WHERE contract_ref = $1`,
        [`V14-${tag}-C2`],
      );
      expect(anonUpdate.rowCount).toBe(0);

      // Ordinary actor assigned to region 1 only: own contract visible
      // and writable, the region-2 contract neither readable nor writable.
      await beginAs(db, ordinary.id);
      const seen = (await db.query(
        'SELECT contract_ref FROM public.pmo_contracts WHERE contract_ref LIKE $1 ORDER BY 1',
        [`V14-${tag}-%`],
      )).rows.map((r: { contract_ref: string }) => r.contract_ref);
      expect(seen).toEqual([`V14-${tag}-C1`]);
      const otherUpdate = await db.query(
        `UPDATE public.pmo_contracts SET title_en = 'changed' WHERE contract_ref = $1`,
        [`V14-${tag}-C2`],
      );
      expect(otherUpdate.rowCount).toBe(0);
      const ownUpdate = await db.query(
        `UPDATE public.pmo_contracts SET title_en = 'changed' WHERE contract_ref = $1`,
        [`V14-${tag}-C1`],
      );
      expect(ownUpdate.rowCount).toBe(1);
      const settingsSeen = Number(
        (await db.query('SELECT count(*)::int AS n FROM public.settings')).rows[0].n);
      expect(settingsSeen).toBeGreaterThan(0);

      // A signed system job keeps its path (no person, named job).
      await beginAs(db, null, { via: 'job', jobName: 'sales_readiness' });
      const jobSeen = (await db.query(
        'SELECT contract_ref FROM public.pmo_contracts WHERE contract_ref LIKE $1 ORDER BY 1',
        [`V14-${tag}-%`],
      )).rows.map((r: { contract_ref: string }) => r.contract_ref);
      expect(jobSeen).toEqual([`V14-${tag}-C1`, `V14-${tag}-C2`]);
      await db.query('RESET ROLE');
    } finally { await db.query('ROLLBACK'); }
  });
});

describe('V14-01 admin routes under sham_app-backed sessions', () => {
  it('anonymous gets 401 and an ordinary user gets 403 on admin routes; admin passes', async () => {
    const ordinary = await makeUser(db, { status: 'active', assigned: true });
    const ordinaryApi = await loggedIn(app, ordinary);
    const anon = new Api(app);
    for (const path of ['/admin/sessions', '/admin/security-alerts', '/admin/deployments', '/admin/job-runs']) {
      expect((await anon.call('get', path)).status, `anon ${path}`).toBe(401);
      expect((await ordinaryApi.call('get', path)).status, `ordinary ${path}`).toBe(403);
      expect((await admin.api.call('get', path)).status, `admin ${path}`).toBe(200);
    }
    // A write-shaped admin route refuses the ordinary caller too, and
    // the refusal happens before any state change.
    const write = await ordinaryApi.call('post', '/admin/log-integrity/runs', { log: 'audit' });
    expect(write.status).toBe(403);
  });
});

describe('outbound_deliveries signed-read closure (migration 202701011750)', () => {
  const mig = readFileSync(join(root,
    'apps/api/prisma/migrations/202701011750_outbound_deliveries_rls/migration.sql'), 'utf8');
  const migMirror = readFileSync(join(root,
    'db/sql/202701011750_outbound_deliveries_rls.sql'), 'utf8');

  it('migration and mirror are byte-identical, forced, and carry no true predicate', () => {
    expect(migMirror).toBe(mig);
    expect(mig).toContain('ENABLE ROW LEVEL SECURITY');
    expect(mig).toContain('FORCE ROW LEVEL SECURITY');
    expect(mig).toContain('outbound_deliveries_signed_read');
    expect(mig).toContain('app_ctx_user() IS NOT NULL');
    expect(mig).toContain('app_is_system_job()');
    expect(mig).not.toContain('USING (true)');
    expect(mig).not.toContain('WITH CHECK (true)');
  });

  it('no actor reads no delivery; signed job and actor read it; direct write is refused', async () => {
    const fixture = (await db.query(
      `INSERT INTO outbound_deliveries (event, notification_id, payload, status, channel, recipient_id)
       VALUES ('v14_rls_probe', gen_random_uuid(), '{}'::jsonb, 'dead', 'whatsapp', gen_random_uuid())
       RETURNING id`,
    )).rows[0].id as string;
    try {
      const state = (await db.query(
        `SELECT c.relrowsecurity AS rls, c.relforcerowsecurity AS forced
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relname = 'outbound_deliveries'`,
      )).rows[0];
      expect(state).toEqual({ rls: true, forced: true });
      const grants = (await db.query(
        `SELECT privilege_type FROM information_schema.role_table_grants
          WHERE table_schema = 'public' AND table_name = 'outbound_deliveries'
            AND grantee = 'sham_app' ORDER BY 1`,
      )).rows.map((r: { privilege_type: string }) => r.privilege_type);
      expect(grants).toEqual(['SELECT']);

      await db.query('BEGIN');
      try {
        await beginAs(db, null);
        await db.query('SET LOCAL ROLE sham_app');
        const anon = Number((await db.query(
          'SELECT count(*)::int AS n FROM public.outbound_deliveries WHERE id = $1', [fixture],
        )).rows[0].n);
        expect(anon).toBe(0);

        // The signed job context the self-healing dead-letter count runs
        // under still reads the row.
        await beginAs(db, null, { via: 'job', jobName: 'connector_self_healing' });
        const job = Number((await db.query(
          'SELECT count(*)::int AS n FROM public.outbound_deliveries WHERE id = $1', [fixture],
        )).rows[0].n);
        expect(job).toBe(1);

        await beginAs(db, admin.user.id);
        const actor = Number((await db.query(
          'SELECT count(*)::int AS n FROM public.outbound_deliveries WHERE id = $1', [fixture],
        )).rows[0].n);
        expect(actor).toBe(1);

        // No direct write grant and no write policy: refused, SQLSTATE 42501.
        await expect(db.query(
          `INSERT INTO public.outbound_deliveries (event, notification_id, payload, channel, recipient_id)
           VALUES ('v14_rls_probe', gen_random_uuid(), '{}'::jsonb, 'whatsapp', gen_random_uuid())`,
        )).rejects.toMatchObject({ code: '42501' });
        // The refused insert aborts the transaction; the ROLLBACK below
        // also drops the SET LOCAL ROLE.
      } finally { await db.query('ROLLBACK'); }
    } finally {
      await db.query('DELETE FROM outbound_deliveries WHERE id = $1', [fixture]);
    }
  });
});
