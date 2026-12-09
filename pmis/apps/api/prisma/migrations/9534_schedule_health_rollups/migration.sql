-- 9534_schedule_health_rollups: schedule health thresholds (BEI, positive lag, FS share; owner defaults 2026-11-15: BEI below
-- 0.95, positive lag above 5 percent, FS share below 90 percent; warnings only, never official metrics) and the read-only
-- rollup/lookup fields shown on the site page from that site's register records (F9 BEI part, F11, 2026-11-14 features plan). Additive.
-- Mirror: db/sql/9534_schedule_health_rollups.sql (kept identical to prisma/migrations/9534_schedule_health_rollups/migration.sql).
--
-- WHY. The owner approved schedule-quality warnings with admin-editable thresholds and read-only rollup/lookup fields from the
-- registers onto the site. Both are settings (no new table): the thresholds drive the warnings of GET /dashboard/schedule-health,
-- the rollup catalogue drives the read-only cards of GET /sites/{id}/rollups.
--   1. schedule.health: {"bei_min": 0.95, "lag_max_pct": 5, "fs_min_pct": 90}. Changed only through
--      admin_set_schedule_health(bei_min, lag_max_pct, fs_min_pct, reason, version): System Admin or an all-regions delegate of
--      settings edit, reason, If-Match, audit row schedule_health_update with before and after. Read by every signed-in user
--      through schedule_health_json().
--   2. sites.rollups: a JSON array (at most 20) of {key, register_key, label_en, label_ar, kind, field}: kind count needs no
--      field; sum, avg, min and max need a numeric field (number, currency or percentage) of the register; latest reads a field of
--      the newest approved current record. Changed only through admin_set_site_rollups(entries, reason, version), same gates,
--      audit row site_rollups_update. Read through site_rollups_json(). The read side drops any entry whose register the caller
--      cannot read, so a rollup never reveals a register the reader has no right to.
-- No new table, no new permission key, no grant widening: both keys sit in settings behind the guarded-key triggers and the
-- existing settings-edit right, like 0492 (imports.upload_policy).

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('schedule.health', '{"bei_min": 0.95, "lag_max_pct": 5, "fs_min_pct": 90, "card_enabled": false}'::jsonb,
        '9534: schedule-health warning thresholds (BEI minimum, positive lag percent, FS-link share percent). Changed only through admin_set_schedule_health.', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('sites.rollups', '[]'::jsonb,
        '9534: the read-only rollup/lookup cards of the site page, computed from that site''s register records. Changed only through admin_set_site_rollups.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_schedule_health ON settings;
DROP TRIGGER IF EXISTS b_settings_schedule_health_update ON settings;
DROP TRIGGER IF EXISTS b_settings_schedule_health_delete ON settings;
CREATE TRIGGER b_settings_schedule_health BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'schedule.health') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_schedule_health_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'schedule.health' OR NEW.key = 'schedule.health') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_schedule_health_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'schedule.health') EXECUTE FUNCTION settings_guarded_keys();

DROP TRIGGER IF EXISTS b_settings_site_rollups ON settings;
DROP TRIGGER IF EXISTS b_settings_site_rollups_update ON settings;
DROP TRIGGER IF EXISTS b_settings_site_rollups_delete ON settings;
CREATE TRIGGER b_settings_site_rollups BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'sites.rollups') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_site_rollups_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'sites.rollups' OR NEW.key = 'sites.rollups') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_site_rollups_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'sites.rollups') EXECUTE FUNCTION settings_guarded_keys();

-- The thresholds in force; a missing or malformed value reads as the owner defaults.
CREATE OR REPLACE FUNCTION schedule_health_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'bei_min', coalesce((SELECT CASE WHEN jsonb_typeof(s.value -> 'bei_min') = 'number'
                                     AND (s.value ->> 'bei_min')::numeric BETWEEN 0 AND 1 THEN (s.value ->> 'bei_min')::numeric END
                          FROM public.settings s WHERE s.key = 'schedule.health'), 0.95),
    'lag_max_pct', coalesce((SELECT CASE WHEN jsonb_typeof(s.value -> 'lag_max_pct') = 'number'
                                          AND (s.value ->> 'lag_max_pct')::numeric BETWEEN 0 AND 100 THEN (s.value ->> 'lag_max_pct')::numeric END
                               FROM public.settings s WHERE s.key = 'schedule.health'), 5),
    'fs_min_pct', coalesce((SELECT CASE WHEN jsonb_typeof(s.value -> 'fs_min_pct') = 'number'
                                        AND (s.value ->> 'fs_min_pct')::numeric BETWEEN 0 AND 100 THEN (s.value ->> 'fs_min_pct')::numeric END
                             FROM public.settings s WHERE s.key = 'schedule.health'), 90),
    'card_enabled', coalesce((SELECT CASE WHEN jsonb_typeof(s.value -> 'card_enabled') = 'boolean' THEN (s.value ->> 'card_enabled')::boolean END
                              FROM public.settings s WHERE s.key = 'schedule.health'), false))
$$;

CREATE OR REPLACE FUNCTION schedule_health_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'schedule.health';
  RETURN jsonb_build_object('thresholds', public.schedule_health_cfg(),
    'defaults', jsonb_build_object('bei_min', 0.95, 'lag_max_pct', 5, 'fs_min_pct', 90, 'card_enabled', false),
    'updated_at', s.updated_at, 'updated_by', s.updated_by, 'version', public.settings_etag('schedule.health'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_schedule_health(p_bei_min numeric, p_lag_max_pct numeric, p_fs_min_pct numeric, p_card_enabled boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_bei_min IS NULL OR p_bei_min < 0 OR p_bei_min > 1 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/bei_min', 'out_of_range', 'The BEI minimum is 0 to 1.')));
  END IF;
  IF p_lag_max_pct IS NULL OR p_lag_max_pct < 0 OR p_lag_max_pct > 100 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/lag_max_pct', 'out_of_range', 'The positive lag percent is 0 to 100.')));
  END IF;
  IF p_card_enabled IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/card_enabled', 'required', 'Say whether the dashboard card shows.')));
  END IF;
  IF p_fs_min_pct IS NULL OR p_fs_min_pct < 0 OR p_fs_min_pct > 100 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/fs_min_pct', 'out_of_range', 'The FS share percent is 0 to 100.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('schedule.health', '{"bei_min": 0.95, "lag_max_pct": 5, "fs_min_pct": 90, "card_enabled": false}'::jsonb, '9534: schedule-health warning thresholds.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'schedule.health' FOR UPDATE;
  cur := public.schedule_health_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur -> 'thresholds' ->> 'bei_min')::numeric = p_bei_min
     AND (cur -> 'thresholds' ->> 'lag_max_pct')::numeric = p_lag_max_pct
     AND (cur -> 'thresholds' ->> 'fs_min_pct')::numeric = p_fs_min_pct
     AND (cur -> 'thresholds' ->> 'card_enabled')::boolean = p_card_enabled THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The schedule-health thresholds are already these values.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('bei_min', p_bei_min, 'lag_max_pct', p_lag_max_pct, 'fs_min_pct', p_fs_min_pct, 'card_enabled', p_card_enabled),
    updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'schedule.health';
  res := public.schedule_health_json();
  PERFORM public.log_audit_write('schedule_health_update', 'setting', 'schedule.health',
    jsonb_build_object('thresholds', cur -> 'thresholds', 'updated_at', cur -> 'updated_at', 'updated_by', cur -> 'updated_by'),
    jsonb_build_object('thresholds', res -> 'thresholds', 'updated_at', res -> 'updated_at', 'updated_by', res -> 'updated_by'), btrim(p_reason));
  RETURN res;
END $$;

-- The rollup/lookup catalogue of the site page. Read by every signed-in user; the read side still checks the register right per entry.
CREATE OR REPLACE FUNCTION site_rollups_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'sites.rollups';
  RETURN jsonb_build_object('entries', coalesce(CASE WHEN jsonb_typeof(s.value) = 'array' THEN s.value END, '[]'::jsonb), 'max', 20,
    'updated_at', s.updated_at, 'updated_by', s.updated_by, 'version', public.settings_etag('sites.rollups'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_site_rollups(p_entries jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; e jsonb; i int := 0; k text; ft text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_entries IS NULL OR jsonb_typeof(p_entries) <> 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/entries', 'invalid', 'The rollups are a list.')));
  END IF;
  IF jsonb_array_length(p_entries) > 20 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/entries', 'out_of_range', 'At most 20 rollup cards.')));
  END IF;
  FOR e IN SELECT value FROM jsonb_array_elements(p_entries) LOOP
    i := i + 1;
    k := btrim(coalesce(e ->> 'key', ''));
    IF k !~ '^[a-z][a-z0-9_]{0,39}$' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/entries/' || (i - 1) || '/key', 'invalid', 'The key is small letters, digits and underscores, starting with a letter.')));
    END IF;
    IF (SELECT count(*) FROM jsonb_array_elements(p_entries) x WHERE x.value ->> 'key' = k) > 1 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/entries/' || (i - 1) || '/key', 'duplicate', 'The key is already used.')));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = e ->> 'register_key' AND d.is_active) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/entries/' || (i - 1) || '/register_key', 'invalid', 'The register does not exist.')));
    END IF;
    IF btrim(coalesce(e ->> 'label_en', '')) = '' OR btrim(coalesce(e ->> 'label_ar', '')) = '' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/entries/' || (i - 1) || '/label_en', 'required', 'Both names, English and Arabic, are required.')));
    END IF;
    IF coalesce(e ->> 'kind', '') NOT IN ('count', 'sum', 'avg', 'min', 'max', 'latest') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/entries/' || (i - 1) || '/kind', 'invalid', 'The kind is count, sum, avg, min, max or latest.')));
    END IF;
    IF e ->> 'kind' <> 'count' THEN
      SELECT f.field_type INTO ft FROM public.register_fields f
       WHERE f.register_key = e ->> 'register_key' AND f.code = e ->> 'field' AND f.is_active;
      IF ft IS NULL THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/entries/' || (i - 1) || '/field', 'invalid', 'The field does not exist on the register.')));
      END IF;
      IF e ->> 'kind' IN ('sum', 'avg', 'min', 'max') AND ft NOT IN ('number', 'currency', 'percentage') THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/entries/' || (i - 1) || '/field', 'invalid', 'The field is not numeric.')));
      END IF;
    END IF;
  END LOOP;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('sites.rollups', '[]'::jsonb, '9534: the read-only rollup cards of the site page.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'sites.rollups' FOR UPDATE;
  cur := public.site_rollups_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur -> 'entries' = p_entries THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The rollup cards are already these entries.'));
  END IF;
  UPDATE public.settings SET value = p_entries, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'sites.rollups';
  res := public.site_rollups_json();
  PERFORM public.log_audit_write('site_rollups_update', 'setting', 'sites.rollups',
    jsonb_build_object('entries', cur -> 'entries', 'updated_at', cur -> 'updated_at', 'updated_by', cur -> 'updated_by'),
    jsonb_build_object('entries', res -> 'entries', 'updated_at', res -> 'updated_at', 'updated_by', res -> 'updated_by'), btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['schedule_health_cfg()', 'schedule_health_json()', 'admin_set_schedule_health(numeric,numeric,numeric,text,integer)',
                           'site_rollups_json()', 'admin_set_site_rollups(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION schedule_health_json() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_schedule_health(numeric, numeric, numeric, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION site_rollups_json() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_site_rollups(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;

-- @end
