-- 9554 (P3, columns-and-direct-edit plan 2026-11-25, notify holders): who downloaded which template version, and a notice when a newer
--   version is issued. template_downloads records the latest download of a template per user (the door template_download_mark is called by
--   every template download route). When tpl_sync issues a new version, every holder of an older version hears once per version
--   (kind template_changed, the same kind and title as the scheduled template_change_notify, dedupe 'title' so a user is never told twice).
--   notif_catalogue gains the row for the kind (26); data_reset_plan classifies the new table (the reset refuses a table without a decision).

CREATE TABLE public.template_downloads (
  template_id text NOT NULL REFERENCES public.template_definitions (template_id) ON DELETE CASCADE ON UPDATE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE ON UPDATE CASCADE,
  version integer NOT NULL,
  downloaded_at timestamptz NOT NULL DEFAULT now(),
  notified_version integer,
  PRIMARY KEY (template_id, user_id)
);
COMMENT ON TABLE public.template_downloads IS '9554: the latest template version each user downloaded; notified_version is the newest version they were told about.';

-- The door: the caller marks their own download (the download routes call it after the file is built).
CREATE OR REPLACE FUNCTION template_download_mark(p_template text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.idm_self_actor(); v integer;
BEGIN
  SELECT d.current_version INTO v FROM public.template_definitions d WHERE d.template_id = p_template AND d.is_active;
  IF NOT FOUND THEN RETURN; END IF;
  INSERT INTO public.template_downloads (template_id, user_id, version) VALUES (p_template, a, v)
  ON CONFLICT (template_id, user_id) DO UPDATE SET version = EXCLUDED.version, downloaded_at = now();
END $$;
ALTER FUNCTION template_download_mark(text) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION template_download_mark(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION template_download_mark(text) TO pmis_definer, pmis_app;

CREATE OR REPLACE FUNCTION tpl_sync(p_template text, p_reason text DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.template_definitions%ROWTYPE; cols jsonb; h text; cs text; cur public.template_versions%ROWTYPE; fsv integer; nv integer; why text; holder record;
BEGIN
  SELECT * INTO d FROM public.template_definitions WHERE template_id = p_template;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF d.kind = 'register' THEN
    cols := public.tpl_columns(d.register_key); h := public.tpl_field_hash(cols); cs := public.tpl_header_checksum(cols); why := 'register fields changed';
  ELSIF d.kind = 'stream' THEN
    cols := public.tpl_stream_columns(d.stream_code); h := public.tpl_field_hash(cols); cs := public.tpl_header_checksum(cols); why := 'stream tasks or fields changed';
  ELSIF d.kind = 'sites' THEN
    cols := public.tpl_sites_columns(); h := public.tpl_field_hash(cols); cs := public.tpl_header_checksum(cols); why := 'site template columns or lists changed';
  ELSIF d.kind = 'list_values' THEN
    cols := public.tpl_list_values_columns(); h := public.tpl_field_hash(cols); cs := public.tpl_header_checksum(cols); why := 'list values template changed';
  ELSIF d.kind = 'holidays' THEN
    cols := public.tpl_holidays_columns(); h := public.tpl_field_hash(cols); cs := public.tpl_header_checksum(cols); why := 'holidays template changed';
  ELSE
    cols := public.tpl_master_parts(); h := public.tpl_master_hash(cols); cs := public.tpl_master_checksum(cols); why := 'Master columns, tasks or register fields changed';
  END IF;
  SELECT version INTO fsv FROM public.field_set_versions WHERE entity_type::text = d.custom_entity;
  SELECT * INTO cur FROM public.template_versions WHERE template_def_id = d.id AND is_current;
  -- nothing changed (the usual case): no lock is taken, so the saves of other screens never wait for this check
  IF FOUND AND cur.field_set_hash IS NOT DISTINCT FROM h THEN RETURN cur.version; END IF;
  SELECT * INTO d FROM public.template_definitions WHERE id = d.id FOR UPDATE;
  SELECT * INTO cur FROM public.template_versions WHERE template_def_id = d.id AND is_current;
  IF NOT FOUND THEN
    INSERT INTO public.template_versions (template_def_id, version, header_checksum, field_set_version, columns, is_current, field_set_hash, reason)
    VALUES (d.id, 1, cs, coalesce(fsv, 1), cols, true, h, coalesce(p_reason, 'first version'));
    UPDATE public.template_definitions SET current_version = 1, updated_at = now() WHERE id = d.id;
    RETURN 1;
  END IF;
  IF cur.field_set_hash IS DISTINCT FROM h THEN
    nv := cur.version + 1;
    UPDATE public.template_versions SET is_current = false, retired_at = now() WHERE id = cur.id;
    INSERT INTO public.template_versions (template_def_id, version, header_checksum, field_set_version, columns, is_current, field_set_hash, reason, published_by)
    VALUES (d.id, nv, cs, coalesce(fsv, 1), cols, true, h, coalesce(p_reason, why), public.app_actor());
    UPDATE public.template_definitions SET current_version = nv, updated_at = now() WHERE id = d.id;
    INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason, actor_id)
    VALUES ('template_version_issued', 'template', p_template, jsonb_build_object('version', cur.version, 'field_set_hash', cur.field_set_hash),
            jsonb_build_object('version', nv, 'field_set_hash', h, 'columns', jsonb_array_length(cols)), coalesce(p_reason, why), public.app_actor());
    -- 9554: the holders of an older file hear about the new version, once per version.
    FOR holder IN SELECT user_id, version FROM public.template_downloads WHERE template_id = p_template AND version < nv AND (notified_version IS NULL OR notified_version < nv) LOOP
      PERFORM public.notify_one(holder.user_id, 'template_changed', 'Template ' || p_template || ' is now v' || nv::text,
        'The copy you downloaded is v' || holder.version::text || '. Download the new version before you fill it.', '/templates', NULL, NULL, NULL, 'title');
    END LOOP;
    UPDATE public.template_downloads SET notified_version = nv WHERE template_id = p_template AND version < nv AND (notified_version IS NULL OR notified_version < nv);
    RETURN nv;
  END IF;
  RETURN cur.version;
END $$;

CREATE OR REPLACE FUNCTION notif_catalogue() RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_agg(jsonb_build_object(
           'code', t.code, 'category', t.category, 'label_en', t.label_en, 'label_ar', t.label_ar, 'kind', t.kind,
           'default_recipients', to_jsonb(t.recipients),
           'eligible_roles', CASE WHEN t.admins_only THEN '[]'::jsonb ELSE '"all"'::jsonb END,
           'system_admins_only', t.admins_only, 'mandatory', t.mandatory, 'immediate', t.immediate,
           'default_channels', jsonb_build_object('in_app', true, 'email', t.email)) ORDER BY t.ord)
  FROM (VALUES
    (1,  'task_submitted_review',       'approvals', 'Task submitted for review',            'مهمة مقدَّمة للمراجعة',              'task_assigned',     ARRAY['holder'],                  false, false, false, true),
    (2,  'task_submitted_approval',     'approvals', 'Task waiting for approval',            'مهمة بانتظار الاعتماد',              'task_assigned',     ARRAY['holder'],                  false, false, false, true),
    (3,  'approval_overdue_reminder',   'approvals', 'Approval reminder',                    'تذكير بالاعتماد',                    'approval_due',      ARRAY['holder'],                  false, false, false, true),
    (4,  'approval_overdue_escalation', 'approvals', 'Approval escalated to the Team Lead',  'تصعيد الاعتماد إلى قائد الفريق',     'approval_due',      ARRAY['team_lead'],               false, false, false, true),
    (5,  'no_holder',                   'approvals', 'Level has no holder',                  'مستوى بلا صاحب صلاحية',              'no_holder',         ARRAY['system_admins'],           false, true,  true,  true),
    (6,  'task_rejected',               'tasks',     'Task returned with a note',            'مهمة مُرجعة مع ملاحظة',              'task_rejected',     ARRAY['holder'],                  false, false, false, false),
    (7,  'task_idle',                   'tasks',     'Task idle',                            'مهمة خاملة',                         'idle_task_alert',   ARRAY['team_lead'],               false, false, false, false),
    (8,  'assignee_absent',             'tasks',     'Assignee absent',                      'المكلَّف غائب',                      'absence_alert',     ARRAY['team_lead'],               false, false, false, false),
    (9,  'holder_deactivated',          'tasks',     'Holder deactivated',                   'حساب صاحب الصلاحية معطَّل',          'absence_alert',     ARRAY['team_lead'],               false, false, true,  false),
    (10, 'sla_near_max',                'sla',       'SLA near its maximum',                 'اقتراب SLA من حدّه الأقصى',          'system',            ARRAY['holder'],                  false, false, false, false),
    (11, 'sla_exceeded',                'sla',       'SLA exceeded',                         'تجاوز SLA',                          'system',            ARRAY['holder', 'team_lead'],     false, false, false, false),
    (12, 'batch_upload_pending',        'registers', 'Upload batch waiting for review',      'دفعة رفع بانتظار المراجعة',          'import_batch',      ARRAY['holder'],                  false, false, false, false),
    (13, 'batch_upload_result',         'registers', 'Upload batch decided',                 'تم البتّ في دفعة الرفع',             'import_batch',      ARRAY['affected_user'],           false, false, false, false),
    (14, 'snag_opened',                 'registers', 'Snag opened',                          'فتح ملاحظة جودة',                    'snag_raised',       ARRAY['holder'],                  false, false, false, false),
    (15, 'snag_closed',                 'registers', 'Snag closed',                          'إغلاق ملاحظة جودة',                  'snag_closed',       ARRAY['affected_user'],           false, false, false, false),
    (16, 'pac_blocked_by_snags',        'registers', 'PAC blocked by open snags',            'PAC محجوب بملاحظات مفتوحة',          'snag_review',       ARRAY['team_lead'],               false, false, false, false),
    (17, 'holiday_tentative_reminder',  'system',    'Tentative holiday in 14 days',         'عطلة مبدئية خلال 14 يوماً',          'holiday_tentative', ARRAY['system_admins'],           true,  false, false, false),
    (18, 'structural_freeze_lifted',    'system',    'Structural freeze lifted',             'رفع تجميد التغييرات الهيكلية',       'system',            ARRAY['system_admins'],           true,  false, false, false),
    (19, 'repeated_failed_sign_in',     'security',  'Repeated failed sign-in',              'محاولات دخول فاشلة متكررة',          'security_alert',    ARRAY['system_admins'],           true,  true,  true,  true),
    (20, 'callback_account_mismatch',   'security',  'Sign-in account mismatch',             'عدم تطابق حساب الدخول',              'security_alert',    ARRAY['system_admins'],           true,  true,  true,  true),
    (21, 'audit_integrity_failure',     'security',  'Audit log integrity failure',          'فشل سلامة سجل التدقيق',              'security_alert',    ARRAY['system_admins'],           true,  true,  true,  true),
    (22, 'retention_reduced',           'security',  'Log retention reduced',                'تقليص مدة الاحتفاظ بالسجلات',        'security_alert',    ARRAY['system_admins'],           true,  true,  true,  true),
    (23, 'mfa_exemption_granted',       'security',  'MFA exemption granted',                'منح إعفاء من التحقق الثنائي',        'mfa_exemption',     ARRAY['system_admins'],           true,  true,  true,  true),
    (24, 'mfa_exemption_revoked',       'security',  'MFA exemption revoked',                'إلغاء إعفاء من التحقق الثنائي',      'mfa_exemption',     ARRAY['system_admins'],           true,  true,  true,  true),
    (25, 'admin_override_used',         'security',  'Admin override used',                  'استخدام تجاوز إداري',                'security_alert',    ARRAY['system_admins'],           true,  true,  true,  true),
    (26, 'template_old_version',        'registers', 'Template you hold has a new version',    'صدرت نسخة أحدث من القالب الذي بحوزتك',   'template_changed',  ARRAY['affected_user'],           false, false, false, false)
  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)
$$;

DROP FUNCTION IF EXISTS data_reset_plan();
CREATE FUNCTION data_reset_plan() RETURNS TABLE (tbl text, action text, part text, parts_expr text)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT t, 'keep', NULL::text, '''{}''::text[]' FROM unnest(ARRAY[
    -- identity and access (the optional identity tables are below)
    'local_credentials', 'user_totp', 'user_recovery_codes', 'auth_pending', 'user_sessions', 'email_change_requests', 'phone_change_requests',
    'user_invitations', 'roles', 'role_default_regions', 'role_default_modules', 'role_aliases', 'permission_profiles', 'permission_grants', 'field_permissions',
    'departments', 'pmis_context_keys',
    'staff_registry_visibility_state', 'staff_registry_visibility_fields', 'staff_registry_visibility_entries',
    'user_mfa_exemptions', 'me_admin_requests',
    -- configuration
    'workflow_definitions', 'workflow_streams', 'workflow_views', 'workflow_view_members', 'stage_definitions', 'task_definitions', 'task_predecessors',
    'phase_gate_rules', 'scenario_task_rules', 'scenario_rule_state', 'sla_rules', 'sla_rule_sets', 'sla_rule_set_items', 'sla_master_columns',
    'work_calendars', 'holidays', 'dlp_versions', 'weight_sets', 'weight_activities', 'weight_items', 'list_catalogues', 'list_values', 'field_definitions',
    'field_list_values', 'field_set_versions', 'document_types', 'document_type_versions', 'document_type_drafts', 'document_type_placements',
    'document_blank_forms', 'library_form_templates', 'template_definitions', 'template_versions', 'template_parts', 'template_task_fields', 'template_task_rules',
    'matrix_cells', 'matrix_cell_assignees', 'matrix_state', 'settings', 'nav_item_catalogue', 'master_columns', 'master_header_aliases', 'regions', 'region_aliases',
    'register_definitions', 'register_fields', 'register_sections', 'register_task_sources', 'register_column_locks', 'task_field_sources',
    'permit_types', 'snag_types', 'snag_severities', 'doc_sequences', 'doc_sequence_counters', 'doc_number_issues', 'warehouse_items',
    'warehouse_item_need_rules', 'warehouse_region_vendors', 'as_built_items', 'as_built_type_sources', 'contractor_rules', 'external_party_type_map',
    'team_specializations', 'team_scope_match', 'team_scope_match_groups', 'team_scope_match_meta', 'team_scope_match_scopes',
    -- master data of companies and their contracts and teams
    'external_parties', 'external_party_contracts', 'external_teams', 'external_team_specializations', 'contractor_alerts_sent',
    -- between users, and personal preferences
    'messages', 'message_threads', 'message_participants', 'announcements', 'announcement_targets', 'announcement_recipients',
    'announcement_responses', 'saved_views', 'saved_view_versions', 'saved_view_targets', 'saved_view_region_targets', 'document_grid_views',
    -- the reset itself (0146): the transaction marker (empty outside a running reset)
    'data_reset_marker'
  ]) t
  UNION ALL
  SELECT t, 'log', NULL::text, '''{}''::text[]' FROM unnest(ARRAY[
    'audit_log', 'audit_log_chain', 'audit_field_changes', 'security_log', 'security_log_chain', 'log_chain_heads', 'log_integrity_runs', 'system_log',
    'security_alerts', 'security_alert_state', 'job_runs', 'deployments', 'mail_outbox', 'status_transitions', 'status_updates',
    'data_reset_requests', 'data_reset_request_files'
  ]) t
  UNION ALL
  -- optional identity parts: KEEP unless chosen; users are deactivated (never deleted), the others deleted
  SELECT * FROM (VALUES
    ('users', 'optional', 'users',
     'CASE WHEN public.data_reset_user_kept(t.id) OR t.id IN (SELECT k.id FROM pg_temp.reset_keep_users k) THEN ''{}''::text[] ELSE ARRAY[''users''] END'),
    ('user_role_assignments',         'optional', 'roles', 'ARRAY[''roles'']'),
    ('user_role_assignment_regions',  'optional', 'roles', 'ARRAY[''roles'']'),
    ('user_role_assignment_modules',  'optional', 'roles', 'ARRAY[''roles'']'),
    ('user_role_assignment_profiles', 'optional', 'roles', 'ARRAY[''roles'']'),
    ('delegations',                   'optional', 'roles', 'ARRAY[''roles'']'),
    ('delegation_grants',             'optional', 'roles', 'ARRAY[''roles'']'),
    ('delegation_regions',            'optional', 'roles', 'ARRAY[''roles'']'),
    ('groups',                        'optional', 'roles', 'CASE WHEN public.data_reset_group_kept(t.id) THEN ''{}''::text[] ELSE ARRAY[''roles''] END'),
    ('group_members',                 'optional', 'roles',
     'CASE WHEN EXISTS (SELECT 1 FROM public.groups g WHERE g.id = t.group_id AND g.is_system_admins) THEN ''{}''::text[] ELSE ARRAY[''roles''] END'),
    ('staff_registry',                'optional', 'staff', 'ARRAY[''staff'']'),
    ('absences',                      'optional', 'staff', 'ARRAY[''staff'']')
  ) o(tbl, action, part, parts_expr)
  UNION ALL
  -- MIXED: rows of several parts, or kept master data (the Contractors register, the vehicles)
  SELECT * FROM (VALUES
    ('register_records',          'mixed', '*', '(SELECT r.parts FROM pg_temp.reset_rec r WHERE r.id = t.id)'),
    ('register_steps',            'mixed', '*', '(SELECT r.parts FROM pg_temp.reset_rec r WHERE r.id = t.record_id)'),
    ('register_level_actors',     'mixed', '*', '(SELECT r.parts FROM pg_temp.reset_rec r WHERE r.id = t.record_id)'),
    ('register_level_voters',     'mixed', '*', '(SELECT r.parts FROM pg_temp.reset_rec r WHERE r.id = t.record_id)'),
    ('register_record_locks',     'mixed', '*', '(SELECT r.parts FROM pg_temp.reset_rec r WHERE r.id = t.record_id)'),
    ('team_scope_checks',         'mixed', '*', '(SELECT r.parts FROM pg_temp.reset_rec r WHERE r.id = t.record_id)'),
    ('document_slots',            'mixed', '*', '(SELECT s.parts FROM pg_temp.reset_slot s WHERE s.id = t.id)'),
    ('document_files',            'mixed', '*', '(SELECT s.parts FROM pg_temp.reset_slot s WHERE s.id = t.slot_id)'),
    ('document_record_snapshots', 'mixed', '*',
     'CASE WHEN EXISTS (SELECT 1 FROM pg_temp.reset_ent e WHERE e.entity_id = t.entity_id AND e.kept) THEN ''{}''::text[]'
     ' ELSE coalesce((SELECT e.parts FROM pg_temp.reset_ent e WHERE e.entity_id = t.entity_id), ''{}''::text[]) || ARRAY[''documents''] END'),
    ('comments',                  'mixed', '*', '(SELECT c.parts FROM pg_temp.reset_comment c WHERE c.id = t.id)'),
    ('comment_mentions',          'mixed', '*', '(SELECT c.parts FROM pg_temp.reset_comment c WHERE c.id = t.comment_id)'),
    ('levels_conversions',        'mixed', '*',
     'CASE WHEN t.entity_type = ''register_record'' THEN coalesce((SELECT r.parts FROM pg_temp.reset_rec r WHERE r.id = t.entity_id),'
     ' (SELECT e.parts FROM pg_temp.reset_ent e WHERE e.entity_id = t.entity_id), ARRAY[''sites'']) ELSE ARRAY[''sites''] END'),
    ('import_batches',            'mixed', '*', '(SELECT b.parts FROM pg_temp.reset_batch b WHERE b.id = t.id)'),
    ('import_batch_rows',         'mixed', '*', '(SELECT b.parts FROM pg_temp.reset_batch b WHERE b.id = t.batch_id)'),
    ('user_drafts',               'mixed', '*',
     'CASE WHEN t.draft_key LIKE ''task.%'' THEN ARRAY[''sites''] WHEN t.draft_key LIKE ''record.%'' THEN'
     ' CASE WHEN t.draft_key = ''record.contractors.new'' OR substr(t.draft_key, length(split_part(t.draft_key, ''.'', 1) || split_part(t.draft_key, ''.'', 2)) + 3)'
     ' IN (SELECT e.entity_id::text FROM pg_temp.reset_ent e WHERE e.kept UNION ALL SELECT r.id::text FROM pg_temp.reset_rec r WHERE r.parts = ''{}'')'
     ' THEN ''{}''::text[] ELSE ARRAY[coalesce(public.data_reset_register_part(split_part(t.draft_key, ''.'', 2)), ''sites'')] END ELSE ''{}''::text[] END'),
    ('stored_object_meta',        'mixed', '*', 'coalesce((SELECT f.parts FROM pg_temp.reset_files f WHERE f.storage_key = t.storage_key), ''{}''::text[])')
  ) m(tbl, action, part, parts_expr)
  UNION ALL
  -- DELETE: every row of the table belongs to the parts named (a few tables to several)
  SELECT * FROM (VALUES
    ('sites', 'delete', 'sites', 'ARRAY[''sites'']'), ('clusters', 'delete', 'sites', 'ARRAY[''sites'']'),
    ('task_instances', 'delete', 'sites', 'ARRAY[''sites'']'), ('task_cover_decisions', 'delete', 'sites', 'ARRAY[''sites'']'),
    ('workflow_steps', 'delete', 'sites', 'ARRAY[''sites'']'), ('task_level_actors', 'delete', 'sites', 'ARRAY[''sites'']'),
    ('task_level_voters', 'delete', 'sites', 'ARRAY[''sites'']'), ('task_delay_periods', 'delete', 'sites', 'ARRAY[''sites'']'),
    ('admin_overrides', 'delete', 'sites', 'ARRAY[''sites'']'), ('site_gate_state', 'delete', 'sites', 'ARRAY[''sites'']'),
    ('site_gate_events', 'delete', 'sites', 'ARRAY[''sites'']'), ('site_snapshots', 'delete', 'sites', 'ARRAY[''sites'']'),
    ('site_workflow_migrations', 'delete', 'sites', 'ARRAY[''sites'']'), ('site_drafts', 'delete', 'sites', 'ARRAY[''sites'']'),
    ('baseline_versions', 'delete', 'sites', 'ARRAY[''sites'']'), ('baseline_entries', 'delete', 'sites', 'ARRAY[''sites'']'),
    ('watches', 'delete', '*', 'ARRAY[''notifications'', ''sites''] || CASE WHEN t.register_key IS NULL THEN ''{}''::text[]'
                               ' ELSE ARRAY[coalesce(public.data_reset_register_part(t.register_key), ''sites'')] END'),
    ('change_requests', 'delete', 'change_control', 'ARRAY[''change_control'']'), ('site_scope_exceptions', 'delete', 'change_control', 'ARRAY[''change_control'']'),
    ('rf_design_records', 'delete', 'rf_design', 'ARRAY[''rf_design'']'), ('acquisition_candidates', 'delete', 'acquisition', 'ARRAY[''acquisition'']'),
    ('procurement_records', 'delete', 'procurement', 'ARRAY[''procurement'']'), ('assignment_readiness', 'delete', 'procurement', 'ARRAY[''procurement'']'),
    ('gecol_records', 'delete', 'gecol', 'ARRAY[''gecol'']'),
    ('hlc_records', 'delete', 'hlc', 'ARRAY[''hlc'']'), ('hlc_legacy_migrations', 'delete', 'hlc', 'ARRAY[''hlc'']'),
    ('hlc_pr_links', 'delete', '*', 'coalesce((SELECT r.parts FROM pg_temp.reset_rec r WHERE r.id = t.hlc_record_id), ARRAY[''hlc'']) || ARRAY[''procurement'']'),
    ('permit_records', 'delete', 'permits', 'ARRAY[''permits'']'),
    ('quality_inspections', 'delete', 'quality', 'ARRAY[''quality'']'), ('snags', 'delete', 'quality', 'ARRAY[''quality'']'),
    ('snag_photos', 'delete', 'quality', 'ARRAY[''quality'']'), ('snag_level_voters', 'delete', 'quality', 'ARRAY[''quality'']'),
    ('issues', 'delete', 'issues', 'ARRAY[''issues'']'), ('risks', 'delete', 'risks', 'ARRAY[''risks'']'),
    ('readiness_handover', 'delete', 'readiness', 'ARRAY[''readiness'']'), ('as_built_records', 'delete', 'as_built', 'ARRAY[''as_built'']'),
    ('meetings', 'delete', 'meetings', 'ARRAY[''meetings'']'), ('meeting_actions', 'delete', 'meetings', 'ARRAY[''meetings'']'),
    ('warehouse_serials', 'delete', 'warehouse', 'ARRAY[''warehouse'']'), ('warehouse_site_qty', 'delete', 'warehouse', 'ARRAY[''warehouse'']'),
    ('wh_movements', 'delete', 'warehouse', 'ARRAY[''warehouse'']'), ('wh_movement_lines', 'delete', 'warehouse', 'ARRAY[''warehouse'']'),
    ('vehicle_reservations', 'delete', 'car_dispatcher', 'ARRAY[''car_dispatcher'']'),
    ('document_site_overrides', 'delete', 'documents', 'ARRAY[''documents'']'), ('document_task_snapshots', 'delete', 'documents', 'ARRAY[''documents'']'),
    ('library_generated_docs', 'delete', 'documents', 'ARRAY[''documents'']'),
    ('document_export_jobs', 'delete', 'imports', 'ARRAY[''imports'']'),
    ('import_batch_jobs', 'delete', 'imports', 'coalesce((SELECT b.parts FROM pg_temp.reset_batch b WHERE b.id = t.batch_id), ''{}''::text[]) || ARRAY[''imports'']'),
    ('import_uploads', 'delete', 'imports', 'ARRAY[''imports'']'), ('master_reconciliation_runs', 'delete', 'imports', 'ARRAY[''imports'']'),
    ('master_reconciliation_rows', 'delete', 'imports', 'ARRAY[''imports'']'), ('master_reconciliation_diffs', 'delete', 'imports', 'ARRAY[''imports'']'),
    ('mi_apply_jobs', 'delete', 'imports', 'ARRAY[''imports'']'), ('hrf_stage_marks', 'delete', 'imports', 'ARRAY[''imports'']'),
    ('hgd_marks', 'delete', 'imports', 'ARRAY[''imports'']'),
    ('notifications', 'delete', 'notifications', 'ARRAY[''notifications'']'),
    ('template_downloads', 'delete', 'notifications', 'ARRAY[''notifications'']'),
    ('daily_plans', 'delete', 'daily_plan', 'ARRAY[''daily_plan'']'), ('daily_plan_rows', 'delete', 'daily_plan', 'ARRAY[''daily_plan'']'),
    ('progress_snapshots', 'delete', 'kpi', 'ARRAY[''kpi'']'), ('dash_snapshot_runs', 'delete', 'kpi', 'ARRAY[''kpi'']'),
    ('ps_manual_values', 'delete', 'kpi', 'ARRAY[''kpi'']'), ('ps_manual_plans', 'delete', 'kpi', 'ARRAY[''kpi'']')
  ) d(tbl, action, part, parts_expr)
$$;
