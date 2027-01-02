import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** Contract 0.15.609 (migration 1870): saved report designs, private or shared read only. */
/** Contract 0.15.609 (migration 9426): saved report designs, private or shared read only. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => { app = await startApp(); db = await superDb(); });
afterAll(async () => { await db.end(); await app.close(); });

const options = { view: 'table', group_by: 'state', calc: [{ label_en: 'Done %', op: 'pct', a: 'done', b: 'qty' }], colours: [{ column: 'qty', op: 'gt', value: 5, colour: 'red' }] };

describe('report designs', () => {
  it('saves a private design, shares it read only, and only the owner changes or hides it', async () => {
    const a = await actor(app, db, { grants: [['procurement', 'view']] });
    const b = await actor(app, db, { grants: [['sites', 'view']] });
    const made = await a.api.call('put', '/reports/designs', { report_key: 'procurement_status', name: 'My table', options });
    expect(made.status).toBe(200);
    expect(made.body).toMatchObject({ name: 'My table', shared: false, mine: true });
    expect(made.body.options.calc[0].op).toBe('pct');
    const ids = (r: { body: { items: { id: string }[] } }) => r.body.items.map((i) => i.id);
    expect(ids(await b.api.call('get', '/reports/designs?report_key=procurement_status'))).not.toContain(made.body.id);   // private
    const shared = await a.api.call('put', '/reports/designs', { id: made.body.id, report_key: 'procurement_status', name: 'Team table', options, shared: true });
    expect(shared.body.shared).toBe(true);
    const seen = await b.api.call('get', '/reports/designs?report_key=procurement_status');
    expect(ids(seen)).toContain(made.body.id);
    expect(seen.body.items.find((i: { id: string }) => i.id === made.body.id)).toMatchObject({ mine: false, name: 'Team table' });
    expect((await b.api.call('put', '/reports/designs', { id: made.body.id, report_key: 'procurement_status', name: 'Mine now', options })).status).toBe(404);
    expect((await b.api.call('delete', `/reports/designs/${made.body.id}`)).status).toBe(404);
    expect((await a.api.call('delete', `/reports/designs/${made.body.id}`)).status).toBe(204);
    expect(ids(await b.api.call('get', '/reports/designs?report_key=procurement_status'))).not.toContain(made.body.id);
    const row = (await db.query(`SELECT removed_at, shared FROM report_designs WHERE id = $1`, [made.body.id])).rows[0];
    expect(row.removed_at).not.toBeNull();   // hidden, never deleted
    expect(row.shared).toBe(false);
  });
  it('refuses an empty name, unknown options, an unknown report and a thirty-first design', async () => {
    const a = await actor(app, db, { grants: [['procurement', 'view']] });
    expect((await a.api.call('put', '/reports/designs', { report_key: 'procurement_status', name: '  ', options })).status).toBe(422);
    expect((await a.api.call('put', '/reports/designs', { report_key: 'procurement_status', name: 'x', options: { secret: 1 } })).status).toBe(422);
    expect((await a.api.call('put', '/reports/designs', { report_key: 'procurement_status', name: 'x', options: { view: 'pie' } })).status).toBe(422);
    expect((await a.api.call('put', '/reports/designs', { report_key: 'nope', name: 'x', options })).status).toBe(404);
    expect((await a.api.call('get', '/reports/designs?report_key=nope')).status).toBe(404);
    for (let i = 0; i < 30; i++) expect((await a.api.call('put', '/reports/designs', { report_key: 'procurement_status', name: `d${i}`, options: {} })).status).toBe(200);
    expect((await a.api.call('put', '/reports/designs', { report_key: 'procurement_status', name: 'one too many', options: {} })).status).toBe(422);
  });
});
