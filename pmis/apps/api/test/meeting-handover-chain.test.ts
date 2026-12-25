import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, superDb } from './helpers';
import { makeSite } from './wf-helpers';
import {
  CHAIN_SETTINGS_DEFAULT, chainDedupe, chainSettingsProblem, dlpMayClose,
  handoverGateReasons, lessonsGeneratedOnWarrantyApproved,
  meetingTaskDecision, warrantyMayOpen, type ChainSettings,
} from '../src/jobs/meeting-handover-chain.rules';

/**
 * Gaps 4+5 (migration 999996): Meeting Action Items -> Tasks through the one
 * Outbox (dedupe, human-confirm only for AI proposals, escalation instead of
 * an incomplete task) and Readiness/Handover -> As-Built -> Warranty/DLP ->
 * Lessons Learned with mandatory settings-driven gates.
 */
const root = join(__dirname, '..', '..', '..');
const migration = readFileSync(
  join(__dirname, '..', 'prisma', 'migrations', '999996_meeting_handover_chain', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '999996_meeting_handover_chain.sql'), 'utf8');

const on = (): ChainSettings => ({
  ...structuredClone(CHAIN_SETTINGS_DEFAULT),
  enabled: true,
  meeting_actions: { ...CHAIN_SETTINGS_DEFAULT.meeting_actions, task_def_code: 'T1' },
});
const facts = {
  status: 'open', item_kind: 'action', extracted: true, confirmed_by: randomUUID(),
  task_id: null, title: 'Send the LLD', owner_id: randomUUID(), owner_active: true,
  due_at: '2026-12-30T00:00:00Z', site_id: randomUUID(), task_def_configured: true,
};
const handover = {
  handover_approved: true, om_acceptance_date: '2026-12-20',
  hoto_package_actual_date: '2026-12-21', as_built_approved: true,
  lessons_exists: true, lessons_approved: true,
};

describe('meeting/handover chain policy (999996)', () => {
  it('migration and db/sql mirror are byte-identical; settings ship OFF', () => {
    expect(mirror).toBe(migration);
    expect(CHAIN_SETTINGS_DEFAULT.enabled).toBe(false);
    expect(migration).toContain("'automation.meeting_handover_chain'");
    expect(migration).toContain('automation_event_outbox');
    expect(migration).not.toContain('CREATE TABLE');
  });

  it('AI proposal creates nothing until a human confirms (HITL, can_execute=false)', () => {
    expect(meetingTaskDecision(on(), { ...facts, status: 'proposed', confirmed_by: null }))
      .toEqual({ decision: 'skip', reason: 'not_confirmed_open_action' });
    expect(meetingTaskDecision(on(), { ...facts, confirmed_by: null }))
      .toEqual({ decision: 'skip', reason: 'ai_proposal_awaiting_human_confirm' });
    expect(meetingTaskDecision(on(), facts)).toEqual({ decision: 'create', due_defaulted: false });
    expect(migration).toContain("'can_execute', false");
    expect(migration).toContain('NOT x.extracted OR x.confirmed_by IS NOT NULL');
  });

  it('no owner / due / site / task definition escalates, never an incomplete task', () => {
    expect(meetingTaskDecision(on(), { ...facts, owner_id: null }).decision).toBe('escalate');
    expect(meetingTaskDecision(on(), { ...facts, owner_active: false }).decision).toBe('escalate');
    const strictDue = on(); strictDue.meeting_actions.require_due = true;
    expect(meetingTaskDecision(strictDue, { ...facts, due_at: null }).decision).toBe('escalate');
    expect(meetingTaskDecision(on(), { ...facts, due_at: null }))
      .toEqual({ decision: 'create', due_defaulted: true });
    expect(meetingTaskDecision(on(), { ...facts, site_id: null }).decision).toBe('escalate');
    expect(meetingTaskDecision(on(), { ...facts, task_def_configured: false }).decision).toBe('escalate');
    expect(meetingTaskDecision(CHAIN_SETTINGS_DEFAULT, facts)).toEqual({ decision: 'off' });
  });

  it('handover gate and DLP-close gate refuse exactly the incomplete states', () => {
    expect(warrantyMayOpen(on(), handover).allowed).toBe(true);
    expect(warrantyMayOpen(on(), { ...handover, handover_approved: false }).allowed).toBe(false);
    expect(warrantyMayOpen(on(), { ...handover, om_acceptance_date: null }).allowed).toBe(false);
    expect(warrantyMayOpen(on(), { ...handover, hoto_package_actual_date: null }).allowed).toBe(false);
    expect(warrantyMayOpen(on(), { ...handover, as_built_approved: false }).allowed).toBe(false);
    expect(dlpMayClose(on(), handover).allowed).toBe(true);
    expect(dlpMayClose(on(), { ...handover, lessons_exists: false, lessons_approved: false }).allowed).toBe(false);
    expect(dlpMayClose(on(), { ...handover, lessons_approved: false }).allowed).toBe(false);
    const bad = on();
    bad.handover_chain.generate_lessons_on_warranty_approved = false;
    bad.handover_chain.generate_lessons_on_dlp_close = true;
    bad.handover_chain.lessons_mandatory = false;
    expect(chainSettingsProblem(bad)).toContain('generated at warranty approval');
  });

  it('dedupe keys are stable per occurrence; outsider status is refused in SQL', () => {
    const id = randomUUID();
    expect(chainDedupe.connectAction(id)).toBe(`meeting-action:${id}`);
    expect(chainDedupe.connectAction(id)).toBe(chainDedupe.connectAction(id));
    expect(migration).toContain('ON CONFLICT (dedupe_key) DO NOTHING');
    expect(migration).toContain('meeting_is_participant(x.meeting_id)');
    expect(migration).toContain("PERFORM public.wf_err('not_found')");
  });
});

describe('meeting/handover chain in the database (999996)', () => {
  let db: PgClient;
  let savedSettings = '';
  let userId = '';
  let taskDefCode = '';

  const setChain = async (enabled: boolean) => {
    const cfg = {
      enabled,
      meeting_actions: { ...CHAIN_SETTINGS_DEFAULT.meeting_actions, task_def_code: taskDefCode },
      handover_chain: { ...CHAIN_SETTINGS_DEFAULT.handover_chain },
      version: 1,
    };
    await db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now()
                     WHERE key = 'automation.meeting_handover_chain'`, [JSON.stringify(cfg)]);
  };
  const rec = async (register: string, site: { id: string; region: number }, state: string,
    data: Record<string, unknown>, isCurrent = state === 'approved') => {
    const entity = randomUUID();
    await db.query(
      `INSERT INTO register_records (entity_id, version_no, is_current, register_key, site_id, region_id, state, data, created_by)
       VALUES ($1, 1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
      [entity, isCurrent, register, site.id, site.region, state, JSON.stringify(data), userId]);
    return entity;
  };
  const generated = async (register: string, siteId: string) =>
    (await db.query(
      `SELECT entity_id, state, data, custom FROM register_records
        WHERE register_key = $1 AND site_id = $2 AND state <> 'voided' ORDER BY created_at`,
      [register, siteId])).rows;

  const expectReject = async (run: () => Promise<unknown>, pattern: RegExp) => {
    await db.query('SAVEPOINT chain_expect_reject');
    await expect(run()).rejects.toThrow(pattern);
    await db.query('ROLLBACK TO SAVEPOINT chain_expect_reject');
  };
  const inTx = async (run: () => Promise<void>) => {
    await db.query('BEGIN');
    try {
      await beginAs(db, userId);
      await run();
    } finally {
      await db.query('ROLLBACK');
    }
  };

  beforeAll(async () => {
    db = await superDb();
    await db.query(`SELECT set_config('app.region_ids', '*', false)`);
    await db.query(`SELECT pg_advisory_lock(hashtext('meeting.handover.chain.suite'))`);
    savedSettings = (await db.query(
      `SELECT value::text AS v FROM settings WHERE key = 'automation.meeting_handover_chain'`)).rows[0].v;
    userId = (await db.query(
      `SELECT id FROM users WHERE status = 'active' AND deleted_at IS NULL AND NOT is_break_glass LIMIT 1`)).rows[0].id;
    taskDefCode = (await db.query(
      `SELECT code FROM task_definitions WHERE is_active ORDER BY effective_from DESC LIMIT 1`)).rows[0].code;
    await setChain(true);
  });
  afterAll(async () => {
    await db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now()
                     WHERE key = 'automation.meeting_handover_chain'`, [savedSettings]);
    await db.query(`SELECT pg_advisory_unlock(hashtext('meeting.handover.chain.suite'))`);
    await db.end();
  });

  it('confirmed action creates exactly one linked task; repeat event creates none', () => inTx(async () => {
    const site = await makeSite(db, 5, { prefix: 'CHN' });
    const meeting = (await db.query(
      `INSERT INTO connect_meetings (title, site_id, starts_at, ends_at, created_by)
       VALUES ('Chain meeting', $1, now(), now() + interval '1 hour', $2) RETURNING id`,
      [site.id, userId])).rows[0].id as string;
    const action = (await db.query(
      `INSERT INTO connect_meeting_action_items
         (meeting_id, title, owner_id, due_at, status, item_kind, extracted, created_by)
       VALUES ($1, 'Send the LLD', $2, now() + interval '3 days', 'proposed', 'action', true, $2)
       RETURNING id`, [meeting, userId])).rows[0].id as string;
    // AI proposal: no task, no outbox row, until a human confirms.
    expect((await db.query(`SELECT count(*)::int AS n FROM automation_event_outbox
                             WHERE dedupe_key = $1`, [`meeting-action:${action}`])).rows[0].n).toBe(0);
    await db.query(`UPDATE connect_meeting_action_items
                       SET status = 'open', confirmed_by = $2, confirmed_at = now() WHERE id = $1`,
      [action, userId]);
    const linked = (await db.query(
      `SELECT task_id FROM connect_meeting_action_items WHERE id = $1`, [action])).rows[0];
    expect(linked.task_id).toBeTruthy();
    const task = (await db.query(
      `SELECT ball_in_court_user_id, due_date, values FROM task_instances WHERE id = $1`,
      [linked.task_id])).rows[0];
    expect(task.ball_in_court_user_id).toBe(userId);
    expect(task.due_date).toBeTruthy();
    expect(task.values.meeting_action.meeting_id).toBe(meeting);
    expect(task.values.meeting_action.can_execute).toBe(false);
    // Re-emitting the same occurrence is a duplicate: still one task.
    const again = (await db.query(
      `SELECT public.chain_enqueue('meeting_chain', 'meeting_action_confirmed',
         jsonb_build_object('kind', 'connect', 'action_id', $1::uuid,
           'dedupe', 'meeting-action:' || $1::text),
         'meeting-action:' || $1::text) AS r`, [action])).rows[0].r;
    expect(again.status).toBe('duplicate');
    expect((await db.query(`SELECT count(*)::int AS n FROM task_instances
                             WHERE values -> 'meeting_action' ->> 'action_id' = $1`,
      [action])).rows[0].n).toBe(1);
  }));

  it('action without owner escalates in the Outbox and creates no task', () => inTx(async () => {
    const site = await makeSite(db, 5, { prefix: 'CHN' });
    const meeting = (await db.query(
      `INSERT INTO connect_meetings (title, site_id, starts_at, ends_at, created_by)
       VALUES ('Ownerless meeting', $1, now(), now() + interval '1 hour', $2) RETURNING id`,
      [site.id, userId])).rows[0].id as string;
    const action = (await db.query(
      `INSERT INTO connect_meeting_action_items
         (meeting_id, title, owner_id, due_at, status, item_kind, extracted, created_by)
       VALUES ($1, 'Nobody owns this', NULL, now() + interval '2 days', 'open', 'action', false, $2)
       RETURNING id`, [meeting, userId])).rows[0].id as string;
    const row = (await db.query(
      `SELECT task_id FROM connect_meeting_action_items WHERE id = $1`, [action])).rows[0];
    expect(row.task_id).toBeNull();
    const outbox = (await db.query(
      `SELECT status, last_error FROM automation_event_outbox WHERE dedupe_key = $1`,
      [`meeting-action:${action}`])).rows[0];
    expect(['pending', 'dead']).toContain(outbox.status);
    expect(outbox.last_error).toContain('no active owner');
  }));

  it('handover -> as-built -> warranty -> lessons, with both mandatory gates', () => inTx(async () => {
    const site = await makeSite(db, 5, { prefix: 'CHN' });
    // Gate 1: Warranty/DLP cannot open while Handover is incomplete.
    await expectReject(() => rec('warranty_dlp', site, 'entry', {
      warranty_kind: 'SiteDlp', start_basis: 'PAC', start_date: '2026-12-20', months: 12,
    }), /Warranty\/DLP cannot open/);

    const handoverId = await rec('readiness_handover', site, 'approved', {
      om_acceptance_date: '2026-12-20', hoto_package_actual_date: '2026-12-21',
    });
    const asBuilt = await generated('as_built', site.id);
    expect(asBuilt).toHaveLength(1);
    expect(asBuilt[0].state).toBe('entry');
    expect(asBuilt[0].data.readiness_record_id).toBe(handoverId);
    // Repeat approval event: no second As-Built.
    await db.query(`SELECT public.chain_enqueue('handover_chain', 'handover_approved',
      jsonb_build_object('record_id', $1::uuid, 'subject_id', $1::text),
      'handover-chain:readiness_handover:' || $1::text || ':handover_approved')`, [handoverId]);
    expect(await generated('as_built', site.id)).toHaveLength(1);

    await db.query(`UPDATE register_records SET state = 'approved', is_current = true,
                      approved_at = now() WHERE entity_id = $1`, [asBuilt[0].entity_id]);
    const warranty = await generated('warranty_dlp', site.id);
    expect(warranty).toHaveLength(1);
    expect(warranty[0].data.as_built_record_id).toBe(asBuilt[0].entity_id);
    expect(warranty[0].data.start_date).toBe('2026-12-20');

    await db.query(`UPDATE register_records SET state = 'approved', is_current = true,
                      approved_at = now() WHERE entity_id = $1`, [warranty[0].entity_id]);
    const lessons = await generated('lessons_learned', site.id);
    expect(lessons).toHaveLength(1);
    expect(lessons[0].data.warranty_record_id).toBe(warranty[0].entity_id);

    // Gate 2: DLP cannot close while the Lessons draft is unapproved.
    await expectReject(() => db.query(
      `UPDATE register_records SET data = data || '{"fac_date": "2027-12-20"}'::jsonb
        WHERE entity_id = $1`, [warranty[0].entity_id]), /DLP cannot close/);
    await db.query(`UPDATE register_records SET state = 'approved', is_current = true,
                      approved_at = now() WHERE entity_id = $1`, [lessons[0].entity_id]);
    await db.query(`UPDATE register_records SET data = data || '{"fac_date": "2027-12-20"}'::jsonb
                     WHERE entity_id = $1`, [warranty[0].entity_id]);
    const links = (await db.query(
      `SELECT count(*)::int AS n FROM record_links WHERE link_type = 'handover_chain'
        AND (from_id = $1 OR to_id = $1)`, [handoverId])).rows[0].n;
    expect(links).toBeGreaterThanOrEqual(1);
  }));

  it('folded #4446: Handover gate reasons and mandatory lessons', () => {
    const on = structuredClone(CHAIN_SETTINGS_DEFAULT);
    on.enabled = true;
    const facts = {
      handover_approved: true, om_acceptance_date: '2027-01-01',
      hoto_package_actual_date: '2027-01-02', as_built_approved: true,
      lessons_exists: false, lessons_approved: false,
    };
    expect(handoverGateReasons(on, facts)).toEqual([]);
    expect(handoverGateReasons(on, { ...facts, om_acceptance_date: null }))
      .toContain('om_acceptance_date_missing');
    expect(handoverGateReasons(on, { ...facts, om_checklist: 'N/A', na_reason: '' }))
      .toContain('om_na_reason_missing');
    expect(handoverGateReasons(on, { ...facts, open_critical_ncr: true }))
      .toContain('open_critical_ncr');
    const off = structuredClone(on);
    off.handover_chain.block_on_open_critical_ncr = false;
    expect(handoverGateReasons(off, { ...facts, open_critical_ncr: true })).toEqual([]);
    // Mandatory lessons cannot be switched off.
    const noGen = structuredClone(on);
    noGen.handover_chain.generate_lessons_on_warranty_approved = false;
    expect(lessonsGeneratedOnWarrantyApproved(noGen)).toBe(true);
    noGen.handover_chain.lessons_mandatory = false;
    expect(lessonsGeneratedOnWarrantyApproved(noGen)).toBe(false);
    expect(migration).toContain('handover_chain_blocked');
    expect(migration).toContain('open_critical_ncr');
    expect(migration).toContain('lessons_mandatory');
  });
});
