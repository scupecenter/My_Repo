-- Deployment step (not a migration): table rights of the application role. Run as the migration role or a superuser
-- after every `migrate deploy`. Blanket grants first, then the narrowing that 001, 008 and 009 require.
-- Every narrowing names BOTH sham_app and pmis_app (P-M1): rights granted to the NOLOGIN alias pmis_app flow to
-- sham_app through the 8853 membership, so a REVOKE of sham_app alone would leave an inherited grant in place.
-- 9403: a migration numbered after 8856 that still names an alias (OWNER TO pmis_definer, GRANT ... TO pmis_reset_owner) is repaired here,
-- before the grants, on every deployment (installer, test setup): the sweep copies the alias rights to the sham_* role, moves the ownership,
-- rewrites quoted pmis_* role names in function bodies and re-points policies. Idempotent; a no-op without the sham_* roles.
DO $$ DECLARE attempt int; BEGIN
  -- Concurrent deployment/test DDL can deadlock with the sweep's ALTER POLICY
  -- lock ordering (fresh-database CI job 162673055020). The exception block
  -- rolls back only this sweep attempt, releasing its locks so the other
  -- transaction can finish; retrying the idempotent sweep then converges.
  FOR attempt IN 1..5 LOOP
    BEGIN
      IF to_regprocedure('public.ren_sham_sweep()') IS NOT NULL THEN PERFORM public.ren_sham_sweep(); END IF;
      EXIT;
    EXCEPTION WHEN deadlock_detected OR lock_not_available THEN
      IF attempt = 5 THEN RAISE; END IF;
      PERFORM pg_sleep(attempt * 0.5);
    END;
  END LOOP;
END $$;
-- 9997: no RLS policy applies to PUBLIC. A later carrier that still writes CREATE POLICY
-- without TO is re-pointed at the named application/migrator/reset/door-owner roles here,
-- before the blanket grants, on every deployment. Idempotent.
DO $$ DECLARE attempt int; BEGIN
  FOR attempt IN 1..5 LOOP
    BEGIN
      IF to_regprocedure('public.rls_policy_roles_sweep()') IS NOT NULL THEN PERFORM public.rls_policy_roles_sweep(); END IF;
      EXIT;
    EXCEPTION WHEN deadlock_detected OR lock_not_available THEN
      IF attempt = 5 THEN RAISE; END IF;
      PERFORM pg_sleep(attempt * 0.5);
    END;
  END LOOP;
END $$;
-- 12734: queue convergence. Lexicographic migration order runs 12734
-- before 4297/4298 and the ai48/plc/perf outbox tables, so the sweep
-- re-asserts the one-queue state here, after all migrations and before
-- the blanket grants (the legacy-outbox view revokes below then apply).
-- Idempotent; a no-op before 12734.
DO $$ DECLARE attempt int; BEGIN
  FOR attempt IN 1..5 LOOP
    BEGIN
      -- ARC-09: DDL first, as the migration user running this script; the
      -- sweep then applies only DML/grants.
      IF to_regprocedure('public.queue_engine_ddl()') IS NOT NULL THEN PERFORM public.queue_engine_ddl(); END IF;
      IF to_regprocedure('public.queue_engine_sweep()') IS NOT NULL THEN PERFORM public.queue_engine_sweep(); END IF;
      EXIT;
    EXCEPTION WHEN deadlock_detected OR lock_not_available THEN
      IF attempt = 5 THEN RAISE; END IF;
      PERFORM pg_sleep(attempt * 0.5);
    END;
  END LOOP;
END $$;
GRANT USAGE ON SCHEMA public TO sham_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO sham_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO sham_app;

-- 12730: contractors/vendors portal tables only through the definer doors; the
-- blanket grant above must not reopen them (guarded: absent before 12730).
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['external_portal_members','external_portal_companies',
                           'external_portal_date_requests','external_portal_download_links',
                           'external_portal_audit'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, pmis_app', t);
    END IF;
  END LOOP;
END $$;

REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM sham_app, pmis_app;      -- 001: append-only
SELECT idm_revoke_app_writes('sham_app');                         -- 008: identity tables only through idm_*
SELECT idm_revoke_app_writes('pmis_app');
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON user_role_assignment_projects FROM sham_app, pmis_app;  -- 12312: assignment project scope only through idm_assign/idm_update_assignment (owner pmis_identity_owner)
REVOKE ALL ON local_credentials FROM sham_app, pmis_app;                    -- 009: password hashes only through auth_local_*
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON user_sessions FROM sham_app, pmis_app;  -- 013: created only by auth_session_create, never deleted
GRANT UPDATE (last_activity_at, stepup_at, current_screen, revoked_at, revoked_by, revoke_reason) ON user_sessions TO sham_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON departments, message_threads, message_participants, messages, announcements,
  announcement_targets, announcement_recipients, announcement_responses FROM sham_app, pmis_app;  -- 010: only through idm_*, msg_*, ann_*
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON message_attachments, message_links, message_versions, message_reads FROM sham_app, pmis_app;  -- 2100: only through msg_* functions
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON message_thread_prefs FROM sham_app, pmis_app;  -- 2110: only through msg_set_thread_pref
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON message_reactions FROM sham_app, pmis_app;  -- 8067: only through msg_react / msg_unreact
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON message_pins FROM sham_app, pmis_app;  -- 8069: only through msg_pin
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON link_previews FROM sham_app, pmis_app;  -- 8074: only through msg_link_preview_store
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON message_link_hides FROM sham_app, pmis_app;  -- 8074: only through msg_link_preview_hide
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON message_drafts FROM sham_app, pmis_app;  -- 8077: only through msg_draft_put
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON task_instances, workflow_steps, comments, task_level_actors, task_level_voters, comment_mentions FROM sham_app, pmis_app;  -- 014: the approval engine writes only through wf_* functions
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON comment_reactions FROM sham_app, pmis_app;  -- 0346: reactions are written only through comment_react / comment_unreact
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON task_checklist_items FROM sham_app, pmis_app;  -- 0887: checklist items are written only through task_checklist_add / task_checklist_set / task_checklist_remove
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON time_entries, timesheet_weeks FROM sham_app, pmis_app;  -- 1452: written only through time_entry_set / time_timer_start / time_timer_stop / time_week_submit / time_week_decide (read through the row-level policies)
REVOKE ALL ON company_score_history FROM sham_app, pmis_app;  -- 1181: frozen company scores are written only through admin_company_score_freeze / company_score_freeze_write and read through company_score_history_json
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON holidays, work_calendars, sla_rules, sla_rule_sets, sla_rule_set_items, permit_types FROM sham_app, pmis_app;  -- 0017: calendar and SLA configuration only through admin_save_holiday, admin_delete_holiday, admin_save_weekend_days and the admin_*_sla_rule_set functions (audited, with a reason)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON structure_proposals FROM sham_app, pmis_app;  -- 0560: written only through the admin_structure_proposal_* doors
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON site_hub_structure_review FROM sham_app, pmis_app;  -- 9911: the Site Hub structure review queue is written only by migration 9911 and the site_hub_structure_review_decide door, and read only through site_hub_structure_review_json (both doors granted to sham_app and pmis_app in 9911)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON site_gate_state FROM sham_app, pmis_app;  -- 0018: written only by calc_gate_watch (the calculation layer, owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON matrix_cells, matrix_cell_assignees, matrix_state FROM sham_app, pmis_app;  -- 0020: the Responsibility Matrix is written only through matrix_save (audited, with a reason, If-Match)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON wh_movements, wh_movement_lines, wh_movement_lots, warehouse_item_need_rules, warehouse_items, warehouse_serials, warehouse_site_qty, as_built_items FROM sham_app, pmis_app;  -- 0026, 0027: warehouse and As-Built items only through admin_save_* and wh_* / reg_* functions
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON notifications FROM sham_app, pmis_app;  -- 0031: rows are created only by the definer functions; the owner of a row changes only read_at and snoozed_until (RLS limits them to their own rows)
GRANT UPDATE (read_at, snoozed_until) ON notifications TO sham_app;
GRANT UPDATE (read_at, snoozed_until) ON notifications TO pmis_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON watches, status_updates FROM sham_app, pmis_app;  -- 0031: only through x_follow, x_unfollow, x_status_post and x_status_edit
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON template_definitions, template_versions, import_batches, import_batch_rows FROM sham_app, pmis_app;  -- 0037: templates, versions, batches and rows are written only by tpl_sync*, imp_stage_batch, imp_submit_batch and imp_decide_batch
REVOKE ALL ON user_totp, user_recovery_codes, auth_pending FROM sham_app, pmis_app;  -- 0033: encrypted TOTP secrets, recovery-code hashes and pending sign-ins only through auth_totp_*, auth_pending_* and idm_*_two_factor
REVOKE ALL ON auth_known_device, auth_device_challenge, auth_device_pass, auth_device_bypass FROM sham_app, pmis_app;  -- 0292: new-device email code, only through auth_device_* and admin_new_device_* functions
REVOKE ALL ON idempotency_keys FROM sham_app, pmis_app;  -- 1406: Idempotency-Key entries only through idem_begin, idem_get, idem_finish, idem_release and idem_sweep
REVOKE ALL ON kb_articles, kb_article_revisions, kb_article_files FROM sham_app, pmis_app;  -- 2730 (N-135): Knowledge Base pages only through kb_list, kb_get, kb_revisions, kb_save, kb_set_status, kb_file_attach, kb_file_detach and the kb_governance_* doors (2731)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON weight_sets, weight_activities, weight_items, progress_snapshots, site_snapshots FROM sham_app, pmis_app;  -- 0039: weights only through admin_save_weight_set / admin_publish_weight_set, snapshots only through dash_snapshot_take (never rewritten)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON document_types, document_type_placements, document_slots, document_files, document_type_versions, document_type_drafts, document_blank_forms, document_export_jobs, document_task_snapshots FROM sham_app, pmis_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON document_grid_views, document_site_overrides FROM sham_app, pmis_app;  -- 0097: the grid view and site overrides only through docs_grid_view_save and docs_site_override_set/revert  -- 0038: the Document Library, slots, files and zip jobs only through admin_save_document_type, admin_publish_document_type, doc_attach_file, doc_withdraw_file, doc_add_slot, doc_blank_form_attach, doc_job_* (audited)
REVOKE ALL ON document_task_snapshots FROM sham_app, pmis_app;  -- 0038: internal bookkeeping of the slot snapshot
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON audit_log, system_log FROM sham_app, pmis_app;  -- 0045: no log is written by sham_app; audit rows of the API go through log_audit_write, the System Log through log_system_write
REVOKE ALL ON audit_field_changes, audit_log_chain, security_log, security_log_chain, log_chain_heads, job_runs, deployments, security_alerts, security_alert_state FROM sham_app, pmis_app;  -- 0045: read only through log_*_read / sec_*_read (B4 scope, view_security_log); written only by the triggers, sec_log_write, job_run_*, sec_alert_* and log_deployment
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON pmo_report_runs FROM sham_app, pmis_app;  -- 9649: written only through pmo_report_run_*; read only through pmo_report_runs_json / pmo_report_run_get
REVOKE ALL ON report_role_depth, report_engine_reconciliation FROM sham_app, pmis_app;  -- 10140: read/written only through the report_visibility_* / report_role_depth_set definer doors
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON pmo_connectors FROM sham_app, pmis_app;  -- 9614: connector state only through pmo_connector_update_state / pmo_connectors_seed (definer, audited); the API reads through pmo_connectors_json
REVOKE UPDATE, DELETE, TRUNCATE ON pmo_wiring_checks FROM sham_app, pmis_app;  -- 9614: append-only verification journal; the API inserts a verify run and reads it back, never rewrites it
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
REVOKE ALL ON log_integrity_runs FROM sham_app, pmis_app;  -- 0055 (P9): the integrity runs only through log_integrity_start, _step, _finish, _set_anchor, _fail and log_integrity_runs_read. roles stays read-only for sham_app (capabilities only through idm_role_set_capabilities)
-- 12734: the 7 parallel outbox tables are views over automation_event_outbox
-- now; the blanket grant above covers views too, and 6 of them carry an
-- INSTEAD OF trigger into the one outbox, so revoke all 7 (guarded: before
-- 12734 they are tables and mail_outbox was already revoked by 0055). The
-- mail queue stays only through mail_send_to_user, mail_send_to_address,
-- mail_claim, mail_mark, mail_outbox_read, mail_stats, mail_test_enqueue,
-- mail_retry and mail_purge; the notice views only through their definer
-- functions. automation_event_outbox itself is revoked at 4297 below.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['mail_outbox','ai48_outbox','plc15_outbox',
                           'plc22_outbox','plc28_outbox','perf57_outbox',
                           'plc_governance_outbox'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, pmis_app', t);
    END IF;
  END LOOP;
END $$;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON snag_severities, snag_level_voters FROM sham_app, pmis_app;  -- 0056 (P6): the snag severity catalogue only through admin_save_snag_severities, the all-members votes of a snag's L2 only through qc_transition_snag; the documents and QC settings only through admin_save_documents_qc (audited)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON snag_severities, snag_level_voters FROM sham_app, pmis_app;  -- 0056 (P6): the snag severity catalogue only through admin_save_snag_severities, the all-members votes of a snag L2 only through qc_transition_snag; the documents and QC settings only through admin_save_documents_qc (audited)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON sla_e2e_bounds, sla_e2e_state FROM sham_app, pmis_app;  -- 5080 (D40): the three E2E-B bounds only through admin_save_sla_e2e_bounds (owner sham_definer)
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
REVOKE ALL ON daily_plans, daily_plan_rows FROM sham_app, pmis_app;
REVOKE ALL ON daily_plan_row_needs, pmo_requests, pmo_assignment_drafts, pmo_request_events, pmo_request_escalations FROM sham_app, pmis_app;  -- 12527: the PMO cycle only through dp_set_row_needs, dp_generate_requests, pmo_request_transition, pmo_requests_json, pmo_assignment_letter, pmo_requests_dashboard and the pmo_cycle.settings doors (owner pmis_definer, audited)  -- 0149 (W7): the Daily Plan only through daily_plan_json (read, region scope) and dp_save_row, dp_add_site, dp_remove_site, dp_lock, dp_unlock, dp_export_json and dp_tick (owner sham_definer, audited); the setting daily_plan.settings only through admin_set_daily_plan_settings (guarded key)  -- 0149 (W7): the Daily Plan only through daily_plan_json (read, region scope) and dp_save_row, dp_add_site, dp_remove_site, dp_lock, dp_unlock, dp_export_json and dp_tick (owner sham_definer, audited); the setting daily_plan.settings only through admin_set_daily_plan_settings (guarded key)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON nav_item_catalogue FROM sham_app, pmis_app;  -- 0081: the keys of the side menu (validation of nav.layout) are written only by migrations; the layout itself changes only through admin_set_nav_layout
REVOKE ALL ON admin_overrides FROM sham_app, pmis_app;  -- 0088: direct admin edits of a site and admin date overrides of a task, with their revert, only through site_admin_edit, task_override_create and admin_override_revert (owner sham_definer); read through task_overrides_json and site_admin_edits_json
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON status_transitions FROM sham_app, pmis_app;  -- 0098 (F1): written only by the step triggers and the backfill functions (owner: the table owner); read only
REVOKE ALL ON staff_registry, staff_registry_visibility_state, staff_registry_visibility_fields, staff_registry_visibility_entries FROM sham_app, pmis_app;  -- 0142: the staff registry (phone and email are personal data) and its field-visibility settings only through people_staff_card (visibility applied in the database), people_staff_visibility_get, people_save_staff_visibility, people_save_staff, people_staff_list, people_create_staff, people_set_staff_status and people_import_staff (owner sham_definer, audited); never read directly, so a hidden phone or email cannot leak
REVOKE ALL ON user_mfa_exemptions FROM sham_app, pmis_app;  -- 0143: the per-user MFA exemption only through idm_set_mfa_exempt (write) and idm_mfa_exemption_state / auth_mfa_required (read) (owner sham_identity_owner)
REVOKE ALL ON me_admin_requests FROM sham_app, pmis_app;  -- 0143: the requests of POST /me/notify-admins (and their cooldown) only through me_notify_admins (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON dlp_versions FROM sham_app, pmis_app;  -- 0145: DLP versions only through admin_publish_dlp (owner sham_definer); read through dlp_settings_json and dlp_months_at. The settings notifications.policy and tasks.idle_alert change only through admin_set_notification_policy and admin_set_idle_task_alert (guarded keys); the rows of a TPL-HOLIDAYS file only through admin_import_holidays
REVOKE ALL ON data_reset_marker, data_reset_requests, data_reset_request_files FROM sham_app, pmis_app;  -- 0146: the project data reset in Settings only through data_reset_state_json, data_reset_request_get and the admin_data_reset_* doors (owner sham_definer); the marker of a running reset only by data_reset_core (owner sham_reset_owner). The setting data_reset.settings changes only through admin_set_data_reset_settings (guarded key)
-- 0152: the selectable reset adds no table; the request's scope columns live on data_reset_requests (revoked above). sham_app executes data_reset_dry_run and the catalogue data_reset_parts / data_reset_project_parts / data_reset_closure only.
-- 0154: the backup choice of a request (require_backup) adds no table; the column lives on data_reset_requests (revoked above). sham_app has no right on data_reset_request_hash.
REVOKE ALL ON library_form_templates, library_generated_docs FROM sham_app, pmis_app;  -- 0151 (W5): the forms of Library > Forms only through lib_form_template_save / _approve / _retire, the generated documents only through lib_generate, lib_generated_attach and lib_generated_void, their file only through lib_generated_read (audited); doc_sequences.form_code keeps the 0053 rights (read only)
GRANT SELECT ON library_form_templates TO sham_app;  -- 0151: the forms are read by every session (row security: a signed-in session)
GRANT SELECT (id, template_id, number, site_id, region_id, task_id, doc_type_id, status, remarks, generated_by, generated_at, void_reason, voided_by, voided_at, project_ref, plan_item_ref, pmo_request_ref, responsible_ref, due_date) ON library_generated_docs TO sham_app;  -- 0151: the list columns only (region row security), never the file (html) nor the data; 9492 adds the PMO linkage list columns (project row security), written only through lib_pmo_linkage_set
-- 0162: no new table and no new right. local_credentials (reset_hash, reset_requested_at, reset_expires_at) stays unreadable and unwritable by sham_app: the reset link only through auth_pwreset_request, auth_pwreset_context and auth_pwreset_complete (owner sham_identity_owner).
-- 0163: no new table and no new right: roles.dashboard_tabs and roles.hide_messages_inbox are changed only through idm_role_set_dashboard_access (System Admin, step-up, audit); sham_app reads the result through app_dashboard_tabs and app_nav_hidden.
REVOKE ALL ON task_sla_choices FROM sham_app, pmis_app;  -- 0170: the explicit no-SLA choices only through admin_task_sla_none and sla_task_overview (owner sham_definer, audited)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON issue_task_map FROM sham_app, pmis_app;  -- 0171: the task -> issue category map only through admin_issue_task_map_save
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON document_texts FROM sham_app, pmis_app;  -- 0255: the file text only through document_text_put (owner sham_definer)

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON push_subscriptions FROM sham_app, pmis_app;  -- 0256: browsers are written only through the push_* functions
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON notification_user_prefs, notification_decisions FROM sham_app, pmis_app;  -- 0583: personal notification choices and decisions only through the notif_my_* functions (owner sham_definer)
REVOKE ALL ON rate_limit_events FROM sham_app, pmis_app;  -- 1380 (S-4): the rate-limit windows only through rl_hit, rl_fail_state, rl_fail_add, rl_reset and rl_sweep (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON wh_gate_log FROM sham_app, pmis_app;  -- 0851: the gate log is written only through wh_gate_log_add (owner sham_definer, audited)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON register_link_fills FROM sham_app, pmis_app;  -- 0772: the link fill rules are written only through admin_save_register_link_fills (version, reason, audit; owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON job_registry FROM sham_app, pmis_app;
REVOKE ALL ON loop_activation_tests FROM sham_app, pmis_app;  -- 99984: activation test evidence only through admin_test_loop_activation / loop_activation_json (owner pmis_definer, audited); RLS forced definer-only  -- 1097: the scheduler registry is written only through admin_save_job_registry (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON link_triggers, link_trigger_proposals FROM sham_app, pmis_app;  -- 0629: the link triggers and their proposals are written only through link_trigger_save and the trigger run functions (owner sham_definer, audited)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON scope_flags, scope_flag_state FROM sham_app, pmis_app;  -- 1093: the workflow scope flags and their version are written only through admin_save_scope_flags (owner sham_definer, audited, with a reason); read through scope_flags_json. SELECT stays (the blanket grant): the scenario_task_rules -> scope_flags foreign key needs it when sham_app writes the rules
REVOKE ALL ON settings_scoped FROM sham_app, pmis_app;  -- 9152: the scoped settings are read and written only through settings_resolve, settings_scoped_list, admin_save_scoped_setting and admin_delete_scoped_setting (owner sham_definer; each checks the System Admin right)
REVOKE ALL ON api_tokens FROM sham_app, pmis_app;  -- 0890: personal API tokens only through api_tokens_state, admin_set_api_tokens, api_token_list, api_token_create, api_token_revoke, api_token_lookup and api_token_used (owner sham_definer, audited); the setting security.api_tokens changes only through admin_set_api_tokens (guarded key)
REVOKE ALL ON inbound_sources, inbound_keys, inbound_requests FROM sham_app, pmis_app;  -- 4084: inbound sources, their keys and the request log only through admin_save_inbound_source / admin_inbound_add_key / admin_inbound_revoke_key / admin_inbound_archive and inbound_ingest / inbound_map_body / inbound_reject (owner sham_definer); the tables have no RLS, so the absence of any grant is the protection (RL-INV-08)
REVOKE ALL ON settings_registry FROM sham_app, pmis_app;  -- 9639: the settings catalogue is read and written only through settings_registry_json, settings_registry_completeness_json, admin_register_settings_key and admin_set_settings_registry_entry (owner pmis_definer; each checks the System Admin right)
REVOKE ALL ON inbound_proposals, inbound_files FROM sham_app, pmis_app;  -- 4085/4086: the staged changes and held files of an inbound source only through admin_inbound_proposals / admin_inbound_decide, admin_inbound_files / admin_inbound_file_data / admin_inbound_file_decide and inbound_ingest / inbound_store_file (owner pmis_definer, audited); RLS is forced with one definer-only policy, so the tables read as empty to the app role
REVOKE ALL ON pmo_programmes, pmo_programme_projects, pmo_project_dependencies, pmo_dependency_impacts, pmo_change_control_boards, pmo_ccb_members, pmo_change_requests, pmo_change_decisions, pmo_portfolio_change_log, pmo_monte_carlo_runs, pmo_monte_carlo_inputs, pmo_monte_carlo_results, pmo_portfolio_scenarios, pmo_scenario_projects, pmo_optimization_runs, pmo_capacity_heatmaps, pmo_resource_forecasts, pmo_ai_forecasts, pmo_ai_next_actions, pmo_ai_assist_calls, pmo_stakeholders, pmo_communication_plans, pmo_communication_items, pmo_audit_packages, pmo_audit_package_items, pmo_gate_evidence, pmo_roadmap_items, pmo_roadmap_scenarios, pmo_roadmap_moves, pmo_lessons, pmo_lesson_suggestions, pmo_portal_grants FROM sham_app, pmis_app;  -- 9690-9699: the PMO bundle J-4 tables only through the pmo_* definer functions (owner pmis_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON wiki_pages, wiki_page_versions, wiki_page_sites FROM sham_app, pmis_app;  -- 4250 / 8066: wiki pages, their versions and site links only through wiki_page_save / wiki_page_hide / wiki_page_verify and admin_set_wiki_pages (owner sham_definer, audited); RLS already denies pmis_app, so this is defence in depth. SELECT stays (the blanket grant): the page list reads wiki_pages directly
REVOKE ALL ON mail_account_secrets, mail_accounts, mail_messages, mail_message_attachments, mail_sync_log, mail_shared_inboxes, mail_shared_members, mail_shared_items FROM sham_app, pmis_app;  -- 2200: the Mail section only through the mail_* definer functions (mail_account_save, mail_secret_put/take, mail_messages_json, mail_message_one/mark, mail_attachment_bind, mail_sync_write, mail_shared_* - owner pmis_definer); 0 direct reads in apps/api
REVOKE ALL ON email_in_drafts FROM sham_app, pmis_app;  -- 0901: inbound mail drafts only through the email_in_* definer doors (email_in_receive, email_in_drafts, email_in_draft_review, admin_set_email_in; owner sham_definer); RLS has no policy, so the table reads as empty to the app role
REVOKE ALL ON approval_quorum_policies, approval_quorum_votes, vendor_sla_rules, vendor_sla_deductions, vendor_scorecards, document_version_reviews, document_review_stamps, incident_investigations, incident_capa_actions FROM sham_app, pmis_app;  -- 9120: GAP2-06..09 doors only through the advanced-ops definer functions (approval_quorum_vote, vendor_sla_rule_save, vendor_sla_assess, vendor_scorecard_generate, vendor_scorecards_json, document_review_compare, document_review_stamp, document_review_stamps_json, incident_investigation_save, incident_capa_save, incident_investigation_close, incident_safety_indicators_json; owner pmis_definer)
REVOKE ALL ON github_repos, github_links, github_events FROM sham_app, pmis_app;  -- 4263: GitHub inbound only through github_* definer functions

REVOKE INSERT, UPDATE, DELETE ON outbound_channels FROM sham_app, pmis_app;  -- 4038 (N-063): the messenger channels and their encrypted key are written only through admin_save_outbound_channel (and admin_set_outbound_to_recipient, 4039), owner sham_definer
REVOKE SELECT ON outbound_channels FROM sham_app, pmis_app;
GRANT SELECT (channel, enabled, provider, definition, sender, templates, max_attempts, backoff_minutes, version, updated_at, updated_by, to_recipient) ON outbound_channels TO sham_app;  -- 4038 (N-063): every column but secret_enc; the encrypted key is read only by outbound_claim_channels (owner sham_definer)
REVOKE ALL ON ext_integration_settings, scim_identities, esign_envelopes, sync_links, sync_events, releases, release_items, jira_sync_runs FROM sham_app, pmis_app;  -- 4296: external integrations/releases only through definer doors
REVOKE ALL ON m365_file_links, m365_file_events, m365_connection_tests, m365_decision_queue, m365_oauth_states, m365_sync_state FROM sham_app, pmis_app;  -- 99966: SharePoint/OneDrive files only through m365_* definer doors
REVOKE ALL ON ext_integration_kinds FROM sham_app, pmis_app;  -- 99999980: kinds table only through definer doors
                          'is_active', 'merged_into_site_id', 'merged_at', 'merged_by');  -- 0935/9342 (#3463): the merge state changes only through admin_merge_sites (owner pmis_definer)
  EXECUTE format('GRANT UPDATE (%s) ON sites TO pmis_app', cols);
REVOKE ALL ON import_batch_jobs FROM pmis_app;  -- 0074 / 0075: the background runs of a big batch (New sites, register, stream, Master apply) only through imp_async_start, imp_async_step, imp_async_chunk_tasks, imp_async_pending, imp_async_abandon and imp_batch_job_json (owner pmis_definer)
REVOKE ALL ON import_uploads FROM pmis_app;  -- 0083: the uploads staged in the background and their parsed rows only through imp_upload_start, imp_upload_step, imp_upload_pending, imp_upload_abandon, imp_upload_json, imp_uploads_running_json and mi_stage_start (owner pmis_definer)
REVOKE ALL ON mi_apply_jobs FROM pmis_app;  -- 0086: the Master import applies run in the background only through mi_apply_run, mi_apply_step, mi_apply_pending, mi_apply_abandon and mi_run_applying_json (owner pmis_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON workflow_definitions, stage_definitions, task_definitions, task_predecessors, phase_gate_rules FROM pmis_app;  -- 0090: the workflow definition changes only through the admin_wf_* doors (owner pmis_definer)
REVOKE ALL ON site_workflow_migrations FROM pmis_app;  -- 0090: the site migration log is written only through admin_wf_migrate_sites and read through wf_site_migrations_json
REVOKE ALL ON user_invitations FROM pmis_app;  -- 0091: invitations only through inv_elevated, inv_create, inv_resend, inv_revoke, inv_read, inv_peek and inv_accept (owner pmis_identity_owner)
-- 0092: no new right. mi_apply_jobs.approve_directly (above), import_batches.historical_direct_approve and task_instances.historical_direct_approved / historical_direct_batch_id / historical_direct_approved_at stay unwritable by pmis_app (0037 and 014 above); written only by mi_apply_run, hda_mark_batches and hda_approve_task (owner pmis_definer), guarded by hda_guard_batch and hda_guard_task.
-- 0093: no new right. register_records.historical_direct_approved / historical_direct_batch_id / historical_direct_approved_at stay unwritable by pmis_app (0019 above; the column rights are revoked in the migration too); mi_apply_jobs.load_registers / registers (above) are definer-only. Written only by mi_apply_run, hrg_stage_registers and hda_approve_record (owner pmis_definer), guarded by hda_guard_record. The one new door is mi_apply_run(uuid, integer, text, text, boolean, jsonb, jsonb), granted in the migration.
-- 0122: no new right. mi_apply_jobs.reapply stays unreadable and unwritable by pmis_app (mi_apply_jobs, above); import batches are discarded for a re-apply only by hrp_discard_open (owner pmis_definer, called by mi_apply_run); sites.overall_status keeps the column right of the other site columns and is now also written by site_status_refresh (owner pmis_definer, from calc_refresh_site).
-- 0124: no new right. The A5 rule (flag hub_terminal) is a row of scenario_task_rules, written only by migrations and admin_save_scenario_rules (above); A3 from the Acquisition sheet and the rules of the site type are applied only by hms_feed_acquisition, hms_feed_task, hms_apply_type_rules, the trigger on sites.site_type (hms_site_type_changed) and hms_catch_up (owner pmis_definer, nothing granted); sites.site_type keeps the column right of the other site columns (a change runs the trigger). The task flag stays guarded by hda_guard_task.
-- 0125: no new right. hrf_stage_marks (the staging of a historical load approved directly) is written only by mi_apply_run and read only by hrf_staging / hrf_override_ok (owner pmis_definer, nothing granted); the entry-holder override and the list leniency of the historical direct approval live in definer code (wf_require_actor, reg_require_actor, reg_save_record, reg_new_version, reg_list_value, imp_stage_task_row, imp_stage_register_row, hrf_note_batches).
REVOKE ALL ON hrf_stage_marks FROM pmis_app;  -- 0125
-- 0126: no new right. task_instances.historical_no_source / historical_no_source_at stay unwritable by pmis_app (014 above; the column rights are revoked in the migration too); the marks, the restore and the catch-up live only in hns_* (owner pmis_definer, nothing granted); the restore door stays admin_override_revert and the apply door mi_apply_run; admin_overrides keeps no right for pmis_app (0088 below).
REVOKE ALL ON hgd_marks FROM pmis_app;  -- 0128 / 0129: the transaction markers of the historical rules and of the quiet notices (hgd_marks) are written and read only by definer code (hgd_mark, hgd_unmark, hgd_marked); the blanket grant above must not reach them (row security without a policy already refused the rows)
-- 0129: no new right. task_instances.historical_manual_ms / historical_manual_ms_at / historical_manual_ms_inferred stay unwritable by pmis_app (014 above; the column rights are revoked in the migration too); the rule, the restore and the catch-up live only in hgd_settle_site, hmm_restore_task and hmm_catch_up (owner pmis_definer, nothing granted); the restore door stays admin_override_revert.
-- 0134: no new right and no new table. task_instances.no_microwave_na / no_microwave_na_at stay unwritable by pmis_app (014 above; the column rights are revoked in the migration too); site_gate_state (0018 above), admin_overrides (0088 below) and hgd_marks (above) keep no write right; the rules, the restore and the backfill live only in gmp_* / nmw_* (owner pmis_definer, nothing granted), run from calc_refresh_site (internal); the restore door stays admin_override_revert.
-- 0144: no new right and no new table. task_instances.master_na / master_na_at and import_batches.import_notes stay unwritable by pmis_app (014 and 0037 above; the column rights are revoked in the migration too); the setting imports.master_order_status_derived changes only through definer code (settings_guarded_keys); the rules, the restore and the wrapped staging functions live only in mina_* and imp_* (owner pmis_definer, nothing granted); the restore door stays admin_override_revert.
-- 0155: no new right on a table and no new table. import_batches.master_run_id stays unwritable by pmis_app (0037 above; the column rights are revoked in the migration too) and mi_apply_jobs.create_sites / create_batch_id / create_total / create_done stay unreadable and unwritable (mi_apply_jobs, above). The creation of the missing sites of a Master run lives only in mcs_* (owner pmis_definer, nothing granted except mcs_offer, the offer of the option) and site_create_apply (internal); the new door is mi_apply_run(uuid, integer, text, text, boolean, jsonb, jsonb, boolean), granted in the migration.
REVOKE ALL ON absences, task_cover_decisions FROM pmis_app;  -- 0140 (B12b): absence records and the lead decisions on tasks only through ops_save_absence, ops_delete_absence, ops_reassign_tasks and ops_act_on_behalf (audited), read only through rsn_visible_absences, rsn_alerts, rsn_eligible_users, rsn_holder_absent and rsn_open_task_counts (owner pmis_definer)
REVOKE ALL ON daily_plans, daily_plan_rows FROM pmis_app;  -- 0149 (W7): the Daily Plan only through daily_plan_json (read, region scope) and dp_save_row, dp_add_site, dp_remove_site, dp_lock, dp_unlock, dp_export_json and dp_tick (owner pmis_definer, audited); the setting daily_plan.settings only through admin_set_daily_plan_settings (guarded key)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON nav_item_catalogue FROM pmis_app;  -- 0081: the keys of the side menu (validation of nav.layout) are written only by migrations; the layout itself changes only through admin_set_nav_layout
REVOKE ALL ON admin_overrides FROM pmis_app;  -- 0088: direct admin edits of a site and admin date overrides of a task, with their revert, only through site_admin_edit, task_override_create and admin_override_revert (owner pmis_definer); read through task_overrides_json and site_admin_edits_json
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON status_transitions FROM pmis_app;  -- 0098 (F1): written only by the step triggers and the backfill functions (owner: the table owner); read only
REVOKE ALL ON staff_registry, staff_registry_visibility_state, staff_registry_visibility_fields, staff_registry_visibility_entries FROM pmis_app;  -- 0142: the staff registry (phone and email are personal data) and its field-visibility settings only through people_staff_card (visibility applied in the database), people_staff_visibility_get, people_save_staff_visibility and people_save_staff (owner pmis_definer, audited); never read directly, so a hidden phone or email cannot leak
REVOKE ALL ON user_mfa_exemptions FROM pmis_app;  -- 0143: the per-user MFA exemption only through idm_set_mfa_exempt (write) and idm_mfa_exemption_state / auth_mfa_required (read) (owner pmis_identity_owner)
REVOKE ALL ON me_admin_requests FROM pmis_app;  -- 0143: the requests of POST /me/notify-admins (and their cooldown) only through me_notify_admins (owner pmis_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON dlp_versions FROM pmis_app;  -- 0145: DLP versions only through admin_publish_dlp (owner pmis_definer); read through dlp_settings_json and dlp_months_at. The settings notifications.policy and tasks.idle_alert change only through admin_set_notification_policy and admin_set_idle_task_alert (guarded keys); the rows of a TPL-HOLIDAYS file only through admin_import_holidays
REVOKE ALL ON data_reset_marker, data_reset_requests, data_reset_request_files FROM pmis_app;  -- 0146: the project data reset in Settings only through data_reset_state_json, data_reset_request_get and the admin_data_reset_* doors (owner pmis_definer); the marker of a running reset only by data_reset_core (owner pmis_reset_owner). The setting data_reset.settings changes only through admin_set_data_reset_settings (guarded key)
-- 0152: the selectable reset adds no table; the request's scope columns live on data_reset_requests (revoked above). pmis_app executes data_reset_dry_run and the catalogue data_reset_parts / data_reset_project_parts / data_reset_closure only.
-- 0154: the backup choice of a request (require_backup) adds no table; the column lives on data_reset_requests (revoked above). pmis_app has no right on data_reset_request_hash.
REVOKE ALL ON library_form_templates, library_generated_docs FROM pmis_app;  -- 0151 (W5): the forms of Library > Forms only through lib_form_template_save / _approve / _retire, the generated documents only through lib_generate, lib_generated_attach and lib_generated_void, their file only through lib_generated_read (audited); doc_sequences.form_code keeps the 0053 rights (read only)
GRANT SELECT ON library_form_templates TO pmis_app;  -- 0151: the forms are read by every session (row security: a signed-in session)
GRANT SELECT (id, template_id, number, site_id, region_id, task_id, doc_type_id, status, remarks, generated_by, generated_at, void_reason, voided_by, voided_at) ON library_generated_docs TO pmis_app;  -- 0151: the list columns only (region row security), never the file (html) nor the data
-- 0162: no new table and no new right. local_credentials (reset_hash, reset_requested_at, reset_expires_at) stays unreadable and unwritable by pmis_app: the reset link only through auth_pwreset_request, auth_pwreset_context and auth_pwreset_complete (owner pmis_identity_owner).
-- 0163: no new table and no new right: roles.dashboard_tabs and roles.hide_messages_inbox are changed only through idm_role_set_dashboard_access (System Admin, step-up, audit); pmis_app reads the result through app_dashboard_tabs and app_nav_hidden.
REVOKE ALL ON task_sla_choices FROM pmis_app;  -- 0170: the explicit no-SLA choices only through admin_task_sla_none and sla_task_overview (owner pmis_definer, audited)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON issue_task_map FROM pmis_app;  -- 0171: the task -> issue category map only through admin_issue_task_map_save
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON document_texts FROM pmis_app;  -- 0255: the file text only through document_text_put (owner pmis_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON push_subscriptions FROM pmis_app;  -- 0256: browsers are written only through the push_* functions
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON notification_user_prefs, notification_decisions FROM pmis_app;  -- 0583: personal notification choices and decisions only through the notif_my_* functions (owner pmis_definer)
REVOKE ALL ON rate_limit_events FROM pmis_app;  -- 1380 (S-4): the rate-limit windows only through rl_hit, rl_fail_state, rl_fail_add, rl_reset and rl_sweep (owner pmis_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON wh_gate_log FROM pmis_app;  -- 0851: the gate log is written only through wh_gate_log_add (owner pmis_definer, audited)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON register_link_fills FROM pmis_app;  -- 0772: the link fill rules are written only through admin_save_register_link_fills (version, reason, audit; owner pmis_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON job_registry FROM pmis_app;  -- 1097: the scheduler registry is written only through admin_save_job_registry (owner pmis_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON link_triggers, link_trigger_proposals FROM pmis_app;  -- 0629: the link triggers and their proposals are written only through link_trigger_save and the trigger run functions (owner pmis_definer, audited)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON scope_flags, scope_flag_state FROM pmis_app;  -- 1093: the workflow scope flags and their version are written only through admin_save_scope_flags (owner pmis_definer, audited, with a reason); read through scope_flags_json. SELECT stays (the blanket grant): the scenario_task_rules -> scope_flags foreign key needs it when pmis_app writes the rules
REVOKE ALL ON settings_scoped FROM pmis_app;  -- 9152: the scoped settings are read and written only through settings_resolve, settings_scoped_list, admin_save_scoped_setting and admin_delete_scoped_setting (owner pmis_definer; each checks the System Admin right)
REVOKE ALL ON api_tokens FROM pmis_app;  -- 0890: personal API tokens only through api_tokens_state, admin_set_api_tokens, api_token_list, api_token_create, api_token_revoke, api_token_lookup and api_token_used (owner pmis_definer, audited); the setting security.api_tokens changes only through admin_set_api_tokens (guarded key)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON attendance_entries, attendance_adjustments FROM pmis_app;  -- 4905: punches and their adjustments are written only through the attendance doors (owner pmis_definer, audited) and the reset; the app role only reads them (0 direct writes in apps/api/src)
REVOKE ALL ON inbound_sources, inbound_keys, inbound_requests FROM pmis_app;  -- 4084: inbound sources, their keys and the request log only through admin_save_inbound_source / admin_inbound_add_key / admin_inbound_revoke_key / admin_inbound_archive and inbound_ingest / inbound_map_body / inbound_reject (owner pmis_definer); the tables have no RLS, so the absence of any grant is the protection (RL-INV-08)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON wiki_pages, wiki_page_versions, wiki_page_sites FROM pmis_app;  -- 4250 / 8066: wiki pages, their versions and site links only through wiki_page_save / wiki_page_hide / wiki_page_verify and admin_set_wiki_pages (owner pmis_definer, audited); RLS already denies pmis_app, so this is defence in depth. SELECT stays (the blanket grant): the page list reads wiki_pages directly
REVOKE ALL ON mail_account_secrets, mail_accounts, mail_messages, mail_message_attachments, mail_sync_log, mail_shared_inboxes, mail_shared_members, mail_shared_items FROM pmis_app;  -- 2200: the Mail section only through the mail_* definer functions (mail_account_save, mail_secret_put/take, mail_messages_json, mail_message_one/mark, mail_attachment_bind, mail_sync_write, mail_shared_* - owner pmis_definer); 0 direct reads in apps/api
REVOKE ALL ON approval_quorum_policies, approval_quorum_votes, vendor_sla_rules, vendor_sla_deductions, vendor_scorecards, document_version_reviews, document_review_stamps, incident_investigations, incident_capa_actions FROM pmis_app;  -- 9120: GAP2-06..09 doors only through the advanced-ops definer functions (approval_quorum_vote, vendor_sla_rule_save, vendor_sla_assess, vendor_scorecard_generate, vendor_scorecards_json, document_review_compare, document_review_stamp, document_review_stamps_json, incident_investigation_save, incident_capa_save, incident_investigation_close, incident_safety_indicators_json; owner pmis_definer)
-- G15 (RL-INV-05/06, Ahmed's release 2026-12-07): the remaining direct-write tables move behind their definer doors. Class A (no RLS: the
-- write grant was live) is the first 8 lines; class B (RLS already denies sham_app, so the grant was dead weight; defence in depth against a
-- future policy mistake) is the rest. SELECT stays (the blanket grant). The RL-INV-05 allowlist (19 names) is unchanged. Every door named
-- below is SECURITY DEFINER (checked in its migration), so a REVOKE from sham_app removes no used path (0 direct writes in apps/api/src).
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON auth_passkey, auth_passkey_challenge FROM sham_app, pmis_app;  -- 293: passkeys and their challenges only through passkey_add, passkey_revoke, admin_passkey_revoke, auth_passkey_used and auth_passkey_challenge_create / auth_passkey_challenge_take (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON guest_accounts FROM sham_app, pmis_app;  -- 872: guest accounts only through admin_create_guest / admin_end_guest / admin_extend_guest (owner sham_definer)
-- 612 / 5066 / 860: outbound targets and deliveries only through their definer doors.
-- ARC-08/#4505: outbound_deliveries may be dropped by a later carrier; skip absent
-- tables with to_regclass so app_grants never stops mid-file on a dropped table.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON outbound_destinations, outbound_deliveries FROM sham_app, pmis_app;  -- 612 / 5066 / 860: outbound targets and deliveries only through their definer doors
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['outbound_destinations', 'outbound_deliveries'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.%I FROM sham_app, pmis_app', t);
    END IF;
  END LOOP;
END $$;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON alert_rules, alert_rule_fires, alert_rule_runs FROM sham_app, pmis_app;  -- 341 / 613: alert and automation rules, fires and run history only through admin_alert_rule_save, alert_rule_notify, alert_auto_snag and alert_rules_runs_record (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON automation_flows, automation_flow_fires, automation_event_outbox FROM sham_app, pmis_app;  -- 4297: only through the automation rule doors (security definer)
REVOKE ALL ON automation_silent_alerts FROM sham_app, pmis_app;  -- 99962/99963: silent-failure alert state only through silent_failure_scan / automation_silent_alerts_json (owner pmis_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON governance_automation_runs FROM sham_app, pmis_app;  -- 10930: only through governance automation doors (security definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON entity_locks, entity_column_locks FROM sham_app, pmis_app;  -- 564: edit and column locks only through ent_lock_set / ent_column_lock_set and the register mirror lock_mirror_register_record (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON register_record_locks, register_column_locks FROM sham_app, pmis_app;  -- 103: register edit locks only through the register lock doors (owner sham_definer); SELECT stays (read-only, rls-allowlist). Closes the last two table: findings of the db-grants baseline (isolated-test item 8).
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON register_links, register_table_links FROM sham_app, pmis_app;  -- 409 / 712 / 1088 / 1089: link declarations only through admin_register_link_catalogue_save, register_table_links_def and table_link_options (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON company_score_adjustments, company_score_config, company_score_custom FROM sham_app, pmis_app;  -- 878 / 1180: the company score only through company_score_set_adjustment, admin_set_company_score_config and admin_set_company_score_custom (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON ui_assets, workflow_version_archive FROM sham_app, pmis_app;  -- 242 / 574: workspace assets and archived workflow versions only through admin_put_ui_asset / admin_set_ui_asset_display / admin_set_ui_asset_enabled and admin_wf_delete_version / admin_wf_restore_version (owner sham_definer)

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON access_requests, calendar_feed_tokens, dashboard_share_links FROM sham_app, pmis_app;  -- 873 / 599 / 560: access requests, calendar feed tokens and share links only through me_request_access / access_request_decide, calendar_feed_set / calendar_feed_revoke / calendar_feed_events and dashboard_share_create / dashboard_share_resolve / dashboard_share_revoke (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON company_contacts, company_document_types, company_documents, company_onboarding, company_onboarding_items FROM sham_app, pmis_app;  -- 744 / 745: company master data and onboarding only through company_contact_save, company_document_save, admin_save_company_doc_types, admin_save_company_onboarding_items and company_onboarding_apply (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON dash_user_layouts, dash_user_templates, home_view_pins, user_default_views, user_labels, user_label_links, user_record_templates FROM sham_app, pmis_app;  -- 716 / 343 / 654 / 739 / 740: personal settings only through dash_my_layout_save / dash_my_layout_reset / dash_my_template_save / dash_my_template_delete / dash_my_template_apply, home_pin_view / home_unpin_view, default_view_set / default_view_clear, label_save / label_archive / label_assign and record_tpl_save / record_tpl_archive (all SECURITY DEFINER, checked)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON data_reset_archives, entity_aliases, intake_staged, register_header_aliases, site_weather FROM sham_app, pmis_app;  -- 370 / 930 / 1629 / 1621 / 2770: only through admin_data_reset_archive_*, imp_entity_alias_save, intake_stage / intake_decide, imp_header_alias_save and weather_store / weather_due_json (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON field_form_submissions, field_form_photos, field_form_qc_points, intake_forms, intake_submissions FROM sham_app, pmis_app;  -- 0730 / field forms: written only through intake_form_save / intake_form_delete / intake_submission_log / field_form_submit (owner sham_definer); RL-INV-05
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON media_geo, plan_freezes, plan_freeze_rows, record_edit_presence FROM sham_app, pmis_app;  -- 476 / 620 / 344: only through media_geo_put, plan_freeze_create / plan_freeze_hide and edit_presence_ping / edit_presence_stop (all SECURITY DEFINER, checked)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON warehouse_item_suppliers, warehouse_reorder_limits, wh_rma FROM sham_app, pmis_app;  -- 1541 / 412 / 1517: only through admin_save_item_supplier, admin_save_reorder_limit and wh_rma_create / wh_rma_set_status (owner sham_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON gate_passed_events FROM sham_app, pmis_app;  -- 8108 / 9156: stored gate-passed events are written only by gate_passed_scan (owner sham_definer); reads stay row-scoped to the site's region (RLS)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON connect_meetings FROM sham_app, pmis_app;  -- 2120: only through the meeting_* doors
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON connect_meeting_participants FROM sham_app, pmis_app;  -- 2120: only through the meeting_* doors
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON connect_meeting_decisions FROM sham_app, pmis_app;  -- 2120: only through the meeting_* doors
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON user_presence FROM sham_app, pmis_app;  -- 2120: only through presence_set
REVOKE ALL ON attendance_entries, attendance_adjustments FROM sham_app, pmis_app;  -- 9417: the attendance tables are reached only through their definer doors
REVOKE ALL ON marketplace_releases, marketplace_requests FROM sham_app, pmis_app;  -- 9401/9402: only through the marketplace doors
REVOKE ALL ON report_folders, report_tags, report_folder_assignments, report_tag_links FROM sham_app, pmis_app;  -- 10260: report library folders and tags only through the report_* definer doors
REVOKE ALL ON report_templates, report_template_versions, report_template_uses, report_template_defaults FROM sham_app, pmis_app;  -- 10261: report definition templates only through the report_template_* definer doors
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON bi_tombstones FROM sham_app, pmis_app;  -- 1842: the BI feed tombstones are written only through bi_tombstone_record (job bi_feed, owner pmis_definer); the app role only reads them
REVOKE ALL ON ai_provider, ai_calls FROM sham_app, pmis_app;  -- 1661: the AI foundation tables are reached only through its SECURITY DEFINER functions (admin_set_ai_config / admin_set_ai_key / ai_call_begin / ai_call_finish, owner pmis_definer)
REVOKE ALL ON ai_ask_sessions, ai_ask_turns FROM sham_app, pmis_app;  -- 9734: ask sessions only through the ai_ask_session_* / ai_ask_turn_append / ai_ask_memory_tick definer doors (owner pmis_definer); RLS forced with a definer-only policy, so the app role holds nothing on the tables
REVOKE ALL ON ai_ask_sessions, ai_ask_turns FROM sham_app, pmis_app;  -- 9734: ask sessions only through the ai_ask_session_* / ai_ask_turn_append / ai_ask_memory_tick definer doors (owner pmis_definer); RLS forced with a definer-only policy, so the app role holds nothing on the tables
REVOKE ALL ON ai_saved_answers FROM sham_app, pmis_app;  -- 9589: saved AI answers only through ai_answer_save / ai_answer_list / ai_answer_get / ai_answer_delete
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON media_annotations, annotation_rounds FROM sham_app, pmis_app;  -- 4266: pins and approval rounds are written only through media_annotation_add / _decide / _resolve / _link_task (owner pmis_definer); reads stay row-scoped
REVOKE ALL ON legal_holds FROM sham_app, pmis_app;  -- 1370: legal holds only through legal_hold_place, legal_hold_release and legal_holds_list (owner pmis_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON audit_log_archive FROM sham_app, pmis_app;  -- 1844: append-only archive, written only by log_purge_audit_log (signed log_purge job); reads through audit_archive_read (System Admin, audited)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON ai_provider, ai_calls FROM sham_app, pmis_app;  -- 1661: only through admin_set_ai_config / admin_set_ai_key / ai_call_begin / ai_call_finish (owner pmis_definer); the app role only reads ai_state
DO $$ BEGIN IF to_regclass('public.ai_semantic_chunks') IS NOT NULL AND to_regclass('public.ai_semantic_state') IS NOT NULL THEN EXECUTE 'REVOKE ALL ON ai_semantic_chunks, ai_semantic_state FROM sham_app, pmis_app'; END IF; END $$;  -- 9735: guarded so grants still apply when the pgvector index tables are absent; the semantic index only through the ai_semantic_* definer doors (owner pmis_definer)
DO $$ BEGIN IF to_regclass('public.ai_visual_inspections') IS NOT NULL THEN EXECUTE 'REVOKE ALL ON ai_visual_inspections FROM sham_app, pmis_app'; END IF; END $$;  -- 12234 (ISDP-09): visual-inspection drafts only through the ai_visual_* definer doors (owner pmis_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON ai_write_keys, ai_write_requests FROM sham_app, pmis_app;  -- 2020: only through the ai_write_* doors (owner pmis_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON client_error_reports, client_error_alerts FROM sham_app, pmis_app;  -- 9113: client error reports and alerts only through client_error_report and the settings and reset doors (owner pmis_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON api_perf_samples, api_perf_alerts FROM sham_app, pmis_app;  -- 9612: API perf samples and aggregated alerts only through the perf doors (owner pmis_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON external_channel_invites FROM sham_app, pmis_app;  -- 8078: only through the msg_external_* doors
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON ask_threads, ask_messages FROM sham_app, pmis_app;  -- 8080: only through the ask_* doors
REVOKE ALL ON ask_saved_chats, ask_chat_shares FROM sham_app, pmis_app;  -- 3240/11986: only through the ask_* saved-chat doors (owner pmis_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON message_reports, connect_ediscovery_exports, connect_dlp_events, connect_meeting_artifacts, connect_meeting_action_items, connect_thread_contexts, connect_e2e_keys FROM sham_app, pmis_app;  -- 8082: only through the connect-advanced doors
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON connect_moderation_actions FROM sham_app, pmis_app;  -- 8083: only through the connect-advanced doors
-- branch narrowing (kept from the branch on top of main, P-M1 dual form)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON entity_kinds, link_types, record_links, file_sources FROM sham_app, pmis_app;  -- 0921-0923: writes only through the definer doors (owner pmis_definer); SELECT stays for the invoker readers (entity_ref, record_links_of, files_of run as the caller) under row-level security: the catalogues are global, a record_links row shows only when both ends are readable
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON attendance_entries, attendance_adjustments FROM sham_app, pmis_app;  -- 9416: punches and adjustments are written only through attendance_clock_in / attendance_clock_out / attendance_approvals / attendance_decide / attendance_adjust (owner pmis_definer) ; reads stay row-scoped

-- branch narrowing (kept from the branch on top of main, P-M1 dual form)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON register_records, register_steps, register_level_actors, register_level_voters, register_definitions, register_fields, register_sections, register_task_sources FROM sham_app, pmis_app; -- 0019: register records and their approved projections only through reg_* functions
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON connect_mobile_devices, connect_mobile_sync_actions FROM sham_app, pmis_app; -- 9732: Connect Mobile devices and the sync ledger only through the mobile_* definer doors; SELECT stays (RLS own rows)
REVOKE ALL ON connect_mobile_push_secrets FROM sham_app, pmis_app; -- 9732: the sealed APNs/FCM provider keys only through mobile_push_key_set / mobile_push_keys_state / mobile_push_secrets_for_sender (owner pmis_definer)
REVOKE ALL ON connect_mobile_signing_secret FROM sham_app, pmis_app; -- 9732: the sealed mobile signing secret only through mobile_signing_key_store / mobile_signing_key_state / mobile_signing_key_sealed (owner pmis_definer)
REVOKE ALL ON connect_mobile_build_tokens FROM sham_app, pmis_app; -- 9985: one-time build tokens only through the mobile_build_token_* / mobile_build_inventory definer doors (owner pmis_definer, RLS forced)
REVOKE ALL ON connect_mobile_build_files FROM sham_app, pmis_app; -- 9985: registered build files only through the mobile_build_release_register / mobile_build_file_for_download definer doors (owner pmis_definer, RLS forced)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON change_requests, as_built_type_sources FROM sham_app, pmis_app; -- 0062: the typed projections of Change Control, RF & Design, Acquisition, Readiness & Handover and As-Built are written only by the approval feeds (p4a_feed_*, owner pmis_definer); the item-type sources of As-Built are configuration
REVOKE ALL ON approval_stage_defs, approval_decisions FROM sham_app, pmis_app; -- 9920: the approval engine tables are reached only through its definer doors (owner pmis_definer)
REVOKE ALL ON pmo_risk_responses, pmo_risk_exposure_snapshots, pmo_risk_appetite, pmo_risk_reserves, pmo_risk_reserve_draws, plc_risk_links, plc_risk_exceptions, plc_risk_events, pmo_control_tower_exceptions FROM sham_app, pmis_app;  -- 9794/9924/11721: PMO cross-project risk, PLC risk links/exceptions/events and control-tower exceptions only through the pmo_risk_*/plc_risk_*/pmo_control_tower_* definer doors (owner pmis_definer); RLS on the PLC/control-tower tables is region/actor-scoped as a second barrier
REVOKE ALL ON pmo_baseline_costs, pmo_baseline_cost_matches, pmo_financial_periods, pmo_person_rates, pmo_scenarios, pmo_scenario_refs, pmo_evm_control_accounts, pmo_evm_periods FROM sham_app, pmis_app;  -- 9680-9686/9923: PMO baseline and EVM only through the pmo_baseline_*/pmo_evm_* definer doors (owner pmis_definer)
REVOKE ALL ON pmo_wbs_nodes, pmo_wbs_dependencies, pmo_schedule_runs, pmo_structure_nodes, pmo_wbs_raci, pmo_control_accounts FROM sham_app, pmis_app;  -- 9648/9921: PMO WBS only through the pmo_wbs_* definer doors (owner pmis_definer)
REVOKE ALL ON launch_waves, launch_wave_sites, material_readiness, plan_scenarios FROM sham_app, pmis_app;  -- 10946: launch/scenario pack only through the launch_scenario_* definer doors (owner pmis_definer)

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON search_corpora, search_index_entries, score_profiles, score_factors, score_history, contract_schemas, contract_schema_versions, label_catalogue, label_drafts, attachment_profiles, attachments, attachment_downloads FROM sham_app, pmis_app;  -- 9930-9934, 10970: engine package H tables only through the engine definer doors; SELECT stays (RLS)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON projects, project_members FROM sham_app, pmis_app;  -- 2640 / 7226 / 9183 / 12083: projects and their membership are written only by the seed path, the migration role and the plc22_initiation_decide definer door (pmis_definer SELECT+INSERT on project_members, granted in 12083); reads are row-scoped to the member
REVOKE ALL ON pmo_portfolios, pmo_portfolio_projects, pmo_portfolio_members, pmo_strategies, pmo_strategy_goals, pmo_rebalance_runs, pmo_rebalance_items, pmo_terminations, pmo_termination_steps, pmo_metric_definitions, pmo_metric_values, pmo_metric_inputs, pmo_benefit_goal_links FROM sham_app, pmis_app;  -- 9643-9646: the PMO foundation tables only through the pmo_* definer functions (owner pmis_definer)
DO $$ BEGIN
  -- 9643: the portfolio-site view is a view, so the blanket grant on all tables would reach it on every deploy; it is read only through the pmo_* definer functions.
  EXECUTE 'REVOKE ALL ON public.pmo_portfolio_sites FROM sham_app, pmis_app';
  EXECUTE 'REVOKE ALL ON public.pmo_project_membership FROM sham_app, pmis_app';
  -- 9343/9643: project_portfolios / project_portfolio_projects are adapter views over pmo_portfolios; written only through the definer doors.
  EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.project_portfolios, public.project_portfolio_projects FROM sham_app, pmis_app';
END $$;
REVOKE ALL ON pmo_business_cases FROM sham_app, pmis_app;  -- 11624: business case register only through the pmo_business_case_* / admin_set_pmo_business_case_settings definer doors (owner pmis_definer)
REVOKE ALL ON pmo_ai_drafts FROM sham_app, pmis_app;  -- 11624: AI drafts only through the pmo_ai_draft_* definer doors (owner pmis_definer)
REVOKE ALL ON pmo_allocations, pmo_allocation_simulations, pmo_allocation_simulation_items, pmo_workforce_plan FROM sham_app, pmis_app;  -- 9669: PMO allocation only through the pmo_alloc_* definer doors (owner pmis_definer)
REVOKE ALL ON pmo_funding_sources, pmo_funding_disbursements, pmo_fx_rates, pmo_budget_cost_class, pmo_ledger_entries, pmo_ledger_matches FROM sham_app, pmis_app;  -- 9613: PMO finance only through the pmo_finance_* definer doors (owner pmis_definer)
REVOKE ALL ON pmo_demands, pmo_demand_scores, pmo_funding_scenarios FROM sham_app, pmis_app;  -- 9612: PMO demand intake, scoring and funding scenarios only through the pmo_demand_* / pmo_funding_* definer doors (owner pmis_definer)
REVOKE ALL ON voice_notes FROM sham_app, pmis_app;  -- 2520: voice notes are read and written only through voice_add, voice_list, voice_get and the other voice_* functions (owner pmis_definer)
REVOKE ALL ON ai_governance_reviews FROM PUBLIC;  -- 9661: the review table belongs to the definer; the explicit grants below restore exactly what the migration grants
GRANT SELECT, INSERT, UPDATE ON ai_governance_reviews TO pmis_definer;
GRANT SELECT, UPDATE ON ai_governance_reviews TO pmis_reset_owner;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON ai_governance_reviews FROM sham_app, pmis_app;  -- 9661: one row per monthly governance review, written only through governance_review_mark (owner pmis_definer); the app roles read the reviews through the ai_write_* doors
REVOKE ALL ON pmo_stage_gate_definitions, pmo_stage_gate_decisions, pmo_maturity_levels, pmo_maturity_assessments, pmo_gate_assurance, pmo_decision_register FROM sham_app, pmis_app;  -- 9795: PMO stage gates only through the stage-gate definer doors (owner pmis_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON pmo_demand_projects, pmo_demand_project_queue, pmo_gate_decision_deliveries, pmo_gate_execution_queue, pmo_ticks, pmo_tick_runs, pmo_settlements, pmo_reconciliation_runs, pmo_gate_due_dates FROM sham_app, pmis_app;  -- 9670-9677: PMO path tables are written only through the pmo_* / admin_save_pmo_path_settings definer functions (owner pmis_definer)
REVOKE ALL ON pmo_contracts, pmo_contract_amendments, pmo_contract_events FROM sham_app, pmis_app;  -- 9636: reset the blanket grant; the contract service then gets back exactly its direct access under RLS
GRANT SELECT, INSERT, UPDATE, DELETE ON pmo_contracts, pmo_contract_amendments TO sham_app;  -- 9636: contract service direct access (RLS policies pmo_contracts_app / pmo_contract_amendments_app)
GRANT SELECT, INSERT ON pmo_contract_events TO sham_app;  -- 9636: contract lifecycle history is append-only for the app role
REVOKE ALL ON construction_delay_recovery, construction_claims, construction_eot_notices, construction_hse_events, construction_final_accounts FROM sham_app, pmis_app;  -- 9927: construction pack only through the construction definer doors (owner pmis_definer)
REVOKE ALL ON site_esg_assessments, asset_lifecycle FROM sham_app, pmis_app;
REVOKE ALL ON asset_events, om_pm_plans, asset_meter_readings, asset_disposal_requests FROM sham_app, pmis_app;  -- 999611: asset register history, PM plans, meter readings and disposal only through the assets definer doors (owner sham_definer)  -- 10948: site ESG / asset lifecycle only through the site-esg-asset definer doors (owner pmis_definer)

DO $$
DECLARE t text;
BEGIN
  -- 12082/12083: PLC creation and initiation tables only through the
  -- plc22_* definer doors (owner pmis_definer); no direct app access.
  FOREACH t IN ARRAY ARRAY['plc22_settings','plc22_settings_history','plc22_records',
    'plc22_events','plc22_outbox','plc22_initiation_packages',
    'plc22_initiation_assignments','plc22_steering_committees',
    'plc22_steering_members','plc22_steering_meetings','plc22_steering_attendance',
    'plc22_steering_votes','plc22_initiation_decisions','plc22_initiation_ai_drafts']
  LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, pmis_app', t);
    END IF;
  END LOOP;
END $$;
-- 12083: explicit function grants for the plc22 initiation AI draft door (not left on the
-- PostgreSQL PUBLIC default); the caller check inside the body (plc22_initiation_actor) is the gate.
REVOKE ALL ON FUNCTION public.plc22_initiation_ai_draft_save(uuid, jsonb, jsonb, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.plc22_initiation_ai_draft_save(uuid, jsonb, jsonb, integer, text) TO pmis_definer, pmis_app;
REVOKE ALL ON initiation_ai_drafts FROM sham_app, pmis_app;  -- 12222: initiation AI drafts only through the initiation_draft_* definer doors (owner pmis_definer)
REVOKE ALL ON pmo_delegation_limits, pmo_tolerances, pmo_investment_appraisals, pmo_status_reports FROM sham_app, pmis_app;  -- 9690-9699/9922: PMO features only through the pmo_* definer doors (owner pmis_definer)
REVOKE ALL ON initiation_ai_drafts FROM sham_app, pmis_app;  -- 12223: initiation AI drafts only through the initiation_draft_* definer doors (owner pmis_definer)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON report_source_stats, report_certifications, report_certification_log, report_lineage_snapshots FROM sham_app, pmis_app;  -- 10321: source index governance only through the report_* definer doors; SELECT stays (RLS)
REVOKE ALL ON report_definition_versions, report_definition_version_log, report_source_quality_history FROM sham_app, pmis_app;  -- 11711: report governance door tables only through the report_version_* / report_quality_* definer doors
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON portfolios, portfolio_sites, portfolio_status_updates FROM sham_app, pmis_app;  -- 4253: written only through the portfolio_* doors; reads stay row-scoped
REVOKE ALL ON message_task_proposals FROM sham_app, pmis_app;  -- 2895: the task proposals of a message thread only through the msg_task_* doors (owner pmis_definer)
REVOKE ALL ON steering_proposal_links FROM sham_app, pmis_app;  -- 9919: the orphan-proposal mirror ledger only through the steering mirror trigger/doors (owner pmis_definer); no direct app read
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON absence_delegations FROM sham_app, pmis_app;  -- 9919: absence delegation links written only by the absence trigger/tick (owner pmis_definer); SELECT stays for the absence list under its read policy

REVOKE ALL ON installation, installer_runs, installation_licenses, installation_setup_steps, installation_backups, installation_restores, installation_audit_exports, installation_audit_seals, support_sla_policies, support_cases, support_case_events FROM sham_app, pmis_app;  -- 9960-9965: sales-readiness tables only through the installer_*/license_*/setup_*/backup_*/audit_*/support_* definer doors; no direct read (signed_payload and key fingerprints never leave through a table scan)
REVOKE ALL ON vendor_support_contracts, diagnostics_packages, offline_packages FROM sham_app, pmis_app;  -- 9966/9967: vendor support, diagnostics and signed offline packages only through the sales_entitlements_* definer doors
REVOKE ALL ON protection_events FROM sham_app, pmis_app;  -- 9968: the protection rejection/tamper log only through protection_record_event / protection_status_json
REVOKE ALL ON rollout_plans, rollout_plan_lines, rollout_plan_events, rollout_setting_overrides FROM sham_app, pmis_app; -- 9799: ISDP-01 rollout plan only through the rollout_* definer doors (owner pmis_definer)
REVOKE ALL ON slack_workspaces, slack_user_links, slack_created_records FROM sham_app, pmis_app;  -- 4268: Slack secrets/links only through slack_* definer functions
REVOKE ALL ON goals, goal_key_results, goal_links, record_pages FROM sham_app, pmis_app;  -- 4245: goals, their key results and links, and record pages only through the goal_* / record_page definer functions (owner pmis_definer)
REVOKE ALL ON jira_issues FROM sham_app, pmis_app;  -- 7230: the mirrored Jira issues are read and written only through the jira_* definer functions
REVOKE EXECUTE ON FUNCTION issues_weekly_trend(integer[], integer), wh_stock_summary(date, date, integer[]), job_enabled(text), qc_geofence_calc(uuid, numeric, numeric) FROM PUBLIC;  -- 9506: explicit, not left on the PostgreSQL default; the door rule in the bodies is the gate
GRANT EXECUTE ON FUNCTION issues_weekly_trend(integer[], integer), wh_stock_summary(date, date, integer[]), job_enabled(text), qc_geofence_calc(uuid, numeric, numeric) TO sham_app;  -- 9506: sham_app only (pmis_app rights flow to it through the 8853 membership)

-- 9998: the context signing key is the migration/installer session's alone. Re-tightened on every deployment so a
-- later blanket grant cannot hand app_ctx_key_install / app_ctx_key_purge back to the application role.
DO $$ BEGIN
  IF to_regprocedure('public.app_ctx_key_install(text,interval)') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.app_ctx_key_install(text, interval) FROM PUBLIC, sham_app, pmis_app;
  END IF;
  IF to_regprocedure('public.app_ctx_key_purge(interval)') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.app_ctx_key_purge(interval) FROM PUBLIC, sham_app, pmis_app;
  END IF;
END $$;

-- 9998 reader doors, re-tightened on every deployment: the 110 suspected reader SECURITY DEFINER functions
-- (46 user / 23 producer / 41 signed, classified in db/sql/9998_definer_doors_strix.sql) keep their door even
-- if a later migration redefines one without it. app_grants.sql runs after every `migrate deploy`, so this
-- block re-patches any reader body that lost the door (in place, on its stored text), revokes EXECUTE from
-- PUBLIC on every reader overload and drops pg_temp from its search_path. outbound_event_kinds stays the one
-- documented exception (IMMUTABLE constant, no table read): PUBLIC only, the application roles keep EXECUTE.
-- The guard helper is created only when 9998 has not created it yet; it is not SECURITY DEFINER and grants
-- nothing. Idempotent: a reader already carrying the door keeps its body.
DO $reader_guard$ BEGIN
  IF to_regprocedure('public.definer_door_guard(text,text)') IS NULL THEN
    EXECUTE $guard$
      CREATE FUNCTION public.definer_door_guard(p_kind text, p_name text) RETURNS void
      LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $body$
      BEGIN
        -- door rule (9998, tighten only): see the tier doors in the patch below.
        IF p_kind = 'user' THEN
          IF public.app_actor() IS NULL AND NOT public.app_ctx_legacy()
             AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
            RAISE EXCEPTION '%: sign in or job context required', p_name USING ERRCODE = 'insufficient_privilege';
          END IF;
        ELSIF p_kind IN ('signed', 'internal', 'producer') THEN
          IF public.app_ctx() IS NULL AND NOT public.app_ctx_legacy() THEN
            RAISE EXCEPTION '%: signed context required', p_name USING ERRCODE = 'insufficient_privilege';
          END IF;
        ELSE
          RAISE EXCEPTION 'definer_door_guard: unknown kind %', p_kind;
        END IF;
      END $body$
    $guard$;
  END IF;
END $reader_guard$;
REVOKE EXECUTE ON FUNCTION public.definer_door_guard(text, text) FROM PUBLIC;
DO $guard_grants$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app', 'sham_definer', 'pmis_definer', 'sham_migrator', 'pmis_migrator', 'sham_reset_owner', 'pmis_reset_owner', 'sham_identity_owner', 'pmis_identity_owner'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.definer_door_guard(text, text) TO %I', r);
    END IF;
  END LOOP;
END $guard_grants$;

DO $reader_retighten$
DECLARE
  tier record;
  f record;
  def text;
  newdef text;
  body text;
  door text;
  pos integer;
  patched integer := 0;
  skipped integer := 0;
  locked integer := 0;
BEGIN
  FOR tier IN
    SELECT * FROM (VALUES
      ('user', ARRAY[
    'attendance_approvals', 'attendance_daily', 'attendance_distance_report', 'attendance_exceptions',
    'attendance_payroll', 'audit_log_id_range_hash', 'client_setup_verify', 'contractor_merge_log',
    'dash_sec_issues', 'data_match', 'dp_site_auto', 'entity_alias_target', 'lib_cw_snags', 'lock_exception_list',
    'lock_stale_list', 'lock_stats', 'log_audit_read', 'log_chain_verify_slice', 'matrix_cell_json',
    'notif_policy_view', 'people_staff_assignee_json', 'people_staff_json', 'people_staff_visibility_json',
    'pmo_alloc_export', 'pmo_alloc_qualification_gaps', 'pmo_alloc_simulate', 'pmo_alloc_simulations_json',
    'pmo_alloc_skills', 'pmo_audit_log_range_hash', 'pmo_demand_row', 'pmo_demand_scores_json',
    'pmo_gate_decision_deliveries_json', 'pmo_qual_exemptions_list', 'record_lock_unlock_requests_json',
    'reports_config_errs', 'site_merge_log', 'suggestion_list', 'sv_audience', 'trust_gate', 'view_lock_list',
    'what_if_scenarios_json', 'one_click_grant_json', 'pmo_pack_archive_json',
    'pmo_pack_version_diff', 'pmo_pack_version_json', 'pmo_pack_versions_json'
      ]),
      ('producer', ARRAY[
    'admin_override_alert_scan', 'calc_alert', 'calendar_sync_claim', 'calendar_sync_work', 'daily_digest_notify',
    'data_quality_anomaly_notify', 'imp_async_pending', 'imp_upload_pending', 'mail_send_to_user',
    'mail_to_system_admins', 'mi_apply_pending', 'modules_no_grants_notify', 'msg_external_digest_due',
    'msg_external_expire_due', 'my_day_push_due', 'push_due', 'qc_notify_level', 'reg_notify_admins',
    'sec_log_session_expired', 'sla_escalation_notify', 'task_due_notify', 'weekly_digest_notify',
    'wf_notify_admins'
      ]),
      ('signed', ARRAY[
    'approval_limit_holder', 'automation_flow_action_errs', 'automation_flow_recipients',
    'automation_notify_targets', 'automation_rule_errs', 'calc_stage_leads', 'client_setup_existing_id',
    'client_setup_row_errors', 'data_reset_user_json', 'data_reset_user_kept', 'doc_expiry_recipients',
    'dp_row_json', 'guest_access_row', 'holder_cover_of', 'imp_role_resolve', 'inbound_map_body', 'lib_cw_signatory',
    'log_activity_rows', 'log_capability_roles', 'matrix_people', 'notif_admin_users', 'notify_admin_ids',
    'outbound_event_kinds', 'outbound_user_number', 'p4b_admins', 'p4b_recipients', 'password_expiry_status',
    'plc22_initiation_validate_follow_ups', 'plc22_initiation_validate_links', 'pmo_alloc_qualification_guard',
    'pmo_alloc_row_json', 'pmo_stage_gate_decision_json', 'reg_eligible_cell', 'reg_pick_user', 'scim_identity_json',
    'ss_notify_region_move', 'stakeholder_portal_open', 'support_ticket_recipients', 'wfe_user_ref', 'pmo_pack_setting_bool',
    'pmo_pack_setting_int'
      ])
    ) AS t(kind, names)
  LOOP
    FOR f IN
      SELECT p.oid, p.proname, p.oid::regprocedure AS sig, l.lanname, p.prosecdef
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      JOIN pg_language l ON l.oid = p.prolang
      WHERE n.nspname = 'public' AND p.proname = ANY (tier.names)
      ORDER BY p.proname, p.oid
    LOOP
      IF f.proname = 'outbound_event_kinds' THEN
        -- documented exception above: immutable constant, no body patch; PUBLIC only.
        EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', f.sig);
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
          EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f.sig);
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
          EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f.sig);
        END IF;
        locked := locked + 1;
        CONTINUE;
      END IF;
      def := pg_get_functiondef(f.oid);
      newdef := def;
      -- pg_temp leaves the search_path of every touched definer function (the public names already precede it).
      newdef := replace(newdef, ', ' || chr(39) || 'pg_temp' || chr(39), '');
      IF position('door rule (9998' IN newdef) > 0 THEN
        skipped := skipped + 1;
      ELSE
        door := CASE tier.kind
          WHEN 'user' THEN
            E'\n  -- door rule (9998, tighten only): a signed-in person, the signed job (via = job with a job_name) or the migration session; a bare session is refused.'
            || E'\n  IF public.app_actor() IS NULL AND NOT public.app_ctx_legacy()'
            || E'\n     AND (public.app_ctx_get(''via'') IS DISTINCT FROM ''job'' OR public.app_ctx_get(''job_name'') IS NULL) THEN'
            || format(E'\n    RAISE EXCEPTION ''%s: sign in or job context required'' USING ERRCODE = ''insufficient_privilege'';', f.proname)
            || E'\n  END IF;'
          ELSE
            E'\n  -- door rule (9998, tighten only): a signed context (only the API process can sign one) or the migration session; a bare session is refused.'
            || E'\n  IF public.app_ctx() IS NULL AND NOT public.app_ctx_legacy() THEN'
            || format(E'\n    RAISE EXCEPTION ''%s: signed context required'' USING ERRCODE = ''insufficient_privilege'';', f.proname)
            || E'\n  END IF;'
        END;
        IF f.lanname = 'plpgsql' THEN
          -- the first BEGIN of the body (after AS $function$): exact, indented and same-line shapes all occur
          pos := position('AS $function$' IN newdef);
          IF pos = 0 THEN RAISE EXCEPTION '%: the body anchor was not found', f.proname; END IF;
REVOKE ALL ON trust_keys, oauth_service_clients, mobile_device_revocations, trust_activation_secrets FROM sham_app, pmis_app;  -- 12524: conditional trust slices only through the trust service door; the column grants below are the whole app surface
GRANT SELECT (purpose, kid, key_version, status, provider, created_at, expires_at, verify_until) ON trust_keys TO sham_app, pmis_app;  -- 12524: registry status list and register/revoke returning; revoke_reason and id stay unread
GRANT INSERT (purpose, kid, key_version, provider, expires_at) ON trust_keys TO sham_app, pmis_app;  -- 12524: register a key by purpose
GRANT UPDATE (provider, key_version, expires_at, status, revoked_at, revoke_reason, verify_until) ON trust_keys TO sham_app, pmis_app;  -- 12524: refresh on re-register and revoke; never delete
GRANT SELECT (id) ON oauth_service_clients TO sham_app, pmis_app;  -- 12524: create returning only; secret_hash is write-only and read only by trust_oauth_client_verify (owner pmis_definer)
GRANT INSERT (name, secret_hash, scopes, quota_per_minute, created_by) ON oauth_service_clients TO sham_app, pmis_app;  -- 12524: create a service client; no app delete
GRANT UPDATE (revoked_at) ON oauth_service_clients TO sham_app, pmis_app;  -- 12524: revoke a service client (its delete door); no other column is writable
GRANT SELECT (device_id) ON mobile_device_revocations TO sham_app, pmis_app;  -- 12524: wipe-report returning only; reason and user stay unread
GRANT INSERT (device_id, user_id, reason) ON mobile_device_revocations TO sham_app, pmis_app;  -- 12524: revoke a device
GRANT UPDATE (reason, revoked_at, wipe_reported_at, wiped_entries, wiped_actions) ON mobile_device_revocations TO sham_app, pmis_app;  -- 12524: refresh a revocation and record the wipe report
          pos := pos + position('BEGIN' IN substr(newdef, pos)) - 1;
          IF pos < position('AS $function$' IN newdef) THEN RAISE EXCEPTION '%: the BEGIN anchor was not found', f.proname; END IF;
          newdef := left(newdef, pos + 4) || door || substr(newdef, pos + 5);
        ELSIF f.lanname = 'sql' THEN
          -- a sql body cannot raise: the guard helper runs as its first statement, the original statement follows
          pos := position('AS $function$' IN newdef);
          IF pos = 0 THEN RAISE EXCEPTION '%: the body anchor was not found', f.proname; END IF;
          body := substr(newdef, pos + length('AS $function$'));
          body := left(body, length(body) - length(E'\n$function$'));
          newdef := left(newdef, pos - 1) || 'AS $function$'
                 || format(E'\n  -- door rule (9998, tighten only): guard first, original statement after.\n  SELECT public.definer_door_guard(%L, %L);', tier.kind, f.proname)
                 || body || E'\n$function$';
        ELSE
          RAISE EXCEPTION '%: language % cannot carry the door rule', f.proname, f.lanname;
        END IF;
        patched := patched + 1;
      END IF;
      IF newdef <> def THEN
        EXECUTE newdef;
      END IF;
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', f.sig);
    END LOOP;
  END LOOP;
  RAISE NOTICE '9998 readers re-tightened: % reader function overload(s) patched, % already carrying the door, % constant locked', patched, skipped, locked;
END $reader_retighten$;
REVOKE ALL ON sso_identities, sso_auth_states, sso_signin_proofs, sso_scim_group_links, sso_oidc_group_links, sso_saml_group_links, sso_ldap_group_links, sso_used_assertions, saml_idps FROM sham_app, pmis_app;  -- 9632/9633: SSO identities, login states, sign-in proofs, SCIM group links and SAML IdPs only through the sso_* / scim_group_* / saml_idp_* definer doors
REVOKE ALL ON erp_items FROM sham_app, pmis_app;  -- 99983: the ERP mirror is read and written only through its SECURITY DEFINER functions

-- 12708: contractors/vendors gateway tables only through the definer doors; the blanket
-- grant above must not reopen them (guarded: absent before 12708).
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['external_identities','external_invitations',
                           'external_assignments','external_submissions'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, pmis_app', t);
    END IF;
  END LOOP;
END $$;

-- ARC-03/08/19 (99999991-99999993): catalogue rows are migration-written only, the 13
-- directly-writable ARC-08 tables write through their definer doors, and the RLS /
-- definer-owner sweeps re-run on every deployment so a later carrier cannot reopen
-- either hole (guarded: absent before those migrations).
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['cat_ui_feature','cat_ops_limit','cat_enum_item',
                           'cat_reset_table','cat_setting_key','engine_step',
                           'my_day_prefs','my_day_push_prefs','report_alert_conditions',
                           'lock_auto_rules','lock_settings','lock_schedules','view_locks',
                           'structural_lock_settings','entity_lock_kind_registers',
                           'record_suggestions','record_presence_settings',
                           'workflow_register_steps','wf_register_step_links'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.%I FROM sham_app, pmis_app', t);
    END IF;
  END LOOP;
END $$;
DO $$ BEGIN
  IF to_regprocedure('public.rls_closure_sweep()') IS NOT NULL THEN PERFORM public.rls_closure_sweep(); END IF;
  IF to_regprocedure('public.definer_owner_sweep()') IS NOT NULL THEN PERFORM public.definer_owner_sweep(); END IF;
  IF to_regprocedure('public.rls_classification_sweep()') IS NOT NULL THEN PERFORM public.rls_classification_sweep(); END IF;
END $$;

-- ARC-20: apply cat_table_grant rows (guarded: absent before 99999991).
-- to_regclass skips a row whose table a later carrier dropped (ARC-08/#4505
-- class), so a stale catalogue row can never stop app_grants mid-file.
DO $$ DECLARE r record; BEGIN
  IF to_regclass('public.cat_table_grant') IS NOT NULL THEN
    FOR r IN SELECT tbl FROM public.cat_table_grant WHERE revoke_writes ORDER BY tbl LOOP
      IF to_regclass('public.' || r.tbl) IS NOT NULL THEN
        EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.%I FROM sham_app, pmis_app', r.tbl);
      END IF;
    END LOOP;
  END IF;
END $$;

-- 99999987: settings_changed single owner, scoped layer. Fresh-install order
-- runs 99999987 before 9152 creates settings_scoped, so the scoped trigger
-- is re-asserted here on every deployment once both the table and the
-- trigger function exist. Idempotent; a no-op before 99999987/9152.
DO $$ BEGIN
  -- 99999987: re-assert the emit door stays closed to PUBLIC on databases that
  -- applied the migration before the REVOKE landed in it (trigger-internal).
  IF to_regprocedure('public.automation_settings_changed_emit(text,jsonb,jsonb,text,text,text,text)') IS NOT NULL THEN
    EXECUTE 'REVOKE EXECUTE ON FUNCTION public.automation_settings_changed_emit(text, jsonb, jsonb, text, text, text, text) FROM PUBLIC';
  END IF;
  IF to_regclass('public.settings_scoped') IS NOT NULL
     AND to_regprocedure('public.automation_settings_changed_trg()') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS zz_automation_settings_changed_scoped ON public.settings_scoped';
    EXECUTE 'CREATE TRIGGER zz_automation_settings_changed_scoped AFTER INSERT OR UPDATE OF value OR DELETE ON public.settings_scoped FOR EACH ROW EXECUTE FUNCTION public.automation_settings_changed_trg()';
  END IF;
END $$;

-- Wave 0 0B (202612311242, Gemini ruling): the blanket grant above must not
-- reopen the closed tables or the unchecked originals. Definer doors with
-- internal checks are the only path; exact-signature EXECUTE grants are
-- re-asserted here after every sweep. Guarded: no-op before 202612311242.
DO $$ DECLARE t text; f text; BEGIN
  IF to_regprocedure('public.pmo_payment_milestones_json()') IS NOT NULL THEN
    FOREACH t IN ARRAY ARRAY[
      'pmo_wbs_nodes','vendor_sla_rules','vendor_scorecards','pmo_risk_responses',
      'pmo_demands','pmo_stage_gate_decisions','pmo_allocations','pmo_budget_cost_class',
      'pmo_funding_sources','pmo_risk_exposure_snapshots','settings_scoped','support_cases',
      'slack_workspaces','activation_packs','activation_pack_runs','automation_flows',
      'wbs_template_nodes','pmo_gate_presets','automation_flow_skips','link_triggers',
      'intake_staged','pmo_demand_project_queue','pmo_milestone_ledger_links',
      'automation_event_outbox','pmo_content_library','intfw_connections'] LOOP
      IF to_regclass('public.' || t) IS NOT NULL THEN
        EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, pmis_app', t);
      END IF;
    END LOOP;
    FOREACH f IN ARRAY ARRAY[
      'public.notif_escalation_tick(timestamptz)',
      'public.automation_flow_conditions_match(uuid,uuid)',
      'public.link_column_gaps()','public.check_constraint_gaps()',
      'public.delete_retention_matrix()','public.attachment_owner_report()',
      'public.record_lineage(text,text)','public.delete_impact_dry_run(text)',
      'public.payment_milestone_validate(uuid)','public.pmo_benefit_reviews_due(date)',
      'public.pmo_in_scope_site(uuid,integer)','public.fin_balance(uuid)',
      'public.wbs_templates_json()','public.pmo_content_library_json(text)'] LOOP
      IF to_regprocedure(f) IS NOT NULL THEN
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, sham_app, pmis_app', f);
      END IF;
    END LOOP;
    FOREACH f IN ARRAY ARRAY[
      'public.log_audit_write_job(text,text,text,jsonb,jsonb,text)',
      'public.dashboard_target_policy_state()','public.pmo_plc_governance_settings_state()',
      'public.notifications_retention_tick()','public.activation_setting_json(text)',
      'public.notif_escalation_tick_checked()',
      'public.automation_flow_conditions_match_checked(uuid,uuid)',
      'public.engines_entity_reports_json()','public.record_lineage_checked(text,text)',
      'public.delete_impact_dry_run_checked(text)','public.fin_balance_checked(uuid)',
      'public.pmo_demand_project_queue_json()','public.pmo_payment_milestones_json()',
      'public.activation_packs_json()','public.wbs_templates_checked_json()',
      'public.wbs_template_apply_json(uuid,text,text)',
      'public.pmo_content_library_checked_json(text)','public.pmo_content_library_save_json(jsonb)',
      'public.vendor_sla_json()','public.pmo_gate_presets_json()','public.pmo_my_day_json()',
      'public.pmo_integration_flow_counts_json()','public.settings_scoped_summary_json(text,int,int)',
      'public.support_cases_report_json()','public.slack_workspace_team_json(uuid)',
      'public.automation_outbox_queue_json()','public.automation_flow_skips_json(uuid)',
      'public.automation_flow_exists_json(text)','public.automation_impact_json(text[],text[])',
      'public.intake_staged_report_json(int)','public.trust_outbox_emit_json(text,jsonb,text)',
      'public.gateway_outbox_summary_json()','public.intfw_connections_job_json(boolean,int)',
      'public.report_subscription_count_json(uuid[])',
      'public.mail_send_guard(text)','public.meeting_carry_actions(uuid)',
      'public.log_audit_write(text,text,text,jsonb,jsonb,text,uuid,integer,uuid,boolean)'] LOOP
      IF to_regprocedure(f) IS NOT NULL THEN
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
      END IF;
    END LOOP;
  END IF;
END $$;
