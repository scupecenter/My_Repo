-- 9585_remove_volume_limits: no limit on the volume of data anywhere in the system (owner rule of 2026-12-09).
-- Mirror: db/sql/9585_remove_volume_limits.sql (kept identical to prisma/migrations/9585_remove_volume_limits/migration.sql).
-- Depends on 0402_ops_limits (ops_limits_catalogue()), 0592 (admin_register_create / admin_register_update and the key registers.custom_max)
-- and 0913 (the tail of the catalogue).
--
-- WHAT THIS CHANGES.
--   1. ops_limits_catalogue() loses every volume key: assignments.max_rows, import.max_rows, master_import.max_rows, register_import.max_rows,
--      prefill.max_rows, prefill.max_sites, export.max_rows and registers.custom_max. The safety keys (sessions, step-up, sign-in, rate limits,
--      thumbnails per minute, idempotency) stay. A value an admin stored earlier for a removed key is ignored by ops_limits_effective() (it reads
--      the catalogue), so no data is rewritten.
--   2. admin_register_create and admin_register_update no longer refuse a custom register because of a count.
--   3. log_audit_read and sec_log_read lose their 100001-row ceiling.
--   4. The LIMIT 20 to 5000 inside 40 SQL read and notify functions go.
--   5. Indexes for the sites list and the screens that read every site: a partial index on the active sites by region and code, and one on
--      workflow_version_id (the join the list does for every row).
-- The function is patched in place from pg_get_functiondef(), never rebuilt from an old copy; each patch raises when it did not apply.
-- Idempotent: a second run finds nothing to remove. No table is changed, no permission is widened, no grant changes (CREATE OR REPLACE keeps them).

DO $$
DECLARE
  d text;
  k text;
  rx text;
BEGIN
  SELECT pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure) INTO d;
  FOREACH k IN ARRAY ARRAY['assignments.max_rows', 'import.max_rows', 'master_import.max_rows', 'register_import.max_rows', 'prefill.max_rows', 'prefill.max_sites',
                           'export.max_rows', 'registers.custom_max'] LOOP
    IF position('''' || k || '''' IN d) = 0 THEN CONTINUE; END IF;
    rx := 'jsonb_build_object\(''key'', ''' || replace(k, '.', '\.') || '''[^\n]*\)';
    -- the entry sits on its own line, with a trailing comma, or is the last one of the list
    d := regexp_replace(d, '[ \t]*' || rx || E',[ \t]*\n', '');
    IF position('''' || k || '''' IN d) > 0 THEN
      d := regexp_replace(d, E',\\s*\n[ \\t]*' || rx, '');
    END IF;
    IF position('''' || k || '''' IN d) > 0 THEN
      RAISE EXCEPTION 'ops_limits_catalogue(): the entry % was not removed', k;
    END IF;
  END LOOP;
  EXECUTE d;
END $$;

DO $$
DECLARE
  d text;
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.admin_register_create(text,text,boolean,boolean,text)', 'public.admin_register_update(text,jsonb,text,integer)'] LOOP
    d := pg_get_functiondef(f::regprocedure);
    IF position('registers.custom_max' IN d) = 0 THEN CONTINUE; END IF;
    -- the count check: lim := ...; SELECT count(*) ...; IF cnt >= lim THEN ... END IF;
    d := regexp_replace(d, E'[ \\t]*lim := public\\.ops_limit\\(''registers\\.custom_max''\\);\\n[ \\t]*SELECT count\\(\\*\\) INTO cnt FROM public\\.register_definitions WHERE is_custom AND is_active;\\n[ \\t]*IF cnt >= lim THEN[^\\n]*(\\n[^\\n]*\\n[ \\t]*END IF;)?\\n', '');
    IF position('registers.custom_max' IN d) > 0 THEN
      RAISE EXCEPTION '%: the custom register count check was not removed', f;
    END IF;
    EXECUTE d;
  END LOOP;
END $$;

-- The two log read functions stop at 100001 rows whatever the caller asks: that ceiling goes (a log export has no row limit).
DO $$
DECLARE
  d text;
  f text;
  old text := 'least(greatest(coalesce(p_limit, 50), 1), 100001)';
BEGIN
  FOREACH f IN ARRAY ARRAY['public.log_audit_read(jsonb,integer)', 'public.sec_log_read(jsonb,integer)'] LOOP
    d := pg_get_functiondef(f::regprocedure);
    IF position(old IN d) = 0 THEN CONTINUE; END IF;
    d := replace(d, old, 'greatest(coalesce(p_limit, 50), 1)');
    IF position('100001' IN d) > 0 THEN RAISE EXCEPTION '%: the 100001 ceiling was not removed', f; END IF;
    EXECUTE d;
  END LOOP;
END $$;

-- Row ceilings inside SQL read and notify functions (LIMIT 20 to 5000): every row is read, every holder is notified. Same signatures, owners and grants
-- (CREATE OR REPLACE keeps them). Top-N ranking widgets of the dashboard, previews and error samples keep their LIMIT (listed in the PR).
DO $$
DECLARE
  d text;
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.access_requests_list(text)',
    'public.access_review(text)',
    'public.admin_structure_proposals_json(text,text)',
    'public.alert_rules_run(date)',
    'public.api_token_list(boolean)',
    'public.company_export_rows(text,uuid[])',
    'public.dashboard_share_list()',
    'public.data_reset_narrow_options(text)',
    'public.data_reset_req_json(data_reset_requests)',
    'public.dismantle_rn_options(uuid,text)',
    'public.document_review_compare(jsonb)',
    'public.ent_lock_list(text)',
    'public.fa_advance_options(uuid)',
    'public.field_forms_of_site(uuid)',
    'public.guest_access_list()',
    'public.intake_submissions_json(uuid)',
    'public.issue_risk_options()',
    'public.link_trigger_preview(uuid)',
    'public.link_trigger_proposals_json(text)',
    'public.link_triggers_run()',
    'public.log_activity_report(date)',
    'public.log_activity_workbook(date)',
    'public.marketplace_releases_json(text)',
    'public.marketplace_requests_json(text)',
    'public.record_related(text,uuid)',
    'public.recycle_bin_json()',
    'public.register_link_options(text,text,uuid,text)',
    'public.site_admin_edits_json(uuid)',
    'public.table_link_options(text,uuid,boolean,text)',
    'public.wh_order_options(uuid)',
    'public.levels_conv_people(text,uuid,jsonb)',
    'public.levels_conversion_notify(text,uuid)',
    'public.levels_convert_two(boolean,uuid[])',
    'public.qc_notify_level(uuid,text,uuid,text,text)',
    'public.reg_complete(uuid,integer,text,text,boolean)',
    'public.reg_permit_move(uuid,uuid,uuid,uuid[],text,text)',
    'public.reg_reject(uuid,integer,text)',
    'public.site_draft_notify_l2(integer,text,uuid)',
    'public.wf_open_locked(uuid,text)',
    'public.wf_reject(uuid,integer,text,jsonb)'] LOOP
    d := pg_get_functiondef(f::regprocedure);
    IF d !~ E'\\sLIMIT [0-9]{2,}\\y' THEN CONTINUE; END IF;
    d := regexp_replace(d, E'\\s+LIMIT [0-9]{2,}\\y', '', 'g');
    IF d ~ E'\\sLIMIT [0-9]{2,}\\y' THEN RAISE EXCEPTION '%: a LIMIT was not removed', f; END IF;
    EXECUTE d;
  END LOOP;
END $$;

-- files.limits: the media export item count and the finance scan row count are volume limits and go (the file size and presence minutes stay). Stored values of the two keys are dropped.
DO $$
DECLARE d text; f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.file_limits_json()', 'public.admin_save_file_limits(jsonb,text,integer)'] LOOP
    d := pg_get_functiondef(f::regprocedure);
    d := replace(d, '{"company_file_max_mb": 25, "media_export_max_items": 1000, "presence_minutes": 5, "finance_scan_max_rows": 200}', '{"company_file_max_mb": 25, "presence_minutes": 5}');
    d := replace(d, '''company_file_max_mb'', ''media_export_max_items'', ''presence_minutes'', ''finance_scan_max_rows''', '''company_file_max_mb'', ''presence_minutes''');
    d := replace(d, ' WHEN ''media_export_max_items'' THEN 10', '');
    d := replace(d, ' WHEN ''media_export_max_items'' THEN 5000', '');
    IF d LIKE '%media_export_max_items%' OR d LIKE '%finance_scan_max_rows%' THEN RAISE EXCEPTION '%: a removed key is still in the body', f; END IF;
    EXECUTE d;
  END LOOP;
  UPDATE public.settings SET value = value - 'media_export_max_items' - 'finance_scan_max_rows' WHERE key = 'files.limits';
END $$;

-- Row-count validations of 100 and more (imports, bulk selections, record lists): a count above N is refused today. The comparison is lifted (the list sizes of the admin
-- configuration screens, 10 to 60 entries, are shapes and stay). Bodies are patched in place, so nothing else in them changes.
DO $$
DECLARE d text; n text; f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.admin_import_holidays(jsonb,text,jsonb)',
    'public.admin_set_library_archive(jsonb,text,integer)',
    'public.company_onboarding_bulk(uuid[],text,text,text)',
    'public.company_score_freeze_write(date,jsonb,text)',
    'public.site_workflow_locks_set(uuid[],boolean,text)',
    'public.people_save_staff_visibility(jsonb,text,integer)',
    'public.admin_set_finance_budgets(jsonb,text,integer)',
    'public.admin_set_capacity_plan(jsonb,text,integer)',
    'public.admin_wf_migration_sites(jsonb,integer)',
    'public.admin_register_link_catalogue_save(jsonb,text,integer)',
    'public.admin_save_party_type_map(jsonb,text,integer)',
    'public.admin_save_warranty_default_months(jsonb,text,integer)',
    'public.tpl_mapping_save(jsonb,text,boolean)',
    'public.docs_grid_view_save(text[])',
    'public.reg_clean_data_base(text,jsonb)',
    'public.wiki_page_save(uuid,uuid,text,text,text,jsonb,text,uuid,integer,uuid[],uuid[])',
    'public.record_page_save(uuid,jsonb,text)',
    'public.idm_group_create(text,text,uuid[],text)', 'public.wh_create_movement(text,uuid,jsonb,jsonb)'] LOOP
    d := pg_get_functiondef(f::regprocedure);
    n := regexp_replace(d, '((?:jsonb_array_length|cardinality)\((?:[^()]|\([^()]*\))*\)) > [0-9]{3,}\y', '\1 > 2147483647', 'g');
    IF n <> d THEN EXECUTE n; END IF;
  END LOOP;
END $$;

CREATE INDEX IF NOT EXISTS sites_active_region_code_idx ON public.sites (region_id, site_code) WHERE is_active;
CREATE INDEX IF NOT EXISTS sites_workflow_version_id_idx ON public.sites (workflow_version_id);

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('volume_limits_removed', 'workflow', NULL,
        jsonb_build_object('removed_keys', jsonb_build_array('assignments.max_rows', 'import.max_rows', 'master_import.max_rows', 'register_import.max_rows', 'prefill.max_rows',
                                                              'prefill.max_sites', 'export.max_rows', 'registers.custom_max'), 'setting', 'ops.limits'),
        'No limit on the volume of data: the row, site, export and custom-register count limits leave Settings > Security > Limits (migration 9585).');
