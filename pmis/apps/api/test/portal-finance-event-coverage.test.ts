import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/**
 * Items 256-259 (migration 999696): RFI/submittal exist as registers of
 * the existing register engine, the portal IPC/RFI/submittal doors exist,
 * the payment-block guard lives at the database door (every write path,
 * bulk import included), and the event-coverage registry carries the
 * seven units it missed with their triggers installed.
 */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => { await db.end(); await app.close(); });

describe('portal IPC/RFI/submittal, payment guard, event coverage (999696)', () => {
  it('RFI and submittal are registers of the existing engine, off-switches intact', async () => {
    const regs = (await db.query(
      `SELECT register_key, module_key, approval_levels, enabled FROM register_definitions
        WHERE register_key IN ('rfi', 'submittal') ORDER BY register_key`)).rows;
    expect(regs).toEqual([
      { register_key: 'rfi', module_key: 'contractors', approval_levels: 2, enabled: true },
      { register_key: 'submittal', module_key: 'contractors', approval_levels: 2, enabled: true },
    ]);
    const fields = (await db.query(
      `SELECT register_key, count(*)::int AS n FROM register_fields
        WHERE register_key IN ('rfi', 'submittal') GROUP BY 1 ORDER BY 1`)).rows;
    expect(fields).toEqual([
      { register_key: 'rfi', n: 8 },
      { register_key: 'submittal', n: 8 },
    ]);
    const cfg = (await db.query(
      `SELECT value FROM settings WHERE key = 'contractors_portal'`)).rows[0]?.value;
    // Activation only: the three switches ship OFF unless an admin turned
    // them on; this test never flips them.
    expect(typeof cfg?.ipc_enabled).toBe('boolean');
    expect(typeof cfg?.rfi_enabled).toBe('boolean');
    expect(typeof cfg?.submittal_enabled).toBe('boolean');
  });

  it('the portal doors and the database payment guard exist', async () => {
    const fns = (await db.query(
      `SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace
        AND proname IN ('portal_register_items', 'portal_register_submit',
                        'finance_payment_block_flags', 'finance_payment_block_guard')
        ORDER BY 1`)).rows.map((r: { proname: string }) => r.proname);
    expect(fns).toEqual([
      'finance_payment_block_flags', 'finance_payment_block_guard',
      'portal_register_items', 'portal_register_submit',
    ]);
    const trig = (await db.query(
      `SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.register_records'::regclass
        AND tgname = 'b_finance_payment_block_guard' AND NOT tgisinternal`)).rows;
    expect(trig).toHaveLength(1);
  });

  it('the seven missing core units are covered with triggers installed', async () => {
    const units = (await db.query(
      `SELECT unit, table_name FROM automation_event_coverage_registry
        WHERE unit IN ('sites', 'warehouse', 'snags', 'contractors_portal',
                       'wbs', 'field_forms', 'assignments')
        ORDER BY sort_order`)).rows;
    expect(units).toEqual([
      { unit: 'sites', table_name: 'sites' },
      { unit: 'warehouse', table_name: 'wh_movements' },
      { unit: 'snags', table_name: 'snags' },
      { unit: 'contractors_portal', table_name: 'external_portal_members' },
      { unit: 'wbs', table_name: 'pmo_wbs_nodes' },
      { unit: 'field_forms', table_name: 'field_form_submissions' },
      { unit: 'assignments', table_name: 'user_role_assignments' },
    ]);
    const triggers = (await db.query(
      `SELECT c.relname AS table_name FROM pg_trigger tr JOIN pg_class c ON c.oid = tr.tgrelid
        WHERE tr.tgname = 'automation_event_coverage_emit' AND NOT tr.tgisinternal
          AND c.relname IN ('sites', 'wh_movements', 'snags', 'external_portal_members',
                            'pmo_wbs_nodes', 'field_form_submissions', 'user_role_assignments')
        ORDER BY 1`)).rows.map((r: { table_name: string }) => r.table_name);
    expect(triggers).toEqual([
      'external_portal_members', 'field_form_submissions', 'pmo_wbs_nodes',
      'sites', 'snags', 'user_role_assignments', 'wh_movements',
    ]);
  });
});
