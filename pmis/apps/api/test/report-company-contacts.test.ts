import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, plainAdmin } from './wf-helpers';

/** Contract 0.15.8404 (migration 8404): a report notice to saved company contacts, behind a switch that is OFF by default. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const contact = async (email: string | null) => {
  const p = await db.query(`INSERT INTO external_parties (name, type) VALUES ($1, 'cw_contractor') RETURNING id`, [`RC ${Date.now()}${Math.random()}`]);
  const c = await db.query(`INSERT INTO company_contacts (party_id, name, email) VALUES ($1, 'Contact A', $2) RETURNING id`, [p.rows[0].id, email]);
  return c.rows[0].id as string;
};

describe('report to company contacts', () => {
  it('is OFF by default: the send is refused, nothing is queued, and only an admin can switch it on with a reason', async () => {
    const a = await plainAdmin(app, db);
    const u = await actor(app, db, { grants: [['procurement', 'view'], ['contractors', 'view']] });
    const got = await u.api.call('get', '/settings/reports/company-contacts');
    expect(got.status).toBe(200);
    expect(got.body.enabled).toBe(false);
    expect(got.body.can_edit).toBe(false);
    expect((await u.api.call('put', '/settings/reports/company-contacts', { enabled: true, reason: 'No right' }, { 'If-Match': `"${got.body.version}"` })).status).toBe(403);
    const id = await contact('notice-off@example.test');
    const r = await u.api.call('post', '/reports/procurement_status/send-contacts', { contact_ids: [id] });
    expect(r.status).toBe(403);
    expect((await db.query(`SELECT 1 FROM mail_outbox WHERE to_address = 'notice-off@example.test'`)).rows.length).toBe(0);
    const mine = await a.api.call('get', '/settings/reports/company-contacts');
    expect((await a.api.call('put', '/settings/reports/company-contacts', { enabled: true }, { 'If-Match': `"${mine.body.version}"` })).status).toBe(422);
  });

  it('ON: queues one notice with no figures and no file, logs the contact; a contact without an email is refused; OFF again refuses', async () => {
    const a = await plainAdmin(app, db);
    const got = await a.api.call('get', '/settings/reports/company-contacts');
    const on = await a.api.call('put', '/settings/reports/company-contacts', { enabled: true, reason: 'Contractors need the notice' }, { 'If-Match': `"${got.body.version}"` });
    expect(on.status).toBe(200);
    expect(on.body.enabled).toBe(true);
    const id = await contact('notice-on@example.test');
    const noMail = await contact(null);
    const sender = await actor(app, db, { grants: [['procurement', 'view'], ['contractors', 'view']] });
    expect((await sender.api.call('post', '/reports/procurement_status/send-contacts', { contact_ids: [noMail] })).status).toBe(422);
    const r = await sender.api.call('post', '/reports/procurement_status/send-contacts', { contact_ids: [id], note: 'For Monday' });
    expect(r.status).toBe(201);
    const mails = await db.query(`SELECT body_text FROM mail_outbox WHERE to_address = 'notice-on@example.test'`);
    expect(mails.rows.length).toBe(1);
    expect(mails.rows[0].body_text).not.toMatch(/"rows"|"groups"|http/);
    const log = await sender.api.call('get', '/reports/deliveries');
    const mine = log.body.items.find((d: { id: string }) => d.id === r.body.id);
    expect(mine.contacts.map((x: { contact_id: string }) => x.contact_id)).toEqual([id]);
    const cur = await a.api.call('get', '/settings/reports/company-contacts');
    expect((await a.api.call('put', '/settings/reports/company-contacts', { enabled: false, reason: 'Back off' }, { 'If-Match': `"${cur.body.version}"` })).status).toBe(200);
    expect((await sender.api.call('post', '/reports/procurement_status/send-contacts', { contact_ids: [id] })).status).toBe(403);
  });
});
