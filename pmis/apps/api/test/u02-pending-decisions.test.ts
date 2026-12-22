import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';
import { regCell } from './reg-helpers';
import { addAssignment, makeSite, makeTask, newRole, setCell } from './wf-helpers';

/** Migration 4385 (U-02 step 1): pending_decisions reads each request table through that table's own door, so an administrator sees the open rows and a plain user sees none. */
let db: PgClient;
let adminId: string;
let userId: string;
let otherId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  userId = (await makeUser(db)).id;
  otherId = (await makeUser(db)).id;
});
afterAll(async () => { await db.end(); });

// Each test opens its own transaction and rolls it back; if an assertion throws first, roll back here so the
// seeded rows cannot collide with the next test's seed (email_change_one_pending) or abort its transaction.
afterEach(async () => { await db.query('ROLLBACK'); });

const seed = async (): Promise<void> => {
  await db.query(`INSERT INTO email_change_requests (user_id, old_email, new_email) VALUES ($1, 'old.u02@example.com', 'new.u02@example.com')`, [userId]);
  await db.query(`INSERT INTO access_requests (user_id, area, module_key, note) VALUES ($1, 'u02 area', 'sites', 'please')`, [otherId]);
  await db.query(`INSERT INTO access_requests (user_id, area, module_key, note, status, decided_at, decision_reason) VALUES ($1, 'u02 decided', 'sites', 'old', 'declined', now(), 'not approved')`, [otherId]);
};

describe('pending_decisions_work (4530)', () => {
  it('a plain user without the Approvals right gets no rows, and an administrator reads without error, only the four kinds', async () => {
    await db.query('BEGIN');
    await beginAs(db, userId);
    expect((await db.query(`SELECT 1 FROM pending_decisions_work(NULL, 200)`)).rows).toHaveLength(0);
    await beginAs(db, adminId);
    const kinds = (await db.query(`SELECT DISTINCT kind FROM pending_decisions_work(NULL, 200)`)).rows as { kind: string }[];
    expect(kinds.every((r) => ['task_approval', 'register_approval', 'import_intake', 'steering_committee'].includes(r.kind))).toBe(true);
    expect((await db.query(`SELECT 1 FROM pending_decisions_work(ARRAY['email_change'], 200)`)).rows).toHaveLength(0);
    await db.query('ROLLBACK');
  });

  it('lists the pending data intake names for a System Admin only, one row per name', async () => {
    await db.query('BEGIN');
    await db.query(`INSERT INTO intake_staged (batch, kind, value, value_norm, decision, status) VALUES ('u02-test', 'site', 'Zz Pending Name', 'zz pending name', 'none', 'pending')`);
    await beginAs(db, userId);
    expect((await db.query(`SELECT 1 FROM pending_decisions_work(ARRAY['import_intake'], 200)`)).rows).toHaveLength(0);
    await beginAs(db, adminId);
    const rows = (await db.query(`SELECT title, door FROM pending_decisions_work(ARRAY['import_intake'], 200) WHERE title LIKE '%Zz Pending Name%'`)).rows as { title: string; door: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]!.door).toBe('/admin/settings/mapping?tab=review');
    await db.query('ROLLBACK');
  });

  // Same read inside a transaction the test already opened around its matrix cell and rows, so a
  // parallel suite rewriting the shared (task, region, level) cell cannot replace the holders
  // between setup and assertion; the cell delete locks the row until rollback.
  const asTx = async (u: string): Promise<{ kind: string; ref: string; door: string }[]> => {
    await beginAs(db, u);
    return (await db.query(`SELECT kind, ref, door FROM pending_decisions_work(NULL, 200)`)).rows as { kind: string; ref: string; door: string }[];
  };

  it('a task at review shows for its reviewer only, with the Approvals door; not for an outsider, a region outside the right, or a task at entry', async () => {
    const reg = 3;
    const roleId = await newRole(db);
    const reviewer = await makeUser(db, { status: 'active' });
    const outsider = await makeUser(db, { status: 'active' });
    const wrongRegion = await makeUser(db, { status: 'active' });
    await addAssignment(db, reviewer.id, { roleId, regions: [reg], modules: ['sites', 'approvals'], level: 'approve' });
    await addAssignment(db, outsider.id, { roleId, regions: [reg], modules: ['sites', 'approvals'], level: 'approve' });
    await addAssignment(db, wrongRegion.id, { roleId, regions: [reg + 1], modules: ['sites', 'approvals'], level: 'approve' });
    await db.query('BEGIN');
    await setCell(db, 'A1', reg, 'review', { user: [reviewer.id, wrongRegion.id] });
    const site = await makeSite(db, reg, { prefix: 'PDW' });
    const waiting = await makeTask(db, site, 'A1', 'in_review');
    const entry = await makeTask(db, await makeSite(db, reg, { prefix: 'PDE' }), 'A1', 'entry');
    // A1 runs 2 live levels, so an unfrozen level-2 task is at approve, not review; freeze the
    // 3-level path the fixture declares so level 2 is the review level under test.
    await db.query('UPDATE task_instances SET path_frozen_at = now() WHERE id = ANY($1)', [[waiting, entry]]);
    const mine = (await asTx(reviewer.id)).filter((r) => r.kind === 'task_approval');
    expect(mine.map((r) => r.ref)).toContain(waiting);
    expect(mine.map((r) => r.ref)).not.toContain(entry);
    expect(mine.find((r) => r.ref === waiting)!.door).toBe('/approvals');
    // total is the true count of the kind's actable rows; a healthy read flags nothing unavailable
    await beginAs(db, reviewer.id);
    const tot = (await db.query(`SELECT total, unavailable FROM pending_decisions_work(ARRAY['task_approval'], 1)`)).rows as { total: string; unavailable: boolean }[];
    expect(Number(tot[0]!.total)).toBeGreaterThanOrEqual(1);
    expect(tot.every((r) => r.unavailable === false)).toBe(true);
    expect((await asTx(outsider.id)).filter((r) => r.ref === waiting)).toEqual([]);
    expect((await asTx(wrongRegion.id)).filter((r) => r.ref === waiting)).toEqual([]);
    await db.query('ROLLBACK');
  });

  it('a task claimed by another eligible person shows only for the claimant', async () => {
    const reg = 3;
    const roleId = await newRole(db);
    const a = await makeUser(db, { status: 'active' });
    const b = await makeUser(db, { status: 'active' });
    for (const u of [a, b]) await addAssignment(db, u.id, { roleId, regions: [reg], modules: ['sites', 'approvals'], level: 'approve' });
    await db.query('BEGIN');
    await setCell(db, 'A1', reg, 'review', { user: [a.id, b.id] });
    const id = await makeTask(db, await makeSite(db, reg, { prefix: 'PDC' }), 'A1', 'in_review');
    await db.query('UPDATE task_instances SET ball_in_court_user_id = $1, path_frozen_at = now() WHERE id = $2', [a.id, id]);
    expect((await asTx(a.id)).map((r) => r.ref)).toContain(id);
    expect((await asTx(b.id)).map((r) => r.ref)).not.toContain(id);
    await db.query('ROLLBACK');
  });

  it('a register record at review shows for its reviewer with the record door, not at entry, not when it is not the current version', async () => {
    const reg = 3;
    const roleId = await newRole(db);
    const reviewer = await makeUser(db, { status: 'active' });
    const outsider = await makeUser(db, { status: 'active' });
    for (const u of [reviewer, outsider]) await addAssignment(db, u.id, { roleId, regions: [reg], modules: ['permits_hse'], level: 'approve', grants: [['permits_hse', 'view']] });
    await db.query('BEGIN');
    await regCell(db, 'permits_hse', reg, 'review', { user: [reviewer.id] });
    const site = await makeSite(db, reg, { prefix: 'PDR' });
    const rec = async (state: string, level: number, current: boolean): Promise<string> => (await db.query(
      `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, state, is_current, data, current_level, levels_required, path_frozen_at, level_opened_at, level_round)
       VALUES (gen_random_uuid(), 1, 'permits_hse', $1, $2, $3, $4, '{}'::jsonb, $5, 3, now(), now(), 1) RETURNING id`, [site.id, reg, state, current, level])).rows[0].id as string;
    const waiting = await rec('in_review', 2, true);
    const entry = await rec('entry', 1, true);
    const old = await rec('in_review', 2, false);
    const mine = (await asTx(reviewer.id)).filter((r) => r.kind === 'register_approval');
    expect(mine.map((r) => r.ref)).toContain(waiting);
    expect(mine.map((r) => r.ref)).not.toContain(entry);
    expect(mine.map((r) => r.ref)).not.toContain(old);
    expect(mine.find((r) => r.ref === waiting)!.door).toBe(`/registers/permits_hse/records/${waiting}`);
    expect((await asTx(outsider.id)).filter((r) => r.ref === waiting)).toEqual([]);
    // the kind filter narrows to register approvals
    await beginAs(db, reviewer.id);
    expect((await db.query(`SELECT DISTINCT kind FROM pending_decisions_work(ARRAY['register_approval'], 200)`)).rows).toEqual([{ kind: 'register_approval' }]);
    await db.query('ROLLBACK');
  });
  it('steering_committee: only an actual voter sees a committee-stage submission, with the door to its decision file', async () => {
    const present = ((await db.query(`SELECT to_regclass('public.steering_submissions') IS NOT NULL AS ok`)).rows[0] as { ok: boolean }).ok;
    if (!present) {
      // Before migration 12340 lands the kind is absent, never unavailable.
      await db.query('BEGIN');
      await beginAs(db, adminId);
      expect((await db.query(`SELECT 1 FROM pending_decisions_work(ARRAY['steering_committee'], 200)`)).rows).toHaveLength(0);
      await db.query('ROLLBACK');
      return;
    }
    const mk = async (): Promise<string> => (await makeUser(db, { status: 'active' })).id;
    const chair = await mk(); const member = await mk(); const alternate = await mk(); const delegate = await mk();
    const observer = await mk(); const expired = await mk(); const sponsor = await mk(); const presenter = await mk(); const outsider = await mk();
    await db.query('BEGIN');
    const committee = ((await db.query(
      `INSERT INTO steering_committees (code, name_en) VALUES ($1, 'U02 steering') RETURNING id`,
      [`u02-steering-${Date.now() % 100000000}`])).rows[0] as { id: string }).id;
    const addMember = (user: string, role: string): Promise<unknown> => db.query(
      `INSERT INTO steering_committee_members (committee_id, user_id, role) VALUES ($1, $2, $3)`, [committee, user, role]);
    await addMember(chair, 'chair');
    await db.query(
      `INSERT INTO steering_committee_members (committee_id, user_id, role, alternate_user_id, delegate_user_id, delegate_from, delegate_to)
       VALUES ($1, $2, 'member', $3, $4, current_date - 1, current_date + 1)`, [committee, member, alternate, delegate]);
    await addMember(observer, 'observer');
    await db.query(
      `INSERT INTO steering_committee_members (committee_id, user_id, role, term_start, term_end)
       VALUES ($1, $2, 'member', current_date - 30, current_date - 1)`, [committee, expired]);
    await addMember(sponsor, 'sponsor');
    const sub = async (stage: string, title: string): Promise<string> => ((await db.query(
      `INSERT INTO steering_submissions (committee_id, kind, title, presenter_id, stage) VALUES ($1, 'change', $2, $3, $4) RETURNING id`,
      [committee, title, presenter, stage])).rows[0] as { id: string }).id;
    const waiting = await sub('committee', 'U02 steering waiting');
    const inReview = await sub('pmo_review', 'U02 steering in review');
    const decided = await sub('decided', 'U02 steering decided');
    const sees = async (u: string): Promise<{ ref: string; door: string; total: string; unavailable: boolean }[]> => {
      await beginAs(db, u);
      return (await db.query(`SELECT ref, door, total, unavailable FROM pending_decisions_work(ARRAY['steering_committee'], 200)`)).rows as { ref: string; door: string; total: string; unavailable: boolean }[];
    };
    // Chair, member, current alternate and current delegate may actually vote: they see it, with the decision-file door.
    for (const u of [chair, member, alternate, delegate]) {
      const rows = await sees(u);
      expect(rows.map((r) => r.ref)).toContain(waiting);
      expect(rows.find((r) => r.ref === waiting)!.door).toBe(`/steering-committee?submission=${waiting}`);
      expect(rows.every((r) => r.unavailable === false)).toBe(true);
      expect(Number(rows.find((r) => r.ref === waiting)!.total)).toBeGreaterThanOrEqual(1);
    }
    // Before committee stage and after the decision: not pending for anyone.
    const memberRows = (await sees(member)).map((r) => r.ref);
    expect(memberRows).not.toContain(inReview);
    expect(memberRows).not.toContain(decided);
    // Observer, expired member, sponsor (sponsor_votes off by default), presenter, outsider and a System Admin without a seat: nothing.
    for (const u of [observer, expired, sponsor, presenter, outsider, adminId]) {
      expect((await sees(u)).map((r) => r.ref)).not.toContain(waiting);
    }
    // Settings: sponsor_votes on for this committee makes the sponsor an actual voter.
    await db.query(`INSERT INTO steering_committee_settings (committee_id, config) VALUES ($1, '{"sponsor_votes": true}'::jsonb)`, [committee]);
    expect((await sees(sponsor)).map((r) => r.ref)).toContain(waiting);
    // A seat that already voted is no longer pending for the member or their alternate/delegate; the chair still owes a vote.
    await db.query(`INSERT INTO steering_votes (submission_id, seat_user_id, voter_id, choice) VALUES ($1, $2, $2, 'approve')`, [waiting, member]);
    for (const u of [member, alternate, delegate]) {
      expect((await sees(u)).map((r) => r.ref)).not.toContain(waiting);
    }
    expect((await sees(chair)).map((r) => r.ref)).toContain(waiting);
    await db.query('ROLLBACK');
  });
});

describe('pending_decisions (4385)', () => {
  it('an administrator sees the open email change and access request, not the decided one', async () => {
    await db.query('BEGIN');
    await seed();
    await beginAs(db, adminId);
    const rows = (await db.query(`SELECT kind, title, door FROM pending_decisions(NULL, 200) WHERE title IN ('new.u02@example.com', 'u02 area / sites', 'u02 decided / sites')`)).rows as { kind: string; title: string; door: string }[];
    expect(rows.map((r) => r.kind).sort()).toEqual(['access_request', 'email_change']);
    expect(rows.find((r) => r.kind === 'email_change')!.door).toBe('/admin/users');
    expect(rows.find((r) => r.kind === 'access_request')!.door).toBe('/admin/profiles');
    await db.query('ROLLBACK');
  });

  it('a plain user gets none of the admin kinds, and the kind filter narrows', async () => {
    await db.query('BEGIN');
    await seed();
    await beginAs(db, userId);
    expect((await db.query(`SELECT 1 FROM pending_decisions(ARRAY['email_change', 'access_request'], 200)`)).rows).toHaveLength(0);
    await beginAs(db, adminId);
    const only = (await db.query(`SELECT DISTINCT kind FROM pending_decisions(ARRAY['access_request'], 200)`)).rows as { kind: string }[];
    expect(only.every((r) => r.kind === 'access_request')).toBe(true);
    await db.query('ROLLBACK');
  });

  it('the limit caps each kind', async () => {
    await db.query('BEGIN');
    await seed();
    await db.query(`INSERT INTO access_requests (user_id, area, module_key) VALUES ($1, 'u02 area two', 'sites')`, [otherId]);
    await beginAs(db, adminId);
    expect((await db.query(`SELECT 1 FROM pending_decisions(ARRAY['access_request'], 1)`)).rows).toHaveLength(1);
    await db.query('ROLLBACK');
  });

  it('phone_change, structure_proposal, data_reset and library_form_template are listed for an administrator and not for a plain user', async () => {
    await db.query('BEGIN');
    await db.query(`INSERT INTO phone_change_requests (user_id, old_phone, new_phone) VALUES ($1, '+218910000001', '+218910000002')`, [userId]);
    const reg = (await db.query(`SELECT register_key FROM register_definitions ORDER BY register_key LIMIT 1`)).rows[0] as { register_key: string };
    await db.query(`INSERT INTO structure_proposals (register_key, status, submitted_by, reason) VALUES ($1, 'pending', $2, 'u02 structure')`, [reg.register_key, userId]);
    await db.query(`INSERT INTO data_reset_requests (database_name, requested_by, requested_session, request_reason, expires_at) VALUES (current_database(), $1, gen_random_uuid(), 'u02 reset reason', now() + interval '1 hour')`, [userId]);
    // The data_reset kind is read through the reset door's own gate (data_reset_require_admin(false)): a System Admin
    // with a live session of their own. Give the administrator one and carry it in the context, as a signed-in read does.
    const sess = await db.query(`INSERT INTO user_sessions (token_hash, user_id, auth_method, csrf_token, expires_at)
                                 VALUES (md5(random()::text || clock_timestamp()::text) || md5(random()::text || clock_timestamp()::text), $1, 'local', 'u02-csrf', now() + interval '1 hour') RETURNING id`, [adminId]);
    const dt = await db.query(`INSERT INTO document_types (code, name_en, updated_at) VALUES ($1, 'U02 doc', now()) RETURNING id`, [`U02${Date.now() % 100000}`]);
    await db.query(`INSERT INTO library_form_templates (code, version, name_en, doc_type_id, trigger_task_code, numbering_pattern, html, sha256, status, created_by)
                    VALUES ('U02-FORM', 1, 'U02 form', $1, 'U02T', '{YYYY}-{NNNN}', '<p>x</p>', repeat('a', 64), 'draft', $2)`, [(dt.rows[0] as { id: string }).id, userId]);
    await beginAs(db, adminId, { sessionId: (sess.rows[0] as { id: string }).id, authMethod: 'local' });
    const kinds = (await db.query(`SELECT DISTINCT kind FROM pending_decisions(NULL, 200) WHERE NOT unavailable`)).rows.map((r: { kind: string }) => r.kind);
    expect(kinds).toEqual(expect.arrayContaining(['phone_change', 'structure_proposal', 'data_reset', 'library_form_template']));
    await beginAs(db, userId);
    expect((await db.query(`SELECT 1 FROM pending_decisions(NULL, 200)`)).rows).toHaveLength(0);
    await db.query('ROLLBACK');
  });

  it('a site draft in approval reaches the holder of the approve cell of its region, and nobody else', async () => {
    const R = 7;
    const l2 = await makeUser(db, { status: 'active' });
    await addAssignment(db, l2.id, { roleId: await newRole(db), level: 'approve', regions: [R], grants: [['sites', 'view'], ['sites', 'approve']] });   // commits on its own, so it runs before our transaction
    await db.query('BEGIN');
    await db.query(`DELETE FROM matrix_cells WHERE register_key = 'site_creation' AND level = 3 AND region_id = $1`, [R]);
    const c = await db.query(`INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES ('site_creation', 3, 'any_one', $1, false, now()) RETURNING id`, [R]);
    await db.query(`INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) VALUES ($1, 'user', $2)`, [(c.rows[0] as { id: string }).id, l2.id]);
    await db.query(`INSERT INTO site_drafts (site_code, region_id, data, status, created_by, submitted_by, submitted_at) VALUES ('U02SD1', $1, $2, 'in_approval', $3, $3, now())`,
      [R, JSON.stringify({ site_code: 'U02SD1', region_id: R, name: 'U02 site', latitude: 32.5, longitude: 13.2, delivery_scenario: 'new_build' }), userId]);
    await beginAs(db, l2.id);
    const mine = (await db.query(`SELECT title, door FROM pending_decisions(ARRAY['site_draft'], 200) WHERE title = 'U02SD1'`)).rows as { title: string; door: string }[];
    expect(mine).toHaveLength(1);
    expect(mine[0]!.door).toMatch(/^\/sites\/new\//);
    await beginAs(db, otherId);
    expect((await db.query(`SELECT 1 FROM pending_decisions(ARRAY['site_draft'], 200) WHERE title = 'U02SD1'`)).rows).toHaveLength(0);
    await db.query('ROLLBACK');
  });

  it('an open link proposal reaches a settings administrator and not a plain user', async () => {
    const REGION = 7;
    const pick = await db.query(`SELECT k.register_key, k.field_code, k.target_register, s.code AS source_field, t.code AS target_field
        FROM register_links k JOIN register_fields s ON s.register_key = k.register_key AND NOT s.derived AND s.field_type IN ('date', 'list', 'list_code') AND s.code <> k.field_code
        JOIN register_fields t ON t.register_key = k.target_register AND NOT t.derived AND t.field_type = s.field_type
       WHERE k.is_active AND k.register_key <> k.target_register ORDER BY k.sort_order, k.register_key, k.field_code, s.code, t.code LIMIT 1`);
    const p = pick.rows[0] as { register_key: string; field_code: string; target_register: string; source_field: string; target_field: string };
    expect(p, 'a declared link with two date or list fields').toBeTruthy();
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: 'U2L' });
    const ins = (key: string, data: Record<string, unknown>) => db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), $1, $2, $3, false, true, 'approved', 1, 3, 0, $4, $5::jsonb) RETURNING id, entity_id`,
      [key, site.id, REGION, adminId, JSON.stringify(data)]);
    const target = (await ins(p.target_register, { code: 'U2L-T1', [p.target_field]: 'old' })).rows[0] as { id: string; entity_id: string };
    await ins(p.register_key, { code: 'U2L-S1', [p.field_code]: target.entity_id, [p.source_field]: 'new' });
    await db.query('SELECT link_trigger_save(NULL::uuid, $1, $2, $3, $4, false, $5) AS j', [p.register_key, p.field_code, p.source_field, p.target_field, 'U02 test trigger']);
    const trig = ((await db.query('SELECT link_triggers_json() AS j')).rows[0].j.triggers as { id: string; register_key: string; field_code: string; target_field: string }[])
      .find((x) => x.register_key === p.register_key && x.field_code === p.field_code && x.target_field === p.target_field)!;
    await db.query('SELECT link_trigger_save($1::uuid, $2, $3, $4, $5, true, $6) AS j', [trig.id, p.register_key, p.field_code, p.source_field, p.target_field, 'U02 switch on']);
    await db.query('SELECT link_triggers_run() AS n');
    const adminRows = (await db.query(`SELECT ref, title, door FROM pending_decisions(ARRAY['link_trigger'], 200) WHERE title LIKE '%old > new'`)).rows as { ref: string; door: string }[];
    expect(adminRows.length).toBeGreaterThanOrEqual(1);
    expect(adminRows[0]!.door).toBe('/link-proposals');
    await beginAs(db, userId);
    expect((await db.query(`SELECT 1 FROM pending_decisions(ARRAY['link_trigger'], 200)`)).rows).toHaveLength(0);
    await db.query('ROLLBACK');
  });

  it('total is the true count of the kind, not the capped list, and nothing is flagged unavailable on a healthy read', async () => {
    await db.query('BEGIN');
    for (const area of ['u02 a', 'u02 b', 'u02 c']) await db.query(`INSERT INTO access_requests (user_id, area, module_key) VALUES ($1, $2, 'sites')`, [otherId, area]);
    await beginAs(db, adminId);
    const rows = (await db.query(`SELECT total, unavailable FROM pending_decisions(ARRAY['access_request'], 1)`)).rows as { total: string; unavailable: boolean }[];
    expect(rows).toHaveLength(1);
    expect(Number(rows[0]!.total)).toBeGreaterThanOrEqual(3);
    expect(rows[0]!.unavailable).toBe(false);
    await db.query('ROLLBACK');
  });
});

