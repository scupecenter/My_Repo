import { randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { beginAs, restoreAutomationOrchestrationOff, startApp, superDb } from './helpers';
import { type Actor, makeSite, plainAdmin } from './wf-helpers';

/**
 * Migration 999999 (items 173-177): post-approval register effects ride the
 * one existing Outbox. Off by default: an approved source queues one
 * deduped occurrence and creates nothing; after activation the drain
 * creates each target exactly once. Negative cases create nothing.
 */
const PREFIX = `re${randomBytes(3).toString('hex')}`;
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let siteId: string;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  siteId = (await makeSite(db, 5, { prefix: 'REGEFF' })).id;
});
beforeEach(async () => { await db.query('SELECT pg_advisory_lock(7704297)'); });
afterEach(async () => {
  try {
    await restoreAutomationOrchestrationOff(db);
    await db.query(`UPDATE settings SET value = value || '{"enabled": false}'::jsonb WHERE key = 'pmo.evm.control_accounts'`);
  } finally { await db.query('SELECT pg_advisory_unlock(7704297)'); }
});
afterAll(async () => { await db.end(); await app.close(); });

async function approved(registerKey: string, data: Record<string, unknown>, site: string | null = siteId): Promise<string> {
  const row = (await db.query(
    `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, is_global, state, is_current, data, created_by)
     VALUES (gen_random_uuid(), 1, $1, $2, $3, $4, 'entry', false, $5::jsonb, $6) RETURNING id`,
    // register_records_global_xor_site: a global record carries neither a
    // site nor a region; a site record carries its region.
    [registerKey, site, site === null ? null : 5, site === null, JSON.stringify(data), admin.user.id])).rows[0];
  await db.query(`UPDATE register_records SET state = 'approved', is_current = true WHERE id = $1`, [row.id]);
  return row.id as string;
}
async function count(sql: string, params: unknown[]): Promise<number> {
  return Number((await db.query(sql, params)).rows[0].n);
}
async function enableAndDrain(): Promise<void> {
  const put = await admin.api.call('put', '/settings/automation-flows/orchestration-settings', {
    enabled: true, assign: false, transition: false, create: true, fill: false, comment: false,
    escalate: false, email: false, webhook: false, event_intake: true, outbox: true,
    outbox_max_attempts: 3, outbox_retry_minutes: 5, outbox_batch: 100, reason: 'Enable register effects test',
  });
  expect(put.status, JSON.stringify(put.body)).toBe(200);
  await db.query('BEGIN');
  try {
    await beginAs(db, null, { via: 'job', jobName: 'automation_flows' });
    await db.query('SELECT automation_outbox_drain()');
    await db.query('COMMIT');
  } catch (e) { await db.query('ROLLBACK'); throw e; }
}

describe('register effects via Outbox (999999)', () => {
  it('queues while off, creates each target once after activation, negatives create nothing', async () => {
    const tenderNo = `${PREFIX}-T1`;
    await approved('tenders', { tender_no: tenderNo, title: 'Awarded tender', status: 'Awarded', award_value: 5000 }, null);
    await approved('tenders', { tender_no: `${PREFIX}-T2`, title: 'Open tender', status: 'Issued' }, null);
    const testNo = `${PREFIX}-AT1`;
    await approved('acceptance_tests', { test_no: testNo, result: 'Fail' });
    await approved('acceptance_tests', { test_no: `${PREFIX}-AT2`, result: 'Pass' });
    const claimRef = `${PREFIX}-CL1`;
    await approved('warranty_dlp', { claim_status: 'Raised', claim_ref: claimRef, claim_date: '2026-12-25' });
    await approved('warranty_dlp', { claim_status: 'None', claim_ref: `${PREFIX}-CL2` });
    const acctCode = `${PREFIX}-EVM`.toUpperCase().slice(0, 40);
    await db.query(
      `INSERT INTO pmo_evm_control_accounts (code, name_en, budget_at_completion, created_by, updated_by)
       VALUES ($1, 'Register effects EVM', 1000, $2, $2) ON CONFLICT (code) WHERE removed_at IS NULL DO NOTHING`,
      [acctCode, admin.user.id]);
    await db.query(`UPDATE settings SET value = value || '{"enabled": true}'::jsonb WHERE key = 'pmo.evm.control_accounts'`);
    await approved('site_daily_reports', { report_date: '2026-12-25', work_done: 'x', task_code: acctCode, actual_progress: 40 });

    // OFF by default: occurrences queued, no target created yet.
    expect(await count(`SELECT count(*)::int AS n FROM pmo_contracts WHERE contract_ref = $1`, [`TND-${tenderNo}`])).toBe(0);
    expect(await count(`SELECT count(*)::int AS n FROM automation_event_outbox WHERE source = 'register_effect' AND status = 'pending' AND subject ->> 'effect' IN ('tenders_contract','acceptance_snag','warranty_cwo','daily_evm')`, [])).toBeGreaterThanOrEqual(4);

    await enableAndDrain();

    expect(await count(`SELECT count(*)::int AS n FROM pmo_contracts WHERE contract_ref = $1 AND state = 'draft'`, [`TND-${tenderNo}`])).toBe(1);
    expect(await count(`SELECT count(*)::int AS n FROM pmo_contracts WHERE contract_ref = $1`, [`TND-${PREFIX}-T2`])).toBe(0);
    expect(await count(`SELECT count(*)::int AS n FROM register_records WHERE register_key = 'quality' AND record_type = 'snag' AND data ->> 'code' = $1 AND state = 'entry' AND source = 'automation'`, [`SNAG-${testNo}`])).toBe(1);
    expect(await count(`SELECT count(*)::int AS n FROM register_records WHERE register_key = 'quality' AND data ->> 'code' = $1`, [`SNAG-${PREFIX}-AT2`])).toBe(0);
    expect(await count(`SELECT count(*)::int AS n FROM register_records WHERE register_key = 'corrective_work_orders' AND data ->> 'source_claim_ref' = $1 AND state = 'entry'`, [claimRef])).toBe(1);
    expect(await count(`SELECT count(*)::int AS n FROM register_records WHERE register_key = 'corrective_work_orders' AND data ->> 'source_claim_ref' = $1`, [`${PREFIX}-CL2`])).toBe(0);
    const evm = (await db.query(
      `SELECT p.earned_value::float AS ev FROM pmo_evm_periods p JOIN pmo_evm_control_accounts a ON a.id = p.control_account_id
        WHERE a.code = $1 AND p.period_label = '2026-12-25' AND p.removed_at IS NULL`, [acctCode])).rows;
    expect(evm).toHaveLength(1);
    expect(evm[0].ev).toBe(400);

    // Idempotent: a second drain creates no second target.
    await enableAndDrain();
    expect(await count(`SELECT count(*)::int AS n FROM pmo_contracts WHERE contract_ref = $1`, [`TND-${tenderNo}`])).toBe(1);
    expect(await count(`SELECT count(*)::int AS n FROM register_records WHERE register_key = 'quality' AND data ->> 'code' = $1`, [`SNAG-${testNo}`])).toBe(1);
    expect(await count(`SELECT count(*)::int AS n FROM register_records WHERE register_key = 'corrective_work_orders' AND data ->> 'source_claim_ref' = $1`, [claimRef])).toBe(1);
  });
});
