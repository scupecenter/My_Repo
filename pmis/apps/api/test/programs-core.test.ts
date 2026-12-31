import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PROGRAM_AI,
  PROGRAM_NEVER_GRANTS,
  authorityCheck,
  portfolioProgramTotals,
  programGrants,
} from '../src/programs/programs.rules';
import { startApp, superDb } from './helpers';
import { actor, makeSite, plainAdmin } from './wf-helpers';

/**
 * Programs core (Master item 189, decision 605, migration 202612311200): the optional
 * layer over projects, completed on pmo_programmes (9690). Negatives first:
 * a program manager sees/attaches/edits nothing outside their program, detach
 * deletes nothing, portfolio totals never double count, and joining a program
 * grants no RLS bypass, hold release, FAC close or contract_owner change.
 */
const sql = readFileSync(resolve(__dirname, '../../../db/sql/202612311200_programs_core.sql'), 'utf8');
const mirror = readFileSync(
  resolve(__dirname, '../prisma/migrations/202612311200_programs_core/migration.sql'), 'utf8');

describe('programs core migration text (202612311200)', () => {
  it('the Prisma copy is byte-identical to the db/sql mirror', () => {
    expect(mirror).toBe(sql);
  });
  it('drops no trigger, creates no parallel programs table, grants no table right to the app roles', () => {
    expect(sql).not.toMatch(/DROP\s+TRIGGER/i);
    expect(sql).not.toMatch(/CREATE TABLE IF NOT EXISTS public\.programs\b/);
    expect(sql).not.toMatch(/GRANT[^;]*ON public\.(program_target_benefits|user_role_assignment_programs) TO (pmis_app|sham_app)/);
    expect(sql).toMatch(/FORCE ROW LEVEL SECURITY/);
    expect(sql).not.toMatch(/ADD COLUMN IF NOT EXISTS program_id/); expect(sql).toMatch(/pmo_programme_projects/);
    expect(sql).not.toMatch(/tenant_id|DROP TABLE|DROP COLUMN/i);
  });
  it('never writes custody, FAC, hold or contract_owner; it only names them as not granted', () => {
    expect(sql).not.toMatch(/(UPDATE|DELETE FROM|INSERT INTO) public\.(custody_transfers|sites)\b/i);
    expect(sql).not.toMatch(/SET[^;]*contract_owner/i);
    expect(sql).toMatch(/'fac_close', false/);
    expect(sql).toMatch(/'hold_release', false/);
    expect(sql).toMatch(/'contract_owner_change', false/);
    expect(sql).not.toMatch(/DELETE FROM public\.projects/i);
  });
});

describe('programs core rules', () => {
  it('counts in-program and standalone projects exactly once, amount included', () => {
    const t = portfolioProgramTotals([
      { project_id: 'p1', program_id: 'a', amount: 100 },
      { project_id: 'p2', program_id: 'b', amount: 200 },
      { project_id: 'p3', program_id: null, amount: 300 },
      { project_id: 'p1', program_id: 'a', amount: 100 },
    ]);
    expect(t).toMatchObject({
      project_count: 3, projects_in_programs: 2, projects_standalone: 1,
      program_count: 2, total_amount: 600, double_count: 0,
    });
  });
  it('a program grants none of the hard-limit powers; AI never executes', () => {
    for (const p of PROGRAM_NEVER_GRANTS) expect(programGrants(p)).toBe(false);
    expect(programGrants('attach_detach_projects_within_permission')).toBe(true);
    expect(PROGRAM_AI.can_execute).toBe(false);
  });
  it('the authority ceiling sends over-limit approvals to steering', () => {
    const rows = [{ kind: 'report', max_amount: 1000 }, { kind: 'gate', max_amount: null, always_committee: true }];
    expect(authorityCheck(rows, true, 'report', 500).steering_required).toBe(false);
    expect(authorityCheck(rows, true, 'report', 1500).steering_required).toBe(true);
    expect(authorityCheck(rows, true, 'gate', 1).steering_required).toBe(true);
    expect(authorityCheck(rows, false, 'report', 1500).steering_required).toBe(false);
  });
});

let app: NestExpressApplication;
let db: PgClient;
const REASON = 'programs core test';
const sfx = randomBytes(3).toString('hex').toUpperCase();

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('programs core doors (202612311200)', () => {
  it('optional layer, scoped managers, detach deletes nothing, zero double count', async () => {
    const admin = await plainAdmin(app, db);
    const mgrA = await actor(app, db, { level: 'entry', regions: [7], modules: null });
    const mgrB = await actor(app, db, { level: 'entry', regions: [7], modules: null });

    const pf = await admin.api.call('post', '/pmo/portfolios', {
      reason: REASON, code: `PF-PG-${sfx}`, name_en: 'Programs portfolio', name_ar: 'محفظة البرامج',
    });
    expect(pf.status, JSON.stringify(pf.body)).toBe(201);
    const portfolioId = pf.body.id as string;
    const mkProject = async (code: string) => {
      const r = await admin.api.call('post', '/pmo/projects', {
        reason: REASON, code, name_en: code, status: 'draft', portfolio_id: portfolioId,
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      return r.body.id as string;
    };
    const p1 = await mkProject(`PG1-${sfx}`);
    const p2 = await mkProject(`PG2-${sfx}`);
    const p3 = await mkProject(`PG3-${sfx}`);

    const mkProgram = async (code: string, manager: string) => {
      const r = await admin.api.call('post', '/programs', {
        reason: REASON, portfolio_id: portfolioId, code,
        name_ar: `برنامج ${code}`, name_en: `Program ${code}`,
        program_manager_id: manager, status: 'ACTIVE',
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body.status).toBe('ACTIVE');
      return r.body.id as string;
    };
    const progA = await mkProgram(`PGA-${sfx}`, mgrA.user.id);
    const progB = await mkProgram(`PGB-${sfx}`, mgrB.user.id);

    // The three positions exist in the one roles engine.
    const roles = await db.query(
      `SELECT code FROM roles WHERE code IN ('PROGRAM_MANAGER','PROGRAM_DIRECTOR','PROGRAM_COORDINATOR') ORDER BY code`);
    expect(roles.rows.map((r: { code: string }) => r.code)).toEqual(
      ['PROGRAM_COORDINATOR', 'PROGRAM_DIRECTOR', 'PROGRAM_MANAGER']);

    // Attach inside scope works; the standalone project needs no program.
    expect((await mgrA.api.call('post', `/programs/${progA}/projects`,
      { reason: REASON, project_id: p1 })).status).toBe(200);
    expect((await mgrB.api.call('post', `/programs/${progB}/projects`,
      { reason: REASON, project_id: p2 })).status).toBe(200);
    const standalone = await db.query('SELECT programme_id FROM pmo_programme_projects WHERE project_id = $1', [p3]);
    expect(standalone.rows).toHaveLength(0);

    // Negatives: manager A cannot see, attach into, or edit program B.
    expect((await mgrA.api.call('get', `/programs/${progB}`)).status).toBe(404);
    expect((await mgrA.api.call('post', `/programs/${progB}/projects`,
      { reason: REASON, project_id: p3 })).status).toBe(404);
    const editB = await mgrA.api.call('put', `/programs/${progB}`, {
      reason: REASON, portfolio_id: portfolioId, code: `PGB-${sfx}`,
      name_en: 'Hijacked', status: 'CLOSED',
    }, { 'If-Match': '"1"' });
    expect(editB.status).toBe(404);
    const listA = await mgrA.api.call('get', '/programs');
    expect(listA.status).toBe(200);
    expect(listA.body.items.map((x: { id: string }) => x.id)).toEqual([progA]);

    // Zero double count at portfolio level: 2 in programs + 1 standalone = 3.
    const roll = await admin.api.call('get', `/programs/portfolio/${portfolioId}/rollup`);
    expect(roll.status, JSON.stringify(roll.body)).toBe(200);
    expect(roll.body).toMatchObject({
      program_count: 2, project_count: 3, projects_in_programs: 2,
      projects_standalone: 1, double_count: 0,
    });

    // Scope descriptor: shared services by program_id, AI cannot execute,
    // and the hard limits are explicit.
    const scope = await mgrA.api.call('get', `/programs/${progA}/scope`);
    expect(scope.status).toBe(200);
    expect(scope.body.project_ids).toEqual([p1]);
    expect(scope.body.ai.can_execute).toBe(false);
    expect(scope.body.grants_nothing_else).toMatchObject({
      force_rls_bypass: false, hold_release: false,
      fac_close: false, contract_owner_change: false,
    });

    // Detach removes the link row only: project, its site and registers survive untouched.
    const site = await makeSite(db, 7, { prefix: `PG${sfx}` });
    await db.query('UPDATE sites SET project_id = $1 WHERE id = $2', [p1, site.id]);
    const before = await db.query(
      `SELECT (SELECT count(*)::int FROM sites WHERE project_id = $1) AS sites,
              (SELECT count(*)::int FROM projects WHERE id = $1) AS projects`, [p1]);
    expect((await mgrA.api.call('post', `/programs/${progA}/projects/remove`,
      { reason: REASON, project_id: p1 })).status).toBe(200);
    const after = await db.query(
      `SELECT (SELECT count(*)::int FROM sites WHERE project_id = $1) AS sites,
              (SELECT count(*)::int FROM projects WHERE id = $1) AS projects`, [p1]);
    expect(after.rows[0].sites).toBe(before.rows[0].sites);
    expect(after.rows[0].projects).toBe(1);
    const link = await db.query(
      'SELECT count(*)::int AS n FROM pmo_programme_projects WHERE project_id = $1', [p1]);
    expect(link.rows[0].n).toBe(0);

    // COMPLETED is a real status, set by the program's own manager.
    const cur = await mgrA.api.call('get', `/programs/${progA}`);
    const done = await mgrA.api.call('put', `/programs/${progA}`, {
      reason: REASON, portfolio_id: portfolioId, code: `PGA-${sfx}`,
      name_ar: 'برنامج مكتمل', name_en: 'Program A', status: 'COMPLETED',
      program_manager_id: mgrA.user.id,
    }, { 'If-Match': `"${cur.body.row_version}"` });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.status).toBe('COMPLETED');
  });
});
// ---- MRG-05 execution proof as sham_app (real doors, rolled back) ----
import { beginAs as execBeginAs, makeAdmin as execMakeAdmin, superDb as execSuperDb } from './helpers';
let execDb: import('pg').Client; let execAdminId: string;
beforeAll(async () => { execDb = await execSuperDb(); execAdminId = (await execMakeAdmin(execDb)).id; });
afterAll(async () => { await execDb.end(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
describe('MRG-05 execution proof as sham_app', () => {
  it('programs_json executes as sham_app with definer owner; anon save refused', async () => {
    await execDb.query('BEGIN');
    try {
      const cat = (await execDb.query(
        `SELECT r.rolname AS owner,
                has_function_privilege('sham_app', p.oid, 'EXECUTE') AS app_exec
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           JOIN pg_roles r ON r.oid = p.proowner
          WHERE n.nspname = 'public' AND p.proname = 'programs_json'`)).rows[0];
      expect(cat.owner).toBe('sham_definer');
      expect(cat.app_exec).toBe(true);
      await execBeginAs(execDb, execAdminId, {});
      const read = await asApp(async () => (await execDb.query(
        'SELECT public.programs_json($1::uuid) AS j', [execAdminId])).rows[0].j);
      expect(Array.isArray(read.items)).toBe(true);
      await execBeginAs(execDb, null, {});
      await execDb.query('SAVEPOINT exec_refused');
      await expect(asApp(() => execDb.query(
        `SELECT public.program_save(NULL,NULL,'MRG05X','x','x',NULL,NULL,NULL,NULL,'draft',NULL,NULL,NULL,'mrg05 anon',NULL) AS j`)))
        .rejects.toThrow(/actor|privilege|job|forbidden|admin/i);
      await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
    } finally { await execDb.query('ROLLBACK'); }
  });
});
