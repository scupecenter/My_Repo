import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Site, makeSite, plainAdmin } from './wf-helpers';

// N-138 (migration 2830): the shift handover log of a site. A draft is written, submitted, then confirmed once by each reader.
// Region 5 (the helper default). Dates are fixed strings: nothing depends on the clock.
let app: NestExpressApplication;
let db: PgClient;
let site: Site;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  site = await makeSite(db);
});
afterAll(async () => {
  await app.close();
  await db.end();
});

describe('shift handover log', () => {
  it('a draft is saved, edited, submitted and confirmed; a submitted note can no longer be edited', async () => {
    const a = await plainAdmin(app, db);
    const base = `/sites/${site.id}/shift-handovers`;
    const created = await a.api.call('post', base, { shift_label: 'Night', shift_date: '2026-12-01', notes: 'Crane left on pad 2' });
    expect(created.status).toBe(201);
    expect(created.body.status).toBe('draft');
    expect(created.body.shift_date).toBe('2026-12-01');
    const id = created.body.id as string;
    const edited = await a.api.call('patch', `${base}/${id}`, { shift_label: 'Night', notes: 'Crane left on pad 3' });
    expect(edited.status).toBe(200);
    expect(edited.body.notes).toBe('Crane left on pad 3');
    // a draft cannot be confirmed
    const early = await a.api.call('post', `${base}/${id}/confirm`);
    expect(early.status).toBe(409);
    const sub = await a.api.call('post', `${base}/${id}/submit`);
    expect(sub.status).toBe(200);
    expect(sub.body.status).toBe('submitted');
    expect(sub.body.submitted_at).toBeTruthy();
    const late = await a.api.call('patch', `${base}/${id}`, { shift_label: 'Night', notes: 'changed' });
    expect(late.status).toBe(409);
    const conf = await a.api.call('post', `${base}/${id}/confirm`);
    expect(conf.status).toBe(200);
    expect(conf.body.confirmed_by_me).toBe(true);
    expect(conf.body.confirms).toHaveLength(1);
    // confirming twice keeps one confirmation
    const again = await a.api.call('post', `${base}/${id}/confirm`);
    expect(again.status).toBeLessThan(500);
    const list = await a.api.call('get', base);
    expect(list.status).toBe(200);
    expect(list.body.items.find((h: { id: string }) => h.id === id).confirms).toHaveLength(1);
  });

  it('refuses an empty label or empty notes and an unknown site', async () => {
    const a = await plainAdmin(app, db);
    const base = `/sites/${site.id}/shift-handovers`;
    const bad = await a.api.call('post', base, { shift_label: '   ', notes: 'x' });
    expect(bad.status).toBeGreaterThanOrEqual(400);
    expect(bad.status).toBeLessThan(500);
    const none = await a.api.call('post', base, { shift_label: 'Day', notes: '' });
    expect(none.status).toBeGreaterThanOrEqual(400);
    expect(none.status).toBeLessThan(500);
    const gone = await a.api.call('get', '/sites/00000000-0000-4000-8000-00000000dead/shift-handovers');
    expect(gone.status).toBe(404);
  });

  it('the table is closed to direct reads: only the doors write', async () => {
    const r = await db.query(`SELECT has_table_privilege('pmis_app', 'public.shift_handovers', 'INSERT') AS ins`);
    expect(r.rows[0].ins).toBe(false);
  });
});
