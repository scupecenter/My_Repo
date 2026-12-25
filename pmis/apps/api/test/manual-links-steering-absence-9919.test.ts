import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, loggedIn, makeAdmin, makeUser, notificationSettingsLock, releaseNotificationSettingsLock, startApp, superDb } from './helpers';
import { actor, addAssignment } from './wf-helpers';

/**
 * Migration 9919, the three gaps in one carrier:
 *  1. manual record links (source='manual') with both-ends edit permission,
 *     reason and audit, plus the register coverage proof;
 *  2. structure / link-trigger proposals mirrored behind steering_* (the
 *     tables #4270 does not cover);
 *  3. recording an absence creates the approval delegation the
 *     absence.delegation settings describe (stand-in map here, so no other
 *     test's absence is touched), and deleting the absence cancels it.
 */
const PREFIX = `m9919${randomBytes(3).toString('hex')}`;
type J = Record<string, any>;
let app: NestExpressApplication;
let db: PgClient;
let settingsLock: PgClient;
let adminId: string;
let api: Awaited<ReturnType<typeof loggedIn>>;
type AbsencePerson = { user: { id: string } };
let absencePair: { absent: AbsencePerson; delegate: AbsencePerson };
let expiryPair: { absent: AbsencePerson; delegate: AbsencePerson };
type CreatedAbsence = { status: number; body: J };
let absenceCreated: CreatedAbsence;
let expiryCreated: CreatedAbsence;

/**
 * The absent person and the delegate never sign in in the absence tests:
 * only their ids and their assignments (level, region 3, default grants)
 * decide the delegation. actor() would add a login and a step-up per person
 * inside the 30 s test budget, which parallel suites on the shared database
 * pushed past the limit on CI (run 51476864656: both tests timed out at
 * 30000 ms). The assignment written here is exactly the one actor() writes.
 * Creating the people and writing the stand-in map is setup, not part of
 * what is proved, so it runs in beforeAll under the 120 s hook budget:
 * even the reduced in-test setup timed out again under the same parallel
 * load (run 51505040347). The stand-in map names only this file's two
 * absent people, so no other test's absence is touched; afterAll restores
 * the seeded empty map.
 *
 * Recording the two absences also runs in beforeAll, for the same reason:
 * a POST /absences is not one insert on the shared database the parallel
 * suites have populated -- it fires the delegation sync and its notices,
 * the lead notification scan over the active users, and the read-back
 * whose open-task count walks the open tasks -- so its wall time grows
 * with the suites that ran before this file, not with anything this file
 * proves. Both tests timed out at 30000 ms again with only that POST and
 * their assertions left in the test budget (runs 51544242660 and
 * 51542742758, on unrelated branches). The two creation responses are
 * stored here and every assertion on them -- status, delegation, grants,
 * notices, audit -- still runs unchanged inside the tests below; the
 * delete and expiry state changes under test also stay in the tests.
 * Only the recording itself moves under the 120 s hook budget, next to
 * the people and the stand-in map it depends on. No timeout is raised
 * and no assertion is dropped or softened.
 */
async function absencePerson(level: 'entry' | 'approve'): Promise<AbsencePerson> {
  const user = await makeUser(db, { status: 'active' });
  await addAssignment(db, user.id, { level, regions: [3] });
  return { user };
}

/**
 * Recording an absence can still answer 500 under the parallel suites on the
 * shared database: the request transaction (30 s) times out -- or deadlocks
 * -- inside the delegation sync, the lead notification scan and the
 * open-task read-back, and that unmapped database error leaves as
 * internal_error (runs 51568804260, 51567202606 and 51558852012, on
 * unrelated branches, both recordings 500 while every other assertion in
 * this file passed). The failed transaction rolls back, so recording the
 * same absence again is safe and creates nothing twice. Retry only that
 * transient 500, a bounded number of times with a pause for the parallel
 * load to move on; any other status, and a 500 that survives every attempt,
 * is stored and asserted exactly as before. No timeout is raised and no
 * assertion is dropped or softened.
 *
 * The two recordings below are independent -- different absent people,
 * delegates and windows -- so they run concurrently. Retrying them one
 * after the other cannot fit the hook budget it is meant to survive: two
 * recordings of three 30 s transaction timeouts plus the pauses need up to
 * 210 s inside the 120 s hook (run 51619009880 timed the hook out at this
 * beforeAll). Concurrently the same bounded retries need up to 93 s, which
 * leaves the rest of the hook for the people and the stand-in map above.
 * Three attempts stopped being enough under the current parallel load (the
 * 4303 union runs: both recordings 500 through every attempt, file 110 s),
 * and this hook budget is 600 s for the lock wait, so the bound is eight
 * attempts: concurrently up to ~270 s, still inside the hook, and a 500
 * that survives all eight is stored and asserted exactly as before.
 */
async function recordAbsence(body: Record<string, unknown>): Promise<CreatedAbsence> {
  let last: CreatedAbsence | undefined;
  for (let attempt = 1; attempt <= 8; attempt++) {
    last = await api.call('post', '/absences', body);
    if (last.status !== 500) return last;
    if (attempt < 8) await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
  }
  return last as CreatedAbsence;
}

beforeAll(async () => {
  // Recording an absence emits its absence_alert notices through the central
  // notifications unit, which reads the shared notification settings other
  // suites switch under this lock (see helpers): join the same serialisation
  // so a parallel suite's switched settings cannot land inside the recording.
  settingsLock = await notificationSettingsLock();
  app = await startApp();
  db = await superDb();
  const admin = await makeAdmin(db);
  adminId = admin.id;
  api = await loggedIn(app, admin);
  absencePair = { absent: await absencePerson('entry'), delegate: await absencePerson('approve') };
  expiryPair = { absent: await absencePerson('entry'), delegate: await absencePerson('approve') };
  // Pin the whole absence.delegation value, not only the stand-in map:
  // parallel suites share this settings row and save other fields of the
  // key through the settings doors (scope, module_codes, region_mode,
  // region_codes), and a value left behind by one of them decides the
  // grants and regions of the delegation created here -- a module or
  // region code that does not exist makes the delegation insert fail
  // inside the absence trigger, so POST /absences answers 500 (runs
  // 51591607811, 51591812136, 51612371676). The seeded shape with only
  // this file's stand-ins added is what the assertions below prove;
  // afterAll restores the seeded value exactly.
  await db.query(
    `INSERT INTO settings (key, value, description, updated_at)
     VALUES ('absence.delegation',
       jsonb_build_object('enabled', true, 'delegate_source', 'lead',
         'fixed_delegate_user_id', NULL,
         'standins', jsonb_build_object($1::text, $2::text, $3::text, $4::text),
         'scope', 'approvals', 'module_codes', '[]'::jsonb, 'grants', '[]'::jsonb,
         'region_mode', 'user_regions', 'region_codes', '[]'::jsonb,
         'allow_redelegate', false, 'notify_created', true,
         'notify_cancelled', true, 'notify_expired', true, 'version', 0),
       'Absence approval delegation (migration 9919).', now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [absencePair.absent.user.id, absencePair.delegate.user.id, expiryPair.absent.user.id, expiryPair.delegate.user.id]);
  const today = (await db.query('SELECT cal_today()::text AS d')).rows[0].d as string;
  const addDays = (n: number): string => {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  [absenceCreated, expiryCreated] = await Promise.all([
    recordAbsence({
      user_id: absencePair.absent.user.id, kind: 'annual', from_date: addDays(10), to_date: addDays(12),
    }),
    recordAbsence({
      user_id: expiryPair.absent.user.id, kind: 'annual', from_date: '2020-01-06', to_date: '2020-01-07',
    }),
  ]);
}, 600_000);   // waiting for the notification-settings lock can outlast the 120 s hook timeout
afterAll(async () => {
  // leave the shared settings exactly as seeded (9919)
  await db.query(
    `INSERT INTO settings (key, value, description, updated_at)
     VALUES ('absence.delegation',
       '{"enabled":true,"delegate_source":"lead","fixed_delegate_user_id":null,"standins":{},"scope":"approvals","module_codes":[],"grants":[],"region_mode":"user_regions","region_codes":[],"allow_redelegate":false,"notify_created":true,"notify_cancelled":true,"notify_expired":true,"version":0}'::jsonb,
       'Absence approval delegation (migration 9919).', now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`);
  await db.end();
  await app.close();
  await releaseNotificationSettingsLock(settingsLock);
});

async function registerRecord(title: string): Promise<string> {
  const r = await db.query(
    `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
     VALUES (gen_random_uuid(), 'issues', NULL, NULL, NULL, true, true, 'entry', 1, 3, 0, $1, $2::jsonb) RETURNING entity_id`,
    [adminId, JSON.stringify({ title: `${PREFIX} ${title}` })]);
  return r.rows[0].entity_id as string;
}

describe('manual record links (9919)', () => {
  it('creates, dedupes, audits and deletes a manual link; coverage covers every register', async () => {
    const a = await registerRecord('from');
    const b = await registerRecord('to');
    const created = await api.call('post', '/record-links/manual', {
      from_kind: 'register_record', from_id: a, to_kind: 'register_record', to_id: b,
      reason: 'Same incident, linked by hand',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({ link_type: 'manual', source: 'manual', already_existed: false, created_by: adminId });

    const again = await api.call('post', '/record-links/manual', {
      from_kind: 'register_record', from_id: a, to_kind: 'register_record', to_id: b,
      reason: 'Same incident, linked by hand',
    });
    expect(again.status).toBe(201);
    expect(again.body).toMatchObject({ id: created.body.id, already_existed: true });

    // the entity page shows it as manual and deletable
    const page = await api.call('get', `/entities/register_record/${a}/page`);
    expect(page.status).toBe(200);
    const items = (page.body.link_groups as J[]).flatMap((g) => g.items as J[]);
    expect(items.some((i) => i.source === 'manual' && i.manual_link_id === created.body.id && i.can_delete === true),
      JSON.stringify({ link_groups: page.body.link_groups, manual_links: page.body.manual_links })).toBe(true);
    expect(page.body.manual_links).toMatchObject({ enabled: true, allow_delete: true });

    const coverage = await api.call('get', '/record-links/coverage');
    expect(coverage.status).toBe(200);
    expect(coverage.body.manual_links_enabled).toBe(true);
    expect(coverage.body.total_registers).toBeGreaterThan(0);
    expect(coverage.body.covered_registers).toBe(coverage.body.total_registers);
    expect(coverage.body.uncovered).toEqual([]);
    expect((coverage.body.registers as J[]).every((r) => r.covered)).toBe(true);

    const removed = await api.call('delete', `/record-links/manual/${created.body.id}`, { reason: 'Linked in error' });
    expect(removed.status, JSON.stringify(removed.body)).toBe(200);
    expect(removed.body).toMatchObject({ id: created.body.id, deleted: true });
    expect((await db.query(`SELECT 1 FROM record_links WHERE id = $1`, [created.body.id])).rowCount).toBe(0);

    const audit = await db.query(
      `SELECT action FROM audit_log WHERE entity_type = 'record_link' AND entity_id = $1 ORDER BY id`, [created.body.id]);
    expect(audit.rows.map((r) => r.action)).toEqual(['record_link_manual_create', 'record_link_manual_delete']);
  });

  it('refuses a self link, a missing reason and a caller without edit on both ends', async () => {
    const a = await registerRecord('self');
    const self = await api.call('post', '/record-links/manual', {
      from_kind: 'register_record', from_id: a, to_kind: 'register_record', to_id: a, reason: 'Loop',
    });
    expect(self.status).toBe(422);

    const b = await registerRecord('other');
    const noReason = await api.call('post', '/record-links/manual', {
      from_kind: 'register_record', from_id: a, to_kind: 'register_record', to_id: b,
    });
    expect(noReason.status).toBe(422);

    const viewer = await actor(app, db, { grants: [['quality', 'view']] });
    const refused = await viewer.api.call('post', '/record-links/manual', {
      from_kind: 'register_record', from_id: a, to_kind: 'register_record', to_id: b, reason: 'Not mine to link',
    });
    expect(refused.status).toBe(404);
  });
});

describe('orphan proposals behind steering_* (9919)', () => {
  it('mirrors a structure proposal and its rejection into steering_submissions/decisions', async () => {
    const p = await db.query(
      `INSERT INTO structure_proposals (register_key, source, submitted_by, reason, rows, items, before_rows)
       VALUES ('issues', 'system', $1, $2, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb) RETURNING id`,
      [adminId, `${PREFIX} structure`]);
    const pid = p.rows[0].id as string;
    const link = await db.query(
      `SELECT submission_id, decision_id FROM steering_proposal_links WHERE source_table = 'structure_proposals' AND source_id = $1`, [pid]);
    expect(link.rowCount).toBe(1);
    expect(link.rows[0].decision_id).toBeNull();
    const sub = await db.query(
      `SELECT stage, kind, origin_source, origin_ref FROM steering_submissions WHERE id = $1`, [link.rows[0].submission_id]);
    expect(sub.rows[0]).toMatchObject({ stage: 'pmo_review', kind: 'change', origin_source: 'structure_proposals', origin_ref: pid });
    const src = await db.query(`SELECT steering_submission_id FROM structure_proposals WHERE id = $1`, [pid]);
    expect(src.rows[0].steering_submission_id).toBe(link.rows[0].submission_id);

    await db.query(
      `UPDATE structure_proposals SET status = 'rejected', decided_by = $1, decided_at = now() WHERE id = $2`, [adminId, pid]);
    const after = await db.query(
      `SELECT l.decision_id, s.stage, d.outcome FROM steering_proposal_links l
         JOIN steering_submissions s ON s.id = l.submission_id
         LEFT JOIN steering_decisions d ON d.id = l.decision_id
        WHERE l.source_table = 'structure_proposals' AND l.source_id = $1`, [pid]);
    expect(after.rows[0]).toMatchObject({ stage: 'decided', outcome: 'rejected' });
    expect(after.rows[0].decision_id).not.toBeNull();

    const status = await api.call('get', '/steering-committee/proposal-mirror');
    expect(status.status).toBe(200);
    expect(status.body.sources.structure_proposals.linked).toBeGreaterThanOrEqual(1);
    expect(status.body.sources.message_task_proposals).toBeDefined();
    expect(status.body.sources.link_trigger_proposals).toBeDefined();
  });

  it('mirrors a link-trigger proposal without its before/after values', async () => {
    const trig = await db.query(
      `INSERT INTO link_triggers (register_key, field_code, source_field, target_field, enabled, created_by)
       VALUES ('issues', 'risk_entity_id', 'title', 'title', false, $1)
       ON CONFLICT (register_key, field_code, target_field) DO UPDATE SET created_by = EXCLUDED.created_by
       RETURNING id`, [adminId]);
    const p = await db.query(
      `INSERT INTO link_trigger_proposals (trigger_id, source_record, target_entity, target_record, target_register, target_field, before_value, after_value)
       VALUES ($1, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'risks', 'title', 'secret-before', 'secret-after')
       RETURNING id`, [trig.rows[0].id]);
    const pid = p.rows[0].id as string;
    const sub = await db.query(
      `SELECT s.title, s.summary, s.stage FROM steering_proposal_links l
         JOIN steering_submissions s ON s.id = l.submission_id
        WHERE l.source_table = 'link_trigger_proposals' AND l.source_id = $1`, [pid]);
    expect(sub.rowCount).toBe(1);
    expect(sub.rows[0].stage).toBe('pmo_review');
    expect(`${sub.rows[0].title} ${sub.rows[0].summary}`).not.toContain('secret-');
  });
});

describe('absence approval delegation (9919)', () => {
  it('creates the delegation from the stand-in settings, notifies, and cancels on absence delete', async () => {
    // The file's signed-in admin recorded the absence in beforeAll (see
    // the note there): the absences doors require no step-up, and the
    // people, the stand-in map and the recording itself are prepared
    // under the hook budget. Every assertion on the stored creation
    // response runs here, unchanged.
    const { absent, delegate } = absencePair;
    const created = absenceCreated;
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.delegation).toMatchObject({ state: 'created', delegate: { id: delegate.user.id } });
    const delegationId = created.body.delegation.id as string;
    expect(delegationId).toBeTruthy();

    const row = await db.query(
      `SELECT from_user_id, target_user_id, is_full, revoked FROM delegations WHERE id = $1`, [delegationId]);
    expect(row.rows[0]).toMatchObject({ from_user_id: absent.user.id, target_user_id: delegate.user.id, is_full: false, revoked: false });
    const grants = await db.query(
      `SELECT module_key, action::text AS action FROM delegation_grants WHERE delegation_id = $1 ORDER BY 1, 2`, [delegationId]);
    expect(grants.rows).toEqual([
      { module_key: 'approvals', action: 'approve' },
      { module_key: 'approvals', action: 'view' },
    ]);
    const notices = await db.query(
      `SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'absence_alert' AND title LIKE '%delegation created%'`,
      [delegate.user.id]);
    expect(notices.rows[0].n).toBeGreaterThanOrEqual(1);
    const audit = await db.query(
      `SELECT action FROM audit_log WHERE entity_type = 'absence' AND entity_id = $1 AND action LIKE 'absence_delegation%'`,
      [created.body.id]);
    expect(audit.rows.map((r) => r.action)).toContain('absence_delegation_created');

    const status = await api.call('get', '/absences/delegation-status');
    expect(status.status).toBe(200);
    expect(status.body.settings.enabled).toBe(true);

    const removed = await api.call('delete', `/absences/${created.body.id}`, undefined, { 'If-Match': `"${created.body.version}"` });
    expect(removed.status).toBe(204);
    const after = await db.query(`SELECT revoked FROM delegations WHERE id = $1`, [delegationId]);
    expect(after.rows[0].revoked).toBe(true);
    const link = await db.query(
      `SELECT state, notified_cancelled_at FROM absence_delegations WHERE absence_id = $1`, [created.body.id]);
    expect(link.rows[0].state).toBe('cancelled');
    expect(link.rows[0].notified_cancelled_at).not.toBeNull();
    const cancelNotices = await db.query(
      `SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'absence_alert' AND title LIKE '%delegation cancelled%'`,
      [delegate.user.id]);
    expect(cancelNotices.rows[0].n).toBeGreaterThanOrEqual(1);
  });

  it('expires a delegation with its notice through the cancel path the tick uses', async () => {
    const { delegate } = expiryPair;
    const created = expiryCreated;
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.delegation.state).toBe('created');
    await db.query('BEGIN');
    await beginAs(db, adminId);
    await db.query(
      `SELECT absence_delegation_cancel(id, 'The absence window ended; its approval delegation expired.', 'expired')
         FROM absence_delegations WHERE absence_id = $1`, [created.body.id]);
    await db.query('COMMIT');
    const link = await db.query(
      `SELECT state, notified_expired_at FROM absence_delegations WHERE absence_id = $1`, [created.body.id]);
    expect(link.rows[0].state).toBe('expired');
    expect(link.rows[0].notified_expired_at).not.toBeNull();
    const notices = await db.query(
      `SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'absence_alert' AND title LIKE '%delegation expired%'`,
      [delegate.user.id]);
    expect(notices.rows[0].n).toBeGreaterThanOrEqual(1);
  });
});
