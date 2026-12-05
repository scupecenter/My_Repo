-- 1384_state_kind_colours (FR-4 step 3, contract 0.15.1384; spec docs/plans/specs/fr4-state-model-kind-column.md; owner answers 2026-12-01:
-- seven kinds, global colours only, one Settings table). Mirror: db/sql/1384_state_kind_colours.sql (kept byte-identical).
--
-- The colour override of each state kind lives in the existing setting state_kinds.colours: one object {open, progress, waiting, done, late,
-- rejected, neutral}, each value a #rrggbb hex or null (the shared default of apps/web/src/lib/stateKinds.ts). No new table, no per-list colours.
--   1. state_kind_colours_json(): the seven kinds with the override or null, version (the settings etag), updated_at, updated_by, can_edit.
--      Every signed-in user reads it: the state chips render on every screen (the rule of the imports settings, 0075/0492).
--   2. admin_save_state_kind_colours(colours, reason, version): a System Admin or an all-regions delegate of settings edit (calc_require_admin),
--      a reason, If-Match. Unknown kinds and a value that is not null or #rrggbb are field errors; saving the same object is a conflict; one
--      audit row state_kind_colours_update with before and after.
-- Changing a colour only changes how the chips draw from now on. Nothing stored about records, lists or states is rewritten.

DROP TRIGGER IF EXISTS b_settings_state_kind_colours ON settings;
DROP TRIGGER IF EXISTS b_settings_state_kind_colours_update ON settings;
DROP TRIGGER IF EXISTS b_settings_state_kind_colours_delete ON settings;
CREATE TRIGGER b_settings_state_kind_colours BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'state_kinds.colours') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_state_kind_colours_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'state_kinds.colours' OR NEW.key = 'state_kinds.colours') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_state_kind_colours_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'state_kinds.colours') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION state_kind_colours_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; v jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'state_kinds.colours';
  v := coalesce(s.value, '{}'::jsonb);
  RETURN jsonb_build_object(
    'open', v -> 'open', 'progress', v -> 'progress', 'waiting', v -> 'waiting', 'done', v -> 'done',
    'late', v -> 'late', 'rejected', v -> 'rejected', 'neutral', v -> 'neutral',
    'updated_at', s.updated_at, 'updated_by', s.updated_by, 'version', public.settings_etag('state_kinds.colours'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_save_state_kind_colours(p_colours jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; k text; val text; norm jsonb := '{}'::jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_colours IS NULL OR jsonb_typeof(p_colours) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/colours', 'invalid', 'An object keyed by the seven state kinds.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_colours) LOOP
    IF k NOT IN ('open', 'progress', 'waiting', 'done', 'late', 'rejected', 'neutral') THEN
      errs := errs || public.reg_err_item('/colours/' || k, 'unknown_kind', 'Not a state kind.');
    ELSIF jsonb_typeof(p_colours -> k) = 'null' THEN
      norm := norm || jsonb_build_object(k, jsonb 'null');
    ELSIF jsonb_typeof(p_colours -> k) = 'string' AND (p_colours ->> k) ~* '^#[0-9a-f]{6}$' THEN
      norm := norm || jsonb_build_object(k, lower(p_colours ->> k));
    ELSE
      errs := errs || public.reg_err_item('/colours/' || k, 'invalid', 'Null (the shared default) or a #rrggbb colour.');
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('state_kinds.colours', '{}'::jsonb, 'FR-4 (1384): the global colour override of each state kind (null = the shared default).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'state_kinds.colours' FOR UPDATE;
  cur := public.state_kind_colours_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := jsonb_build_object('open', cur -> 'open', 'progress', cur -> 'progress', 'waiting', cur -> 'waiting', 'done', cur -> 'done',
    'late', cur -> 'late', 'rejected', cur -> 'rejected', 'neutral', cur -> 'neutral');
  IF before = norm THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The state-kind colours already hold these values.'));
  END IF;
  UPDATE public.settings SET value = norm, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'state_kinds.colours';
  after := public.state_kind_colours_json();
  PERFORM public.log_audit_write('state_kind_colours_update', 'setting', 'state_kinds.colours', before,
    jsonb_build_object('open', after -> 'open', 'progress', after -> 'progress', 'waiting', after -> 'waiting', 'done', after -> 'done',
      'late', after -> 'late', 'rejected', after -> 'rejected', 'neutral', after -> 'neutral'), btrim(p_reason));
  RETURN after;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['state_kind_colours_json()', 'admin_save_state_kind_colours(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['state_kind_colours_json()', 'admin_save_state_kind_colours(jsonb,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
