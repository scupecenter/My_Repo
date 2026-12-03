import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeUser, startApp, superDb } from './helpers';

// MSG-1 GAP-6 (migration 2890): the outbound event message_sent. Off unless the outbound switch is on AND a destination lists the event; the payload
// carries ids, a time and a link path only (no names, no text).

let app: NestExpressApplication;
let db: Pg;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = 'false'::jsonb, updated_at = now() WHERE key = 'integrations.outbound_enabled'`);
  await db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb, updated_at = now() WHERE key = 'messaging.features'`);
  await app.close();
  await db.end();
});

const FEATURES_ON = {
  enabled: true, allow_edit: true, edit_window_minutes: 15, allow_delete: true, delete_window_minutes: 60, allow_forward: true,
  max_body_length: 5000, max_attachments_per_message: 5, max_attachment_size_mb: 10,
  allowed_attachment_types: ['pdf', 'png', 'txt'], allow_record_links: true, max_record_links: 5,
  show_read_state: true, recipient_id_display: 'employee_id',
};

describe('outbound event message_sent', () => {
  it('queues one delivery with an ids-only payload when the switch is on and a destination lists it, and nothing otherwise', async () => {
    await db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'messaging.features'`, [JSON.stringify(FEATURES_ON)]);
    const a = await makeUser(db, { assigned: true });
    const b = await makeUser(db, { assigned: true });
    const aApi = await loggedIn(app, a);
    const dest = (await db.query(
      `INSERT INTO outbound_destinations (id, kind, label, target, events) VALUES (gen_random_uuid(), 'email', 'msg-sent test', 'ops-msg@example.test', ARRAY['message_sent']) RETURNING id`,
    )).rows[0].id as string;
    const other = (await db.query(
      `INSERT INTO outbound_destinations (id, kind, label, target, events) VALUES (gen_random_uuid(), 'email', 'other event', 'ops-other@example.test', ARRAY['task_assigned']) RETURNING id`,
    )).rows[0].id as string;
    const count = async (id: string) => Number((await db.query(`SELECT count(*) AS n FROM outbound_deliveries WHERE destination_id = $1 AND event = 'message_sent'`, [id])).rows[0].n);

    // switch off: nothing queued
    await db.query(`UPDATE settings SET value = 'false'::jsonb, updated_at = now() WHERE key = 'integrations.outbound_enabled'`);
    const off = await aApi.call('post', '/messages/threads', { to_user_id: b.id, subject: 'Off', body: 'Switch is off' });
    expect(off.status).toBeLessThan(300);
    expect(await count(dest)).toBe(0);

    // switch on: one delivery for the destination that lists the event, none for the other
    await db.query(`UPDATE settings SET value = 'true'::jsonb, updated_at = now() WHERE key = 'integrations.outbound_enabled'`);
    const on = await aApi.call('post', '/messages/threads', { to_user_id: b.id, subject: 'On', body: 'A private sentence that must not travel' });
    expect(on.status).toBeLessThan(300);
    expect(await count(dest)).toBe(1);
    expect(await count(other)).toBe(0);
    const pl = (await db.query(`SELECT payload FROM outbound_deliveries WHERE destination_id = $1 AND event = 'message_sent'`, [dest])).rows[0].payload as Record<string, unknown>;
    expect(Object.keys(pl).sort()).toEqual(['at', 'event', 'link', 'message_id', 'thread_id']);
    expect(JSON.stringify(pl)).not.toContain('private sentence');
    expect(String(pl.link)).toMatch(/^\/connect\/chat\//);

    await db.query(`UPDATE outbound_destinations SET active = false, archived_at = now() WHERE id = ANY($1::uuid[])`, [[dest, other]]);
  });
});
