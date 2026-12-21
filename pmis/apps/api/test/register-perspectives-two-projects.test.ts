import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite, plainAdmin } from './wf-helpers';

/**
 * PMO register unification, procurement group — two projects, no leak.
 * Projects A and B share one region, so region visibility alone cannot
 * separate them: the perspective doors must. Users: A only, B only, both
 * projects, and a PMO reader authorized for A only. All seven domains
 * (procurement, warehouse, contracts, companies, contractors, tenders,
 * tools) are exercised: PMO writes are refused on the server for every
 * domain, and a site-scoped record of B never reaches A in a PMO list,
 * count, search or direct-id read (mirror for B). Global master records
 * (contracts, companies, contractors, tenders) belong to no project and
 * stay visible by module grant, read-only from PMO with no write action.
 */
let app: NestExpressApplication;
let db: PgClient;

const REGION = 7;
const MODULES = ['procurement', 'warehouse', 'contract_boq', 'contractors', 'tenders', 'tools_equipment', 'meetings'];
const grants = MODULES.flatMap((m) => G(m, 'view', 'create', 'edit', 'delete', 'approve'));
const suffix = Math.random().toString(36).slice(2, 8).toUpperCase();
const MARK_A = `PMO4068A-${suffix}`;
const MARK_B = `PMO4068B-${suffix}`;

let aOnly: Actor;
let bOnly: Actor;
let both: Actor;
let pmoA: Actor;
let siteA: string;
let siteB: string;
let projA: string;
let projB: string;
const rec: Record<string, { a?: string; b?: string; global?: string }> = {};

async function seedRecord(key: string, site: string | null, marker: string, recordType: string | null = null): Promise<string> {
  const r = await db.query(
    `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, data)
     VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, true, 'approved', $6::jsonb) RETURNING id`,
    [key, recordType, site, site ? REGION : null, site === null, JSON.stringify({ remark: marker, pr_no: marker, equipment_no: marker, tender_no: marker, contractor_name: marker, team_name: marker })],
  );
  return r.rows[0].id as string;
}

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  await plainAdmin(app, db);
  const mkProject = async (code: string): Promise<string> => {
    // A project is created as a draft and the general edit cannot activate it
    // (project_activation_guard); membership scope does not need activation.
    const r = await db.query(
      `INSERT INTO projects (code, name_en) VALUES ($1, $1) RETURNING id`,
      [`${code}-${suffix}`],
    );
    return r.rows[0].id as string;
  };
  projA = await mkProject('PMO4068-A');
  projB = await mkProject('PMO4068-B');
  const sA = await makeSite(db, REGION, { prefix: 'PMO4068A' });
  const sB = await makeSite(db, REGION, { prefix: 'PMO4068B' });
  siteA = sA.id;
  siteB = sB.id;
  await db.query('UPDATE sites SET project_id = $1 WHERE id = $2', [projA, siteA]);
  await db.query('UPDATE sites SET project_id = $1 WHERE id = $2', [projB, siteB]);

  aOnly = await actor(app, db, { level: 'entry', grants, regions: [REGION], modules: null });
  bOnly = await actor(app, db, { level: 'entry', grants, regions: [REGION], modules: null });
  both = await actor(app, db, { level: 'entry', grants, regions: [REGION], modules: null });
  pmoA = await actor(app, db, { level: 'view', grants: MODULES.flatMap((m) => G(m, 'view')), regions: [REGION], modules: null });
  const member = async (userId: string, projectId: string) =>
    db.query('INSERT INTO project_members (project_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [projectId, userId]);
  await member(aOnly.user.id, projA);
  await member(bOnly.user.id, projB);
  await member(both.user.id, projA);
  await member(both.user.id, projB);
  await member(pmoA.user.id, projA);
  // 12312: project authority is membership AND the assignment's named projects
  // (fail closed otherwise), so each actor's assignment is scoped to exactly
  // the projects they are a member of; the perspective doors then separate A/B.
  const scopeProjects = async (userId: string, projectIds: string[]) => {
    const assignments = await db.query('SELECT id FROM user_role_assignments WHERE user_id = $1', [userId]);
    await db.query('BEGIN');
    try {
      for (const row of assignments.rows) {
        await db.query('UPDATE user_role_assignments SET project_scope_enforced = true WHERE id = $1', [row.id]);
        for (const projectId of projectIds) {
          await db.query(
            'INSERT INTO user_role_assignment_projects (assignment_id, project_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
            [row.id, projectId],
          );
        }
      }
      await db.query('COMMIT');
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    }
  };
  await scopeProjects(aOnly.user.id, [projA]);
  await scopeProjects(bOnly.user.id, [projB]);
  await scopeProjects(both.user.id, [projA, projB]);
  await scopeProjects(pmoA.user.id, [projA]);

  rec.procurement = { a: await seedRecord('procurement', siteA, MARK_A, 'pr'), b: await seedRecord('procurement', siteB, MARK_B, 'pr') };
  rec.tools_equipment = { a: await seedRecord('tools_equipment', siteA, MARK_A), b: await seedRecord('tools_equipment', siteB, MARK_B) };
  rec.contract_boq = { global: await seedRecord('contract_boq', null, MARK_A) };
  rec.contractors = { global: await seedRecord('contractors', null, MARK_A, 'company') };
  rec.tenders = { global: await seedRecord('tenders', null, MARK_B) };
  rec.meetings = { b: await seedRecord('meetings', siteB, MARK_B) };
  const mv = async (site: string, marker: string): Promise<string> => {
    const r = await db.query(
      `INSERT INTO wh_movements (entity_id, record_id, record_type, kind, status, site_id, region_id, is_global, doc_no, posted_at)
       VALUES (gen_random_uuid(), gen_random_uuid(), 'te_dn', 'issue', 'posted', $1, $2, false, $3, now()) RETURNING id`,
      [site, REGION, marker],
    );
    return r.rows[0].id as string;
  };
  rec.warehouse = { a: await mv(siteA, MARK_A), b: await mv(siteB, MARK_B) };
});

afterAll(async () => {
  await db.end();
  await app.close();
});

describe('PMO perspectives: two projects, no leak (7 domains)', () => {
  it('lists exactly the 7 domains for a caller holding every module', async () => {
    const res = await both.api.call('get', '/registers/perspectives');
    expect(res.status).toBe(200);
    expect(res.body.items.map((d: { domain: string }) => d.domain)).toEqual([
      'procurement', 'warehouse', 'contracts', 'companies', 'contractors', 'tenders', 'tools',
    ]);
    for (const d of res.body.items) {
      expect(d.perspectives[0]).toMatchObject({ perspective: 'pmo', writes: false });
      expect(d.perspectives[1]).toMatchObject({ perspective: 'pmis', writes: true });
    }
  });

  it('keeps site-scoped records of B out of A in PMO list, count, search and direct id (and mirror)', async () => {
    for (const key of ['procurement', 'tools_equipment']) {
      const listA = await aOnly.api.call('get', `/registers/${key}/records?perspective=pmo&q=${MARK_B}`);
      expect(listA.status, key).toBe(200);
      expect(listA.body.items, key).toEqual([]);
      expect(listA.body.counts.filtered, key).toBe(0);
      const ownA = await aOnly.api.call('get', `/registers/${key}/records?perspective=pmo&q=${MARK_A}`);
      expect(ownA.body.items.map((i: { id: string }) => i.id), key).toContain(rec[key]!.a);
      expect(ownA.body.items[0].allowed_actions, key).toEqual([]);
      expect(ownA.body.items[0].writes, key).toBe(false);
      // direct id, history and versions of B answer 404 for A, without revealing the record
      expect((await aOnly.api.call('get', `/registers/${key}/records/${rec[key]!.b}?perspective=pmo`)).status, key).toBe(404);
      expect((await aOnly.api.call('get', `/registers/${key}/records/${rec[key]!.b}/history?perspective=pmo`)).status, key).toBe(404);
      expect((await aOnly.api.call('get', `/registers/${key}/records/${rec[key]!.b}/versions?perspective=pmo`)).status, key).toBe(404);
      expect((await pmoA.api.call('get', `/registers/${key}/records/${rec[key]!.b}?perspective=pmo`)).status, key).toBe(404);
      // mirror: B does not reach A's record; the PMIS perspective is project-scoped the same way
      expect((await bOnly.api.call('get', `/registers/${key}/records/${rec[key]!.a}?perspective=pmo`)).status, key).toBe(404);
      expect((await aOnly.api.call('get', `/registers/${key}/records/${rec[key]!.b}?perspective=pmis`)).status, key).toBe(404);
      // both projects: both records, still read-only from PMO
      const listBoth = await both.api.call('get', `/registers/${key}/records?perspective=pmo&q=PMO4068`);
      const ids = listBoth.body.items.map((i: { id: string }) => i.id);
      expect(ids, key).toContain(rec[key]!.a);
      expect(ids, key).toContain(rec[key]!.b);
      for (const item of listBoth.body.items) expect(item.allowed_actions, key).toEqual([]);
    }
  });

  it('keeps warehouse movements of B out of A in PMO list and direct id', async () => {
    const listA = await aOnly.api.call('get', `/warehouse/movements?perspective=pmo&site_id=${siteB}`);
    expect(listA.status).toBe(200);
    expect(listA.body.items.map((i: { id: string }) => i.id)).not.toContain(rec.warehouse!.b);
    expect((await aOnly.api.call('get', `/warehouse/movements/${rec.warehouse!.b}?perspective=pmo`)).status).toBe(404);
    expect((await aOnly.api.call('get', `/warehouse/movements/${rec.warehouse!.a}?perspective=pmo`)).status).toBe(200);
    expect((await both.api.call('get', `/warehouse/movements/${rec.warehouse!.b}?perspective=pmo`)).status).toBe(200);
  });

  it('shows global master domains by module grant, read-only from PMO', async () => {
    for (const key of ['contract_boq', 'contractors', 'tenders']) {
      const res = await pmoA.api.call('get', `/registers/${key}/records/${rec[key]!.global}?perspective=pmo`);
      expect(res.status, key).toBe(200);
      expect(res.body.allowed_actions, key).toEqual([]);
      expect(res.body.writes, key).toBe(false);
    }
  });

  it('refuses every PMO write on the server, for all 7 domains, whatever the grants', async () => {
    const attempts: ['post' | 'patch' | 'delete', string, unknown?][] = [
      ['post', '/registers/procurement/records?perspective=pmo', { site_id: siteA, record_type: 'pr', data: { scope: 'CW' } }],
      ['patch', `/registers/contract_boq/records/${rec.contract_boq!.global}?perspective=pmo`, { data: { remark: 'x' } }],
      ['post', `/registers/contractors/records/${rec.contractors!.global}/approve?perspective=pmo`, {}],
      ['post', `/registers/tenders/records/${rec.tenders!.global}/comments?perspective=pmo`, { body: 'x' }],
      ['delete', `/registers/tools_equipment/records/${rec.tools_equipment!.a}/lock?perspective=pmo`, {}],
      ['post', '/warehouse/items?perspective=pmo', { code: `PMO4068-${suffix}`, name: 'x' }],
      ['post', '/warehouse/movements?perspective=pmo', { record_type: 'te_dn', site_id: siteA, lines: [] }],
      ['post', `/registers/procurement/records/${rec.procurement!.a}/submit?perspective=pmo`, {}],
      ['post', '/companies/import?perspective=pmo', {}],
      ['patch', `/companies/${rec.contractors!.global}/contacts/${rec.contractors!.global}?perspective=pmo`, {}],
    ];
    for (const [method, path, body] of attempts) {
      const res = await aOnly.api.call(method, path, body, { 'If-Match': '"1"' });
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(res.body.code, `${method} ${path}`).toBe('action_forbidden');
    }
    // an unknown perspective is refused, never treated as a pass (on real doors:
    // there is no bare GET /companies handler, so the companies read door is compliance)
    expect((await aOnly.api.call('get', '/registers/procurement/records?perspective=sideways')).status).toBe(422);
    expect((await aOnly.api.call('post', '/registers/procurement/records?perspective=sideways', { site_id: siteA, data: {} })).status).toBe(422);
    expect((await aOnly.api.call('get', '/companies/compliance?perspective=sideways')).status).toBe(422);
    expect((await aOnly.api.call('get', '/warehouse/stock?perspective=sideways')).status).toBe(422);
  });

  it('the PMIS perspective inside one project is filtered to that project only (list, counts, search, direct id)', async () => {
    for (const key of ['procurement', 'tools_equipment']) {
      // both is a member of A and B: naming project A returns A's record, never B's
      const listA = await both.api.call('get', `/registers/${key}/records?perspective=pmis&project_id=${projA}&q=PMO4068`);
      expect(listA.status, key).toBe(200);
      const idsA = listA.body.items.map((i: { id: string }) => i.id);
      expect(idsA, key).toContain(rec[key]!.a);
      expect(idsA, key).not.toContain(rec[key]!.b);
      expect(listA.body.counts.filtered, key).toBeGreaterThanOrEqual(1); // counts follow the same one-project scope
      const searchB = await both.api.call('get', `/registers/${key}/records?perspective=pmis&project_id=${projA}&q=${MARK_B}`);
      expect(searchB.body.items, key).toEqual([]);
      expect(searchB.body.counts.filtered, key).toBe(0);
      // direct link, history and versions of B answer 404 inside project A (and mirror)
      expect((await both.api.call('get', `/registers/${key}/records/${rec[key]!.b}?perspective=pmis&project_id=${projA}`)).status, key).toBe(404);
      expect((await both.api.call('get', `/registers/${key}/records/${rec[key]!.b}/versions?perspective=pmis&project_id=${projA}`)).status, key).toBe(404);
      expect((await both.api.call('get', `/registers/${key}/records/${rec[key]!.a}?perspective=pmis&project_id=${projB}`)).status, key).toBe(404);
      expect((await both.api.call('get', `/registers/${key}/records/${rec[key]!.a}?perspective=pmis&project_id=${projA}`)).status, key).toBe(200);
      // naming a project the caller is not a member of returns no site-scoped record
      const foreign = await aOnly.api.call('get', `/registers/${key}/records?perspective=pmis&project_id=${projB}&q=PMO4068`);
      expect(foreign.body.items.map((i: { id: string }) => i.id), key).not.toContain(rec[key]!.b);
      expect((await aOnly.api.call('get', `/registers/${key}/records/${rec[key]!.b}?perspective=pmis&project_id=${projB}`)).status, key).toBe(404);
    }
    // a malformed project_id is refused, never silently ignored
    expect((await both.api.call('get', '/registers/procurement/records?perspective=pmis&project_id=sideways')).status).toBe(422);
    expect((await both.api.call('get', `/registers/procurement/records/${rec.procurement!.a}?perspective=pmis&project_id=sideways`)).status).toBe(422);
  });
  it('duplicate-check and legacy-conversion follow the same perspective scope (item 14)', async () => {
    // both is a member of A and B: inside project A the duplicate hint must
    // not reveal B's record count or site code; unscoped it still warns.
    const scoped = await both.api.call('get', `/registers/procurement/duplicate-check?field=pr_no&value=${MARK_B}&perspective=pmis&project_id=${projA}`);
    expect(scoped.status).toBe(200);
    expect(scoped.body).toMatchObject({ field: 'pr_no', count: 0, sites: [] });
    const own = await both.api.call('get', `/registers/procurement/duplicate-check?field=pr_no&value=${MARK_B}&perspective=pmis&project_id=${projB}`);
    expect(own.body.count).toBeGreaterThanOrEqual(1);
    // a PMO reader authorized for A only gets no hint of B either
    const pmo = await pmoA.api.call('get', `/registers/procurement/duplicate-check?field=pr_no&value=${MARK_B}&perspective=pmo`);
    expect(pmo.body).toMatchObject({ count: 0, sites: [] });
    // the legacy-conversion proposal of B's meeting answers 404 inside A
    expect((await both.api.call('get', `/registers/meetings/records/${rec.meetings!.b}/legacy-conversion?perspective=pmis&project_id=${projA}`)).status).toBe(404);
    expect((await both.api.call('get', `/registers/meetings/records/${rec.meetings!.b}/legacy-conversion?perspective=pmis&project_id=${projB}`)).status).toBe(200);
    expect((await aOnly.api.call('get', `/registers/meetings/records/${rec.meetings!.b}/legacy-conversion?perspective=pmo`)).status).toBe(404);
  });

});
