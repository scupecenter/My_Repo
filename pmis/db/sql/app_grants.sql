-- Deployment step (not a migration): table rights of the application role. Run as the migration role or a superuser
-- after every `migrate deploy`. Blanket grants first, then the narrowing that 001, 008 and 009 require.
-- Every narrowing names BOTH sham_app and pmis_app (P-M1): rights granted to the NOLOGIN alias pmis_app flow to
-- sham_app through the 8853 membership, so a REVOKE of sham_app alone would leave an inherited grant in place.
-- 9403: a migration numbered after 8856 that still names an alias (OWNER TO pmis_definer, GRANT ... TO pmis_reset_owner) is repaired here,
-- before the grants, on every deployment (installer, test setup): the sweep copies the alias rights to the sham_* role, moves the ownership,
-- rewrites quoted pmis_* role names in function bodies and re-points policies. Idempotent; a no-op without the sham_* roles.
DO $$ BEGIN
  IF to_regprocedure('public.ren_sham_sweep()') IS NOT NULL THEN PERFORM public.ren_sham_sweep(); END IF;
END $$;
GRANT USAGE ON SCHEMA public TO sham_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO sham_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO sham_app;

REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM sham_app, pmis_app;      -- 001: append-only
SELECT idm_revoke_app_writes('sham_app');                         -- 008: identity tables only through idm_*
SELECT idm_revoke_app_writes('pmis_app');
REVOKE ALL ON local_credentials FROM sham_app, pmis_app;                    -- 009: password hashes only through auth_local_*
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON user_sessions FROM sham_app, pmis_app;  -- 013: created only by auth_session_create, never deleted
GRANT UPDATE (last_activity_at, stepup_at, current_screen, revoked_at, revoked_by, revoke_reason) ON user_sessions TO sham_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON departments, message_threads, message_participants, messages, announcements,
  announcement_targets, announcement_recipients, announcement_responses FROM sham_app, pmis_app;  -- 010: only through idm_*, msg_*, ann_*
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON task_instances, workflow_steps, comments, task_level_actors, task_level_voters, comment_mentions FROM sham_app, pmis_app;  -- 014: the approval engine writes only through wf_* functions
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON comment_reactions FROM sham_app, pmis_app;  -- 0346: reactions are written only through comment_react / comment_unreact
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON task_checklist_items FROM sham_app, pmis_app;  -- 0887: checklist items are written only through task_checklist_add / task_checklist_set / task_checklist_remove
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON time_entries, timesheet_weeks FROM sham_app, pmis_app;  -- 1452: written only through time_entry_set / time_timer_start / time_timer_stop / time_week_submit / time_week_decide (read through the row-level policies)
REVOKE ALL ON company_score_history FROM sham_app, pmis_app;  -- 1181: frozen company scores are written only through admin_company_score_freeze / company_score_freeze_write and read through company_score_history_json
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON register_records, register_steps, register_level_actors, register_level_voters, register_definitions, register_fields, register_sections, register_task_sources, procurement_records, gecol_records, hlc_records, permit_records FROM sham_app, pmis_app;  -- 0019: register records and their approved projections only through reg_* functions
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON holidays, work_calendars, sla_rules, sla_rule_sets, sla_rule_set_items, permit_types FROM sham_app, pmis_app;  -- 0017: calendar and SLA configuration only through admin_save_holiday, admin_delete_holiday, admin_save_weekend_days and the admin_*_sla_rule_set functions (audited, with a reason)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON structure_proposals FROM sham_app, pmis_app;  -- 0560: written only through the admin_structure_proposal_* doors
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON site_gate_state FROM sham_app, pmis_app;  -- 0018: written only by calc_gate_watch (the calculation layer, owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON matrix_cells, matrix_cell_assignees, matrix_state FROM sham_app, pmis_app;  -- 0020: the Responsibility Matrix is written only through matrix_save (audited, with a reason, If-Match)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON wh_movements, wh_movement_lines, wh_movement_lots, warehouse_item_need_rules, warehouse_items, warehouse_serials, warehouse_site_qty, as_built_items FROM sham_app, pmis_app;  -- 0026, 0027: warehouse and As-Built items only through admin_save_* and wh_* / reg_* functions
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON notifications FROM sham_app, pmis_app;  -- 0031: rows are created only by the definer functions; the owner of a row changes only read_at and snoozed_until (RLS limits them to their own rows)
GRANT UPDATE (read_at, snoozed_until) ON notifications TO sham_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON watches, status_updates FROM sham_app, pmis_app;  -- 0031: only through x_follow, x_unfollow, x_status_post and x_status_edit
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON template_definitions, template_versions, import_batches, import_batch_rows FROM sham_app, pmis_app;  -- 0037: templates, versions, batches and rows are written only by tpl_sync*, imp_stage_batch, imp_submit_batch and imp_decide_batch
REVOKE ALL ON user_totp, user_recovery_codes, auth_pending FROM sham_app, pmis_app;  -- 0033: encrypted TOTP secrets, recovery-code hashes and pending sign-ins only through auth_totp_*, auth_pending_* and idm_*_two_factor
REVOKE ALL ON auth_known_device, auth_device_challenge, auth_device_pass, auth_device_bypass FROM sham_app, pmis_app;  -- 0292: new-device email code, only through auth_device_* and admin_new_device_* functions
REVOKE ALL ON idempotency_keys FROM sham_app, pmis_app;  -- 1406: Idempotency-Key entries only through idem_begin, idem_get, idem_finish, idem_release and idem_sweep
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON weight_sets, weight_activities, weight_items, progress_snapshots, site_snapshots FROM sham_app, pmis_app;  -- 0039: weights only through admin_save_weight_set / admin_publish_weight_set, snapshots only through dash_snapshot_take (never rewritten)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON document_types, document_type_placements, document_slots, document_files, document_type_versions, document_type_drafts, document_blank_forms, document_export_jobs, document_task_snapshots FROM sham_app, pmis_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON document_grid_views, document_site_overrides FROM sham_app, pmis_app;  -- 0097: the grid view and site overrides only through docs_grid_view_save and docs_site_override_set/revert  -- 0038: the Document Library, slots, files and zip jobs only through admin_save_document_type, admin_publish_document_type, doc_attach_file, doc_withdraw_file, doc_add_slot, doc_blank_form_attach, doc_job_* (audited)
REVOKE ALL ON document_task_snapshots FROM sham_app, pmis_app;  -- 0038: internal bookkeeping of the slot snapshot
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON audit_log, system_log FROM sham_app, pmis_app;  -- 0045: no log is written by sham_app; audit rows of the API go through log_audit_write, the System Log through log_system_write
REVOKE ALL ON audit_field_changes, audit_log_chain, security_log, security_log_chain, log_chain_heads, job_runs, deployments, security_alerts, security_alert_state FROM sham_app, pmis_app;  -- 0045: read only through log_*_read / sec_*_read (B4 scope, view_security_log); written only by the triggers, sec_log_write, job_run_*, sec_alert_* and log_deployment
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON team_scope_match_meta, team_scope_match_scopes, team_scope_match FROM sham_app, pmis_app;  -- 0043: the team / scope match of Procurement (Q97) only through admin_save_team_scope_match (admin.settings edit, reason, If-Match, audited)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON snags, snag_photos, snag_types FROM sham_app, pmis_app;  -- 0047: QC snags, their photos and the snag types only through qc_raise_snag, qc_save_snag, qc_attach_photo, qc_withdraw_photo, qc_transition_snag and admin_save_snag_type (audited)
REVOKE ALL ON document_record_snapshots FROM sham_app, pmis_app;  -- 0047: internal bookkeeping of the slot snapshot of a register record (record slots only through doc_attach_file, doc_withdraw_file, doc_add_record_slot, doc_record_reject)
REVOKE ALL ON email_change_requests FROM sham_app, pmis_app;  -- 0044: email change requests (self-service profile) only through idm_request_email_change, idm_cancel_email_change, idm_decide_email_change, idm_my_email_changes and idm_email_change_list
REVOKE ALL ON stored_object_meta FROM sham_app, pmis_app;  -- 0048: envelopes and scan state of stored objects only through the storage_* functions (owner sham_definer); the API never reads or writes the table
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON ps_manual_values, task_delay_periods, dash_snapshot_runs FROM sham_app, pmis_app;  -- 0046: manual Project Status values only through ps_manual_set, delay periods only through delay_period_add / delay_period_void, snapshot runs only through dash_snapshot_scheduled
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON master_columns, template_task_fields, template_task_rules, template_parts FROM sham_app, pmis_app;  -- 0049: the Master sheet columns, the task fields of the stream templates, their rules and the TPL-MASTER sheet names are configuration (admin only, through the admin screens); the API only reads them
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON scenario_task_rules, scenario_rule_state, site_scope_exceptions, sla_master_columns, site_gate_events FROM sham_app, pmis_app;  -- 0052 (P1): scenario applicability rules, scope exceptions, the SLA sheet column map and the gate history only through admin_save_scenario_rules, admin_save_scope_exception, admin_revoke_scope_exception and calc_gate_watch (owner sham_definer, audited)
REVOKE ALL ON SEQUENCE site_gate_events_id_seq FROM sham_app, pmis_app;  -- 0052 (P1): the gate history is written only by calc_gate_watch
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON doc_sequences, doc_sequence_counters, doc_number_issues, warehouse_region_vendors FROM sham_app, pmis_app;  -- 0053 (P7): numbering sequences, their counters, issued numbers and the region WL vendor only through admin_save_doc_sequence, doc_next_number (via wh_create_movement) and admin_save_region_vendor (audited, with a reason)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON levels_conversions FROM sham_app, pmis_app;  -- 0054: the conversion record of the two-level change (Q215-Q217) is written only by levels_convert_two, levels_conversion_notify and levels_hold_guard; the API reads it for the "previous path" label
REVOKE ALL ON mail_outbox, log_integrity_runs FROM sham_app, pmis_app;  -- 0055 (P9): the mail queue only through mail_send_to_user, mail_send_to_address, mail_claim, mail_mark, mail_outbox_read, mail_stats, mail_test_enqueue, mail_retry and mail_purge; the integrity runs only through log_integrity_start, _step, _finish, _set_anchor, _fail and log_integrity_runs_read. roles stays read-only for sham_app (capabilities only through idm_role_set_capabilities)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON snag_severities, snag_level_voters FROM sham_app, pmis_app;  -- 0056 (P6): the snag severity catalogue only through admin_save_snag_severities, the all-members votes of a snag's L2 only through qc_transition_snag; the documents and QC settings only through admin_save_documents_qc (audited)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON snag_severities, snag_level_voters FROM sham_app, pmis_app;  -- 0056 (P6): the snag severity catalogue only through admin_save_snag_severities, the all-members votes of a snag L2 only through qc_transition_snag; the documents and QC settings only through admin_save_documents_qc (audited)
-- P5 (migration 0057, Q104): the list catalogue is written only through admin_save_list_catalogue and admin_save_list_value (fields.edit for all regions, a reason, If-Match, audited)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON list_catalogues, list_values FROM sham_app, pmis_app;
-- P8 (0058): identity and profile
REVOKE ALL ON phone_change_requests FROM sham_app, pmis_app;  -- 0058: phone change requests (D156) only through idm_request_phone_change, idm_cancel_phone_change, idm_decide_phone_change, idm_my_phone_changes and idm_phone_change_list
REVOKE ALL ON email_change_requests FROM sham_app, pmis_app;  -- 0058: still no right; the address check (Q158) only through idm_email_change_set_verification and idm_email_change_verify
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON ps_manual_plans FROM sham_app, pmis_app;  -- 0059: the plans of the manual Project Status items only through ps_manual_plan_set (append-only, versioned); delay periods are proposed and decided only through delay_period_propose / delay_period_decide
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON region_aliases, role_aliases, master_reconciliation_runs, master_reconciliation_rows, master_reconciliation_diffs FROM sham_app, pmis_app;  -- 0060: the import aliases (Q8, Q10) only through imp_alias_save, the legacy Master import runs, their rows and the comparison report (Q1, Q211) only through mi_stage_run, mi_apply_run and mi_resolve_diff
-- 0061 (P4b, Q110 and Q142 to Q147, D145b): the specialization catalogue, the allowed groups, the team specializations, the party contracts, the type map and the contractor rules
-- only through admin_save_team_scope_match, admin_save_contractor_rules and the approval of a Contractors record (audited); the submit checks and the sent alerts are internal.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON team_specializations, team_scope_match_groups, external_team_specializations, external_party_contracts, external_party_type_map, contractor_rules FROM sham_app, pmis_app;
REVOKE ALL ON team_scope_checks, contractor_alerts_sent FROM sham_app, pmis_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON external_parties, external_teams FROM sham_app, pmis_app;  -- 0061 (Q110): parties and teams are the projection of approved Contractors records only (the API never wrote them)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON change_requests, rf_design_records, acquisition_candidates, readiness_handover, as_built_records, issues, risks, as_built_type_sources FROM sham_app, pmis_app;  -- 0062: the typed projections of Change Control, RF & Design, Acquisition, Readiness & Handover, As-Built, Issues and Risks are written only by the approval feeds (p4a_feed_*, owner sham_definer); the item-type sources of As-Built are configuration
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON hlc_pr_links, hlc_legacy_migrations FROM sham_app, pmis_app;  -- 0063: the HLC record <-> purchase request links (Q150) only through hlc_set_pr_links (and the new-version copy), the legacy HLC migration links (Q139) only through hlc_legacy_to_drafts
-- 0065 (P10): saved views and drafts only through sv_save, sv_set_active, sv_transfer, sv_import, dr_save and dr_discard (audited); sham_app reads
-- its own rows only (row security), the shared views of others only through sv_list / sv_get, with hidden columns stripped
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON saved_views, saved_view_targets, saved_view_versions, user_drafts, saved_view_region_targets FROM sham_app, pmis_app;  -- 0115 (F3): the regions of a shared view only through sv_save

-- 0069 (P1-DB-03): the session context keys are readable by sham_definer only; sham_app only calls app_begin (the signed session context)
REVOKE ALL ON sham_context_keys FROM sham_app, pmis_app;

-- 0070 (G1, Q460): a site is created only by site_create_apply when L2 approves (owner sham_definer). sham_app can no longer insert, delete or truncate sites, or write the
-- drafts that hold the proposals (site_draft_*, imp_*_site_batch), or the accepted Master header aliases (G2).
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON site_drafts, master_header_aliases FROM sham_app, pmis_app;
REVOKE INSERT, DELETE, TRUNCATE ON sites FROM sham_app, pmis_app;

-- 0071 (Q473): the identity of a site changes only through an approved Change Control proposal (p4a_apply_site_change, owner sham_definer) and is set at creation by
-- site_create_apply. sham_app keeps the update right on the other columns of sites (the column list is built from the table, so a column added later is not granted by
-- accident), and loses it on the identity: site_code, name, name_ar, region_id, cluster_id, latitude, longitude.
DO $$
DECLARE cols text;
BEGIN
  REVOKE UPDATE ON sites FROM sham_app, pmis_app;
  SELECT string_agg(format('%I', a.attname), ', ' ORDER BY a.attnum) INTO cols
  FROM pg_attribute a WHERE a.attrelid = 'public.sites'::regclass AND a.attnum > 0 AND NOT a.attisdropped
    AND a.attname NOT IN ('id', 'site_code', 'name', 'name_ar', 'region_id', 'cluster_id', 'latitude', 'longitude',
                          'workflow_locks', 'workflow_locks_changed_at', 'workflow_locks_changed_by', 'workflow_locks_reason',  -- 0085: the locks change only through site_workflow_locks_set
                          'is_active', 'merged_into_site_id', 'merged_at', 'merged_by');  -- 0935/9342 (#3463): the merge state changes only through admin_merge_sites (owner sham_definer)
  EXECUTE format('GRANT UPDATE (%s) ON sites TO sham_app', cols);
END $$;
REVOKE ALL ON import_batch_jobs FROM sham_app, pmis_app;  -- 0074 / 0075: the background runs of a big batch (New sites, register, stream, Master apply) only through imp_async_start, imp_async_step, imp_async_chunk_tasks, imp_async_pending, imp_async_abandon and imp_batch_job_json (owner sham_definer)
REVOKE ALL ON import_uploads FROM sham_app, pmis_app;  -- 0083: the uploads staged in the background and their parsed rows only through imp_upload_start, imp_upload_step, imp_upload_pending, imp_upload_abandon, imp_upload_json, imp_uploads_running_json and mi_stage_start (owner sham_definer)
REVOKE ALL ON mi_apply_jobs FROM sham_app, pmis_app;  -- 0086: the Master import applies run in the background only through mi_apply_run, mi_apply_step, mi_apply_pending, mi_apply_abandon and mi_run_applying_json (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON workflow_definitions, stage_definitions, task_definitions, task_predecessors, phase_gate_rules FROM sham_app, pmis_app;  -- 0090: the workflow definition changes only through the admin_wf_* doors (owner sham_definer)
REVOKE ALL ON site_workflow_migrations FROM sham_app, pmis_app;  -- 0090: the site migration log is written only through admin_wf_migrate_sites and read through wf_site_migrations_json
REVOKE ALL ON user_invitations FROM sham_app, pmis_app;  -- 0091: invitations only through inv_elevated, inv_create, inv_resend, inv_revoke, inv_read, inv_peek and inv_accept (owner sham_identity_owner)
-- 0092: no new right. mi_apply_jobs.approve_directly (above), import_batches.historical_direct_approve and task_instances.historical_direct_approved / historical_direct_batch_id / historical_direct_approved_at stay unwritable by sham_app (0037 and 014 above); written only by mi_apply_run, hda_mark_batches and hda_approve_task (owner sham_definer), guarded by hda_guard_batch and hda_guard_task.
-- 0093: no new right. register_records.historical_direct_approved / historical_direct_batch_id / historical_direct_approved_at stay unwritable by sham_app (0019 above; the column rights are revoked in the migration too); mi_apply_jobs.load_registers / registers (above) are definer-only. Written only by mi_apply_run, hrg_stage_registers and hda_approve_record (owner sham_definer), guarded by hda_guard_record. The one new door is mi_apply_run(uuid, integer, text, text, boolean, jsonb, jsonb), granted in the migration.
-- 0122: no new right. mi_apply_jobs.reapply stays unreadable and unwritable by sham_app (mi_apply_jobs, above); import batches are discarded for a re-apply only by hrp_discard_open (owner sham_definer, called by mi_apply_run); sites.overall_status keeps the column right of the other site columns and is now also written by site_status_refresh (owner sham_definer, from calc_refresh_site).
-- 0124: no new right. The A5 rule (flag hub_terminal) is a row of scenario_task_rules, written only by migrations and admin_save_scenario_rules (above); A3 from the Acquisition sheet and the rules of the site type are applied only by hms_feed_acquisition, hms_feed_task, hms_apply_type_rules, the trigger on sites.site_type (hms_site_type_changed) and hms_catch_up (owner sham_definer, nothing granted); sites.site_type keeps the column right of the other site columns (a change runs the trigger). The task flag stays guarded by hda_guard_task.
-- 0125: no new right. hrf_stage_marks (the staging of a historical load approved directly) is written only by mi_apply_run and read only by hrf_staging / hrf_override_ok (owner sham_definer, nothing granted); the entry-holder override and the list leniency of the historical direct approval live in definer code (wf_require_actor, reg_require_actor, reg_save_record, reg_new_version, reg_list_value, imp_stage_task_row, imp_stage_register_row, hrf_note_batches).
REVOKE ALL ON hrf_stage_marks FROM sham_app, pmis_app;  -- 0125
-- 0126: no new right. task_instances.historical_no_source / historical_no_source_at stay unwritable by sham_app (014 above; the column rights are revoked in the migration too); the marks, the restore and the catch-up live only in hns_* (owner sham_definer, nothing granted); the restore door stays admin_override_revert and the apply door mi_apply_run; admin_overrides keeps no right for sham_app (0088 below).
REVOKE ALL ON hgd_marks FROM sham_app, pmis_app;  -- 0128 / 0129: the transaction markers of the historical rules and of the quiet notices (hgd_marks) are written and read only by definer code (hgd_mark, hgd_unmark, hgd_marked); the blanket grant above must not reach them (row security without a policy already refused the rows)
-- 0129: no new right. task_instances.historical_manual_ms / historical_manual_ms_at / historical_manual_ms_inferred stay unwritable by sham_app (014 above; the column rights are revoked in the migration too); the rule, the restore and the catch-up live only in hgd_settle_site, hmm_restore_task and hmm_catch_up (owner sham_definer, nothing granted); the restore door stays admin_override_revert.
-- 0134: no new right and no new table. task_instances.no_microwave_na / no_microwave_na_at stay unwritable by sham_app (014 above; the column rights are revoked in the migration too); site_gate_state (0018 above), admin_overrides (0088 below) and hgd_marks (above) keep no write right; the rules, the restore and the backfill live only in gmp_* / nmw_* (owner sham_definer, nothing granted), run from calc_refresh_site (internal); the restore door stays admin_override_revert.
-- 0144: no new right and no new table. task_instances.master_na / master_na_at and import_batches.import_notes stay unwritable by sham_app (014 and 0037 above; the column rights are revoked in the migration too); the setting imports.master_order_status_derived changes only through definer code (settings_guarded_keys); the rules, the restore and the wrapped staging functions live only in mina_* and imp_* (owner sham_definer, nothing granted); the restore door stays admin_override_revert.
-- 0155: no new right on a table and no new table. import_batches.master_run_id stays unwritable by sham_app (0037 above; the column rights are revoked in the migration too) and mi_apply_jobs.create_sites / create_batch_id / create_total / create_done stay unreadable and unwritable (mi_apply_jobs, above). The creation of the missing sites of a Master run lives only in mcs_* (owner sham_definer, nothing granted except mcs_offer, the offer of the option) and site_create_apply (internal); the new door is mi_apply_run(uuid, integer, text, text, boolean, jsonb, jsonb, boolean), granted in the migration.
REVOKE ALL ON absences, task_cover_decisions FROM sham_app, pmis_app;  -- 0140 (B12b): absence records and the lead decisions on tasks only through ops_save_absence, ops_delete_absence, ops_reassign_tasks and ops_act_on_behalf (audited), read only through rsn_visible_absences, rsn_alerts, rsn_eligible_users, rsn_holder_absent and rsn_open_task_counts (owner sham_definer)
REVOKE ALL ON daily_plans, daily_plan_rows FROM sham_app, pmis_app;  -- 0149 (W7): the Daily Plan only through daily_plan_json (read, region scope) and dp_save_row, dp_add_site, dp_remove_site, dp_lock, dp_unlock, dp_export_json and dp_tick (owner sham_definer, audited); the setting daily_plan.settings only through admin_set_daily_plan_settings (guarded key)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON nav_item_catalogue FROM sham_app, pmis_app;  -- 0081: the keys of the side menu (validation of nav.layout) are written only by migrations; the layout itself changes only through admin_set_nav_layout
REVOKE ALL ON admin_overrides FROM sham_app, pmis_app;  -- 0088: direct admin edits of a site and admin date overrides of a task, with their revert, only through site_admin_edit, task_override_create and admin_override_revert (owner sham_definer); read through task_overrides_json and site_admin_edits_json
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON status_transitions FROM sham_app, pmis_app;  -- 0098 (F1): written only by the step triggers and the backfill functions (owner: the table owner); read only
REVOKE ALL ON staff_registry, staff_registry_visibility_state, staff_registry_visibility_fields, staff_registry_visibility_entries FROM sham_app, pmis_app;  -- 0142: the staff registry (phone and email are personal data) and its field-visibility settings only through people_staff_card (visibility applied in the database), people_staff_visibility_get, people_save_staff_visibility and people_save_staff (owner sham_definer, audited); never read directly, so a hidden phone or email cannot leak
REVOKE ALL ON user_mfa_exemptions FROM sham_app, pmis_app;  -- 0143: the per-user MFA exemption only through idm_set_mfa_exempt (write) and idm_mfa_exemption_state / auth_mfa_required (read) (owner sham_identity_owner)
REVOKE ALL ON me_admin_requests FROM sham_app, pmis_app;  -- 0143: the requests of POST /me/notify-admins (and their cooldown) only through me_notify_admins (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON dlp_versions FROM sham_app, pmis_app;  -- 0145: DLP versions only through admin_publish_dlp (owner sham_definer); read through dlp_settings_json and dlp_months_at. The settings notifications.policy and tasks.idle_alert change only through admin_set_notification_policy and admin_set_idle_task_alert (guarded keys); the rows of a TPL-HOLIDAYS file only through admin_import_holidays
REVOKE ALL ON data_reset_marker, data_reset_requests, data_reset_request_files FROM sham_app, pmis_app;  -- 0146: the project data reset in Settings only through data_reset_state_json, data_reset_request_get and the admin_data_reset_* doors (owner sham_definer); the marker of a running reset only by data_reset_core (owner sham_reset_owner). The setting data_reset.settings changes only through admin_set_data_reset_settings (guarded key)
-- 0152: the selectable reset adds no table; the request's scope columns live on data_reset_requests (revoked above). sham_app executes data_reset_dry_run and the catalogue data_reset_parts / data_reset_project_parts / data_reset_closure only.
-- 0154: the backup choice of a request (require_backup) adds no table; the column lives on data_reset_requests (revoked above). sham_app has no right on data_reset_request_hash.
REVOKE ALL ON library_form_templates, library_generated_docs FROM sham_app, pmis_app;  -- 0151 (W5): the forms of Library > Forms only through lib_form_template_save / _approve / _retire, the generated documents only through lib_generate, lib_generated_attach and lib_generated_void, their file only through lib_generated_read (audited); doc_sequences.form_code keeps the 0053 rights (read only)
GRANT SELECT ON library_form_templates TO sham_app;  -- 0151: the forms are read by every session (row security: a signed-in session)
GRANT SELECT (id, template_id, number, site_id, region_id, task_id, doc_type_id, status, remarks, generated_by, generated_at, void_reason, voided_by, voided_at) ON library_generated_docs TO sham_app;  -- 0151: the list columns only (region row security), never the file (html) nor the data
-- 0162: no new table and no new right. local_credentials (reset_hash, reset_requested_at, reset_expires_at) stays unreadable and unwritable by sham_app: the reset link only through auth_pwreset_request, auth_pwreset_context and auth_pwreset_complete (owner sham_identity_owner).
-- 0163: no new table and no new right: roles.dashboard_tabs and roles.hide_messages_inbox are changed only through idm_role_set_dashboard_access (System Admin, step-up, audit); sham_app reads the result through app_dashboard_tabs and app_nav_hidden.
REVOKE ALL ON task_sla_choices FROM sham_app, pmis_app;  -- 0170: the explicit no-SLA choices only through admin_task_sla_none and sla_task_overview (owner sham_definer, audited)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON issue_task_map FROM sham_app, pmis_app;  -- 0171: the task -> issue category map only through admin_issue_task_map_save
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON document_texts FROM sham_app, pmis_app;  -- 0255: the file text only through document_text_put (owner sham_definer)

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON push_subscriptions FROM sham_app;  -- 0256: browsers are written only through the push_* functions
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON notification_user_prefs, notification_decisions FROM sham_app;  -- 0583: personal notification choices and decisions only through the notif_my_* functions (owner sham_definer)
REVOKE ALL ON rate_limit_events FROM sham_app;  -- 1380 (S-4): the rate-limit windows only through rl_hit, rl_fail_state, rl_fail_add, rl_reset and rl_sweep (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON wh_gate_log FROM sham_app;  -- 0851: the gate log is written only through wh_gate_log_add (owner sham_definer, audited)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON register_link_fills FROM sham_app;  -- 0772: the link fill rules are written only through admin_save_register_link_fills (version, reason, audit; owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON job_registry FROM sham_app;  -- 1097: the scheduler registry is written only through admin_save_job_registry (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON link_triggers, link_trigger_proposals FROM sham_app;  -- 0629: the link triggers and their proposals are written only through link_trigger_save and the trigger run functions (owner sham_definer, audited)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON scope_flags, scope_flag_state FROM sham_app;  -- 1093: the workflow scope flags and their version are written only through admin_save_scope_flags (owner sham_definer, audited, with a reason); read through scope_flags_json. SELECT stays (the blanket grant): the scenario_task_rules -> scope_flags foreign key needs it when sham_app writes the rules
REVOKE ALL ON settings_scoped FROM sham_app;  -- 9152: the scoped settings are read and written only through settings_resolve, settings_scoped_list, admin_save_scoped_setting and admin_delete_scoped_setting (owner sham_definer; each checks the System Admin right)
REVOKE ALL ON api_tokens FROM sham_app;  -- 0890: personal API tokens only through api_tokens_state, admin_set_api_tokens, api_token_list, api_token_create, api_token_revoke, api_token_lookup and api_token_used (owner sham_definer, audited); the setting security.api_tokens changes only through admin_set_api_tokens (guarded key)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON push_subscriptions FROM sham_app, pmis_app;  -- 0256: browsers are written only through the push_* functions
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON notification_user_prefs, notification_decisions FROM sham_app, pmis_app;  -- 0583: personal notification choices and decisions only through the notif_my_* functions (owner sham_definer)
REVOKE ALL ON rate_limit_events FROM sham_app, pmis_app;  -- 1380 (S-4): the rate-limit windows only through rl_hit, rl_fail_state, rl_fail_add, rl_reset and rl_sweep (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON wh_gate_log FROM sham_app, pmis_app;  -- 0851: the gate log is written only through wh_gate_log_add (owner sham_definer, audited)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON register_link_fills FROM sham_app, pmis_app;  -- 0772: the link fill rules are written only through admin_save_register_link_fills (version, reason, audit; owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON job_registry FROM sham_app, pmis_app;  -- 1097: the scheduler registry is written only through admin_save_job_registry (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON link_triggers, link_trigger_proposals FROM sham_app, pmis_app;  -- 0629: the link triggers and their proposals are written only through link_trigger_save and the trigger run functions (owner sham_definer, audited)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON scope_flags, scope_flag_state FROM sham_app, pmis_app;  -- 1093: the workflow scope flags and their version are written only through admin_save_scope_flags (owner sham_definer, audited, with a reason); read through scope_flags_json. SELECT stays (the blanket grant): the scenario_task_rules -> scope_flags foreign key needs it when sham_app writes the rules
REVOKE ALL ON settings_scoped FROM sham_app, pmis_app;  -- 9152: the scoped settings are read and written only through settings_resolve, settings_scoped_list, admin_save_scoped_setting and admin_delete_scoped_setting (owner sham_definer; each checks the System Admin right)
REVOKE ALL ON api_tokens FROM sham_app, pmis_app;  -- 0890: personal API tokens only through api_tokens_state, admin_set_api_tokens, api_token_list, api_token_create, api_token_revoke, api_token_lookup and api_token_used (owner sham_definer, audited); the setting security.api_tokens changes only through admin_set_api_tokens (guarded key)
REVOKE ALL ON inbound_sources, inbound_keys, inbound_requests FROM sham_app, pmis_app;  -- 4084: inbound sources, their keys and the request log only through admin_save_inbound_source / admin_inbound_add_key / admin_inbound_revoke_key / admin_inbound_archive and inbound_ingest / inbound_map_body / inbound_reject (owner sham_definer); the tables have no RLS, so the absence of any grant is the protection (RL-INV-08)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON wiki_pages, wiki_page_versions, wiki_page_sites FROM sham_app, pmis_app;  -- 4250 / 8066: wiki pages, their versions and site links only through wiki_page_save / wiki_page_hide / wiki_page_verify and admin_set_wiki_pages (owner sham_definer, audited); RLS already denies pmis_app, so this is defence in depth. SELECT stays (the blanket grant): the page list reads wiki_pages directly
REVOKE ALL ON mail_account_secrets, mail_accounts, mail_messages, mail_message_attachments, mail_sync_log, mail_shared_inboxes, mail_shared_members, mail_shared_items FROM sham_app, pmis_app;  -- 2200: the Mail section only through the mail_* definer functions (mail_account_save, mail_secret_put/take, mail_messages_json, mail_message_one/mark, mail_attachment_bind, mail_sync_write, mail_shared_* - owner pmis_definer); 0 direct reads in apps/api
REVOKE ALL ON email_in_drafts FROM sham_app, pmis_app;  -- 0901: inbound mail drafts only through the email_in_* definer doors (email_in_receive, email_in_drafts, email_in_draft_review, admin_set_email_in; owner sham_definer); RLS has no policy, so the table reads as empty to the app role
REVOKE ALL ON approval_quorum_policies, approval_quorum_votes, vendor_sla_rules, vendor_sla_deductions, vendor_scorecards, document_version_reviews, document_review_stamps, incident_investigations, incident_capa_actions FROM sham_app, pmis_app;  -- 9120: GAP2-06..09 doors only through the advanced-ops definer functions (approval_quorum_vote, vendor_sla_rule_save, vendor_sla_assess, vendor_scorecard_generate, vendor_scorecards_json, document_review_compare, document_review_stamp, document_review_stamps_json, incident_investigation_save, incident_capa_save, incident_investigation_close, incident_safety_indicators_json; owner pmis_definer)

-- G15 (RL-INV-05/06, Ahmed's release 2026-12-07): the remaining direct-write tables move behind their definer doors. Class A (no RLS: the
-- write grant was live) is the first 8 lines; class B (RLS already denies sham_app, so the grant was dead weight; defence in depth against a
-- future policy mistake) is the rest. SELECT stays (the blanket grant). The RL-INV-05 allowlist (19 names) is unchanged. Every door named
-- below is SECURITY DEFINER (checked in its migration), so a REVOKE from sham_app removes no used path (0 direct writes in apps/api/src).
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON auth_passkey, auth_passkey_challenge FROM sham_app, pmis_app;  -- 293: passkeys and their challenges only through passkey_add, passkey_revoke, admin_passkey_revoke, auth_passkey_used and auth_passkey_challenge_create / auth_passkey_challenge_take (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON guest_accounts FROM sham_app, pmis_app;  -- 872: guest accounts only through admin_create_guest / admin_end_guest / admin_extend_guest (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON outbound_destinations, outbound_deliveries FROM sham_app, pmis_app;  -- 612 / 5066 / 860: outbound targets and deliveries only through admin_save_outbound_destination, admin_archive_outbound_destination and outbound_claim / outbound_mark / outbound_on_notification / outbound_on_register_record (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON alert_rules, alert_rule_fires, alert_rule_runs FROM sham_app, pmis_app;  -- 341 / 613: alert and automation rules, fires and run history only through admin_alert_rule_save, alert_rule_notify, alert_auto_snag and alert_rules_runs_record (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON entity_locks, entity_column_locks FROM sham_app, pmis_app;  -- 564: edit and column locks only through ent_lock_set / ent_column_lock_set and the register mirror lock_mirror_register_record (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON register_links, register_table_links FROM sham_app, pmis_app;  -- 409 / 712 / 1088 / 1089: link declarations only through admin_register_link_catalogue_save, register_table_links_def and table_link_options (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON company_score_adjustments, company_score_config, company_score_custom FROM sham_app, pmis_app;  -- 878 / 1180: the company score only through company_score_set_adjustment, admin_set_company_score_config and admin_set_company_score_custom (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON ui_assets, workflow_version_archive FROM sham_app, pmis_app;  -- 242 / 574: workspace assets and archived workflow versions only through admin_put_ui_asset / admin_set_ui_asset_display / admin_set_ui_asset_enabled and admin_wf_delete_version / admin_wf_restore_version (owner sham_definer)

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON access_requests, calendar_feed_tokens, dashboard_share_links FROM sham_app, pmis_app;  -- 873 / 599 / 560: access requests, calendar feed tokens and share links only through me_request_access / access_request_decide, calendar_feed_set / calendar_feed_revoke / calendar_feed_events and dashboard_share_create / dashboard_share_resolve / dashboard_share_revoke (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON company_contacts, company_document_types, company_documents, company_onboarding, company_onboarding_items FROM sham_app, pmis_app;  -- 744 / 745: company master data and onboarding only through company_contact_save, company_document_save, admin_save_company_doc_types, admin_save_company_onboarding_items and company_onboarding_apply (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON dash_user_layouts, dash_user_templates, home_view_pins, user_default_views, user_labels, user_label_links, user_record_templates FROM sham_app, pmis_app;  -- 716 / 343 / 654 / 739 / 740: personal settings only through dash_my_layout_save / dash_my_layout_reset / dash_my_template_save / dash_my_template_delete / dash_my_template_apply, home_pin_view / home_unpin_view, default_view_set / default_view_clear, label_save / label_archive / label_assign and record_tpl_save / record_tpl_archive (all SECURITY DEFINER, checked)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON data_reset_archives, entity_aliases, intake_staged, register_header_aliases, site_weather FROM sham_app, pmis_app;  -- 370 / 930 / 1629 / 1621 / 2770: only through admin_data_reset_archive_*, imp_entity_alias_save, intake_stage / intake_decide, imp_header_alias_save and weather_store / weather_due_json (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON field_form_submissions, intake_forms, intake_submissions FROM sham_app, pmis_app;  -- 0730 / field forms: written only through intake_form_save / intake_form_delete / intake_submission_log / field_form_submit (owner sham_definer); RL-INV-05
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON media_geo, plan_freezes, plan_freeze_rows, record_edit_presence FROM sham_app, pmis_app;  -- 476 / 620 / 344: only through media_geo_put, plan_freeze_create / plan_freeze_hide and edit_presence_ping / edit_presence_stop (all SECURITY DEFINER, checked)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON warehouse_item_suppliers, warehouse_reorder_limits, wh_rma FROM sham_app, pmis_app;  -- 1541 / 412 / 1517: only through admin_save_item_supplier, admin_save_reorder_limit and wh_rma_create / wh_rma_set_status (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON gate_passed_events FROM sham_app, pmis_app;  -- 8108 / 9156: stored gate-passed events are written only by gate_passed_scan (owner sham_definer); reads stay row-scoped to the site's region (RLS)
REVOKE ALL ON marketplace_releases, marketplace_requests FROM sham_app, pmis_app;  -- 9401/9402: only through the marketplace doors
REVOKE ALL ON goals, goal_key_results, goal_links, record_pages FROM sham_app, pmis_app;  -- 4245: goals, their key results and links, and record pages only through the goal_* / record_page definer functions (owner pmis_definer)

-- 9498: EXECUTE rights of the SECURITY DEFINER functions that rode on the PUBLIC default (see migration
-- 9498_public_execute_lockdown). Repeated here so a later drop-and-recreate cannot restore the PUBLIC default on a
-- deployment: grants first, then the PUBLIC revokes. Idempotent.
GRANT EXECUTE ON FUNCTION public.admin_delete_list_value(p_catalogue text, p_id uuid, p_reason text, p_version integer) TO sham_app;
GRANT EXECUTE ON FUNCTION public.admin_save_party_type_map(p_map jsonb, p_reason text, p_version integer) TO sham_app;
GRANT EXECUTE ON FUNCTION public.admin_structure_proposal_create(p_register text, p_rows jsonb, p_reason text, p_source text, p_template_version integer) TO sham_app;
GRANT EXECUTE ON FUNCTION public.admin_structure_proposal_decide(p_id uuid, p_action text, p_note text, p_version integer) TO sham_app;
GRANT EXECUTE ON FUNCTION public.admin_structure_proposal_get(p_id uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.admin_structure_proposal_revert(p_id uuid, p_reason text) TO sham_app;
GRANT EXECUTE ON FUNCTION public.admin_structure_proposals_json(p_register text, p_status text) TO sham_app;
GRANT EXECUTE ON FUNCTION public.app_actor() TO sham_app;
GRANT EXECUTE ON FUNCTION public.app_actor_delegation_end(p_module text, p_action "PermissionAction") TO sham_app;
GRANT EXECUTE ON FUNCTION public.app_actor_is_admin(p_module text, p_action "PermissionAction", p_regions integer[]) TO sham_app;
GRANT EXECUTE ON FUNCTION public.app_actor_is_system_admin() TO sham_app;
GRANT EXECUTE ON FUNCTION public.app_actor_region_filter(p_module text, p_action "PermissionAction") TO sham_app;
GRANT EXECUTE ON FUNCTION public.app_assert_self_or_admin(p_user uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.app_can(p_module text, p_action "PermissionAction") TO sham_app;
GRANT EXECUTE ON FUNCTION public.app_delegation_covers(p_user uuid, p_module text, p_action "PermissionAction", p_regions integer[]) TO sham_app;
GRANT EXECUTE ON FUNCTION public.app_has_permission(p_user uuid, p_module text, p_action "PermissionAction") TO sham_app;
GRANT EXECUTE ON FUNCTION public.app_resolve_field_access(p_user uuid, p_field uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.app_resolve_permissions(p_user uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.app_user_delegations(p_user uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.deleg_covers(p_id uuid, p_module text, p_action "PermissionAction") TO sham_app;
GRANT EXECUTE ON FUNCTION public.deleg_effective(p_id uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.deliverables_rules() TO sham_app;
GRANT EXECUTE ON FUNCTION public.field_set_bump() TO sham_app;
GRANT EXECUTE ON FUNCTION public.hgd_marked(p_kind text, p_key text) TO sham_app;
GRANT EXECUTE ON FUNCTION public.list_regions_sync() TO sham_app;
GRANT EXECUTE ON FUNCTION public.list_value_in_use(p_catalogue text, p_code text, p_id uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.party_type_map_json() TO sham_app;
GRANT EXECUTE ON FUNCTION public.region_references(p_region integer) TO sham_app;
GRANT EXECUTE ON FUNCTION public.register_is_locked(p_key text) TO sham_app;
GRANT EXECUTE ON FUNCTION public.register_of_entity(p_entity uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.reminder_recipients_checked(p_register text, p_region integer, p_creator uuid, p_rule text) TO sham_app;
GRANT EXECUTE ON FUNCTION public.role_in_use(p_role uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.st_backfill_audit(p_before timestamp with time zone) TO sham_app;
GRANT EXECUTE ON FUNCTION public.st_backfill_steps(p_before timestamp with time zone) TO sham_app;
GRANT EXECUTE ON FUNCTION public.st_record_step_record() TO sham_app;
GRANT EXECUTE ON FUNCTION public.st_task_step_record() TO sham_app;
GRANT EXECUTE ON FUNCTION public.stage_in_use(p_stage uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.tpl_master_register_columns(p_key text) TO sham_app;
GRANT EXECUTE ON FUNCTION public.wf_is_published(p_wf uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.wf_milestone_auto_date(p_task uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.wf_weight_publish_guard() TO sham_app;
GRANT EXECUTE ON FUNCTION public.workflow_has_sites(p_wf uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.app_user_is_system_admin(p_user uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.media_notify_export_ready() TO sham_app;
GRANT EXECUTE ON FUNCTION public.media_notify_new_photo() TO sham_app;
REVOKE EXECUTE ON FUNCTION public.admin_delete_list_value(p_catalogue text, p_id uuid, p_reason text, p_version integer) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.admin_save_party_type_map(p_map jsonb, p_reason text, p_version integer) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.admin_structure_proposal_create(p_register text, p_rows jsonb, p_reason text, p_source text, p_template_version integer) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.admin_structure_proposal_decide(p_id uuid, p_action text, p_note text, p_version integer) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.admin_structure_proposal_get(p_id uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.admin_structure_proposal_revert(p_id uuid, p_reason text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.admin_structure_proposals_json(p_register text, p_status text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.app_actor() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.app_actor_delegation_end(p_module text, p_action "PermissionAction") FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.app_actor_is_admin(p_module text, p_action "PermissionAction", p_regions integer[]) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.app_actor_is_system_admin() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.app_actor_region_filter(p_module text, p_action "PermissionAction") FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.app_assert_self_or_admin(p_user uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.app_can(p_module text, p_action "PermissionAction") FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.app_delegation_covers(p_user uuid, p_module text, p_action "PermissionAction", p_regions integer[]) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.app_has_permission(p_user uuid, p_module text, p_action "PermissionAction") FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.app_resolve_field_access(p_user uuid, p_field uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.app_resolve_permissions(p_user uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.app_user_delegations(p_user uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.deleg_covers(p_id uuid, p_module text, p_action "PermissionAction") FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.deleg_effective(p_id uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.deliverables_rules() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.field_set_bump() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hgd_marked(p_kind text, p_key text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.list_regions_sync() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.list_value_in_use(p_catalogue text, p_code text, p_id uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.party_type_map_json() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.region_references(p_region integer) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.register_is_locked(p_key text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.register_of_entity(p_entity uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.reminder_recipients_checked(p_register text, p_region integer, p_creator uuid, p_rule text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.role_in_use(p_role uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.st_backfill_audit(p_before timestamp with time zone) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.st_backfill_steps(p_before timestamp with time zone) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.st_record_step_record() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.st_task_step_record() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.stage_in_use(p_stage uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.tpl_master_register_columns(p_key text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.wf_is_published(p_wf uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.wf_milestone_auto_date(p_task uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.wf_weight_publish_guard() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.workflow_has_sites(p_wf uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.app_user_is_system_admin(p_user uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.media_notify_export_ready() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.media_notify_new_photo() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.media_notify_tick() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.data_reset_deleting() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.admin_wf_task_estimate(p_version integer, p_etag integer, p_task text, p_est_man_days numeric, p_planned_duration_days integer, p_reason text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.dashboard_share_create(p jsonb, p_reason text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.dashboard_share_resolve(p_token text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.dashboard_share_revoke(p_id uuid, p_reason text) FROM PUBLIC;

-- 9507: the follow-on grants of the lockdown fix (helper EXECUTE for the door-owner and reset roles, and the table
-- rights the re-owned functions need under sham_definer). Same purpose as the 9498 block above; idempotent.
GRANT EXECUTE ON FUNCTION public.app_actor() TO sham_definer;
GRANT EXECUTE ON FUNCTION public.app_actor_delegation_end(p_module text, p_action "PermissionAction") TO sham_definer;
GRANT EXECUTE ON FUNCTION public.app_actor_is_admin(p_module text, p_action "PermissionAction", p_regions integer[]) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.app_actor_is_system_admin() TO sham_definer;
GRANT EXECUTE ON FUNCTION public.app_actor_region_filter(p_module text, p_action "PermissionAction") TO sham_definer;
GRANT EXECUTE ON FUNCTION public.app_assert_self_or_admin(p_user uuid) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.app_can(p_module text, p_action "PermissionAction") TO sham_definer;
GRANT EXECUTE ON FUNCTION public.app_delegation_covers(p_user uuid, p_module text, p_action "PermissionAction", p_regions integer[]) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.app_has_permission(p_user uuid, p_module text, p_action "PermissionAction") TO sham_definer;
GRANT EXECUTE ON FUNCTION public.app_resolve_field_access(p_user uuid, p_field uuid) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.app_resolve_permissions(p_user uuid) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.app_user_delegations(p_user uuid) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.app_user_is_system_admin(p_user uuid) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.deleg_covers(p_id uuid, p_module text, p_action "PermissionAction") TO sham_definer;
GRANT EXECUTE ON FUNCTION public.deleg_effective(p_id uuid) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.hgd_marked(p_kind text, p_key text) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.list_value_in_use(p_catalogue text, p_code text, p_id uuid) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.party_type_map_json() TO sham_definer;
GRANT EXECUTE ON FUNCTION public.region_references(p_region integer) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.reminder_recipients_checked(p_register text, p_region integer, p_creator uuid, p_rule text) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.tpl_master_register_columns(p_key text) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.wf_is_published(p_wf uuid) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.wf_milestone_auto_date(p_task uuid) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.workflow_has_sites(p_wf uuid) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.app_actor() TO sham_reset_owner;
GRANT EXECUTE ON FUNCTION public.app_actor_is_system_admin() TO sham_reset_owner;
GRANT EXECUTE ON FUNCTION public.app_can(p_module text, p_action "PermissionAction") TO sham_reset_owner;
GRANT EXECUTE ON FUNCTION public.data_reset_deleting() TO sham_identity_owner;
GRANT EXECUTE ON FUNCTION public.data_reset_deleting() TO sham_reset_owner;
GRANT INSERT, SELECT, UPDATE ON public.dashboard_share_links TO sham_definer;
GRANT INSERT ON public.document_grid_views TO sham_definer;
GRANT DELETE, INSERT, UPDATE ON public.document_site_overrides TO sham_definer;
GRANT DELETE ON public.document_slots TO sham_definer;
GRANT DELETE ON public.document_type_versions TO sham_definer;
GRANT DELETE ON public.document_types TO sham_definer;
GRANT DELETE ON public.list_values TO sham_definer;
GRANT INSERT, UPDATE ON public.regions TO sham_definer;
GRANT SELECT ON public.role_default_regions TO sham_definer;
GRANT INSERT ON public.status_transitions TO sham_definer;
GRANT EXECUTE ON FUNCTION public.idm_audit(p_action text, p_entity text, p_id text, p_before jsonb, p_after jsonb, p_reason text) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.register_is_locked(p_key text) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.register_of_entity(p_entity uuid) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.stage_in_use(p_stage uuid) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.role_in_use(p_role uuid) TO sham_identity_owner;
