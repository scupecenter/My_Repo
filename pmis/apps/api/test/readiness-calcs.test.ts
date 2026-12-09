import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';
import { makeSite, makeTask } from './wf-helpers';

/**
 * Migration 5135 (RG-RDY): the calculated columns of Readiness & Handover - Open Controls (D), Ops Acceptance Valid Date (L),
 * HOTO Package Valid Date (O), Closure Ready (T) and Final Closure (U) - computed on read by readiness_calcs(), never stored.
 * Records are inserted as the database owner; the reader runs as an admin. Follows the shape of readiness-controls.test.ts (5133).
 */
let db: PgClient;
let adminId: string;
beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

const rec = async (siteId: string, data: Record<string, unknown>, state = 'approved'): Promise<string> =>
  (await db.query(
    `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, state, is_current, data)
     VALUES (gen_random_uuid(), 1, 'readiness_handover', $1, 7, $2, true, $3::jsonb) RETURNING id`,
    [siteId, state, JSON.stringify(data)],
  )).rows[0].id as string;

const calcs = async (id: string): Promise<{
  open_controls: string;
  ops_acceptance_valid_date: string | null;
  hoto_package_valid_date: string | null;
  closure_ready: 'Yes' | 'No';
  final_closure: string | null;
}> => {
  await beginAs(db, adminId);
  return (await db.query('SELECT public.readiness_calcs(ARRAY[$1::uuid]) -> $1 AS j', [id])).rows[0].j;
};

const closedQuality = async (siteId: string, data: Record<string, unknown>, recordType: string | null, state = 'approved') =>
  db.query(
    `INSERT INTO register_records (entity_id, version_no, register_key, record_type, site_id, region_id, state, is_current, data)
     VALUES (gen_random_uuid(), 1, 'quality', $2, $1, 7, $3, true, $4::jsonb)`,
    [siteId, recordType, state, JSON.stringify(data)],
  );

describe('readiness_calcs (5135)', () => {
  it('computes L only when the checklist is done (or N/A with reason and approver), accepted by, in the window', async () => {
    const s1 = await makeSite(db, 7);
    const a = await rec(s1.id, { om_checklist: 'Done', om_accepted_by: 'Ops Lead', om_acceptance_date: '2026-11-02' });
    expect((await calcs(a)).ops_acceptance_valid_date).toBe('2026-11-02');
    const b = await rec(s1.id, { om_checklist: 'N/A', na_reason: 'No OM scope', na_approved_by: adminId, om_accepted_by: 'Ops Lead', om_acceptance_date: '2026-11-03' });
    expect((await calcs(b)).ops_acceptance_valid_date).toBe('2026-11-03');
    const c = await rec(s1.id, { om_checklist: 'N/A', na_reason: 'No OM scope', om_accepted_by: 'Ops Lead', om_acceptance_date: '2026-11-03' });
    expect((await calcs(c)).ops_acceptance_valid_date).toBeNull();
    const dd = await rec(s1.id, { om_checklist: 'Done', om_acceptance_date: '2026-11-02' });
    expect((await calcs(dd)).ops_acceptance_valid_date).toBeNull();
    const e = await rec(s1.id, { om_checklist: 'Done', om_accepted_by: 'Ops Lead', om_acceptance_date: '2019-05-01' });
    expect((await calcs(e)).ops_acceptance_valid_date).toBeNull();
  });

  it('computes O as the later of M and N, both in the window, and blank otherwise', async () => {
    const s2 = await makeSite(db, 7);
    const a = await rec(s2.id, { hoto_package_actual_date: '2026-10-01', access_keys_handover_date: '2026-09-15' });
    expect((await calcs(a)).hoto_package_valid_date).toBe('2026-10-01');
    const b = await rec(s2.id, { hoto_package_actual_date: '2026-09-15', access_keys_handover_date: '2026-10-01' });
    expect((await calcs(b)).hoto_package_valid_date).toBe('2026-10-01');
    const c = await rec(s2.id, { hoto_package_actual_date: '2026-10-01' });
    expect((await calcs(c)).hoto_package_valid_date).toBeNull();
    const dd = await rec(s2.id, { hoto_package_actual_date: '2036-01-01', access_keys_handover_date: '2026-10-01' });
    expect((await calcs(dd)).hoto_package_valid_date).toBeNull();
  });

  it('lists the missing controls in open_controls and answers T and U', async () => {
    const s3 = await makeSite(db, 7);
    const empty = await rec(s3.id, {});
    const jc = await calcs(empty);
    expect(jc.open_controls).toContain('Commissioning Power Safe Date');
    expect(jc.open_controls).toContain('Uplink Ready Date');
    expect(jc.open_controls).toContain('Ops Acceptance');
    expect(jc.open_controls).toContain('HOTO Package Actual');
    expect(jc.open_controls).toContain('Obligations Closure Date');
    expect(jc.open_controls).toContain('Closure Approval Date');
    expect(jc.closure_ready).toBe('No');
    expect(jc.final_closure).toBeNull();

    const full = await rec(s3.id, {
      commissioning_power_safe_date: '2026-09-01',
      uplink_ready_date: '2026-09-02',
      om_checklist: 'Done', om_accepted_by: 'Ops Lead', om_acceptance_date: '2026-09-03',
      access_keys_handover_date: '2026-09-04', hoto_package_actual_date: '2026-09-05',
      obligations_closure_date: '2026-09-06', closure_approved_by: adminId, closure_approval_date: '2026-09-07',
    });
    const jf = await calcs(full);
    expect(jf.open_controls).toBe('');
    expect(jf.ops_acceptance_valid_date).toBe('2026-09-03');
    expect(jf.hoto_package_valid_date).toBe('2026-09-05');
    expect(jf.closure_ready).toBe('Yes');
    expect(jf.final_closure).toBe('2026-09-07');
  });

  it('an open blocking Quality record makes T No and appears in open_controls; closed, N/A, minor or voided records do not', async () => {
    const s4 = await makeSite(db, 7);
    const base = {
      commissioning_power_safe_date: '2026-09-01', uplink_ready_date: '2026-09-02',
      om_checklist: 'Done', om_accepted_by: 'Ops Lead', om_acceptance_date: '2026-09-03',
      access_keys_handover_date: '2026-09-04', hoto_package_actual_date: '2026-09-05',
      obligations_closure_date: '2026-09-06', closure_approved_by: adminId, closure_approval_date: '2026-09-07',
    };
    const r = await rec(s4.id, base);
    expect((await calcs(r)).closure_ready).toBe('Yes');
    await closedQuality(s4.id, { severity: 'Major' }, 'snag');
    const jb = await calcs(r);
    expect(jb.closure_ready).toBe('No');
    expect(jb.final_closure).toBeNull();
    expect(jb.open_controls).toContain('Blocking quality record open');
    await db.query(`UPDATE register_records SET data = data || '{"closed_date":"2026-09-08"}'::jsonb WHERE register_key = 'quality' AND site_id = $1`, [s4.id]);
    expect((await calcs(r)).closure_ready).toBe('Yes');
    await closedQuality(s4.id, { severity: 'Minor' }, 'snag');
    expect((await calcs(r)).closure_ready).toBe('Yes');
    await closedQuality(s4.id, {}, 'snag', 'voided');
    expect((await calcs(r)).closure_ready).toBe('Yes');
  });

  it('an unfinished CW FAC or TE FAC task makes T No; done tasks leave it Yes', async () => {
    const s5 = await makeSite(db, 7);
    const r = await rec(s5.id, {
      commissioning_power_safe_date: '2026-09-01', uplink_ready_date: '2026-09-02',
      om_checklist: 'Done', om_accepted_by: 'Ops Lead', om_acceptance_date: '2026-09-03',
      access_keys_handover_date: '2026-09-04', hoto_package_actual_date: '2026-09-05',
      obligations_closure_date: '2026-09-06', closure_approved_by: adminId, closure_approval_date: '2026-09-07',
    });
    await makeTask(db, s5, 'B15', 'open');
    expect((await calcs(r)).closure_ready).toBe('No');
    expect((await calcs(r)).open_controls).toContain('CW FAC task incomplete');
    await db.query(`UPDATE task_instances SET state = 'approved', actual_date = '2026-09-05' WHERE site_id = $1`, [s5.id]);
    expect((await calcs(r)).closure_ready).toBe('Yes');
    await makeTask(db, s5, 'D18', 'open');
    expect((await calcs(r)).closure_ready).toBe('No');
    await db.query(`UPDATE task_instances SET state = 'na', is_na = true WHERE site_id = $1 AND state = 'open'`, [s5.id]);
    expect((await calcs(r)).closure_ready).toBe('Yes');
  });

  it('a change control in flight is listed in open_controls but does not change T', async () => {
    const s6 = await makeSite(db, 7);
    const r = await rec(s6.id, {
      commissioning_power_safe_date: '2026-09-01', uplink_ready_date: '2026-09-02',
      om_checklist: 'Done', om_accepted_by: 'Ops Lead', om_acceptance_date: '2026-09-03',
      access_keys_handover_date: '2026-09-04', hoto_package_actual_date: '2026-09-05',
      obligations_closure_date: '2026-09-06', closure_approved_by: adminId, closure_approval_date: '2026-09-07',
    });
    await db.query(
      `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, state, is_current, data)
       VALUES (gen_random_uuid(), 1, 'change_control', $1, 7, 'entry', true, '{}'::jsonb)`,
      [s6.id],
    );
    const j = await calcs(r);
    expect(j.open_controls).toContain('Change control in flight');
    expect(j.closure_ready).toBe('Yes');
  });

  it('ignores records of other registers and answers nothing for them', async () => {
    const s7 = await makeSite(db, 7);
    const other = (await db.query(
      `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, state, is_current, data)
       VALUES (gen_random_uuid(), 1, 'issues', $1, 7, 'entry', true, '{}'::jsonb) RETURNING id`,
      [s7.id],
    )).rows[0].id as string;
    await beginAs(db, adminId);
    const j = (await db.query('SELECT public.readiness_calcs(ARRAY[$1::uuid]) AS j', [other])).rows[0].j;
    expect(j[other]).toBeUndefined();
  });

  it('the readiness_calcs door refuses a session with no signed-in actor', async () => {
    const bare = await superDb();
    try {
      await expect(bare.query("SELECT public.readiness_calcs(ARRAY[gen_random_uuid()])")).rejects.toThrow(/no signed-in actor/);
    } finally {
      await bare.end();
    }
  });
});
