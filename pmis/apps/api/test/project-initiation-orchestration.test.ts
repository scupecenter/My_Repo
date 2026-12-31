import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, grantProfile, makeAdmin, makeUser, superDb } from './helpers';
import { ORCHESTRATION_DEFAULTS, orchestrationMissing } from '../src/pmo-baseline/project-orchestration.rules';

/**
 * 202612310901 (Master decision 585, items 162-169; renumbered from
 * 999715 on the union with main b8159965): the automatic
 * project-founding chain. Creating a project through the direct PMO door
 * (the old PLC bypass) or approving an initiation package founds, in the
 * same transaction and on existing tables only: the PLC initiation
 * package (12083), the four initiation plan drafts (12221-12224), the
 * root WBS package + first stage (plc22_records), the bound stage gates
 * (9795, no fabricated decision) and the Steering Committee shell
 * (12083). Re-running creates nothing twice, and activation without the
 * founded/approved chain is refused while the orchestration settings
 * are enabled, even with the activation flag set.
 */
let db: PgClient; let adminId: string;
beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

async function chainCounts(projectId: string, code: string) {
  const pkg = (await db.query(
    'SELECT id, status, project_id, payload, deficiencies FROM plc22_initiation_packages WHERE code = $1',
    [code])).rows;
  const drafts = pkg.length ? (await db.query(
    `SELECT domain, status, plc_gate_ref FROM initiation_ai_drafts
      WHERE initiation_card_ref = $1 AND project_ref = $2 ORDER BY domain`,
    [pkg[0].id, projectId])).rows : [];
  const records = (await db.query(
    `SELECT kind FROM plc22_records WHERE project_code = $1
       AND kind IN ('wbs_package', 'stage') AND deleted_at IS NULL ORDER BY kind`,
    [code])).rows;
  const committees = pkg.length ? (await db.query(
    'SELECT status, project_id FROM plc22_steering_committees WHERE package_id = $1',
    [pkg[0].id])).rows : [];
  return { pkg, drafts, records, committees };
}

describe('project initiation orchestration (202612310901)', () => {
  it('founds the full chain on direct creation, refuses bypass activation, then approves and activates end to end', async () => {
    await db.query('BEGIN');
    const sponsor = await makeUser(db, { status: 'active' });
    const pm = await makeUser(db, { status: 'active' });
    for (const person of [sponsor, pm]) {
      await grantProfile(db, person.id, [['deliverables', 'view'], ['deliverables', 'edit'],
        ['deliverables', 'approve'], ['approvals', 'approve'], ['dashboard', 'view']]);
    }
    const code = `ORCH-${randomBytes(3).toString('hex').toUpperCase()}`;

    // The direct door that used to bypass PLC entirely.
    await beginAs(db, adminId);
    const project = (await db.query(
      `SELECT pmo_project_save(NULL, $1, 'Orchestrated project', NULL, 'draft', NULL,
         'founding chain proof', NULL) AS j`, [code])).rows[0].j;
    expect(project.status).toBe('draft');

    const chain = await chainCounts(project.id, code);
    expect(chain.pkg).toHaveLength(1);
    expect(chain.pkg[0]).toMatchObject({ status: 'draft', project_id: project.id });
    expect(chain.pkg[0].payload.orchestration.stage_gates).toContain('idea');
    expect(chain.pkg[0].deficiencies.map((d: { key: string }) => d.key))
      .toEqual(['executive_sponsor', 'steering_members', 'first_gate_entry_evidence']);
    expect(chain.drafts.map((d: { domain: string }) => d.domain))
      .toEqual(['communications', 'quality', 'resource', 'risk']);
    expect(chain.drafts.every((d: { status: string; plc_gate_ref: string }) =>
      d.status === 'draft' && d.plc_gate_ref === 'idea')).toBe(true);
    expect(chain.records.map((r: { kind: string }) => r.kind)).toEqual(['stage', 'wbs_package']);
    expect(chain.committees).toEqual([{ status: 'forming', project_id: project.id }]);

    // Stage gates are bound live; no gate decision was fabricated.
    const gateState = (await db.query(
      `SELECT pmo_stage_gate_state('project', $1) AS j`, [project.id])).rows[0].j;
    expect(gateState.current_gate_key).toBe('idea');
    expect(gateState.gates.length).toBeGreaterThanOrEqual(5);
    expect(gateState.gates.every((g: { latest_decision: unknown }) =>
      g.latest_decision === null)).toBe(true);

    // Idempotent: founding again creates nothing twice.
    const again = (await db.query(
      'SELECT project_initiation_orchestrate($1) AS j', [project.id])).rows[0].j;
    expect(again.created).toMatchObject({ package: false, plans: [], wbs: false, stage: false });
    const after = await chainCounts(project.id, code);
    expect(after.pkg).toHaveLength(1);
    expect(after.drafts).toHaveLength(4);
    expect(after.records).toHaveLength(2);
    expect(after.committees).toHaveLength(1);

    // Negative: the general edit cannot activate, and setting the
    // activation flag by hand cannot bypass the unapproved chain either.
    await db.query('SAVEPOINT general_edit');
    await expect(db.query('UPDATE projects SET status = $1 WHERE id = $2',
      ['active', project.id])).rejects.toThrow(/general edit cannot activate|Activation refused by project orchestration/);
    await db.query('ROLLBACK TO SAVEPOINT general_edit');
    await db.query('SAVEPOINT flag_bypass');
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{enabled}', 'true'::jsonb)
                     WHERE key = 'pmo.project_orchestration'`);
    await db.query(`SELECT set_config('app.project_activation', '1', true)`);
    await expect(db.query('UPDATE projects SET status = $1 WHERE id = $2',
      ['active', project.id])).rejects.toThrow(/Activation refused by project orchestration; missing: .*plc_package|activation refused/);
    await db.query('ROLLBACK TO SAVEPOINT flag_bypass');
    await db.query(`SELECT set_config('app.project_activation', '', true)`);

    // Complete the founded package through its own doors: save the real
    // sponsor/steering payload, submit, sponsor approves (small/low, no
    // committee verdict required by stored policy), then activation.
    const pkgId = chain.pkg[0].id;
    const payload = {
      identity: { code, nameEn: 'Orchestrated project', type: 'delivery', size: 'small', risk: 'low' },
      mandate: { source: 'mandate', appointedExecutiveId: sponsor.id },
      businessCase: { problem: 'gap', options: ['build'], benefits: ['coverage'], costs: ['capex'],
        risks: ['permit'], assumptions: ['power'], ownerId: sponsor.id },
      charter: { purpose: 'deliver', scopeIn: ['sites'], scopeOut: ['retail'], deliverables: ['on-air'],
        signedBySponsorId: sponsor.id, delegatedPmId: pm.id },
      governance: { pmoMode: 'controlling', steeringRequired: false },
      evidence: [{ kind: 'document', ref: 'doc:1', ownerId: sponsor.id }],
      trace: ['requirement', 'acceptance', 'gate', 'closure', 'benefit'].map((kind) => ({ kind, ref: `${kind}:1` })),
      assignments: [
        { userId: sponsor.id, roleCode: 'executive_sponsor', isPrimary: true },
        { userId: pm.id, roleCode: 'project_manager', isPrimary: true },
      ],
      steering: { required: false, chairUserId: sponsor.id, members: [
        { userId: sponsor.id, interest: 'executive', voting: true },
      ] },
    };
    await beginAs(db, adminId);
    const saved = (await db.query(
      'SELECT plc22_initiation_save($1, $2::jsonb, $3::jsonb, $4, $5) AS j',
      [pkgId, JSON.stringify(payload), '[]', 'a'.repeat(64), `orch-${code}`])).rows[0].j;
    expect(saved.id).toBe(pkgId);
    const submitted = (await db.query(
      'SELECT plc22_initiation_submit($1) AS j', [pkgId])).rows[0].j;
    expect(submitted.status).toBe('in_review');
    const evidence = (await db.query(
      `INSERT INTO plc22_records (item_code, kind, owner_id, project_code, title, payload)
       VALUES ('PLC-061','evidence',$1,$2,'Mandate evidence','{}'::jsonb) RETURNING id`,
      [sponsor.id, code])).rows[0];
    const decisionLinks = [{ kind: 'evidence', ref: evidence.id },
      { kind: 'business_case', ref: pkgId }, { kind: 'charter', ref: pkgId }];
    const decisionFollowUps = [{ title: 'Confirm gate pack owner', ownerId: pm.id,
      dueAt: new Date(Date.now() + 7 * 86400000).toISOString() }];
    await beginAs(db, sponsor.id);
    const approved = (await db.query(
      'SELECT plc22_initiation_decide($1, $2, $3, $4::jsonb, $5::jsonb, $6) AS j',
      [pkgId, 'approved', 'Sponsor approves the founded package',
        JSON.stringify(decisionLinks), JSON.stringify(decisionFollowUps),
        `orch-decide-${code}`])).rows[0].j;
    expect(approved.status).toBe('approved_inactive');
    expect(approved.project_id).toBe(project.id);
    expect(approved.steering_committee.status).toBe('formed');

    const activated = (await db.query(
      'SELECT plc22_initiation_activate($1, $2) AS j',
      [pkgId, 'Sponsor activates after approval'])).rows[0].j;
    expect(activated.status).toBe('active');
    expect(activated.steering_committee.status).toBe('active');
    const row = (await db.query('SELECT status, is_active FROM projects WHERE id = $1',
      [project.id])).rows[0];
    expect(row).toEqual({ status: 'active', is_active: true });
    const final = await chainCounts(project.id, code);
    expect(final.drafts).toHaveLength(4);
    expect(final.records).toHaveLength(2);
    expect(final.committees).toHaveLength(1);
    await db.query('ROLLBACK');
  });

  it('founds the chain when approval creates the project (package-first path)', async () => {
    await db.query('BEGIN');
    const sponsor = await makeUser(db, { status: 'active' });
    const pm = await makeUser(db, { status: 'active' });
    for (const person of [sponsor, pm]) {
      await grantProfile(db, person.id, [['deliverables', 'view'], ['deliverables', 'edit'],
        ['deliverables', 'approve'], ['approvals', 'approve'], ['dashboard', 'view']]);
    }
    const code = `ORCH-${randomBytes(3).toString('hex').toUpperCase()}`;
    const payload = {
      identity: { code, nameEn: 'Package first project', type: 'delivery', size: 'small', risk: 'low' },
      mandate: { source: 'mandate', appointedExecutiveId: sponsor.id },
      businessCase: { problem: 'gap', options: ['build'], benefits: ['coverage'], costs: ['capex'],
        risks: ['permit'], assumptions: ['power'], ownerId: sponsor.id },
      charter: { purpose: 'deliver', scopeIn: ['sites'], scopeOut: ['retail'], deliverables: ['on-air'],
        signedBySponsorId: sponsor.id, delegatedPmId: pm.id },
      governance: { pmoMode: 'controlling', steeringRequired: false },
      evidence: [{ kind: 'document', ref: 'doc:1', ownerId: sponsor.id }],
      trace: ['requirement', 'acceptance', 'gate', 'closure', 'benefit'].map((kind) => ({ kind, ref: `${kind}:1` })),
      assignments: [
        { userId: sponsor.id, roleCode: 'executive_sponsor', isPrimary: true },
        { userId: pm.id, roleCode: 'project_manager', isPrimary: true },
      ],
      steering: { required: false, chairUserId: sponsor.id, members: [
        { userId: sponsor.id, interest: 'executive', voting: true },
      ] },
    };
    await beginAs(db, pm.id);
    const saved = (await db.query(
      'SELECT plc22_initiation_save(NULL, $1::jsonb, $2::jsonb, $3, $4) AS j',
      [JSON.stringify(payload), '[]', 'b'.repeat(64), `orch2-${code}`])).rows[0].j;
    const evidence = (await db.query(
      `INSERT INTO plc22_records (item_code, kind, owner_id, project_code, title, payload)
       VALUES ('PLC-061','evidence',$1,$2,'Mandate evidence','{}'::jsonb) RETURNING id`,
      [sponsor.id, code])).rows[0];
    const decisionLinks = [{ kind: 'evidence', ref: evidence.id },
      { kind: 'business_case', ref: saved.id }, { kind: 'charter', ref: saved.id }];
    const decisionFollowUps = [{ title: 'Confirm gate pack owner', ownerId: pm.id,
      dueAt: new Date(Date.now() + 7 * 86400000).toISOString() }];
    await db.query('SELECT plc22_initiation_submit($1) AS j', [saved.id]);
    await beginAs(db, sponsor.id);
    const approved = (await db.query(
      'SELECT plc22_initiation_decide($1, $2, $3, $4::jsonb, $5::jsonb, $6) AS j',
      [saved.id, 'approved', 'Sponsor approves the package',
        JSON.stringify(decisionLinks), JSON.stringify(decisionFollowUps),
        `orch2-decide-${code}`])).rows[0].j;
    expect(approved.status).toBe('approved_inactive');
    expect(approved.project_id).toBeTruthy();

    const chain = await chainCounts(approved.project_id, code);
    expect(chain.pkg).toHaveLength(1);
    expect(chain.drafts.map((d: { domain: string }) => d.domain))
      .toEqual(['communications', 'quality', 'resource', 'risk']);
    expect(chain.records.map((r: { kind: string }) => r.kind)).toEqual(['stage', 'wbs_package']);
    expect(chain.committees).toEqual([{ status: 'formed', project_id: approved.project_id }]);

    const activated = (await db.query(
      'SELECT plc22_initiation_activate($1, $2) AS j',
      [saved.id, 'Sponsor activates after approval'])).rows[0].j;
    expect(activated.status).toBe('active');
    await db.query('ROLLBACK');
  });

  it('folded #4451: readiness rules name every missing link; dictionary only when WBS exists', () => {
    expect(ORCHESTRATION_DEFAULTS.enabled).toBe(false);
    expect(orchestrationMissing({
      plcPackage: false,
      initiationPlans: { risk: false, resource: true, quality: false, communications: true },
      wbsNodes: 0, wbsDictionaryMissing: 0,
      stageGates: { idea: true, business_case: false, plan: false },
      steering: false,
    })).toEqual(['plc_package', 'initiation_plan:risk', 'initiation_plan:quality',
      'wbs', 'stage_gate:business_case', 'stage_gate:plan', 'steering']);
    expect(orchestrationMissing({
      plcPackage: true,
      initiationPlans: { risk: true, resource: true, quality: true, communications: true },
      wbsNodes: 3, wbsDictionaryMissing: 1,
      stageGates: { idea: true, business_case: true, plan: true },
      steering: true,
    })).toEqual(['wbs_dictionary']);
    // Item 19: rules production-wired (API + Web), one automation queue.
    const root = join(__dirname, '..', '..', '..');
    const svc = readFileSync(join(root, 'apps/api/src/pmo-baseline/pmo-baseline.service.ts'), 'utf8');
    expect(svc).toContain('orchestrationMissing');
    expect(svc).toContain('project_orchestration_readiness_json');
    const web = readFileSync(join(root, 'apps/web/src/api/pmoBaseline.ts'), 'utf8');
    expect(web).toContain('useProjectOrchestrationReadiness');
    const page = readFileSync(join(root, 'apps/web/src/pages/PmoInitiation.tsx'), 'utf8');
    expect(page).toContain('useProjectOrchestrationReadiness(');
    const mig = readFileSync(join(root, 'db/sql/202612310901_project_initiation_orchestration.sql'), 'utf8');
    expect(mig).not.toContain('integration_outbox_enqueue');
    expect(mig).toContain("'project-initiation:' || p_project::text");
    // Legacy 999997 replays before this timestamp migration and stays
    // byte-identical to main (installer checksum gate); the final
    // definitions above are the automation-outbox ones, so a fresh
    // database never ends on the integration outbox.
    const mig997 = readFileSync(join(root, 'db/sql/999997_payment_milestone_po_ipc.sql'), 'utf8');
    expect(mig997).toContain('integration_outbox_enqueue');
  });

  it('item 19: live final definitions use one automation outbox; re-running 202612310901 after 999997 never regresses the guard', async () => {
    const defs = async () => {
      const rows = (await db.query(
        `SELECT p.proname, pg_get_functiondef(p.oid) AS def FROM pg_proc p
          JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND p.proname IN
           ('project_orchestration_emit', 'project_orchestration_readiness',
            'pmo_wbs_node_orchestration_guard')`)).rows as { proname: string; def: string }[];
      return Object.fromEntries(rows.map((r) => [r.proname, r.def]));
    };
    const check = (d: Record<string, string>) => {
      expect(d.project_orchestration_emit).not.toContain('integration_outbox');
      expect(d.project_orchestration_emit).toContain('automation_emit_event');
      expect(d.project_orchestration_emit).toContain('project-initiation:');
      expect(d.project_orchestration_readiness).toContain("'settings'");
      // Wider guard: dictionary on publish AND pay/close prevention.
      expect(d.pmo_wbs_node_orchestration_guard).toContain('wbs dictionary');
      expect(d.pmo_wbs_node_orchestration_guard).toContain('payment_milestone_validate');
    };
    check(await defs());
    // Existing-database order: 999997 already applied, 202612310901 re-runs.
    await db.query('BEGIN');
    try {
      const root = join(__dirname, '..', '..', '..');
      await db.query(readFileSync(
        join(root, 'db/sql/202612310901_project_initiation_orchestration.sql'), 'utf8'));
      check(await defs());
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('item 19: OFF emits nothing; ON founding + project_created is one automation row, never integration', async () => {
    await db.query('BEGIN');
    try {
      const counts = async (projectId: string) => ({
        automation: (await db.query(
          'SELECT event FROM automation_event_outbox WHERE dedupe_key = $1',
          [`project-initiation:${projectId}`])).rows as { event: string }[],
        integration: Number((await db.query(
          `SELECT count(*) AS n FROM integration_outbox
            WHERE register_key = 'project_orchestration' AND record_id = $1`,
          [projectId])).rows[0].n),
      });
      const create = async (label: string) => {
        const code = `ORCH-${randomBytes(3).toString('hex').toUpperCase()}`;
        await beginAs(db, adminId);
        return (await db.query(
          `SELECT pmo_project_save(NULL, $1, $2, NULL, 'draft', NULL,
             'item 19 dedupe proof', NULL) AS j`, [code, label])).rows[0].j;
      };

      // Shipped OFF: founding still happens, no event leaves either queue
      // and the emit door answers disabled without an audit marker.
      await db.query(`UPDATE settings
         SET value = jsonb_set(value, '{enabled}', 'false'::jsonb)
       WHERE key = 'pmo.project_orchestration'`);
      const offProject = await create('Orchestration OFF project');
      expect(await counts(offProject.id)).toEqual({ automation: [], integration: 0 });
      const disabled = (await db.query(
        `SELECT project_orchestration_emit($1, 'project_created', 'x', '{}'::jsonb) AS j`,
        [offProject.id])).rows[0].j;
      expect(disabled).toMatchObject({ status: 'disabled', can_execute: false });

      // ON (orchestration + the one automation intake): the founding emit
      // and the project_created trigger share the canonical dedupe, so
      // the founding is exactly one automation_event_outbox row.
      await db.query(`UPDATE settings
         SET value = jsonb_set(value, '{enabled}', 'true'::jsonb)
       WHERE key = 'pmo.project_orchestration'`);
      await db.query(`UPDATE settings
         SET value = value || '{"enabled": true, "event_intake": true, "outbox": true}'::jsonb
       WHERE key = 'automation.orchestration'`);
      const onProject = await create('Orchestration ON project');
      const on = await counts(onProject.id);
      expect(on.automation).toHaveLength(1);
      expect(['project_initiation_orchestrated',
        'project_orchestration_project_created']).toContain(on.automation[0]?.event);
      expect(on.integration).toBe(0);

      // Re-emitting project_created is a proven duplicate, still one row.
      await beginAs(db, adminId);
      const again = (await db.query(
        `SELECT project_orchestration_emit($1, 'project_created', $2, '{}'::jsonb) AS j`,
        [onProject.id, `orchestration:project_created:${onProject.id}`])).rows[0].j;
      expect(again).toMatchObject({
        status: 'duplicate', dedupe_key: `project-initiation:${onProject.id}`,
        can_execute: false,
      });
      const after = await counts(onProject.id);
      expect(after.automation).toHaveLength(1);
      expect(after.integration).toBe(0);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('PMO-06: one guard - all require_* off activates; only require_wbs refuses with exactly wbs', async () => {
    await db.query('BEGIN');
    try {
      const code = `ORCH-${randomBytes(3).toString('hex').toUpperCase()}`;
      await beginAs(db, adminId);
      const project = (await db.query(
        `SELECT pmo_project_save(NULL, $1, 'PMO-06 project', NULL, 'draft', NULL,
           'pmo-06 switch proof', NULL) AS j`, [code])).rows[0].j;
      const setSwitches = async (patch: Record<string, boolean>) => {
        await db.query(
          `UPDATE settings SET value = value || $1::jsonb WHERE key = 'pmo.project_orchestration'`,
          [JSON.stringify({ enabled: true, require_plc_package: false, require_initiation_plans: false,
            require_wbs: false, require_wbs_dictionary: false, require_stage_gates: false,
            require_steering: false, ...patch })]);
      };
      await setSwitches({});
      const ready = (await db.query('SELECT project_orchestration_readiness($1) AS j', [project.id])).rows[0].j;
      expect(ready.ready).toBe(true);
      expect(ready.missing).toEqual([]);
      await db.query(`SELECT set_config('app.project_activation', '1', true)`);
      await db.query('UPDATE projects SET status = $1 WHERE id = $2', ['active', project.id]);
      const st = (await db.query('SELECT status FROM projects WHERE id = $1', [project.id])).rows[0].status;
      expect(st).toBe('active');
      // Only require_wbs on, root WBS package removed: exactly ['wbs'].
      await db.query(`DELETE FROM plc22_records WHERE project_code = $1 AND kind = 'wbs_package'`, [code]);
      await setSwitches({ require_wbs: true });
      const wbsOnly = (await db.query('SELECT project_orchestration_readiness($1) AS j', [project.id])).rows[0].j;
      expect(wbsOnly.ready).toBe(false);
      expect(wbsOnly.missing).toEqual(['wbs']);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
