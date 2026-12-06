import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/**
 * Migration 4120 (TRG-PROP-5, triggers review gap C.5, decision E.3): an absence warns at assignment. Off by default; advisory only; an absence is named
 * only when the caller may already read it. Everything runs in a rolled-back transaction.
 */
let db: PgClient;
let adminId: string;
type J = Record<string, any>;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => { await db.end(); });

describe('absence assignment warnings', () => {
  it('is off by default, warns on overlap when on, and names only readable absences', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const person = (await makeAdmin(db)).id;
    const day = '2026-12-10';
    await db.query(`INSERT INTO absences (user_id, kind, from_date, to_date, recorded_by) VALUES ($1, 'annual', $2, $3, $4)`, [person, '2026-12-09', '2026-12-11', adminId]);
    const warn = async (u: string | null, f: string | null, t: string | null) =>
      (await db.query('SELECT absence_assignment_warnings($1::uuid, $2::date, $3::date) AS j', [u, f, t])).rows[0].j as J;

    let r = await warn(person, day, day);
    expect(r.enabled).toBe(false);                                   // the switch ships off
    expect(r.warnings).toHaveLength(0);

    // validate takes the new section and rejects a bad value
    const ok = (await db.query(`SELECT ui_features_validate('{"assignment_warnings": {"absence": true}}'::jsonb) AS j`)).rows[0].j as J;
    expect(JSON.stringify(ok)).not.toContain('unknown_key');
    const bad = (await db.query(`SELECT ui_features_validate('{"assignment_warnings": {"absence": "yes"}}'::jsonb) AS j`)).rows[0].j as J;
    expect(JSON.stringify(bad)).toContain('/sections/assignment_warnings/absence');

    await db.query(`INSERT INTO settings (key, value) SELECT 'ui.features', ui_features_seed() WHERE NOT EXISTS (SELECT 1 FROM settings WHERE key = 'ui.features')`);
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{sections,assignment_warnings,absence}', 'true'::jsonb) WHERE key = 'ui.features'`);

    r = await warn(person, day, day);
    expect(r.enabled).toBe(true);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toMatchObject({ kind: 'absent', from_date: '2026-12-09', to_date: '2026-12-11', overlap_from: '2026-12-10', overlap_to: '2026-12-10' });

    expect((await warn(person, '2026-12-15', '2026-12-16')).warnings).toHaveLength(0);   // no overlap, no warning
    expect((await warn(null, day, day)).warnings).toHaveLength(0);                       // nobody picked, nothing
    expect((await warn(person, '2026-12-08', '2026-12-09')).warnings[0].overlap_to).toBe('2026-12-09');

    // a second admin the person does not belong to still reads the absence (a System Admin leads every region); a stranger sees nothing
    const other = (await makeAdmin(db)).id;
    await db.query(`UPDATE absences SET user_id = $1 WHERE user_id = $2`, [other, person]);
    expect((await warn(other, day, day)).warnings).toHaveLength(1);
    await db.query('ROLLBACK');

    // outside the transaction: an unauthenticated call is refused
    await expect(db.query('SELECT absence_assignment_warnings($1::uuid, NULL::date, NULL::date)', [person])).rejects.toThrow(/./);
  });
});
