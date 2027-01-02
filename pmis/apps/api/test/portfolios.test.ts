import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, loggedIn, makeUser, startApp, superDb } from './helpers';
import { actor, makeSite, makeTask, plainAdmin } from './wf-helpers';

let app: NestExpressApplication;
let db: Pg;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await app.close();
  await db.end();
});

describe('FT-02 portfolios', () => {
  it('creates a portfolio, adds sites, and rolls each site up with workload and dates', async () => {
    const admin = await plainAdmin(app, db);
    const owner = await makeUser(db, { assigned: true });
    const s1 = await makeSite(db, 5);
    const s2 = await makeSite(db, 5);
    // one overdue open task and one open task with a future due date on the first site;
    // both dates are relative to today so the test never turns into a time bomb
    const dayMs = 24 * 60 * 60 * 1000;
    const overdueDueDate = new Date(Date.now() - 365 * dayMs).toISOString().slice(0, 10);
    const futureDueDate = new Date(Date.now() + 365 * dayMs).toISOString().slice(0, 10);
    await makeTask(db, s1, 'B8', 'open', { dueDate: overdueDueDate });
    await makeTask(db, s1, 'B9', 'open', { dueDate: futureDueDate });
    await makeTask(db, s1, 'B10', 'approved');

    const created = await admin.api.call('post', '/portfolios', { name: 'North batch', description: 'First group', owner_id: owner.id });
    expect(created.status).toBe(201);
    const id: string = created.body.id;
    expect(created.body).toMatchObject({ name: 'North batch', site_count: 0, version: 1, can_edit: true, grouping_kind: 'operational_site_group' });
    // operational only: the grouping is fixed in the database and is not a project portfolio
    expect((await db.query(`SELECT grouping_kind FROM portfolios WHERE id = $1`, [id])).rows).toEqual([{ grouping_kind: 'operational_site_group' }]);
    await expect(db.query(`UPDATE portfolios SET grouping_kind = 'project_portfolio' WHERE id = $1`, [id])).rejects.toThrow();
    expect(created.body.owner).toEqual({ id: owner.id, display_name: owner.name, employee_id: owner.employeeId });
    expect(created.body.latest_status).toBeNull();

    // a reader without dashboard.view gets 403; a non-editor gets 403 on writes
    const plain = await loggedIn(app, await makeUser(db));
    expect((await plain.call('get', `/portfolios/${id}`)).status).toBe(403);
    expect((await plain.call('post', '/portfolios', { name: 'x', owner_id: owner.id })).status).toBe(403);
    expect((await new Api(app).raw('get', '/portfolios')).status).toBe(401);

    const add1 = await admin.api.call('post', `/portfolios/${id}/sites`, { site_id: s1.id, priority: 'high' });
    expect(add1.status, JSON.stringify(add1.body)).toBe(200);
    const add2 = await admin.api.call('post', `/portfolios/${id}/sites`, { site_id: s2.id });
    expect(add2.status, JSON.stringify(add2.body)).toBe(200);
    // adding the same site again is idempotent
    expect((await admin.api.call('post', `/portfolios/${id}/sites`, { site_id: s1.id })).status).toBe(200);

    const detail = await admin.api.call('get', `/portfolios/${id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.site_count).toBe(2);
    expect(detail.body.rows).toHaveLength(2);
    const row1 = detail.body.rows.find((r: { site: { id: string } }) => r.site.id === s1.id);
    expect(row1).toMatchObject({ status: 'in_progress', priority: 'high', open_tasks: 2, overdue_tasks: 1, end_date: futureDueDate });
    expect(row1.owner).toEqual({ id: owner.id, display_name: owner.name, employee_id: owner.employeeId }); // falls back to the portfolio owner
    expect(row1.progress_pct === null || typeof row1.progress_pct === 'number').toBe(true);
    expect(row1.rag).toBeNull(); // the RAG thresholds are off until an admin turns them on
    const row2 = detail.body.rows.find((r: { site: { id: string } }) => r.site.id === s2.id);
    expect(row2).toMatchObject({ priority: 'medium', open_tasks: 0, overdue_tasks: 0 });

    // the row priority and owner change; the portfolio itself changes with If-Match, and a stale version is refused
    const set = await admin.api.call('patch', `/portfolios/${id}/sites/${s2.id}`, { priority: 'critical', owner_id: owner.id });
    expect(set.status).toBe(200);
    expect(set.body.rows.find((r: { site: { id: string } }) => r.site.id === s2.id).priority).toBe('critical');
    const upd = await admin.api.call('patch', `/portfolios/${id}`, { name: 'North batch 2', owner_id: owner.id }, { 'If-Match': `"${detail.body.version}"` });
    expect(upd.status).toBe(200);
    expect(upd.body.name).toBe('North batch 2');
    expect(upd.body.version).toBe(detail.body.version + 1);
    expect((await admin.api.call('patch', `/portfolios/${id}`, { name: 'stale', owner_id: owner.id }, { 'If-Match': `"${detail.body.version}"` })).status).toBe(412);

    // a status update lands on the portfolio and is the latest one
    const post = await admin.api.call('post', `/portfolios/${id}/status-updates`, { health: 'at_risk', summary: 'Two sites behind plan.' });
    expect(post.status).toBe(201);
    expect(post.body.latest_status).toMatchObject({ health: 'at_risk', summary: 'Two sites behind plan.' });
    expect(post.body.status_updates).toHaveLength(1);
    expect((await admin.api.call('post', `/portfolios/${id}/status-updates`, { health: 'fine', summary: 'x' })).status).toBe(422);

    // a status update is never removed on its own, not even directly in the database
    await expect(db.query(`DELETE FROM portfolio_status_updates WHERE portfolio_id = $1`, [id])).rejects.toThrow(/never removed/);

    // removing a site and deleting the portfolio (its status updates go with it by the cascade)
    const removeSite = await admin.api.call('delete', `/portfolios/${id}/sites/${s2.id}`);
    expect(removeSite.status, JSON.stringify(removeSite.body)).toBe(204);
    expect((await admin.api.call('get', `/portfolios/${id}`)).body.rows).toHaveLength(1);
    const remove = await admin.api.call('delete', `/portfolios/${id}`);
    expect(remove.status, JSON.stringify(remove.body)).toBe(204);
    expect((await admin.api.call('get', `/portfolios/${id}`)).status).toBe(404);
    expect((await admin.api.call('get', '/portfolios')).body.items.find((p: { id: string }) => p.id === id)).toBeUndefined();
  });

  it('shows a region-scoped dashboard viewer only the sites of their regions', async () => {
    const admin = await plainAdmin(app, db);
    const owner = await makeUser(db, { assigned: true });
    const inRegion = await makeSite(db, 5);
    const outRegion = await makeSite(db, 6);
    const id: string = (await admin.api.call('post', '/portfolios', { name: 'Scoped', owner_id: owner.id })).body.id;
    await admin.api.call('post', `/portfolios/${id}/sites`, { site_id: inRegion.id });
    await admin.api.call('post', `/portfolios/${id}/sites`, { site_id: outRegion.id });
    const viewer = await actor(app, db, { regions: [5], grants: [['dashboard', 'view'], ['sites', 'view']] });
    const detail = await viewer.api.call('get', `/portfolios/${id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.site_count, JSON.stringify(detail.body)).toBe(2); // the header counts every member
    expect(detail.body.rows).toHaveLength(1);
    expect(detail.body.rows[0].site.id).toBe(inRegion.id);
  });

  it('refuses an unknown owner and an unknown site', async () => {
    const admin = await plainAdmin(app, db);
    const ghost = '00000000-0000-4000-8000-000000000000';
    expect((await admin.api.call('post', '/portfolios', { name: 'x', owner_id: ghost })).status).toBe(422);
    const id: string = (await admin.api.call('post', '/portfolios', { name: 'x', owner_id: admin.user.id })).body.id;
    expect((await admin.api.call('post', `/portfolios/${id}/sites`, { site_id: ghost })).status).toBe(404);
    expect((await admin.api.call('get', '/portfolios/nope')).status).toBe(404);
  });

  it('the portfolio_check_owner door refuses a session with no signed-in actor', async () => {
    const bare = await superDb();
    try {
      await expect(bare.query("SELECT public.portfolio_check_owner(NULL)")).rejects.toThrow(/no signed-in actor/);
    } finally {
      await bare.end();
    }
  });
});
