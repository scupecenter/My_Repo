import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
import { asOfLibya, renderContactNotice, summaryLine } from '../src/reports/report-contact-notice';

/**
 * Migration 10323 (C1-16): sender summary + test send for company-contact
 * notifications. The pure notice rendering is covered without a database;
 * the HTTP surface runs against the test database (advisory lock 770323
 * serialises this file against the other report suites).
 */
describe('renderContactNotice', () => {
  it('is notice-only: name + as-of + note, no figures and no file', () => {
    const r = renderContactNotice({ report_name: 'Monthly progress', as_of: '2026-12-01T08:00:00Z', note: 'Please review.' });
    expect(r.subject_en).toBe('Report notification: Monthly progress');
    expect(r.text_en).toContain('Monthly progress');
    expect(r.text_en).toContain('Please review.');
    expect(r.text_en).toContain('notification only');
    expect(r.text_en).not.toMatch(/\d{2,}%/);
    expect(r.text_ar).toContain('إشعار فقط');
  });
  it('marks a test send and formats the as-of time in Libya time', () => {
    const r = renderContactNotice({ report_name: 'R', as_of: '2026-12-01T08:00:00Z', test: true });
    expect(r.subject_en.startsWith('[TEST]')).toBe(true);
    expect(asOfLibya('2026-12-01T08:00:00Z')).toMatch(/1 Dec 2026/);
  });
  it('summarises the send ("sent to 3 contacts, failed 1")', () => {
    expect(summaryLine(3, 1, 0)).toBe('Notification sent to 3 contacts, failed 1, pending 0');
    expect(summaryLine(3, 1, 0, 'ar')).toBe('أُرسل الإشعار إلى 3 جهات، فشل 1، في الانتظار 0');
  });
});

let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770323)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770323)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const PATH = '/reports/contact-notify';

async function seedDelivery(deliveryId: string, senderId: string) {
  await db.query(
    `INSERT INTO report_delivery_contacts (delivery_id, report_key, company_name, contact_name, address, status, is_test, sent_by)
     VALUES ($1, 'c1-16-test-report', 'Acme', 'Amina', 'amina@example.com', 'sent', false, $2),
            ($1, 'c1-16-test-report', 'Beta', 'Bilal', 'bilal@example.com', 'failed', false, $2),
            ($1, 'c1-16-test-report', 'Delta', 'Dalia', 'dalia@example.com', 'failed', false, $2),
            ($1, 'c1-16-test-report', 'Gamma', 'Ghada', 'ghada@example.com', 'pending', false, $2),
            ($1, 'c1-16-test-report', 'Acme', 'Amina', 'amina@example.com', 'test', true, $2)`,
    [deliveryId, senderId],
  );
  await db.query(`UPDATE report_delivery_contacts SET error = 'mailbox full' WHERE delivery_id = $1 AND status = 'failed'`, [deliveryId]);
}

describe('contact notify routes (10323)', () => {
  it('reads the settings defaults (summary on, test send on, key off)', async () => {
    const cfg = await admin.api.call('get', `${PATH}/settings`);
    expect(cfg.status).toBe(200);
    expect(cfg.body.notify_sender_summary).toBe(true);
    expect(cfg.body.test_send_enabled).toBe(true);
    expect(cfg.body.enabled).toBe(false);
  });

  it('refuses a test send while the key is off', async () => {
    const res = await admin.api.call('post', `${PATH}/c1-16-test-report/test-send`, {
      body: { contact_id: '00000000-0000-0000-0000-000000000000', report_name: 'R', as_of: '2026-12-01T08:00:00Z' },
    });
    expect(res.status).toBe(403);
  });

  it('summarises a delivery (test rows never counted), notifies once, and lists the failed contacts', async () => {
    const deliveryId = '11111111-2222-3333-4444-555555555555';
    await seedDelivery(deliveryId, admin.user.id);
    const sum = await admin.api.call('get', `${PATH}/deliveries/${deliveryId}/summary`);
    expect(sum.status).toBe(200);
    expect(sum.body.sent).toBe(1);
    expect(sum.body.failed).toBe(2);
    expect(sum.body.pending).toBe(1);
    expect(sum.body.tests).toBe(1);
    expect(sum.body.failed_contacts).toHaveLength(2);
    expect(sum.body.failed_contacts[0].error).toBe('mailbox full');
    expect(sum.body.summary_notified).toBe(false);
    const first = await admin.api.call('post', `${PATH}/deliveries/${deliveryId}/summary/notify`, { body: {} });
    expect(first.status).toBe(200);
    expect(first.body.notified).toBe(true);
    const second = await admin.api.call('post', `${PATH}/deliveries/${deliveryId}/summary/notify`, { body: {} });
    expect(second.body.notified).toBe(false);
    expect(second.body.reason).toBe('already notified');
    const failed = await admin.api.call('get', `${PATH}/deliveries/${deliveryId}/failed`);
    expect(failed.status).toBe(200);
    expect(failed.body).toHaveLength(2);
    const unknown = await admin.api.call('get', `${PATH}/deliveries/99999999-8888-7777-6666-555555555555/summary`);
    expect(unknown.status).toBe(404);
  });
});
