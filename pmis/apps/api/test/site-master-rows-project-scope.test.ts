import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, makeSite, plainAdmin, Site } from './wf-helpers';

/**
 * Site Hub slice 2b (carrier #1156): the project perspective of GET /site-master/{menu}/rows and
 * /site-master/sites/{id}/sources. Two projects in the SAME region (the region must not hide the leak), an
 * unassigned site, a member of A only, a PMO reader of both, a caller with no membership and a System Admin.
 * Rows, total/filtered, text and pasted search, cells and sources must never cross the project fence;
 * unassigned sites appear only in the authorized general perspective, never in a project perspective.
 * Project row security is off by default, so these pass only if the scope is in `base` before counting.
 */
const TAG = `SP${randomBytes(3).toString('hex').toUpperCase()}`;
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

type Api = Awaited<ReturnType<typeof actor>>['api'];

/** A project in its own portfolio (a project sits in one portfolio), with the given members at the given level. */
const makeProject = async (suffix: string, members: { userId: string; level: string }[]): Promise<string> => {
  const uniq = `${TAG}-${suffix}-${randomBytes(2).toString('hex').toUpperCase()}`;
  // a project is created as a draft; activation is the separate step after it
  const project = (await db.query(
    `INSERT INTO projects (code, name_en, status) VALUES ($1, $1, 'draft') RETURNING id`, [uniq])).rows[0].id as string;
  // Activation contract (12085): the general edit cannot activate, so the
  // fixture activates through the same flag the activation decision sets.
  await db.query(`SELECT set_config('app.project_activation', '1', false)`);
  await db.query(`UPDATE projects SET status = 'active', is_active = true WHERE id = $1`, [project]);
  await db.query(`SELECT set_config('app.project_activation', '', false)`);
  const portfolio = (await db.query(
    `INSERT INTO pmo_portfolios (code, name_en) VALUES ($1, $1) RETURNING id`, [`${uniq}-PF`])).rows[0].id as string;
  // ALL takes every project (9890 trigger), so the fixture moves the
  // project into its own portfolio instead of inserting a second row.
  await db.query(`INSERT INTO pmo_portfolio_projects (portfolio_id, project_id) VALUES ($1, $2)
    ON CONFLICT (project_id) DO UPDATE SET portfolio_id = EXCLUDED.portfolio_id`, [portfolio, project]);
  for (const m of members) {
    await db.query(`INSERT INTO pmo_portfolio_members (portfolio_id, user_id, level) VALUES ($1, $2, $3)`, [portfolio, m.userId, m.level]);
  }
  return project;
};

const assign = async (s: Site, projectId: string | null) => {
  await db.query(`UPDATE sites SET project_id = $2 WHERE id = $1`, [s.id, projectId]);
};

interface RowsBody {
  total: number; filtered: number;
  search?: { pasted: number; found: number; not_found: string[] };
  rows: { site_id: string; site_code: string; values: Record<string, string | null>; cells: Record<string, unknown> }[];
}
const rows = async (api: Api, qs: string) => {
  const res = await api.call('get', `/site-master/master/rows?${qs}`);
  return { status: res.status as number, body: res.body as RowsBody };
};

/** Region 1, sites view: member of A, PMO reader of A+B (dashboard view + pmo tab by role default), outsider. */
const fixture = async () => {
  const memberA = await actor(app, db, { regions: [1], grants: [['sites', 'view']] });
  const pmo = await actor(app, db, { regions: [1], grants: [['sites', 'view'], ['dashboard', 'view']] });
  const outsider = await actor(app, db, { regions: [1], grants: [['sites', 'view']] });
  const projectA = await makeProject('A', [{ userId: memberA.user.id, level: 'delivery' }, { userId: pmo.user.id, level: 'pmo' }]);
  const projectB = await makeProject('B', [{ userId: pmo.user.id, level: 'pmo' }]);
  const siteA = await makeSite(db, 1, { prefix: TAG }); await assign(siteA, projectA);
  const siteB = await makeSite(db, 1, { prefix: TAG }); await assign(siteB, projectB);
  const siteNull = await makeSite(db, 1, { prefix: TAG }); await assign(siteNull, null);
  return { memberA, pmo, outsider, projectA, projectB, siteA, siteB, siteNull };
};
const codesOf = (b: RowsBody) => b.rows.map((r) => r.site_code).sort();

describe('project scope fences rows and counts inside base', () => {
  it('member of A, general perspective: A and unassigned only; total/filtered never count B', async () => {
    const f = await fixture();
    const all = `${f.siteA.code},${f.siteB.code},${f.siteNull.code}`;
    const general = await rows(f.memberA.api, `site_code=${all}&limit=200`);
    expect(general.status).toBe(200);
    expect(codesOf(general.body)).toEqual([f.siteA.code, f.siteNull.code].sort());
    expect(general.body.filtered).toBe(2);
    expect(JSON.stringify(general.body)).not.toContain(f.siteB.code);
    expect(JSON.stringify(general.body)).not.toContain(f.siteB.id);
    // the count itself is no oracle: filtering to B alone counts nothing, in any filter shape
    const onlyB = await rows(f.memberA.api, `site_code=${f.siteB.code}&limit=200`);
    expect(onlyB.body).toMatchObject({ filtered: 0, rows: [] });
    const tree = encodeURIComponent(JSON.stringify({ op: 'and', items: [{ field: 'site_code', operator: 'is', value: f.siteB.code }] }));
    const advanced = await rows(f.memberA.api, `filter=${tree}&limit=200`);
    expect(advanced.body.filtered).toBe(0);
    expect(advanced.body.rows).toEqual([]);
  });

  it('project perspective A: A only, unassigned hidden; project B: 404 like a project that does not exist', async () => {
    const f = await fixture();
    const all = `${f.siteA.code},${f.siteB.code},${f.siteNull.code}`;
    const inA = await rows(f.memberA.api, `project_id=${f.projectA}&site_code=${all}&limit=200`);
    expect(inA.status).toBe(200);
    expect(codesOf(inA.body)).toEqual([f.siteA.code]);
    expect(inA.body.filtered).toBe(1);
    const inB = await rows(f.memberA.api, `project_id=${f.projectB}&limit=200`);
    expect(inB.status).toBe(404);
    const ghost = await rows(f.memberA.api, `project_id=00000000-0000-4000-8000-000000000000&limit=200`);
    expect(ghost.status).toBe(404);
  });

  it('PMO reader of both sees A+B in general and each alone in its perspective; outsider sees no assigned site', async () => {
    const f = await fixture();
    const all = `${f.siteA.code},${f.siteB.code},${f.siteNull.code}`;
    const general = await rows(f.pmo.api, `site_code=${all}&limit=200`);
    expect(codesOf(general.body)).toEqual([f.siteA.code, f.siteB.code, f.siteNull.code].sort());
    const inB = await rows(f.pmo.api, `project_id=${f.projectB}&site_code=${all}&limit=200`);
    expect(codesOf(inB.body)).toEqual([f.siteB.code]);
    const out = await rows(f.outsider.api, `site_code=${all}&limit=200`);
    expect(codesOf(out.body)).toEqual([f.siteNull.code]); // unassigned only, inside sites view region
    expect((await rows(f.outsider.api, `project_id=${f.projectA}&limit=200`)).status).toBe(404);
  });

  it('System Admin sees every project and the unassigned site (positive control)', async () => {
    const f = await fixture();
    const admin = await plainAdmin(app, db);
    const all = `${f.siteA.code},${f.siteB.code},${f.siteNull.code}`;
    const general = await rows(admin.api, `site_code=${all}&limit=200`);
    expect(codesOf(general.body)).toEqual([f.siteA.code, f.siteB.code, f.siteNull.code].sort());
    const inB = await rows(admin.api, `project_id=${f.projectB}&site_code=${all}&limit=200`);
    expect(codesOf(inB.body)).toEqual([f.siteB.code]);
  });
});

describe('search and sources do not cross the fence', () => {
  it('text and pasted search for B from member A find nothing and answer not found, like a nonexistent code', async () => {
    const f = await fixture();
    const text = await rows(f.memberA.api, `q=${f.siteB.code}&limit=200`);
    expect(text.body).toMatchObject({ filtered: 0, rows: [] });
    const pasted = await rows(f.memberA.api, `q=${encodeURIComponent(`${f.siteA.code} ${f.siteB.code} ${TAG}-GHOST`)}&limit=200`);
    expect(pasted.body.search).toEqual({ pasted: 3, found: 1, not_found: [f.siteB.code.toUpperCase(), `${TAG}-GHOST`] });
    expect(codesOf(pasted.body)).toEqual([f.siteA.code]);
    // in project perspective A even the unassigned site is not found
    const pastedInA = await rows(f.memberA.api, `project_id=${f.projectA}&q=${encodeURIComponent(`${f.siteA.code} ${f.siteNull.code}`)}&limit=200`);
    expect(pastedInA.body.search).toEqual({ pasted: 2, found: 1, not_found: [f.siteNull.code.toUpperCase()] });
  });

  it('sources of B from member A answer 404; of A 200; unassigned in project perspective 404, in general 200', async () => {
    const f = await fixture();
    expect((await f.memberA.api.call('get', `/site-master/sites/${f.siteB.id}/sources`)).status).toBe(404);
    expect((await f.memberA.api.call('get', `/site-master/sites/${f.siteB.id}/sources?project_id=${f.projectA}`)).status).toBe(404);
    expect((await f.memberA.api.call('get', `/site-master/sites/${f.siteA.id}/sources?project_id=${f.projectA}`)).status).toBe(200);
    expect((await f.memberA.api.call('get', `/site-master/sites/${f.siteNull.id}/sources?project_id=${f.projectA}`)).status).toBe(404);
    expect((await f.memberA.api.call('get', `/site-master/sites/${f.siteNull.id}/sources`)).status).toBe(200);
    expect((await f.pmo.api.call('get', `/site-master/sites/${f.siteB.id}/sources?project_id=${f.projectB}`)).status).toBe(200);
  });

  it('malformed, empty or repeated project_id is 422, never a wider scope; omitting it never widens', async () => {
    const f = await fixture();
    expect((await rows(f.memberA.api, `project_id=not-a-uuid&limit=200`)).status).toBe(422);
    expect((await rows(f.memberA.api, `project_id=&limit=200`)).status).toBe(422);
    expect((await rows(f.memberA.api, `project_id=${f.projectA}&project_id=${f.projectB}&limit=200`)).status).toBe(422);
    const omitted = await rows(f.memberA.api, `site_code=${f.siteB.code}&limit=200`);
    expect(omitted.body).toMatchObject({ filtered: 0, rows: [] });
  });
});
