import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../auth/auth.types';
import { problems } from '../common/problem';
import { boolParam } from '../common/query';
import { DbService } from '../db/db.service';

export interface UserRefDto {
  id: string;
  display_name: string;
  employee_id: string | null;
}

export interface MatrixAssigneeDto {
  kind: 'user' | 'role' | 'group';
  ref_id: string;
  label: string;
  employee_id: string | null;
  user_id?: string;
  account_status?: 'active' | 'deactivated' | 'deleted';
}

/** L1 = Data Entry, L2 = Data Reviewer & Approver (owner decision 2026-11-01). The old middle level, still met on tasks submitted before migration 0032, is part of L2. */
export type LevelCode = 'L1' | 'L2';
export const levelCode = (kind: string): LevelCode => (kind === 'entry' ? 'L1' : 'L2');

export interface BallInCourtDto {
  level: number;
  level_kind: 'entry' | 'review' | 'approve';
  level_code: LevelCode;
  holders: MatrixAssigneeDto[];
  rule: 'any_one' | 'all_members';
  claimed_by?: UserRefDto;
  votes_done?: number;
  votes_needed?: number;
  external_party?: { id: string; name: string; type: string };
  no_eligible_holder: boolean;
  /** F2 (0.15.30): when the current level opened (the ball landed with its holders). */
  since?: string | null;
  /** F2 (0.15.30): working days from `since` to today (weekend Friday and Saturday plus the holidays of the task's calendar). */
  held_wd?: number | null;
}

export interface TaskSummaryDto {
  id: string;
  site_id: string;
  site_code: string;
  region_id: number;
  task_code: string;
  name_en: string;
  name_ar: string | null;
  stage_code: string;
  stream_code: string | null;
  /** 0.15.269: the workflow version the site runs on; the milestone/gate date rule applies from version 2. */
  workflow_version: number;
  /** 0.15.269: the task is the milestone task of its stage; on workflow version 2+ its date is computed, never typed. */
  is_milestone_task: boolean;
  state: string;
  current_level: number;
  levels_required: number;
  ball_in_court?: BallInCourtDto;
  planned_date: string | null;
  actual_date: string | null;
  sla: {
    code: string | null;
    min_wd: number | null;
    max_wd: number | null;
    start_event: string | null;
    start_date: string | null;
    elapsed_wd: number | null;
    due_date: string | null;
    colour: 'green' | 'amber' | 'red' | 'none';
    rule_id: string | null;
    rule_set_version: number | null;
    /** Q82: an approved task whose actual date is before its SLA start (a negative duration): a data-quality flag for review. */
    negative: boolean;
    /** 0052 (Q13, Q136): the end event of the rule; null = the actual date of the task. */
    end_event: string | null;
    /** 0052 (Q135): the rule keeps an inherited value waiting for the owner's confirmation ("Pending SLA Confirmation"). */
    pending_confirmation: boolean;
    /** 0052 (Q2): false when the scenario says this SLA is not measured on the site (D-1 for Hot / Cold Swap). */
    measured: boolean;
    /** 0052 (D4b): tentative holidays counted inside the SLA period; non-empty = the due date carries a "tentative date" badge. */
    tentative_holidays: string[];
    due_date_tentative: boolean;
    /** F2 (0.15.30): working days past the SLA maximum (0 when not late); null without a measured clock. */
    late_wd: number | null;
    /** F2 (0.15.30): working days left to the SLA maximum of a running task (0 when late); null when approved or without a measured clock. */
    left_wd: number | null;
  };
  slots_filled: number;
  slots_required: number;
  template_id: string | null;
  return_count: number;
  last_return_note: string | null;
  admin_override: boolean;
  /** Q462 (migration 0073): submitted without the mandatory documents under the historical-load waiver (the "Admin override" badge). */
  historical_no_documents: boolean;
  /** 0085: approved on a site whose workflow locks were off while a predecessor or a gate would have held it (the "Admin override" badge). */
  lock_bypassed: boolean;
  /** 0085: the lock it bypassed: predecessor_open:<codes> or gate_closed:<gate>; null when not bypassed. */
  lock_bypass_reason: string | null;
  /** 0092: approved directly by the historical Master import (admin override, no L2): the "Admin override" badge. */
  historical_direct_approved: boolean;
  holder_account_status?: 'active' | 'deactivated' | 'deleted';
  /** 0140 (B12b): the person the open task is on has an absence today (the "absent" badge). Only on open tasks. */
  holder_absent?: boolean;
  /** F2 (0.15.30): the last time a person acted on the open task (task_last_activity); null when the task is not open. */
  last_activity_at: string | null;
  /** F2 (0.15.30): working days since last_activity_at. */
  idle_working_days: number | null;
  /** F2 (0.15.30): idle for at least stale_after_wd working days (the stale badge). */
  stale: boolean;
  /** F2 (0.15.30): the idle limit in force (dashboard setting stale_idle_days, default 2). */
  stale_after_wd: number;
  lock_reasons: { kind: string; ref_code: string | null; message: string; count: number | null }[];
  /** Only in the Site Register task grid: register-owned fields shown read-through, editable through the source register (spec 2.7). */
  register_fields?: Record<string, unknown>[];
  version: number;
}

export interface TaskRow {
  id: string;
  site_id: string;
  site_code: string;
  region_id: number;
  task_def_id: string;
  task_code: string;
  name_en: string;
  name_ar: string | null;
  stage_code: string;
  stream_code: string | null;
  state: string;
  current_level: number;
  n_levels: number;
  frozen: boolean;
  planned_date: string | null;
  actual_date: string | null;
  due_date: string | null;
  planned_start: string | null;
  actual_start: string | null;
  submitted_date: string | null;
  approved_date: string | null;
  baseline_date: string | null;
  values: unknown;
  sla_rule_id: string | null;
  sla_min: number | null;
  sla_max: number | null;
  sla_start: string | null;
  sla_code: string | null;
  sla_rule_set_version: number | null;
  sla_start_date: string | null;
  sla_elapsed: number | null;
  sla_colour: 'green' | 'amber' | 'red' | 'none';
  sla_end_ref: string | null;
  sla_pending: boolean | null;
  sla_measured: boolean;
  sla_tentative: string[] | null;
  return_count: number;
  last_return_note: string | null;
  admin_override: boolean;
  historical_no_documents: boolean;
  lock_bypassed: boolean;
  lock_bypass_reason: string | null;
  historical_direct_approved: boolean;
  historical_batch_id: string | null;
  historical_flagged_at: Date | null;
  historical_missing: string[] | null;
  is_na: boolean;
  na_reason: string | null;
  version: number;
  pinned_user: string | null;
  external_party_id: string | null;
  workflow_version: number;
  is_milestone_task: boolean;
  kind: string | null;
  cell_id: string | null;
  rule: string | null;
  has_holder: boolean | null;
  votes_needed: bigint | null;
  votes_done: bigint | null;
  slots_filled: bigint;
  slots_required: bigint;
  template_id: string | null;
  ball_since: Date | null;
  ball_held_wd: number | null;
  last_activity_at: Date | null;
  idle_wd: number | null;
  stale_after: number;
}

/** The task states the stale flag looks at: the open ones, as the dashboard counter of stale tasks (F20) counts them. */
export const STALE_STATES = ['open', 'entry', 'in_review', 'in_approval', 'rejected'];

/** F2: the SLA overrun of a task, in working days, from the elapsed working days and the SLA maximum (min = green, max = limit, above = late). */
export function slaOverrun(state: string, elapsed: number | null, max: number | null, measured: boolean): { late_wd: number | null; left_wd: number | null } {
  if (!measured || elapsed === null || max === null) return { late_wd: null, left_wd: null };
  const late = Math.max(0, elapsed - max);
  return { late_wd: late, left_wd: state === 'approved' ? null : Math.max(0, max - elapsed) };
}

const SLA_COLOURS = ['green', 'amber', 'red', 'none'];

/**
 * F2 (0.15.30): the list filters on the timing of a task, as conditions on the aliases of taskSelect (sl, act, cfg):
 *  - `sla_colour`: one or more of green, amber, red, none (repeated or comma separated);
 *  - `stale`: true = idle for at least the stale limit, false = not stale.
 */
export function timingFilters(q: Record<string, unknown>): Prisma.Sql[] {
  const out: Prisma.Sql[] = [];
  const raw = q.sla_colour;
  if (raw !== undefined) {
    const list = (Array.isArray(raw) ? raw : [raw]).flatMap((x) => (typeof x === 'string' ? x.split(',') : [x])).map((x) => (typeof x === 'string' ? x.trim() : x));
    if (list.length === 0 || list.some((x) => typeof x !== 'string' || !SLA_COLOURS.includes(x))) {
      throw problems.validation([{ path: '/sla_colour', code: 'invalid', message: 'sla_colour is one or more of green, amber, red and none.' }]);
    }
    out.push(Prisma.sql`coalesce(sl.colour, 'none') = ANY(${[...new Set(list as string[])]}::text[])`);
  }
  const stale = boolParam(q, 'stale');
  if (stale === true) out.push(Prisma.sql`coalesce(act.idle_wd >= cfg.stale_after, false)`);
  if (stale === false) out.push(Prisma.sql`NOT coalesce(act.idle_wd >= cfg.stale_after, false)`);
  return out;
}

interface AssigneeRow {
  cell_id: string;
  kind: string;
  ref_id: string;
  label: string;
  employee_id: string | null;
  status: string | null;
  deleted: boolean | null;
}

interface UserLite {
  id: string;
  display_name: string;
  employee_id: string | null;
  status: string;
  deleted_at: Date | null;
}

const ACTIVE_STATES = ['open', 'entry', 'in_review', 'in_approval'];

/** The columns every task read needs. `${where}` must filter on alias t (task_instances); s, td, st and lv are joined here. */
export function taskSelect(extraWhere: Prisma.Sql, tail: Prisma.Sql = Prisma.empty): Prisma.Sql {
  return Prisma.sql`
    SELECT t.id::text AS id, t.site_id::text AS site_id, s.site_code, t.region_id, t.task_def_id::text AS task_def_id,
      td.code AS task_code, td.name_en, td.name_ar, st.code AS stage_code, st.stream_code, td.is_milestone_task,
      t.state::text AS state, t.current_level, lv.n AS n_levels, (t.path_frozen_at IS NOT NULL) AS frozen,
      t.planned_date::text AS planned_date, t.actual_date::text AS actual_date, t.due_date::text AS due_date,
      t.planned_start::text AS planned_start, t.actual_start::text AS actual_start, t.submitted_date::text AS submitted_date,
      t.approved_date::text AS approved_date, t.baseline_date::text AS baseline_date, t.values AS "values",
      t.sla_rule_id::text AS sla_rule_id, r.min_working_days AS sla_min, r.max_working_days AS sla_max, coalesce(r.start_ref, r.start_event) AS sla_start,
      r.code AS sla_code, rs.version AS sla_rule_set_version, t.sla_start_date::text AS sla_start_date, sl.elapsed AS sla_elapsed, sl.colour AS sla_colour,
      r.end_ref AS sla_end_ref, r.pending_confirmation AS sla_pending, sla_task_measured(t.id) AS sla_measured,
      CASE WHEN r.id IS NULL OR t.sla_start_date IS NULL THEN NULL
           ELSE sla_tentative_holidays(r.calendar_id, t.sla_start_date, CASE WHEN t.state = 'approved' THEN t.sla_end_date ELSE t.due_date END)::text[] END AS sla_tentative,
      t.return_count, t.last_return_note, t.admin_override, t.historical_no_documents, t.lock_bypassed, t.lock_bypass_reason, t.historical_direct_approved, t.historical_batch_id::text AS historical_batch_id,
      t.historical_flagged_at, t.historical_missing, t.is_na, t.na_reason, t.version,
      t.ball_in_court_user_id::text AS pinned_user, t.external_party_id::text AS external_party_id, wd.version AS workflow_version,
      k.kind, k.cell_id::text AS cell_id, k.rule::text AS rule, k.has_holder,
      k.votes_needed, k.votes_done,
      (SELECT count(*) FROM document_slots ds JOIN document_types dt ON dt.id = ds.doc_type_id
         WHERE ds.task_id = t.id AND dt.is_mandatory AND ds.status IN ('uploaded', 'in_review', 'approved')) AS slots_filled,
      (SELECT count(*) FROM document_slots ds JOIN document_types dt ON dt.id = ds.doc_type_id
         WHERE ds.task_id = t.id AND dt.is_mandatory AND ds.status::text <> 'not_required') AS slots_required,
      -- the approved template that enters this task's register (0037): the task's own register source, if it has one
      (SELECT tpl.template_id FROM register_task_sources rts JOIN template_definitions tpl ON tpl.register_key = rts.register_key AND tpl.is_active
         WHERE rts.task_code = td.code AND rts.is_active ORDER BY rts.sort_order LIMIT 1) AS template_id,
      bc.since AS ball_since, bc.held_wd AS ball_held_wd, act.last_at AS last_activity_at, act.idle_wd, cfg.stale_after
    FROM task_instances t
    JOIN sites s ON s.id = t.site_id
    JOIN workflow_definitions wd ON wd.id = s.workflow_version_id
    JOIN task_definitions td ON td.id = t.task_def_id
    JOIN stage_definitions st ON st.id = td.stage_id
    JOIN LATERAL (SELECT CASE WHEN t.path_frozen_at IS NULL THEN least(greatest(coalesce(td.approval_levels, st.approval_levels), 1), 3)
                              ELSE t.levels_required END AS n) lv ON true
    LEFT JOIN sla_rules r ON r.id = t.sla_rule_id
    LEFT JOIN sla_rule_sets rs ON rs.id = r.rule_set_id
    LEFT JOIN LATERAL (
      -- running task: working days from the start event to today; approved task: the value kept at approval (migration 0017)
      SELECT x.elapsed, sla_colour(x.elapsed, r.min_working_days, r.max_working_days) AS colour
      FROM (SELECT CASE WHEN t.sla_start_date IS NULL OR r.id IS NULL THEN NULL
                        WHEN t.state = 'approved' THEN t.sla_elapsed_wd
                        WHEN t.state IN ('open', 'entry', 'in_review', 'in_approval', 'rejected', 'suspended') THEN cal_workdays_between(t.sla_start_date, cal_today(), r.calendar_id)
                   END AS elapsed) x
    ) sl ON true
    LEFT JOIN LATERAL (
      SELECT x.kind, wf_cell(t.id, x.kind) AS cell_id, wf_rule(t.id, x.kind) AS rule, wf_has_holder(t.id, x.kind) AS has_holder,
        (SELECT count(*) FROM task_level_voters v WHERE v.task_id = t.id AND v.level = t.current_level AND v.round = t.level_round) AS votes_needed,
        (SELECT count(*) FROM task_level_voters v WHERE v.task_id = t.id AND v.level = t.current_level AND v.round = t.level_round AND v.voted_at IS NOT NULL) AS votes_done
      FROM (SELECT CASE WHEN t.state IN ('open', 'entry', 'in_review', 'in_approval') THEN wf_kind(lv.n, greatest(t.current_level, 1)) END AS kind) x
      WHERE x.kind IS NOT NULL
    ) k ON true
    LEFT JOIN LATERAL (
      -- F2: the ball at the current level since the level opened (older rows: the last approved transition, then the last update), in working days
      SELECT x.since, cal_workdays_between(cal_local_date(x.since), cal_today(), r.calendar_id) AS held_wd
      FROM (SELECT CASE WHEN k.kind IS NOT NULL THEN coalesce(t.level_opened_at,
                     (SELECT max(tr.at) FROM status_transitions tr WHERE tr.entity_type = 'task' AND tr.entity_id = t.id), t.updated_at) END AS since) x
    ) bc ON true
    LEFT JOIN LATERAL (
      -- F2: the stale flag: working days since the last activity of a person on the open task (0116)
      SELECT y.last_at, cal_workdays_between(cal_local_date(y.last_at), cal_today(), r.calendar_id) AS idle_wd
      FROM (SELECT CASE WHEN t.state::text = ANY(${STALE_STATES}::text[]) THEN task_last_activity(t.id) END AS last_at) y
    ) act ON true
    CROSS JOIN (SELECT task_stale_idle_days() AS stale_after) cfg
    WHERE ${extraWhere}
    ${tail}`;
}

@Injectable()
export class TaskViewService {
  constructor(private readonly db: DbService) {}

  async rows(sql: Prisma.Sql): Promise<TaskRow[]> {
    return this.db.tx.$queryRaw<TaskRow[]>(sql);
  }

  /** W8 item 6: the number of tasks of taskSelect(where), read with the caller's rights (the counts of My Work and the Approvals inbox). */
  async count(where: Prisma.Sql): Promise<number> {
    const r = await this.db.tx.$queryRaw<{ n: bigint }[]>(Prisma.sql`SELECT count(*) AS n FROM (${taskSelect(where)}) x`);
    return Number(r[0]?.n ?? 0);
  }

  /** TaskSummary items for rows (holders, claimants and external parties are looked up in three batched queries). */
  async summaries(rows: TaskRow[]): Promise<TaskSummaryDto[]> {
    const cells = [...new Set(rows.map((r) => r.cell_id).filter((x): x is string => !!x))];
    const userIds = [...new Set(rows.map((r) => r.pinned_user).filter((x): x is string => !!x))];
    const partyIds = [...new Set(rows.map((r) => r.external_party_id).filter((x): x is string => !!x))];

    const assignees = cells.length
      ? await this.db.tx.$queryRaw<AssigneeRow[]>(Prisma.sql`
          SELECT a.cell_id::text AS cell_id, a.kind::text AS kind, a.ref_id::text AS ref_id,
            coalesce(u.display_name, ro.name_en, g.name, '') AS label, u.employee_id, u.status::text AS status, (u.deleted_at IS NOT NULL) AS deleted
          FROM matrix_cell_assignees a
          LEFT JOIN users u ON a.kind = 'user' AND u.id = a.ref_id
          LEFT JOIN roles ro ON a.kind = 'role' AND ro.id = a.ref_id
          LEFT JOIN groups g ON a.kind = 'group' AND g.id = a.ref_id
          WHERE a.cell_id = ANY(${cells}::uuid[]) ORDER BY label, a.ref_id`)
      : [];
    const users = await this.usersByIds(userIds);
    const parties = partyIds.length
      ? await this.db.tx.$queryRaw<{ id: string; name: string; type: string }[]>(
          Prisma.sql`SELECT id::text AS id, name, type::text AS type FROM external_parties WHERE id = ANY(${partyIds}::uuid[])`)
      : [];

    const byCell = new Map<string, MatrixAssigneeDto[]>();
    for (const a of assignees) {
      const dto: MatrixAssigneeDto = {
        kind: a.kind as MatrixAssigneeDto['kind'],
        ref_id: a.ref_id,
        label: a.label,
        employee_id: a.kind === 'user' ? (a.employee_id?.trim() ?? null) : null,
      };
      if (a.kind === 'user') {
        dto.user_id = a.ref_id;
        dto.account_status = accountStatus(a.status, a.deleted);
      }
      const list = byCell.get(a.cell_id) ?? [];
      list.push(dto);
      byCell.set(a.cell_id, list);
    }

    // 0140 (B12b): the "absent" badge; the database answers nothing at once when nobody is absent today
    const open = rows.filter((r) => ACTIVE_STATES.includes(r.state)).map((r) => r.id);
    const absent = open.length
      ? new Set((await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT task_id::text AS id FROM rsn_holder_absent(${open}::uuid[])`)).map((x) => x.id))
      : new Set<string>();

    return rows.map((r) => {
      const dto: TaskSummaryDto = {
        id: r.id,
        site_id: r.site_id,
        site_code: r.site_code,
        region_id: r.region_id,
        task_code: r.task_code,
        name_en: r.name_en,
        name_ar: r.name_ar,
        stage_code: r.stage_code,
        stream_code: r.stream_code,
        workflow_version: r.workflow_version,
        is_milestone_task: r.is_milestone_task,
        state: r.state === 'rejected' ? 'entry' : r.state,
        current_level: r.current_level,
        levels_required: r.n_levels,
        planned_date: r.planned_date,
        actual_date: r.actual_date,
        sla: {
          code: r.sla_code,
          min_wd: r.sla_min,
          max_wd: r.sla_max,
          start_event: r.sla_start,
          start_date: r.sla_start_date,
          elapsed_wd: r.sla_elapsed,
          due_date: r.due_date,
          colour: r.sla_colour ?? 'none',
          rule_id: r.sla_rule_id,
          rule_set_version: r.sla_rule_set_version,
          negative: r.state === 'approved' && r.sla_elapsed !== null && r.sla_elapsed < 0,
          end_event: r.sla_end_ref ?? null,
          pending_confirmation: r.sla_pending === true,
          measured: r.sla_measured !== false,
          tentative_holidays: r.sla_tentative ?? [],
          due_date_tentative: (r.sla_tentative ?? []).length > 0,
          ...slaOverrun(r.state, r.sla_elapsed, r.sla_max, r.sla_measured !== false && r.sla_rule_id !== null),
        },
        slots_filled: Number(r.slots_filled),
        slots_required: Number(r.slots_required),
        template_id: r.template_id,
        return_count: r.return_count,
        last_return_note: r.last_return_note,
        admin_override: r.admin_override,
        historical_no_documents: r.historical_no_documents,
        lock_bypassed: r.lock_bypassed === true,
        lock_bypass_reason: r.lock_bypass_reason ?? null,
        historical_direct_approved: r.historical_direct_approved === true,
        last_activity_at: r.last_activity_at ? r.last_activity_at.toISOString() : null,
        idle_working_days: r.idle_wd ?? null,
        stale: r.idle_wd !== null && r.idle_wd !== undefined && r.idle_wd >= r.stale_after,
        stale_after_wd: r.stale_after,
        lock_reasons: [],
        version: r.version,
      };
      if (ACTIVE_STATES.includes(r.state)) dto.holder_absent = absent.has(r.id);
      if (r.kind) {
        const pinned = r.pinned_user ? users.get(r.pinned_user) : undefined;
        const party = r.external_party_id ? parties.find((p) => p.id === r.external_party_id) : undefined;
        dto.ball_in_court = {
          level: Math.max(r.current_level, 1),
          level_kind: r.kind as BallInCourtDto['level_kind'],
          level_code: levelCode(r.kind),
          holders: r.cell_id ? (byCell.get(r.cell_id) ?? []) : [],
          rule: (r.rule as BallInCourtDto['rule']) ?? 'any_one',
          no_eligible_holder: r.has_holder === false,
          since: r.ball_since ? r.ball_since.toISOString() : null,
          held_wd: r.ball_held_wd ?? null,
        };
        if (pinned) {
          dto.ball_in_court.claimed_by = { id: pinned.id, display_name: pinned.display_name, employee_id: pinned.employee_id?.trim() ?? null };
          dto.holder_account_status = accountStatus(pinned.status, pinned.deleted_at !== null);
        }
        if (r.rule === 'all_members') {
          dto.ball_in_court.votes_needed = Number(r.votes_needed ?? 0);
          dto.ball_in_court.votes_done = Number(r.votes_done ?? 0);
        }
        if (party) dto.ball_in_court.external_party = party;
      }
      return dto;
    });
  }

  /**
   * What keeps a locked task locked, as lock reasons: the predecessors that are not approved, and a closed gate in front of its stage (Q81).
   * A gate adds one `gate_closed` item with the gate code, followed by the gate's own reasons (permit, stop work, suspension). A gate that has
   * no date yet only shows when no predecessor is left open (otherwise the predecessors are the reason).
   */
  async lockReasons(taskIds: string[]): Promise<Map<string, TaskSummaryDto['lock_reasons']>> {
    const out = new Map<string, TaskSummaryDto['lock_reasons']>();
    if (taskIds.length === 0) return out;
    // 9528 (D1/D2/D4, rule 14): only a mandatory FS/SS link whose predecessor is not done/started plus its lag still holds the
    // opening; when the reference date is set and only the lag runs, the message names the day the lag ends (site work calendar).
    const rows = await this.db.tx.$queryRaw<{ task_id: string; code: string; name_en: string; dep_type: string; lag: number; ref_done: boolean; ready_on: string | null }[]>(Prisma.sql`
      SELECT t.id::text AS task_id, pd.code, pd.name_en, tp.dep_type, tp.lag_working_days AS lag,
             (CASE WHEN tp.dep_type = 'FS' THEN pi.state IN ('approved', 'na', 'skipped')
                   ELSE coalesce(pi.actual_start, pi.path_frozen_at::date) IS NOT NULL END) AS ref_done,
             (CASE WHEN tp.dep_type = 'FS' AND pi.state IN ('approved', 'na', 'skipped') THEN cal_add_workdays(coalesce(pi.approved_date, cal_today()), tp.lag_working_days)
                   WHEN tp.dep_type = 'SS' AND coalesce(pi.actual_start, pi.path_frozen_at::date) IS NOT NULL THEN cal_add_workdays(coalesce(pi.actual_start, pi.path_frozen_at::date), tp.lag_working_days)
              END)::text AS ready_on
      FROM task_instances t
      JOIN task_predecessors tp ON tp.task_def_id = t.task_def_id
      JOIN task_definitions pd ON pd.id = tp.predecessor_id
      JOIN task_instances pi ON pi.site_id = t.site_id AND pi.task_def_id = tp.predecessor_id
      WHERE t.id = ANY(${taskIds}::uuid[]) AND t.state = 'locked' AND tp.mode = 'mandatory' AND tp.dep_type IN ('FS', 'SS')
        AND NOT wf_dep_open_ok(pi.id, tp.dep_type, tp.lag_working_days)
      ORDER BY pd.code`);
    for (const r of rows) {
      const list = out.get(r.task_id) ?? [];
      const waits = r.dep_type === 'SS' ? 'has not started yet' : 'is not approved yet';
      const message = r.ref_done && r.lag > 0 && r.ready_on
        ? `${r.code} ${r.name_en} ${r.dep_type === 'SS' ? 'has started' : 'is approved'}; the lag of ${r.lag} working days ends on ${r.ready_on}.`
        : `${r.code} ${r.name_en} ${waits}.`;
      list.push({ kind: 'predecessor_not_approved', ref_code: r.code, message, count: null });
      out.set(r.task_id, list);
    }
    // The gate in front of each locked task's stage (the same rule as wf_gate_hold: exempt tasks are free), evaluated once per site and gate.
    const gates = await this.db.tx.$queryRaw<{ task_id: string; gate_code: string; gate_status: string; reasons: TaskSummaryDto['lock_reasons'] }[]>(Prisma.sql`
      WITH tk AS (
        SELECT t.id, t.site_id, g.link_code
        FROM task_instances t
        JOIN sites s ON s.id = t.site_id
        JOIN task_definitions td ON td.id = t.task_def_id
        JOIN stage_definitions sd ON sd.id = td.stage_id
        JOIN phase_gate_rules g ON g.workflow_id = s.workflow_version_id AND g.to_code = sd.code AND g.is_active
        WHERE t.id = ANY(${taskIds}::uuid[]) AND t.state = 'locked' AND NOT gate_lock_exempt(td.code)
      ), ev AS (
        SELECT d.site_id, d.link_code, e.status, e.reasons
        FROM (SELECT DISTINCT site_id, link_code FROM tk) d
        CROSS JOIN LATERAL gate_eval(d.site_id, d.link_code) e
      )
      SELECT tk.id::text AS task_id, tk.link_code AS gate_code, ev.status AS gate_status, ev.reasons
      FROM tk JOIN ev ON ev.site_id = tk.site_id AND ev.link_code = tk.link_code
      WHERE ev.status NOT IN ('open', 'na')`);
    for (const g of gates) {
      const list = out.get(g.task_id) ?? [];
      if (g.gate_status === 'pending' && list.length > 0) continue;
      let items = Array.isArray(g.reasons) ? g.reasons : [];
      if (items.length === 0) items = [{ kind: 'condition_not_met', ref_code: g.gate_code, message: `The gate ${g.gate_code} is not open.`, count: null }];
      const why = items.map((x) => x.message).join(' ');
      list.push({ kind: 'gate_closed', ref_code: g.gate_code, message: `The gate ${g.gate_code} is closed.${why ? ` ${why}` : ''}`, count: null });
      for (const x of items) list.push({ kind: x.kind, ref_code: x.ref_code ?? null, message: x.message, count: x.count ?? null });
      out.set(g.task_id, list);
    }
    return out;
  }

  async withLockReasons(rows: TaskRow[]): Promise<TaskSummaryDto[]> {
    const dtos = await this.summaries(rows);
    const locked = dtos.filter((d) => d.state === 'locked').map((d) => d.id);
    const reasons = await this.lockReasons(locked);
    const snags = await this.snagReasons(dtos.filter((d) => ['open', 'entry', 'in_review', 'in_approval'].includes(d.state)).map((d) => d.id));
    for (const d of dtos) d.lock_reasons = [...(reasons.get(d.id) ?? []), ...(snags.get(d.id) ?? [])];
    return dtos;
  }

  /** CW PAC / CW FAC (open CW snags) and TE PAC / TE FAC (open TE snags) show the count of open snags of their stream (E6, Q25). */
  async snagReasons(taskIds: string[]): Promise<Map<string, TaskSummaryDto['lock_reasons']>> {
    const out = new Map<string, TaskSummaryDto['lock_reasons']>();
    if (taskIds.length === 0) return out;
    const rows = await this.db.tx.$queryRaw<{ task_id: string; scope: string; n: number }[]>(Prisma.sql`
      SELECT g.id::text AS task_id, g.scope, wf_open_snags(g.id) AS n
      FROM (SELECT x.id, wf_snag_scope(x.id) AS scope FROM unnest(${taskIds}::uuid[]) AS x(id)) g WHERE g.scope IS NOT NULL`);
    for (const r of rows) {
      if (!r.scope || r.n <= 0) continue;
      out.set(r.task_id, [{ kind: 'open_snags', ref_code: r.scope, message: `${r.n} open ${r.scope} snag(s) on the site must be closed first.`, count: Number(r.n) }]);
    }
    return out;
  }

  async usersByIds(ids: string[]): Promise<Map<string, UserLite>> {
    const map = new Map<string, UserLite>();
    if (ids.length === 0) return map;
    const rows = await this.db.tx.$queryRaw<UserLite[]>(Prisma.sql`
      SELECT id::text AS id, display_name, employee_id, status::text AS status, deleted_at FROM users WHERE id = ANY(${ids}::uuid[])`);
    for (const r of rows) map.set(r.id, r);
    return map;
  }

  async userRefs(ids: string[]): Promise<Map<string, UserRefDto>> {
    const m = await this.usersByIds(ids);
    const out = new Map<string, UserRefDto>();
    for (const [id, u] of m) out.set(id, { id, display_name: u.display_name, employee_id: u.employee_id?.trim() ?? null });
    return out;
  }

  isActiveState(state: string): boolean {
    return ACTIVE_STATES.includes(state);
  }
}

export function accountStatus(status: string | null, deleted: boolean | null): 'active' | 'deactivated' | 'deleted' {
  if (deleted) return 'deleted';
  return status === 'suspended' || status === 'disabled' ? 'deactivated' : 'active';
}

export type { AuthContext };
