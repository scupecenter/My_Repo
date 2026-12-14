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
    for (const person of [sponsor, pm, seniorUser, seniorSupplier, stranger]) {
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
      ],
      steering: { required: true, chairUserId: sponsor.id, quorumPercent: 50, members: [
        { userId: sponsor.id, interest: 'executive', deputyUserId: deputy.id, voting: true, veto: true },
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
      'SELECT plc22_initiation_decide($1,$2,$3,$4::jsonb,$5::jsonb,$6::jsonb,$7::jsonb,$8) AS j',
      [saved.id, 'approved', 'creator tries to approve', '[]', '{}', '[]', '[]', `decide-${code}-pm`]))
      .rejects.toThrow(/creator cannot approve|primary Sponsor/);
    await db.query('ROLLBACK TO SAVEPOINT creator_approve');

    await beginAs(db, sponsor.id);
    const votes = [{ userId: sponsor.id, vote: 'approve' }, { userId: seniorUser.id, vote: 'approve' }];
    const quorum = { decision: 'approved', quorum_met: true, quorum_needed: 2, approve: 2, reject: 0 };
    const approved = (await db.query(
      'SELECT plc22_initiation_decide($1,$2,$3,$4::jsonb,$5::jsonb,$6::jsonb,$7::jsonb,$8) AS j',
      [saved.id, 'approved', 'Board approved the initiation package', JSON.stringify(votes),
       JSON.stringify(quorum), '[]', '[]', `decide-${code}`])).rows[0].j;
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
    await db.query('ROLLBACK');
  });

  it('has forced RLS on every initiation table', async () => {
    const rows = await db.query(
      `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
       WHERE relname IN ('plc22_initiation_packages','plc22_initiation_assignments',
         'plc22_steering_committees','plc22_steering_members','plc22_initiation_decisions',
         'plc22_initiation_ai_drafts')`);
    expect(rows.rows).toHaveLength(6);
    for (const r of rows.rows) {
      expect(r.relrowsecurity).toBe(true);
      expect(r.relforcerowsecurity).toBe(true);
    }
  });
});
