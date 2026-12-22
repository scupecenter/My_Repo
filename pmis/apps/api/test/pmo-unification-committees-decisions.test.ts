import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { beginAs, makeAdmin, makeUser, startApp, superDb } from './helpers';

/** Migration 12612 (wave 5a): committees and decisions unified behind steering_*
 * as the one actual reference. The eight scattered tables keep their rows and
 * doors, link to steering_*, and mirror both directions with no data lost. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0];

describe('PMO unification committees and decisions (12612)', () => {
  it('mirrors all eight legacy tables into steering_* and links every row', async () => {
    const TAG = randomBytes(3).toString('hex').toUpperCase();
    const chair = (await makeUser(db)).id;
    const member = (await makeUser(db)).id;
    const pkg = (await one(
      `INSERT INTO plc22_initiation_packages (code, created_by) VALUES ($1, $2) RETURNING id`,
      [`W5A-${TAG}`, chair])).id;
    const committee = await one(
      `INSERT INTO plc22_steering_committees (package_id, status, chair_user_id)
       VALUES ($1, 'active', $2) RETURNING id, steering_committee_id`, [pkg, chair]);
    // The link is written by the mirror trigger inside the same statement.
    const linked = await one(
      `SELECT steering_committee_id FROM plc22_steering_committees WHERE id = $1`, [committee.id]);
    expect(linked.steering_committee_id).toBeTruthy();
    const steeringCommittee = linked.steering_committee_id as string;
    expect((await one(`SELECT origin_source FROM steering_committees WHERE id = $1`,
      [steeringCommittee])).origin_source).toBe('plc22_steering_committees');
    expect((await one(
      `SELECT role FROM steering_committee_members WHERE committee_id = $1 AND user_id = $2`,
      [steeringCommittee, chair])).role).toBe('chair');

    await db.query(
      `INSERT INTO plc22_steering_members (committee_id, user_id, interest, voting)
       VALUES ($1, $2, 'finance', true)`, [committee.id, member]);
    expect((await one(
      `SELECT role FROM steering_committee_members WHERE committee_id = $1 AND user_id = $2`,
      [steeringCommittee, member])).role).toBe('member');
    expect((await one(
      `SELECT steering_committee_id FROM plc22_steering_members WHERE committee_id = $1 AND user_id = $2`,
      [committee.id, member])).steering_committee_id).toBe(steeringCommittee);

    const meeting = (await one(
      `INSERT INTO plc22_steering_meetings (committee_id, package_id, title, scheduled_at, created_by)
       VALUES ($1, $2, $3, now(), $4) RETURNING id`,
      [committee.id, pkg, `Wave5a meeting ${TAG}`, chair])).id;
    const meetingLink = await one(
      `SELECT steering_submission_id FROM plc22_steering_meetings WHERE id = $1`, [meeting]);
    expect(meetingLink.steering_submission_id).toBeTruthy();

    await db.query(
      `INSERT INTO plc22_steering_attendance (meeting_id, seat_user_id, user_id, present)
       VALUES ($1, $2, $2, true)`, [meeting, member]);
    expect((await one(
      `SELECT count(*)::int AS n FROM steering_acknowledgements
        WHERE submission_id = $1 AND user_id = $2`,
      [meetingLink.steering_submission_id, member])).n).toBe(1);

    const vote = (await one(
      `INSERT INTO plc22_steering_votes (committee_id, package_id, kind, subject_ref, voter_id, on_behalf_of, vote)
       VALUES ($1, $2, 'charter', $3, $4, $4, 'approve') RETURNING id`,
      [committee.id, pkg, `subject-${TAG}`, member])).id;
    const voteLink = await one(
      `SELECT steering_vote_id, steering_submission_id FROM plc22_steering_votes WHERE id = $1`, [vote]);
    expect(voteLink.steering_vote_id).toBeTruthy();
    expect((await one(`SELECT choice FROM steering_votes WHERE id = $1`,
      [voteLink.steering_vote_id])).choice).toBe('approve');

    const initiation = (await one(
      `INSERT INTO plc22_initiation_decisions
         (package_id, committee_id, kind, subject_ref, decision, reason, decided_by)
       VALUES ($1, $2, 'charter', $3, 'approved', 'Charter approved by the committee', $4) RETURNING id`,
      [pkg, committee.id, `subject-${TAG}`, chair])).id;
    const initiationLink = await one(
      `SELECT steering_decision_id, steering_submission_id FROM plc22_initiation_decisions WHERE id = $1`,
      [initiation]);
    expect(initiationLink.steering_decision_id).toBeTruthy();
    // Vote and decision meet on the same steering proposal.
    expect(initiationLink.steering_submission_id).toBe(voteLink.steering_submission_id);
    expect((await one(`SELECT outcome FROM steering_decisions WHERE id = $1`,
      [initiationLink.steering_decision_id])).outcome).toBe('approved');

    const plc = (await one(
      `INSERT INTO plc_decisions
         (scope_type, scope_ref, decision_type, title, creator_id, executor_id, accountable_id,
          matrix_snapshot, policy_snapshot, status, opened_by)
       VALUES ('project', $1, 'gate', $2, $3, $3, $3, '{}'::jsonb, '{}'::jsonb, 'approved', $4)
       RETURNING id`, [`W5A${TAG}`, `Gate decision ${TAG}`, chair, chair])).id;
    const plcLink = await one(
      `SELECT steering_submission_id, steering_decision_id FROM plc_decisions WHERE id = $1`, [plc]);
    expect(plcLink.steering_submission_id).toBeTruthy();
    expect(plcLink.steering_decision_id).toBeTruthy();
    expect((await one(`SELECT kind FROM steering_submissions WHERE id = $1`,
      [plcLink.steering_submission_id])).kind).toBe('gate_pmbok');

    const register = (await one(
      `INSERT INTO pmo_decision_register (kind, subject_key, decided_by, outcome, rationale)
       VALUES ('investment', $1, $2, 'approved_with_conditions', 'Investment approved with permit condition')
       RETURNING id`, [`invest-${TAG}`, chair])).id;
    const registerLink = await one(
      `SELECT steering_decision_id FROM pmo_decision_register WHERE id = $1`, [register]);
    expect(registerLink.steering_decision_id).toBeTruthy();
    expect((await one(`SELECT outcome FROM steering_decisions WHERE id = $1`,
      [registerLink.steering_decision_id])).outcome).toBe('approved_with_conditions');

    const status = (await one(`SELECT steering_unification_status() AS s`)).s;
    for (const table of ['plc22_steering_committees', 'plc22_steering_members', 'plc22_steering_meetings',
      'plc22_steering_attendance', 'plc22_steering_votes', 'plc22_initiation_decisions',
      'plc_decisions', 'pmo_decision_register']) {
      expect(status.sources[table].linked).toBeGreaterThan(0);
    }
    expect(status.settings.enabled).toBe(true);
  });

  it('routes native steering proposals, votes and decisions back to the legacy registers', async () => {
    const TAG = randomBytes(3).toString('hex').toLowerCase();
    const chair = (await makeUser(db)).id;
    const pkg = (await one(
      `INSERT INTO plc22_initiation_packages (code, created_by) VALUES ($1, $2) RETURNING id`,
      [`W5B-${TAG}`, chair])).id;
    const legacyCommittee = (await one(
      `INSERT INTO plc22_steering_committees (package_id, status, chair_user_id)
       VALUES ($1, 'active', $2) RETURNING id`, [pkg, chair])).id;
    const steeringCommittee = (await one(
      `SELECT steering_committee_id FROM plc22_steering_committees WHERE id = $1`,
      [legacyCommittee])).steering_committee_id as string;

    const submission = (await one(
      `INSERT INTO steering_submissions (committee_id, kind, title, presenter_id, stage)
       VALUES ($1, 'plan', $2, $3, 'committee') RETURNING id`,
      [steeringCommittee, `Native plan ${TAG}`, chair])).id;
    const routedProposal = await one(
      `SELECT id, status FROM plc_decisions WHERE steering_submission_id = $1`, [submission]);
    expect(routedProposal?.id).toBeTruthy();
    expect(routedProposal.status).toBe('open');

    const vote = (await one(
      `INSERT INTO steering_votes (submission_id, seat_user_id, voter_id, choice)
       VALUES ($1, $2, $2, 'approve') RETURNING id`, [submission, chair])).id;
    expect((await one(
      `SELECT vote FROM plc22_steering_votes WHERE steering_vote_id = $1`, [vote])).vote).toBe('approve');

    const decision = (await one(
      `INSERT INTO steering_decisions
         (submission_id, outcome, rationale, evidence_pack_sha256, decision_sha256, signed_by, signed_at)
       VALUES ($1, 'approved', 'Plan approved by the unified committee', $2, $3, $4, now()) RETURNING id`,
      [submission, 'a'.repeat(64), 'b'.repeat(64), chair])).id;
    expect((await one(
      `SELECT outcome FROM pmo_decision_register WHERE steering_decision_id = $1`, [decision])).outcome)
      .toBe('approved');
    expect((await one(
      `SELECT status, steering_decision_id FROM plc_decisions WHERE id = $1`, [routedProposal.id]))
      ).toMatchObject({ status: 'approved', steering_decision_id: decision });
    expect((await one(
      `SELECT decision FROM plc22_initiation_decisions WHERE steering_decision_id = $1`, [decision])).decision)
      .toBe('approved');
    // No loop: the routed legacy rows did not spawn second steering rows.
    expect((await one(
      `SELECT count(*)::int AS n FROM steering_decisions WHERE submission_id = $1`, [submission])).n).toBe(1);
  });

  it('settings switch stops mirroring and the backfill door relinks after re-enable', async () => {
    const TAG = randomBytes(3).toString('hex').toUpperCase();
    const admin = (await makeAdmin(db)).id;
    const decider = (await makeUser(db)).id;
    const prev = (await one(`SELECT value FROM settings WHERE key = 'steering.unification'`)).value;
    try {
      await db.query(
        `UPDATE settings SET value = value || '{"enabled":false}'::jsonb WHERE key = 'steering.unification'`);
      const register = (await one(
        `INSERT INTO pmo_decision_register (kind, subject_key, decided_by, outcome, rationale)
         VALUES ('other', $1, $2, 'deferred', 'Deferred while unification is switched off')
         RETURNING id`, [`off-${TAG}`, decider])).id;
      expect((await one(
        `SELECT steering_decision_id FROM pmo_decision_register WHERE id = $1`, [register]))
        .steering_decision_id).toBeNull();
      await db.query(
        `UPDATE settings SET value = value || '{"enabled":true}'::jsonb WHERE key = 'steering.unification'`);
      await beginAs(db, admin);
      const status = (await one(`SELECT steering_unification_backfill('wave 5a test backfill') AS s`)).s;
      expect(status.sources.pmo_decision_register.linked)
        .toBe(status.sources.pmo_decision_register.total);
      expect((await one(
        `SELECT steering_decision_id FROM pmo_decision_register WHERE id = $1`, [register]))
        .steering_decision_id).toBeTruthy();
      // Idempotent: a second backfill creates no second decision.
      await one(`SELECT steering_unification_backfill('wave 5a test backfill again') AS s`);
      expect((await one(
        `SELECT count(*)::int AS n FROM steering_decisions
          WHERE origin_source = 'pmo_decision_register' AND origin_ref = $1`, [register])).n).toBe(1);
    } finally {
      await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'steering.unification'`,
        [JSON.stringify(prev)]);
    }
  });
});
