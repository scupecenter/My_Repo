-- ---------------------------------------------------------------------------------------------------------------------
-- 9789_bi_odata_datasets (ERP-SET-Odata-001, contract 0.15.9789): the per-dataset OData allowlist of the BI feed.
-- Mirror: db/sql/9789_bi_odata_datasets.sql (kept identical to prisma/migrations/9789_bi_odata_datasets/migration.sql).
-- Logical setting odata.datasets (carried ERP linkage spec line 303): the list of dataset keys a BI tool may read over
-- OData; empty = every dataset off. Physical home integrations.bi_odata = {"datasets": []}; no enable flag and no read
-- grant of its own - reads keep the 1701 gate (bi_feed_gate + the reports:bi_read token owner), this is only the
-- settings writer. One audited door (bi_odata_settings_save), System Admin only, reason, If-Match, step-up (API layer).
-- No new table, no view, no table grant, no role, no permission key. Function EXECUTE follows the 1701 convention.
-- ---------------------------------------------------------------------------------------------------------------------
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('integrations.bi_odata', '{"datasets": []}'::jsonb,
        'OData dataset allowlist of the BI feed (9789, logical odata.datasets): empty exposes nothing. Changed only through bi_odata_settings_save.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_bi_odata ON settings;
DROP TRIGGER IF EXISTS b_settings_bi_odata_update ON settings;
DROP TRIGGER IF EXISTS b_settings_bi_odata_delete ON settings;
CREATE TRIGGER b_settings_bi_odata BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'integrations.bi_odata') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_bi_odata_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'integrations.bi_odata' OR NEW.key = 'integrations.bi_odata') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_bi_odata_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'integrations.bi_odata') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION bi_odata_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; ds jsonb := '[]'::jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'integrations.bi_odata';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  IF jsonb_typeof(v -> 'datasets') = 'array' THEN ds := v -> 'datasets'; END IF;
  RETURN jsonb_build_object('datasets', ds);
END $$;

CREATE OR REPLACE FUNCTION bi_odata_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.bi_odata_cfg();
BEGIN
  PERFORM public.bi_feed_require_admin();
  SELECT * INTO s FROM public.settings WHERE key = 'integrations.bi_odata';
  RETURN jsonb_build_object('datasets', c -> 'datasets',
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('integrations.bi_odata'), 'can_edit', true);
END $$;

CREATE OR REPLACE FUNCTION bi_odata_settings_save(p_datasets jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  PERFORM public.bi_feed_require_admin();
  PERFORM public.calc_require_reason(p_reason);
  IF p_datasets IS NULL OR jsonb_typeof(p_datasets) <> 'array' THEN
    PERFORM public.wfe_err1('/datasets', 'invalid', 'A list of dataset keys.');
  END IF;
  IF jsonb_array_length(p_datasets) > 200 THEN
    PERFORM public.wfe_err1('/datasets', 'invalid', 'At most 200 dataset keys.');
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_datasets) x WHERE btrim(x) = '' OR char_length(x) > 100) THEN
    PERFORM public.wfe_err1('/datasets', 'invalid', 'Every dataset key is 1 to 100 characters.');
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_datasets) x WHERE x !~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$') THEN
    PERFORM public.wfe_err1('/datasets', 'invalid', 'A dataset key is a plain dotted identifier like reports.weekly_status.');
  END IF;
  IF (SELECT count(DISTINCT x) FROM jsonb_array_elements_text(p_datasets) x) <> jsonb_array_length(p_datasets) THEN
    PERFORM public.wfe_err1('/datasets', 'invalid', 'Every dataset key appears once.');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('integrations.bi_odata', '{"datasets": []}'::jsonb,
          'OData dataset allowlist of the BI feed (9789, logical odata.datasets): empty exposes nothing. Changed only through bi_odata_settings_save.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'integrations.bi_odata' FOR UPDATE;
  cur := public.bi_odata_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (SELECT coalesce(array_agg(x ORDER BY x), ARRAY[]::text[]) FROM jsonb_array_elements_text(cur -> 'datasets') x)
       = (SELECT coalesce(array_agg(x ORDER BY x), ARRAY[]::text[]) FROM jsonb_array_elements_text(p_datasets) x) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the OData dataset settings in force.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('datasets', p_datasets),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'integrations.bi_odata';
  res := public.bi_odata_state();
  PERFORM public.log_audit_write('bi_odata_update', 'setting', 'integrations.bi_odata',
    jsonb_build_object('datasets', cur -> 'datasets', 'version', cur -> 'version'),
    jsonb_build_object('datasets', res -> 'datasets', 'version', res -> 'version'), btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['bi_odata_cfg()', 'bi_odata_state()', 'bi_odata_settings_save(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION bi_odata_state(), bi_odata_settings_save(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('bi_odata_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'integrations.bi_odata', 'logical', 'odata.datasets', 'datasets', 0,
          'read', jsonb_build_array('bi_odata_state'), 'write', jsonb_build_array('bi_odata_settings_save'), 'audit', jsonb_build_array('bi_odata_update')),
        'OData dataset allowlist of the BI feed (migration 9789): empty by default, System Admin writer only.');

-- Point 33 (BI only): declared in the central settings registry (9639) so
-- completeness stays empty: complete seed default (empty allowlist = every
-- dataset off), owner door, screen and consumers. Guarded: this carrier also
-- replays before 9639 merges (no registry table yet) and against a registry
-- that predates the completeness columns, so neither replay can fail here;
-- once the registry and its columns exist the full declaration lands.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NULL THEN
    RETURN;
  END IF;
  IF (SELECT count(*) FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'settings_registry'
        AND column_name IN ('scopes', 'validation', 'editor', 'audit_policy', 'consumers')) = 5 THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
      ('integrations.bi_odata', 'integrations', 'object', '{"datasets": []}'::jsonb, 'bi_odata_settings_save', '/settings/bi',
       'OData dataset allowlist of the BI feed (9789, logical odata.datasets): empty exposes nothing. Changed only through bi_odata_settings_save.',
       'BI carrier (9789): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'],
       '{"required_keys":["datasets"]}'::jsonb,
       '{"control":"json","section":"bi","label_en":"OData dataset allowlist","label_ar":"قائمة مجموعات OData المسموحة","order":100}'::jsonb,
       '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
       '[{"surface":"web","route":"/admin/settings/bi","en":"BI feed settings screen","ar":"شاشة إعدادات تغذية BI"}]'::jsonb)
    ON CONFLICT (key) DO NOTHING;
  ELSE
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at) VALUES
      ('integrations.bi_odata', 'integrations', 'object', '{"datasets": []}'::jsonb, 'bi_odata_settings_save', '/settings/bi',
       'OData dataset allowlist of the BI feed (9789, logical odata.datasets): empty exposes nothing. Changed only through bi_odata_settings_save.',
       'BI carrier (9789): key seeded by this migration, declared with its complete seed default', now())
    ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;
