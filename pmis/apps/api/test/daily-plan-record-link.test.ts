import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';
import { putUiFeatures } from './ui-features-write';

/**
 * LNK-16 (migration 4681, contract 0.15.4681): a typed link from a Daily Plan row to a register record. Off by default
 * (ui.features section daily_plan_links); L1 of the region, unlocked day, If-Match; the record must be of the row's site
 * (or global) and readable by the caller. The Related records panel gains the source daily_plan / record_link while on.
 * Region 6 (GM), synthetic sites, records and people only.
 */
const REGION = 6;
const D = '2025-06-15'; // a past working day (Sunday)
const PREFIX = `DL${randomBytes(3).toString('hex').toUpperCase()}`;
type J = Record<string, any>;

let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let l1: Actor;
let viewer: Actor;
let s1: { id: string; code: string };
let s2: { id: string; code: string };
let e1: string; // a procurement record of s1 (region 6)
let e2: string; // a procurement record of s2 (region 6): another site
let e3: string; // a procurement record of s2's region twin in region 5: not visible to l1

async function site(region: number): Promise<{ id: string; code: string }> {
  const code = `${PREFIX}-${randomBytes(2).toString('hex').toUpperCase()}`;
  const wf = await db.query('SELECT id FROM workflow_definitions WHERE version = 1');
  const r = await db.query(
    `INSERT INTO sites (site_code, owner_site_id, name, region_id, workflow_version_id, delivery_scenario, overall_status, tower_owner, latitude, longitude, site_type,
       scope_tower_erection, scope_te_full, updated_at)
     VALUES ($1, $2, $3, $4, $5, 'new_build', 'in_progress', 'Tower Co (synthetic)', 32.1, 20.05, 'Greenfield', 'yes'::"ScopeFlag", 'yes'::"ScopeFlag", now()) RETURNING id`,
    [code, `OWN-${code}`, `Site ${code}`, region, wf.rows[0].id],
  );
  return { id: r.rows[0].id as string, code };
}

async function record(s: { id: string }, region: number): Promise<string> {
  const r = await db.query(
    `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, state, is_current, current_level, data)
     VALUES (gen_random_uuid(), 1, 'procurement', $1, $2, 'entry', true, 1, $3::jsonb) RETURNING entity_id`,
    [s.id, region, JSON.stringify({ scope: 'CW', delivery: 'Outsourced', po_wo_no: `PO-${PREFIX}-${randomBytes(2).toString('hex').toUpperCase()}` })],
  );
  return r.rows[0].entity_id as string;
}

const get = (a: Actor) => a.api.call('get', `/daily-plans?date=${D}&region_id=${REGION}`);
const rowOf = (body: J, siteId: string): J | undefined => (body.rows as J[]).find((r) => r.site_id === siteId);
const planOf = (body: J): J => (body.plans as J[]).find((p) => p.region_id === REGION)!;
const base = `/daily-plans/${D}/regions/${REGION}`;
const putLink = (a: Actor, siteId: string, body: J, ifMatch?: string) =>
  a.api.call('put', `${base}/sites/${siteId}/link`, body, ifMatch ? { 'If-Match': ifMatch } : {});
const ver = async (a: Actor): Promise<string> => `"${planOf((await get(a)).body).version}"`;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  l1 = await actor(app, db, { level: 'entry', regions: [REGION], grants: [['sites', 'view'], ['sites', 'edit'], ['procurement', 'view']] });
  viewer = await actor(app, db, { level: 'entry', regions: [REGION], grants: [['sites', 'view']] });
  const c = await db.query(
    `INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES ('daily_plan', 1, 'any_one', $1, false, now()) RETURNING id`, [REGION]);
  await db.query(`INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) VALUES ($1, 'user', $2)`, [c.rows[0].id, l1.user.id]);

  s1 = await site(REGION);
  s2 = await site(REGION);
  const s5 = await site(5);
  e1 = await record(s1, REGION);
  e2 = await record(s2, REGION);
  e3 = await record(s5, 5);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('the record link of a Daily Plan row (LNK-16)', () => {
  it('is refused while the feature is off, then needs If-Match and a sane body', async () => {
    const off = await putLink(l1, s1.id, { register_key: 'procurement', record_id: e1 }, await ver(l1));
    expect(off.status, JSON.stringify(off.body)).toBe(403);
    expect(off.body.code).toBe('feature_off');

    const on = await putUiFeatures(admin, { sections: { daily_plan_links: { enabled: true } }, reason: 'Switch the links on' });
    expect(on.status, JSON.stringify(on.body)).toBe(200);

    expect((await putLink(l1, s1.id, { register_key: 'procurement', record_id: e1 })).status).toBe(428);
    expect((await putLink(l1, s1.id, { register_key: 'procurement', record_id: e1 }, '"999"')).status).toBe(412);
    const badId = await putLink(l1, s1.id, { register_key: 'procurement', record_id: 'not-an-id' }, await ver(l1));
    expect(badId.status).toBe(422);
    expect(badId.body.errors[0]).toMatchObject({ path: '/record_id', code: 'invalid' });
    const noReg = await putLink(l1, s1.id, { record_id: e1 }, await ver(l1));
    expect(noReg.status).toBe(422);
    expect(noReg.body.errors[0]).toMatchObject({ path: '/register_key', code: 'required' });
    const extra = await putLink(l1, s1.id, { register_key: 'procurement', record_id: e1, note: 'x' }, await ver(l1));
    expect(extra.status).toBe(422);
    expect(extra.body.errors[0].code).toBe('unknown_key');
  });

  it('refuses a register that does not exist, a record of another site and a record the caller may not read', async () => {
    const noRegister = await putLink(l1, s1.id, { register_key: 'warehouse', record_id: e1 }, await ver(l1));
    expect(noRegister.status).toBe(422);
    expect(noRegister.body.errors[0]).toMatchObject({ path: '/register_key', code: 'invalid' });
    for (const [name, id] of [['another site', e2], ['another region', e3], ['no record', crypto.randomUUID()]] as const) {
      const res = await putLink(l1, s1.id, { register_key: 'procurement', record_id: id }, await ver(l1));
      expect(res.status, name).toBe(422);
      expect(res.body.errors[0], name).toMatchObject({ path: '/record_id', code: 'not_found' });
    }
  });

  it('sets the link with before and after in the audit, shows it to readers and the bare id to one who may not read the record', async () => {
    const res = await putLink(l1, s1.id, { register_key: 'procurement', record_id: e1 }, await ver(l1));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const r = rowOf(res.body, s1.id)!;
    expect(r.link).toMatchObject({ register_key: 'procurement', id: e1 });
    expect(r.link.label).toContain('Procurement');
    expect(r.link.href).toBe(`/registers/procurement/records/${e1}`);

    const a = await db.query(`SELECT before, after, actor_id, site_id, region_id FROM audit_log WHERE action = 'daily_plan.row_changed' AND site_id = $1 ORDER BY id DESC LIMIT 1`, [s1.id]);
    expect(a.rows[0]).toMatchObject({ actor_id: l1.user.id, region_id: REGION });
    expect(a.rows[0].before).toMatchObject({ link_register_key: null, link_record_id: null });
    expect(a.rows[0].after).toMatchObject({ link_register_key: 'procurement', link_record_id: e1 });

    // a reader without view on Procurement sees the link, but as the bare id without a label
    const vr = rowOf((await get(viewer)).body, s1.id)!;
    expect(vr.link).toMatchObject({ register_key: 'procurement', id: e1, label: null, href: null });

    // the record's Related panel lists the plan row while the feature is on
    const rel = await l1.api.call('get', `/registers/procurement/${e1}/related`);
    expect(rel.status, JSON.stringify(rel.body)).toBe(200);
    const groups: J[] = Array.isArray(rel.body) ? rel.body : (rel.body.groups ?? rel.body.related ?? []);
    const g = groups.find((x) => x.register_key === 'daily_plan' && x.field === 'record_link');
    expect(g, JSON.stringify(rel.body)).toBeTruthy();
    expect(g.direction).toBe('from');
    expect(g.items[0]).toMatchObject({ site_id: s1.id, plan_date: D, region_id: REGION });
    expect(g.items[0].title).toContain(s1.code);
  });

  it('a person without the L1 cell cannot set the link; clearing works; the Related group goes when the feature is off', async () => {
    expect((await putLink(viewer, s1.id, { register_key: 'procurement', record_id: e1 }, await ver(viewer))).status).toBe(403);

    const res = await putLink(l1, s1.id, { register_key: null, record_id: null }, await ver(l1));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(rowOf(res.body, s1.id)!.link).toBeNull();
    const a = await db.query(`SELECT after FROM audit_log WHERE action = 'daily_plan.row_changed' AND site_id = $1 ORDER BY id DESC LIMIT 1`, [s1.id]);
    expect(a.rows[0].after).toMatchObject({ link_register_key: null, link_record_id: null });

    const off = await putUiFeatures(admin, { sections: { daily_plan_links: { enabled: false } }, reason: 'Switch the links off' });
    expect(off.status).toBe(200);
    const rel = await l1.api.call('get', `/registers/procurement/${e1}/related`);
    const groups: J[] = Array.isArray(rel.body) ? rel.body : (rel.body.groups ?? rel.body.related ?? []);
    expect(groups.find((x) => x.register_key === 'daily_plan')).toBeUndefined();
  });

  it('the Related panel never leaks a plan row outside its region (read side, global record)', async () => {
    // a global Procurement record: visible in every region, so the region filter of dp_record_links is the only guard
    const g1 = (await db.query(
      `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, state, is_current, current_level, is_global, data)
       VALUES (gen_random_uuid(), 1, 'procurement', NULL, NULL, 'entry', true, 1, true, $1::jsonb) RETURNING entity_id`,
      [JSON.stringify({ scope: 'CW', delivery: 'Outsourced', po_wo_no: `PO-${PREFIX}-G1` })],
    )).rows[0].entity_id as string;
    const r5 = await actor(app, db, { level: 'entry', regions: [5], grants: [['procurement', 'view']] });

    const on = await putUiFeatures(admin, { sections: { daily_plan_links: { enabled: true } }, reason: 'Switch the links on' });
    expect(on.status).toBe(200);
    const set = await putLink(l1, s1.id, { register_key: 'procurement', record_id: g1 }, await ver(l1));
    expect(set.status, JSON.stringify(set.body)).toBe(200);

    // the region-6 caller sees the plan row on the record's Related panel
    const rel6 = await l1.api.call('get', `/registers/procurement/${g1}/related`);
    const g6: J[] = Array.isArray(rel6.body) ? rel6.body : (rel6.body.groups ?? rel6.body.related ?? []);
    expect(g6.find((x) => x.register_key === 'daily_plan'), JSON.stringify(rel6.body)).toBeTruthy();

    // the region-5 caller reads the same global record but must not see the region-6 plan row
    const rel5 = await r5.api.call('get', `/registers/procurement/${g1}/related`);
    expect(rel5.status, JSON.stringify(rel5.body)).toBe(200);
    const g5: J[] = Array.isArray(rel5.body) ? rel5.body : (rel5.body.groups ?? rel5.body.related ?? []);
    expect(g5.find((x) => x.register_key === 'daily_plan')).toBeUndefined();

    const clear = await putLink(l1, s1.id, { register_key: null, record_id: null }, await ver(l1));
    expect(clear.status).toBe(200);
    await putUiFeatures(admin, { sections: { daily_plan_links: { enabled: false } }, reason: 'Switch the links off' });
  });
});

describe('the 4681 patch anchors against the live definition (fails loud on drift)', () => {
  it('record_related carries the daily-plan block at the 0325 tail and keeps the items variable it assigns', async () => {
    const d = await db.query(`SELECT pg_get_functiondef('public.record_related(text,uuid)'::regprocedure) AS def`);
    const def = d.rows[0].def as string;
    // the anchor was the end of the 0325 link loop (`END LOOP;` then `RETURN out;`); 4681 inserted its block between them.
    // A wrong anchor or a later migration moving the tail would have raised in the DO block; these lines prove the insert landed whole:
    expect(def).toContain('IF public.dp_link_on_unchecked() THEN');
    expect(def).toContain('items := public.dp_record_links(p_register, p_entity);');
    expect(def).toContain("'register_key', 'daily_plan'");
    // the variable the patch assigns: declared by 0325 (items jsonb), never removed by 0380/0407/0409 (they extend only the link list)
    expect(def).toMatch(/items jsonb/);
    // and the patched function still returns the accumulator: the tail survives after the inserted block
    expect(def).toMatch(/END IF;\s*\n\s*RETURN out;/);
  });

  it('the link readers need a signed-in actor, the flag worker stays definer-only (strict door scan)', async () => {
    await expect(db.query(`SELECT dp_link_on()`)).rejects.toMatchObject({ code: '42501' });
    await expect(db.query(`SELECT dp_record_links('sites', $1)`, ['00000000-0000-0000-0000-000000000000'])).rejects.toMatchObject({ code: '42501' });
    expect((await db.query(`SELECT has_function_privilege('pmis_app', 'dp_link_on_unchecked()', 'EXECUTE') AS r`)).rows[0].r).toBe(false);
  });

  it('dp_row_json carries the link field at the reason/remark anchor', async () => {
    const d = await db.query(`SELECT pg_get_functiondef('public.dp_row_json(integer, date, uuid, public.daily_plan_rows)'::regprocedure) AS def`);
    const def = d.rows[0].def as string;
    expect(def).toContain("'reason', p_row.reason, 'remark', p_row.remark, 'link', public.dp_row_link_json(p_row),");
  });
});
