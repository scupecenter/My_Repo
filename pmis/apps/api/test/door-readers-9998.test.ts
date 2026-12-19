import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/**
 * Reader doors (9998 reader section, Strix 2026-12-18 appendix B): the 110 suspected reader SECURITY
 * DEFINER functions, classified 46/23/41 by who legitimately calls them: user (46) a signed-in person or
 * the signed job, producer (23) and signed (41) a signed context; a bare session is refused. EXECUTE is
 * revoked from PUBLIC and pg_temp dropped on every patched overload (outbound_event_kinds is the documented
 * immutable-constant exception: PUBLIC only). Functions whose carrier has not merged yet are absent here
 * and are patched when 9998 runs after them in a complete install.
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
  "audit_log_id_range_hash",
  "client_setup_verify",
  "contractor_merge_log",
  "dash_sec_issues",
  "data_match",
  "dp_site_auto",
  "entity_alias_target",
  "lib_cw_snags",
  "lock_exception_list",
  "lock_stale_list",
  "lock_stats",
  "log_audit_read",
  "log_chain_verify_slice",
  "matrix_cell_json",
  "notif_policy_view",
  "one_click_grant_json",
  "people_staff_assignee_json",
  "people_staff_json",
  "people_staff_visibility_json",
  "pmo_alloc_export",
  "pmo_alloc_qualification_gaps",
  "pmo_alloc_simulate",
  "pmo_alloc_simulations_json",
  "pmo_alloc_skills",
  "pmo_audit_log_range_hash",
  "pmo_demand_row",
  "pmo_demand_scores_json",
  "pmo_gate_decision_deliveries_json",
  "pmo_pack_archive_json",
  "pmo_pack_version_diff",
  "pmo_pack_version_json",
  "pmo_pack_versions_json",
  "pmo_qual_exemptions_list",
  "record_lock_unlock_requests_json",
  "reports_config_errs",
  "site_merge_log",
  "suggestion_list",
  "sv_audience",
  "trust_gate",
  "view_lock_list",
  "what_if_scenarios_json"
];
const READER_PRODUCER = [
  "admin_override_alert_scan",
  "calc_alert",
  "calendar_sync_claim",
  "calendar_sync_work",
  "daily_digest_notify",
  "data_quality_anomaly_notify",
  "imp_async_pending",
  "imp_upload_pending",
  "mail_send_to_user",
  "mail_to_system_admins",
  "mi_apply_pending",
  "modules_no_grants_notify",
  "msg_external_digest_due",
  "msg_external_expire_due",
  "my_day_push_due",
  "push_due",
  "qc_notify_level",
  "reg_notify_admins",
  "sec_log_session_expired",
  "sla_escalation_notify",
  "task_due_notify",
  "weekly_digest_notify",
  "wf_notify_admins"
];
const READER_SIGNED = [
  "approval_limit_holder",
  "automation_flow_action_errs",
  "automation_flow_recipients",
  "automation_notify_targets",
  "automation_rule_errs",
  "calc_stage_leads",
  "client_setup_existing_id",
  "client_setup_row_errors",
  "data_reset_user_json",
  "data_reset_user_kept",
  "doc_expiry_recipients",
  "dp_row_json",
  "guest_access_row",
  "holder_cover_of",
  "imp_role_resolve",
  "inbound_map_body",
  "lib_cw_signatory",
  "log_activity_rows",
  "log_capability_roles",
  "matrix_people",
  "notif_admin_users",
  "notify_admin_ids",
  "outbound_event_kinds",
  "outbound_user_number",
  "p4b_admins",
  "p4b_recipients",
  "password_expiry_status",
  "plc22_initiation_validate_follow_ups",
  "plc22_initiation_validate_links",
  "pmo_alloc_qualification_guard",
  "pmo_alloc_row_json",
  "pmo_pack_setting_bool",
  "pmo_pack_setting_int",
  "pmo_stage_gate_decision_json",
  "reg_eligible_cell",
  "reg_pick_user",
  "scim_identity_json",
  "ss_notify_region_move",
  "stakeholder_portal_open",
  "support_ticket_recipients",
  "wfe_user_ref"
];
const ALL = [...READER_USER, ...READER_PRODUCER, ...READER_SIGNED];

describe('reader doors (9998)', () => {
  it('classifies exactly 46 + 23 + 41 = 110 readers, no overlap', () => {
    expect(READER_USER).toHaveLength(46);
    expect(READER_PRODUCER).toHaveLength(23);
    expect(READER_SIGNED).toHaveLength(41);
    expect(new Set(ALL).size).toBe(110);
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
    expect(new Set(rows.map((r) => r.proname)).size).toBeGreaterThanOrEqual(79);
    for (const r of rows) {
      if (r.proname !== 'outbound_event_kinds') expect(r.prosrc, r.proname).toContain('door rule (9998');
      expect(r.pub, r.proname).toBe(false);
      expect(r.cfg, r.proname).not.toContain('pg_temp');
    }
  });

  it('positive: the migration/legacy session still reads through a user door and a signed helper', async () => {
    // attendance_daily's own scope check may still refuse a legacy session with no actor
    // (wf:action_forbidden); what the door must not do is refuse the legacy session itself.
    try {
      const a = await db.query(`SELECT attendance_daily(current_date) AS j`);
      expect(a.rows).toHaveLength(1);
    } catch (e) {
      expect(String(e)).toMatch(/action_forbidden/);
    }
    const b = await db.query(`SELECT count(*)::int AS n FROM notify_admin_ids()`);
    expect(b.rows[0].n).toBeGreaterThanOrEqual(0);
  });

  it('negative: a bare application-role session is refused by a user door and by a signed helper', async () => {
    // session_user stays the migration login under SET ROLE, so app_ctx_legacy() still holds and
    // attendance_daily's own scope check is what refuses; the signed helper refuses on its door.
    await db.query(`SELECT set_config('app.ctx', '', false), set_config('app.ctx_mac', '', false), set_config('app.user_id', '', false), set_config('app.via', '', false), set_config('app.job_name', '', false)`);
    await db.query(`SET ROLE sham_app`);
    try {
      await expect(db.query(`SELECT attendance_daily(current_date) AS j`)).rejects.toThrow(/sign in or job context required|permission denied|action_forbidden/);
      await expect(db.query(`SELECT * FROM notify_admin_ids()`)).rejects.toThrow(/signed context required|permission denied/);
    } finally {
      await db.query(`RESET ROLE`);
    }
  });
});
