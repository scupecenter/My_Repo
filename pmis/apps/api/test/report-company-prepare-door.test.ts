import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { actor, plainAdmin } from './wf-helpers';

/** Migration 8633 (audit P-L10): report_company_prepare names contacts only for a caller who may send (System Admin, or view and edit of Contractors), decided by the database. */
let app: NestExpressApplication;
let db: PgClient;
let saved: unknown;
let contactId = '';

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  saved = (await db.query(`SELECT value FROM settings WHERE key = 'reports.company_contacts'`)).rows[0]?.value;
  await db.query(`UPDATE settings SET value = '{"enabled": true}'::jsonb WHERE key = 'reports.company_contacts'`);
  const p = await db.query(`INSERT INTO external_parties (name, type) VALUES ($1, 'cw_contractor') RETURNING id`, [`PD ${Date.now()}`]);
  contactId = (await db.query(`INSERT INTO company_contacts (party_id, name, email) VALUES ($1, 'Door contact', 'door-prepare@example.test') RETURNING id`, [p.rows[0].id])).rows[0].id;
});
afterAll(async () => {
  if (saved) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'reports.company_contacts'`, [JSON.stringify(saved)]);
  await db.end();
});

const prepareAs = async (userId: string) => {
  await db.query('SET ROLE pmis_app');
  try {
    await db.query('BEGIN');
    await beginAs(db, userId);
    return await db.query(`SELECT report_company_prepare($1::uuid[]) AS j`, [[contactId]]);
  } finally {
    await db.query('ROLLBACK');
    await db.query('RESET ROLE');
  }
};

describe('report_company_prepare: who may name a contact', () => {
  it('refuses a signed-in user without the right: no rights at all, and view without edit of Contractors', async () => {
    const none = await actor(app, db, { grants: [['sites', 'view']] });
    await expect(prepareAs(none.user.id)).rejects.toThrow(/action_forbidden|Contractors/);
    const viewOnly = await actor(app, db, { grants: [['contractors', 'view']] });
    await expect(prepareAs(viewOnly.user.id)).rejects.toThrow(/action_forbidden|Contractors/);
  });

  it('allows view and edit of Contractors, and a System Admin; the answer carries only the contact the caller named', async () => {
    const sender = await actor(app, db, { grants: [['contractors', 'view'], ['contractors', 'edit']] });
    const r = await prepareAs(sender.user.id);
    expect(r.rows[0].j).toHaveLength(1);
    expect(r.rows[0].j[0].email).toBe('door-prepare@example.test');
    const admin = await plainAdmin(app, db);
    expect((await prepareAs(admin.user.id)).rows[0].j).toHaveLength(1);
  });

  it('the two helper functions are owned by the definer and closed to PUBLIC', async () => {
    const r = await db.query(`SELECT proname, pg_get_userbyid(proowner) AS owner, has_function_privilege('public', oid, 'EXECUTE') AS pub FROM pg_proc WHERE proname IN ('report_company_may_send', 'report_company_require_sender') ORDER BY proname`);
    expect(r.rows).toEqual([{ proname: 'report_company_may_send', owner: 'pmis_definer', pub: false }, { proname: 'report_company_require_sender', owner: 'pmis_definer', pub: false }]);
  });
});
