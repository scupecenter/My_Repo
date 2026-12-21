#!/usr/bin/env node
// Strix 2026-12-18 merge gates for the potential findings (items 1-15, section C).
// One gate, diff-based where the finding is a merge-time regression and static where it is a
// property of the tree. It never rewrites anything; it only refuses a merge that would
// reintroduce a closed finding.
//
//   node tools/checks/check-strix-gates.mjs [--base <sha>] [--root <dir>]
//
// With --base (CI passes the pull-request base sha) the diff rules run:
//   D1 migrations: a migration file that exists on the base may not change or disappear in
//      the head (divergent stacked copies resolve to the base content, never over it).
//   D2 outbound/SSRF: the pinned helpers may not be removed from outbound.service.ts, and no
//      new bare fetch( may appear in the API server sources (use requestPinnedHttpsBody /
//      requestPinnedUrlBody / guardedLookup; a reviewed exception carries a
//      "// strix-ssrf: <reason>" comment on the same or previous line).
//   D3 guards: a removed guard call (requireAdmin, stepUp.require, @Auth, require*) must be
//      replaced in the same file by another guard call, a database-door check comment
//      ("-- grant-gate:" / "// guard-replaced: <proof>"), or a new negative test.
//   D4 net test coverage: per test file, the count of it/test cases and of expect( calls may
//      not drop below the base count (renames keep the count; a real deletion needs the
//      function deleted too and a "// coverage-removed: <reason>" note in the file).
//   D5 unsafe SQL / XSS sinks / public upload: no new $queryRawUnsafe, $executeRawUnsafe,
//      dangerouslySetInnerHTML, innerHTML assignment with interpolation, or @Public route
//      with an upload interceptor, in added lines.
// Static rules (always):
//   S1 pg_temp: no SECURITY DEFINER function in a migration numbered >= 12500 may end its
//      search_path with pg_temp (older definitions are removed when the function is next
//      touched; D1 stops a stacked copy from bringing pg_temp back over the base).
//   S2 reader doors: a SECURITY DEFINER reader (no writes) with no caller check that reads a
//      sensitive table must be in the reviewed baseline below (the 103 suspected readers of
//      the 2026-12-18 triage, classified in docs/security/strix-reader-doors.md); a new one
//      fails until it checks its caller or is reviewed into the baseline with a reason.
//   S3 CI weakening: continue-on-error: true in a workflow must carry an adjacent
//      "# warn-first until <condition>" comment; a bare one fails.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const root = opt('--root') || process.cwd();
const baseRaw = opt('--base') || process.env.STRIX_GATE_BASE || null;
const base = baseRaw && !/^0+$/.test(baseRaw) ? baseRaw : null;
const failures = [];
const fail = (rule, msg) => failures.push(`${rule}: ${msg}`);

// ---------- S2 baseline: reviewed unguarded readers touching sensitive tables ----------
// Classification (2026-12-18): A = audit/credential/session readers (revoke-from-app
// candidates, tracked for the door migration), B = identity/role list readers behind an
// API admin gate, C = internal notify/recipient helpers called by definer writers.
// A name here is not a pass forever: it is the shrink-only inventory. Removing a caller
// check from a function not listed, or adding a new unguarded sensitive reader, fails.
export const READER_BASELINE = new Set((
  'google_meet_meeting_get intfw_connections_json intfw_events_json ' +
  'site_health_weights_json pdf_engine_cfg teams_meeting_get ' +
  'steering_delegation_calc steering_settings_resolve_full ' + // class C: internal steering settings/delegation helpers called by definer steering doors (12340)
  'app_resolve_project_ids pmo_financial_advisor_ids ' + // class C: internal assignment-scope/recipient helpers called by definer doors (12312, merged #1257)
  'pmo_cycle_advisor_exists pmo_cycle_assignment_covers pmo_cycle_cfg pmo_cycle_has_role ' + // class C: internal PMO plan-cycle helpers called by definer doors (12527, merged #1399)
  'notification_transport_json ' + // class B: admin transport-settings reader (99901, merged #4060); returns config + has_secret only, secret_enc never leaves the sender door
  'committee_policy_links_settings_json project_register_links_settings_json ' + // class B: settings-config readers (10602, merged #3980); return enabled/display flags + version only, no secret values

  'access_request_text admin_override_alert_scan approval_limit_holder attendance_approvals attendance_daily ' +
  'attendance_distance_report attendance_exceptions attendance_payroll audit_log_id_range_hash ' +
  'automation_flow_action_errs automation_flow_recipients automation_notify_targets ' +
  'automation_rule_errs calc_alert calc_stage_leads calendar_sync_claim calendar_sync_work ' +
  'client_setup_existing_id client_setup_row_errors client_setup_verify contractor_merge_log ' +
  'daily_digest_notify dash_sec_issues data_match data_quality_anomaly_notify ' +
  'data_reset_user_json data_reset_user_kept doc_expiry_recipients dp_row_json dp_site_auto ' +
  'entity_alias_target guest_access_row holder_cover_of imp_async_pending imp_role_resolve ' +
  'imp_upload_pending inbound_map_body lib_cw_signatory lib_cw_snags lock_exception_list ' +
  'lock_stale_list lock_stats log_activity_rows log_audit_read log_capability_roles ' +
  'log_chain_verify_slice mail_send_to_user mail_to_system_admins matrix_cell_json ' +
  'matrix_people mi_apply_pending modules_no_grants_notify msg_external_digest_due ' +
  'msg_external_expire_due my_day_push_due notif_admin_users notif_policy_view notify_admin_ids ' +
  'outbound_event_kinds outbound_user_number p4b_admins p4b_recipients password_expiry_status ' +
  'people_staff_assignee_json people_staff_json people_staff_visibility_json ' +
  'plc22_initiation_validate_follow_ups plc22_initiation_validate_links pmo_alloc_export ' +
  'pmo_alloc_qualification_gaps pmo_alloc_qualification_guard pmo_alloc_row_json ' +
  'pmo_alloc_simulate pmo_alloc_simulations_json pmo_alloc_skills pmo_audit_log_range_hash ' +
  'pmo_demand_row pmo_demand_scores_json pmo_gate_decision_deliveries_json ' +
  'pmo_qual_exemptions_list pmo_stage_gate_decision_json push_due qc_notify_level ' +
  'record_lock_unlock_requests_json reg_eligible_cell reg_notify_admins reg_pick_user ' +
  'reports_config_errs scim_identity_json sec_log_session_expired site_merge_log ' +
  'sla_escalation_notify ss_notify_region_move stakeholder_portal_open suggestion_list support_ticket_recipients ' +
  'sv_audience task_due_notify trust_gate view_lock_list weekly_digest_notify wf_notify_admins ' +
  'wfe_user_ref what_if_scenarios_json' +
  'access_request_text access_request_texts_json access_review advanced_ops_cfg advanced_ops_incident_region_ok ai48_record_get ' +
  'ai48_record_list ai_reader_cfg api_token_lookup api_token_row api_tokens_cfg app_actor ' +
  'app_begin app_dashboard_tabs app_nav_hidden app_project_isolation_on app_resolve_field_access app_resolve_permissions ' +
  'app_user_delegations app_user_is_system_admin approval_digest_notify approval_engine_cfg attachment_engine_cfg attendance_cfg ' +
  'auth_device_guard auth_local_lookup auth_local_own_hash auth_pwreset_context auth_self_session_ok auth_totp_check_enrol_code ' +
  'auth_totp_enforced auth_totp_enrol_code_state auth_totp_secret auth_totp_state automation_orchestration_enabled backups_status ' +
  'bi_feed_cfg board_pack_settings_json cal_confirmation_json calendar_engine_on calendar_feed_kind_on capacity_plan_cfg ' +
  'client_branding_value client_error_alerts_json client_setup_checklist_overdue_notify client_setup_chk_cfg client_setup_mig_cfg client_setup_notify_import ' +
  'client_trial_value client_trial_visible_to_actor comment_engine_enabled comment_threads_value company_score_assign_dates company_score_config_json ' +
  'company_score_custom_json company_score_manual_json connect_advanced construction_pack_settings contract_engine_cfg contractor_perf_version ' +
  'curve_source_json custom_widgets_json dash_complexity_max dash_complexity_min dash_custom_cards dash_site_complexity_weighting_json ' +
  'dash_tab_activities_json dashboard_finance_cfg dashboard_settings_cfg dashboard_settings_json dashboard_target_policy_cfg data_quality_anomaly_cfg ' +
  'data_quality_anomaly_normalize data_quality_cfg data_quality_normalize data_quality_trends_cfg data_quality_trends_normalize data_reset_admin_count ' +
  'data_reset_cfg data_reset_plan_json derive_rules_json documents_qc_settings_json download_locks_cfg dp_cfg ' +
  'dp_right dr_retention_days due_date_escalation_json due_date_escalation_policy ehs_ptw_settings email_in_cfg ' +
  'email_in_settings_state engines_cfg ent_lock_list excel_security_cfg expiry_radar_json ext_require_enabled ' +
  'ext_settings_json field_forms_cfg file_limits_json flow_settings_json forecast_method_json forecast_window_json ' +
  'gecol_order_warnings_json gis_settings github_repos_json goals_json goals_visibility_value governance_automation_cfg ' +
  'governance_automation_notify_admins governance_automation_validate guest_access_cfg health_bands_json health_check_cfg health_check_settings_json ' +
  'hw_waiver_cfg idm_email_change_deciders idm_email_verify_hours idm_enrol_code_hours imp_duplicate_mode import_learning_cfg ' +
  'imports_match_cfg imports_merge_cfg imports_upload_policy_cfg initiation_draft_visible integration_attachments_json integration_conflicts_json ' +
  'integration_connectors_json integration_credentials_expiring integration_deadletter_json integration_edi_templates_json integration_feed_cfg integration_graph_json ' +
  'integration_health_json integration_identities_json integration_journal_json integration_link_policies_json integration_links_json integration_outbox_enabled ' +
  'integration_ownership_json integration_provenance_json integration_reconciliation_json integration_record_refs_json integration_rollback_preview integration_runs_json ' +
  'integration_subscriptions_json integration_tick integrations_global_json inv_hours job_hours_json kb_article_json ' +
  'kb_enabled label_drafts_cfg label_engine_cfg launch_scenario_json launch_scenario_settings license_entitlements_json ' +
  'license_module_gate license_signed_state license_status log_alert_settings_json log_audit_count log_audit_scope ' +
  'log_field_changes_read log_legal_hold_active log_legal_hold_json log_retention_json log_setting log_verify_chain ' +
  'login_page_bg login_page_bg_list login_page_cfg mail_kinds_json mail_module_enabled mail_module_json ' +
  'mail_policy_check mail_policy_json marketplace_approvals_json marketplace_card_key_known marketplace_releases_json marketplace_requests_json ' +
  'masked_fields_cfg matrix_user_in_scope me_pmo_demands_json media_gallery_cfg media_gallery_normalize media_geo_cfg ' +
  'media_geo_normalize media_notify_tick milestone_weight_suggestion_setting_json mobile_push_config mobile_push_due modules_without_grants_json ' +
  'msg_can_start msg_link_previews_stale multi_project_json mx_issue_cells new_device_applies new_device_cfg ' +
  'notif_digest_due_for notif_escalation_targets notif_personal_cfg notif_policy_raw notif_require_reader notification_intelligence_cfg ' +
  'notifications_module_enabled notifications_pmi_communications_cfg one_click_grant_json ops_limits_effective ops_limits_stored outbound_channel_failure_escalate ' +
  'outbound_channels_json outbound_enabled_now outbound_overview_json pac_qty_source_json passkey_cfg perf57_record_get ' +
  'perf57_record_list perf57_settings_rollback perf_cfg perf_settings_json perf_summary_json plc15_record_get ' +
  'plc15_record_list plc15_settings_rollback plc22_initiation_exception_check plc22_initiation_users plc22_initiation_visible plc22_record_get ' +
  'plc22_record_list plc22_settings_rollback plc28_record_get plc28_record_list plc28_settings_rollback plc_gov_is_admin ' +
  'plc_risk_scope pm_schedules_json pmo_actor_is_portfolio_admin pmo_alloc_list pmo_allocation_cfg pmo_baseline_cfg ' +
  'pmo_can_approve pmo_competing_prioritisation_json pmo_demand_intake_capacity pmo_demand_min_score pmo_demands_json pmo_dictionary_items ' +
  'pmo_evm_json pmo_evm_settings pmo_feature_setting pmo_features_refs_json pmo_features_settings_json pmo_funding_scenario_json ' +
  'pmo_funding_scenarios_json pmo_governance_json pmo_governance_limits_cfg pmo_governance_limits_json pmo_governance_settings pmo_governance_settings_json ' +
  'pmo_maturity_measure pmo_pack_setting_bool pmo_pack_setting_int pmo_path_setting pmo_path_settings_json pmo_path_settings_validate ' +
  'pmo_path_type pmo_plc_governance_settings pmo_plc_tolerance_settings pmo_pmi_uncertainty_cfg pmo_portfolio_members_json pmo_predictive_settings_json ' +
  'pmo_report_schedules_due_unattended pmo_reports_cfg pmo_reports_normalize pmo_reports_require pmo_reprioritization_cfg pmo_risk_appetite_gate ' +
  'pmo_risk_appetite_json pmo_risk_appetite_settings pmo_risk_appetite_settings_state pmo_risk_plc_settings pmo_risk_plc_settings_state pmo_risk_visible ' +
  'pmo_setting pmo_structure_nodes_json pmo_type pmo_type_current pmo_type_get pmo_wbs_dictionary_json ' +
  'pmo_wbs_enabled pmo_wbs_settings pmo_wbs_structures_settings pmo_workforce_cfg portfolio_exceptions_json portfolio_insight_json ' +
  'portfolio_insight_settings portfolio_json progress_partial_credit progress_partial_credit_json progress_rag_json rag_thresholds_json ' +
  'rag_thresholds_store ready_notify_json reg_user_in_scope region_references reminder_recipients_checked report_from_view_cfg ' +
  'report_schedule_notify_owner report_source_index_cfg report_source_index_normalize reports_advanced_cfg reports_advanced_normalize reports_board_pack_cfg ' +
  'reports_calendar_cfg reports_calendar_normalize reports_custom_cfg reports_governance_cfg reports_governance_normalize reports_pmi_cfg ' +
  'rollout_effective_settings rollout_settings_json rollout_settings_validate rsn_task_on sales_entitlements_settings sales_protection_settings ' +
  'sales_update_trust_guard sales_update_trust_settings score_schema_cfg scoring_engine_cfg search_engine_cfg security_locks_cfg ' +
  'security_settings_roles_cfg security_view_log settings_changed_emit settings_etag settings_resolve settings_scope_owner_check ' +
  'settings_scoped_list settings_validate_value setup_status signin_block_value site_esg_asset_settings snapshot_weekday_json ' +
  'ss_holds_reassign struct_cfg support_access_cfg sv_share_scope system_contract_version system_footer_clean ' +
  'system_footer_value system_values_json task_last_activity team_scope_problem teams_messages_json template_change_notify ' +
  'time_cfg training_mode_value ui_identity_cfg ui_product_name_public view_log_cfg view_log_settings_state ' +
  'voice_cfg warranty_default_months_json weather_config_json wf_eligible wf_freeze_state wf_user_in_scope ' +
  'wfe_parallel_run_active wh_lots_enabled wiki_pages_value x_user_can_read '
).split(/\s+/).filter(Boolean));

const SENSITIVE = /\b(users|roles|settings|audit_log|local_credentials|user_sessions|user_totp|api_tokens|permission_grants|permission_profiles)\b/i;
// Helper names may carry digits (plc22_initiation_actor, plc15_require): the prefix
// class must cross them or a real caller check reads as none.
const CALLER_CHECK = /\b(app_actor|app_ctx|app_can|app_is_|app_has_|calc_require_admin|[a-z][a-z0-9_]*_require(?:_[a-z0-9_]+)?|[a-z][a-z0-9_]*_can_[a-z0-9_]+|[a-z][a-z0-9_]*_actor|[a-z][a-z0-9_]*_guard|[a-z][a-z0-9_]*_visible)\s*\(/i;
const WRITES = /\b(INSERT\s+INTO|UPDATE\s+[\w.]+\s+(?:\w+\s+)?SET|DELETE\s+FROM)\b/i;
const stripSql = (s) => s.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');

export function scanMigrations(migDir) {
  const problems = [];
  if (!existsSync(migDir)) return problems;
  const dirs = readdirSync(migDir, { withFileTypes: true })
    .filter((d) => d.isDirectory()).map((d) => d.name).sort();
  const latest = new Map();
  for (const dir of dirs) {
    const file = join(migDir, dir, 'migration.sql');
    if (!existsSync(file)) continue;
    const raw = readFileSync(file, 'utf8');
    const num = Number.parseInt(dir, 10);
    const head = /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:public\.)?"?([a-z_][a-z0-9_]*)"?\s*\(/gi;
    let m;
    while ((m = head.exec(raw))) {
      const as = /\bAS\s+(\$[a-z_]*\$)/gi;
      as.lastIndex = m.index;
      const a = as.exec(raw);
      if (!a) continue;
      const bodyStart = a.index + a[0].length;
      const bodyEnd = raw.indexOf(a[1], bodyStart);
      if (bodyEnd < 0) continue;
      const tailEnd = raw.indexOf(';', bodyEnd + a[1].length);
      const header = stripSql(raw.slice(m.index, a.index));
      const tail = stripSql(raw.slice(bodyEnd + a[1].length, tailEnd < 0 ? undefined : tailEnd));
      const bodyRaw = raw.slice(bodyStart, bodyEnd);
      const body = stripSql(bodyRaw);
      const definer = /SECURITY\s+DEFINER/i.test(header + tail) && !/RETURNS\s+(?:event_)?trigger\b/i.test(header);
      const searchPath = (/SET\s+search_path\s*(?:TO|=)\s*([^;]+)/i.exec(header)?.[1] ?? '') + ' ' + (/SET\s+search_path\s*(?:TO|=)\s*([^;]+)/i.exec(tail)?.[1] ?? '');
      latest.set(m[1].toLowerCase(), {
        definer, writes: WRITES.test(body), searchPath, num,
        checked: CALLER_CHECK.test(body) || /--\s*grant-gate:\s*\S/.test(bodyRaw),
        sensitive: SENSITIVE.test(body), migration: dir,
      });
      head.lastIndex = bodyEnd;
    }
  }
  for (const dir of dirs) {
    const file = join(migDir, dir, 'migration.sql');
    if (!existsSync(file)) continue;
    const raw = stripSql(readFileSync(file, 'utf8'));
    const alter = /ALTER\s+FUNCTION\s+(?:public\.)?"?([a-z_][a-z0-9_]*)"?\s*\([^)]*\)\s+SET\s+search_path\s*(?:TO|=)\s*([^;]+);/gi;
    let am;
    while ((am = alter.exec(raw))) {
      const f = latest.get(am[1].toLowerCase());
      if (f) { f.searchPath = am[2]; f.migration = dir; f.num = Number.parseInt(dir, 10); }
    }
  }
  for (const [name, f] of [...latest.entries()].sort()) {
    if (f.definer && Number.isFinite(f.num) && f.num >= 12500 && /\bpg_temp\b/i.test(f.searchPath)) {
      problems.push(`S1 pg_temp: ${name} in ${f.migration} keeps pg_temp in search_path; drop it (SET search_path = pg_catalog, public)`);
    }
    if (f.definer && !f.writes && !f.checked && f.sensitive && !READER_BASELINE.has(name)) {
      problems.push(`S2 reader door: ${name} (${f.migration}) is a SECURITY DEFINER reader of a sensitive table with no caller check and is not in the reviewed baseline; add a caller check or review it into READER_BASELINE with its class`);
    }
  }
  return problems;
}

export function scanWorkflows(wfDir) {
  const problems = [];
  if (!existsSync(wfDir)) return problems;
  for (const name of readdirSync(wfDir).filter((n) => /\.ya?ml$/.test(n)).sort()) {
    const lines = readFileSync(join(wfDir, name), 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (!/continue-on-error:\s*true/.test(line)) return;
      const near = lines.slice(Math.max(0, i - 100), i + 2).join('\n');
      if (!/warn-first|report-only/i.test(near)) {
        problems.push(`S3 CI weakening: ${name}:${i + 1} continue-on-error without an adjacent "# warn-first until <condition>" note; remove it or document the condition that ends it`);
      }
    });
  }
  return problems;
}

// ---------- diff rules ----------
function git(argsGit) {
  return execFileSync('git', argsGit, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}
export function diffProblems(baseSha, gitFn = git, rootDir = root) {
  const problems = [];
  const nameStatus = gitFn(['diff', '--name-status', '-M', `${baseSha}...HEAD`]).split('\n').filter(Boolean);
  const changed = [];
  for (const row of nameStatus) {
    const parts = row.split('\t');
    changed.push({ status: parts[0], path: parts[parts.length - 1], from: parts.length > 2 ? parts[1] : null });
  }
  // D1: base migrations are immutable in the head.
  for (const c of changed) {
    const p = c.from || c.path;
    if (/prisma\/migrations\/[^/]+\/migration\.sql$/.test(p) && /^[MD]/.test(c.status)) {
      // A pure rename with identical content (pmis/ -> sham/, merge-last carrier) is allowed.
      if (/^R100/.test(c.status)) continue;
      problems.push(`D1 migration divergence: ${p} is ${c.status === 'D' ? 'deleted' : 'modified'} against the base; resolve the stacked copy to the base content and put the change in a new migration`);
    }
  }
  const diff = gitFn(['diff', '-U0', `${baseSha}...HEAD`]);
  let file = null;
  const added = new Map(); const removed = new Map();
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ b/')) { file = line.slice(6); continue; }
    if (!file) continue;
    if (line.startsWith('+') && !line.startsWith('+++')) {
      if (!added.has(file)) added.set(file, []);
      added.get(file).push(line.slice(1));
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      if (!removed.has(file)) removed.set(file, []);
      removed.get(file).push(line.slice(1));
    }
  }
  const isTest = (f) => /(^|\/)(test|tests|e2e)\//.test(f) || /\.(test|spec)\.[tj]sx?$/.test(f);
  for (const [f, lines] of added) {
    if (/check-strix-gates(\.test)?\.mjs$/.test(f)) continue; // the gate's own pattern literals are not sinks
    const prev = removed.get(f) || [];
    lines.forEach((line, idx) => {
      const before = idx > 0 ? lines[idx - 1] : '';
      if (/\$queryRawUnsafe|\$executeRawUnsafe/.test(line) && !/^\s*(\/\/|\*)/.test(line)) {
        problems.push(`D5 unsafe SQL: ${f} adds a raw-unsafe call; use Prisma.sql with bound values`);
      }
      if (/dangerouslySetInnerHTML/.test(line) && !/strix-xss:/.test(line + before)) {
        problems.push(`D5 XSS sink: ${f} adds dangerouslySetInnerHTML without a "// strix-xss: <escape proof>" note`);
      }
      if (/\.innerHTML\s*=\s*`[^`]*\$\{(?!esc\(|escape)/.test(line)) {
        problems.push(`D5 XSS sink: ${f} adds innerHTML with an unescaped interpolation; wrap values in esc()`);
      }
      if (/(^|\/)apps\/api\/src\//.test(f) && /\bfetch\s*\(/.test(line) && !/strix-ssrf:/.test(line + before)
          && !/fetchImpl|fetchPreview|this\.fetch|\.fetch\(/.test(line)) {
        problems.push(`D2 SSRF: ${f} adds a bare fetch(; connect through the pinned helpers or document "// strix-ssrf: <why this host is fixed>"`);
      }
    });
    if (/@Public\(\)/.test(lines.join('\n')) && /(UploadInterceptor|FileInterceptor|FilesInterceptor)/.test(lines.join('\n'))) {
      problems.push(`D5 public upload: ${f} adds a @Public route with an upload interceptor; verify before the interceptor (guard + rate limit + size cap) or keep it authenticated`);
    }
    void prev;
  }
  // D2: pinned helpers may not disappear from outbound.service.ts.
  for (const [f, lines] of removed) {
    if (/integrations\/outbound\.service\.ts$/.test(f)) {
      for (const helper of ['requestPinnedHttps', 'resolveWebhookUrl', 'pinnedLookup', 'isBlockedAddress']) {
        if (lines.some((l) => l.includes(`export function ${helper}`) || l.includes(`export async function ${helper}`))) {
          const reAdded = (added.get(f) || []).some((l) => l.includes(helper));
          if (!reAdded) problems.push(`D2 SSRF: ${f} removes the pinned helper ${helper}; a stacked copy must take the base version of outbound.service.ts`);
        }
      }
    }
    // D3: guard removal needs a replacement in the same file or a negative test.
    if (!isTest(f) && /\.[tj]sx?$/.test(f)) {
      const guardRemoved = lines.filter((l) => /\b(requireAdmin|stepUp\.require|require[A-Z]\w*)\s*\(|@Auth\(\)/.test(l) && !/^\s*(\/\/|\*)/.test(l));
      if (guardRemoved.length) {
        const add = (added.get(f) || []).join('\n');
        const replaced = /\b(requireAdmin|stepUp\.require|require[A-Z]\w*|merge_allowed|app_can|calc_require_admin)\s*\(|guard-replaced:|grant-gate:/.test(add);
        const negativeTest = [...added.keys()].some((t) => isTest(t));
        if (!replaced && !negativeTest) {
          problems.push(`D3 guard removal: ${f} removes ${guardRemoved.length} guard call(s) with no replacement guard, proof note, or negative test in the same change`);
        }
      }
    }
  }
  // D4: net test coverage per changed test file.
  for (const c of changed) {
    if (!isTest(c.path) || !/\.[tj]sx?$/.test(c.path)) continue;
    let before = '';
    try { before = gitFn(['show', `${baseSha}:${c.from || c.path}`]); } catch { continue; }
    let after = '';
    if (!/^D/.test(c.status)) { try { after = readFileSync(join(rootDir, c.path), 'utf8'); } catch { after = ''; } }
    const count = (s, re) => (s.match(re) || []).length;
    const cases = (s) => count(s, /\b(it|test|describe)\s*\(/g);
    const expects = (s) => count(s, /\bexpect\s*\(/g);
    if (/coverage-removed:/.test(after)) continue;
    if (cases(after) < cases(before) || expects(after) < expects(before)) {
      problems.push(`D4 net coverage: ${c.path} drops from ${cases(before)} cases/${expects(before)} expects to ${cases(after)}/${expects(after)}; keep the cases (rename is fine) or document "// coverage-removed: <reason>"`);
    }
  }
  return problems;
}

function main() {
  for (const p of scanMigrations(join(root, 'pmis/apps/api/prisma/migrations'))) fail('static', p);
  for (const p of scanWorkflows(join(root, '.github/workflows'))) fail('static', p);
  if (base) {
    try { for (const p of diffProblems(base)) fail('diff', p); }
    catch (e) { fail('diff', `could not diff against base ${base}: ${e.message}`); }
  }
  if (failures.length) {
    console.error(`strix gates: ${failures.length} failure(s):`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(`strix gates: static rules pass${base ? ' and diff rules pass against the base' : ' (no base given; diff rules skipped)'}; reader baseline ${READER_BASELINE.size} reviewed names.`);
}
if (import.meta.url === `file://${process.argv[1]}`) main();
