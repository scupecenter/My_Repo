import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** Contract 0.15.601 (migration 1839): send a report to system users, the delivery log and the saved snapshot. */
/** Contract 0.15.601 (migration 9422): send a report to system users, the delivery log and the saved snapshot. */
/** Contract 0.15.601 (migration 1839): send a report to system users, the delivery log and the saved snapshot. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('report send', () => {
  it('queues one text mail per recipient with no data in it, logs the delivery and saves the snapshot', async () => {
    const sender = await actor(app, db, { grants: [['procurement', 'view']] });
    const rcpt = await actor(app, db, { grants: [['sites', 'view']] });
    const r = await sender.api.call('post', '/reports/procurement_status/send', { recipients: [rcpt.user.id], note: 'For the Monday meeting' });
    expect(r.status).toBe(201);
    expect(Number.isNaN(Date.parse(r.body.as_of))).toBe(false);
    const mails = await db.query(`SELECT subject, body_text FROM mail_outbox WHERE to_user_id = $1 AND kind = 'report_ready'`, [rcpt.user.id]);
    expect(mails.rows.length).toBe(1);
    expect(mails.rows[0].body_text).toContain('/reports/center?report=procurement_status');
    expect(mails.rows[0].body_text).not.toMatch(/"rows"|"groups"/);
    const log = await sender.api.call('get', '/reports/deliveries');
    expect(log.status).toBe(200);
    const mine = log.body.items.find((d: { id: string }) => d.id === r.body.id);
    expect(mine.recipients.map((x: { user_id: string }) => x.user_id)).toEqual([rcpt.user.id]);
    expect(mine.snapshot).toBeUndefined();
    const snap = await sender.api.call('get', `/reports/deliveries/${r.body.id}/snapshot`);
    expect(snap.status).toBe(200);
    expect(snap.body.key).toBe('procurement_status');
    expect(snap.body.as_of).toBe(r.body.as_of);
    // the recipient sees neither the log row nor the figures: sending widens nothing
    expect((await rcpt.api.call('get', `/reports/deliveries/${r.body.id}/snapshot`)).status).toBe(404);
    expect((await rcpt.api.call('get', '/reports/deliveries')).body.items.find((d: { id: string }) => d.id === r.body.id)).toBeUndefined();
  });

  it('refuses no recipients, an unknown user and an unknown report', async () => {
    const sender = await actor(app, db, { grants: [['procurement', 'view']] });
    expect((await sender.api.call('post', '/reports/procurement_status/send', { recipients: [] })).status).toBe(422);
    expect((await sender.api.call('post', '/reports/procurement_status/send', { recipients: ['00000000-0000-4000-8000-000000000000'] })).status).toBe(422);
    expect((await sender.api.call('post', '/reports/nope/send', { recipients: [sender.user.id] })).status).toBe(404);
  });
});
