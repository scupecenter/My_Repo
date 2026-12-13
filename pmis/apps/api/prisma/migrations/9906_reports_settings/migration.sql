-- 9906_reports_settings: the Reports settings, the data-source index and the report library (R1-2; items #677, #837; Path B).
-- Mirror: db/sql/9906_reports_settings.sql (kept identical to prisma/migrations/9906_reports_settings/migration.sql).
--
-- WHAT. The Report Center has no settings page and no index of what can be reported on, so this migration adds both on the
-- existing engines (no parallel reports/ module, no new scheduling or delivery engine):
--   * the settings key `reports.config` (Settings > Data > Reports; System Admin or all-regions admin.settings delegate, reason,
--     If-Match, before/after audit) with the full settings of the research (logo and headers, per-role formats, row limit, hidden
--     reports, delivery-log and snapshot retention, default recipients per team, default send format, mail language, scope-aware
--     PMO settings, certified sources). Everything that sends or acts outside is OFF by default.
--   * `report_favourites` and `report_recent_views`: the per-user favourites (m-5) and recent list (m-26). A report key is
--     `src_<register_key>` for a source, `view:<screen>:<id>` for a saved view, or `pack:<name>` for a pack; the label is stored
--     with the row because the client knows the title and the server must not depend on the saved-views columns.
--   * `report_sources_json(q)`: the data-source index (m-25, P1-10). Every active register is a source (`src_<key>`) read through
--     the register list engine's own tables, with a description, freshness, row count, certified marking and hiding through the
--     config. Engine unification package C: metric keys are read live from the one dictionary
--     tables (#3913); this index is a consumer and defines no metric. The PMO source families (portfolio rollups, EVM, baselines, gates, benefits, risks, contracts, finance) are
--     listed with their certified metrics from the J-1 metric dictionary and an `available` flag computed live: a family is
--     available only when its backing objects have landed (the dictionary for rollups and finance, the EVM metric keys for EVM,
--     the benefit reviews for benefits, the gate/risk/contract/baseline objects for the rest). Until then the entry is listed
--     with its dependency, never with invented numbers.
--   * `report_library_json(q)`: the library (m-26) — sources, favourites and recent in one call, searched by one query.
-- DEPENDENCIES. None on R1-1: favourites, recent and the index do not read the delivery log. The `reports.view` grant gates
-- every read; the write of the config is an admin.settings edit. The notification kinds and the permission actions of R1-1
-- (m-41, m-42) are not touched here.
-- RESET. report_favourites and report_recent_views are per-user data (DELETE, part 'sites'); reports.config lives in the
-- settings table, already KEEP.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('reports.config', '{"version": 0, "favourites": {}, "logo": false, "header_en": "", "header_ar": "", "formats": {}, "row_limit": 5000, "hidden": [], "retention_days": 365, "snapshot_retention_days": 90, "default_recipients_per_team": {}, "default_format": "pdf", "mail_language": "recipient", "scope": {"evm_thresholds": {"spi_low": 0.9, "cpi_low": 0.9}, "board_default_recipients": []}, "certified_sources": []}'::jsonb,
        'Reports settings (9906): logo and headers, per-role formats, row limit, hidden reports, retentions, default recipients per team, default format, mail language, scope-aware PMO settings, certified sources. Changed only through admin_set_reports_config.', now())
ON CONFLICT (key) DO NOTHING;
-- Health bands are not a reports setting: they are the health_score context
-- of the one thresholds store (rag.thresholds, #1944). Strip any copy an
-- earlier seed left in the scope.
UPDATE public.settings SET value = jsonb_set(value, '{scope}', (value -> 'scope') - 'health_bands')
 WHERE key = 'reports.config' AND jsonb_typeof(value -> 'scope') = 'object' AND (value -> 'scope') ? 'health_bands';

-- The per-user favourites (m-5) and recent views (m-26).
CREATE TABLE IF NOT EXISTS public.report_favourites (
  user_id    uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  report_key text NOT NULL CHECK (char_length(btrim(report_key)) BETWEEN 1 AND 200),
  label      text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, report_key)
);
CREATE TABLE IF NOT EXISTS public.report_recent_views (
  user_id    uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  report_key text NOT NULL CHECK (char_length(btrim(report_key)) BETWEEN 1 AND 200),
  label      text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 200),
  viewed_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, report_key)
);
CREATE INDEX IF NOT EXISTS report_recent_views_user_time ON public.report_recent_views (user_id, viewed_at DESC);
-- Door tables: row security on and forced, no policy; only the SECURITY DEFINER doors (pmis_definer) read or write them.
ALTER TABLE public.report_favourites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_favourites FORCE ROW LEVEL SECURITY;
ALTER TABLE public.report_recent_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_recent_views FORCE ROW LEVEL SECURITY;

-- The field errors of a reports.config body (an empty array when valid). The database checks every field again, so a
-- delegate gets exactly what was delegated.
CREATE OR REPLACE FUNCTION reports_config_errs(p_cfg jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE errs jsonb := '[]'::jsonb; k text; v jsonb; r jsonb; scope jsonb; th jsonb;
BEGIN
  IF p_cfg IS NULL OR jsonb_typeof(p_cfg) <> 'object' THEN
    RETURN jsonb_build_array(jsonb_build_object('path', '/', 'code', 'invalid', 'message', 'The config is an object.'));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_cfg) LOOP
    IF k NOT IN ('logo', 'header_en', 'header_ar', 'formats', 'row_limit', 'hidden', 'retention_days', 'snapshot_retention_days',
                 'default_recipients_per_team', 'default_format', 'mail_language', 'scope', 'certified_sources', 'catalogue_entries', 'favourites', 'version') THEN
      errs := errs || jsonb_build_object('path', '/' || left(k, 40), 'code', 'unknown_key', 'message', 'Unknown key.');
    END IF;
  END LOOP;
  IF p_cfg ? 'logo' AND jsonb_typeof(p_cfg -> 'logo') <> 'boolean' THEN
    errs := errs || jsonb_build_object('path', '/logo', 'code', 'invalid', 'message', 'true or false.');
  END IF;
  IF p_cfg ? 'header_en' AND (jsonb_typeof(p_cfg -> 'header_en') <> 'string' OR char_length(p_cfg ->> 'header_en') > 120) THEN
    errs := errs || jsonb_build_object('path', '/header_en', 'code', 'invalid', 'message', 'At most 120 characters.');
  END IF;
  IF p_cfg ? 'header_ar' AND (jsonb_typeof(p_cfg -> 'header_ar') <> 'string' OR char_length(p_cfg ->> 'header_ar') > 120) THEN
    errs := errs || jsonb_build_object('path', '/header_ar', 'code', 'invalid', 'message', 'At most 120 characters.');
  END IF;
  IF p_cfg ? 'formats' THEN
    IF jsonb_typeof(p_cfg -> 'formats') <> 'object' THEN
      errs := errs || jsonb_build_object('path', '/formats', 'code', 'invalid', 'message', 'A map of role code to formats.');
    ELSE
      FOR k, v IN SELECT * FROM jsonb_each(p_cfg -> 'formats') LOOP
        IF k !~ '^[a-z0-9_]{1,60}$' OR jsonb_typeof(v) <> 'array' THEN
          errs := errs || jsonb_build_object('path', '/formats/' || left(k, 40), 'code', 'invalid', 'message', 'A role code with a list of formats.');
        ELSIF EXISTS (SELECT 1 FROM jsonb_array_elements_text(v) x WHERE x NOT IN ('csv', 'pdf', 'email')) THEN
          errs := errs || jsonb_build_object('path', '/formats/' || left(k, 40), 'code', 'invalid', 'message', 'Formats are csv, pdf and email.');
        END IF;
      END LOOP;
    END IF;
  END IF;
  IF p_cfg ? 'row_limit' AND (jsonb_typeof(p_cfg -> 'row_limit') <> 'number' OR (p_cfg ->> 'row_limit') !~ '^[0-9]+$'
      OR (CASE WHEN (p_cfg ->> 'row_limit') ~ '^[0-9]+$' THEN (p_cfg ->> 'row_limit')::int ELSE 0 END) NOT BETWEEN 100 AND 5000) THEN
    errs := errs || jsonb_build_object('path', '/row_limit', 'code', 'invalid', 'message', 'row_limit is 100 to 5000.');
  END IF;
  IF p_cfg ? 'hidden' THEN
    IF jsonb_typeof(p_cfg -> 'hidden') <> 'array' OR jsonb_array_length(p_cfg -> 'hidden') > 50 THEN
      errs := errs || jsonb_build_object('path', '/hidden', 'code', 'invalid', 'message', 'At most 50 hidden report keys.');
    ELSIF EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_cfg -> 'hidden') x WHERE x !~ '^(src_[a-z0-9_]{1,60}|view:.{1,160}|pack:[a-z0-9_]{1,60}|pmo_[a-z0-9_]{1,60})$') THEN
      errs := errs || jsonb_build_object('path', '/hidden', 'code', 'invalid', 'message', 'Hidden keys are src_<register>, view:<screen>:<id>, pack:<name> or pmo_<family>.');
    END IF;
  END IF;
  IF p_cfg ? 'retention_days' AND (jsonb_typeof(p_cfg -> 'retention_days') <> 'number' OR (p_cfg ->> 'retention_days') !~ '^[0-9]+$'
      OR (CASE WHEN (p_cfg ->> 'retention_days') ~ '^[0-9]+$' THEN (p_cfg ->> 'retention_days')::int ELSE 0 END) NOT BETWEEN 30 AND 3650) THEN
    errs := errs || jsonb_build_object('path', '/retention_days', 'code', 'invalid', 'message', 'retention_days is 30 to 3650.');
  END IF;
  IF p_cfg ? 'snapshot_retention_days' AND (jsonb_typeof(p_cfg -> 'snapshot_retention_days') <> 'number' OR (p_cfg ->> 'snapshot_retention_days') !~ '^[0-9]+$'
      OR (CASE WHEN (p_cfg ->> 'snapshot_retention_days') ~ '^[0-9]+$' THEN (p_cfg ->> 'snapshot_retention_days')::int ELSE 0 END) NOT BETWEEN 7 AND 3650) THEN
    errs := errs || jsonb_build_object('path', '/snapshot_retention_days', 'code', 'invalid', 'message', 'snapshot_retention_days is 7 to 3650.');
  END IF;
  IF p_cfg ? 'default_recipients_per_team' THEN
    IF jsonb_typeof(p_cfg -> 'default_recipients_per_team') <> 'object' THEN
      errs := errs || jsonb_build_object('path', '/default_recipients_per_team', 'code', 'invalid', 'message', 'A map of team to recipients.');
    ELSE
      FOR k, v IN SELECT * FROM jsonb_each(p_cfg -> 'default_recipients_per_team') LOOP
        IF k !~ '^[a-z0-9_ -]{1,80}$' OR jsonb_typeof(v) <> 'array' OR jsonb_array_length(v) > 20 THEN
          errs := errs || jsonb_build_object('path', '/default_recipients_per_team/' || left(k, 40), 'code', 'invalid', 'message', 'A team with at most 20 recipients.');
        ELSIF EXISTS (SELECT 1 FROM jsonb_array_elements_text(v) x WHERE x !~ '^[0-9a-fA-F-]{36}$' OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id::text = x AND u.status = 'active' AND u.deleted_at IS NULL)) THEN
          errs := errs || jsonb_build_object('path', '/default_recipients_per_team/' || left(k, 40), 'code', 'invalid', 'message', 'Recipients are active users.');
        END IF;
      END LOOP;
    END IF;
  END IF;
  IF p_cfg ? 'default_format' AND NOT (p_cfg ->> 'default_format' IN ('pdf', 'xlsx', 'csv')) THEN
    errs := errs || jsonb_build_object('path', '/default_format', 'code', 'invalid', 'message', 'default_format is pdf, xlsx or csv.');
  END IF;
  IF p_cfg ? 'mail_language' AND NOT (p_cfg ->> 'mail_language' IN ('ar', 'en', 'recipient')) THEN
    errs := errs || jsonb_build_object('path', '/mail_language', 'code', 'invalid', 'message', 'mail_language is ar, en or recipient.');
  END IF;
  IF p_cfg ? 'scope' THEN
    scope := p_cfg -> 'scope';
    IF jsonb_typeof(scope) <> 'object' THEN
      errs := errs || jsonb_build_object('path', '/scope', 'code', 'invalid', 'message', 'The scope is an object.');
    ELSE
      FOR k IN SELECT jsonb_object_keys(scope) LOOP
        IF k NOT IN ('portfolio_key', 'project_key', 'evm_thresholds', 'board_default_recipients') THEN
          errs := errs || jsonb_build_object('path', '/scope/' || left(k, 40), 'code', 'unknown_key', 'message', 'Unknown key.');
        END IF;
      END LOOP;
      IF scope ? 'portfolio_key' AND (scope ->> 'portfolio_key' !~ '^[A-Za-z0-9_-]{1,40}$') THEN
        errs := errs || jsonb_build_object('path', '/scope/portfolio_key', 'code', 'invalid', 'message', 'A portfolio code of 1 to 40 characters.');
      END IF;
      IF scope ? 'project_key' AND (scope ->> 'project_key' !~ '^[A-Za-z0-9_-]{1,40}$') THEN
        errs := errs || jsonb_build_object('path', '/scope/project_key', 'code', 'invalid', 'message', 'A project code of 1 to 40 characters.');
      END IF;
      th := scope -> 'evm_thresholds';
      IF scope ? 'evm_thresholds' THEN
        IF jsonb_typeof(th) <> 'object'
           OR (th ? 'spi_low' AND (jsonb_typeof(th -> 'spi_low') <> 'number' OR (th ->> 'spi_low') !~ '^[0-9]+(\.[0-9]+)?$'
             OR (CASE WHEN (th ->> 'spi_low') ~ '^[0-9]+(\.[0-9]+)?$' THEN (th ->> 'spi_low')::numeric ELSE -1 END) NOT BETWEEN 0 AND 2))
           OR (th ? 'cpi_low' AND (jsonb_typeof(th -> 'cpi_low') <> 'number' OR (th ->> 'cpi_low') !~ '^[0-9]+(\.[0-9]+)?$'
             OR (CASE WHEN (th ->> 'cpi_low') ~ '^[0-9]+(\.[0-9]+)?$' THEN (th ->> 'cpi_low')::numeric ELSE -1 END) NOT BETWEEN 0 AND 2)) THEN
          errs := errs || jsonb_build_object('path', '/scope/evm_thresholds', 'code', 'invalid', 'message', 'spi_low and cpi_low are 0 to 2.');
        END IF;
      END IF;
      IF scope ? 'board_default_recipients' THEN
        r := scope -> 'board_default_recipients';
        IF jsonb_typeof(r) <> 'array' OR jsonb_array_length(r) > 20 THEN
          errs := errs || jsonb_build_object('path', '/scope/board_default_recipients', 'code', 'invalid', 'message', 'At most 20 recipients.');
        ELSIF EXISTS (SELECT 1 FROM jsonb_array_elements_text(r) x WHERE x !~ '^[0-9a-fA-F-]{36}$' OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id::text = x AND u.status = 'active' AND u.deleted_at IS NULL)) THEN
          errs := errs || jsonb_build_object('path', '/scope/board_default_recipients', 'code', 'invalid', 'message', 'Recipients are active users.');
        END IF;
      END IF;
    END IF;
  END IF;
  IF p_cfg ? 'certified_sources' THEN
    IF jsonb_typeof(p_cfg -> 'certified_sources') <> 'array' OR jsonb_array_length(p_cfg -> 'certified_sources') > 100 THEN
      errs := errs || jsonb_build_object('path', '/certified_sources', 'code', 'invalid', 'message', 'At most 100 certified sources.');
    ELSIF EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_cfg -> 'certified_sources') x WHERE x !~ '^(src_[a-z0-9_]{1,60}|pmo_[a-z0-9_]{1,60})$') THEN
      errs := errs || jsonb_build_object('path', '/certified_sources', 'code', 'invalid', 'message', 'Certified sources are src_<register> or pmo_<family>.');
    END IF;
  END IF;
  IF p_cfg ? 'favourites' AND jsonb_typeof(p_cfg -> 'favourites') <> 'object' THEN
    errs := errs || jsonb_build_object('path', '/favourites', 'code', 'invalid', 'message', 'A user maps to report keys.');
  END IF;
  -- ISO-DEEP-E-PROB-01: admin-addable catalogue entries, disabled by default.
  IF p_cfg ? 'catalogue_entries' THEN
    IF jsonb_typeof(p_cfg -> 'catalogue_entries') <> 'array' OR jsonb_array_length(p_cfg -> 'catalogue_entries') > 100 THEN
      errs := errs || jsonb_build_object('path', '/catalogue_entries', 'code', 'invalid', 'message', 'At most 100 catalogue entries.');
    ELSIF EXISTS (SELECT 1 FROM jsonb_array_elements(p_cfg -> 'catalogue_entries') e
                  WHERE coalesce(e ->> 'report_key', '') !~ '^[a-z][a-z0-9_]{1,60}$'
                     OR coalesce(e ->> 'source', '') !~ '^src_[a-z0-9_]{1,60}$'
                     OR coalesce(btrim(e ->> 'label_en'), '') = '' OR coalesce(btrim(e ->> 'label_ar'), '') = '') THEN
      errs := errs || jsonb_build_object('path', '/catalogue_entries', 'code', 'invalid', 'message', 'Each entry needs report_key, source src_<register>, label_en and label_ar.');
    END IF;
  END IF;
  RETURN errs;
END $$;

-- The reports config as the API serves it (reports.view; the write is an admin.settings edit).
CREATE OR REPLACE FUNCTION reports_config_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); s public.settings%ROWTYPE;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_has_permission(me, 'reports', 'view'::"PermissionAction")
          OR public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
          OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    PERFORM public.wf_err('module_forbidden', jsonb_build_object('detail', 'You cannot use reports.'));
  END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'reports.config';
  RETURN (CASE WHEN jsonb_typeof(s.value -> 'scope') = 'object'
      THEN jsonb_set(s.value, '{scope}', (s.value -> 'scope') - 'health_bands') ELSE coalesce(s.value, '{}'::jsonb) END)
    || jsonb_build_object('config', CASE WHEN jsonb_typeof(s.value -> 'scope') = 'object'
      THEN jsonb_set(s.value, '{scope}', (s.value -> 'scope') - 'health_bands') ELSE coalesce(s.value, '{}'::jsonb) END,
    'version', public.settings_etag('reports.config'),
    'updated_at', s.updated_at, 'updated_by', s.updated_by,
    'can_edit', (public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction") AND public.app_actor_region_filter('admin.settings', 'edit'::"PermissionAction") IS NULL));
END $$;

-- Save the reports config (admin.settings edit for all regions, a reason, If-Match, before/after audit).
CREATE OR REPLACE FUNCTION admin_set_reports_config(p_config jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE errs jsonb; cur jsonb; before jsonb; after jsonb; merged jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  errs := public.reports_config_errs(p_config);
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'reports.config' FOR UPDATE;
  cur := public.reports_config_json() -> 'config';
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('reports.config') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := cur;
  merged := jsonb_set(cur || p_config, '{version}', to_jsonb(coalesce((cur ->> 'version')::int, 0) + 1));
  UPDATE public.settings SET value = merged, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'reports.config';
  after := merged;
  PERFORM public.log_audit_write('reports_config_update', 'setting', 'reports.config', before, after, btrim(p_reason));
  RETURN public.reports_config_json();
END $$;

-- The caller's favourites (m-5) and recent reports (m-26).
CREATE OR REPLACE FUNCTION report_favourites_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_has_permission(me, 'reports', 'view'::"PermissionAction") THEN
    PERFORM public.wf_err('module_forbidden', jsonb_build_object('detail', 'You cannot use reports.'));
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('report_key', f.report_key, 'label', f.label, 'created_at', f.created_at) ORDER BY f.created_at DESC)
    FROM public.report_favourites f WHERE f.user_id = me), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION report_favourite_set(p_key text, p_fav boolean, p_label text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_has_permission(me, 'reports', 'view'::"PermissionAction") THEN
    PERFORM public.wf_err('module_forbidden', jsonb_build_object('detail', 'You cannot use reports.'));
  END IF;
  IF p_key IS NULL OR p_key !~ '^(src_[a-z0-9_]{1,60}|view:.{1,160}|pack:[a-z0-9_]{1,60}|pmo_[a-z0-9_]{1,60})$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/report_key', 'invalid', 'A report key.')));
  END IF;
  IF p_fav IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/favourite', 'invalid', 'true or false.'))); END IF;
  IF p_fav AND (p_label IS NULL OR char_length(btrim(p_label)) NOT BETWEEN 1 AND 200) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/label', 'invalid', 'A label of 1 to 200 characters.')));
  END IF;
  IF p_fav THEN
    INSERT INTO public.report_favourites (user_id, report_key, label) VALUES (me, p_key, btrim(p_label))
    ON CONFLICT (user_id, report_key) DO UPDATE SET label = EXCLUDED.label;
  ELSE
    DELETE FROM public.report_favourites WHERE user_id = me AND report_key = p_key;
  END IF;
  RETURN public.report_favourites_json();
END $$;

CREATE OR REPLACE FUNCTION report_recent_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_has_permission(me, 'reports', 'view'::"PermissionAction") THEN
    PERFORM public.wf_err('module_forbidden', jsonb_build_object('detail', 'You cannot use reports.'));
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('report_key', r.report_key, 'label', r.label, 'viewed_at', r.viewed_at) ORDER BY r.viewed_at DESC)
    FROM public.report_recent_views r WHERE r.user_id = me), '[]'::jsonb);
END $$;

-- Record a report view (keeps the latest 20 per user) and return the recent list.
CREATE OR REPLACE FUNCTION report_recent_touch(p_key text, p_label text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_has_permission(me, 'reports', 'view'::"PermissionAction") THEN
    PERFORM public.wf_err('module_forbidden', jsonb_build_object('detail', 'You cannot use reports.'));
  END IF;
  IF p_key IS NULL OR p_key !~ '^(src_[a-z0-9_]{1,60}|view:.{1,160}|pack:[a-z0-9_]{1,60}|pmo_[a-z0-9_]{1,60})$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/report_key', 'invalid', 'A report key.')));
  END IF;
  IF p_label IS NULL OR char_length(btrim(p_label)) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/label', 'invalid', 'A label of 1 to 200 characters.')));
  END IF;
  INSERT INTO public.report_recent_views (user_id, report_key, label, viewed_at) VALUES (me, p_key, btrim(p_label), clock_timestamp())
  ON CONFLICT (user_id, report_key) DO UPDATE SET label = EXCLUDED.label, viewed_at = EXCLUDED.viewed_at;
  DELETE FROM public.report_recent_views WHERE user_id = me AND report_key NOT IN
    (SELECT report_key FROM public.report_recent_views WHERE user_id = me ORDER BY viewed_at DESC LIMIT 20);
  RETURN public.report_recent_json();
END $$;

-- The data-source index (m-25, P1-10): register sources plus the eight PMO source families, searched by one query.
-- A PMO family is available only when its backing objects have landed; until then it is listed with its dependency.
CREATE OR REPLACE FUNCTION report_sources_json(p_q text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  me uuid := public.app_actor();
  cfg jsonb;
  hidden jsonb := '[]'::jsonb;
  certified jsonb := '[]'::jsonb;
  dict boolean := to_regclass('public.pmo_metric_definitions') IS NOT NULL;
  q text := coalesce(nullif(btrim(p_q), ''), NULL);
  reg jsonb; pmo jsonb;
  dict_keys jsonb := '[]'::jsonb; rollup_keys jsonb := '[]'::jsonb; evm_keys jsonb := '[]'::jsonb; finance_keys jsonb := '[]'::jsonb;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_has_permission(me, 'reports', 'view'::"PermissionAction") THEN
    PERFORM public.wf_err('module_forbidden', jsonb_build_object('detail', 'You cannot use reports.'));
  END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'reports.config';
  hidden := coalesce(cfg -> 'hidden', '[]'::jsonb);
  certified := coalesce(cfg -> 'certified_sources', '[]'::jsonb);
  IF dict THEN
    EXECUTE 'SELECT coalesce(jsonb_agg(key ORDER BY key), ''[]''::jsonb) FROM public.pmo_metric_definitions' INTO dict_keys;
    EXECUTE 'SELECT coalesce(jsonb_agg(key ORDER BY key), ''[]''::jsonb) FROM public.pmo_metric_definitions WHERE key IN (''project_count'', ''site_count'', ''progress_weighted'', ''on_track_count'', ''at_risk_count'', ''not_started_count'', ''sites_per_project_avg'', ''regions_covered'', ''sites_active'', ''sites_cancelled'', ''sites_with_phase'', ''sites_without_progress'', ''portfolio_progress'', ''portfolio_planned'', ''portfolio_ahead'', ''metrics_coverage'', ''health_score'')' INTO rollup_keys;
    EXECUTE 'SELECT coalesce(jsonb_agg(key ORDER BY key), ''[]''::jsonb) FROM public.pmo_metric_definitions WHERE key IN (''spi'', ''cpi'', ''eac'')' INTO evm_keys;
    EXECUTE 'SELECT coalesce(jsonb_agg(key ORDER BY key), ''[]''::jsonb) FROM public.pmo_metric_definitions WHERE key IN (''budget_used_pct'', ''funding_committed'')' INTO finance_keys;
  END IF;
  reg := coalesce((SELECT jsonb_agg(jsonb_build_object(
      'key', 'src_' || d.register_key, 'kind', 'register', 'source', d.register_key,
      'name_en', d.name_en, 'name_ar', d.name_ar,
      'description', coalesce(d.name_ar, d.name_en),
      'module_key', d.module_key, 'certified', ('src_' || d.register_key) = ANY (SELECT jsonb_array_elements_text(certified)),
      'hidden', ('src_' || d.register_key) = ANY (SELECT jsonb_array_elements_text(hidden)),
      'rows', (SELECT count(*) FROM public.register_records r WHERE r.register_key = d.register_key AND r.is_current),
      'updated_at', (SELECT max(r.updated_at) FROM public.register_records r WHERE r.register_key = d.register_key AND r.is_current),
      'available', true, 'dependency', NULL::text)
      ORDER BY d.sort_order)
    FROM public.register_definitions d WHERE d.is_active
      AND (q IS NULL OR d.register_key ILIKE '%' || q || '%' OR d.name_en ILIKE '%' || q || '%' OR coalesce(d.name_ar, '') ILIKE '%' || q || '%')), '[]'::jsonb);
  pmo := jsonb_build_array(
    jsonb_build_object('key', 'pmo_metrics_dictionary', 'kind', 'pmo', 'source', 'metrics_dictionary',
      'name_en', 'Metrics dictionary', 'name_ar', 'قاموس المقاييس',
      'description', 'The one metrics dictionary (tables): definitions, formulas, inputs and coverage for every consumer.',
      'module_key', 'reports', 'certified', 'pmo_metrics_dictionary' = ANY (SELECT jsonb_array_elements_text(certified)),
      'hidden', 'pmo_metrics_dictionary' = ANY (SELECT jsonb_array_elements_text(hidden)),
      'rows', NULL::bigint, 'updated_at', NULL::timestamptz,
      'available', dict,
      'dependency', 'Metrics dictionary tables (#3913)',
      'metric_keys', dict_keys,
      'dictionary_source', 'pmo_metric_definitions'),
    jsonb_build_object('key', 'pmo_portfolio_rollup', 'kind', 'pmo', 'source', 'portfolio_rollup',
      'name_en', 'Portfolio rollups', 'name_ar', 'تجميعات المحفظة',
      'description', 'Portfolio rollups, portfolio health and investment ranking from the shared metric dictionary.',
      'module_key', 'reports', 'certified', 'pmo_portfolio_rollup' = ANY (SELECT jsonb_array_elements_text(certified)),
      'hidden', 'pmo_portfolio_rollup' = ANY (SELECT jsonb_array_elements_text(hidden)),
      'rows', NULL::bigint, 'updated_at', NULL::timestamptz,
      'available', dict AND rollup_keys @> '["project_count", "site_count", "progress_weighted"]'::jsonb,
      'dependency', 'J-1 metric dictionary',
      'metric_keys', rollup_keys, 'dictionary_source', 'pmo_metric_definitions'),
    jsonb_build_object('key', 'pmo_evm', 'kind', 'pmo', 'source', 'evm',
      'name_en', 'Earned value and forecasting', 'name_ar', 'القيمة المكتسبة والتنبؤ',
      'description', 'SPI and CPI, the S-curve and the EAC range from the approved baseline.',
      'module_key', 'reports', 'certified', 'pmo_evm' = ANY (SELECT jsonb_array_elements_text(certified)),
      'hidden', 'pmo_evm' = ANY (SELECT jsonb_array_elements_text(hidden)),
      'rows', NULL::bigint, 'updated_at', NULL::timestamptz,
      'available', dict AND evm_keys @> '["spi", "cpi", "eac"]'::jsonb,
      'dependency', 'J-3 baseline and measurement (SPI/CPI/EAC metric keys)',
      'metric_keys', evm_keys),
    jsonb_build_object('key', 'pmo_baselines', 'kind', 'pmo', 'source', 'baselines',
      'name_en', 'Baselines', 'name_ar', 'خطوط الأساس',
      'description', 'Approved baselines and their entries.',
      'module_key', 'reports', 'certified', 'pmo_baselines' = ANY (SELECT jsonb_array_elements_text(certified)),
      'hidden', 'pmo_baselines' = ANY (SELECT jsonb_array_elements_text(hidden)),
      'rows', NULL::bigint, 'updated_at', NULL::timestamptz,
      'available', to_regclass('public.pmo_baselines') IS NOT NULL,
      'dependency', 'J-3 baseline and measurement',
      'metric_keys', '[]'::jsonb),
    jsonb_build_object('key', 'pmo_gates', 'kind', 'pmo', 'source', 'gates',
      'name_en', 'Gates', 'name_ar', 'البوابات',
      'description', 'Gate decisions, readiness and the decision log.',
      'module_key', 'reports', 'certified', 'pmo_gates' = ANY (SELECT jsonb_array_elements_text(certified)),
      'hidden', 'pmo_gates' = ANY (SELECT jsonb_array_elements_text(hidden)),
      'rows', NULL::bigint, 'updated_at', NULL::timestamptz,
      'available', to_regclass('public.pmo_gates') IS NOT NULL,
      'dependency', '#3871 stage gates',
      'metric_keys', '[]'::jsonb),
    jsonb_build_object('key', 'pmo_benefits', 'kind', 'pmo', 'source', 'benefits',
      'name_en', 'Benefits', 'name_ar', 'المنافع',
      'description', 'Benefits realised against baseline and target, and their review dates.',
      'module_key', 'reports', 'certified', 'pmo_benefits' = ANY (SELECT jsonb_array_elements_text(certified)),
      'hidden', 'pmo_benefits' = ANY (SELECT jsonb_array_elements_text(hidden)),
      'rows', NULL::bigint, 'updated_at', NULL::timestamptz,
      'available', to_regclass('public.pmo_benefit_reviews') IS NOT NULL,
      'dependency', 'J-1 benefit reviews (#3864 benefits register)',
      'metric_keys', '[]'::jsonb),
    jsonb_build_object('key', 'pmo_risks', 'kind', 'pmo', 'source', 'risks',
      'name_en', 'Risks', 'name_ar', 'المخاطر',
      'description', 'The cross-project risk register, heat maps and the highest exposures.',
      'module_key', 'reports', 'certified', 'pmo_risks' = ANY (SELECT jsonb_array_elements_text(certified)),
      'hidden', 'pmo_risks' = ANY (SELECT jsonb_array_elements_text(hidden)),
      'rows', NULL::bigint, 'updated_at', NULL::timestamptz,
      'available', to_regclass('public.pmo_risks') IS NOT NULL,
      'dependency', '#3869 cross-project risks',
      'metric_keys', '[]'::jsonb),
    jsonb_build_object('key', 'pmo_contracts', 'kind', 'pmo', 'source', 'contracts',
      'name_en', 'Contracts', 'name_ar', 'العقود',
      'description', 'Contracts behind the portfolio.',
      'module_key', 'reports', 'certified', 'pmo_contracts' = ANY (SELECT jsonb_array_elements_text(certified)),
      'hidden', 'pmo_contracts' = ANY (SELECT jsonb_array_elements_text(hidden)),
      'rows', NULL::bigint, 'updated_at', NULL::timestamptz,
      'available', to_regclass('public.pmo_contracts') IS NOT NULL,
      'dependency', 'Contracts objects',
      'metric_keys', '[]'::jsonb),
    jsonb_build_object('key', 'pmo_finance', 'kind', 'pmo', 'source', 'finance',
      'name_en', 'Finance', 'name_ar', 'المالية',
      'description', 'Budget used and committed funding from the shared metric dictionary.',
      'module_key', 'reports', 'certified', 'pmo_finance' = ANY (SELECT jsonb_array_elements_text(certified)),
      'hidden', 'pmo_finance' = ANY (SELECT jsonb_array_elements_text(hidden)),
      'rows', NULL::bigint, 'updated_at', NULL::timestamptz,
      'available', dict AND finance_keys @> '["budget_used_pct", "funding_committed"]'::jsonb,
      'dependency', 'J-1 metric dictionary',
      'metric_keys', finance_keys));
  IF q IS NOT NULL THEN
    pmo := (SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM jsonb_array_elements(pmo) x
      WHERE x ->> 'key' ILIKE '%' || q || '%' OR x ->> 'name_en' ILIKE '%' || q || '%' OR coalesce(x ->> 'name_ar', '') ILIKE '%' || q || '%');
  END IF;
  RETURN jsonb_build_object('items', reg || pmo);
END $$;

-- The library (m-26): sources, favourites and recent in one call.
CREATE OR REPLACE FUNCTION report_library_json(p_q text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); q text := coalesce(nullif(btrim(p_q), ''), NULL);
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_has_permission(me, 'reports', 'view'::"PermissionAction") THEN
    PERFORM public.wf_err('module_forbidden', jsonb_build_object('detail', 'You cannot use reports.'));
  END IF;
  RETURN jsonb_build_object(
    'sources', public.report_sources_json(q) -> 'items',
    'favourites', CASE WHEN q IS NULL THEN public.report_favourites_json()
      ELSE (SELECT coalesce(jsonb_agg(x ORDER BY x ->> 'created_at' DESC), '[]'::jsonb) FROM jsonb_array_elements(public.report_favourites_json()) x
        WHERE x ->> 'report_key' ILIKE '%' || q || '%' OR x ->> 'label' ILIKE '%' || q || '%') END,
    'recent', CASE WHEN q IS NULL THEN public.report_recent_json()
      ELSE (SELECT coalesce(jsonb_agg(x ORDER BY x ->> 'viewed_at' DESC), '[]'::jsonb) FROM jsonb_array_elements(public.report_recent_json()) x
        WHERE x ->> 'report_key' ILIKE '%' || q || '%' OR x ->> 'label' ILIKE '%' || q || '%') END);
END $$;

DROP TRIGGER IF EXISTS b_settings_reports_config ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_config_update ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_config_delete ON settings;
CREATE TRIGGER b_settings_reports_config BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'reports.config') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_config_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.config' OR NEW.key = 'reports.config') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_config_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.config') EXECUTE FUNCTION settings_guarded_keys();

GRANT SELECT, INSERT, UPDATE, DELETE ON public.report_favourites, public.report_recent_views TO pmis_definer;
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['reports_config_errs(jsonb)', 'reports_config_json()', 'admin_set_reports_config(jsonb,text,integer)',
    'report_favourites_json()', 'report_favourite_set(text,boolean,text)', 'report_recent_json()', 'report_recent_touch(text,text)',
    'report_sources_json(text)', 'report_library_json(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION reports_config_json(), admin_set_reports_config(jsonb, text, integer),
      report_favourites_json(), report_favourite_set(text, boolean, text), report_recent_json(), report_recent_touch(text, text),
      report_sources_json(text), report_library_json(text) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): the two per-user tables are DELETE, part 'sites'. The plan function is patched in place
-- (0361 pattern), never redefined from an old base, so other in-flight tables survive.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''report_favourites''' IN def) = 0 THEN
    IF position('''baseline_entries''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the delete list anchor was not found'; END IF;
    def := replace(def, '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')',
      '(''report_favourites'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
  END IF;
  IF position('''report_recent_views''' IN def) = 0 THEN
    IF position('''baseline_entries''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the delete list anchor was not found'; END IF;
    def := replace(def, '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')',
      '(''report_recent_views'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
  END IF;
  EXECUTE def;
END $$;

DO $$
DECLARE def text; anchor text := '''team_scope_checks'', ''comment_mentions'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''report_favourites''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the cascaded anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || '''report_favourites'', ''report_recent_views'', ');
  END IF;
END $$;

ALTER TABLE public.report_favourites OWNER TO pmis_definer;
ALTER TABLE public.report_recent_views OWNER TO pmis_definer;
REVOKE ALL ON public.report_favourites, public.report_recent_views FROM PUBLIC;
GRANT SELECT, DELETE ON public.report_favourites, public.report_recent_views TO pmis_reset_owner;
