-- 202701021500_no_limit_universal: the system is not limited by a number of
-- users, sites, companies, records, rows or list items (owner rule; carrier
-- joining #3783 migration 9585 and #4688 on current main).
-- Mirror: db/sql/202701021500_no_limit_universal.sql (byte-identical).
--
-- WHAT THIS CHANGES, effective as soon as it is applied (fresh install and
-- upgrade end equal; every patch is in place from pg_get_functiondef(), so
-- later work on the same doors stays, and a second run changes nothing):
--   1. Every count setting (rows/sites/users/members/files/records/items and
--      the other entity-count keys named below) becomes 0 = no limit, and
--      0 is the shipped default: ops.limits catalogue rows, settings
--      registry defaults, stored settings values and cat_setting_key rows.
--      The settings stay on their Settings screens (AR/EN, RBAC, audit,
--      version/If-Match and reason as before); an admin may set a positive
--      local cap again explicitly. Security, rate, cost, byte-size, time,
--      attempt and text-length settings are NOT zeroed: they stay adjustable
--      in Settings with their shipped defaults.
--   2. seat_limit stays NULL = no limit and enforce_seats defaults OFF; a
--      seat cap exists only as an explicit commercial choice an admin turns
--      on in Settings after this migration.
--   3. SQL doors: list-length validations (cardinality / array_length /
--      jsonb_array_length > N, N >= 10) are lifted in every public function
--      except the security doors (auth/login/password/token/session/mfa/
--      sso/rate/lockout and kin, whose limits live in Settings), and
--      numeric LIMIT ceilings of 10+ rows are removed from read/notify/
--      export/options doors (top-N previews, dashboard widgets, search
--      suggestions and internal job/batch chunking that runs to completion
--      keep theirs). The 40 read/notify doors of #3783/9585 are patched by
--      name first, whatever their name suggests.
--   4. CHECK constraints that cap a list length are dropped.
--   5. files.limits loses media_export_max_items and finance_scan_max_rows
--      (#3783); byte sizes and presence minutes stay.
--   6. Indexes for reading every site (from #3783).
-- No table is dropped, no permission is widened, no grant changes
-- (CREATE OR REPLACE keeps owner and ACL), RLS is untouched.

SELECT set_config('app.region_ids', '*', true);

-- ---- 1. Count settings: 0 = no limit, default 0 ---------------------------
-- Recursive jsonb walker: numeric values under an entity-count key become 0.
CREATE OR REPLACE FUNCTION public.no_limit_zero_counts(v jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  k text; item jsonb; out jsonb;
  count_key constant text := '(max_rows|max_sites|max_users|max_members|max_guests|max_files|max_records|max_items|max_definitions|max_versions|max_packs|max_schedules|max_subscriptions|max_tasks|max_team|max_owners|max_parties|max_companies|max_employees|max_projects|max_roles|max_groups|max_assignments|max_recipients|max_channels|max_reactions|max_pins|max_labels|max_templates|max_drafts|max_views|max_columns|max_nodes|max_tables|max_sheets|max_cells|max_entries|max_keys|max_attachments|max_links|max_events|max_rules|max_conditions|max_values|max_headers|max_fields|max_forms|max_options|max_stages|max_candidates|max_selection|max_sources|max_shares|max_proposals|row_cap|site_row_cap|bulk_max|custom_max|copy_max|zip_limit|media_export_max_items|finance_scan_max_rows|max_per_user|max_per_owner|max_per_site|max_per_chat)';
  keep_key constant text := '(mb|kb|bytes|minute|hour|day|attempt|password|token|rate|cost|latency|chars|length|zoom|pct|percent|session|age|ttl|expiry|retention|window|interval|timeout|depth|width|height|_size|size_)';
BEGIN
  IF v IS NULL THEN RETURN NULL; END IF;
  IF jsonb_typeof(v) = 'object' THEN
    out := '{}'::jsonb;
    FOR k, item IN SELECT key, value FROM jsonb_each(v) LOOP
      IF jsonb_typeof(item) = 'number' AND k ~ count_key AND k !~ keep_key THEN
        out := out || jsonb_build_object(k, 0);
      ELSE
        out := out || jsonb_build_object(k, public.no_limit_zero_counts(item));
      END IF;
    END LOOP;
    RETURN out;
  ELSIF jsonb_typeof(v) = 'array' THEN
    SELECT coalesce(jsonb_agg(public.no_limit_zero_counts(e)), '[]'::jsonb)
      INTO out FROM jsonb_array_elements(v) e;
    RETURN out;
  END IF;
  RETURN v;
END $$;

DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    UPDATE public.settings_registry
    SET default_value = public.no_limit_zero_counts(default_value), updated_at = now()
    WHERE default_value IS NOT NULL
      AND public.no_limit_zero_counts(default_value) IS DISTINCT FROM default_value;
  END IF;
  IF to_regclass('public.settings') IS NOT NULL THEN
    UPDATE public.settings
    SET value = public.no_limit_zero_counts(value), updated_at = now()
    WHERE value IS NOT NULL
      AND public.no_limit_zero_counts(value) IS DISTINCT FROM value;
  END IF;
  IF to_regclass('public.cat_setting_key') IS NOT NULL THEN
    UPDATE public.cat_setting_key
    SET default_value = '0'::jsonb, min = 0, max = 2147483647
    WHERE key ~ '(max_rows|max_sites|max_users|max_members|max_guests|max_files|max_records|max_items|max_definitions|max_versions|max_packs|max_schedules|max_subscriptions|max_tasks|row_cap|site_row_cap|bulk_max|custom_max|copy_max|zip_limit|max_per_user|max_per_owner|max_per_site)'
      AND key !~ '(mb|kb|bytes|minute|hour|day|attempt|password|token|rate|cost|session|age|ttl)';
  END IF;
  IF to_regclass('public.cat_ops_limit') IS NOT NULL THEN
    UPDATE public.cat_ops_limit
    SET default_value = 0, min = 0, max = 2147483647,
        attrs = CASE WHEN attrs IS NULL THEN attrs ELSE
          jsonb_set(jsonb_set(jsonb_set(attrs, '{default}', '0'::jsonb),
            '{min}', '0'::jsonb), '{max}', '2147483647'::jsonb) END
    WHERE key IN ('assignments.max_rows', 'import.max_rows', 'master_import.max_rows',
                  'register_import.max_rows', 'prefill.max_rows', 'prefill.max_sites',
                  'export.max_rows', 'registers.custom_max', 'idempotency.max_entries');
  END IF;
END $$;

-- ---- 2. Seats: NULL = no limit, enforcement off by default ----------------
DO $$
DECLARE d text; f text;
BEGIN
  IF to_regclass('public.settings') IS NOT NULL THEN
    UPDATE public.settings
    SET value = jsonb_set(value, '{enforce_seats}', 'false'::jsonb), updated_at = now()
    WHERE key = 'sales.protection' AND value ? 'enforce_seats';
  END IF;
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    UPDATE public.settings_registry
    SET default_value = jsonb_set(default_value, '{enforce_seats}', 'false'::jsonb),
        updated_at = now()
    WHERE key = 'sales.protection' AND default_value ? 'enforce_seats';
  END IF;
  FOREACH f IN ARRAY ARRAY['public.license_gate_check(text,text)',
                           'public.admin_set_sales_protection_settings(jsonb,text,integer)'] LOOP
    IF to_regprocedure(f) IS NULL THEN CONTINUE; END IF;
    d := pg_get_functiondef(to_regprocedure(f));
    d := replace(d, '"enforce_seats": true', '"enforce_seats": false');
    d := replace(d, 'coalesce((st ->> ''enforce_seats'')::boolean, true)',
                    'coalesce((st ->> ''enforce_seats'')::boolean, false)');
    EXECUTE d;
  END LOOP;
END $$;

-- ---- 3. Named doors from #3783/9585 ---------------------------------------
-- Custom registers: the count check honours the setting (0 = no limit).
DO $$
DECLARE d text; f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.admin_register_create(text,text,boolean,boolean,text)',
                           'public.admin_register_update(text,jsonb,text,integer)'] LOOP
    IF to_regprocedure(f) IS NULL THEN CONTINUE; END IF;
    d := pg_get_functiondef(to_regprocedure(f));
    IF position('registers.custom_max' IN d) > 0 AND position('lim > 0' IN d) = 0 THEN
      d := replace(d, 'IF cnt >= lim THEN', 'IF lim > 0 AND cnt >= lim THEN');
      EXECUTE d;
    END IF;
  END LOOP;
END $$;

-- Log readers lose their 100001-row ceiling.
DO $$
DECLARE d text; f text;
  old text := 'least(greatest(coalesce(p_limit, 50), 1), 100001)';
BEGIN
  FOREACH f IN ARRAY ARRAY['public.log_audit_read(jsonb,integer)',
                           'public.sec_log_read(jsonb,integer)'] LOOP
    IF to_regprocedure(f) IS NULL THEN CONTINUE; END IF;
    d := pg_get_functiondef(to_regprocedure(f));
    IF position(old IN d) > 0 THEN
      d := replace(d, old, 'greatest(coalesce(p_limit, 50), 1)');
      EXECUTE d;
    END IF;
  END LOOP;
END $$;

-- The 40 read/notify doors of #3783: every row is read, every holder notified.
DO $$
DECLARE d text; f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.access_requests_list(text)', 'public.access_review(text)',
    'public.admin_structure_proposals_json(text,text)', 'public.alert_rules_run(date)',
    'public.api_token_list(boolean)', 'public.company_export_rows(text,uuid[])',
    'public.dashboard_share_list()', 'public.data_reset_narrow_options(text)',
    'public.data_reset_req_json(data_reset_requests)', 'public.dismantle_rn_options(uuid,text)',
    'public.document_review_compare(jsonb)', 'public.ent_lock_list(text)',
    'public.fa_advance_options(uuid)', 'public.field_forms_of_site(uuid)',
    'public.guest_access_list()', 'public.intake_submissions_json(uuid)',
    'public.issue_risk_options()', 'public.link_trigger_preview(uuid)',
    'public.link_trigger_proposals_json(text)', 'public.link_triggers_run()',
    'public.log_activity_report(date)', 'public.log_activity_workbook(date)',
    'public.marketplace_releases_json(text)', 'public.marketplace_requests_json(text)',
    'public.record_related(text,uuid)', 'public.recycle_bin_json()',
    'public.register_link_options(text,text,uuid,text)', 'public.site_admin_edits_json(uuid)',
    'public.table_link_options(text,uuid,boolean,text)', 'public.wh_order_options(uuid)',
    'public.levels_conv_people(text,uuid,jsonb)', 'public.levels_conversion_notify(text,uuid)',
    'public.levels_convert_two(boolean,uuid[])', 'public.qc_notify_level(uuid,text,uuid,text,text)',
    'public.reg_complete(uuid,integer,text,text,boolean)',
    'public.reg_permit_move(uuid,uuid,uuid,uuid[],text,text)', 'public.reg_reject(uuid,integer,text)',
    'public.site_draft_notify_l2(integer,text,uuid)', 'public.wf_open_locked(uuid,text)',
    'public.wf_reject(uuid,integer,text,jsonb)'] LOOP
    IF to_regprocedure(f) IS NULL THEN CONTINUE; END IF;
    d := pg_get_functiondef(to_regprocedure(f));
    IF d ~ E'\\sLIMIT [0-9]{2,}\\y' THEN
      d := regexp_replace(d, E'\\s+LIMIT [0-9]{2,}\\y', '', 'g');
      EXECUTE d;
    END IF;
  END LOOP;
END $$;

-- PMO export row cap: 0 = no limit (was 100..5000, default 1500).
DO $$
DECLARE d text; f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.pmo_export_settings_json()',
    'public.admin_save_pmo_export_settings(text,text,integer,integer,boolean,boolean,text,integer,boolean,text,boolean)'] LOOP
    IF to_regprocedure(f) IS NULL THEN CONTINUE; END IF;
    d := pg_get_functiondef(to_regprocedure(f));
    d := replace(d, $q$'site_row_cap', CASE WHEN (s.value ->> 'site_row_cap') ~ '^[0-9]+$' AND (s.value ->> 'site_row_cap')::int BETWEEN 100 AND 5000 THEN (s.value ->> 'site_row_cap')::int ELSE 1500 END$q$,
                    $q$'site_row_cap', CASE WHEN (s.value ->> 'site_row_cap') ~ '^[0-9]+$' THEN (s.value ->> 'site_row_cap')::int ELSE 0 END$q$);
    d := replace(d, 'IF p_site_row_cap IS NULL OR p_site_row_cap < 100 OR p_site_row_cap > 5000 THEN',
                    'IF p_site_row_cap IS NULL OR p_site_row_cap < 0 THEN');
    d := replace(d, '''/site_row_cap'', ''invalid'', ''100 to 5000.''',
                    '''/site_row_cap'', ''invalid'', ''0 (no limit) or a positive number.''');
    d := replace(d, '"site_row_cap": 1500', '"site_row_cap": 0');
    EXECUTE d;
  END LOOP;
END $$;

-- files.limits: media item count and finance scan rows go (#3783).
DO $$
DECLARE d text; f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.file_limits_json()',
                           'public.admin_save_file_limits(jsonb,text,integer)'] LOOP
    IF to_regprocedure(f) IS NULL THEN CONTINUE; END IF;
    d := pg_get_functiondef(to_regprocedure(f));
    IF d NOT LIKE '%media_export_max_items%' AND d NOT LIKE '%finance_scan_max_rows%' THEN
      CONTINUE;
    END IF;
    d := replace(d, '{"company_file_max_mb": 25, "media_export_max_items": 1000, "presence_minutes": 5, "finance_scan_max_rows": 200}',
                    '{"company_file_max_mb": 25, "presence_minutes": 5}');
    d := replace(d, '''company_file_max_mb'', ''media_export_max_items'', ''presence_minutes'', ''finance_scan_max_rows''',
                    '''company_file_max_mb'', ''presence_minutes''');
    d := replace(d, ' WHEN ''media_export_max_items'' THEN 10', '');
    d := replace(d, ' WHEN ''media_export_max_items'' THEN 5000', '');
    IF d LIKE '%media_export_max_items%' OR d LIKE '%finance_scan_max_rows%' THEN
      RAISE EXCEPTION 'no_limit_universal: a removed files.limits key is still in %', f;
    END IF;
    EXECUTE d;
  END LOOP;
  IF to_regclass('public.settings') IS NOT NULL THEN
    UPDATE public.settings
    SET value = value - 'media_export_max_items' - 'finance_scan_max_rows'
    WHERE key = 'files.limits';
  END IF;
END $$;

-- ---- 4. Every other door: list-length validations and LIMIT ceilings ------
DO $$
DECLARE
  r record; d text; n text;
  security_name constant text := '(auth|login|password|passwd|token|session|mfa|totp|stepup|step_up|sso|saml|oidc|rate_limit|lockout|otp|secret|credential|signing|seat|license_gate)';
  keep_limit_name constant text := '(dashboard|top_|_top|preview|recent|rank|widget|sample|suggest|search|picker|autocomplete|trend|chart|leader|summary|job|tick|scan|sweep|process|batch|queue|worker|drain|poll|claim|lease|heartbeat|_run$|run_|strip)';
BEGIN
  FOR r IN
    SELECT p.oid, p.proname
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
    WHERE ns.nspname = 'public' AND p.prokind = 'f'
      AND p.proname !~ security_name
      AND p.proname <> 'no_limit_zero_counts'
  LOOP
    d := pg_get_functiondef(r.oid);
    n := d;
    -- list-length validations: cardinality(x) > N / jsonb_array_length(x) >= N (N >= 10)
    n := regexp_replace(n,
      '((?:jsonb_array_length|cardinality|array_length)\((?:[^()]|\([^()]*\))*(?:,[^()]*)?\))\s*>\s*[0-9]{2,}\y',
      '\1 > 2147483647', 'g');
    n := regexp_replace(n,
      '((?:jsonb_array_length|cardinality|array_length)\((?:[^()]|\([^()]*\))*(?:,[^()]*)?\))\s*>=\s*[0-9]{2,}\y',
      '\1 > 2147483647', 'g');
    -- numeric LIMIT ceilings on read/notify/export/options doors
    IF r.proname !~ keep_limit_name THEN
      n := regexp_replace(n, E'\\s+LIMIT [0-9]{2,}\\y', '', 'g');
    END IF;
    IF n <> d THEN EXECUTE n; END IF;
  END LOOP;
END $$;

-- ---- 5. CHECK constraints that cap a list length --------------------------
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.conname, t.relname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace ns ON ns.oid = t.relnamespace
    WHERE ns.nspname = 'public' AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ~ '(cardinality|array_length|jsonb_array_length)'
      AND pg_get_constraintdef(c.oid) ~ '>\s*[0-9]{2,}'
  LOOP
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', r.relname, r.conname);
  END LOOP;
END $$;

-- ---- 6. Indexes for reading every site (#3783) ----------------------------
CREATE INDEX IF NOT EXISTS sites_active_region_code_idx
  ON public.sites (region_id, site_code) WHERE is_active;
CREATE INDEX IF NOT EXISTS sites_workflow_version_id_idx
  ON public.sites (workflow_version_id);

DROP FUNCTION public.no_limit_zero_counts(jsonb);

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('no_limit_universal_applied', 'workflow', NULL,
        jsonb_build_object('migration', '202701021500',
          'count_settings', '0 = no limit, default 0, adjustable in Settings',
          'seat_limit', 'NULL = no limit, enforce_seats off by default',
          'sql_doors', 'list-length validations and LIMIT ceilings lifted outside security/top-N/batch doors',
          'kept', jsonb_build_array('security and lockout (Settings)', 'rate and external cost (Settings)',
            'byte sizes with streaming', 'internal pagination to completion',
            'text lengths and fixed shapes', 'top-N previews with full list',
            'physical .xlsx sheet limits with multi-sheet/async')),
        'No limit on the number of users, sites, companies, records, rows or list items (migration 202701021500).');
