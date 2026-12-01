import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { PROC, Team, createRec, recPath, team } from './reg-helpers';
import { partyWithContract } from './p4b-helpers';

/** LH-4 (migration 1003): a link value that fails the catalogue is a warning on the save response and on the staged row of the data upload; it never blocks. */
let app: NestExpressApplication;
let db: PgClient;
let inv: Team;
let proc: Team;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  inv = await team(app, db, 'invoices', 'invoices', 6);
  proc = await team(app, db, 'procurement', 'procurement', 6);
});
afterAll(async () => {
  await db.end();
});

describe('link warning', () => {
  it('is on the save response for a link to a record that is not approved, and the record is saved', async () => {
    const open = await createRec({ ...proc, site: inv.site }, { ...PROC, pr_no: 'PR-W1' }, { external_party_id: await partyWithContract(db, { scopes: ['CW'] }) });
    const res = await inv.entry.api.call('post', recPath('invoices'), {
      site_id: inv.site.id, data: { invoice_no: 'INV-W1', invoice_date: '2026-11-20', amount: 100, procurement_record_id: open.entity_id },
    });
    expect(res.status).toBe(201);
    expect(JSON.stringify(res.body.warnings)).toContain('link_not_found');
  });

  it('is reported by the staging of the data upload, which stores it on the row', async () => {
    const row = (await db.query(`SELECT pg_get_functiondef('public.imp_stage_register_row(text,jsonb,jsonb,jsonb,uuid,text,integer[],integer[],integer[],integer[])'::regprocedure) AS d`)).rows[0].d as string;
    expect(row).toContain('register_link_warnings');
    const batch = (await db.query(`SELECT pg_get_functiondef('public.imp_stage_register_batch(text,integer,text,text,text,uuid,jsonb)'::regprocedure) AS d`)).rows[0].d as string;
    expect(batch).toContain('hold_reason, warnings)');
  });
});
