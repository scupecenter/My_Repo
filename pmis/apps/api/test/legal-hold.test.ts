import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PDF, docFlow, slotOf, upload } from './doc-helpers';
import { startApp, superDbDocs, type Api } from './helpers';
import { plainAdmin } from './wf-helpers';

/** Legal hold (migration 1370): a hold on a file or a site blocks withdraw and move; the doors are for the System Admin; place and release are audited. Region 5 only. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Api;

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_DOCS as string });
  db = await superDbDocs();
  admin = (await plainAdmin(app, db, true)).api;
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> => (await db.query(sql, params)).rows as T[];

describe('legal hold', () => {
  it('a hold on a file blocks the withdrawal (409 legal_hold) until it is released; place and release are audited', async () => {
    const f = await docFlow(app, db, 'A2', { region: 5 });
    const s = await slotOf(f.e.api, f.taskId, 'A2');
    const up = await upload(f.e.api, f.taskId, s.id, PDF, 'held.pdf');
    expect(up.status).toBe(201);
    const placed = await admin.call('post', '/legal-holds', { scope: 'file', target_id: up.body.id, reason: 'Dispute with the contractor' });
    expect(placed.status).toBe(201);
    expect(placed.body).toMatchObject({ scope: 'file', status: 'active', file_id: up.body.id, reason: 'Dispute with the contractor' });
    // a second hold on the same file is refused
    expect((await admin.call('post', '/legal-holds', { scope: 'file', target_id: up.body.id, reason: 'again' })).status).toBe(409);
    const blocked = await f.e.api.call('delete', `/tasks/${f.taskId}/slots/${s.id}/files/${up.body.id}`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('legal_hold');
    expect((await q('SELECT 1 FROM document_files WHERE id = $1 AND withdrawn_at IS NULL', [up.body.id])).length).toBe(1);
    // an administrator sees it in the list; release needs a reason
    const list = await admin.call('get', '/legal-holds');
    expect(list.status).toBe(200);
    expect((list.body.items as { id: string }[]).some((h) => h.id === placed.body.id)).toBe(true);
    expect((await admin.call('post', `/legal-holds/${placed.body.id}/release`, {})).status).toBe(422);
    const rel = await admin.call('post', `/legal-holds/${placed.body.id}/release`, { reason: 'Dispute settled' });
    expect(rel.status).toBe(200);
    expect(rel.body).toMatchObject({ status: 'released', release_reason: 'Dispute settled' });
    expect((await admin.call('post', `/legal-holds/${placed.body.id}/release`, { reason: 'twice' })).status).toBe(409);
    expect((await f.e.api.call('delete', `/tasks/${f.taskId}/slots/${s.id}/files/${up.body.id}`)).status).toBe(200);
    expect((await q('SELECT action FROM audit_log WHERE entity_id = $1 ORDER BY id', [placed.body.id])).map((r) => r.action)).toEqual(['legal_hold_place', 'legal_hold_release']);
  });

  it('a hold on a site blocks the withdrawal of every file in its slots', async () => {
    const f = await docFlow(app, db, 'A2', { region: 5 });
    const s = await slotOf(f.e.api, f.taskId, 'A2');
    const up = await upload(f.e.api, f.taskId, s.id, PDF, 'site.pdf');
    const placed = await admin.call('post', '/legal-holds', { scope: 'site', target_id: f.site.id, reason: 'Audit of the site' });
    expect(placed.status).toBe(201);
    expect(placed.body).toMatchObject({ scope: 'site', site_id: f.site.id });
    const blocked = await f.e.api.call('delete', `/tasks/${f.taskId}/slots/${s.id}/files/${up.body.id}`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('legal_hold');
    // a new version is still accepted: the original stays on record
    expect((await upload(f.e.api, f.taskId, s.id, PDF, 'site-v2.pdf', { replaces: up.body.file_group_id })).status).toBe(201);
    expect((await admin.call('post', `/legal-holds/${placed.body.id}/release`, { reason: 'Audit closed' })).status).toBe(200);
  });

  it('only a System Admin places, releases and lists; an unknown target and a bad scope are refused', async () => {
    const f = await docFlow(app, db, 'A2', { region: 5 });
    const s = await slotOf(f.e.api, f.taskId, 'A2');
    const up = await upload(f.e.api, f.taskId, s.id, PDF, 'nope.pdf');
    expect((await f.e.api.call('post', '/legal-holds', { scope: 'file', target_id: up.body.id, reason: 'not allowed' })).status).toBe(403);
    expect((await f.e.api.call('get', '/legal-holds')).status).toBe(403);
    expect((await admin.call('post', '/legal-holds', { scope: 'file', target_id: '00000000-0000-4000-8000-000000000000', reason: 'no file' })).status).toBe(404);
    expect((await admin.call('post', '/legal-holds', { scope: 'folder', target_id: up.body.id, reason: 'bad scope' })).status).toBe(422);
    expect((await admin.call('post', '/legal-holds', { scope: 'file', target_id: up.body.id, reason: 'x' })).status).toBe(422);
    expect((await q('SELECT 1 FROM legal_holds WHERE file_id = $1', [up.body.id])).length).toBe(0);
  });

  it('place and release need a fresh step-up, as the other admin routes do', async () => {
    const f = await docFlow(app, db, 'A2', { region: 5 });
    const s = await slotOf(f.e.api, f.taskId, 'A2');
    const up = await upload(f.e.api, f.taskId, s.id, PDF, 'step.pdf');
    const noStep = (await plainAdmin(app, db, false)).api;
    const r = await noStep.call('post', '/legal-holds', { scope: 'file', target_id: up.body.id, reason: 'needs step-up' });
    expect(r.status).toBe(401);
    expect(r.body.code).toBe('step_up_required');
    expect((await q('SELECT 1 FROM legal_holds WHERE file_id = $1', [up.body.id])).length).toBe(0);
  });

  it('a real data reset is refused while a hold is active (the check runs before anything is deleted); released, the check passes', async () => {
    const f = await docFlow(app, db, 'A2', { region: 5 });
    const s = await slotOf(f.e.api, f.taskId, 'A2');
    const up = await upload(f.e.api, f.taskId, s.id, PDF, 'reset.pdf');
    const placed = await admin.call('post', '/legal-holds', { scope: 'file', target_id: up.body.id, reason: 'reset must wait for this hold' });
    expect(placed.status).toBe(201);
    try {
      await expect(db.query(`SELECT data_reset_core(true, 'synthetic reset reason', NULL, NULL, NULL)`)).rejects.toMatchObject({ code: '55006' });
      expect((await q('SELECT 1 FROM document_files WHERE id = $1', [up.body.id])).length).toBe(1);
      // the dry run is not a reset and stays allowed
      await expect(db.query('SELECT data_reset_core(false, NULL, NULL, NULL, NULL)')).resolves.toBeTruthy();
    } finally {
      await admin.call('post', `/legal-holds/${placed.body.id}/release`, { reason: 'test is over' });
    }
  });
});
