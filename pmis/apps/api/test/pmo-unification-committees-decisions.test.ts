import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { beginAs, makeAdmin, makeUser, startApp, superDb } from './helpers';

/** Migration 12623 (wave 5a): committees and decisions unified behind steering_*
 * as the one actual reference. The nine scattered tables keep their rows and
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

describe('PMO unification committees and decisions (12623)', () => {
  it('within PMO delegation the PMO decides with conditions, effects and central notice', async () => {
    const TAG = randomBytes(3).toString('hex').toLowerCase();
    const presenter = (await makeUser(db)).id;
    const chair = (await makeUser(db)).id;
    const pmo = (await makeUser(db)).id;
    const committee = (await one(
      `INSERT INTO steering_committees (code, name_en) VALUES ($1, $2) RETURNING id`,
      [`w5d-${TAG}`, `Wave5a delegation ${TAG}`])).id;
    await db.query(
      `INSERT INTO steering_committee_members (committee_id, user_id, role) VALUES
       ($1, $2, 'chair'), ($1, $3, 'pmo_secretary')`, [committee, chair, pmo]);
    await db.query('BEGIN');
    await beginAs(db, presenter);
    const proposal = (await one(
      `SELECT steering_route_proposal($1::jsonb, 'wave 5a delegated proposal') AS j`,
      [JSON.stringify({
        committee_id: committee, kind: 'plan', title: `Delegated plan ${TAG}`,
        deviation_summary: 'Deviation stated', risks_summary: 'Risks stated',
        options_summary: 'Options stated', recommendation: 'Approve the plan',
        evidence: [{ kind: 'plan', ref: `plan-${TAG}`, content_text: `evidence ${TAG}` }],
      })])).j;
    expect(proposal.stage).toBe('within_delegation');
    expect(proposal.next_level).toBe('pmo');
    const sid = proposal.submission_id as string;
    expect((await one(
      `SELECT count(*)::int AS n FROM steering_notifications
        WHERE submission_id = $1 AND user_id = $2 AND event_kind = 'within_delegation'`,
      [sid, pmo])).n).toBe(1);
    await beginAs(db, pmo);
    await db.query('SAVEPOINT no_conditions');
    await expect(db.query(
      `SELECT steering_route_decision($1::jsonb, 'wave 5a delegated no conditions')`,
      [JSON.stringify({ submission_id: sid, outcome: 'approved_with_conditions',
        rationale: 'Approved if the permit lands' })]))
      .rejects.toThrow(/conditions_required/);
    await db.query('ROLLBACK TO SAVEPOINT no_conditions');
    const decision = (await one(
      `SELECT steering_route_decision($1::jsonb, 'wave 5a delegated decision') AS j`,
      [JSON.stringify({ submission_id: sid, outcome: 'approved_with_conditions',
        rationale: 'Approved if the permit lands',
        actions: [{ kind: 'condition', title: `Permit condition ${TAG}`, owner_id: presenter }] })])).j;
    expect(decision.stage).toBe('decided');
    expect(decision.returned_to_id).toBe(presenter);
    expect(decision.pmo_register_id).toBeTruthy();
    expect((await one(
      `SELECT status FROM plc_decisions WHERE steering_submission_id = $1`, [sid])).status)
      .toBe('approved');
    expect((await one(
      `SELECT count(*)::int AS n FROM steering_actions WHERE decision_id = $1`,
      [decision.decision_id])).n).toBe(1);
    expect((await one(
      `SELECT count(*)::int AS n FROM steering_effects
        WHERE decision_id = $1 AND effect_kind = 'next_level'`, [decision.decision_id])).n).toBe(1);
    expect((await one(
      `SELECT count(*)::int AS n FROM steering_notifications
        WHERE submission_id = $1 AND user_id = $2 AND event_kind = 'decision_approved'`,
      [sid, presenter])).n).toBe(1);
    await db.query('COMMIT');
  });

  it('mirrors all nine legacy tables into steering_* and links every row', async () => {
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
      `INSERT INTO pmo_decision_register (kind, subject_key, decided_by, outcome, rationale, conditions)
       VALUES ('investment', $1, $2, 'approved_with_conditions', 'Investment approved with permit condition', 'Permit condition')
       RETURNING id`, [`invest-${TAG}`, chair])).id;
    const registerLink = await one(
      `SELECT steering_decision_id FROM pmo_decision_register WHERE id = $1`, [register]);
    expect(registerLink.steering_decision_id).toBeTruthy();
    expect((await one(`SELECT outcome FROM steering_decisions WHERE id = $1`,
      [registerLink.steering_decision_id])).outcome).toBe('approved_with_conditions');

    // Votes on the plc_decisions proposal meet on the same steering submission.
    const plcVote = (await one(
      `INSERT INTO plc_decision_votes (decision_id, voter_id, role, vote, recorded_by)
       VALUES ($1, $2, 'member', 'approve', $3) RETURNING id, steering_vote_id`,
      [plc, member, chair]));
    const plcVoteLink = await one(
      `SELECT steering_vote_id, steering_submission_id FROM plc_decision_votes WHERE id = $1`,
      [plcVote.id]);
    expect(plcVoteLink.steering_vote_id).toBeTruthy();
    expect(plcVoteLink.steering_submission_id).toBe(plcLink.steering_submission_id);
    expect((await one(`SELECT choice FROM steering_votes WHERE id = $1`,
      [plcVoteLink.steering_vote_id])).choice).toBe('approve');

    const status = (await one(`SELECT steering_unification_status() AS s`)).s;
    for (const table of ['plc22_steering_committees', 'plc22_steering_members', 'plc22_steering_meetings',
      'plc22_steering_attendance', 'plc22_steering_votes', 'plc22_initiation_decisions',
      'plc_decisions', 'pmo_decision_register', 'plc_decision_votes']) {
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
      await db.query('BEGIN');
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
      await db.query('COMMIT');
    } finally {
      await db.query('ROLLBACK').catch(() => undefined);
      await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'steering.unification'`,
        [JSON.stringify(prev)]);
    }
  });
  it('unified doors walk project -> PMO -> committee and descend the decision on one trace', async () => {
    const TAG = randomBytes(3).toString('hex').toLowerCase();
    const presenter = (await makeUser(db)).id;
    const chair = (await makeUser(db)).id;
    const member = (await makeUser(db)).id;
    const pmo = (await makeUser(db)).id;
    const committee = (await one(
      `INSERT INTO steering_committees (code, name_en) VALUES ($1, $2) RETURNING id`,
      [`w5a-${TAG}`, `Wave5a chain ${TAG}`])).id;
    await db.query(
      `INSERT INTO steering_committee_members (committee_id, user_id, role) VALUES
       ($1, $2, 'chair'), ($1, $3, 'member'), ($1, $4, 'pmo_secretary')`,
      [committee, chair, member, pmo]);

    await db.query('BEGIN');
    await beginAs(db, presenter);
    const proposal = (await one(
      `SELECT steering_route_proposal($1::jsonb, 'wave 5a chain proposal') AS j`,
      [JSON.stringify({
        committee_id: committee, kind: 'plan', title: `Chain plan ${TAG}`,
        schedule_delta_days: 30,        deviation_summary: 'Deviation stated', risks_summary: 'Risks stated',
        options_summary: 'Options stated', recommendation: 'Approve the plan',
        evidence: [{ kind: 'plan', ref: `plan-${TAG}`, content_text: `evidence ${TAG}` }],
      })])).j;
    // The door enters at PMO review; it never jumps straight to committee.
    expect(proposal.stage).toBe('pmo_review');
    expect(proposal.plc_decision_id).toBeTruthy();
    expect(proposal.exceeds_pmo_delegation).toBe(true);
    const sid = proposal.submission_id as string;
    // Central notifications: PMO is notified of the routed file at once.
    expect((await one(
      `SELECT count(*)::int AS n FROM steering_notifications
        WHERE submission_id = $1 AND user_id = $2 AND event_kind = 'submitted'`,
      [sid, pmo])).n).toBe(1);
    expect((await one(
      `SELECT count(*)::int AS n FROM notifications
        WHERE user_id = $1 AND link LIKE '%' || $2 || '%'`, [pmo, sid])).n).toBeGreaterThan(0);

    // No decision before the chain reaches the committee, even for the chair.
    await beginAs(db, chair);
    await db.query('SAVEPOINT early_decision');
    await expect(db.query(
      `SELECT steering_route_decision($1::jsonb, 'wave 5a early decision')`,
      [JSON.stringify({ submission_id: sid, outcome: 'approved', rationale: 'Too early' })]))
      .rejects.toThrow(/decision only at committee/);
    await db.query('ROLLBACK TO SAVEPOINT early_decision');

    // PMO review passes the complete file up to the committee.
    await beginAs(db, pmo);
    await one(`SELECT steering_review($1, $2::jsonb, 'wave 5a pmo pass') AS j`,
      [sid, JSON.stringify({ outcome: 'pass' })]);
    expect((await one(`SELECT stage FROM steering_submissions WHERE id = $1`, [sid])).stage)
      .toBe('committee');

    // A vote cast on steering_* is the same vote in plc_decision_votes.
    const vote = (await one(
      `INSERT INTO steering_votes (submission_id, seat_user_id, voter_id, choice)
       VALUES ($1, $2, $2, 'approve') RETURNING id`, [sid, chair])).id;
    await db.query(
      `INSERT INTO steering_votes (submission_id, seat_user_id, voter_id, choice)
       VALUES ($1, $2, $2, 'approve')`, [sid, member]);
    expect((await one(
      `SELECT vote FROM plc_decision_votes WHERE steering_vote_id = $1`, [vote])).vote)
      .toBe('approve');

    // The chair records the decision; it descends to the presenter with an
    // acknowledgement deadline and closes the plc proposal with one trace.
    await beginAs(db, chair);
    const decision = (await one(
      `SELECT steering_route_decision($1::jsonb, 'wave 5a committee decision') AS j`,
      [JSON.stringify({ submission_id: sid, outcome: 'approved', rationale: 'Approved by the committee' })])).j;
    expect(decision.stage).toBe('decided');
    expect(decision.returned_to_id).toBe(presenter);
    expect(decision.ack_deadline).toBeTruthy();
    expect(decision.pmo_register_id).toBeTruthy();
    // The decision descends centrally: the presenter is notified to acknowledge.
    expect((await one(
      `SELECT count(*)::int AS n FROM steering_notifications
        WHERE submission_id = $1 AND user_id = $2 AND event_kind = 'decision_approved'`,
      [sid, presenter])).n).toBe(1);
    expect((await one(
      `SELECT status FROM plc_decisions WHERE id = $1`, [proposal.plc_decision_id])).status)
      .toBe('approved');
    const events = (await db.query(
      `SELECT event FROM steering_events WHERE submission_id = $1 ORDER BY seq`, [sid])).rows
      .map((r: { event: string }) => r.event);
    expect(events).toContain('proposal_routed');
    expect(events).toContain('decision_routed');
    expect((await one(
      `SELECT count(*)::int AS n FROM audit_log
        WHERE entity_id IN ($1, $2) AND action IN ('steering_route_proposal','steering_route_decision')`,
      [sid, decision.decision_id])).n).toBe(2);
    await db.query('COMMIT');
  });

  it('propagates updates both directions and cross-fills the PMO register', async () => {
    const TAG = randomBytes(3).toString('hex').toLowerCase();
    const chair = (await makeUser(db)).id;
    const member = (await makeUser(db)).id;
    const committee = (await one(
      `INSERT INTO steering_committees (code, name_en) VALUES ($1, $2) RETURNING id`,
      [`w5u-${TAG}`, `Wave5a updates ${TAG}`])).id;
    const submission = (await one(
      `INSERT INTO steering_submissions (committee_id, kind, title, presenter_id, stage)
       VALUES ($1, 'plan', $2, $3, 'committee') RETURNING id`,
      [committee, `Update plan ${TAG}`, chair])).id;
    const plc = (await one(
      `SELECT id FROM plc_decisions WHERE steering_submission_id = $1`, [submission])).id;

    // Title edits read the same on both sides of the one reference.
    await db.query(`UPDATE steering_submissions SET title = $1 WHERE id = $2`,
      [`Update plan renamed ${TAG}`, submission]);
    expect((await one(`SELECT title FROM plc_decisions WHERE id = $1`, [plc])).title)
      .toBe(`Update plan renamed ${TAG}`);
    await db.query(`UPDATE plc_decisions SET title = $1 WHERE id = $2`,
      [`Update plan legacy ${TAG}`, plc]);
    expect((await one(`SELECT title FROM steering_submissions WHERE id = $1`, [submission])).title)
      .toBe(`Update plan legacy ${TAG}`);
    // The plc register being open never pulls the chain stage around.
    expect((await one(`SELECT stage FROM steering_submissions WHERE id = $1`, [submission])).stage)
      .toBe('committee');

    // Re-votes propagate steering -> plc and plc -> steering.
    const vote = (await one(
      `INSERT INTO steering_votes (submission_id, seat_user_id, voter_id, choice)
       VALUES ($1, $2, $2, 'approve') RETURNING id`, [submission, member])).id;
    await db.query(`UPDATE steering_votes SET choice = 'reject' WHERE id = $1`, [vote]);
    expect((await one(
      `SELECT vote FROM plc_decision_votes WHERE steering_vote_id = $1`, [vote])).vote)
      .toBe('reject');
    await db.query(
      `UPDATE plc_decision_votes SET vote = 'approve' WHERE steering_vote_id = $1`, [vote]);
    expect((await one(`SELECT choice FROM steering_votes WHERE id = $1`, [vote])).choice)
      .toBe('approve');

    // A legacy plc verdict cross-fills the PMO register through steering_*.
    await db.query(
      `UPDATE plc_decisions SET status = 'approved', decided_at = now() WHERE id = $1`, [plc]);
    const steeringDecision = (await one(
      `SELECT steering_decision_id FROM plc_decisions WHERE id = $1`, [plc])).steering_decision_id;
    expect(steeringDecision).toBeTruthy();
    expect((await one(
      `SELECT outcome FROM pmo_decision_register WHERE steering_decision_id = $1`,
      [steeringDecision])).outcome).toBe('approved');
    expect((await one(`SELECT stage FROM steering_submissions WHERE id = $1`, [submission])).stage)
      .toBe('decided');

    // A superseding native decision replaces the verdict in every register.
    await db.query(
      `UPDATE steering_decisions SET status = 'superseded' WHERE id = $1`, [steeringDecision]);
    const second = (await one(
      `INSERT INTO steering_decisions
         (submission_id, outcome, rationale, evidence_pack_sha256, decision_sha256, signed_by, signed_at)
       VALUES ($1, 'rejected', 'Rejected on the second unified reading', $2, $3, $4, now())
       RETURNING id`, [submission, 'c'.repeat(64), 'd'.repeat(64), chair])).id;
    expect(await one(
      `SELECT status, steering_decision_id FROM plc_decisions WHERE id = $1`, [plc]))
      .toMatchObject({ status: 'rejected', steering_decision_id: second });
    expect((await one(
      `SELECT outcome FROM pmo_decision_register WHERE steering_decision_id = $1`, [second])).outcome)
      .toBe('rejected');
    // Still one proposal, no loop-spawned duplicates.
    expect((await one(
      `SELECT count(*)::int AS n FROM plc_decisions WHERE steering_submission_id = $1`,
      [submission])).n).toBe(1);
    expect((await one(
      `SELECT count(*)::int AS n FROM plc_decision_votes WHERE decision_id = $1`, [plc])).n).toBe(1);
  });

  it('replays routed proposals and decisions idempotently, keeps full fields, and mirrors deletes softly', async () => {
    const TAG = randomBytes(3).toString('hex').toLowerCase();
    const presenter = (await makeUser(db)).id;
    const chair = (await makeUser(db)).id;
    const pmo = (await makeUser(db)).id;
    const committee = (await one(
      `INSERT INTO steering_committees (code, name_en) VALUES ($1, $2) RETURNING id`,
      [`w5i-${TAG}`, `Wave5a idempotency ${TAG}`])).id;
    await db.query(
      `INSERT INTO steering_committee_members (committee_id, user_id, role) VALUES
       ($1, $2, 'chair'), ($1, $3, 'pmo_secretary')`, [committee, chair, pmo]);
    await db.query('BEGIN');
    await beginAs(db, presenter);
    const body = {
      committee_id: committee, kind: 'plan', title: `Idempotent plan ${TAG}`,
      deviation_summary: 'Deviation stated', risks_summary: 'Risks stated',
      options_summary: 'Options stated', recommendation: 'Approve the plan',
      baseline_ref: `base-${TAG}`, change_request_ref: `cr-${TAG}`,
      milestone_code: `ms-${TAG}`, proposed_baseline_date: '2027-01-15',
      idempotency_key: `w5i-proposal-${TAG}`,
      evidence: [{ kind: 'plan', ref: `plan-${TAG}`, content_text: `evidence ${TAG}` }],
    };
    const first = (await one(
      `SELECT steering_route_proposal($1::jsonb, 'wave 5a idempotent proposal') AS j`,
      [JSON.stringify(body)])).j;
    const replay = (await one(
      `SELECT steering_route_proposal($1::jsonb, 'wave 5a idempotent proposal replay') AS j`,
      [JSON.stringify(body)])).j;
    expect(replay.submission_id).toBe(first.submission_id);
    expect(replay.idempotent_replay).toBe(true);
    const stored = await one(
      `SELECT baseline_ref, change_request_ref, milestone_code,
              proposed_baseline_date::text AS proposed_baseline_date, summary
         FROM steering_submissions WHERE id = $1`, [first.submission_id]);
    expect(stored).toMatchObject({
      baseline_ref: `base-${TAG}`, change_request_ref: `cr-${TAG}`,
      milestone_code: `ms-${TAG}`, proposed_baseline_date: '2027-01-15',
    });
    expect(stored.summary).toContain('Deviation stated');
    expect((await one(
      `SELECT count(*)::int AS n FROM steering_submissions WHERE idempotency_key = $1`,
      [`w5i-proposal-${TAG}`])).n).toBe(1);

    // Within-delegation decision replay returns the same decision, not a second.
    await beginAs(db, pmo);
    const decisionBody = {
      submission_id: first.submission_id, outcome: 'approved',
      rationale: 'Approved within delegation', idempotency_key: `w5i-decision-${TAG}`,
    };
    const decision = (await one(
      `SELECT steering_route_decision($1::jsonb, 'wave 5a idempotent decision') AS j`,
      [JSON.stringify(decisionBody)])).j;
    const decisionReplay = (await one(
      `SELECT steering_route_decision($1::jsonb, 'wave 5a idempotent decision replay') AS j`,
      [JSON.stringify(decisionBody)])).j;
    expect(decisionReplay.decision_id).toBe(decision.decision_id);
    expect(decisionReplay.idempotent_replay).toBe(true);
    expect((await one(
      `SELECT count(*)::int AS n FROM steering_decisions WHERE idempotency_key = $1`,
      [`w5i-decision-${TAG}`])).n).toBe(1);
    await db.query('COMMIT');

    // Delete lifecycle: a deleted legacy proposal withdraws the steering
    // file (history kept), and a deleted steering vote removes its mirrors.
    const submission = (await one(
      `INSERT INTO steering_submissions (committee_id, kind, title, presenter_id, stage)
       VALUES ($1, 'plan', $2, $3, 'committee') RETURNING id`,
      [committee, `Delete lifecycle ${TAG}`, presenter])).id;
    const plc = (await one(
      `SELECT id FROM plc_decisions WHERE steering_submission_id = $1`, [submission])).id;
    const vote = (await one(
      `INSERT INTO steering_votes (submission_id, seat_user_id, voter_id, choice)
       VALUES ($1, $2, $2, 'approve') RETURNING id`, [submission, chair])).id;
    expect((await one(
      `SELECT count(*)::int AS n FROM plc_decision_votes WHERE steering_vote_id = $1`,
      [vote])).n).toBe(1);
    await db.query(`DELETE FROM steering_votes WHERE id = $1`, [vote]);
    expect((await one(
      `SELECT count(*)::int AS n FROM plc_decision_votes WHERE steering_vote_id = $1`,
      [vote])).n).toBe(0);
    await db.query(`DELETE FROM plc_decisions WHERE id = $1`, [plc]);
    expect((await one(
      `SELECT stage FROM steering_submissions WHERE id = $1`, [submission])).stage)
      .toBe('withdrawn');

    // A deleted legacy committee disables its steering committee; the member
    // seat ends instead of being resurrected by the mirror.
    const pkg = (await one(
      `INSERT INTO plc22_initiation_packages (code, created_by) VALUES ($1, $2) RETURNING id`,
      [`W5I-${TAG.toUpperCase()}`, chair])).id;
    const legacyCommittee = (await one(
      `INSERT INTO plc22_steering_committees (package_id, status, chair_user_id)
       VALUES ($1, 'active', $2) RETURNING id`, [pkg, chair])).id;
    const steeringCommittee = (await one(
      `SELECT steering_committee_id FROM plc22_steering_committees WHERE id = $1`,
      [legacyCommittee])).steering_committee_id as string;
    await db.query(
      `INSERT INTO plc22_steering_members (committee_id, user_id, interest, voting)
       VALUES ($1, $2, 'finance', true)`, [legacyCommittee, presenter]);
    await db.query(
      `DELETE FROM plc22_steering_members WHERE committee_id = $1 AND user_id = $2`,
      [legacyCommittee, presenter]);
    expect((await one(
      `SELECT status FROM steering_committee_members WHERE committee_id = $1 AND user_id = $2`,
      [steeringCommittee, presenter])).status).toBe('ended');
    await db.query(`DELETE FROM plc22_steering_committees WHERE id = $1`, [legacyCommittee]);
    expect((await one(
      `SELECT enabled FROM steering_committees WHERE id = $1`, [steeringCommittee])).enabled)
      .toBe(false);
  });

});
