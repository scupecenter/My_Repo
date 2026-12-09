-- 0857_link_derive: auto-fill of derived fields from a linked record (L1, the reverse direction of automation 9 / #654). Additive: one setting key and three functions, no table.
-- Mirror: db/sql/857_link_derive.sql (kept identical to prisma/migrations/0857_link_derive/migration.sql).
--
-- Rules live in the guarded setting `registers.link_derive` (an array of {register_key, field, from_field, to_field, enabled}); a rule is switched off, never removed.
--   1. link_derive_json(): the rules, version (seconds of the last change, 0 when never changed), updated_at, updated_by.
--   2. admin_save_link_derive(rules, reason, version): admin.settings edit for all regions, a reason, If-Match, audited as `link_derive_update` with before and after. Each
--      rule must name an active declared link (register_links), a field of the target register (from_field) and a field of the source register (to_field) of the same
--      type that is not the link field itself, at most 100 rules.
--   3. register_link_derive(register, field, entity): the values the form may copy when the person picks a record for the link: for each enabled rule of the link, the
--      value of from_field of the picked record, when the caller can see that record (SECURITY INVOKER: row-level security and the region rule apply). Nothing is
--      saved; the web form fills only the fields that are still empty and the person can change them.
CREATE OR REPLACE FUNCTION link_derive_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record;
BEGIN
  -- Door rule (pure reader): a signed-in person, or a signed background job (no person, via job, with a job name). Anyone else is refused.
  IF public.app_actor() IS NULL AND NOT (public.app_ctx_user() IS NULL AND coalesce(public.app_ctx_via(), '') = 'job' AND nullif(public.app_ctx_get('job_name'), '') IS NOT NULL) THEN
    RAISE EXCEPTION 'link_derive_json: a signed-in user or a signed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'registers.link_derive';
  RETURN jsonb_build_object(
    'rules', coalesce(s.value, '[]'::jsonb),
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_link_derive(p_rules jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; r jsonb; i int := 0; tr text; ft text; tt text; clean jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('registers.link_derive', '[]', 'L1: rules that copy a field of the linked record into an empty field of the record that holds the link.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'registers.link_derive' FOR UPDATE;
  cur := public.link_derive_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_rules IS NULL OR jsonb_typeof(p_rules) <> 'array' OR jsonb_array_length(p_rules) > 100 THEN
    errs := errs || public.reg_err_item('/rules', 'invalid', 'A list of at most 100 rules.');
  ELSE
    FOR r IN SELECT e FROM jsonb_array_elements(p_rules) e LOOP
      SELECT k.target_register INTO tr FROM public.register_links k WHERE k.register_key = r ->> 'register_key' AND k.field_code = r ->> 'field' AND k.is_active;
      IF tr IS NULL THEN errs := errs || public.reg_err_item('/rules/' || i, 'invalid_link', 'The link is not declared.');
      ELSE
        SELECT f.field_type INTO ft FROM public.register_fields f WHERE f.register_key = tr AND f.code = r ->> 'from_field';
        SELECT f.field_type INTO tt FROM public.register_fields f WHERE f.register_key = r ->> 'register_key' AND f.code = r ->> 'to_field';
        IF ft IS NULL THEN errs := errs || public.reg_err_item('/rules/' || i || '/from_field', 'invalid', 'A field of the linked register.');
        ELSIF tt IS NULL OR (r ->> 'to_field') = (r ->> 'field') THEN errs := errs || public.reg_err_item('/rules/' || i || '/to_field', 'invalid', 'A field of this register that is not the link.');
        ELSIF ft <> tt THEN errs := errs || public.reg_err_item('/rules/' || i || '/to_field', 'type_mismatch', 'Both fields have the same type.');
        END IF;
      END IF;
      clean := clean || jsonb_build_array(jsonb_build_object('register_key', r ->> 'register_key', 'field', r ->> 'field', 'from_field', r ->> 'from_field', 'to_field', r ->> 'to_field',
                                                            'enabled', coalesce((r ->> 'enabled')::boolean, true)));
      i := i + 1;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'registers.link_derive';
  after := public.link_derive_json();
  PERFORM public.log_audit_write('link_derive_update', 'setting', 'registers.link_derive', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

CREATE OR REPLACE FUNCTION register_link_derive(p_register text, p_field text, p_entity uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE tr text; t public.register_records; regs int[]; r jsonb; out jsonb := '[]'::jsonb; v text;
BEGIN
  SELECT k.target_register INTO tr FROM public.register_links k WHERE k.register_key = p_register AND k.field_code = p_field AND k.is_active;
  IF tr IS NULL THEN RETURN jsonb_build_object('fills', out); END IF;
  regs := public.wf_actor_regions(tr, 'view');
  SELECT * INTO t FROM public.register_records y
   WHERE y.register_key = tr AND y.entity_id = p_entity AND y.is_current AND y.state <> 'voided'
     AND public.app_region_read(y.is_global, y.region_id) AND (regs IS NULL OR y.is_global OR y.region_id = ANY (regs))
   ORDER BY y.version_no DESC LIMIT 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('fills', out); END IF;
  FOR r IN SELECT e FROM jsonb_array_elements((public.link_derive_json() -> 'rules')) e LOOP
    IF r ->> 'register_key' = p_register AND r ->> 'field' = p_field AND coalesce((r ->> 'enabled')::boolean, true) THEN
      v := t.data ->> (r ->> 'from_field');
      IF coalesce(v, '') <> '' THEN out := out || jsonb_build_array(jsonb_build_object('to_field', r ->> 'to_field', 'value', v)); END IF;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('fills', out);
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['link_derive_json()', 'admin_save_link_derive(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  REVOKE ALL ON FUNCTION register_link_derive(text, text, uuid) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['link_derive_json()', 'admin_save_link_derive(jsonb,text,integer)', 'register_link_derive(text,text,uuid)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
