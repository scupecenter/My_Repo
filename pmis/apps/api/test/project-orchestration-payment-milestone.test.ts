import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeUser, superDb } from './helpers';
import {
  CAN_EXECUTE, milestoneAutoDate, orchestrationMissing,
  paymentMilestoneMissing, weightedProgress,
} from '../src/pmo-baseline/payment-milestone.rules';

/**
 * Items 165-166 (migration 999695): orchestration chain negatives and
 * payment milestone negatives. No PLC package, plans, WBS or gates means
 * no activation; a repeated event writes nothing twice; a payment
 * milestone without a valid PO/IPC or independent approval cannot be
 * paid or closed; an unconfigured computational weight means no EVM.
 */
describe('orchestration and payment milestone rules', () => {
  it('names every missing link of the chain', () => {
    expect(orchestrationMissing({
      plcPackage: false,
      initiationPlans: { risk: false, resource: true, quality: false, communications: true },
      wbsNodes: 0, wbsDictionaryMissing: 0,
      stageGates: { idea: true, business_case: false, plan: false },
      steering: false,
    })).toEqual([
      'plc_package', 'initiation_plan:risk', 'initiation_plan:quality', 'wbs',
      'stage_gate:business_case', 'stage_gate:plan', 'steering',
    ]);
  });

  it('requires the WBS dictionary only when WBS exists', () => {
    const base = {
      plcPackage: true, initiationPlans: {}, stageGates: {}, steering: true,
    };
    expect(orchestrationMissing({ ...base, wbsNodes: 3, wbsDictionaryMissing: 1 }))
      .toEqual(['wbs_dictionary']);
    expect(orchestrationMissing({ ...base, wbsNodes: 3, wbsDictionaryMissing: 0 }))
      .toEqual([]);
  });

  it('refuses payment without PO, approved IPC or independent approval', () => {
    const ok = {
      paymentMilestone: true, poValid: true, ipcApproved: true,
      ipcNamesPo: true, ipcCoversAmount: true,
      approvedBy: 'approver', createdBy: 'creator',
    };
    expect(paymentMilestoneMissing(ok)).toEqual([]);
    expect(paymentMilestoneMissing({ ...ok, poValid: false })).toEqual(['valid_po']);
    expect(paymentMilestoneMissing({ ...ok, ipcApproved: false })).toEqual(['approved_ipc']);
    expect(paymentMilestoneMissing({ ...ok, ipcNamesPo: false })).toEqual(['ipc_po_link']);
    expect(paymentMilestoneMissing({ ...ok, approvedBy: null })).toEqual(['approval']);
    expect(paymentMilestoneMissing({ ...ok, approvedBy: 'creator' }))
      .toEqual(['independent_approval']);
  });

  it('gives no progress or EVM basis while the weight is not computational', () => {
    expect(weightedProgress([
      { weight: 40, computational: false, countsInWeight: true, completion: 1 },
      { weight: 60, computational: false, countsInWeight: true, completion: 0.5 },
    ])).toBeNull();
    expect(weightedProgress([
      { weight: 40, computational: true, countsInWeight: true, completion: 1 },
      { weight: 60, computational: true, countsInWeight: true, completion: 0.5 },
    ])).toBe(70);
  });

  it('auto-dates from the latest CPM, predecessor or task date', () => {
    expect(milestoneAutoDate({ cpm: '2027-01-10', predecessor: '2027-01-12', task: null }))
      .toEqual({ date: '2027-01-12', source: 'predecessor' });
    expect(milestoneAutoDate({ cpm: null, predecessor: null, task: null }))
      .toEqual({ date: null, source: null });
    expect(CAN_EXECUTE).toBe(false);
  });
});

describe('orchestration and payment milestone doors (db)', () => {
  let db: PgClient;
  beforeAll(async () => { db = await superDb(); });
  afterAll(async () => { await db.end(); });

  it('blocks activation without the chain and emits each event once', async () => {
    await db.query('BEGIN');
    try {
      await db.query(
        `UPDATE settings SET value = value || '{"enabled": true}'::jsonb
          WHERE key = 'pmo.project_orchestration'`);
      const code = `ORCH-${randomBytes(3).toString('hex').toUpperCase()}`;
      const project = (await db.query(
        `INSERT INTO projects (code, name_en, status) VALUES ($1, 'Orchestration negative', 'draft')
         RETURNING id`, [code])).rows[0];
      const readiness = (await db.query(
        'SELECT project_orchestration_readiness($1) AS j', [project.id])).rows[0].j;
      expect(readiness.ready).toBe(false);
      expect(readiness.missing).toContain('plc_package');
      expect(readiness.missing).toContain('initiation_plan:risk');
      expect(readiness.missing).toContain('wbs');
      expect(readiness.missing).toContain('stage_gate:plan');
      expect(readiness.missing).toContain('steering');
      expect(readiness.can_execute).toBe(false);
      await db.query('SAVEPOINT activation');
      await expect(db.query(
        `UPDATE projects SET status = 'active' WHERE id = $1`, [project.id]))
        .rejects.toThrow(/activation refused/);
      await db.query('ROLLBACK TO SAVEPOINT activation');
      const first = (await db.query(
        `SELECT project_orchestration_emit($1, 'project_created', $2, '{}'::jsonb) AS j`,
        [project.id, `orchestration:project_created:${project.id}`])).rows[0].j;
      const again = (await db.query(
        `SELECT project_orchestration_emit($1, 'project_created', $2, '{}'::jsonb) AS j`,
        [project.id, `orchestration:project_created:${project.id}`])).rows[0].j;
      expect(['emitted', 'duplicate']).toContain(first.status);
      expect(again.status).toBe('duplicate');
      const audits = (await db.query(
        `SELECT count(*)::int AS n FROM audit_log
          WHERE action = 'project_orchestration_project_created' AND entity_id = $1`,
        [project.id])).rows[0].n;
      expect(audits).toBe(1);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('blocks a paid payment milestone without PO/IPC and approval', async () => {
    await db.query('BEGIN');
    try {
      const creator = await makeUser(db, { status: 'active' });
      const site = (await db.query('SELECT id FROM sites ORDER BY created_at LIMIT 1')).rows[0];
      expect(site).toBeTruthy();
      await db.query('SAVEPOINT paid');
      await expect(db.query(
        `INSERT INTO pmo_wbs_nodes
           (site_id, code, name, duration_days, node_kind, payment_milestone,
            payment_status, created_by, updated_by)
         VALUES ($1, $2, 'Payment milestone', 1, 'milestone', true, 'paid', $3, $3)`,
        [site.id, `PM-${randomBytes(3).toString('hex').toUpperCase()}`, creator.id]))
        .rejects.toThrow(/payment_link_guard|check/i);
      await db.query('ROLLBACK TO SAVEPOINT paid');
      const node = (await db.query(
        `INSERT INTO pmo_wbs_nodes
           (site_id, code, name, duration_days, node_kind, payment_milestone,
            payment_status, created_by, updated_by)
         VALUES ($1, $2, 'Payment milestone', 1, 'milestone', true, 'draft', $3, $3)
         RETURNING id`,
        [site.id, `PM-${randomBytes(3).toString('hex').toUpperCase()}`, creator.id])).rows[0];
      const validation = (await db.query(
        'SELECT payment_milestone_validate($1) AS j', [node.id])).rows[0].j;
      expect(validation.valid).toBe(false);
      expect(validation.missing).toContain('po');
      expect(validation.missing).toContain('ipc');
      expect(validation.missing).toContain('approval');
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('reports EVM unavailable while no computational weight is configured', async () => {
    const site = (await db.query('SELECT id FROM sites ORDER BY created_at LIMIT 1')).rows[0];
    expect(site).toBeTruthy();
    const configured = (await db.query(
      `SELECT count(*)::int AS n FROM stage_definitions
        WHERE weight_computational AND counts_in_weight AND weight_value > 0`)).rows[0].n;
    if (configured === 0) {
      const progress = (await db.query(
        'SELECT milestone_weighted_progress($1) AS j', [site.id])).rows[0].j;
      expect(progress.status).toBe('unavailable');
      expect(progress.reason).toBe('weight_not_configured');
      expect(progress.progress_pct).toBeNull();
      expect(progress.evm).toBeNull();
    }
  });
});
