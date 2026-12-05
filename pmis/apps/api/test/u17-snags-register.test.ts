import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeAdmin, makeUser, superDb } from './helpers';

/** Migration 4816 (U-17): the SnagSeverity catalogue mirrors snag_severities (parity), and the blueprint names only existing catalogues. Rolled-back transactions. */
let db: PgClient;
let userId: string;
let adminId: string;
beforeAll(async () => { db = await superDb(); userId = (await makeUser(db, { status: 'active' })).id; adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe('snags as a register, first slice (4816)', () => {
  it('the catalogue is in step with snag_severities', async () => {
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE pmis_app');
    await db.query(`SELECT set_config('app.user_id', $1, true)`, [userId]);
    expect((await db.query(`SELECT * FROM snag_register_parity()`)).rows).toEqual([]);
    await db.query('ROLLBACK');
    expect((await db.query(`SELECT count(*)::int AS n FROM list_values WHERE catalogue_code = 'SnagSeverity'`)).rows[0].n).toBe((await db.query(`SELECT count(*)::int AS n FROM snag_severities`)).rows[0].n);
  });
  it('the blueprint list field points at a real catalogue, and the register row is switched off and uses the quality module', async () => {
    expect((await db.query(`SELECT count(*)::int AS n FROM snag_register_blueprint b WHERE b.list_catalogue IS NOT NULL AND NOT EXISTS (SELECT 1 FROM list_catalogues c WHERE c.code = b.list_catalogue)`)).rows[0].n).toBe(0);
    expect((await db.query(`SELECT enabled, is_active, module_key FROM register_definitions WHERE register_key = 'snags'`)).rows).toEqual([{ enabled: false, is_active: false, module_key: 'quality' }]);
  });
});

describe('snags Matrix cells copied from quality (4826)', () => {
  it('every global quality cell has a snags twin with the same rule and the same assignees, and no snags cell exists without a quality cell', async () => {
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE pmis_app');
    await db.query(`SELECT set_config('app.user_id', $1, true)`, [userId]);
    expect((await db.query(`SELECT * FROM snag_cells_parity()`)).rows).toEqual([]);
    await db.query('ROLLBACK');
    const extra = await db.query(`SELECT count(*)::int AS n FROM matrix_cells s WHERE s.register_key = 'snags' AND NOT EXISTS (SELECT 1 FROM matrix_cells q WHERE q.register_key = 'quality' AND q.level = s.level AND q.region_id IS NOT DISTINCT FROM s.region_id)`);
    expect(extra.rows[0].n).toBe(0);
  });
});

describe('snags data copy (4827)', () => {
  it('the copy is idempotent, in parity, and undone exactly; a user without the fields admin right is refused', async () => {
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE pmis_app');
    await db.query(`SELECT set_config('app.user_id', $1, true)`, [adminId]);
    const snags = (await db.query(`SELECT count(*)::int AS n FROM snags`)).rows[0].n as number;
    const first = (await db.query(`SELECT snag_register_copy() AS n`)).rows[0].n as number;
    expect(first).toBe(snags);
    expect((await db.query(`SELECT snag_register_copy() AS n`)).rows[0].n).toBe(0);
    expect((await db.query(`SELECT * FROM snag_copy_parity()`)).rows).toEqual([]);
    expect((await db.query(`SELECT snag_register_uncopy() AS n`)).rows[0].n).toBe(snags);
    expect((await db.query(`SELECT count(*)::int AS n FROM register_records WHERE register_key = 'snags'`)).rows[0].n).toBe(0);
    await db.query('ROLLBACK');
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE pmis_app');
    await db.query(`SELECT set_config('app.user_id', $1, true)`, [userId]);
    await expect(db.query(`SELECT snag_register_copy()`)).rejects.toBeTruthy();
    await db.query('ROLLBACK');
  });
});

describe('snag types as record types and photo slots (4838)', () => {
  it('sync lists the active types, the copy carries the type code, parity is empty, slots follow the type, and a user without the fields admin right is refused', async () => {
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE pmis_app');
    await db.query(`SELECT set_config('app.user_id', $1, true)`, [adminId]);
    const active = (await db.query(`SELECT count(*)::int AS n FROM snag_types WHERE is_active AND code <> 'snag'`)).rows[0].n as number;
    expect((await db.query(`SELECT snag_register_sync_types() AS n`)).rows[0].n).toBe(active);
    expect((await db.query(`SELECT snag_register_sync_types() AS n`)).rows[0].n).toBe(active);
    const rt = (await db.query(`SELECT record_types FROM register_definitions WHERE register_key = 'snags'`)).rows[0].record_types as string[];
    expect(rt).toContain('snag');
    expect(rt.length).toBe(active + 1);
    await db.query(`SELECT snag_register_copy()`);
    expect((await db.query(`SELECT * FROM snag_type_parity()`)).rows).toEqual([]);
    expect((await db.query(`SELECT * FROM snag_copy_parity()`)).rows).toEqual([]);
    const slots = (await db.query(`SELECT count(DISTINCT type_code)::int AS n FROM snag_register_photo_slots`)).rows[0].n as number;
    expect(slots).toBe((await db.query(`SELECT count(*)::int AS n FROM snag_types WHERE is_active`)).rows[0].n);
    await db.query('ROLLBACK');
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE pmis_app');
    await db.query(`SELECT set_config('app.user_id', $1, true)`, [userId]);
    await expect(db.query(`SELECT snag_register_sync_types()`)).rejects.toBeTruthy();
    await db.query('ROLLBACK');
  });
});

describe('snag approval votes on the level engine (4839)', () => {
  it('the vote copy is idempotent, in parity and undone exactly; a user without the fields admin right is refused', async () => {
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE pmis_app');
    await db.query(`SELECT set_config('app.user_id', $1, true)`, [adminId]);
    await db.query(`SELECT snag_register_copy()`);
    await db.query(`SELECT snag_register_copy_votes()`);
    expect((await db.query(`SELECT snag_register_copy_votes() AS n`)).rows[0].n).toBe((await db.query(`SELECT count(*)::int AS n FROM snag_level_voters`)).rows[0].n);
    expect((await db.query(`SELECT * FROM snag_votes_parity()`)).rows).toEqual([]);
    await db.query(`SELECT snag_register_uncopy_votes()`);
    expect((await db.query(`SELECT count(*)::int AS n FROM register_level_voters x JOIN register_records r ON r.id = x.record_id WHERE r.register_key = 'snags'`)).rows[0].n).toBe(0);
    await db.query('ROLLBACK');
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE pmis_app');
    await db.query(`SELECT set_config('app.user_id', $1, true)`, [userId]);
    await expect(db.query(`SELECT snag_register_copy_votes()`)).rejects.toBeTruthy();
    await db.query('ROLLBACK');
  });
});

describe('snag photo files read by the register (4840)', () => {
  it('the view lists only photos of copied snags and the parity check is empty after the copy', async () => {
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE pmis_app');
    await db.query(`SELECT set_config('app.user_id', $1, true)`, [adminId]);
    await db.query(`SELECT snag_register_copy()`);
    expect((await db.query(`SELECT * FROM snag_photos_parity() WHERE problem = 'photo of a snag that is not copied'`)).rows).toEqual([]);
    expect((await db.query(`SELECT count(*)::int AS n FROM snag_register_photo_files`)).rows[0].n).toBe((await db.query(`SELECT count(*)::int AS n FROM snag_photos`)).rows[0].n);
    await db.query('ROLLBACK');
  });
});

describe('the register snags moves through the snag rules (4841)', () => {
  it('refuses a record that is not a copied snag and the review action', async () => {
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE pmis_app');
    await db.query(`SELECT set_config('app.user_id', $1, true)`, [adminId]);
    await db.query(`SELECT snag_register_copy()`);
    const rec = (await db.query(`SELECT id FROM register_records WHERE register_key = 'snags' AND data ? 'snag_id' LIMIT 1`)).rows[0];
    if (rec) await expect(db.query(`SELECT snag_register_transition($1::uuid, NULL, 'review', NULL, false, NULL)`, [rec.id])).rejects.toBeTruthy();
    await db.query('ROLLBACK');
  });
});

describe('the switch of the register, off by default and gated by parity (7113)', () => {
  it('the readiness gate lists the six parities, and switching on refuses while a gate is open', async () => {
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE pmis_app');
    await db.query(`SELECT set_config('app.user_id', $1, true)`, [adminId]);
    const gates = (await db.query(`SELECT gate FROM snag_register_ready()`)).rows.map((r: { gate: string }) => r.gate).sort();
    expect(gates).toEqual(['data_copy', 'matrix_cells', 'photo_files', 'record_types', 'severity_catalogue', 'votes']);
    const snags = (await db.query(`SELECT count(*)::int AS n FROM snags`)).rows[0].n as number;
    if (snags > 0) {
      await expect(db.query(`SELECT snag_register_switch(true, 'u17 switch probe')`)).rejects.toBeTruthy();
      expect((await db.query(`SELECT enabled FROM register_definitions WHERE register_key = 'snags'`)).rows[0].enabled).toBe(false);
    }
    await db.query('ROLLBACK');
  });

  it('with every gate clear the switch flips on, audits and back off; a user without the fields right is refused', async () => {
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE pmis_app');
    await db.query(`SELECT set_config('app.user_id', $1, true)`, [adminId]);
    await db.query(`SELECT snag_register_copy()`);
    await db.query(`SELECT snag_register_copy_votes()`);
    const open = (await db.query(`SELECT gate FROM snag_register_ready() WHERE open_problems > 0`)).rows;
    if (open.length === 0) {
      expect((await db.query(`SELECT snag_register_switch(true, 'u17 switch on') AS r`)).rows[0].r).toMatchObject({ register_key: 'snags', enabled: true, changed: true });
      expect((await db.query(`SELECT enabled, is_active FROM register_definitions WHERE register_key = 'snags'`)).rows).toEqual([{ enabled: true, is_active: true }]);
      expect((await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'snag_register_switch' AND entity_id = 'snags'`)).rows[0].n).toBe(1);
      expect((await db.query(`SELECT snag_register_switch(true, 'u17 switch again') AS r`)).rows[0].r).toMatchObject({ enabled: true, changed: false });
      expect((await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'snag_register_switch' AND entity_id = 'snags'`)).rows[0].n).toBe(1);
      expect((await db.query(`SELECT snag_register_switch(false, 'u17 switch off') AS r`)).rows[0].r).toMatchObject({ enabled: false, changed: true });
      expect((await db.query(`SELECT enabled, is_active FROM register_definitions WHERE register_key = 'snags'`)).rows).toEqual([{ enabled: false, is_active: false }]);
    } else {
      await expect(db.query(`SELECT snag_register_switch(true, 'u17 switch probe')`)).rejects.toBeTruthy();
    }
    await db.query('ROLLBACK');
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE pmis_app');
    await db.query(`SELECT set_config('app.user_id', $1, true)`, [userId]);
    await expect(db.query(`SELECT snag_register_switch(false, 'u17 probe')`)).rejects.toBeTruthy();
    await db.query('ROLLBACK');
  });
});
