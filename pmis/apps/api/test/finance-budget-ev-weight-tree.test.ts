import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, makeSite, makeTask, plainAdmin } from './wf-helpers';

/**
 * Budget report earned value (contract 0.15.1057): the progress of a site budget line is the weighted progress of the site in the Project Status
 * weight tree (the `dash_project_status` engine, grouped by site), no longer the share of approved milestone-counting tasks (the 0.15.594 rule).
 * A site with no measured weight-tree items has no progress: progress_pct, ev, cpi, eac and vac show a dash (null). Party lines have no progress.
 */
const REGION = 7;
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('finance budget report: earned value follows the weight tree, not the task share', () => {
  it('a site with approved milestone tasks but no measured weight-tree items has no progress', async () => {
    const site = await makeSite(db, REGION, { prefix: 'FEVT' });
    const party = (await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ('Budget EV party', 'cw_contractor', true) RETURNING id`)).rows[0].id as string;
    const put = await admin.api.call('put', '/settings/finance-budgets', {
      budgets: { currency: 'LYD', lines: [{ scope: 'site', ref: site.id, planned: 1000 }, { scope: 'party', ref: party, planned: 500 }] },
      reason: 'Budget for the EV weight-tree test',
    });
    expect(put.status).toBe(200);
    // A5 counts toward the milestone share but is in no Project Status measure rule: the old task-share rule would read 100 percent here
    await makeTask(db, site, 'A5', 'approved');

    const full = await admin.api.call('get', '/finance-hub/budget');
    expect(full.status).toBe(200);
    const sLine = full.body.lines.find((l: { scope: string }) => l.scope === 'site');
    expect(sLine.progress_pct).toBeNull();
    expect(sLine.ev).toBeNull();
    expect(sLine.cpi).toBeNull();
    expect(sLine.eac).toBeNull();
    expect(sLine.vac).toBeNull();
    const pLine = full.body.lines.find((l: { scope: string }) => l.scope === 'party');
    expect(pLine.progress_pct).toBeNull();
    expect(pLine.ev).toBeNull();
  });
});

describe('finance budget report: measured weight-tree progress reaches the budget line', () => {
  it('a site with an approved measured task shows non-null progress and a consistent earned value', async () => {
    const site = await makeSite(db, REGION, { prefix: 'FEVP' });
    const put = await admin.api.call('put', '/settings/finance-budgets', {
      budgets: { currency: 'LYD', lines: [{ scope: 'site', ref: site.id, planned: 1000 }] },
      reason: 'Budget for the EV positive test',
    });
    expect(put.status).toBe(200);
    // A2 is measured by item 1.1 of the project_status weight set ({"method":"tasks","tasks":["A2"]}), unlike the null case's A5
    await makeTask(db, site, 'A2', 'approved');

    const full = await admin.api.call('get', '/finance-hub/budget');
    expect(full.status).toBe(200);
    const line = full.body.lines.find((l: { scope: string }) => l.scope === 'site');
    // the reader bug returned null here forever: the engine answers the site rows under ps.rows, keyed by site code
    expect(typeof line.progress_pct).toBe('number');
    expect(line.progress_pct).toBeGreaterThan(0);
    expect(line.ev).toBeCloseTo(Math.round(((1000 * line.progress_pct) / 100) * 100) / 100, 2);
    // same figure the Project Status endpoint answers for the site (rounded to 0.1 on the budget line)
    const ps = await admin.api.call('get', `/project-status?site_id=${site.id}`);
    expect(ps.status).toBe(200);
    expect(line.progress_pct).toBeCloseTo(Math.round(Number(ps.body.progress_pct) * 10) / 10, 1);
    // no invoices or advances yet: actual stays 0, so cpi/eac/vac keep the existing null semantics
    expect(line.cpi).toBeNull();
    expect(line.eac).toBeNull();
    expect(line.vac).toBeNull();
  });
});
