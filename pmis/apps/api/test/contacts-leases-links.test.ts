import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** R3-C / migration 3720: contacts and leases tied together by declared links, and the rent terms of a lease. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

const link = async (register: string, field: string) =>
  (await db.query(`SELECT target_register, same_site, enforce, label_fields FROM register_links WHERE register_key = $1 AND field_code = $2`, [register, field])).rows[0];

describe('contacts and leases links (R3-C)', () => {
  it('points the lease Stakeholder at Site Contacts, with the check off', async () => {
    expect(await link('site_leases', 'stakeholder_id')).toMatchObject({ target_register: 'site_contacts', same_site: false, enforce: false, label_fields: ['contact_name', 'contact_role'] });
  });

  it('declares the owner contact links of Acquisition and Rf_design and the lease link of Acquisition', async () => {
    expect(await link('acquisition', 'owner_contact_record_id')).toMatchObject({ target_register: 'site_contacts', same_site: true, enforce: false });
    expect(await link('rf_design', 'site_owner_contact_record_id')).toMatchObject({ target_register: 'site_contacts', same_site: true, enforce: false });
    expect(await link('acquisition', 'lease_record_id')).toMatchObject({ target_register: 'site_leases', same_site: true, enforce: false });
  });

  it('keeps the site_contacts record links and the 1088 company-contact pickers', async () => {
    for (const f of ['acquisition_record_id', 'permit_record_id', 'gecol_record_id', 'hlc_record_id']) expect(await link('site_contacts', f)).toBeTruthy();
    const old = await db.query(`SELECT count(*)::int AS n FROM register_table_links WHERE (register_key, field_code) IN (('acquisition', 'owner_contact_id'), ('rf_design', 'site_owner_contact_id')) AND is_active`);
    expect(old.rows[0].n).toBe(2);
  });

  it('gives a lease rent amount, a rent frequency list and a yearly escalation, all optional', async () => {
    const f = await db.query(`SELECT code, required, list_catalogue, options FROM register_fields WHERE register_key = 'site_leases' AND code IN ('rent_amount', 'rent_frequency', 'escalation_pct') ORDER BY code`);
    expect(f.rows.map((r) => r.code)).toEqual(['escalation_pct', 'rent_amount', 'rent_frequency']);
    for (const r of f.rows) expect(r.required).toBe(false);
    expect(f.rows.find((r) => r.code === 'rent_frequency').list_catalogue).toBe('RentFrequency');
    const vals = await db.query(`SELECT count(*)::int AS n FROM list_values WHERE catalogue_code = 'RentFrequency'`);
    expect(vals.rows[0].n).toBe(5);
  });

  it('has the six new fields', async () => {
    const before = (await db.query(`SELECT count(*)::int AS n FROM register_fields WHERE code IN ('rent_amount', 'rent_frequency', 'escalation_pct', 'lease_record_id', 'owner_contact_record_id', 'site_owner_contact_record_id')`)).rows[0].n;
    expect(before).toBe(6);
  });
});
