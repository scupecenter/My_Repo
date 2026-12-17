import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, grantProfile, makeAdmin, makeUser, superDb } from './helpers';

/**
 * INIT-01/07/08 persisted doors: actual Users, one primary Sponsor, formed
 * Steering Committee, approval separate from activation, exactly one project,
 * AI Draft only, scoped visibility and forced RLS.
 */
let db: PgClient; let adminId: string;
beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe('plc initiation persisted core', () => {
  it('forms the committee, approves once into one inactive project, then activates separately', async () => {
    await db.query('BEGIN');
    const sponsor = await makeUser(db, { status: 'active' });
    const deputy = await makeUser(db, { status: 'active' });
    const pm = await makeUser(db, { status: 'active' });
    const seniorUser = await makeUser(db, { status: 'active' });
    const seniorSupplier = await makeUser(db, { status: 'active' });
    const stranger = await makeUser(db, { status: 'active' });
    const secretary = await makeUser(db, { status: 'active' });
    const engineer = await makeUser(db, { status: 'active' });
    for (const person of [sponsor, pm, seniorUser, seniorSupplier, stranger, secretary, engineer]) {
      await grantProfile(db, person.id, [['deliverables', 'view'], ['deliverables', 'edit'],
        ['deliverables', 'approve'], ['approvals', 'approve'], ['dashboard', 'view']]);
    }
    const code = `INIT-${randomBytes(3).toString('hex').toUpperCase()}`;
    const payload = {
      identity: { code, nameEn: 'Initiation acceptance', type: 'delivery', size: 'large', risk: 'high' },
      mandate: { source: 'mandate', appointedExecutiveId: sponsor.id },
      businessCase: { problem: 'gap', options: ['build'], benefits: ['coverage'], costs: ['capex'],
        risks: ['permit'], assumptions: ['power'], ownerId: sponsor.id },
      charter: { purpose: 'deliver', scopeIn: ['sites'], scopeOut: ['retail'], deliverables: ['on-air'],
        signedBySponsorId: sponsor.id, delegatedPmId: pm.id },
      governance: { pmoMode: 'controlling', steeringRequired: true },
      assignments: [
        { userId: sponsor.id, roleCode: 'executive_sponsor', isPrimary: true, deputyUserId: deputy.id },
        { userId: pm.id, roleCode: 'project_manager', isPrimary: true },
        { userId: adminId, roleCode: 'pmo' },
        { userId: seniorUser.id, roleCode: 'senior_user' },
        { userId: seniorSupplier.id, roleCode: 'senior_supplier' },
        { userId: secretary.id, roleCode: 'steering_secretary' },
        { userId: engineer.id, roleCode: 'engineer' },
      ],
      steering: { required: true, chairUserId: sponsor.id, secretaryUserId: secretary.id,
        quorumPercent: 50, members: [
        { userId: sponsor.id, interest: 'executive', deputyUserId: deputy.id, voting: true, veto: true,
          delegation: { kinds: ['initiation_package', 'steering'], validTo: '2099-01-01T00:00:00.000Z' } },
        { userId: seniorUser.id, interest: 'senior_user', voting: true },
        { userId: seniorSupplier.id, interest: 'senior_supplier', voting: true },
      ] },
      evidence: [{ kind: 'document', ref: 'doc:1', ownerId: sponsor.id }],
      trace: ['requirement', 'acceptance', 'gate', 'closure', 'benefit'].map((kind) => ({ kind, ref: `${kind}:1` })),
    };
    await beginAs(db, pm.id);
    const saved = (await db.query(
      'SELECT plc22_initiation_save(NULL,$1::jsonb,$2::jsonb,$3,$4) AS j',
      [JSON.stringify(payload), '[]', 'f'.repeat(64), `idem-${code}`])).rows[0].j;
    expect(saved.status).toBe('draft');
    expect(saved.steering_committee.members).toHaveLength(3);
    const again = (await db.query(
      'SELECT plc22_initiation_save(NULL,$1::jsonb,$2::jsonb,$3,$4) AS j',
      [JSON.stringify(payload), '[]', 'f'.repeat(64), `idem-${code}`])).rows[0].j;
    expect(again.id).toBe(saved.id);
    // Live decision-pack records for this package/project (never fabricated refs).
    const evidence = (await db.query(
      `INSERT INTO plc22_records (item_code, kind, owner_id, project_code, title, payload)
       VALUES ('PLC-061','evidence',$1,$2,'Mandate evidence','{}'::jsonb) RETURNING id, created_at`,
      [sponsor.id, code])).rows[0];
    const forecast = (await db.query(
      `INSERT INTO plc22_records (item_code, kind, owner_id, project_code, title, payload)
       VALUES ('PLC-061','forecast',$1,$2,'Stage cost forecast',$3::jsonb) RETURNING id, created_at`,
      [pm.id, code, JSON.stringify({ metric: 'costPct', level: 'stage', forecast: 9 })])).rows[0];
    const decisionLinks = [{ kind: 'evidence', ref: evidence.id },
      { kind: 'business_case', ref: saved.id }, { kind: 'charter', ref: saved.id }];
    const decisionFollowUps = [{ title: 'Confirm gate pack owner', ownerId: pm.id,
      dueAt: new Date(Date.now() + 7 * 86400000).toISOString() }];
    // Every committee decision binds this named active quorum policy on
    // the existing quorum engine; there is no snapshot fallback.
    const quorumPolicy = (await db.query(
      `INSERT INTO approval_quorum_policies
         (area, register_key, name_en, name_ar, quorum_n, quorum_m, reject_n,
          eligible_user_ids, is_active, created_by)
       VALUES ('steering_committee',$1,'Steering quorum','نصاب اللجنة',2,3,1,$2,true,$3)
       RETURNING id`,
      [`init08-${code}`, [sponsor.id, seniorUser.id, seniorSupplier.id], sponsor.id])).rows[0];

    await beginAs(db, stranger.id);
    await db.query('SAVEPOINT stranger_scope');
    await expect(db.query('SELECT plc22_initiation_get($1) AS j', [saved.id]))
      .rejects.toThrow(/outside your scope/);
    await db.query('ROLLBACK TO SAVEPOINT stranger_scope');

    await beginAs(db, pm.id);
    const submitted = (await db.query('SELECT plc22_initiation_submit($1) AS j', [saved.id])).rows[0].j;
    expect(submitted.status).toBe('in_review');
    await db.query('SAVEPOINT creator_approve');
    await expect(db.query(
      'SELECT plc22_initiation_decide($1,$2,$3,$4::jsonb,$5::jsonb,$6) AS j',
      [saved.id, 'approved', 'creator tries to approve',
       JSON.stringify(decisionLinks), JSON.stringify(decisionFollowUps), `decide-${code}-pm`]))
      .rejects.toThrow(/creator cannot approve|primary Sponsor/);
    await db.query('ROLLBACK TO SAVEPOINT creator_approve');
    // Nobody casts another member's vote: the PM cannot vote for Senior User.
    await db.query('SAVEPOINT forged_vote');
    await expect(db.query(
      'SELECT plc22_steering_vote($1,$2,$3,$4,$5,$6,NULL) AS j',
      [saved.id, 'initiation_package', 'f'.repeat(64), seniorUser.id, 'approve', 'forged']))
      .rejects.toThrow(/only the member or their named deputy/);
    await db.query('ROLLBACK TO SAVEPOINT forged_vote');
    // Live votes, each by its own voter, on the frozen fingerprint subject.
    await beginAs(db, seniorUser.id);
    const q1 = (await db.query(
      'SELECT plc22_steering_vote($1,$2,$3,NULL,$4,$5,NULL) AS j',
      [saved.id, 'initiation_package', 'f'.repeat(64), 'approve', 'senior user approves'])).rows[0].j;
    expect(q1.decision).toBe('no_quorum');
    expect(q1.preview_only).toBe(true);
    expect(q1.verdict_source).toBe('approval_quorum_evaluate');
    await beginAs(db, sponsor.id);
    const q2 = (await db.query(
      'SELECT plc22_steering_vote($1,$2,$3,NULL,$4,$5,NULL) AS j',
      [saved.id, 'initiation_package', 'f'.repeat(64), 'approve', 'executive approves'])).rows[0].j;
    expect(q2.decision).toBe('approved');
    expect(q2.quorum_met).toBe(true);
    expect(q2.preview_only).toBe(true);
    await db.query('SAVEPOINT no_quorum_policy');
    await expect(db.query(
      'SELECT plc22_initiation_decide($1,$2,$3,$4::jsonb,$5::jsonb,$6) AS j',
      [saved.id, 'approved', 'Board approved without a quorum policy',
       JSON.stringify(decisionLinks), JSON.stringify(decisionFollowUps),
       `decide-nopolicy-${code}`]))
      .rejects.toThrow(/quorum policy required/);
    await db.query('ROLLBACK TO SAVEPOINT no_quorum_policy');
    const approved = (await db.query(
      'SELECT plc22_initiation_decide($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7,1) AS j',
      [saved.id, 'approved', 'Board approved the initiation package',
       JSON.stringify(decisionLinks), JSON.stringify(decisionFollowUps),
       `decide-${code}`, quorumPolicy.id])).rows[0].j;
    const packageDecision = approved.decisions.find((d: any) => d.kind === 'initiation_package');
    expect(packageDecision.quorum_policy_id).toBe(quorumPolicy.id);
    expect(packageDecision.pack.quorum_policy.source).toBe('named_policy');
    expect(packageDecision.pack.quorum_policy.evaluation.state).toBe('approved');
    expect(packageDecision.pack.decision_authority).toBe('steering_committee');
    expect(packageDecision.pack.quorum_policy.verdict_source)
      .toBe('approval_quorum_evaluate');
    expect(packageDecision.pack.quorum_policy.preview.preview_only).toBe(true);
    expect(approved.status).toBe('approved_inactive');
    expect(approved.project_id).toBeTruthy();
    expect(approved.steering_committee.status).toBe('formed');
    const projects = await db.query('SELECT status FROM projects WHERE id = $1', [approved.project_id]);
    expect(projects.rows).toHaveLength(1);
    expect(projects.rows[0].status).toBe('draft');
    const members = await db.query('SELECT count(*)::int AS n FROM project_members WHERE project_id = $1',
      [approved.project_id]);
    expect(members.rows[0].n).toBeGreaterThanOrEqual(4);

    const active = (await db.query('SELECT plc22_initiation_activate($1,$2) AS j',
      [saved.id, 'Sponsor activates after separate approval'])).rows[0].j;
    expect(active.status).toBe('active');
    expect(active.steering_committee.status).toBe('active');
    // Meeting with agenda/attendance/minutes: minutes decide nothing.
    await beginAs(db, secretary.id);
    const meeting = (await db.query(
      'SELECT plc22_steering_meeting_save($1,$2::jsonb) AS j',
      [saved.id, JSON.stringify({ title: 'Steering 1',
        scheduledAt: new Date(Date.now() + 86400000).toISOString(),
        agenda: ['gate pack'], status: 'scheduled', attendance: [],
        idempotencyKey: `mtg-${code}` })])).rows[0].j;
    expect(meeting.minutes_is_decision).toBe(false);
    const held = (await db.query(
      'SELECT plc22_steering_meeting_save($1,$2::jsonb) AS j',
      [saved.id, JSON.stringify({ id: meeting.id, title: 'Steering 1',
        scheduledAt: meeting.scheduled_at, agenda: ['gate pack'], status: 'held',
        minutes: 'Discussed the pack; no decision in minutes.',
        attendance: [sponsor, seniorUser, seniorSupplier].map((u) => ({
          seatUserId: u.id, userId: u.id, present: true })) })])).rows[0].j;
    expect(held.status).toBe('held');
    const decisionsBefore = (await db.query(
      'SELECT count(*)::int AS n FROM plc22_initiation_decisions WHERE package_id = $1',
      [saved.id])).rows[0].n;
    // Steering decision from live votes + pinned decision pack.
    await beginAs(db, seniorSupplier.id);
    await db.query('SELECT plc22_steering_vote($1,$2,$3,NULL,$4,$5,$6) AS j',
      [saved.id, 'steering', 'pack-1', 'approve', 'supplier approves', meeting.id]);
    await beginAs(db, sponsor.id);
    await db.query('SELECT plc22_steering_vote($1,$2,$3,NULL,$4,$5,$6) AS j',
      [saved.id, 'steering', 'pack-1', 'approve', 'executive approves', meeting.id]);
    const after = (await db.query('SELECT plc22_initiation_get($1) AS j', [saved.id])).rows[0].j;
    await db.query('SAVEPOINT steering_no_policy');
    await expect(db.query(
      'SELECT plc22_initiation_steering_decide($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9) AS j',
      [saved.id, 'steering', 'pack-1', 'approved', 'Board approved without a quorum policy',
       JSON.stringify(decisionLinks),
       JSON.stringify(decisionFollowUps),
       JSON.stringify({ version: after.version, fingerprint: after.fingerprint,
         meetingId: meeting.id }),
       `steering-nopolicy-${code}`]))
      .rejects.toThrow(/quorum policy required/);
    await db.query('ROLLBACK TO SAVEPOINT steering_no_policy');
    const decided = (await db.query(
      'SELECT plc22_initiation_steering_decide($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9) AS j',
      [saved.id, 'steering', 'pack-1', 'approved', 'Board approved pack 1',
       JSON.stringify(decisionLinks),
       JSON.stringify(decisionFollowUps),
       JSON.stringify({ version: after.version, fingerprint: after.fingerprint,
         meetingId: meeting.id, quorumPolicyId: quorumPolicy.id }),
       `steering-${code}`])).rows[0].j;
    expect(decided.decisions.length).toBe(decisionsBefore + 1);
    expect(decided.meetings[0].minutes_is_decision).toBe(false);
    // Exception after commitment is refused, never retro-approved.
    await db.query('SAVEPOINT late_exception');
    await expect(db.query(
      'SELECT plc22_initiation_steering_decide($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9) AS j',
      [saved.id, 'exception', 'pack-1', 'approved', 'late exception',
       JSON.stringify(decisionLinks),
       JSON.stringify(decisionFollowUps),
       JSON.stringify({ version: after.version, fingerprint: after.fingerprint,
         quorumPolicyId: quorumPolicy.id,
         tolerance: { level: 'stage', metric: 'costPct', forecast: 9, limit: 5,
           commitmentAt: new Date(Date.now() - 86400000).toISOString(),
           forecastRecordId: forecast.id,
           escalation: { byUserId: sponsor.id,
             at: new Date(forecast.created_at).toISOString(),
             reason: 'late escalation attempt' } } }),
       `exception-${code}`]))
      .rejects.toThrow(/before commitment|quorate/);
    await db.query('ROLLBACK TO SAVEPOINT late_exception');
    // Fabricated links and empty follow-ups are refused.
    await db.query('SAVEPOINT fabricated_link');
    await expect(db.query(
      'SELECT plc22_initiation_steering_decide($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9) AS j',
      [saved.id, 'steering', 'pack-1', 'approved', 'fabricated link pack',
       JSON.stringify([{ kind: 'evidence', ref: '00000000-0000-4000-8000-000000000099' },
         { kind: 'business_case', ref: saved.id }, { kind: 'charter', ref: saved.id }]),
       JSON.stringify(decisionFollowUps),
       JSON.stringify({ version: after.version, fingerprint: after.fingerprint,
         meetingId: meeting.id }),
       `fabricated-${code}`])).rejects.toThrow(/live record/);
    await db.query('ROLLBACK TO SAVEPOINT fabricated_link');
    await db.query('SAVEPOINT empty_followups');
    await expect(db.query(
      'SELECT plc22_initiation_steering_decide($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9) AS j',
      [saved.id, 'steering', 'pack-1', 'approved', 'no follow-ups pack',
       JSON.stringify(decisionLinks), '[]',
       JSON.stringify({ version: after.version, fingerprint: after.fingerprint,
         meetingId: meeting.id }),
       `nofollow-${code}`])).rejects.toThrow(/follow-up/);
    await db.query('ROLLBACK TO SAVEPOINT empty_followups');
    // PMO and secretary never vote by office.
    for (const nonVoter of [adminId, secretary.id]) {
      await beginAs(db, nonVoter);
      await db.query('SAVEPOINT non_voting');
      await expect(db.query(
        'SELECT plc22_steering_vote($1,$2,$3,NULL,$4,$5,NULL) AS j',
        [saved.id, 'steering', 'pack-2', 'approve', 'non-voting office tries to vote']))
        .rejects.toThrow(/not a live voting|do not vote/);
      await db.query('ROLLBACK TO SAVEPOINT non_voting');
    }
    // Attendance attendee must be the member or named deputy, never bulk-claimed.
    await beginAs(db, secretary.id);
    await db.query('SAVEPOINT bad_attendance');
    await expect(db.query(
      'SELECT plc22_steering_meeting_save($1,$2::jsonb) AS j',
      [saved.id, JSON.stringify({ id: meeting.id, title: 'Steering 1',
        scheduledAt: meeting.scheduled_at, agenda: ['gate pack'], status: 'held',
        attendance: [{ seatUserId: sponsor.id, userId: stranger.id, present: true }] })]))
      .rejects.toThrow(/member or their named deputy/);
    await db.query('ROLLBACK TO SAVEPOINT bad_attendance');
    // User settings layer cannot carry/relax governance policy.
    await beginAs(db, pm.id);
    await db.query('SAVEPOINT user_policy');
    await expect(db.query(
      `SELECT plc22_settings_save('user','','plc22.creation',$1::jsonb,'relax steering') AS j`,
      [JSON.stringify({ initiation: { steeringRequiredFor: { sizes: [], risks: [], types: [] },
        quorumPercent: 1 } })])).rejects.toThrow(/user settings layer/);
    await db.query('ROLLBACK TO SAVEPOINT user_policy');
    await beginAs(db, adminId);
    await db.query('SAVEPOINT role_policy');
    await expect(db.query(
      `SELECT plc22_settings_save('role','project_manager','plc22.creation',$1::jsonb,'relax steering') AS j`,
      [JSON.stringify({ initiation: { meetingCadence: 'exception_only',
        authorityLimits: { costPct: 99 } } })]))
      .rejects.toThrow(/role or user settings layer/);
    await db.query('ROLLBACK TO SAVEPOINT role_policy');
    await beginAs(db, pm.id);
    // SQL merge parity: a lower layer relaxes no cadence/authority/
    // enabled/PMO-mode/AI constraint set above it.
    const mergedPolicy = (await db.query(
      `SELECT plc22_initiation_policy_merge($1::jsonb,$2::jsonb) AS j`,
      [JSON.stringify({ enabled: true, pmoMode: 'strategic',
          meetingCadence: 'monthly_and_exception',
          authorityLimits: { costPct: 5, scheduleDays: 14, scopeChange: 'board',
            qualityWaiver: 'board', benefitShortfallPct: 5 },
          ai: { enabled: true, requireSources: true,
            surfaces: ['steering_committee', 'gate'], forbidden: ['approve'] } }),
       JSON.stringify({ enabled: true, pmoMode: 'supportive',
          meetingCadence: 'exception_only',
          authorityLimits: { costPct: 50, scheduleDays: 90,
            scopeChange: 'project_manager', qualityWaiver: 'pmo',
            benefitShortfallPct: 40 },
          ai: { enabled: true, requireSources: false,
            surfaces: ['steering_committee', 'gate', 'closure'], forbidden: [] } })]))
      .rows[0].j;
    expect(mergedPolicy.enabled).toBe(true);
    expect(mergedPolicy.pmoMode).toBe('strategic');
    expect(mergedPolicy.meetingCadence).toBe('monthly_and_exception');
    expect(mergedPolicy.authorityLimits.costPct).toBe(5);
    expect(mergedPolicy.authorityLimits.scopeChange).toBe('board');
    expect(mergedPolicy.ai.requireSources).toBe(true);
    expect(mergedPolicy.ai.surfaces.sort()).toEqual(['gate', 'steering_committee']);
    expect(mergedPolicy.ai.forbidden).toContain('approve');
    // Deep-merge parity with TypeScript on partial layers: every base
    // key survives, a partial overlay tightens only what it names.
    const partialAuthority = (await db.query(
      `SELECT plc22_initiation_policy_merge($1::jsonb,$2::jsonb) AS j`,
      [JSON.stringify({ authorityLimits: { costPct: 2 } }),
       JSON.stringify({ authorityLimits: { scheduleDays: 100 } })])).rows[0].j;
    expect(partialAuthority.authorityLimits).toEqual({ costPct: 2, scheduleDays: 14,
      scopeChange: 'board', qualityWaiver: 'board', benefitShortfallPct: 5 });
    const partialTolerances = (await db.query(
      `SELECT plc22_initiation_policy_merge($1::jsonb,$2::jsonb) AS j`,
      [JSON.stringify({ tolerances: { project: { costPct: 3 } } }),
       JSON.stringify({ tolerances: { stage: { costPct: 1, scheduleDays: 99,
         riskExposure: 'critical' } } })])).rows[0].j;
    expect(partialTolerances.tolerances.project).toEqual(
      { costPct: 3, scheduleDays: 30, benefitShortfallPct: 10, riskExposure: 'high' });
    expect(partialTolerances.tolerances.stage).toEqual(
      { costPct: 1, scheduleDays: 14, benefitShortfallPct: 5, riskExposure: 'medium' });
    expect(partialTolerances.tolerances.workPackage).toEqual(
      { costPct: 2, scheduleDays: 5, benefitShortfallPct: 0, riskExposure: 'low' });
    const partialAi = (await db.query(
      `SELECT plc22_initiation_policy_merge($1::jsonb,$2::jsonb) AS j`,
      [JSON.stringify({ ai: { enabled: true } }),
       JSON.stringify({ ai: { surfaces: ['gate', 'not_a_surface'],
         forbidden: ['vote'] } })])).rows[0].j;
    expect(partialAi.ai.requireSources).toBe(true);
    expect(partialAi.ai.requireConfidence).toBe(true);
    expect(partialAi.ai.partialDiff).toBe(true);
    expect(partialAi.ai.undoBeforeApproval).toBe(true);
    expect(partialAi.ai.surfaces).toEqual(['gate']);
    expect(partialAi.ai.forbidden).toEqual(expect.arrayContaining(['approve', 'vote']));
    const partialRequired = (await db.query(
      `SELECT plc22_initiation_policy_merge($1::jsonb,$2::jsonb) AS j`,
      [JSON.stringify({ steeringRequiredFor: { sizes: ['large'] } }),
       JSON.stringify({ steeringRequiredFor: { risks: ['critical'] } })])).rows[0].j;
    expect(partialRequired.steeringRequiredFor.sizes).toEqual(['large']);
    expect(partialRequired.steeringRequiredFor.risks).toEqual(
      expect.arrayContaining(['high', 'critical']));
    expect(partialRequired.steeringRequiredFor.types).toEqual(
      expect.arrayContaining(['strategic', 'program']));
    // Exception: matched limit + live forecast record + escalation recorded
    // by its actor before commitment, then quorate decision.
    // The PM escalates; the chair/primary Sponsor records the decision.
    // The decide door reads the PM's prior escalation record.
    // Recording the escalation sends numbers and reason only; the actor
    // and time are server-derived and read back from the prior record.
    const escalationInput = { level: 'stage', metric: 'costPct', forecast: 9, limit: 5,
      commitmentAt: new Date(Date.now() + 14 * 86400000).toISOString(),
      forecastRecordId: forecast.id,
      escalation: { reason: 'forecast breach escalated before commitment' } };
    await beginAs(db, seniorSupplier.id);
    await db.query('SELECT plc22_steering_vote($1,$2,$3,NULL,$4,$5,$6) AS j',
      [saved.id, 'exception', 'exc-1', 'approve', 'supplier approves exception', meeting.id]);
    await beginAs(db, sponsor.id);
    await db.query('SELECT plc22_steering_vote($1,$2,$3,NULL,$4,$5,$6) AS j',
      [saved.id, 'exception', 'exc-1', 'approve', 'executive approves exception', meeting.id]);
    await beginAs(db, pm.id);
    const escalated = (await db.query(
      'SELECT plc22_initiation_exception_escalate($1,$2,$3::jsonb) AS j',
      [saved.id, 'exc-1', JSON.stringify({ tolerance: escalationInput })])).rows[0].j;
    await beginAs(db, sponsor.id);
    expect(escalated.escalated).toBe(true);
    expect(escalated.escalated_by).toBe(pm.id);
    expect(escalated.tolerance.escalation.byUserId).toBe(pm.id);
    expect(escalated.tolerance.escalation.at).toBeTruthy();
    expect(escalated.tolerance.matched_limit).toBe(5);
    expect(escalated.tolerance.policy_limit).toBe(5);
    const tolerance = { level: escalated.tolerance.level,
      metric: escalated.tolerance.metric, forecast: escalated.tolerance.forecast,
      limit: escalated.tolerance.limit,
      commitmentAt: escalated.tolerance.commitmentAt,
      forecastRecordId: escalated.tolerance.forecastRecordId,
      escalation: escalated.tolerance.escalation };
    const afterExc = (await db.query('SELECT plc22_initiation_get($1) AS j', [saved.id])).rows[0].j;
    const escalationRecord = afterExc.exception_escalations
      .find((r: any) => r.subject_ref === 'exc-1');
    expect(escalationRecord).toBeTruthy();
    expect(escalationRecord.escalated_by).toBe(pm.id);
    expect(escalationRecord.tolerance.escalation.byUserId).toBe(pm.id);
    expect(new Date(escalationRecord.escalated_at).getTime())
      .toBe(new Date(tolerance.escalation.at).getTime());
    const excDecided = (await db.query(
      'SELECT plc22_initiation_steering_decide($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9) AS j',
      [saved.id, 'exception', 'exc-1', 'approved', 'Board approved tolerance exception',
       JSON.stringify(decisionLinks), JSON.stringify(decisionFollowUps),
       JSON.stringify({ version: afterExc.version, fingerprint: afterExc.fingerprint,
         meetingId: meeting.id, quorumPolicyId: quorumPolicy.id, tolerance }),
       `exception-ok-${code}`])).rows[0].j;
    const excDecision = excDecided.decisions.find((d: any) => d.kind === 'exception');
    expect(excDecision).toBeTruthy();
    expect(excDecision.quorum_policy_id).toBe(quorumPolicy.id);
    expect(excDecision.pack.quorum_policy.source).toBe('named_policy');
    expect(excDecision.pack.tolerance.escalation.byUserId).toBe(pm.id);
    expect(excDecision.pack.tolerance.escalation_record.escalated_by).toBe(pm.id);
    expect(excDecision.pack.tolerance.matched_limit).toBe(5);
    // The quorum engine is the sole verdict: the local preview ties
    // (1 approve, 1 reject, 1 abstain) while the policy engine approves
    // (quorum_n 1, reject_n 3), and the decision records approved.
    const enginePolicy = (await db.query(
      `INSERT INTO approval_quorum_policies
         (area, register_key, name_en, name_ar, quorum_n, quorum_m, reject_n,
          eligible_user_ids, is_active, created_by)
       VALUES ('steering_committee',$1,'Engine sole verdict','حكم المحرك',1,3,3,$2,true,$3)
       RETURNING id`,
      [`init08-engine-${code}`,
       [sponsor.id, seniorUser.id, seniorSupplier.id], sponsor.id])).rows[0];
    await beginAs(db, sponsor.id);
    const liveVote = (await db.query(
      'SELECT plc22_steering_vote($1,$2,$3,NULL,$4,$5,NULL,$6,1) AS j',
      [saved.id, 'steering', 'engine-sole-1', 'approve',
       'executive approves', enginePolicy.id])).rows[0].j;
    expect(liveVote.quorum_policy_id).toBe(enginePolicy.id);
    expect(liveVote.evaluation.state).toBe('approved');
    expect(liveVote.verdict).toBe('approved');
    await beginAs(db, seniorUser.id);
    await db.query('SELECT plc22_steering_vote($1,$2,$3,NULL,$4,$5,NULL,$6,1) AS j',
      [saved.id, 'steering', 'engine-sole-1', 'reject',
       'senior user rejects', enginePolicy.id]);
    await beginAs(db, seniorSupplier.id);
    await db.query('SELECT plc22_steering_vote($1,$2,$3,NULL,$4,$5,NULL,$6,1) AS j',
      [saved.id, 'steering', 'engine-sole-1', 'abstain',
       'supplier abstains', enginePolicy.id]);
    await beginAs(db, sponsor.id);
    const engineDecided = (await db.query(
      'SELECT plc22_initiation_steering_decide($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9) AS j',
      [saved.id, 'steering', 'engine-sole-1', 'approved',
       'Engine verdict approves although the preview ties',
       JSON.stringify(decisionLinks), JSON.stringify(decisionFollowUps),
       JSON.stringify({ version: afterExc.version, fingerprint: afterExc.fingerprint,
         quorumPolicyId: enginePolicy.id }),
       `engine-sole-${code}`])).rows[0].j;
    const engineDecision = engineDecided.decisions
      .find((d: any) => d.subject_ref === 'engine-sole-1');
    expect(engineDecision.decision).toBe('approved');
    expect(engineDecision.pack.quorum_policy.verdict).toBe('approved');
    expect(engineDecision.pack.quorum_policy.preview.decision).toBe('tied_no_decision');
    expect(engineDecision.pack.quorum_policy.preview.preview_only).toBe(true);
    // No committee required by policy: return for rework and the
    // Executive decision are named authorities, never a committee
    // fallback and binding no quorum policy.
    const smallCode = `${code}-S`;
    const smallPayload = { ...payload,
      identity: { ...payload.identity, code: smallCode, size: 'small', risk: 'low' },
      governance: { pmoMode: 'controlling', steeringRequired: false },
      steering: { required: false, chairUserId: sponsor.id,
        secretaryUserId: secretary.id, members: [] } };
    await beginAs(db, pm.id);
    const smallSaved = (await db.query(
      'SELECT plc22_initiation_save(NULL,$1::jsonb,$2::jsonb,$3,$4) AS j',
      [JSON.stringify(smallPayload), '[]', 'e'.repeat(64), `idem-${smallCode}`])).rows[0].j;
    const smallEvidence = (await db.query(
      `INSERT INTO plc22_records (item_code, kind, owner_id, project_code, title, payload)
       VALUES ('PLC-061','evidence',$1,$2,'Small mandate evidence','{}'::jsonb) RETURNING id`,
      [sponsor.id, smallCode])).rows[0];
    const smallLinks = [{ kind: 'evidence', ref: smallEvidence.id },
      { kind: 'business_case', ref: smallSaved.id },
      { kind: 'charter', ref: smallSaved.id }];
    await db.query('SELECT plc22_initiation_submit($1) AS j', [smallSaved.id]);
    await beginAs(db, sponsor.id);
    const returned = (await db.query(
      'SELECT plc22_initiation_decide($1,$2,$3,$4::jsonb,$5::jsonb,$6) AS j',
      [smallSaved.id, 'returned', 'Return for rework of the scope section',
       JSON.stringify(smallLinks), JSON.stringify(decisionFollowUps),
       `return-${smallCode}`])).rows[0].j;
    expect(returned.status).toBe('returned');
    const returnDecision = returned.decisions
      .find((d: any) => d.decision === 'returned');
    expect(returnDecision.pack.decision_authority).toBe('return_for_rework');
    expect(returnDecision.pack.quorum_policy.source)
      .toBe('return_for_rework_not_committee_decision');
    expect(returnDecision.quorum_policy_id).toBeNull();
    await beginAs(db, pm.id);
    await db.query('SELECT plc22_initiation_submit($1) AS j', [smallSaved.id]);
    await beginAs(db, sponsor.id);
    const executiveApproved = (await db.query(
      'SELECT plc22_initiation_decide($1,$2,$3,$4::jsonb,$5::jsonb,$6) AS j',
      [smallSaved.id, 'approved', 'Executive authorizes; no committee required',
       JSON.stringify(smallLinks), JSON.stringify(decisionFollowUps),
       `executive-${smallCode}`])).rows[0].j;
    expect(executiveApproved.status).toBe('approved_inactive');
    const executiveDecision = executiveApproved.decisions
      .find((d: any) => d.decision === 'approved');
    expect(executiveDecision.pack.decision_authority)
      .toBe('executive_sponsor_no_committee');
    expect(executiveDecision.pack.quorum_policy.source)
      .toBe('executive_decision_no_committee_required_by_policy');
    expect(executiveDecision.quorum_policy_id).toBeNull();
    // Trigger/outbox deduplication + cadence next meeting from stored policy.
    const deduped = await db.query(
      `SELECT count(*)::int AS n, count(DISTINCT dedupe_key)::int AS d
         FROM plc22_outbox WHERE dedupe_key LIKE 'init08:decision:%'`);
    expect(deduped.rows[0].n).toBe(deduped.rows[0].d);
    await db.query(
      `UPDATE plc22_steering_committees SET next_meeting_at = now() - interval '1 day'
        WHERE package_id = $1`, [saved.id]);
    const tick1 = (await db.query('SELECT plc22_initiation_tick() AS j')).rows[0].j;
    expect(tick1.next_meetings_scheduled).toBeGreaterThanOrEqual(1);
    expect(tick1.review_deadline_days).toBe(10);
    const tick2 = (await db.query('SELECT plc22_initiation_tick() AS j')).rows[0].j;
    expect(tick2.next_meetings_scheduled).toBe(0);
    await db.query('ROLLBACK');
  });

  it('AI Draft applies only to a draft package with maker-checker and undo', async () => {
    await db.query('BEGIN');
    const pm = await makeUser(db, { status: 'active' });
    const reviewer = await makeUser(db, { status: 'active' });
    for (const person of [pm, reviewer]) {
      await grantProfile(db, person.id, [['deliverables', 'view'], ['deliverables', 'edit'], ['dashboard', 'view']]);
    }
    const code = `AID-${randomBytes(3).toString('hex').toUpperCase()}`;
    const payload = { identity: { code, nameEn: 'AI draft', type: 'delivery', size: 'small', risk: 'low' },
      assignments: [{ userId: pm.id, roleCode: 'project_manager', isPrimary: true }], steering: { members: [] } };
    await beginAs(db, pm.id);
    const saved = (await db.query('SELECT plc22_initiation_save(NULL,$1::jsonb,$2::jsonb,$3,$4) AS j',
      [JSON.stringify(payload), '[]', 'a'.repeat(64), `idem-${code}`])).rows[0].j;
    // Reviewer is assigned so the package is in their scope.
    const withReviewer = { ...payload, assignments: [...payload.assignments,
      { userId: reviewer.id, roleCode: 'quality' }] };
    const saved2 = (await db.query('SELECT plc22_initiation_save($1,$2::jsonb,$3::jsonb,$4,NULL) AS j',
      [saved.id, JSON.stringify(withReviewer), '[]', 'b'.repeat(64)])).rows[0].j;
    const draft = (await db.query(
      'SELECT plc22_initiation_ai_draft_save($1,$2::jsonb,$3::jsonb,$4,$5) AS j',
      [saved.id, JSON.stringify([{ path: 'identity.nameEn', before: 'AI draft', after: 'AI draft reviewed',
        source: 'mandate:1', confidence: 0.8, rationale: 'clarify' }]),
       JSON.stringify([{ path: 'identity.nameEn', before: 'AI draft', after: 'AI draft reviewed' }]),
       saved2.version, `ai-${code}`])).rows[0].j;
    expect(draft.draft_only).toBe(true);
    expect(draft.can_approve).toBe(false);
    const changed = { ...withReviewer, identity: { ...withReviewer.identity, nameEn: 'AI draft reviewed' } };
    await db.query('SAVEPOINT ai_maker');
    await expect(db.query('SELECT plc22_initiation_ai_draft_apply($1,$2::jsonb,$3::jsonb,$4,$5) AS j',
      [draft.id, JSON.stringify(changed), '[]', 'c'.repeat(64), 'apply']))
      .rejects.toThrow(/maker cannot review-approve/);
    await db.query('ROLLBACK TO SAVEPOINT ai_maker');
    await beginAs(db, reviewer.id);
    const applied = (await db.query('SELECT plc22_initiation_ai_draft_apply($1,$2::jsonb,$3::jsonb,$4,$5) AS j',
      [draft.id, JSON.stringify(changed), '[]', 'c'.repeat(64), 'apply'])).rows[0].j;
    expect(applied.status).toBe('draft');
    expect(applied.payload.identity.nameEn).toBe('AI draft reviewed');
    const undone = (await db.query('SELECT plc22_initiation_ai_draft_apply($1,$2::jsonb,$3::jsonb,$4,$5) AS j',
      [draft.id, '{}', '[]', '', 'undo'])).rows[0].j;
    expect(undone.payload.identity.nameEn).toBe('AI draft');
    // No Admin exception: an Admin maker still needs a different human.
    await beginAs(db, adminId);
    const current = (await db.query('SELECT plc22_initiation_get($1) AS j', [saved.id])).rows[0].j;
    const adminDraft = (await db.query(
      'SELECT plc22_initiation_ai_draft_save($1,$2::jsonb,$3::jsonb,$4,$5) AS j',
      [saved.id, JSON.stringify([{ path: 'identity.nameEn', before: 'AI draft',
        after: 'Admin draft', source: 'mandate:1', confidence: 0.8,
        rationale: 'admin proposal' }]),
       JSON.stringify([{ path: 'identity.nameEn', before: 'AI draft', after: 'Admin draft' }]),
       current.version, `ai-admin-${code}`])).rows[0].j;
    await db.query('SAVEPOINT ai_admin_maker');
    await expect(db.query('SELECT plc22_initiation_ai_draft_apply($1,$2::jsonb,$3::jsonb,$4,$5) AS j',
      [adminDraft.id, JSON.stringify(changed), '[]', 'd'.repeat(64), 'apply']))
      .rejects.toThrow(/maker cannot review-approve/);
    await db.query('ROLLBACK TO SAVEPOINT ai_admin_maker');
    await db.query('ROLLBACK');
  });

  it('has forced RLS on every initiation table', async () => {
    const rows = await db.query(
      `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
       WHERE relname IN ('plc22_initiation_packages','plc22_initiation_assignments',
         'plc22_steering_committees','plc22_steering_members','plc22_steering_meetings',
         'plc22_steering_attendance','plc22_steering_votes','plc22_initiation_decisions',
         'plc22_initiation_ai_drafts')`);
    expect(rows.rows).toHaveLength(9);
    for (const r of rows.rows) {
      expect(r.relrowsecurity).toBe(true);
      expect(r.relforcerowsecurity).toBe(true);
    }
  });
});
