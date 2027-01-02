# Strix reader doors: the 475 unguarded SECURITY DEFINER readers (2026-12-18)

Triage of potential finding 4. Of 475 reader functions with no caller check touching a
sensitive table: 349 read settings only (configuration flags, low), 13 are identity/auth
helpers, 10 are standard helpers, and 103 are suspected data readers, classified below.
The 103 are the shrink-only baseline of `tools/checks/check-strix-gates.mjs` (rule S2):
a new unguarded sensitive reader fails CI until it checks its caller or is reviewed into
that baseline with a class. Fix order: class A first (revoke EXECUTE from the app role
where the only callers are other definer functions, or add the caller check), then B
(caller check inside the door, the API admin gate alone is not the door rule), then C
(internal helpers: revoke from the app role, they run inside definer writers).

## Class A — audit, credential and session readers (9)

Highest first: these expose audit history, credential state or session data.

| Function | Latest definition | Carrier | Sensitive tables |
|---|---|---|---|
| `admin_override_alert_scan` | 9540_lg05_admin_override_alert:48 | #3759 | audit_log |
| `audit_log_id_range_hash` | 9964_audit_export:86 | main | audit_log |
| `log_activity_rows` | 0055_p9_logs_mail:754 | main | audit_log |
| `log_audit_read` | 0045_logs_core:704 | main | audit_log |
| `log_chain_verify_slice` | 0055_p9_logs_mail:863 | main | audit_log |
| `password_expiry_status` | 9638_password_policy:53 | #3902 | local_credentials, settings |
| `pmo_audit_log_range_hash` | 9698_pmo_audit_packages:70 | main | audit_log |
| `sec_log_session_expired` | 0402_ops_limits:236 | main | user_sessions |
| `trust_gate` | 12310_trust_core:432 | #1536 | audit_log |

## Class B — identity and role list readers (70)

User/role/settings lists; add the caller check inside the door.

| Function | Latest definition | Carrier | Sensitive tables |
|---|---|---|---|
| `approval_limit_holder` | 3825_approval_limits_enforcement:18 | #979 | roles |
| `attendance_approvals` | 9418_attendance_approvals:143 | main | users |
| `attendance_daily` | 9417_attendance_shifts_holidays:235 | main | users |
| `attendance_distance_report` | 9957_attendance_field_link:436 | main | users |
| `attendance_exceptions` | 9417_attendance_shifts_holidays:262 | main | users |
| `attendance_payroll` | 9416_attendance:584 | main | users |
| `automation_flow_action_errs` | 4297_automation_flows:346 | main | roles, settings, users |
| `automation_rule_errs` | 9494_automation_pm_draft_action:29 | #3184 | users |
| `calc_alert` | 0018_calc_owner_answers:152 | main | users |
| `calc_stage_leads` | 0018_calc_owner_answers:118 | main | roles |
| `calendar_sync_claim` | 9944_calendar_sync_meetings:178 | #1664 | users |
| `calendar_sync_work` | 9944_calendar_sync_meetings:203 | #1664 | users |
| `client_setup_existing_id` | 10870_client_setup_onboarding:313 | main | users |
| `client_setup_row_errors` | 10870_client_setup_onboarding:328 | main | users |
| `client_setup_verify` | 10870_client_setup_onboarding:857 | main | settings, users |
| `contractor_merge_log` | 9480_contractor_merge:116 | #2567 | users |
| `dash_sec_issues` | 0172_dashboard_issue_breakdown:16 | main | users |
| `data_match` | 0931_data_match:88 | main | users |
| `data_reset_user_json` | 0146_settings_data_reset:670 | main | users |
| `data_reset_user_kept` | 0152_data_reset_scope:129 | main | users |
| `dp_row_json` | 0826_create_plan:86 | main | users |
| `dp_site_auto` | 0149_daily_plan:323 | main | users |
| `entity_alias_target` | 0930_entity_aliases:30 | main | users |
| `guest_access_row` | 0872_guest_access:234 | main | users |
| `imp_async_pending` | 0074_bulk_site_async:883 | main | users |
| `imp_role_resolve` | 0060_p3_master_import:1022 | main | roles |
| `imp_upload_pending` | 0083_import_upload_async:903 | main | users |
| `inbound_map_body` | 4085_inbound_extensions:33 | main | users |
| `lib_cw_signatory` | 0712_cw_warehouse_forms:99 | main | roles, users |
| `lib_cw_snags` | 0712_cw_warehouse_forms:175 | main | users |
| `lock_exception_list` | 10460_lock_exceptions_copy:141 | #3948 | roles, users |
| `lock_stale_list` | 10442_lock_management:158 | #4010 | users |
| `lock_stats` | 10442_lock_management:142 | #4010 | users |
| `log_capability_roles` | 0055_p9_logs_mail:48 | main | roles |
| `mail_send_to_user` | 0067_followup_operations:167 | main | users |
| `matrix_cell_json` | 0020_matrix_admin:223 | main | roles, users |
| `matrix_people` | 0020_matrix_admin:193 | main | roles |
| `mi_apply_pending` | 0086_swl_set_based:296 | main | users |
| `msg_external_expire_due` | 8078_msg_external_channels:465 | main | external_channel_invites, settings |
| `notif_policy_view` | 4073_notification_quiet_hours:51 | #2225 | roles |
| `outbound_event_kinds` | 9957_attendance_field_link:427 | main | users |
| `people_staff_assignee_json` | 0142_staff_registry_api:144 | main | roles, users |
| `people_staff_json` | 7502_staff_region_from_regions:163 | #2995 | users |
| `people_staff_visibility_json` | 0142_staff_registry_api:160 | main | users |
| `plc22_initiation_validate_follow_ups` | 12083_plc_initiation_steering:713 | main | users |
| `plc22_initiation_validate_links` | 12083_plc_initiation_steering:643 | main | users |
| `pmo_alloc_export` | 9669_pmo_allocation:1037 | main | users |
| `pmo_alloc_qualification_gaps` | 9669_pmo_allocation:762 | main | users |
| `pmo_alloc_qualification_guard` | 9669_pmo_allocation:521 | main | users |
| `pmo_alloc_row_json` | 9669_pmo_allocation:482 | main | users |
| `pmo_alloc_simulate` | 9669_pmo_allocation:1114 | main | users |
| `pmo_alloc_simulations_json` | 9669_pmo_allocation:1170 | main | users |
| `pmo_alloc_skills` | 9669_pmo_allocation:1060 | main | users |
| `pmo_demand_row` | 9612_pmo_demand_intake_scoring:324 | main | users |
| `pmo_demand_scores_json` | 9612_pmo_demand_intake_scoring:397 | main | settings, users |
| `pmo_gate_decision_deliveries_json` | 9671_pmo_gate_delivery:410 | main | users |
| `pmo_qual_exemptions_list` | 9669_pmo_allocation:745 | main | users |
| `pmo_stage_gate_decision_json` | 9795_pmo_stage_gates:525 | main | users |
| `record_lock_unlock_requests_json` | 10200_record_locks_ui:84 | #3997 | users |
| `reg_eligible_cell` | 0075_register_stream_async:99 | main | roles |
| `reg_pick_user` | 0057_p5_register_framework:532 | main | users |
| `reports_config_errs` | 9906_reports_settings:62 | #3988 | users |
| `scim_identity_json` | 4296_external_integrations_releases:257 | main | users |
| `site_merge_log` | 1635_merge_gate:81 | #1686 | users |
| `stakeholder_portal_open` | 9302_stakeholder_portals_rls_hashed_token:38 | #3100 | stakeholder_portals |
| `suggestion_list` | 10461_presence_suggestions:204 | #3950 | users |
| `sv_audience` | 0117_f3_view_filters:228 | main | roles, users |
| `view_lock_list` | 10462_structural_locks:106 | #3952 | users |
| `wfe_user_ref` | 0090_workflow_editor:137 | main | users |
| `what_if_scenarios_json` | 2681_what_if_scenarios:205 | #3522 | users |

## Class C — internal notify and recipient helpers (24)

Called by definer writers/jobs; revoke EXECUTE from the app role.

| Function | Latest definition | Carrier | Sensitive tables |
|---|---|---|---|
| `automation_flow_recipients` | 4297_automation_flows:625 | main | roles, users |
| `automation_notify_targets` | 8038_automation_gaps:629 | #3169 | roles, users |
| `daily_digest_notify` | 4920_eng24_producers_sched:477 | #2030 | users |
| `data_quality_anomaly_notify` | 10522_data_quality_anomaly:189 | main | users |
| `doc_expiry_recipients` | 1610_document_expiry_recipients:8 | #1661,#2465 | settings, users |
| `holder_cover_of` | 4822_notif_cover_reminders:11 | #2291 | users |
| `mail_to_system_admins` | 0055_p9_logs_mail:243 | main | users |
| `modules_no_grants_notify` | 4920_eng24_producers_sched:337 | #2030 | users |
| `msg_external_digest_due` | 8078_msg_external_channels:418 | main | external_channel_invites, settings, users |
| `my_day_push_due` | 10562_my_day_push:76 | #3968 | users |
| `notif_admin_users` | 0530_notification_policy_applied:141 | main | users |
| `notify_admin_ids` | 4919_unified_notifications:76 | main | users |
| `outbound_user_number` | 4039_notification_to_recipient:23 | main | users |
| `p4b_admins` | 0061_p4b_contractors:965 | main | users |
| `p4b_recipients` | 0061_p4b_contractors:956 | main | roles, users |
| `push_due` | 0256_web_push:73 | main | users |
| `qc_notify_level` | 0056_p6_documents_snags:941 | main | users |
| `reg_notify_admins` | 0019_registers_core:522 | main | users |
| `sla_escalation_notify` | 4920_eng24_producers_sched:10 | #2030 | roles, users |
| `ss_notify_region_move` | 4920_eng24_producers_sched:296 | #2030 | roles, users |
| `support_ticket_recipients` | 3400_support_tickets:130 | #1965,#2542 | settings, users |
| `task_due_notify` | 9652_task_due_reminder:34 | #3885 | settings, users |
| `weekly_digest_notify` | 4920_eng24_producers_sched:514 | #2030 | users |
| `wf_notify_admins` | 0015_workflow_engine:397 | main | users |

Total classified: 103 of 103 suspected; 349 settings-only, 13 identity/auth
helpers and 10 standard helpers need no door change. No leak is claimed for any single
name: the API layer gates these today, and the door rule is defence in depth.
