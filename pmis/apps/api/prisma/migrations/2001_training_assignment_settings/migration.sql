-- 2001_training_assignment_settings: Settings screen for the G-8 training check (setting training.assignment, seeded by 1147).
-- Mirror: db/sql/2001_training_assignment_settings.sql (kept identical to prisma/migrations/2001_training_assignment_settings/migration.sql).
--
-- Adds only a guarded reader and a guarded writer, in the pattern of 0572 (forecast window):
--   1. training_assignment_json(): warn, block, required_types, the TrainingType values the form offers, version (seconds of the last change, 0 when never changed),
--      updated_at, updated_by.
--   2. admin_save_training_assignment(warn, block, required_types, reason, version): admin.settings edit for all regions, a reason, If-Match, required types must be
--      TrainingType codes (at most 20), one audit row `training_assignment_update` with before and after.
-- No new table, no new permission key, no policy change. The defaults are the ones of 1147 (warn on, block OFF, Induction), so behaviour is unchanged until an
-- administrator saves. EXECUTE goes to pmis_app only, as the other admin_save_* functions.

CREATE OR REPLACE FUNCTION training_assignment_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; c jsonb := public.training_assignment_settings();
BEGIN
  -- Door rule: the Settings screen reads it (an administrator or a delegate with admin.settings view or edit); admin_save_training_assignment calls it after its own edit gate.
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'training settings: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT updated_at, updated_by INTO s FROM public.settings WHERE key = 'training.assignment';
  RETURN jsonb_build_object(
    'warn', c -> 'warn',
    'block', c -> 'block',
    'required_types', c -> 'required_types',
    'available_types', coalesce((SELECT jsonb_agg(jsonb_build_object('code', v.code, 'label_en', v.label_en, 'label_ar', v.label_ar) ORDER BY v.sort_order, v.code)
                                   FROM public.list_values v WHERE v.catalogue_code = 'TrainingType'), '[]'::jsonb),
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_training_assignment(p_warn boolean, p_block boolean, p_required_types text[], p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; t text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('training.assignment', '{"warn": true, "block": false, "required_types": ["Induction"]}'::jsonb,
          'G-8: handing a task to a person without valid training (required_types are TrainingType codes). warn shows a warning first; block refuses it. block is OFF by default.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'training.assignment' FOR UPDATE;
  cur := public.training_assignment_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_warn IS NULL THEN errs := errs || public.reg_err_item('/warn', 'invalid', 'true or false.'); END IF;
  IF p_block IS NULL THEN errs := errs || public.reg_err_item('/block', 'invalid', 'true or false.'); END IF;
  IF p_required_types IS NULL OR coalesce(array_length(p_required_types, 1), 0) > 20 THEN
    errs := errs || public.reg_err_item('/required_types', 'invalid', 'A list of at most 20 training types.');
  ELSE
    FOREACH t IN ARRAY p_required_types LOOP
      IF NOT EXISTS (SELECT 1 FROM public.list_values lv WHERE lv.catalogue_code = 'TrainingType' AND lv.code = t) THEN
        errs := errs || public.reg_err_item('/required_types', 'invalid', 'Every entry is a code of the TrainingType list.');
        EXIT;
      END IF;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'updated_at' - 'updated_by' - 'available_types';
  UPDATE public.settings
     SET value = jsonb_build_object('warn', p_warn, 'block', p_block, 'required_types', to_jsonb(p_required_types)),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'training.assignment';
  after := public.training_assignment_json();
  PERFORM public.log_audit_write('training_assignment_update', 'setting', 'training.assignment', before, after - 'updated_at' - 'updated_by' - 'available_types', btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['training_assignment_json()', 'admin_save_training_assignment(boolean,boolean,text[],text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  GRANT SELECT ON public.list_values TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['training_assignment_json()', 'admin_save_training_assignment(boolean,boolean,text[],text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
