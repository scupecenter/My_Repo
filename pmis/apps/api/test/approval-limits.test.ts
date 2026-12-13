import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { G, PERMIT_CW, recPath, regCell } from './reg-helpers';
import { actor, makeSite, plainAdmin } from './wf-helpers';

/**
 * Migration 1420 (FINAL-S5 part 3): approval limits per role and amount. The setting approvals.limits starts empty (no change). With a row for a register, a level and
 * a role, an approval above max_amount by a holder of that role is refused (409 invalid_transition, reason approval_limit_exceeded); the same approval below the limit
 * passes; an actor without the role is not limited; a System Admin is not refused and the override is audited. Synthetic data only. Region 7, the Permits register,
 * under the same advisory lock as the other suites that set Matrix cells of that register.
 */
let app: NestExpressApplication;
let db: PgClient;
const R = 7;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770101)');
});
afterEach(async () => {
  await db.query(`UPDATE settings SET value = '{"version": 0, "rows": []}'::jsonb WHERE key = 'approvals.limits'`);
  await db.query('SELECT pg_advisory_unlock(770101)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const setLimits = (rows: unknown[]): Promise<unknown> =>
  db.query(`UPDATE settings SET value = jsonb_build_object('version', 1, 'rows', $1::jsonb) WHERE key = 'approvals.limits'`, [JSON.stringify(rows)]);

async function submitted(amount: number) {
  const entry = await actor(app, db, { level: 'entry', grants: G('permits_hse', 'view', 'create', 'edit'), regions: [R], modules: null });
  const lead = await actor(app, db, { level: 'approve', grants: G('permits_hse', 'view', 'approve'), regions: [R], modules: null });
  await regCell(db, 'permits_hse', R, 'entry', { user: [entry.user.id] });
  await regCell(db, 'permits_hse', R, 'approve', { user: [lead.user.id] });
  const site = await makeSite(db, R, { prefix: 'AL' });
  const rec = await entry.api.call('post', recPath('permits_hse'), { site_id: site.id, data: PERMIT_CW });
  expect(rec.status).toBe(201);
  const sub = await entry.api.call('post', recPath('permits_hse', rec.body.id, '/submit'), {}, { 'If-Match': `"${rec.body.version}"` });
  expect(sub.status).toBe(200);
  await db.query(`UPDATE register_records SET data = data || jsonb_build_object('limit_amount', $2::numeric) WHERE id = $1`, [rec.body.id, amount]);
  const row = (await q<{ current_level: number; version: number }>(db, 'SELECT current_level, version FROM register_records WHERE id = $1', [rec.body.id]))[0]!;
  const role = (await q<{ id: string; code: string }>(db, `INSERT INTO roles (code, name_en) VALUES ('LIM_' || substr(md5(random()::text), 1, 6), 'Limit test') RETURNING id::text AS id, code`))[0]!;
  return { lead, id: rec.body.id as string, version: row.version, level: row.current_level, role, entry, site };
}
const approve = (s: Awaited<ReturnType<typeof submitted>>, who = s.lead) =>
  who.api.call('post', recPath('permits_hse', s.id, '/approve'), {}, { 'If-Match': `"${s.version}"` });
const giveRole = (userId: string, roleId: string): Promise<unknown> =>
  db.query(`INSERT INTO user_role_assignments (user_id, role_id, permission_level, all_regions, all_modules) VALUES ($1, $2, 'approve', true, true)`, [userId, roleId]);

describe('Approval limits per role and amount', () => {
  it('with no row nothing changes: the approval above any amount passes', async () => {
    const s = await submitted(9_000_000);
    await s.lead.api.stepUp(s.lead.user.password);
    const r = await approve(s);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  });

  it('refuses an approval above the limit of the actor role, and says the limit; the record stays', async () => {
    const s = await submitted(5000);
    await giveRole(s.lead.user.id, s.role.id);
    await setLimits([{ register_key: 'permits_hse', role: s.role.code, level: s.level, max_amount: 1000, amount_field: 'limit_amount' }]);
    await s.lead.api.stepUp(s.lead.user.password);
    const r = await approve(s);
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ reason: 'approval_limit_exceeded', limit: 1000 });
    expect((await q<{ state: string }>(db, 'SELECT state FROM register_records WHERE id = $1', [s.id]))[0]!.state).not.toBe('approved');
  });

  it('passes at or below the limit, and for an actor who does not hold the role', async () => {
    const s = await submitted(1000);
    await giveRole(s.lead.user.id, s.role.id);
    await setLimits([{ register_key: 'permits_hse', role: s.role.code, level: s.level, max_amount: 1000, amount_field: 'limit_amount' }]);
    await s.lead.api.stepUp(s.lead.user.password);
    expect((await approve(s)).status).toBe(200);
    const t = await submitted(5000);
    await setLimits([{ register_key: 'permits_hse', role: t.role.code, level: t.level, max_amount: 10, amount_field: 'limit_amount' }]);
    await t.lead.api.stepUp(t.lead.user.password);
    expect((await approve(t)).status).toBe(200);
  });

  it('the setting is read by a signed-in user, written only by a System Admin with a reason and If-Match, and validated', async () => {
    const admin = await plainAdmin(app, db);
    const reader = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
    const g = await reader.api.call('get', '/settings/approvals/limits');
    expect(g.status).toBe(200);
    expect(g.body).toMatchObject({ rows: [], can_edit: false });
    const row = { register_key: 'permits_hse', role: 'Team Lead', level: 1, max_amount: 500, amount_field: 'amount' };
    expect((await reader.api.call('put', '/settings/approvals/limits', { reason: 'not allowed', rows: [row] }, { 'If-Match': String(g.headers.etag) })).status).toBe(403);
    const cur = await admin.api.call('get', '/settings/approvals/limits');
    expect((await admin.api.call('put', '/settings/approvals/limits', { reason: 'no tag', rows: [row] })).status).toBe(428);
    for (const bad of [{ reason: 'bad register', rows: [{ ...row, register_key: 'nope' }] }, { reason: 'bad level', rows: [{ ...row, level: 4 }] }, { reason: 'extra key', rows: [{ ...row, x: 1 }] }]) {
      const r = await admin.api.call('put', '/settings/approvals/limits', bad, { 'If-Match': String(cur.headers.etag) });
      expect(r.status, JSON.stringify(bad)).toBe(422);
    }
    const ok = await admin.api.call('put', '/settings/approvals/limits', { reason: 'Set the first limit', rows: [row] }, { 'If-Match': String(cur.headers.etag) });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.rows).toHaveLength(1);
    expect(await q(db, `SELECT 1 FROM audit_log WHERE action = 'approval_limits_update' AND entity_id = 'approvals.limits'`)).not.toHaveLength(0);
  });
});
