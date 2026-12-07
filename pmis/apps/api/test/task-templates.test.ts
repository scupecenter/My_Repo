import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor, makeSite, makeTask, setCell, type Actor } from './wf-helpers';

/**
 * FT-21 (0.15.4261, migration 4261): reusable task templates — save a task as a template (its entry values, its checklist labels, its planned date)
 * and apply one to a task of the same code, with import options picking which properties carry over. Region 6, shared with few others.
 */
const REGION = 6;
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

async function editor(): Promise<Actor> {
  const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view', 'edit'), regions: [REGION], modules: null });
  await setCell(db, 'A1', REGION, 'entry', { user: [a.user.id] });
  return a;
}
const items = async (a: Actor, id: string) => (await a.api.call('get', `/tasks/${id}/checklist`)).body.items as { label: string }[];

describe('FT-21: task templates', () => {
  it('saves a task as a template and applies it to a task of the same code; a replayed apply adds nothing twice', async () => {
    const s = await makeSite(db, REGION);
    const src = await makeTask(db, s, 'A1', 'entry');
    const s2 = await makeSite(db, REGION);
    const dst = await makeTask(db, s2, 'A1', 'entry');
    const a = await editor();
    await db.query(`UPDATE task_instances SET planned_date = '2026-11-10', values = '{"remark":"commissioning"}'::jsonb WHERE id = $1`, [src]);
    expect((await a.api.call('post', `/tasks/${src}/checklist`, { label: 'Earthing checked' })).status).toBe(201);
    expect((await a.api.call('post', `/tasks/${src}/checklist`, { label: 'Photos taken' })).status).toBe(201);

    const saved = await a.api.call('post', '/task-templates', { task_id: src, name: 'Commissioning' });
    expect(saved.status).toBe(201);
    expect(saved.body).toMatchObject({ task_code: 'A1', name: 'Commissioning', description: { remark: 'commissioning' }, checklist: ['Earthing checked', 'Photos taken'], planned_date: '2026-11-10' });
    const id = saved.body.id as string;

    const list = await a.api.call('get', '/task-templates?task_code=A1');
    expect(list.status).toBe(200);
    expect(list.body.items.map((x: { id: string }) => x.id)).toContain(id);

    const applied = await a.api.call('post', `/task-templates/${id}/apply`, { task_id: dst });
    expect(applied.status).toBe(200);
    expect(applied.body.applied).toEqual({ description: true, checklist: 2, dates: true });
    expect(applied.body.task).toMatchObject({ id: dst, planned_date: '2026-11-10', values: { remark: 'commissioning' } });
    expect((await items(a, dst)).map((x) => x.label)).toEqual(['Earthing checked', 'Photos taken']);

    const again = await a.api.call('post', `/task-templates/${id}/apply`, { task_id: dst });
    expect(again.status).toBe(200);
    expect(again.body.applied).toEqual({ description: true, checklist: 0, dates: true });
  });

  it('import options pick which properties carry over; a template does not apply to another task code; a stranger sees nothing', async () => {
    const s = await makeSite(db, REGION);
    const src = await makeTask(db, s, 'A1', 'entry');
    const s2 = await makeSite(db, REGION);
    const dst = await makeTask(db, s2, 'A1', 'entry');
    const other = await makeTask(db, s, 'A2', 'entry');
    const a = await editor();
    await db.query(`UPDATE task_instances SET planned_date = '2026-11-10', values = '{"remark":"commissioning"}'::jsonb WHERE id = $1`, [src]);
    await a.api.call('post', `/tasks/${src}/checklist`, { label: 'Earthing checked' });
    const id = (await a.api.call('post', '/task-templates', { task_id: src, name: 'Commissioning' })).body.id as string;

    const partial = await a.api.call('post', `/task-templates/${id}/apply`, { task_id: dst, include: { checklist: false, dates: false } });
    expect(partial.status).toBe(200);
    expect(partial.body.applied).toEqual({ description: true, checklist: 0, dates: false });
    expect(partial.body.task).toMatchObject({ id: dst, planned_date: null });
    expect(await items(a, dst)).toEqual([]);

    const wrongCode = await a.api.call('post', `/task-templates/${id}/apply`, { task_id: other });
    expect(wrongCode.status).toBe(422);
    expect(wrongCode.body.errors[0]).toMatchObject({ path: '/task_id', code: 'invalid' });

    expect((await a.api.call('post', '/task-templates', { task_id: src, name: 'Commissioning' })).status).toBe(409);
    expect((await a.api.call('post', '/task-templates', { task_id: src, name: '   ' })).status).toBe(422);
    expect((await a.api.call('get', '/task-templates?task_code=nope')).status).toBe(422);

    const stranger = await actor(app, db, { level: 'entry', grants: G('sites', 'view', 'edit'), regions: [REGION], modules: null });
    expect((await stranger.api.call('get', '/task-templates?task_code=A1')).body.items).toEqual([]);
    expect((await stranger.api.call('post', `/task-templates/${id}/apply`, { task_id: dst })).status).toBe(404);

    expect((await a.api.call('post', `/task-templates/${id}/archive`)).status).toBe(200);
    expect((await a.api.call('get', '/task-templates?task_code=A1')).body.items.map((x: { id: string }) => x.id)).not.toContain(id);
    expect((await a.api.call('post', `/task-templates/${id}/archive`)).status).toBe(404);
  });
});
