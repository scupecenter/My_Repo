import { randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { Actor, actor, makeSite, plainAdmin } from './wf-helpers';

/** Migration 999713: critical NCR/Snag -> Corrective WO -> QA_ASSURANCE
 * escalation over steering_committees / authority_matrix / Outbox.
 * Beyond the #4405 role seed (manual QA door) and the #4415 portal
 * routing: this is the automatic quality-record chain. No parallel
 * committee is created. */
const REGION = 7;
const PREFIX = `qa${randomBytes(3).toString('hex')}`;
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let qa: Actor;

beforeAll(async () => {
  app = await startApp(); db = await superDb();
  admin = await plainAdmin(app, db);
  qa = await actor(app, db, { regions: [REGION] });
});
afterAll(async () => { await db.end(); await app.close(); });

async function insertQuality(siteId: string, recordType: string, data: Record<string, unknown>) {
  const r = await db.query(
    `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
     VALUES (gen_random_uuid(), 'quality', $1, $2, $3, false, true, 'entry', 1, 2, 0, $4, $5::jsonb) RETURNING id, entity_id`,
    [recordType, siteId, REGION, admin.user.id, JSON.stringify(data)]);
  return r.rows[0] as { id: string; entity_id: string };
}
const approve = (id: string) => db.query(`UPDATE register_records SET state = 'approved', approved_by = $2 WHERE id = $1`, [id, admin.user.id]);
async function workOrders(entityId: string) {
  const r = await db.query(
    `SELECT id, entity_id, state, source, data FROM register_records
      WHERE register_key = 'corrective_work_orders' AND data ->> 'defect_record_id' = $1 AND state <> 'voided'`,
    [entityId]);
  return r.rows as { id: string; entity_id: string; state: string; source: string; data: Record<string, unknown> }[];
}
/** QA_ASSURANCE holder inside the transaction (role seeded by #4405;
 * created here only when that carrier has not merged yet). The creator
 * is also assigned, to prove independence exclusion. */
async function assignQa() {
  await db.query(
    `INSERT INTO roles (code, name_en, can_hold_matrix_levels) VALUES ('QA_ASSURANCE', 'QA Assurance', false)
     ON CONFLICT (code) DO NOTHING`);
  const role = await db.query(`SELECT id FROM roles WHERE code = 'QA_ASSURANCE'`);
  for (const userId of [qa.user.id, admin.user.id]) {
    const a = await db.query(
      `INSERT INTO user_role_assignments (user_id, role_id, permission_level, all_regions, all_modules)
       VALUES ($1, $2, 'view'::"PermissionLevel", true, false) RETURNING id`,
      [userId, role.rows[0].id]);
    await db.query(
      `INSERT INTO user_role_assignment_modules (assignment_id, module_key) VALUES ($1, 'quality')`,
      [a.rows[0].id]);
  }
}
async function inTx(fn: () => Promise<void>, outboxOn = false) {
  await db.query('BEGIN');
  try {
    await beginAs(db, admin.user.id);
    if (outboxOn) {
      await db.query(
        `UPDATE settings SET value = value || '{"enabled":true,"event_intake":true,"outbox":true,"escalate":true}'::jsonb
          WHERE key = 'automation.orchestration'`);
    }
    // Shipped OFF (item 19): the chain runs only after an admin enables it.
    await db.query(
      `UPDATE settings SET value = value || '{"enabled":true}'::jsonb
        WHERE key = 'governance.qa_escalation'`);
    await assignQa();
    await fn();
  } finally {
    await db.query('ROLLBACK');
  }
}

describe('QA corrective escalation (999713)', () => {
  it('critical NCR opens one Corrective WO, notifies independent QA, raises one steering submission and one Outbox event', async () => {
    await inTx(async () => {
      const site = await makeSite(db, REGION, { prefix: `${PREFIX}A`.toUpperCase() });
      const committee = await db.query(
        `INSERT INTO steering_committees (code, name_en, scope_kind, enabled, created_by)
         VALUES ($1, 'QA escalation test committee', 'global', true, $2) RETURNING id`,
        [`${PREFIX}-global`, admin.user.id]);
      const ncr = await insertQuality(site.id, 'ncr', {
        record_code: `${PREFIX}-NCR1`, severity: 'CRITICAL', ncr_status: 'Open',
        description: 'Critical weld defect', raised_date: '2026-01-10', due_date: '2026-01-17',
      });
      await approve(ncr.id);

      const wos = await workOrders(ncr.entity_id);
      expect(wos.length).toBe(1);
      expect(wos[0]!.state).toBe('entry');
      expect(wos[0]!.source).toBe('automation');
      expect(wos[0]!.data).toMatchObject({
        work_type: 'Corrective', source: 'Defect', priority: 'Critical', status: 'Reported',
        sla_due_date: '2026-01-17',
      });

      const notes = await db.query(
        `SELECT user_id FROM notifications WHERE kind = 'alert_rule' AND user_id = ANY($1::uuid[])`,
        [[qa.user.id, admin.user.id]]);
      // QA holder notified; the creator/approver (also assigned QA) is not.
      expect(notes.rows.map((r: { user_id: string }) => r.user_id)).toEqual([qa.user.id]);

      const subs = await db.query(
        `SELECT committee_id, kind, stage, presenter_id, exceeds_pmo_delegation
           FROM steering_submissions WHERE gate_ref = $1`, [`qa-corrective:${ncr.entity_id}`]);
      expect(subs.rows.length).toBe(1);
      expect(subs.rows[0]).toMatchObject({
        committee_id: committee.rows[0].id, kind: 'other', stage: 'committee',
        presenter_id: qa.user.id, exceeds_pmo_delegation: true,
      });

      const outbox = await db.query(
        `SELECT source, event FROM automation_event_outbox WHERE dedupe_key = $1`,
        [`qa-corrective:${ncr.entity_id}`]);
      expect(outbox.rows).toEqual([{ source: 'quality', event: 'qa_critical_violation' }]);

      // Repeat approval: no second WO, submission or notification.
      await db.query(`UPDATE register_records SET state = 'in_review' WHERE id = $1`, [ncr.id]);
      await approve(ncr.id);
      expect((await workOrders(ncr.entity_id)).length).toBe(1);
      const subs2 = await db.query(
        `SELECT count(*)::int AS n FROM steering_submissions WHERE gate_ref = $1`,
        [`qa-corrective:${ncr.entity_id}`]);
      expect(subs2.rows[0].n).toBe(1);
      const notes2 = await db.query(
        `SELECT count(*)::int AS n FROM notifications WHERE kind = 'alert_rule' AND user_id = $1`,
        [qa.user.id]);
      expect(notes2.rows[0].n).toBe(1);

      // Repeat door calls answer the existing chain and write nothing new:
      // one WO, one submission, one Outbox row, one notification.
      for (let i = 0; i < 2; i++) {
        const door = await db.query(`SELECT qa_escalate_record($1::uuid) AS r`, [ncr.id]);
        expect(door.rows[0].r).toMatchObject({ escalated: true, already: true, can_execute: false });
      }
      expect((await workOrders(ncr.entity_id)).length).toBe(1);
      const outbox2 = await db.query(
        `SELECT count(*)::int AS n FROM automation_event_outbox WHERE dedupe_key = $1`,
        [`qa-corrective:${ncr.entity_id}`]);
      expect(outbox2.rows[0].n).toBe(1);
    }, true);
  });

  it('critical snag also opens a Corrective WO; with committee escalation off, no submission is raised', async () => {
    await inTx(async () => {
      const site = await makeSite(db, REGION, { prefix: `${PREFIX}B`.toUpperCase() });
      await db.query(
        `UPDATE register_definitions
            SET rules = jsonb_set(rules, '{corrective_escalation,escalate_to_committee}', 'false'::jsonb)
          WHERE register_key = 'quality'`);
      const snag = await insertQuality(site.id, 'snag', {
        record_code: `${PREFIX}-SNG1`, severity: 'CRITICAL', stage: 'CW QC', description: 'Critical snag',
      });
      await approve(snag.id);
      expect((await workOrders(snag.entity_id)).length).toBe(1);
      const subs = await db.query(
        `SELECT count(*)::int AS n FROM steering_submissions WHERE gate_ref = $1`,
        [`qa-corrective:${snag.entity_id}`]);
      expect(subs.rows[0].n).toBe(0);
    });
  });

  it('negative: shipped OFF opens nothing until enabled', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, admin.user.id);
      const cfg = await db.query(
        `SELECT value ->> 'enabled' AS enabled FROM settings WHERE key = 'governance.qa_escalation'`);
      expect(cfg.rows[0].enabled).toBe('false');
      const site = await makeSite(db, REGION, { prefix: `${PREFIX}OFF`.toUpperCase() });
      const ncr = await insertQuality(site.id, 'ncr', {
        record_code: `${PREFIX}-OFF1`, severity: 'CRITICAL', ncr_status: 'Open',
      });
      await approve(ncr.id);
      expect((await workOrders(ncr.entity_id)).length).toBe(0);
      const audits = await db.query(
        `SELECT count(*)::int AS n FROM audit_log
          WHERE action = 'qa_corrective_escalated' AND entity_id = $1`, [ncr.entity_id]);
      expect(audits.rows[0].n).toBe(0);
      const outbox = await db.query(
        `SELECT count(*)::int AS n FROM automation_event_outbox WHERE dedupe_key = $1`,
        [`qa-corrective:${ncr.entity_id}`]);
      expect(outbox.rows[0].n).toBe(0);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('negative: malformed enabled values stay OFF and never break approval', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, admin.user.id);
      const site = await makeSite(db, REGION, { prefix: `${PREFIX}BAD`.toUpperCase() });
      // Only the JSON boolean true enables (item 19, fail-closed): the
      // string "yes" must not enable, and "banana" must not throw.
      for (const bad of ['yes', 'banana']) {
        await db.query(
          `UPDATE settings SET value = value || jsonb_build_object('enabled', $1::text)
            WHERE key = 'governance.qa_escalation'`, [bad]);
        const ncr = await insertQuality(site.id, 'ncr', {
          record_code: `${PREFIX}-BAD-${bad}`, severity: 'CRITICAL', ncr_status: 'Open',
        });
        await approve(ncr.id);
        expect((await workOrders(ncr.entity_id)).length).toBe(0);
        const audits = await db.query(
          `SELECT count(*)::int AS n FROM audit_log
            WHERE action = 'qa_corrective_escalated' AND entity_id = $1`, [ncr.entity_id]);
        expect(audits.rows[0].n).toBe(0);
        const door = await db.query(`SELECT qa_escalate_record($1::uuid) AS r`, [ncr.id]);
        expect(door.rows[0].r).toMatchObject({ escalated: false, reason: 'disabled' });
      }
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('negative: MAJOR severity, closed critical NCR and non-quality types open nothing', async () => {
    await inTx(async () => {
      const site = await makeSite(db, REGION, { prefix: `${PREFIX}C`.toUpperCase() });
      const major = await insertQuality(site.id, 'ncr', {
        record_code: `${PREFIX}-NCR2`, severity: 'MAJOR', ncr_status: 'Open',
      });
      await approve(major.id);
      expect((await workOrders(major.entity_id)).length).toBe(0);

      const closed = await insertQuality(site.id, 'ncr', {
        record_code: `${PREFIX}-NCR3`, severity: 'CRITICAL', ncr_status: 'Verified',
      });
      await approve(closed.id);
      expect((await workOrders(closed.entity_id)).length).toBe(0);

      const qc = await insertQuality(site.id, 'qc', {
        record_code: `${PREFIX}-QC1`, severity: 'CRITICAL', result: 'Fail',
      });
      await approve(qc.id);
      expect((await workOrders(qc.entity_id)).length).toBe(0);

      const audits = await db.query(
        `SELECT count(*)::int AS n FROM audit_log
          WHERE action = 'qa_corrective_escalated' AND entity_id = ANY($1::text[])`,
        [[major.entity_id, closed.entity_id, qc.entity_id]]);
      expect(audits.rows[0].n).toBe(0);
    });
  });
});

describe('AUTO-15 qa auto loops (12845)', () => {
  it('migration mirror identical; doors, snag emit and OFF defaults present', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const sql = readFileSync(
      join(__dirname, '../prisma/migrations/12845_qa_auto_loops/migration.sql'), 'utf8');
    const mirror = readFileSync(join(__dirname, '../../../db/sql/12845_qa_auto_loops.sql'), 'utf8');
    expect(mirror).toBe(sql);
    expect(sql).toContain('cwo_closes_defect');
    expect(sql).toContain('qa_corrective_draft_ensure');
    expect(sql).toContain('quality.snag_created');
    expect(sql).toContain('corrective_draft_enabled');
    expect(sql).not.toContain('pg_get_functiondef');
    expect(sql).not.toContain('pmis_definer');
    const { correctiveDraftVerdict, cwoClosesDefectVerdict, DEFAULT_QA_ESCALATION } =
      await import('../src/registers/qa-escalation.rules');
    expect(DEFAULT_QA_ESCALATION.corrective_draft_enabled).toBe(false);
    expect(correctiveDraftVerdict(DEFAULT_QA_ESCALATION, { severity: 'low' }).create).toBe(false);
    const on = { ...DEFAULT_QA_ESCALATION, corrective_draft_enabled: true };
    expect(correctiveDraftVerdict(on, { severity: 'low' }).create).toBe(true);
    expect(cwoClosesDefectVerdict(on, { cwo_status: 'Closed', verifier_ref: 'u1', executor_ref: 'u1' }).move).toBe(false);
    expect(cwoClosesDefectVerdict(on, { cwo_status: 'Closed', verifier_ref: 'u2', executor_ref: 'u1' }).ncr_status)
      .toBe('Pending verification');
  });
});
