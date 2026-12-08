import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G, recPath, regCell } from './reg-helpers';
import { actor, makeSite, type Actor, type Site } from './wf-helpers';

/** AUD-RG-RSK-CREATE-ISSUE (migration 5139): "Create issue" on a Materialized risk, one Issue draft per affected site, never twice. */
const R = 6;
let app: NestExpressApplication;
let db: PgClient;
let a: Actor;
let s1: Site;
let s2: Site;
const U = Date.now().toString(36);

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  a = await actor(app, db, { level: 'entry', grants: [...G('risks', 'view', 'create', 'edit'), ...G('issues', 'view', 'create', 'edit')], regions: [R], modules: null });
  // Risks is a global register: its entry cell is the global one
  await db.query(`DELETE FROM matrix_cells WHERE register_key = 'risks' AND level = 1 AND is_global`);
  const cell = await db.query(`INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES ('risks', 1, 'any_one', NULL, true, now()) RETURNING id`);
  await db.query(`INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) VALUES ($1, 'user'::"AssigneeKind", $2)`, [cell.rows[0].id, a.user.id]);
  await regCell(db, 'issues', R, 'entry', { user: [a.user.id] });
  s1 = await makeSite(db, R, { prefix: 'RCI' });
  s2 = await makeSite(db, R, { prefix: 'RCI' });
});
afterAll(async () => { await db.end(); });

const makeRisk = async (status: string, extra: Record<string, unknown>) => {
  const r = await a.api.call('post', recPath('risks'), { data: { risk_id: `R-${U}-${status}`, risk_statement: `Statement ${status}`, status, ...extra } });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  await approved(r.body.id as string);
  return r.body.entity_id as string;
};
// only an approved (current) risk creates issues: the approval chain is covered by the register tests, here the row is put in its approved state
const approved = async (id: string) => {
  await db.query(`SET session_replication_role = replica`);
  await db.query(`UPDATE register_records SET is_current = true, state = 'approved', approved_at = now() WHERE id = $1`, [id]);
  await db.query(`SET session_replication_role = origin`);
};

describe('Create issue on a Materialized risk', () => {
  it('creates one issue draft per affected site that names the risk, and a second press creates nothing', async () => {
    const risk = await makeRisk('Materialized', { affected_site_list: [s1.id, s2.id] });
    const first = await a.api.call('post', `/registers/risks/${risk}/create-issues`, {});
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect((first.body.created as { site_code: string }[]).map((x) => x.site_code).sort()).toEqual([s1.code, s2.code].sort());
    expect(first.body.existing).toEqual([]);
    const rows = await db.query(`SELECT site_id, state, data ->> 'risk_entity_id' AS r, data ->> 'issue_status' AS st, data ->> 'pending_issue' AS p FROM register_records WHERE register_key = 'issues' AND data ->> 'risk_entity_id' = $1 AND state <> 'voided'`, [risk]);
    expect(rows.rowCount).toBe(2);
    expect(rows.rows.every((x) => x.state === 'entry' && x.st === 'Open' && String(x.p).includes(`R-${U}-Materialized`))).toBe(true);
    const second = await a.api.call('post', `/registers/risks/${risk}/create-issues`, {});
    expect(second.status).toBe(201);
    expect(second.body.created).toEqual([]);
    expect((second.body.existing as unknown[]).length).toBe(2);
    // the risk page lists an issue once it is approved (risk_realised_issues reads current versions)
    await approved(rows.rows.length ? (await db.query(`SELECT id FROM register_records WHERE register_key = 'issues' AND data ->> 'risk_entity_id' = $1 AND site_id = $2`, [risk, s1.id])).rows[0].id : '');
    const listed = await a.api.call('get', `/registers/risks/${risk}/issues`);
    expect((listed.body.items as unknown[]).length).toBe(1);
  });

  it('falls back to the site codes of the text field, and refuses a risk with no affected site', async () => {
    const byCode = await makeRisk('Materialized', { affected_site_ids: `${s2.code}` });
    const r1 = await a.api.call('post', `/registers/risks/${byCode}/create-issues`, {});
    expect((r1.body.created as { site_code: string }[]).map((x) => x.site_code)).toEqual([s2.code]);
    const none = await makeRisk('Materialized', {});
    const r2 = await a.api.call('post', `/registers/risks/${none}/create-issues`, {});
    expect(r2.status).toBe(422);
    expect(JSON.stringify(r2.body)).toContain('no_affected_site');
  });

  it('refuses a risk that is not Materialized, and a draft risk that is not approved yet', async () => {
    const draft = await a.api.call('post', recPath('risks'), { data: { risk_id: `R-${U}-draft`, risk_statement: 'Draft', status: 'Materialized', affected_site_list: [s1.id] } });
    expect((await a.api.call('post', `/registers/risks/${draft.body.entity_id}/create-issues`, {})).status).toBe(404);
    const open = await makeRisk('Open', { affected_site_list: [s1.id] });
    const r = await a.api.call('post', `/registers/risks/${open}/create-issues`, {});
    expect(r.status, JSON.stringify(r.body)).toBe(422);
    expect(JSON.stringify(r.body)).toContain('risk_not_materialized');
  });

  it('refuses a bad id and a caller without the Issues module', async () => {
    expect((await a.api.call('post', '/registers/risks/not-an-id/create-issues', {})).status).toBe(422);
    const risk = await makeRisk('Materialized', { affected_site_list: [s1.id] });
    const only = await actor(app, db, { level: 'entry', grants: G('risks', 'view'), regions: [R], modules: null });
    expect([403, 404]).toContain((await only.api.call('post', `/registers/risks/${risk}/create-issues`, {})).status);
  });
});
