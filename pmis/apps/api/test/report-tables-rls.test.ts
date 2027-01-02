import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 8406: the Report Center door tables have row security forced and the application role has no table right. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('report door tables', () => {
  it('have row security on and forced', async () => {
    const t = await db.query(
      `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname IN ('mail_attachments', 'report_deliveries', 'report_delivery_contacts', 'report_delivery_recipients', 'report_schedules') AND relkind = 'r' ORDER BY relname`,
    );
    expect(t.rows).toEqual([
      { relname: 'mail_attachments', relrowsecurity: true, relforcerowsecurity: true },
      { relname: 'report_deliveries', relrowsecurity: true, relforcerowsecurity: true },
      { relname: 'report_delivery_contacts', relrowsecurity: true, relforcerowsecurity: true },
      { relname: 'report_delivery_recipients', relrowsecurity: true, relforcerowsecurity: true },
      { relname: 'report_schedules', relrowsecurity: true, relforcerowsecurity: true },
    ]);
  });

  it('give the application role no table right', async () => {
    const r = await db.query(`SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app'`);
    if (r.rows.length === 0) return;
    for (const tb of ['mail_attachments', 'report_deliveries', 'report_delivery_contacts', 'report_delivery_recipients', 'report_schedules']) {
      const p = await db.query(
        `SELECT has_table_privilege('pmis_app', $1, 'SELECT') AS s, has_table_privilege('pmis_app', $1, 'INSERT') AS i, has_table_privilege('pmis_app', $1, 'UPDATE') AS u, has_table_privilege('pmis_app', $1, 'DELETE') AS d`,
        [tb],
      );
      expect(p.rows[0]).toEqual({ s: false, i: false, u: false, d: false });
    }
  });
});
