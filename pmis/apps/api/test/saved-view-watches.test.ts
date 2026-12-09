import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, plainAdmin } from './wf-helpers';

/**
 * Migration 8016 (contract 0.15.8016, item 8): a personal "alert me when this view has at least N rows" watch. Watch, change,
 * unwatch, list; a view the caller may not read answers 404; the report writes at most one in-app notification per view and day.
 */
let app: NestExpressApplication;
let db: PgClient;
const TAG = `wv${Date.now().toString(36)}`;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('saved view watches (8016)', () => {
  it('watch, list, change, report once a day, unwatch; another user and bad ids get 404, bad input 422', async () => {
    const ann = await actor(app, db, { grants: [['sites', 'view']] });
    const ben = await actor(app, db, { grants: [['sites', 'view']] });
    await plainAdmin(app, db);
    const res = await ann.api.call('post', '/saved-views', { screen_key: 'sites', name: `Watch probe ${TAG}`, filters: { region_id: '1' } });
    expect(res.status).toBe(201);
    const id = res.body.id as string;

    const w = await ann.api.call('post', `/saved-views/${id}/watch`, { min_rows: 5 });
    expect(w.status).toBe(200);
    expect(w.body).toEqual({ view_id: id, min_rows: 5 });

    const list = await ann.api.call('get', '/me/view-watches');
    expect(list.status).toBe(200);
    expect(list.body.items).toEqual([{ view_id: id, name: `Watch probe ${TAG}`, screen_key: 'sites', min_rows: 5 }]);

    // a view the caller may not read, a malformed id and an unknown id all answer 404
    expect((await ben.api.call('post', `/saved-views/${id}/watch`, { min_rows: 5 })).status).toBe(404);
    expect((await ann.api.call('post', '/saved-views/not-a-uuid/watch', { min_rows: 5 })).status).toBe(404);
    expect((await ann.api.call('post', '/saved-views/11111111-1111-4111-8111-111111111111/watch', { min_rows: 5 })).status).toBe(404);

    // validation
    expect((await ann.api.call('post', `/saved-views/${id}/watch`, { min_rows: 0 })).status).toBe(422);
    expect((await ann.api.call('post', `/saved-views/${id}/watch`, { min_rows: 1.5 })).status).toBe(422);
    expect((await ann.api.call('post', `/saved-views/${id}/watch`, { min_rows: 5, extra: 1 })).status).toBe(422);

    // change the threshold
    const w2 = await ann.api.call('post', `/saved-views/${id}/watch`, { min_rows: 2 });
    expect(w2.body.min_rows).toBe(2);

    // below the threshold: no notification
    const r1 = await ann.api.call('post', `/saved-views/${id}/watch-report`, { count: 1 });
    expect(r1.body).toEqual({ view_id: id, notified: false });
    // at the threshold: one notification, written once
    const r2 = await ann.api.call('post', `/saved-views/${id}/watch-report`, { count: 2 });
    expect(r2.body).toEqual({ view_id: id, notified: true });
    const notes = await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'alert_rule' AND link LIKE '/sites?view_id=%'`, [ann.user.id]);
    expect(notes.rows[0].n).toBe(1);
    // a second report the same day does not notify again
    const r3 = await ann.api.call('post', `/saved-views/${id}/watch-report`, { count: 9 });
    expect(r3.body).toEqual({ view_id: id, notified: false });

    // unwatch is a no-op-safe remove; a report without a watch never notifies
    const u = await ann.api.call('post', `/saved-views/${id}/unwatch`);
    expect(u.body).toEqual({ view_id: id, min_rows: null });
    expect((await ann.api.call('post', `/saved-views/${id}/unwatch`)).status).toBe(200);
    expect((await ann.api.call('get', '/me/view-watches')).body.items).toEqual([]);
    expect((await ann.api.call('post', `/saved-views/${id}/watch-report`, { count: 9 })).body.notified).toBe(false);
  });

  it('the table is definer-only: the app roles hold no privilege on it', async () => {
    const p = await db.query(`SELECT has_table_privilege('sham_app', 'saved_view_watches', 'SELECT') AS r, has_table_privilege('sham_app', 'saved_view_watches', 'INSERT') AS w`);
    expect(p.rows[0]).toEqual({ r: false, w: false });
  });
});
