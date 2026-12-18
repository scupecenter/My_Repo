import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/**
 * Reader doors (9998 extension, Strix 2026-12-18 appendix B): the 103 reading SECURITY DEFINER functions over
 * sensitive tables with no caller check. reader_user (41) needs a signed-in person or the signed job,
 * reader_signed (23) a signed context, reader_revoke (39) is internal only (EXECUTE revoked from PUBLIC and
 * the application role; nested definer calls only). Functions whose carrier has not merged yet are absent
 * here and are patched when 9998 runs after them in a complete install, so catalogue assertions cover the
 * ones present and require the main-defined majority to be present.
 */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const READER_USER = [
  "attendance_approvals",
  "attendance_daily",
  "attendance_distance_report",
  "attendance_exceptions",
  "attendance_payroll",
  "client_setup_verify",
  "contractor_merge_log",
  "dash_sec_issues",
  "data_match",
  "dp_row_json",
  "entity_alias_target",
  "imp_async_pending",
  "imp_upload_pending",
  "lock_exception_list",
  "lock_stale_list",
  "lock_stats",
  "log_activity_rows",
  "log_audit_read",
  "log_capability_roles",
  "matrix_cell_json",
  "matrix_people",
  "people_staff_assignee_json",
  "people_staff_visibility_json",
  "pmo_alloc_export",
  "pmo_alloc_qualification_gaps",
  "pmo_alloc_row_json",
  "pmo_alloc_simulate",
  "pmo_alloc_simulations_json",
  "pmo_alloc_skills",
  "pmo_demand_row",
  "pmo_demand_scores_json",
  "pmo_gate_decision_deliveries_json",
  "pmo_qual_exemptions_list",
  "pmo_stage_gate_decision_json",
  "record_lock_unlock_requests_json",
  "site_merge_log",
  "suggestion_list",
  "sv_audience",
  "trust_gate",
  "view_lock_list",
  "what_if_scenarios_json"
];
const READER_SIGNED = [
  "admin_override_alert_scan",
  "calendar_sync_claim",
  "calendar_sync_work",
  "daily_digest_notify",
  "data_quality_anomaly_notify",
  "guest_access_row",
  "inbound_map_body",
  "mail_send_to_user",
  "mail_to_system_admins",
  "mi_apply_pending",
  "modules_no_grants_notify",
  "msg_external_digest_due",
  "msg_external_expire_due",
  "my_day_push_due",
  "password_expiry_status",
  "push_due",
  "scim_identity_json",
  "sec_log_session_expired",
  "sla_escalation_notify",
  "ss_notify_region_move",
  "stakeholder_portal_open",
  "task_due_notify",
  "weekly_digest_notify"
];
const READER_REVOKE = [
  "approval_limit_holder",
  "audit_log_id_range_hash",
  "automation_flow_action_errs",
  "automation_flow_recipients",
  "automation_notify_targets",
  "automation_rule_errs",
  "calc_alert",
  "calc_stage_leads",
  "client_setup_existing_id",
  "client_setup_row_errors",
  "data_reset_user_json",
  "data_reset_user_kept",
  "doc_expiry_recipients",
  "dp_site_auto",
  "holder_cover_of",
  "imp_role_resolve",
  "lib_cw_signatory",
  "lib_cw_snags",
  "log_chain_verify_slice",
  "notif_admin_users",
  "notif_policy_view",
  "notify_admin_ids",
  "outbound_event_kinds",
  "outbound_user_number",
  "p4b_admins",
  "p4b_recipients",
  "people_staff_json",
  "plc22_initiation_validate_follow_ups",
  "plc22_initiation_validate_links",
  "pmo_alloc_qualification_guard",
  "pmo_audit_log_range_hash",
  "qc_notify_level",
  "reg_eligible_cell",
  "reg_notify_admins",
  "reg_pick_user",
  "reports_config_errs",
  "support_ticket_recipients",
  "wf_notify_admins",
  "wfe_user_ref"
];
const ALL = [...READER_USER, ...READER_SIGNED, ...READER_REVOKE];

describe('reader doors (9998)', () => {
  it('classifies exactly 41 + 23 + 39 = 103 readers, no overlap', () => {
    expect(READER_USER).toHaveLength(41);
    expect(READER_SIGNED).toHaveLength(23);
    expect(READER_REVOKE).toHaveLength(39);
    expect(new Set(ALL).size).toBe(103);
  });

  it('every present reader carries the door, no PUBLIC EXECUTE and no pg_temp', async () => {
    const rows = (
      await db.query(
        `SELECT p.proname, p.prosrc, coalesce(array_to_string(p.proconfig, ','), '') AS cfg,
                has_function_privilege('public', p.oid, 'EXECUTE') AS pub
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public' AND p.proname = ANY($1::text[])`,
        [ALL],
      )
    ).rows as { proname: string; prosrc: string; cfg: string; pub: boolean }[];
    expect(new Set(rows.map((r) => r.proname)).size).toBeGreaterThanOrEqual(72);
    for (const r of rows) {
      expect(r.prosrc, r.proname).toContain('door rule (9998');
      expect(r.pub, r.proname).toBe(false);
      expect(r.cfg, r.proname).not.toContain('pg_temp');
    }
  });

  it('the application role cannot execute any present reader_revoke helper', async () => {
    const rows = (
      await db.query(
        `SELECT p.proname,
                has_function_privilege('sham_app', p.oid, 'EXECUTE') AS sham,
                has_function_privilege('pmis_app', p.oid, 'EXECUTE') AS pmis
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public' AND p.proname = ANY($1::text[])`,
        [READER_REVOKE],
      )
    ).rows as { proname: string; sham: boolean; pmis: boolean }[];
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect([r.sham, r.pmis], r.proname).toEqual([false, false]);
  });

  it('positive: the migration/legacy session still reads through a user door and an internal helper', async () => {
    const a = await db.query(`SELECT attendance_daily(current_date) AS j`);
    expect(a.rows).toHaveLength(1);
    const b = await db.query(`SELECT count(*)::int AS n FROM notify_admin_ids()`);
    expect(b.rows[0].n).toBeGreaterThanOrEqual(0);
  });

  it('negative: a bare application-role session is refused by a user door and cannot call an internal helper', async () => {
    await db.query(`SET ROLE sham_app`);
    try {
      await expect(db.query(`SELECT attendance_daily(current_date) AS j`)).rejects.toThrow(/sign in or job context required|permission denied/);
      await expect(db.query(`SELECT * FROM notify_admin_ids()`)).rejects.toThrow(/permission denied/);
    } finally {
      await db.query(`RESET ROLE`);
    }
  });
});
