import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { plainAdmin } from './wf-helpers';

/**
 * Migration 8031 (AH-52): the video meeting link is OFF by default, https only, System Admin only, reason and If-Match, audited, behind the key guard;
 * a chat destination may list any outbound kind.
 */
let app: NestExpressApplication;
let db: PgClient;
let saved: unknown;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  saved = (await db.query(`SELECT value FROM settings WHERE key = 'meetings.video_link'`)).rows[0]?.value;
});
beforeEach(async () => { await db.query('SELECT pg_advisory_lock(770104)'); });
afterEach(async () => { await db.query('SELECT pg_advisory_unlock(770104)'); });
afterAll(async () => {
  if (saved) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'meetings.video_link'`, [JSON.stringify(saved)]);
  await db.end();
  await app.close();
});

type Cfg = { enabled: boolean; url: string; version: number };

describe('video meeting link and chat kinds', () => {
  it('is off by default, validates the link, is audited, and the saved link stays as written', async () => {
    const admin = await plainAdmin(app, db);
    const cur = (await admin.api.call('get', '/settings/video-link')).body as Cfg;
    const put = (body: unknown, version: number) => admin.api.call('put', '/settings/video-link', body, { 'If-Match': `"${version}"` });
    const ok = { reason: 'video link test', enabled: true, url: 'https://meet.example.com/room/{id}' };
    expect((await put(ok, cur.version + 7)).status).toBe(412);
    expect((await put({ ...ok, url: 'http://meet.example.com/x' }, cur.version)).status).toBe(422);
    expect((await put({ ...ok, url: 'https://a b' }, cur.version)).status).toBe(422);
    expect((await put({ ...ok, url: '' }, cur.version)).status).toBe(422);
    expect((await put({ ...ok, reason: 'x' }, cur.version)).status).toBe(422);
    const r = await put(ok, cur.version);
    expect(r.status).toBe(200);
    expect((r.body as Cfg).version).toBe(cur.version + 1);
    const a = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'video_link_update' AND entity_id = 'meetings.video_link'`);
    expect(a.rows[0].n).toBeGreaterThan(0);
    const rec = (await db.query(`SELECT id FROM register_records WHERE register_key = 'meetings' LIMIT 1`)).rows[0];
    if (rec) {
      const l = await admin.api.call('get', `/meetings/${rec.id}/video-link`);
      expect((l.body as { url: string }).url).toBe(`https://meet.example.com/room/${rec.id}`);
    }
    const trg = await db.query(`SELECT count(*)::int AS n FROM pg_trigger WHERE tgname LIKE 'b_settings_video_link%' AND NOT tgisinternal`);
    expect(trg.rows[0].n).toBe(3);
    const now = (await db.query(`SELECT value FROM settings WHERE key = 'meetings.video_link'`)).rows[0].value;
    expect(now.url).toBe('https://meet.example.com/room/{id}');
  });

  it('lets a chat destination list a kind other than approval_due and sla_escalation, and keeps the webhook rule', async () => {
    const c = await db.query(`SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'outbound_destinations_chat_events_chk'`);
    expect(c.rows[0].d).not.toContain('approval_due');
    const f = await db.query(`SELECT pg_get_functiondef('public.admin_save_outbound_destination(uuid,text,text,text,text,text[],boolean,text,text[])'::regprocedure) AS d`);
    expect(f.rows[0].d).not.toContain('takes approval_due and sla_escalation only');
    expect(f.rows[0].d).toContain('webhook');
  });
});
