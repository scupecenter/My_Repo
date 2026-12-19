-- 9998_definer_doors_strix (tighten only): the door rule on the 217 writing SECURITY DEFINER functions that the
-- 2026-12-18 Strix triage (security_definer) proved unguarded in their latest definition across main and the open
-- carriers (user action, internal/job/notification producer, and authentication). Migrations apply in
-- lexicographic name order (migration-reservations.md), so this is numbered 9998: it sorts after every
-- migration open at triage time except 9999_site_health_card, which defines no function, and therefore
-- patches the latest body of each function in a complete install.
-- Bodies are patched in place on their stored text (the 9487 pattern; never rebuilt from an old copy, so a later
-- change to a function survives and a function whose carrier has not merged yet is skipped here and patched when
-- this migration runs after it in a complete install). Signatures, ownership and results are unchanged; EXECUTE
-- is revoked from PUBLIC on every patched overload, and pg_temp is dropped from the search_path of each touched
-- function. The four LANGUAGE sql functions keep their language and statement, with definer_door_guard as first statement.
-- Doors (a bare session always gets insufficient_privilege):
--   key      app_ctx_key_install / app_ctx_key_purge: the migration/installer session only (app_ctx_legacy),
--            EXECUTE also revoked from sham_app and pmis_app; the context signing key is never the app role's.
--   auth     auth_local_result / auth_device_mint / auth_totp_note_failure: the signed context must name p_user.
--   actor    functions taking p_actor / p_user for the acting person: the signed context must name that person
--            (the signed job and the migration session may still deliver for them).
--   user     a signed-in person (app_actor) or the signed job (via = job with a job_name) or the migration session.
--   signed   internal/job/notification producers and the pre-login or token doors (public form, download link,
--            report embed, stakeholder portal, external-channel accept, API-token use, SCIM, self registration):
--            a signed context (app_ctx, which only the API process can sign) or the migration session. Producers
--            run inside user, job and public transactions alike, so the signed context is their proof of caller.
-- Merge order: after the carriers that define these functions (or restack this carrier last among them); a carrier
-- that later redefines one of these functions without a door re-opens it and check-db-grants flags it again.
-- Mirror: db/sql/9998_definer_doors_strix.sql (byte-identical to this migration).
-- definer-door-patch: admin_data_reset_archive_purged,alert_auto_snag,alert_idle_cover,alert_rules_runs_record,alerts_digest_notify,ao_revert_state_kind,ao_site_apply,ao_task_recalc,ao_task_write,api_token_used,app_ctx_key_install,app_ctx_key_purge,approval_escalation_tick,ask_answer_write,ask_retention_sweep,auth_device_mint,auth_local_result,auth_totp_note_failure,bl_draft_core,bl_entry_core,cal_tentative_reminders,calc_refresh_site,calendar_sync_apply,calendar_sync_mark_due,cdr_import,checklist_remove,client_setup_apply_row,client_setup_seed_checklist,client_setup_undo_row,comment_system_note,company_documents_daily_alerts,contractors_daily_alerts,dash_build_streams,dash_core,dash_drill_sites,dash_project_status,dash_sec_health,dash_snapshot_scheduled,dash_snapshot_take,data_reset_cooloff_notify,data_reset_expire,derive_refresh_worker,derived_dates_default_on_flip,doc_job_fail_stale,doc_record_reject,doc_sync_record_slots_core,doc_sync_task_slots_core,download_link_redeem,dp_carry_forward,dp_freeze,dp_tick,email_inbox_log_write,email_inbox_notify_reviewers,email_inbox_stage,esign_land_internal,excel_retention_purge,field_list_follow,fleet_sync,gate_passed_scan,gd_apply_link,governance_automation_claim,governance_automation_finish,health_score_alert_check,health_score_alert_check_project,hlc_c3_close,hw_flag_task,hw_waiver_expire,idm_register_self,idm_security_notice,imp_batch_post,inbound_ingest,intake_submission_log,integration_ingest_one,inv_expire_due,levels_conversion_notify,link_rule_open_drafts,link_rule_require_upload,link_rule_state_event,list_refresh_fields,lock_expire_gate_locks,lock_lifecycle_tick,log_deployment,log_integrity_fail,log_integrity_finish,log_integrity_set_anchor,log_integrity_step,mail_mark,malware_retro_scan_done,malware_signature_seen,maps_usage_add,message_react,message_unreact,msg_external_accept,msg_external_digest_send,msg_external_receive,my_day_pin_add,my_day_pin_remove,my_day_prefs_set,notif_cover_escalation,notif_cover_reminders,notif_delivery_webhook_sync,notif_escalation_tick,notif_policy_tick,notif_user_mail_blocked,notify_emit,notify_one,outbound_mark,p4a_apply_site_change,p4a_feed_acquisition,p4a_feed_as_built,p4a_feed_change,p4a_feed_issue_risk,p4a_feed_readiness,p4a_feed_rf,perf_raise_alert,plan_freeze_hide,plc22_initiation_notify,plc22_initiation_notify_dedup,plc22_steering_quorum_policy_eval,pmo_alloc_simulation_hide,pmo_connectors_seed,pmo_demand_create_project,pmo_gate_decision_notify,pmo_pack_version_record,pmo_risk_snapshot_one,pmo_scenario_set_status,pmo_tick_contract_expiry,pmo_tick_gate_due,pmo_tick_portfolio_review,pmo_wbs_cpm_calc,pmo_wbs_dependency_hide,pmo_wbs_node_hide,proc_order_refill_targets,project_health_record,public_form_submit,push_mark,qc_link_backfill,qc_refresh_status,reconcile_as_built_type_lists,record_lock_sweep_expired,reg_apply,reg_close_task,reg_open_level,reg_step,reg_triage_assign_row,region_health_record,report_alert_condition_record_run,report_alert_fire_check,report_alert_skip_log,report_calendar_missed_alerts,report_certification_expire_check,report_embed_password_attempt,report_pmo_benefits_run,report_pmo_gate_run,report_pmo_metric_run,report_schedule_alert_evaluate,report_schedule_delivery_note,report_subscription_mark_sent,report_threshold_run,rl_upload_hit,rollout_emit_event,rollout_plan_preview,scim_group_set_members,sec_alert_raise_at,sec_alerts_evaluate,shift_handover_notify,shift_handover_submit,shift_handover_update,shift_handover_void,site_creation_seed_cells,site_health_record,sla_apply_set,sla_clock_alerts,sla_missing_attachment_alerts,sla_s2_from_change,sla_start_alerts,sla_task_open,slack_queue_event,st_backfill_audit,st_backfill_steps,stakeholder_portal_resolve,steering_connect_alert_emit,steering_connect_alerts_retry,steering_deliver_baseline_effect,steering_deliver_task_effect,steering_effects_deliver,steering_event,steering_meeting_sync,steering_notify,steering_notify_event,steering_open_round,steering_suspend,storage_mark_signature_rescan,suggestion_notify,suggestion_void_on_unlock,swl_open_task,swl_relock_task,sync_severity_catalogue,task_checklist_remove,task_reminder_tick,team_spec_sync_list,teams_queue_event,tech_queries_sla_scan,template_holder_notify_flush,tpl_sync_all,u22_company_doc_type_ensure,u22_company_document_slot_sync,u22_snag_doc_type_ensure,weather_due_json,weather_store,wf_open_level,wf_open_locked,wf_unlock_successors,wfe_bump,wh_save_line_packing,wh_sync_site_installed,what_if_scenario_hide

-- Guard for the LANGUAGE sql functions among the 217 (they cannot raise inline): one invoker helper, no writes,
-- called as the first statement of the patched body. It is not SECURITY DEFINER and grants nothing.
CREATE OR REPLACE FUNCTION public.definer_door_guard(p_kind text, p_name text) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $guard$
BEGIN
  -- door rule (9998, tighten only): see the tier doors in the patch below.
  IF p_kind = 'user' THEN
    IF public.app_actor() IS NULL AND NOT public.app_ctx_legacy()
       AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
      RAISE EXCEPTION '%: sign in or job context required', p_name USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF p_kind IN ('signed', 'internal') THEN
    IF public.app_ctx() IS NULL AND NOT public.app_ctx_legacy() THEN
      RAISE EXCEPTION '%: signed context required', p_name USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    RAISE EXCEPTION 'definer_door_guard: unknown kind %', p_kind;
  END IF;
END $guard$;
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
DO $ctx_grants$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['sham_reset_owner', 'pmis_reset_owner', 'sham_identity_owner', 'pmis_identity_owner'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.app_ctx(), public.app_actor(), public.app_ctx_legacy(), public.app_ctx_get(text), public.app_ctx_user() TO %I', r);
    END IF;
  END LOOP;
END $ctx_grants$;

DO $patch$
DECLARE
  tier record;
  f record;
  def text;
  body text;
  door text;
  pos integer;
  patched integer := 0;
  skipped integer := 0;
BEGIN
  FOR tier IN
    SELECT * FROM (VALUES
      ('key', ARRAY[
    'app_ctx_key_install', 'app_ctx_key_purge'
      ]),
      ('auth', ARRAY[
    'auth_local_result', 'auth_device_mint', 'auth_totp_note_failure'
      ]),
      ('actor', ARRAY[
    'ao_revert_state_kind', 'steering_deliver_baseline_effect', 'steering_effects_deliver', 'steering_event',
    'steering_open_round', 'steering_suspend'
      ]),
      ('usereq', ARRAY[
    'my_day_pin_add', 'my_day_pin_remove', 'my_day_prefs_set'
      ]),
      ('signed', ARRAY[
    'idm_register_self', 'public_form_submit', 'download_link_redeem', 'report_embed_password_attempt',
    'stakeholder_portal_resolve', 'msg_external_accept', 'api_token_used', 'scim_group_set_members'
      ]),
      ('user', ARRAY[
    'alert_auto_snag', 'alert_idle_cover', 'ao_task_write', 'ask_answer_write',
    'cdr_import', 'checklist_remove', 'client_setup_seed_checklist', 'client_setup_undo_row',
    'comment_system_note', 'dash_build_streams', 'dash_drill_sites', 'dash_project_status',
    'dash_sec_health', 'dash_snapshot_take', 'derived_dates_default_on_flip', 'dp_carry_forward',
    'dp_freeze', 'field_list_follow', 'health_score_alert_check', 'health_score_alert_check_project',
    'hlc_c3_close', 'hw_flag_task', 'idm_security_notice', 'imp_batch_post',
    'link_rule_open_drafts', 'link_rule_require_upload', 'link_rule_state_event', 'log_deployment',
    'log_integrity_fail', 'log_integrity_set_anchor', 'malware_signature_seen', 'maps_usage_add',
    'message_react', 'message_unreact', 'notif_cover_escalation', 'notif_user_mail_blocked',
    'p4a_feed_acquisition', 'p4a_feed_as_built', 'p4a_feed_change',
    'p4a_feed_issue_risk', 'p4a_feed_readiness', 'p4a_feed_rf', 'perf_raise_alert',
    'plan_freeze_hide', 'plc22_steering_quorum_policy_eval', 'pmo_alloc_simulation_hide', 'pmo_connectors_seed',
    'pmo_demand_create_project', 'pmo_risk_snapshot_one', 'pmo_scenario_set_status', 'pmo_wbs_cpm_calc',
    'pmo_wbs_dependency_hide', 'pmo_wbs_node_hide', 'proc_order_refill_targets', 'reconcile_as_built_type_lists',
    'reg_close_task', 'reg_open_level', 'reg_triage_assign_row', 'report_alert_fire_check',
    'report_schedule_delivery_note', 'rl_upload_hit', 'rollout_plan_preview', 'sec_alert_raise_at',
    'shift_handover_submit', 'shift_handover_update', 'shift_handover_void', 'site_creation_seed_cells',
    'sla_s2_from_change', 'sla_task_open', 'steering_deliver_task_effect', 'suggestion_void_on_unlock',
    'swl_open_task', 'swl_relock_task', 'sync_severity_catalogue', 'task_checklist_remove',
    'u22_company_doc_type_ensure', 'u22_snag_doc_type_ensure', 'weather_due_json', 'weather_store',
    'wf_open_level', 'wf_open_locked', 'wf_unlock_successors', 'wfe_bump',
    'wh_save_line_packing', 'what_if_scenario_hide'
      ]),
      ('internal', ARRAY[
    'admin_data_reset_archive_purged', 'alert_rules_runs_record', 'alerts_digest_notify', 'ao_site_apply',
    'ao_task_recalc', 'approval_escalation_tick', 'ask_retention_sweep', 'bl_draft_core',
    'bl_entry_core', 'cal_tentative_reminders', 'calc_refresh_site', 'calendar_sync_apply',
    'calendar_sync_mark_due', 'client_setup_apply_row', 'company_documents_daily_alerts', 'contractors_daily_alerts',
    'dash_core', 'dash_snapshot_scheduled', 'data_reset_cooloff_notify', 'data_reset_expire',
    'derive_refresh_worker', 'doc_job_fail_stale', 'doc_record_reject', 'doc_sync_record_slots_core',
    'doc_sync_task_slots_core', 'dp_tick', 'email_inbox_log_write', 'email_inbox_notify_reviewers',
    'email_inbox_stage', 'esign_land_internal', 'excel_retention_purge', 'fleet_sync',
    'gate_passed_scan', 'gd_apply_link', 'governance_automation_claim', 'governance_automation_finish',
    'hw_waiver_expire', 'inbound_ingest', 'intake_submission_log', 'integration_ingest_one',
    'inv_expire_due', 'levels_conversion_notify', 'list_refresh_fields', 'lock_expire_gate_locks',
    'lock_lifecycle_tick', 'log_integrity_finish', 'log_integrity_step', 'mail_mark',
    'malware_retro_scan_done', 'msg_external_digest_send', 'msg_external_receive', 'notif_cover_reminders',
    'notif_delivery_webhook_sync', 'notif_escalation_tick', 'notif_policy_tick', 'notify_emit', 'notify_one',
    'outbound_mark', 'p4a_apply_site_change', 'plc22_initiation_notify', 'plc22_initiation_notify_dedup',
    'pmo_gate_decision_notify', 'pmo_pack_version_record', 'pmo_tick_contract_expiry', 'pmo_tick_gate_due',
    'pmo_tick_portfolio_review', 'project_health_record', 'push_mark', 'qc_link_backfill',
    'qc_refresh_status', 'record_lock_sweep_expired', 'reg_apply', 'reg_step',
    'region_health_record', 'report_alert_condition_record_run', 'report_alert_skip_log', 'report_calendar_missed_alerts',
    'report_certification_expire_check', 'report_pmo_benefits_run', 'report_pmo_gate_run', 'report_pmo_metric_run',
    'report_schedule_alert_evaluate', 'report_subscription_mark_sent', 'report_threshold_run', 'rollout_emit_event',
    'sec_alerts_evaluate', 'shift_handover_notify', 'site_health_record', 'sla_apply_set',
    'sla_clock_alerts', 'sla_missing_attachment_alerts', 'sla_start_alerts', 'slack_queue_event',
    'st_backfill_audit', 'st_backfill_steps', 'steering_connect_alert_emit', 'steering_connect_alerts_retry',
    'steering_meeting_sync', 'steering_notify', 'steering_notify_event', 'storage_mark_signature_rescan',
    'suggestion_notify', 'task_reminder_tick', 'team_spec_sync_list', 'teams_queue_event',
    'tech_queries_sla_scan', 'template_holder_notify_flush', 'tpl_sync_all', 'u22_company_document_slot_sync',
    'wh_sync_site_installed'
      ])
    ) AS t(kind, names)
  LOOP
    FOR f IN
      SELECT p.oid, p.proname, p.oid::regprocedure AS sig, l.lanname, (p.prorettype = 'void'::regtype) AS is_void
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      JOIN pg_language l ON l.oid = p.prolang
      WHERE n.nspname = 'public' AND p.proname = ANY (tier.names)
      ORDER BY p.proname, p.oid
    LOOP
      def := pg_get_functiondef(f.oid);
      IF position('door rule (9998' IN def) > 0 THEN
        skipped := skipped + 1;
        CONTINUE;
      END IF;
      door := CASE tier.kind
        WHEN 'key' THEN
          E'\n  -- door rule (9998, tighten only): the migration/installer session only; the application role never installs or purges the context signing key.'
          || E'\n  IF NOT public.app_ctx_legacy() THEN'
          || format(E'\n    RAISE EXCEPTION ''%s: migration or installer session required'' USING ERRCODE = ''insufficient_privilege'';', f.proname)
          || E'\n  END IF;'
        WHEN 'auth' THEN
          E'\n  -- door rule (9998, tighten only): the signed context must name the user this authentication step is for.'
          || E'\n  IF NOT public.app_ctx_legacy() AND public.app_ctx_user() IS DISTINCT FROM p_user THEN'
          || format(E'\n    RAISE EXCEPTION ''%s: signed context for this user required'' USING ERRCODE = ''insufficient_privilege'';', f.proname)
          || E'\n  END IF;'
        WHEN 'actor' THEN
          E'\n  -- door rule (9998, tighten only): the signed context must name p_actor; the signed job or the migration session may deliver for them.'
          || E'\n  IF NOT public.app_ctx_legacy() AND public.app_ctx_user() IS DISTINCT FROM p_actor'
          || E'\n     AND (public.app_ctx_get(''via'') IS DISTINCT FROM ''job'' OR public.app_ctx_get(''job_name'') IS NULL) THEN'
          || format(E'\n    RAISE EXCEPTION ''%s: signed context for p_actor, or job context, required'' USING ERRCODE = ''insufficient_privilege'';', f.proname)
          || E'\n  END IF;'
        WHEN 'usereq' THEN
          E'\n  -- door rule (9998, tighten only): the signed context must name p_user; the signed job or the migration session may act for them.'
          || E'\n  IF NOT public.app_ctx_legacy() AND public.app_ctx_user() IS DISTINCT FROM p_user'
          || E'\n     AND (public.app_ctx_get(''via'') IS DISTINCT FROM ''job'' OR public.app_ctx_get(''job_name'') IS NULL) THEN'
          || format(E'\n    RAISE EXCEPTION ''%s: signed context for p_user, or job context, required'' USING ERRCODE = ''insufficient_privilege'';', f.proname)
          || E'\n  END IF;'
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
      -- pg_temp leaves the search_path of every touched definer function (the public names already precede it).
      def := replace(def, ', ''pg_temp''', '');
      IF f.lanname = 'plpgsql' THEN
        -- the first BEGIN of the body (after AS $function$): exact, indented and same-line shapes all occur
        pos := position('AS $function$' IN def);
        IF pos = 0 THEN RAISE EXCEPTION '%: the body anchor was not found', f.proname; END IF;
        pos := pos + position('BEGIN' IN substr(def, pos)) - 1;
        IF pos < position('AS $function$' IN def) THEN RAISE EXCEPTION '%: the BEGIN anchor was not found', f.proname; END IF;
        def := left(def, pos + 4) || door || substr(def, pos + 5);
      ELSIF f.lanname = 'sql' THEN
        -- a sql body cannot raise: the guard helper runs as its first statement, the original statement follows
        pos := position('AS $function$' IN def);
        IF pos = 0 THEN RAISE EXCEPTION '%: the body anchor was not found', f.proname; END IF;
        body := substr(def, pos + length('AS $function$'));
        body := left(body, length(body) - length(E'\n$function$'));
        def := left(def, pos - 1) || 'AS $function$'
               || format(E'\n  -- door rule (9998, tighten only): guard first, original statement after.\n  SELECT public.definer_door_guard(%L, %L);', tier.kind, f.proname)
               || body || E'\n$function$';
      ELSE
        RAISE EXCEPTION '%: language % cannot carry the door rule', f.proname, f.lanname;
      END IF;
      EXECUTE def;
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', f.sig);
      IF tier.kind = 'key' THEN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
          EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM sham_app', f.sig);
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
          EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM pmis_app', f.sig);
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_migrator') THEN
          EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_migrator', f.sig);
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_migrator') THEN
          EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_migrator', f.sig);
        END IF;
      END IF;
      patched := patched + 1;
    END LOOP;
  END LOOP;
  RAISE NOTICE '9998: % definer function overload(s) patched, % already carrying the door', patched, skipped;
END $patch$;

-- 9998 reader doors (append to 9998_definer_doors_strix in #3669; tighten only): the door rule on the 110
-- suspected reader SECURITY DEFINER functions of Appendix B of the 2026-12-18 Strix triage
-- (triage-security-definer.md), classified 46/23/41 by who legitimately calls them:
--   user     46 direct read doors: a signed-in person (app_actor), the signed job (via = job with a
--            job_name) or the migration/installer session (app_ctx_legacy); a bare session is refused.
--   producer 23 notification/due/pending producers: they run inside user, job and public transactions
--            alike, so the proof of caller is a signed context (app_ctx, which only the API process can
--            sign) or the migration session -- the 9998 signed tier, never a bare session.
--   signed   41 internal helpers (recipients, row builders, validators, token/identity lookups) called
--            from other doors inside a signed transaction: signed context or the migration session.
-- Bodies are patched in place on their stored text (the 9487/9998 pattern; never rebuilt from an old copy,
-- so a later change to a function survives and a function whose carrier has not merged yet is skipped here
-- and patched when this migration runs after it in a complete install). Signatures, ownership and results
-- are unchanged; EXECUTE is revoked from PUBLIC on every patched overload and pg_temp is dropped from the
-- search_path of each touched function. LANGUAGE sql functions keep their language and statement, with
-- definer_door_guard as first statement. Idempotent: a body already carrying the door is skipped.
-- One documented exception: outbound_event_kinds() is an IMMUTABLE non-definer constant list (no table
-- read, called from triggers and migrations); a guard call would falsify its immutability, so it only
-- loses PUBLIC and keeps the application roles. It stays counted in the signed 41.
-- Merge order: with/after the carriers that define these functions (9998 sorts after every migration open
-- at triage time except 9999_site_health_card, which defines no function); a carrier that later redefines
-- one of these functions without a door re-opens it and check-db-grants flags it again.
-- Mirror: db/sql/9998_definer_doors_strix.sql (byte-identical to this migration, reader section included).
-- definer-door-patch: admin_override_alert_scan,approval_limit_holder,attendance_approvals,attendance_daily,attendance_distance_report,attendance_exceptions,attendance_payroll,audit_log_id_range_hash,automation_flow_action_errs,automation_flow_recipients,automation_notify_targets,automation_rule_errs,calc_alert,calc_stage_leads,calendar_sync_claim,calendar_sync_work,client_setup_existing_id,client_setup_row_errors,client_setup_verify,contractor_merge_log,daily_digest_notify,dash_sec_issues,data_match,data_quality_anomaly_notify,data_reset_user_json,data_reset_user_kept,doc_expiry_recipients,dp_row_json,dp_site_auto,entity_alias_target,guest_access_row,holder_cover_of,imp_async_pending,imp_role_resolve,imp_upload_pending,inbound_map_body,lib_cw_signatory,lib_cw_snags,lock_exception_list,lock_stale_list,lock_stats,log_activity_rows,log_audit_read,log_capability_roles,log_chain_verify_slice,mail_send_to_user,mail_to_system_admins,matrix_cell_json,matrix_people,mi_apply_pending,modules_no_grants_notify,msg_external_digest_due,msg_external_expire_due,my_day_push_due,notif_admin_users,notif_policy_view,notify_admin_ids,one_click_grant_json,outbound_event_kinds,outbound_user_number,p4b_admins,p4b_recipients,password_expiry_status,people_staff_assignee_json,people_staff_json,people_staff_visibility_json,plc22_initiation_validate_follow_ups,plc22_initiation_validate_links,pmo_alloc_export,pmo_alloc_qualification_gaps,pmo_alloc_qualification_guard,pmo_alloc_row_json,pmo_alloc_simulate,pmo_alloc_simulations_json,pmo_alloc_skills,pmo_audit_log_range_hash,pmo_demand_row,pmo_demand_scores_json,pmo_gate_decision_deliveries_json,pmo_pack_archive_json,pmo_pack_setting_bool,pmo_pack_setting_int,pmo_pack_version_diff,pmo_pack_version_json,pmo_pack_versions_json,pmo_qual_exemptions_list,pmo_stage_gate_decision_json,push_due,qc_notify_level,record_lock_unlock_requests_json,reg_eligible_cell,reg_notify_admins,reg_pick_user,reports_config_errs,scim_identity_json,sec_log_session_expired,site_merge_log,sla_escalation_notify,ss_notify_region_move,stakeholder_portal_open,suggestion_list,support_ticket_recipients,sv_audience,task_due_notify,trust_gate,view_lock_list,weekly_digest_notify,wf_notify_admins,wfe_user_ref,what_if_scenarios_json

-- Guard for the LANGUAGE sql functions (they cannot raise inline): same helper as the writer section above,
-- extended with the producer kind; the signed/internal kinds keep their meaning. Not SECURITY DEFINER.
CREATE OR REPLACE FUNCTION public.definer_door_guard(p_kind text, p_name text) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $guard$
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
END $guard$;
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

DO $reader_patch$
DECLARE
  tier record;
  f record;
  def text;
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
      IF position('door rule (9998' IN def) > 0 THEN
        skipped := skipped + 1;
        CONTINUE;
      END IF;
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
      -- pg_temp leaves the search_path of every touched definer function (the public names already precede it).
      def := replace(def, ', ''pg_temp''', '');
      IF f.lanname = 'plpgsql' THEN
        -- the first BEGIN of the body (after AS $function$): exact, indented and same-line shapes all occur
        pos := position('AS $function$' IN def);
        IF pos = 0 THEN RAISE EXCEPTION '%: the body anchor was not found', f.proname; END IF;
        pos := pos + position('BEGIN' IN substr(def, pos)) - 1;
        IF pos < position('AS $function$' IN def) THEN RAISE EXCEPTION '%: the BEGIN anchor was not found', f.proname; END IF;
        def := left(def, pos + 4) || door || substr(def, pos + 5);
      ELSIF f.lanname = 'sql' THEN
        -- a sql body cannot raise: the guard helper runs as its first statement, the original statement follows
        pos := position('AS $function$' IN def);
        IF pos = 0 THEN RAISE EXCEPTION '%: the body anchor was not found', f.proname; END IF;
        body := substr(def, pos + length('AS $function$'));
        body := left(body, length(body) - length(E'\n$function$'));
        def := left(def, pos - 1) || 'AS $function$'
               || format(E'\n  -- door rule (9998, tighten only): guard first, original statement after.\n  SELECT public.definer_door_guard(%L, %L);', tier.kind, f.proname)
               || body || E'\n$function$';
      ELSE
        RAISE EXCEPTION '%: language % cannot carry the door rule', f.proname, f.lanname;
      END IF;
      EXECUTE def;
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', f.sig);
      patched := patched + 1;
    END LOOP;
  END LOOP;
  RAISE NOTICE '9998 readers: % reader function overload(s) patched, % already carrying the door, % constant locked', patched, skipped, locked;
END $reader_patch$;
