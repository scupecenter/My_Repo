import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PDF, PNG } from './doc-helpers';
import { startApp } from './helpers';
import { G, regCell } from './reg-helpers';
import { putUiFeatures } from './ui-features-write';
import { Actor, actor, makeSite, plainAdmin } from './wf-helpers';

/**
 * PM-1 (migration 9596, contract 0.15.9596): plan sheets of a site, pins linked to snags of the same site, simple markups. Default OFF behind the
 * ui.features plan_markup section; hide, never delete (archive with a reason); every write audited. Runs on its own database
 * (TEST_DATABASE_URL_PLM) because it switches the ui.features section, which the ui.features suites compare.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let raiser: Actor;
const R = 7;
let generalType = '';

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_PLM as string });
  db = new PgClient({ connectionString: process.env.TEST_SUPER_URL_PLM });
  await db.connect();
  admin = await plainAdmin(app, db);
  raiser = await actor(app, db, { level: 'entry', regions: [R], grants: G('quality', 'view', 'create') });
  await regCell(db, 'quality', R, 'entry', { user: [raiser.user.id] });
  generalType = (await admin.api.call('get', '/snag-types')).body.items.find((t: { code: string }) => t.code === 'QC_GENERAL').id as string;
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const codes = (res: { body: any }): string[] => (res.body.errors ?? []).map((e: { path: string; code: string }) => `${e.path}:${e.code}`).sort();
const setSwitch = async (enabled: boolean) => {
  const res = await putUiFeatures(admin, { sections: { plan_markup: { enabled } }, reason: 'plan markup test' });
  expect(res.status).toBe(200);
};
const upload = (siteId: string, title: string, buf: Buffer = PNG, filename = 'plan.png', pages = 2) =>
  admin.api.call('post', `/sites/${siteId}/plans`).field('title', title).field('page_count', String(pages)).attach('file', buf, { filename, contentType: 'application/octet-stream' });
const snagOf = async (siteId: string): Promise<string> => {
  const r = await raiser.api.call('post', `/sites/${siteId}/snags`, { snag_type_id: generalType, scope: 'CW', title: 'Crack near gate', severity: 'MAJOR' });
  expect(r.status).toBe(201);
  return r.body.id as string;
};

describe('Plan markup (PM-1)', () => {
  it('is off by default: every /plans endpoint answers 422 feature_disabled', async () => {
    const cur = await admin.api.call('get', '/settings/ui-features');
    expect(cur.body.sections.plan_markup).toEqual({ enabled: false });
    const site = await makeSite(db, R, { prefix: 'PM' });
    const list = await admin.api.call('get', `/sites/${site.id}/plans`);
    expect(list.status).toBe(422);
    expect(list.body.code ?? list.body.type ?? JSON.stringify(list.body)).toContain('feature_disabled');
    expect((await upload(site.id, 'Off plan')).status).toBe(422);
  });

  it('the section is closed: an unknown key or a non-boolean is refused', async () => {
    const bad = await putUiFeatures(admin, { sections: { plan_markup: { enabled: 'yes', extra: 1 } }, reason: 'bad plan markup' });
    expect(bad.status).toBe(422);
    expect(codes(bad)).toEqual(['/sections/plan_markup/enabled:invalid', '/sections/plan_markup/extra:unknown_key']);
  });

  it('uploads a sheet (PDF or image only), lists it with counts, and archives it with a reason, never deleting it', async () => {
    await setSwitch(true);
    const site = await makeSite(db, R, { prefix: 'PM' });
    expect((await upload(site.id, 'Bad file', Buffer.from('not a plan at all'), 'plan.txt')).status).toBe(422);
    const ok = await upload(site.id, 'Ground floor plan');
    expect(ok.status).toBe(201);
    const pdf = await upload(site.id, 'Roof plan', PDF, 'roof.pdf', 1);
    expect(pdf.status).toBe(201);
    const list = await admin.api.call('get', `/sites/${site.id}/plans`);
    expect(list.status).toBe(200);
    expect(list.body.items.map((x: { title: string }) => x.title).sort()).toEqual(['Ground floor plan', 'Roof plan']);
    expect(list.body.items.find((x: { title: string }) => x.title === 'Ground floor plan')).toMatchObject({ page_count: 2, pin_count: 0, markup_count: 0, mime_type: 'image/png' });
    expect((await admin.api.call('get', `/plans/${ok.body.id}/file`)).status).toBe(200);

    const noReason = await admin.api.call('delete', `/plans/${ok.body.id}`, { reason: 'x' });
    expect(noReason.status).toBe(422);
    expect(codes(noReason)).toEqual(['/reason:required']);
    const gone = await admin.api.call('delete', `/plans/${ok.body.id}`, { reason: 'Superseded by revision B' });
    expect(gone.status).toBe(200);
    expect((await admin.api.call('get', `/sites/${site.id}/plans`)).body.items).toHaveLength(1);
    const kept = await db.query(`SELECT archived_at, archive_reason FROM plan_sheets WHERE id = $1`, [ok.body.id]);
    expect(kept.rows).toHaveLength(1);
    expect(kept.rows[0].archived_at).not.toBeNull();
    expect(kept.rows[0].archive_reason).toBe('Superseded by revision B');
    expect((await admin.api.call('get', `/plans/${ok.body.id}`)).status).toBe(404);
    expect((await db.query(`SELECT 1 FROM audit_log WHERE action = 'plan_markup.sheet_archive' AND entity_id = $1`, [ok.body.id])).rows).toHaveLength(1);
  });

  it('pins a snag of the same site (0-1 coordinates, a page of the sheet), moves it and hides it; a snag of another site is refused', async () => {
    await setSwitch(true);
    const site = await makeSite(db, R, { prefix: 'PM' });
    const other = await makeSite(db, R, { prefix: 'PM' });
    const sheet = (await upload(site.id, 'Pin plan')).body.id as string;
    const snag = await snagOf(site.id);
    const foreign = await snagOf(other.id);
    expect(codes(await admin.api.call('post', `/plans/${sheet}/pins`, { snag_id: foreign, x: 0.5, y: 0.5, page_no: 1, reason: 'pin test' }))).toEqual(['/snag_id:invalid']);
    expect(codes(await admin.api.call('post', `/plans/${sheet}/pins`, { snag_id: snag, x: 1.5, y: -1, page_no: 3, reason: 'pin test' }))).toEqual(['/page_no:invalid', '/x:invalid', '/y:invalid']);
    const pin = await admin.api.call('post', `/plans/${sheet}/pins`, { snag_id: snag, x: 0.25, y: 0.75, page_no: 2, note: 'Near the gate', reason: 'pin test' });
    expect(pin.status).toBe(201);
    const one = await admin.api.call('get', `/plans/${sheet}`);
    expect(one.body.pins).toEqual([expect.objectContaining({ id: pin.body.id, snag_id: snag, page_no: 2, note: 'Near the gate' })]);
    expect((await admin.api.call('patch', `/pins/${pin.body.id}`, { x: 0.4, y: 0.6, page_no: 1, reason: 'pin test' })).status).toBe(200);
    expect(Number((await db.query(`SELECT x FROM plan_pins WHERE id = $1`, [pin.body.id])).rows[0].x)).toBeCloseTo(0.4);
    expect((await admin.api.call('delete', `/pins/${pin.body.id}`, { reason: 'pin test' })).status).toBe(200);
    expect((await admin.api.call('get', `/plans/${sheet}`)).body.pins).toEqual([]);
    expect((await db.query(`SELECT archived_at FROM plan_pins WHERE id = $1`, [pin.body.id])).rows[0].archived_at).not.toBeNull();
    // the snag itself is only referenced, never copied or changed
    expect((await db.query(`SELECT count(*)::int AS n FROM snags WHERE id = $1`, [snag])).rows[0].n).toBe(1);
  });

  it('adds markups with checked shapes and hides them (freehand 2 to 500 spots, others exactly 2, 0-1 spots, a #rrggbb color)', async () => {
    await setSwitch(true);
    const site = await makeSite(db, R, { prefix: 'PM' });
    const sheet = (await upload(site.id, 'Markup plan')).body.id as string;
    const add = (b: Record<string, unknown>) => admin.api.call('post', `/plans/${sheet}/markups`, { page_no: 1, reason: 'markup test', ...b });
    expect(codes(await add({ kind: 'star', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }))).toEqual(['/kind:invalid']);
    expect(codes(await add({ kind: 'rect', points: [{ x: 0.1, y: 0.1 }] }))).toEqual(['/points:invalid']);
    expect(codes(await add({ kind: 'arrow', points: [{ x: 0.1, y: 0.1 }, { x: 2, y: 0.5 }] }))).toEqual(['/points:invalid']);
    expect(codes(await add({ kind: 'rect', points: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.5 }], color: 'red' }))).toEqual(['/color:invalid']);
    const rect = await add({ kind: 'rect', points: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.5 }], color: '#112233' });
    expect(rect.status).toBe(201);
    const free = await add({ kind: 'freehand', points: [{ x: 0.1, y: 0.1 }, { x: 0.2, y: 0.2 }, { x: 0.3, y: 0.1 }] });
    expect(free.status).toBe(201);
    const got = await admin.api.call('get', `/plans/${sheet}`);
    expect(got.body.markups.map((m: { kind: string }) => m.kind).sort()).toEqual(['freehand', 'rect']);
    expect(got.body.markups.find((m: { kind: string }) => m.kind === 'freehand').color).toBe('#e11d48');
    expect((await admin.api.call('delete', `/markups/${rect.body.id}`, { reason: 'markup test' })).status).toBe(200);
    expect((await admin.api.call('get', `/plans/${sheet}`)).body.markups).toHaveLength(1);
    expect((await db.query(`SELECT archived_at FROM plan_markups WHERE id = $1`, [rect.body.id])).rows[0].archived_at).not.toBeNull();
  });

  it('switching off hides the sheets again (422) without removing any of them', async () => {
    await setSwitch(true);
    const site = await makeSite(db, R, { prefix: 'PM' });
    const sheet = (await upload(site.id, 'Switch plan')).body.id as string;
    await setSwitch(false);
    expect((await admin.api.call('get', `/sites/${site.id}/plans`)).status).toBe(422);
    expect((await admin.api.call('get', `/plans/${sheet}`)).status).toBe(422);
    expect((await db.query(`SELECT 1 FROM plan_sheets WHERE id = $1 AND archived_at IS NULL`, [sheet])).rows).toHaveLength(1);
  });

  it('the pm_enabled door refuses a session with no signed-in actor', async () => {
    await expect(db.query('SELECT pm_enabled()')).rejects.toThrow(/no signed-in actor/);
  });
});
