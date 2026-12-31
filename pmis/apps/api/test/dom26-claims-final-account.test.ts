import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  contractClaimTotals, eotNewEndDate, finalAccountBalance, handoverMissing,
  noticeDeadline, noticeOffsetDue,
} from '../src/contract-lifecycle/claims-final-account.rules';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(
  join(root, 'db/sql/202612312601_dom26_claims_final_account.sql'), 'utf8');
const mirror = readFileSync(join(root,
  'apps/api/prisma/migrations/202612312601_dom26_claims_final_account/migration.sql'),
  'utf8');

describe('DOM-26 claims, EOT, delay recovery and final account', () => {
  it('an event today with 28 days gives a deadline and a notice 7 days before', () => {
    const deadline = noticeDeadline('2026-12-31', 28);
    expect(deadline).toBe('2027-01-28');
    expect(noticeOffsetDue(deadline, '2027-01-21')).toBe(7);
    expect(noticeOffsetDue(deadline, '2027-01-14')).toBe(14);
    expect(noticeOffsetDue(deadline, '2027-01-27')).toBe(1);
    expect(noticeOffsetDue(deadline, '2027-01-20')).toBeNull();
  });

  it('an approved EOT moves the contract end date', () => {
    expect(eotNewEndDate('2027-06-30', 45)).toBe('2027-08-14');
    expect(eotNewEndDate('2027-06-30', 45, '2027-09-01')).toBe('2027-09-01');
    expect(eotNewEndDate(null, 45)).toBeNull();
  });

  it('the handover checklist gates the final account', () => {
    expect(handoverMissing({ handover_certificate: true })).toEqual([
      'as_built_drawings', 'om_manuals', 'snag_list_closed', 'warranty_terms',
    ]);
    expect(handoverMissing({
      handover_certificate: true, as_built_drawings: true, om_manuals: true,
      snag_list_closed: true, warranty_terms: true,
    })).toEqual([]);
    expect(finalAccountBalance({
      original_value: 1000, variations_value: 100, claims_value: 50,
      deductions: 20, retention_released: 30, previously_paid: 900,
    })).toBe(260);
  });

  it('claims show in contract totals', () => {
    const totals = contractClaimTotals([
      { contract_ref: 'C-1', status: 'approved', amount: 100, amount_awarded: 80, days_awarded: 10 },
      { contract_ref: 'C-1', status: 'rejected', amount: 999, amount_awarded: null, days_awarded: null },
      { contract_ref: 'C-2', status: 'submitted', amount: 50, amount_awarded: null, days_awarded: null },
    ]);
    expect(totals[0]).toEqual({
      contract_ref: 'C-1', claims_approved: 1, claims_amount: 100,
      claims_awarded: 80, days_awarded: 10,
    });
    expect(totals[1]?.claims_amount).toBe(50);
  });

  it('migration+mirror identical; tick, amendments, checklist, settings OFF', () => {
    expect(mirror).toBe(sql);
    for (const s of [
      'construction_deadline_notices', 'construction_deadline_tick',
      'construction_eot_approve', 'construction_claim_approve',
      'construction_final_account_submit',
      'construction_claims_final_account_json', 'construction_amendment_links',
      'job_registry', 'document_refs', 'handover checklist incomplete',
      'pmo_contract_amendments', '"enabled":false',
    ]) {
      expect(sql).toContain(s);
    }
    expect(sql).toContain('IN (14,7,1)');
  });
});

// ---- execution proof as sham_app (real doors, rolled back) ----
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
let execApp: NestExpressApplication; let execDb: PgClient; let execAdmin: Actor;
beforeAll(async () => { execApp = await startApp(); execDb = await superDb(); execAdmin = await plainAdmin(execApp, execDb); });
afterAll(async () => { await execDb.end(); await execApp.close(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
async function expectRefused(run: () => Promise<unknown>, re: RegExp) {
  await execDb.query('SAVEPOINT exec_refused');
  await expect(asApp(run)).rejects.toThrow(re);
  await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
}
describe('DOM-26 execution proof as sham_app', () => {
  it('claims final account dashboard/submit doors execute as sham_app; anon submit refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      const dash = await asApp(async () => (await execDb.query(
        `SELECT public.construction_claims_final_account_json() AS j`)).rows[0].j);
      expect(typeof dash.enabled).toBe('boolean');
      expect(Array.isArray(dash.final_accounts)).toBe(true);
      await beginAs(execDb, null, {});
      await expectRefused(() => execDb.query(
        `SELECT public.construction_final_account_submit($1::jsonb, 'dom26 anon')`,
        [JSON.stringify({ id: '00000000-0000-4000-8000-000000000001' })]), /admin|actor|privilege|gate|not_found/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
