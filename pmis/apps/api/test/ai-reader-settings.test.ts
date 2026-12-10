import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/** AI reader record cap (migration 9587): the cap lives in Settings (ai.reader.max_records, seeded 20); the state read is admin-only; the save needs reason, step-up and If-Match and is audited (ai_reader_update); 1 to 10000. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;
const REASON = 'AI reader cap test';

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('ai', 'view'), regions: [5], modules: null });
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = '{"max_records": 20}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ai.reader'`).catch(() => undefined);
  await db.end();
  await app.close();
});

const state = (who: Actor) => who.api.call('get', '/ai/reader');
const audits = async (): Promise<number> =>
  Number((await db.query(`SELECT count(*) AS n FROM audit_log WHERE action = 'ai_reader_update' AND entity_id = 'ai.reader'`)).rows[0].n);

describe('AI reader record cap (9587)', () => {
  it('is seeded at 20 and the state read is admin-only', async () => {
    const s = await state(admin);
    expect(s.status).toBe(200);
    expect(s.body).toMatchObject({ max_records: 20, can_edit: true });
    expect(typeof s.body.version).toBe('number');
    expect((await state(plain)).status).toBe(403);
  });

  it('saves through reason, step-up and If-Match, and is audited', async () => {
    const before = await audits();
    const s = await state(admin);
    const tag = String(s.headers.etag);
    expect((await plain.api.call('put', '/settings/ai/reader', { max_records: 40, reason: REASON }, { 'If-Match': tag })).status).toBe(403);
    expect((await admin.api.call('put', '/settings/ai/reader', { max_records: 0, reason: REASON }, { 'If-Match': tag })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/ai/reader', { max_records: 10001, reason: REASON }, { 'If-Match': tag })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/ai/reader', { max_records: 40, reason: 'no' }, { 'If-Match': tag })).status).toBe(422);
    const ok = await admin.api.call('put', '/settings/ai/reader', { max_records: 40, reason: REASON }, { 'If-Match': tag });
    expect(ok.status).toBe(200);
    expect(ok.body.max_records).toBe(40);
    expect(await audits()).toBe(before + 1);
    const again = await admin.api.call('put', '/settings/ai/reader', { max_records: 60, reason: REASON }, { 'If-Match': tag });
    expect(again.status).toBe(412);
    const fresh = await state(admin);
    expect((await admin.api.call('put', '/settings/ai/reader', { max_records: 40, reason: REASON }, { 'If-Match': String(fresh.headers.etag) })).status).toBe(422);
    const back = await admin.api.call('put', '/settings/ai/reader', { max_records: 20, reason: REASON }, { 'If-Match': String(fresh.headers.etag) });
    expect(back.status).toBe(200);
    expect(back.body.max_records).toBe(20);
  });
});
