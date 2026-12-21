-- 0849_settings_hardcoded (review item B-025): hardcoded values move into Settings. One additive migration, no table, no permission change:
--   1. ui.features (the guarded setting) gains three sections and one key:
--        polling  {menu_seconds, presence_seconds, data_hub_seconds} - the refresh intervals of the menu counts, presence and the Data hub summary
--        records  {recent_max} - how many recent records the browser keeps
--        charts   {tones} - the colour row of the timeline bars (was copied in two web files)
--        data_hub.change_days - how far back the Data hub "changed since" window reaches (was CHANGE_WINDOW_DAYS = 45 in the API)
--      ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently (never rebuilt from an old base), so every
--      section added by other migrations stays.
--   2. Two critical lists seed the values the web hardcoded: SiteStatus (the five overall statuses of a site; the codes are the database enum,
--      fixed) and AbsenceKind (the four absence kinds). Codes and the active flag are fixed by a guard; labels, order and colour are managed
--      in Settings > Registers > Lists.
--   3. The 14-day reminder of tentative holidays (jobs) reads the key calendar.tentative_reminder_days (default 14) through calc_setting();
--      admin_set_cal_reminder_days() writes it with a reason and an audit row (Settings > Workflow > Calendar).
-- Mirror: db/sql/849_settings_hardcoded.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

-- ============================================================ 1. ui.features sections
DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  seed_add text := '"polling": {"menu_seconds": 60, "presence_seconds": 30, "data_hub_seconds": 60}, "records": {"recent_max": 6}, "charts": {"tones": ["#0f766e", "#b45309", "#1d4ed8", "#9333ea", "#be123c", "#4d7c0f", "#0e7490", "#a16207"]}, ';
  dh_seed_marker text := '"master_import": "table"}}';
  dh_seed_add text := '"master_import": "table"}, "change_days": 45}';
  list_marker text := '''panel'', ''data_hub'', ''map''';
  list_add text := '''panel'', ''data_hub'', ''map'', ''polling'', ''records'', ''charts''';
  dh_keys_marker text := '(''widgets'', ''badge'', ''default_view'')';
  dh_keys_add text := '(''widgets'', ''badge'', ''default_view'', ''change_days'')';
  block_marker text := '  s := p_sections -> ''panel'';';
  block_add text := $blk$  s := p_sections -> 'polling';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/polling', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('menu_seconds', 'presence_seconds', 'data_hub_seconds') THEN errs := errs || public.reg_err_item('/sections/polling/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      FOR kk IN SELECT unnest(ARRAY['menu_seconds', 'presence_seconds', 'data_hub_seconds']) LOOP
        IF s -> kk IS NOT NULL THEN
          IF jsonb_typeof(s -> kk) IS DISTINCT FROM 'number' OR (s ->> kk) !~ '^[0-9]+$' THEN
            errs := errs || public.reg_err_item('/sections/polling/' || kk, 'invalid', 'A whole number of seconds from 5 to 600.');
          ELSIF (s ->> kk)::integer < 5 OR (s ->> kk)::integer > 600 THEN
            errs := errs || public.reg_err_item('/sections/polling/' || kk, 'out_of_range', 'From 5 to 600 seconds.');
          END IF;
        END IF;
      END LOOP;
    END IF;
  END IF;

  s := p_sections -> 'records';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/records', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('recent_max') THEN errs := errs || public.reg_err_item('/sections/records/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF s -> 'recent_max' IS NOT NULL THEN
        IF jsonb_typeof(s -> 'recent_max') IS DISTINCT FROM 'number' OR (s ->> 'recent_max') !~ '^[0-9]+$' THEN
          errs := errs || public.reg_err_item('/sections/records/recent_max', 'invalid', 'A whole number from 1 to 50.');
        ELSIF (s ->> 'recent_max')::integer < 1 OR (s ->> 'recent_max')::integer > 50 THEN
          errs := errs || public.reg_err_item('/sections/records/recent_max', 'out_of_range', 'From 1 to 50 records.');
        END IF;
      END IF;
    END IF;
  END IF;

  s := p_sections -> 'charts';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/charts', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('tones') THEN errs := errs || public.reg_err_item('/sections/charts/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF s -> 'tones' IS NOT NULL THEN
        IF jsonb_typeof(s -> 'tones') IS DISTINCT FROM 'array' THEN
          errs := errs || public.reg_err_item('/sections/charts/tones', 'invalid', 'A row of 4 to 12 hex colours, like #0f766e.');
        ELSIF (SELECT count(*) FROM jsonb_array_elements(s -> 'tones')) < 4 OR (SELECT count(*) FROM jsonb_array_elements(s -> 'tones')) > 12 THEN
          errs := errs || public.reg_err_item('/sections/charts/tones', 'out_of_range', 'From 4 to 12 colours.');
        ELSIF EXISTS (SELECT 1 FROM jsonb_array_elements(s -> 'tones') tone WHERE jsonb_typeof(tone) IS DISTINCT FROM 'string' OR (tone #>> '{}') !~ '^#[0-9a-fA-F]{6}$') THEN
          errs := errs || public.reg_err_item('/sections/charts/tones', 'invalid', 'Each colour is a hex value, like #0f766e.');
        END IF;
      END IF;
    END IF;
  END IF;

  s := p_sections -> 'data_hub';
  IF s IS NOT NULL AND jsonb_typeof(s) = 'object' AND s -> 'change_days' IS NOT NULL THEN
    IF jsonb_typeof(s -> 'change_days') IS DISTINCT FROM 'number' OR (s ->> 'change_days') !~ '^[0-9]+$' THEN
      errs := errs || public.reg_err_item('/sections/data_hub/change_days', 'invalid', 'A whole number of days from 7 to 365.');
    ELSIF (s ->> 'change_days')::integer < 7 OR (s ->> 'change_days')::integer > 365 THEN
      errs := errs || public.reg_err_item('/sections/data_hub/change_days', 'out_of_range', 'From 7 to 365 days.');
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('polling' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no panel section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('change_days' IN def) = 0 THEN
    IF position(dh_seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no data_hub default_view to patch'; END IF;
    EXECUTE replace(def, dh_seed_marker, dh_seed_add);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('polling' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list tail to patch'; END IF;
    IF position(dh_keys_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no data_hub key list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no panel block to patch'; END IF;
    EXECUTE replace(replace(replace(def, list_marker, list_add), dh_keys_marker, dh_keys_add), block_marker, block_add || block_marker);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;

-- ============================================================ 2. the SiteStatus and AbsenceKind lists
INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('SiteStatus',  'Site status',  'حالة الموقع', true, 'confirmed', false, 'The overall status of a site. The codes are the database enum (fixed); labels, order and colour are managed here.'),
  ('AbsenceKind', 'Absence kind', 'نوع الغياب',  true, 'confirmed', false, 'The kind of an absence. The codes are fixed; labels, order and colour are managed here.')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order)
SELECT v.cat, v.code, v.en, v.ar, v.ord * 10
FROM (VALUES
  ('SiteStatus', 'not_started', 'Not Started', 'لم يبدأ', 1),
  ('SiteStatus', 'in_progress', 'In Progress', 'قيد التنفيذ', 2),
  ('SiteStatus', 'on_hold', 'On Hold', 'معلّق', 3),
  ('SiteStatus', 'completed', 'Completed', 'مكتمل', 4),
  ('SiteStatus', 'cancelled', 'Cancelled', 'ملغى', 5),
  ('AbsenceKind', 'annual', 'Annual leave', 'إجازة سنوية', 1),
  ('AbsenceKind', 'sick', 'Sick leave', 'إجازة مرضية', 2),
  ('AbsenceKind', 'emergency', 'Emergency', 'طارئ', 3),
  ('AbsenceKind', 'other', 'Other', 'أخرى', 4)
) AS v(cat, code, en, ar, ord)
ON CONFLICT (catalogue_code, code) DO NOTHING;

-- The codes and the active flag of these two lists are fixed (the site status codes are the database enum; absence kinds drive the cover rules).
-- Labels, order and colour stay editable in Settings > Registers > Lists. Migrations may write them (app_is_seeding).
CREATE OR REPLACE FUNCTION fixed_codes_list_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_is_seeding() THEN RETURN coalesce(NEW, OLD); END IF;
  IF TG_OP = 'INSERT' OR TG_OP = 'DELETE' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'fixed_list',
      'The list ' || coalesce(NEW.catalogue_code, OLD.catalogue_code) || ' has fixed codes: rename or reorder a value, do not add or remove one.')));
  END IF;
  IF NEW.code IS DISTINCT FROM OLD.code OR NEW.is_active IS DISTINCT FROM OLD.is_active THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/code', 'fixed_list',
      'The list ' || OLD.catalogue_code || ' has fixed codes: rename or reorder a value, the code and the active flag stay.')));
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS a_fixed_codes_guard_ins_upd ON list_values;
CREATE TRIGGER a_fixed_codes_guard_ins_upd BEFORE INSERT OR UPDATE ON list_values FOR EACH ROW
  WHEN (NEW.catalogue_code IN ('SiteStatus', 'AbsenceKind')) EXECUTE FUNCTION fixed_codes_list_guard();
DROP TRIGGER IF EXISTS a_fixed_codes_guard_del ON list_values;
CREATE TRIGGER a_fixed_codes_guard_del BEFORE DELETE ON list_values FOR EACH ROW
  WHEN (OLD.catalogue_code IN ('SiteStatus', 'AbsenceKind')) EXECUTE FUNCTION fixed_codes_list_guard();

ALTER FUNCTION fixed_codes_list_guard() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION fixed_codes_list_guard() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fixed_codes_list_guard() TO pmis_definer;

-- ============================================================ 3. the tentative-holiday reminder days
INSERT INTO settings (key, value, description, updated_at)
VALUES ('calendar.tentative_reminder_days', '14'::jsonb, 'Days before a tentative holiday that the daily job reminds the System Admins (review item B-025).', now())
ON CONFLICT (key) DO NOTHING;

-- PUT /settings/calendar/reminder-days: a System Admin or an all-regions delegate of admin.calendars, a reason and an audit row.
CREATE OR REPLACE FUNCTION admin_set_cal_reminder_days(p_days integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before_ jsonb;
BEGIN
  PERFORM public.calc_require_admin('calendars', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_days IS NULL OR p_days < 1 OR p_days > 90 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reminder_days', 'out_of_range', 'From 1 to 90 days.')));
  END IF;
  before_ := public.calc_setting('calendar.tentative_reminder_days', '14'::jsonb);
  UPDATE public.settings SET value = to_jsonb(p_days), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'calendar.tentative_reminder_days';
  PERFORM public.log_audit_write('cal_reminder_days_set', 'setting', 'calendar.tentative_reminder_days',
    jsonb_build_object('value', before_), jsonb_build_object('value', to_jsonb(p_days)), btrim(p_reason));
  RETURN jsonb_build_object('reminder_days', p_days);
END $$;

ALTER FUNCTION admin_set_cal_reminder_days(integer, text) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION admin_set_cal_reminder_days(integer, text) FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
  GRANT EXECUTE ON FUNCTION admin_set_cal_reminder_days(integer, text) TO pmis_app;
END IF; END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_hardcoded_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'sections polling, records, charts and data_hub.change_days added to ui.features', 'lists', 'SiteStatus and AbsenceKind seeded as fixed-code lists', 'calendar.tentative_reminder_days', 14),
        'Hardcoded values move into Settings (migration 0849, review item B-025, contract 0.15.849).');
