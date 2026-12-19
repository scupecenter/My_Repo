import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeUser, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';
import { sheetsToCsv } from '../src/exports/master-export.service';

/** Contract 0.15.4251 (migration 4251): scheduled (pushed) dashboard/report delivery — who else a finished schedule is delivered to. */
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

describe('export schedule delivery', () => {
  it('saves and reads a delivery list, and validates it', async () => {
    const owner = await actor(app, db, { level: 'entry', regions: [5], grants: [['sites', 'view'], ['sites', 'edit'], ['sites', 'export'], ['reports', 'view']] });
    const other = await makeUser(db, { status: 'active' });
    const saved = await owner.api.call('put', '/exports/schedules', { name: 'FT-16 test', cadence: 'daily', spec: {} });
    expect(saved.status).toBe(200);
    const schedule = (saved.body.items as { id: string; name: string }[]).find((x) => x.name === 'FT-16 test');
    expect(schedule).toBeDefined();
    const id = schedule!.id;

    const empty = await owner.api.call('get', `/exports/schedules/${id}/delivery`);
    expect(empty.status).toBe(200);
    expect(empty.body.emails).toEqual([]);
    expect(empty.body.push).toBe(false);

    const bad = await owner.api.call('put', `/exports/schedules/${id}/delivery`, { emails: ['not-an-email'], user_ids: [], push: false });
    expect(bad.status).toBe(422);
    const badUser = await owner.api.call('put', `/exports/schedules/${id}/delivery`, { emails: [], user_ids: ['00000000-0000-0000-0000-000000000000'], push: false });
    expect(badUser.status).toBe(422);

    const set = await owner.api.call('put', `/exports/schedules/${id}/delivery`, { emails: [other.email], user_ids: [owner.user.id], push: true });
    expect(set.status).toBe(200);
    expect(set.body.emails).toEqual([other.email.toLowerCase()]);
    expect(set.body.user_ids).toEqual([owner.user.id]);
    expect(set.body.push).toBe(true);

    const again = await owner.api.call('get', `/exports/schedules/${id}/delivery`);
    expect(again.body.emails).toEqual([other.email.toLowerCase()]);

    // another owner sees nothing of this delivery, and an unknown schedule is not found
    const stranger = await actor(app, db, { level: 'entry', regions: [5] });
    const foreign = await stranger.api.call('get', `/exports/schedules/${id}/delivery`);
    expect(foreign.status).toBe(200);
    expect(foreign.body.emails).toEqual([]);
    const missing = await owner.api.call('put', '/exports/schedules/00000000-0000-0000-0000-000000000000/delivery', { emails: [], user_ids: [], push: false });
    expect(missing.status).toBe(404);
  });

  it('DIRECT-ACT-46 (9994): unified recipients, enable/format, test delivery log, delete, isolation', async () => {
    const owner = await actor(app, db, { level: 'entry', regions: [5], grants: [['sites', 'view'], ['sites', 'edit'], ['sites', 'export'], ['reports', 'view']] });
    const saved = await owner.api.call('put', '/exports/schedules', { name: 'ACT-46 test', cadence: 'daily', spec: {} });
    const id = (saved.body.items as { id: string; name: string }[]).find((x) => x.name === 'ACT-46 test')!.id;
    const set = await owner.api.call('put', `/exports/schedules/${id}/delivery`, {
      recipients: [{ kind: 'email', address: 'Ops@Example.com' }, { kind: 'email', address: 'ops@example.com' }],
      enabled: true, format: 'pdf', push: false,
    });
    expect(set.status).toBe(200);
    expect(set.body.recipients).toEqual([{ kind: 'email', address: 'ops@example.com' }]);
    expect(set.body.format).toBe('pdf');
    // DIRECT-ACT-46 format: the saved delivery format drives generation; csv has a real generation path.
    const setCsv = await owner.api.call('put', `/exports/schedules/${id}/delivery`, {
      recipients: [{ kind: 'email', address: 'ops@example.com' }], enabled: true, format: 'csv', push: false,
    });
    expect(setCsv.status).toBe(200);
    expect(setCsv.body.format).toBe('csv');
    const badPush = await owner.api.call('put', `/exports/schedules/${id}/delivery`, {
      recipients: [{ kind: 'push', user_id: '00000000-0000-0000-0000-000000000000' }], enabled: true, format: 'xlsx', push: true,
    });
    expect(badPush.status).toBe(422);
    const tested = await owner.api.call('post', `/exports/schedules/${id}/delivery/test-send`, {});
    expect(tested.status).toBe(202);
    expect(tested.body.job_id).toBeTruthy();
    const job = await db.query('SELECT status, scope FROM document_export_jobs WHERE id = $1', [tested.body.job_id]);
    expect(job.rows[0].scope.format).toBe('csv');
    let status = job.rows[0].status as string;
    for (let i = 0; i < 100 && status !== 'done' && status !== 'failed'; i++) {
      await new Promise((r) => setTimeout(r, 100));
      status = (await db.query('SELECT status FROM document_export_jobs WHERE id = $1', [tested.body.job_id])).rows[0].status;
    }
    expect(status).toBe('done');
    const mine = await owner.api.call('get', '/exports/master');
    const listed = (mine.body.items as { id: string; format?: string }[]).find((x) => x.id === tested.body.job_id);
    expect(listed?.format).toBe('csv');
    expect(tested.body.trigger).toBe('test');
    expect(tested.body.results).toHaveLength(1);
    expect(tested.body.results[0].recipient_masked).toBe('o***@example.com');
    const log = await owner.api.call('get', `/exports/schedules/${id}/delivery/log`);
    expect(log.status).toBe(200);
    expect(log.body.items.some((r: { trigger: string }) => r.trigger === 'test')).toBe(true);
    // The queued test row is finished in place with the real outcome: one row, none left
    // queued, and never a silent success. This app has no sealed SMTP switched on (the
    // transport rows start off and server-environment values never activate delivery),
    // so the row is a recorded failure and nothing was queued for the recipient; only a
    // complete, switched-on sealed SMTP row may report sent.
    const smtpRow = (await db.query(
      `SELECT enabled FROM notification_transport_settings WHERE channel = 'smtp'`)).rows[0] as { enabled: boolean } | undefined;
    expect(log.body.items).toHaveLength(1);
    expect(log.body.items[0].channel).toBe('email');
    expect(log.body.items[0].finished_at).toBeTruthy();
    if (smtpRow?.enabled) {
      expect(log.body.items[0].status).toBe('sent');
    } else {
      expect(log.body.items[0].status).toBe('failed');
      expect(log.body.items[0].reason_code).toBe('mail_not_activated');
      const queued = await db.query(
        `SELECT count(*)::int AS n FROM mail_outbox WHERE to_address = 'ops@example.com' AND kind = 'export_ready'`);
      expect(queued.rows[0].n).toBe(0);
    }
    expect(JSON.stringify(log.body)).not.toContain('ops@example.com');
    const stranger = await actor(app, db, { level: 'entry', regions: [5] });
    const foreignLog = await stranger.api.call('get', `/exports/schedules/${id}/delivery/log`);
    expect(foreignLog.body.items).toEqual([]);
    const deleted = await owner.api.call('delete', `/exports/schedules/${id}/delivery`);
    expect(deleted.status).toBe(200);
    expect(deleted.body.deleted).toBe(true);
    const after = await owner.api.call('get', `/exports/schedules/${id}/delivery`);
    expect(after.body.recipients).toEqual([]);
    const logAfter = await owner.api.call('get', `/exports/schedules/${id}/delivery/log`);
    expect(logAfter.body.items.length).toBeGreaterThan(0);
  });

  it('sealed transport: a push subscription alone is never sent while VAPID is not activated', async () => {
    const owner = await actor(app, db, { level: 'entry', regions: [5], grants: [['sites', 'view'], ['sites', 'edit'], ['sites', 'export'], ['reports', 'view']] });
    const saved = await owner.api.call('put', '/exports/schedules', { name: 'ACT-46 push sealed', cadence: 'daily', spec: {} });
    const id = (saved.body.items as { id: string; name: string }[]).find((x) => x.name === 'ACT-46 push sealed')!.id;
    // A real subscription row for the recipient: existence alone must not read as sent.
    await db.query(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ($1, $2, $3, $4)`,
      [owner.user.id, `https://push.example.test/act46-${owner.user.id}`, 'BPublicKeyForTestingOnly1234567890', 'authsecret12345']);
    const set = await owner.api.call('put', `/exports/schedules/${id}/delivery`, {
      recipients: [{ kind: 'push', user_id: owner.user.id }], enabled: true, format: 'csv', push: true,
    });
    expect(set.status).toBe(200);
    const tested = await owner.api.call('post', `/exports/schedules/${id}/delivery/test-send`, {});
    expect(tested.status).toBe(202);
    let status = '';
    for (let i = 0; i < 100 && status !== 'done' && status !== 'failed'; i++) {
      await new Promise((r) => setTimeout(r, 100));
      status = (await db.query('SELECT status FROM document_export_jobs WHERE id = $1', [tested.body.job_id])).rows[0].status;
    }
    expect(status).toBe('done');
    const log = await owner.api.call('get', `/exports/schedules/${id}/delivery/log`);
    expect(log.status).toBe(200);
    const pushRow = (log.body.items as { channel: string; status: string; reason_code: string | null }[])
      .find((r) => r.channel === 'push');
    expect(pushRow).toBeDefined();
    const vapidRow = (await db.query(
      `SELECT enabled FROM notification_transport_settings WHERE channel = 'vapid'`)).rows[0] as { enabled: boolean } | undefined;
    if (vapidRow?.enabled) {
      expect(pushRow!.status).toBe('sent');
    } else {
      // Fail closed and recorded per recipient: no silent success, no environment fallback.
      expect(pushRow!.status).toBe('failed');
      expect(pushRow!.reason_code).toBe('push_not_activated');
    }
    // The e-mail leg of the same recipient is likewise never sent while SMTP is off.
    const mailRow = (log.body.items as { channel: string; status: string; reason_code: string | null }[])
      .find((r) => r.channel === 'email');
    const smtpRow = (await db.query(
      `SELECT enabled FROM notification_transport_settings WHERE channel = 'smtp'`)).rows[0] as { enabled: boolean } | undefined;
    if (!smtpRow?.enabled) {
      expect(mailRow?.status).toBe('failed');
      expect(mailRow?.reason_code).toBe('mail_not_activated');
    }
  });
});

describe('sheetsToCsv (DIRECT-ACT-46 csv generation)', () => {
  it('renders one data sheet alone, guards formulas, keeps numbers and dates', () => {
    const csv = sheetsToCsv([
      { name: 'Risks', rows: new Map([[1, ['code', 'score', 'due']], [2, ['=SUM(A1)', -3, new Date('2026-12-19T00:00:00Z')]]]) },
      { name: 'Export Info', rows: new Map([[1, ['Export', 'view']]]) },
    ]);
    expect(csv.startsWith('\uFEFFcode,score,due\r\n')).toBe(true);
    expect(csv).toContain("'=SUM(A1),-3,2026-12-19");
    expect(csv).toContain('Export Info');
  });
  it('titles several data sheets under their names', () => {
    const csv = sheetsToCsv([
      { name: 'Master', rows: new Map([[1, ['a']]]) },
      { name: 'Risks', rows: new Map([[1, ['b']]]) },
    ]);
    expect(csv).toContain('Master\r\na');
    expect(csv).toContain('Risks\r\nb');
  });
});
