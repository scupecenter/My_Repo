import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DUPLICATE_WARNED_FIELDS } from '../src/registers/duplicate-numbers';
import { superDb } from './helpers';

/**
 * Migration 7610 (registers 4-8 fields completion): the field seeds the P1 rounds left out — as-built serials, the car booking
 * site picker, contractor licence/capacity and the contract scope list, advance FX/ageing, the quality typed link, RF per-sector
 * values and risk appetite — plus the parts already on main (affected sites picker 1087, deliverables task/gate table links 1089,
 * car vehicle link 1088, procurement duplicate-number warning). Read-only: nothing is written.
 */
let db: PgClient;

beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const field = async (registerKey: string, code: string) => {
  const r = await db.query(
    'SELECT field_type, required, derived, options FROM register_fields WHERE register_key = $1 AND code = $2',
    [registerKey, code]);
  return r.rows[0] as { field_type: string; required: boolean; derived: boolean; options: unknown } | undefined;
};

describe('registers 4-8 fields (migration 7610)', () => {
  it('seeds the as-built serials, car site picker, quality link and RF per-sector fields, all optional', async () => {
    expect(await field('as_built', 'installed_serials')).toMatchObject({ field_type: 'long_text', required: false, derived: false });
    expect(await field('as_built', 'serials_count')).toMatchObject({ field_type: 'number', required: false });
    expect(await field('as_built', 'serials_verified')).toMatchObject({ field_type: 'yes_no', required: false });
    expect(await field('car_dispatcher', 'booking_site_id')).toMatchObject({ field_type: 'site', required: false });
    expect(await field('quality', 'linked_register')).toMatchObject({ field_type: 'list', required: false });
    expect(await field('quality', 'linked_record_id')).toMatchObject({ field_type: 'text', required: false });
    for (const code of ['per_sector_azimuths', 'per_sector_tilts', 'per_sector_heights']) {
      expect(await field('rf_design', code)).toMatchObject({ field_type: 'long_text', required: false });
    }
  });

  it('seeds contractor licence/capacity and the contract scope list from the scope catalogue', async () => {
    expect(await field('contractors', 'licence_no')).toMatchObject({ field_type: 'text', required: false });
    expect(await field('contractors', 'licence_issue_date')).toMatchObject({ field_type: 'date', required: false });
    expect(await field('contractors', 'licence_expiry')).toMatchObject({ field_type: 'date', required: false });
    expect(await field('contractors', 'licence_file')).toMatchObject({ field_type: 'file', required: false });
    for (const code of ['crew_capacity', 'equipment_capacity', 'monthly_capacity']) {
      expect(await field('contractors', code)).toMatchObject({ field_type: 'number', required: false });
    }
    const scopes = await field('contractors', 'contract_scope_list');
    expect(scopes).toMatchObject({ field_type: 'list', required: false });
    const catalogue = await db.query('SELECT scope FROM team_scope_match_scopes ORDER BY scope');
    expect(scopes?.options).toEqual(catalogue.rows.map((r: { scope: string }) => r.scope));
  });

  it('seeds advance FX/ageing and risk appetite', async () => {
    expect(await field('financial_advances', 'currency_code')).toMatchObject({ field_type: 'list', required: false, options: ['LYD', 'USD', 'EUR'] });
    expect(await field('financial_advances', 'exchange_rate')).toMatchObject({ field_type: 'number', required: false });
    expect(await field('financial_advances', 'amount_lyd')).toMatchObject({ field_type: 'number', required: false });
    expect(await field('financial_advances', 'settlement_due_date')).toMatchObject({ field_type: 'date', required: false });
    expect(await field('financial_advances', 'ageing_bucket')).toMatchObject({ field_type: 'list', required: false });
    expect(await field('risks', 'risk_appetite')).toMatchObject({ field_type: 'list', required: false });
    expect(await field('risks', 'appetite_threshold')).toMatchObject({ field_type: 'number', required: false });
    expect(await field('risks', 'appetite_owner')).toMatchObject({ field_type: 'user', required: false });
  });

  it('keeps the parts already on main: affected sites, deliverables links, car vehicle link, duplicate warning', async () => {
    expect(await field('risks', 'affected_site_list')).toMatchObject({ field_type: 'multi_site', required: false });
    const tableLinks = await db.query(
      `SELECT field_code, source_key FROM register_table_links
        WHERE register_key = 'deliverables' AND field_code IN ('task_code', 'gate_code') ORDER BY field_code`);
    expect(tableLinks.rows).toEqual([
      { field_code: 'gate_code', source_key: 'phase_gate' },
      { field_code: 'task_code', source_key: 'task_definition' },
    ]);
    const carLink = await db.query(
      `SELECT target_register, target_record_type FROM register_links
        WHERE register_key = 'car_dispatcher' AND field_code = 'vehicle_id'`);
    expect(carLink.rows).toEqual([{ target_register: 'car_dispatcher', target_record_type: 'vehicle' }]);
    expect(DUPLICATE_WARNED_FIELDS.procurement).toEqual(['pr_no', 'po_wo_no']);
  });
});
