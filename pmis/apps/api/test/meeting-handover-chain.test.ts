import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, superDb } from './helpers';
import { makeSite } from './wf-helpers';
import {
  CHAIN_SETTINGS_DEFAULT, chainDedupe, chainOutcomeIsRecoverable,
  chainSettingsProblem, chainTowerSuppressed, dlpMayClose,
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
    // Recovery + tower gate are in the SQL, not only in this mirror.
    expect(migration).toContain('chain_reevaluate');
    // Item 19: direct insert is OFF-gated and parked from the generic drain.
    expect(migration).toContain("'event_intake_off'");
    expect(migration).toContain("automation_orchestration_enabled('event_intake')");
    expect(migration).toContain("'retry_after'");
    expect(migration).toContain('automation_tower_flows_gate()');
    expect(migration).toContain("'infinity'::timestamptz");
    // Sole drain owner: no bulk unpark to a due instant, and the
    // generic drain excludes the chain sources (loop, dead-letter
    // auto-replay and blocked count) in the same migration.
    expect(migration).not.toContain('SET available_at = now(), updated_at = now()');
    expect(migration).toContain("x.source NOT IN ('meeting_chain', 'handover_chain')");
    expect(migration).toContain('chain_sole_drain_patch');
    // The app role calls the drain directly (admin door + daily job,
    // as automation_outbox_drain in 99994); the in-function door check
    // (signed job / chain intake / System Admin) is the gate.
    // Once in the definer-only list, once in the app-role door list.
    expect(migration.split("'chain_outbox_drain(integer)'").length - 1).toBe(2);
    expect(chainOutcomeIsRecoverable({ status: 'blocked', blocked: 'handover_gate' })).toBe(true);
    expect(chainOutcomeIsRecoverable({ status: 'skipped', skipped: 'generate_lessons_off' })).toBe(true);
    expect(chainOutcomeIsRecoverable({ status: 'done' })).toBe(false);
    expect(chainTowerSuppressed({ enabled: false })).toBe(true);
    expect(chainTowerSuppressed({ automation_flows_enabled: false })).toBe(true);
    expect(chainTowerSuppressed({ readable: false })).toBe(true);
    expect(chainTowerSuppressed({ enabled: true, automation_flows_enabled: true })).toBe(false);
    expect(migration).toContain('meeting_is_participant(x.meeting_id)');
    expect(migration).toContain("PERFORM public.wf_err('not_found')");
  });
});

describe('meeting/handover chain in the database (999996)', () => {
  let db: PgClient;
  let savedSettings = '';
  let savedOrchestration = '';
  let userId = '';
  let taskDefCode = '';

  const setChain = async (enabled: boolean,
    handoverOver: Partial<typeof CHAIN_SETTINGS_DEFAULT.handover_chain> = {}) => {
    const cfg = {
      enabled,
      meeting_actions: { ...CHAIN_SETTINGS_DEFAULT.meeting_actions, task_def_code: taskDefCode },
      handover_chain: { ...CHAIN_SETTINGS_DEFAULT.handover_chain, ...handoverOver },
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
  const outboxRow = async (dedupe: string) => (await db.query(
    `SELECT status, result, last_error, available_at FROM automation_event_outbox
      WHERE dedupe_key = $1`, [dedupe])).rows[0];
  const setTower = async (master: boolean, flows: boolean) => {
    await db.query(
      `UPDATE settings SET value = jsonb_set(
          jsonb_set(coalesce(value, '{}'::jsonb), '{enabled}', $1::jsonb),
          '{engines,automation_flows,enabled}', $2::jsonb), updated_at = now()
        WHERE key = 'automation.control_tower'`,
      [JSON.stringify(master), JSON.stringify(flows)]);
  };
  const drainChain = async () => {
    await db.query(`SELECT set_config('app.chain_emit', '1', true)`);
    return (await db.query(`SELECT public.chain_outbox_drain(50) AS r`)).rows[0].r;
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
    savedOrchestration = (await db.query(
      `SELECT value::text AS v FROM settings WHERE key = 'automation.orchestration'`)).rows[0]?.v ?? '{}';
    await db.query(
      `UPDATE settings SET value = value || '{"enabled":true,"event_intake":true,"outbox":true}'::jsonb
        WHERE key = 'automation.orchestration'`);
    await setChain(true);
  });
  afterAll(async () => {
    await db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now()
                     WHERE key = 'automation.meeting_handover_chain'`, [savedSettings]);
    await db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now()
                     WHERE key = 'automation.orchestration'`, [savedOrchestration]);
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
    expect(linked.task_id,
      JSON.stringify(await outboxRow(`meeting-action:${action}`))).toBeTruthy();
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
    expect(asBuilt,
      JSON.stringify(await outboxRow(
        `handover-chain:readiness_handover:${handoverId}:handover_approved`))).toHaveLength(1);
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

  it('folded negatives block pending (never done) and recover on date/NCR fix', () => inTx(async () => {
    // Missing O&M date: blocked, no As-Built, then the date fix recovers.
    const site = await makeSite(db, 5, { prefix: 'CHN' });
    const handoverId = await rec('readiness_handover', site, 'approved', {
      hoto_package_actual_date: '2026-12-21',
    });
    expect(await generated('as_built', site.id)).toHaveLength(0);
    let row = await outboxRow(`handover-chain:readiness_handover:${handoverId}:handover_approved`);
    expect(row.status).toBe('pending');
    expect(row.result.status).toBe('blocked');
    expect(row.result.reasons).toContain('om_acceptance_date_missing');
    await db.query(`UPDATE register_records
                       SET data = data || '{"om_acceptance_date": "2026-12-20"}'::jsonb
                     WHERE entity_id = $1`, [handoverId]);
    const asBuilt = await generated('as_built', site.id);
    expect(asBuilt).toHaveLength(1);
    expect(asBuilt[0].data.readiness_record_id).toBe(handoverId);
    row = await outboxRow(`handover-chain:readiness_handover:${handoverId}:handover_approved`);
    expect(row.status).toBe('done');

    // N/A without its reason blocks; supplying the reason recovers.
    const site2 = await makeSite(db, 5, { prefix: 'CHN' });
    const h2 = await rec('readiness_handover', site2, 'approved', {
      om_acceptance_date: '2026-12-20', hoto_package_actual_date: '2026-12-21',
      om_checklist: 'N/A', na_reason: '',
    });
    expect(await generated('as_built', site2.id)).toHaveLength(0);
    row = await outboxRow(`handover-chain:readiness_handover:${h2}:handover_approved`);
    expect(row.status).toBe('pending');
    expect(row.result.reasons).toContain('om_na_reason_missing');
    await db.query(`UPDATE register_records
                       SET data = data || '{"na_reason": "No O&M scope on this site"}'::jsonb
                     WHERE entity_id = $1`, [h2]);
    expect(await generated('as_built', site2.id)).toHaveLength(1);

    // Open critical NCR blocks; closing it recovers without replay.
    const site3 = await makeSite(db, 5, { prefix: 'CHN' });
    const ncr = randomUUID();
    await db.query(
      `INSERT INTO register_records (entity_id, version_no, is_current, register_key, record_type,
          site_id, region_id, state, data, created_by)
       VALUES ($1, 1, true, 'quality', 'ncr', $2, $3, 'entry', $4::jsonb, $5)`,
      [ncr, site3.id, site3.region,
       JSON.stringify({ severity: 'critical', ncr_status: 'open' }), userId]);
    const h3 = await rec('readiness_handover', site3, 'approved', {
      om_acceptance_date: '2026-12-20', hoto_package_actual_date: '2026-12-21',
    });
    expect(await generated('as_built', site3.id)).toHaveLength(0);
    row = await outboxRow(`handover-chain:readiness_handover:${h3}:handover_approved`);
    expect(row.status).toBe('pending');
    expect(row.result.reasons).toContain('open_critical_ncr');
    const audit = (await db.query(
      `SELECT count(*)::int AS n FROM audit_log
        WHERE action = 'handover_chain_blocked' AND entity_id = $1`, [h3])).rows[0].n;
    expect(audit).toBeGreaterThanOrEqual(1);
    await db.query(`UPDATE register_records
                       SET data = data || '{"ncr_status": "closed"}'::jsonb
                     WHERE entity_id = $1`, [ncr]);
    expect(await generated('as_built', site3.id)).toHaveLength(1);
  }));

  it('warranty blocked on incomplete handover recovers; lessons skipped recovers on enable', () => inTx(async () => {
    const site = await makeSite(db, 5, { prefix: 'CHN' });
    const handoverId = await rec('readiness_handover', site, 'approved', {
      hoto_package_actual_date: '2026-12-21',
    });
    const asBuiltId = await rec('as_built', site, 'approved', {});
    expect(await generated('warranty_dlp', site.id)).toHaveLength(0);
    let row = await outboxRow(`handover-chain:as_built:${asBuiltId}:as_built_approved`);
    expect(row.status).toBe('pending');
    expect(row.result.status).toBe('blocked');
    expect(row.result.blocked).toBe('handover_incomplete');
    await db.query(`UPDATE register_records
                       SET data = data || '{"om_acceptance_date": "2026-12-20"}'::jsonb
                     WHERE entity_id = $1`, [handoverId]);
    const warranty = await generated('warranty_dlp', site.id);
    expect(warranty).toHaveLength(1);
    expect(warranty[0].data.start_date).toBe('2026-12-20');
    expect(warranty[0].data.readiness_record_id).toBe(handoverId);

    // Lessons generation off + not mandatory: skipped pending, then
    // enabling the setting and re-evaluating generates the draft.
    await setChain(true, { generate_lessons_on_warranty_approved: false, lessons_mandatory: false });
    await db.query(`UPDATE register_records SET state = 'approved', is_current = true,
                      approved_at = now() WHERE entity_id = $1`, [warranty[0].entity_id]);
    expect(await generated('lessons_learned', site.id)).toHaveLength(0);
    row = await outboxRow(`handover-chain:warranty_dlp:${warranty[0].entity_id}:warranty_approved`);
    expect(row.status).toBe('pending');
    expect(row.result.status).toBe('skipped');
    await setChain(true, { generate_lessons_on_warranty_approved: true, lessons_mandatory: false });
    await db.query(`SELECT public.chain_reevaluate(NULL, NULL)`);
    await drainChain();
    const lessons = await generated('lessons_learned', site.id);
    expect(lessons).toHaveLength(1);
    expect(lessons[0].data.readiness_record_id).toBe(handoverId);
  }));

  it('mandatory lessons generate in the database even when generation is off', () => inTx(async () => {
    await setChain(true, { generate_lessons_on_warranty_approved: false, lessons_mandatory: true });
    const site = await makeSite(db, 5, { prefix: 'CHN' });
    await rec('readiness_handover', site, 'approved', {
      om_acceptance_date: '2026-12-20', hoto_package_actual_date: '2026-12-21',
    });
    const asBuilt = await generated('as_built', site.id);
    await db.query(`UPDATE register_records SET state = 'approved', is_current = true,
                      approved_at = now() WHERE entity_id = $1`, [asBuilt[0].entity_id]);
    const warranty = await generated('warranty_dlp', site.id);
    await db.query(`UPDATE register_records SET state = 'approved', is_current = true,
                      approved_at = now() WHERE entity_id = $1`, [warranty[0].entity_id]);
    expect(await generated('lessons_learned', site.id)).toHaveLength(1);
  }));

  it('tower gate suppresses the chain fail-closed and recovers on re-enable', () => inTx(async () => {
    const site = await makeSite(db, 5, { prefix: 'CHN' });
    await setTower(false, true);
    const handoverId = await rec('readiness_handover', site, 'approved', {
      om_acceptance_date: '2026-12-20', hoto_package_actual_date: '2026-12-21',
    });
    expect(await generated('as_built', site.id)).toHaveLength(0);
    let row = await outboxRow(`handover-chain:readiness_handover:${handoverId}:handover_approved`);
    expect(row.status).toBe('pending');
    expect(row.result.status).toBe('parked');
    expect(row.result.reason).toBe('tower_master_disabled');
    const suppressed = await drainChain();
    expect(suppressed.status).toBe('suppressed');
    expect(await generated('as_built', site.id)).toHaveLength(0);
    // automation_flows engine off suppresses the same way.
    await setTower(true, false);
    const suppressed2 = await drainChain();
    expect(suppressed2.status).toBe('suppressed');
    expect(suppressed2.tower_gate.reason).toBe('automation_flows_disabled');
    expect(await generated('as_built', site.id)).toHaveLength(0);
    await setTower(true, true);
    const drained = await drainChain();
    expect(drained.done).toBeGreaterThanOrEqual(1);
    const asBuilt = await generated('as_built', site.id);
    expect(asBuilt).toHaveLength(1);
    expect(asBuilt[0].data.readiness_record_id).toBe(handoverId);
    row = await outboxRow(`handover-chain:readiness_handover:${handoverId}:handover_approved`);
    expect(row.status).toBe('done');
  }));

  it('OFF gate queues nothing; generic drain never consumes or replays a chain row', () => inTx(async () => {
    const actionId = randomUUID();
    const dedupe = `meeting-action:${actionId}`;
    // Chain OFF: the direct insert is gated, no row, nothing fires.
    await setChain(false);
    const off = (await db.query(
      `SELECT public.chain_enqueue('meeting_chain', 'meeting_action_confirmed',
         jsonb_build_object('kind', 'connect', 'action_id', $1::uuid, 'dedupe', $2), $2) AS r`,
      [actionId, dedupe])).rows[0].r;
    expect(off.status).toBe('off');
    expect(off.reason).toBe('chain_off');
    expect(await outboxRow(dedupe)).toBeUndefined();
    // Event intake OFF gates the same insert.
    await setChain(true);
    await db.query(`UPDATE settings SET value = value || '{"event_intake":false}'::jsonb
                     WHERE key = 'automation.orchestration'`);
    const intakeOff = (await db.query(
      `SELECT public.chain_enqueue('meeting_chain', 'meeting_action_confirmed',
         jsonb_build_object('kind', 'connect', 'action_id', $1::uuid, 'dedupe', $2), $2) AS r`,
      [actionId, dedupe])).rows[0].r;
    expect(intakeOff.status).toBe('off');
    expect(intakeOff.reason).toBe('event_intake_off');
    expect(await outboxRow(dedupe)).toBeUndefined();
    await db.query(`UPDATE settings SET value = value || '{"event_intake":true,"outbox":true,"outbox_dead_letter_auto":true}'::jsonb
                     WHERE key = 'automation.orchestration'`);

    // A legacy due chain row and an old dead chain row: the generic
    // drain must neither fire the first as a flow dispatch nor
    // auto-replay the second back to due pending.
    const dueId = randomUUID();
    const deadId = randomUUID();
    await db.query(
      `INSERT INTO automation_event_outbox (dedupe_key, source, event, subject, subject_key, available_at)
       VALUES ($1, 'meeting_chain', 'meeting_action_confirmed',
               jsonb_build_object('kind', 'connect', 'action_id', $2::uuid), $1, now())`,
      [`meeting-action:${dueId}`, dueId]);
    await db.query(
      `INSERT INTO automation_event_outbox (dedupe_key, source, event, subject, subject_key, status, attempts, dead_at, processed_at)
       VALUES ($1, 'handover_chain', 'handover_approved',
               jsonb_build_object('record_id', $2::uuid), $1, 'dead', 5,
               now() - interval '30 days', now() - interval '30 days')`,
      [`handover-chain:readiness_handover:${deadId}:handover_approved`, deadId]);
    await db.query(`SELECT set_config('app.automation_emit', '1', true)`);
    await db.query(`SELECT public.automation_outbox_drain(500) AS r`);
    const due = await outboxRow(`meeting-action:${dueId}`);
    expect(due.status).toBe('pending');
    expect(due.result).toBeNull();
    const dead = await outboxRow(`handover-chain:readiness_handover:${deadId}:handover_approved`);
    expect(dead.status).toBe('dead');

    // Batch limit: the remainder stays parked at infinity, invisible
    // to the generic drain, until the chain drain itself runs it.
    const secondId = randomUUID();
    await db.query(
      `INSERT INTO automation_event_outbox (dedupe_key, source, event, subject, subject_key, available_at)
       VALUES ($1, 'meeting_chain', 'meeting_action_confirmed',
               jsonb_build_object('kind', 'connect', 'action_id', $2::uuid), $1, 'infinity'::timestamptz)`,
      [`meeting-action:${secondId}`, secondId]);
    await db.query(`SELECT set_config('app.chain_emit', '1', true)`);
    await db.query(`SELECT public.chain_outbox_drain(1) AS r`);
    const second = await outboxRow(`meeting-action:${secondId}`);
    expect(second.status).toBe('pending');
    expect(String(second.available_at)).toContain('infinity');
    await db.query(`SELECT public.automation_outbox_drain(500) AS r`);
    expect((await outboxRow(`meeting-action:${secondId}`)).status).toBe('pending');
    expect((await outboxRow(`meeting-action:${secondId}`)).result).toBeNull();
    // The chain drain alone evaluates it: unconfirmed action, skipped
    // pending (never done), still parked at infinity.
    await drainChain();
    const evaluated = await outboxRow(`meeting-action:${secondId}`);
    expect(evaluated.status).toBe('pending');
    expect(evaluated.result.status).toBe('skipped');
    expect(String(evaluated.available_at)).toContain('infinity');
  }));

  it('provenance stamps pre-existing As-Built and picks the linked handover deterministically', () => inTx(async () => {
    const site = await makeSite(db, 5, { prefix: 'CHN' });
    const asBuiltId = await rec('as_built', site, 'entry', {}, true);
    const linked = await rec('readiness_handover', site, 'approved', {
      om_acceptance_date: '2026-01-01', hoto_package_actual_date: '2026-01-02',
      as_built_id: asBuiltId,
    });
    // A later approved handover row for the same site (defensive:
    // the one-per-site index guards version 1) must not steal the
    // stamp or the warranty start_date from the linked one.
    await db.query(
      `INSERT INTO register_records (entity_id, version_no, is_current, register_key, site_id,
          region_id, state, data, created_by, approved_at)
       VALUES ($1, 2, true, 'readiness_handover', $2, $3, 'approved', $4::jsonb, $5, now())`,
      [randomUUID(), site.id, site.region,
       JSON.stringify({ om_acceptance_date: '2026-06-01', hoto_package_actual_date: '2026-06-02' }),
       userId]);
    let asBuilt = await generated('as_built', site.id);
    expect(asBuilt).toHaveLength(1);
    expect(asBuilt[0].data.readiness_record_id).toBe(linked);
    await db.query(`UPDATE register_records SET state = 'approved', is_current = true,
                      approved_at = now() WHERE entity_id = $1`, [asBuiltId]);
    const warranty = await generated('warranty_dlp', site.id);
    expect(warranty).toHaveLength(1);
    expect(warranty[0].data.start_date).toBe('2026-01-01');
    expect(warranty[0].data.readiness_record_id).toBe(linked);
    // Lessons fall back to the site handover when the warranty link
    // is missing, and stamp the warranty back.
    await db.query(`UPDATE register_records SET data = data - 'readiness_record_id'
                     WHERE entity_id IN ($1, $2)`, [warranty[0].entity_id, asBuiltId]);
    await db.query(`UPDATE register_records SET state = 'approved', is_current = true,
                      approved_at = now() WHERE entity_id = $1`, [warranty[0].entity_id]);
    const lessons = await generated('lessons_learned', site.id);
    expect(lessons).toHaveLength(1);
    expect(lessons[0].data.warranty_record_id).toBe(warranty[0].entity_id);
    expect(lessons[0].data.readiness_record_id).toBe(linked);
    asBuilt = await generated('as_built', site.id);
    expect(asBuilt[0].data.readiness_record_id).toBe(linked);
  }));

  it('AUTO-10 migration 12841: one warranty door, mirror identical', () => {
    const sql = readFileSync(join(__dirname, '..', 'prisma', 'migrations',
      '12841_warranty_ensure', 'migration.sql'), 'utf8');
    const mirror12841 = readFileSync(join(root, 'db', 'sql', '12841_warranty_ensure.sql'), 'utf8');
    expect(mirror12841).toBe(sql);
    expect(sql).toContain('warranty_ensure');
    expect(sql).toContain('handover_batch_id');
    expect(sql).toContain('warranty_dlp_site_kind_uq');
    expect(sql).not.toContain('pg_get_functiondef');
    expect(sql).not.toContain('pmis_definer');
  });
  it('AUTO-10 tail 12893: index retried by the warranty door', () => {
    const sql = readFileSync(join(__dirname, '..', 'prisma', 'migrations',
      '12893_warranty_index', 'migration.sql'), 'utf8');
    const mirror12893 = readFileSync(join(root, 'db', 'sql', '12893_warranty_index.sql'), 'utf8');
    expect(mirror12893).toBe(sql);
    expect(sql).toContain('warranty_dlp_index_ensure');
    expect(sql).toContain('skipped_duplicates');
    expect(sql).not.toContain('pg_get_functiondef');
    expect(sql).not.toContain('pmis_definer');
  });
});
